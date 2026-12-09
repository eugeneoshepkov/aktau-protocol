import {
  STARTING_RESOURCES,
  RESOURCE_CAPS,
  BUILDING_PRODUCTION,
  BUILDING_COSTS,
  BUILDING_PLACEMENT,
  BUILDING_MAX_ALLOWED,
  BUILDING_SCALING_LIMITS,
  HOUSING_CAPACITY_PER_MICRORAYON,
  BUILDING_MAINTENANCE,
  COST_SCALING_FACTOR,
  GRID_SIZE
} from '../types';
import type {
  Resources,
  ReactorState,
  Building,
  BuildingType,
  GameStateData,
  GameOverReason,
  TileType
} from '../types';
import {
  STARTER_DISTRICT, FIRST_SHIFT_ORDERS, DISTRICT_ORDERS, CHARTER_DAY,
  CIVIC_PROJECTS,
  CIVIC_POWER_COST,
  CIVIC_MATERIAL_COST,
  CIVIC_SAVINGS,
  WATERFRONT_EXPANSION,
  FIELD_HOUSING,
  fieldPhaseOn, overlapsSite,
  type FieldSeason,
  type DistrictOrder,
  type CivicProject,
  type CivicProjectKind
} from './DistrictPlan';
import { isCitySave, type CitySave } from './CitySaveFormat';
import {
  CHECKPOINT_INTERVAL, checkpointPoints, deleteManualSave, manualFingerprint, newSaveId, readHistory, readManualSave,
  resumeCandidates, withCheckpoint, writeHistory, writeManualSave, type CheckpointHistory, type SavePoint
} from './CitySaves';
import { seasonOn, seasonIndex, SEASON_LENGTH, SEASON_HEAT_MULTIPLIER, HEAT_REPAIR_DAYS, WATER_REPAIR_DAYS, type Season } from './CityCalendar';
export { SEASONS, SEASON_LENGTH, SEASON_HEAT_MULTIPLIER, HEAT_REPAIR_DAYS, WATER_REPAIR_DAYS, type Season } from './CityCalendar';
import { CityJournal, type ActionDetails, type CityAction } from './CityJournal';
import {
  ABAY_MORALE_BONUS, MAEK_CREW_DAYS, isPassengerRoute,
  type PassengerRoute, type PassengerStop, type PassengerDestination
} from './PassengerRoute';
import {
  HARBOR_CARGO, HARBOR_TRAVEL_DAYS, HARBOR_UNLOCK_ORDERS, harborArrivalDay, harborOffersOn,
  type HarborCargo, type HarborRun
} from './HarborRun';
import { RETROFIT_HEAT_SAVINGS, RETROFIT_POWER_COST, RETROFIT_UNLOCK_ORDERS } from './HousingRetrofit';
import {
  BOULEVARD_ROW, INLAND_NEW_RESIDENTS, INLAND_WORKS_GRANT, STREET_HOME_DISCOUNT,
  STREET_TARGET, STREET_UNLOCK_ORDERS, StreetNetwork, streetKey
} from './StreetNetwork';
import type { GridPosition } from '../grid/GridCoords';
import { getCoastlineZ, getTileTypeAt } from '../grid/TileTypes';
import { MAX_PIPE_DISTANCE } from '../config/ConnectionRules';
import { isProducer, type PipeType } from '../config/ResourceFlow';

// Maximum tiles from coastline where pumps can be placed
const MAX_PUMP_DISTANCE_FROM_COAST = 2;

// Keep the sites offered by the district plan available as the street network grows.
const plannedBuildingLots = new Set([
  ...STARTER_DISTRICT.map(({ x, z }) => streetKey(x, z)),
  ...[...DISTRICT_ORDERS, WATERFRONT_EXPANSION.homes, FIELD_HOUSING]
    .flatMap(order => (order.sites ?? []).map(([x, z]) => streetKey(x, z)))
]);

// ============================================
// Event System Types
// ============================================

export type GameEventType =
  | 'cityLoaded'
  | 'checkpointChange'
  | 'checkpointError'
  | 'resourceChange'
  | 'resourceTrend'
  | 'buildingPlaced'
  | 'buildingConstructed'
  | 'buildingRemoved'
  | 'housingRetrofit'
  | 'homeSettled'
  | 'streetsChange'
  | 'inlandQuarterOpened'
  | 'gameOver'
  | 'waterShortage'
  | 'heatShortage'
  | 'dayAdvance'
  | 'reactorWarning'
  | 'reactorTempChange'
  | 'populationChange'
  | 'seasonChange'
  | 'orderComplete'
  | 'civicProjectChange'
  | 'districtEstablished'
  | 'passengerRouteChange'
  | 'harborArrival'
  | 'fieldSeasonChange';

export type GameEventCallback = (data: unknown) => void;

function inferStarterBuildingCount(save: CitySave, allocated: number): number {
  const reactor = save.buildings.find(b => b.id === 'building_0');
  const lot = STARTER_DISTRICT[0];
  if (reactor?.type !== lot.type || reactor.gridX !== lot.x || reactor.gridZ !== lot.z) return 0;
  // The earlier opening placed only the reactor. Its original snapshots predate district orders.
  if (save.completedOrders === undefined || allocated < STARTER_DISTRICT.length) return 1;
  // Some of those cities have already been saved with orders. A surviving early building
  // outside its six-building starter lot identifies the original single-reactor opening.
  for (const [index, site] of STARTER_DISTRICT.entries()) {
    const building = save.buildings.find(b => b.id === 'building_' + index);
    if (building && (building.type !== site.type || building.gridX !== site.x || building.gridZ !== site.z)) return 1;
  }
  return STARTER_DISTRICT.length;
}

function remainingRepairDays(
  missed: boolean,
  remaining: number | null,
  grace: number
): number | null {
  if (!missed) return null;
  return remaining === null ? grace : remaining - 1;
}

export interface ResourceTrend {
  seawater: number;
  freshWater: number;
  heat: number;
  electricity: number;
  population: number;
  happiness: number;
}

export type HeatBudgetStatus = 'steady' | 'drawing' | 'urgent' | 'unserved' | 'repair';

export interface HeatBudget {
  reserve: number;
  reactorHeat: number;
  stationHeat: number;
  production: number;
  homeDemand: number;
  distillerDemand: number;
  demand: number;
  margin: number;
  /** Full deliveries the reserve can cover at today's net draw. */
  daysOfCover: number | null;
  unheatedHomes: number;
  status: HeatBudgetStatus;
}

export type ConnectionChecker = (building: Building) => {
  isFullyOperational: boolean;
  hasHeat?: boolean;
};

export interface EventModifiers {
  pumpEfficiency: number;
  heatMultiplier: number;
  electricityMultiplier: number;
  happinessBonus: number;
  waterMultiplier?: number;
}

export const RESERVE_POWER_COST = 60;
export const RESERVE_CREW_DAYS = 10;
export const RESERVE_SUPPLIES = { freshWater: 50, heat: 75 };
export type ReserveSupply = keyof typeof RESERVE_SUPPLIES;

interface WeatherPersistence {
  save: () => unknown;
  restore: (snapshot: unknown) => boolean;
}

export class GameState {
  private resources: Resources;
  private previousResources: Resources;
  private resourceTrend: ResourceTrend;
  private reactor: ReactorState;
  private buildings: Building[] = [];
  private day: number = 1;
  private completedOrders = 0;
  private firstShift = false;
  private firstHomeHandoff = false;
  private nextDispatchDay = 0;
  private passengerRoute: PassengerRoute | null = null;
  private passengerDestinationLockedUntil: number | null = null;
  private harborRun: HarborRun | null = null;
  private waterRepairDays: number | null = null;
  private heatRepairDays: number | null = null;
  private civicProject: CivicProject | null = null;
  private districtEstablished = false;
  private victoryDay: number | null = null;
  private inlandHomeConnected = false;
  private readonly streets = new StreetNetwork();
  private inlandQuarterOpened = false;
  private fieldSeason: FieldSeason | null = null;
  private weatherPersistence?: WeatherPersistence;
  private readonly journal = new CityJournal();
  private cityId = newSaveId();
  private history: CheckpointHistory | null = null;
  private historyRaw: string | null | undefined;
  private checkpointFailed = false;
  private lastSaveTime = 0;
  private gameOver: boolean = false;
  private gameOverReason?: GameOverReason;
  private buildingIdCounter: number = 0;
  private starterBuildingCount = 0;
  private connectionChecker: ConnectionChecker | null = null;
  private fixedSiteChecker?: (type: BuildingType | CivicProjectKind, x: number, z: number) => boolean;
  private fixedStreetChecker?: (x: number, z: number) => boolean;
  private eventModifiersGetter: (() => EventModifiers) | null = null;

  private listeners: Map<GameEventType, Set<GameEventCallback>> = new Map();

  constructor() {
    this.resources = { ...STARTING_RESOURCES };
    this.previousResources = { ...STARTING_RESOURCES };
    this.resourceTrend = {
      seawater: 0,
      freshWater: 0,
      heat: 0,
      electricity: 0,
      population: 0,
      happiness: 0
    };

    this.reactor = {
      temperature: 0,
      coolingActive: false
    };
  }

  // ============================================
  // Event System
  // ============================================

  public on(event: GameEventType, callback: GameEventCallback): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
  }

  public off(event: GameEventType, callback: GameEventCallback): void {
    this.listeners.get(event)?.delete(callback);
  }

  private emit(event: GameEventType, data: unknown = null): void {
    this.listeners.get(event)?.forEach((cb) => cb(data));
  }

  public setConnectionChecker(checker: ConnectionChecker): void {
    this.connectionChecker = checker;
  }

  public setEventModifiersGetter(getter: () => EventModifiers): void {
    this.eventModifiersGetter = getter;
  }

  private getEventModifiers(): EventModifiers {
    return (
      this.eventModifiersGetter?.() ?? {
        pumpEfficiency: 1,
        heatMultiplier: 1,
        electricityMultiplier: 1,
        happinessBonus: 0,
        waterMultiplier: 1
      }
    );
  }

  // ============================================
  // Resource Getters
  // ============================================

  public getResources(): Readonly<Resources> {
    return this.resources;
  }

  public addResources(toAdd: Partial<Resources>): void {
    for (const [resource, amount] of Object.entries(toAdd)) {
      if (amount) {
        this.resources[resource as keyof Resources] += amount;
      }
    }
  }

  public getReactorState(): Readonly<ReactorState> {
    return this.reactor;
  }

  public adjustReactorTemp(delta: number): void {
    this.reactor.temperature = Math.max(0, this.reactor.temperature + delta);
    this.emit('reactorTempChange', this.reactor.temperature);
  }

  public getDay(): number {
    return this.day;
  }

  public getCompletedOrders(): number {
    return this.completedOrders;
  }

  public isFirstShift(): boolean {
    return this.firstShift;
  }

  public setFirstShift(active: boolean): void {
    if (this.firstShift === active) return;
    this.firstShift = active;
    this.firstHomeHandoff = !active && this.needsFirstIndependentHome();
    if (this.history) this.captureCheckpoint();
  }

  public isFirstHomeHandoff(): boolean {
    return this.firstHomeHandoff;
  }

  private needsFirstIndependentHome(): boolean {
    return this.completedOrders === FIRST_SHIFT_ORDERS.length &&
      this.getOperationalCount('microrayon') <= FIRST_SHIFT_ORDERS[0].target;
  }

  public dismissFirstHomeHandoff(): void {
    if (!this.firstHomeHandoff) return;
    this.firstHomeHandoff = false;
    if (this.history) this.captureCheckpoint();
  }

  public setWeatherPersistence(persistence: WeatherPersistence): void {
    this.weatherPersistence = persistence;
  }

  public setFixedSiteChecker(checker: typeof this.fixedSiteChecker): void {
    this.fixedSiteChecker = checker;
  }

  public setFixedStreetChecker(checker: typeof this.fixedStreetChecker): void {
    this.fixedStreetChecker = checker;
  }

  public getNextDispatchDay(): number {
    return this.nextDispatchDay;
  }

  public getReserveCrewDays(): number {
    return this.passengerRoute?.destination === 'maek' ? MAEK_CREW_DAYS : RESERVE_CREW_DAYS;
  }

  public getPassengerRoute(): PassengerRoute | null {
    return this.passengerRoute;
  }

  public canOpenPassengerRoute(): boolean {
    return this.completedOrders >= 1 && !this.gameOver;
  }

  public getPassengerDestinationLockedUntil(): number | null {
    const until = this.passengerDestinationLockedUntil;
    return until !== null && this.day < until ? until : null;
  }

  public setPassengerRoute(stop: PassengerStop, destination: PassengerDestination): boolean {
    const route = { stop, destination };
    if (!this.canOpenPassengerRoute() || !isPassengerRoute(route)) return false;
    if (this.passengerRoute?.stop === stop && this.passengerRoute.destination === destination) return false;
    if (destination !== 'maek' && this.getPassengerDestinationLockedUntil() !== null) return false;
    this.passengerRoute = route;
    this.recordAction('passengerRoute', `${stop} → ${destination}`);
    this.emit('passengerRouteChange', route);
    return true;
  }

  public getHarborRun(): Readonly<HarborRun> | null {
    return this.harborRun;
  }

  public getHarborStatus(): 'closed' | 'open' | 'underway' | 'returned' {
    if (this.gameOver || this.completedOrders < HARBOR_UNLOCK_ORDERS) return 'closed';
    const run = this.harborRun;
    if (!run) return 'open';
    if (this.day < harborArrivalDay(run)) return 'underway';
    return seasonIndex(run.departureDay) === seasonIndex(this.day) ? 'returned' : 'open';
  }

  public getHarborOffers(): readonly HarborCargo[] {
    return harborOffersOn(this.day);
  }

  public canDispatchHarborRun(cargo: HarborCargo): boolean {
    if (this.getHarborStatus() !== 'open' || !this.getHarborOffers().includes(cargo)) return false;
    const { cost, payment } = HARBOR_CARGO[cargo];
    return (
      Number.isSafeInteger(this.day + HARBOR_TRAVEL_DAYS) &&
      this.resources[cost] >= payment
    );
  }

  public dispatchHarborRun(cargo: HarborCargo): boolean {
    if (!this.canDispatchHarborRun(cargo)) return false;
    const { cost, payment } = HARBOR_CARGO[cargo];
    this.resources[cost] -= payment;
    this.harborRun = { cargo, departureDay: this.day };
    this.recordAction('harborDispatch', cargo);
    this.emit('resourceChange', this.resources);
    return true;
  }

  private unloadHarborRun(): void {
    const run = this.harborRun;
    if (!run || harborArrivalDay(run) !== this.day) return;
    const { supply, amount } = HARBOR_CARGO[run.cargo];
    const received = Math.max(0, Math.min(amount, RESOURCE_CAPS[supply]! - this.resources[supply]));
    this.resources[supply] += received;
    this.recordAction('harborArrival', run.cargo);
    this.emit('harborArrival', { cargo: run.cargo, received });
  }

  public getWaterRepairDays(): number | null {
    return this.waterRepairDays;
  }

  public isHousingRetrofitAvailable(): boolean {
    return !this.gameOver && this.completedOrders >= RETROFIT_UNLOCK_ORDERS;
  }

  public getRetrofitStatus(home: Building): 'locked' | 'done' | 'unserved' | 'power' | 'ready' {
    if (!this.isHousingRetrofitAvailable() || home.type !== 'microrayon') return 'locked';
    if (home.weatherproofed) return 'done';
    if (!this.connectionChecker?.(home).isFullyOperational) return 'unserved';
    return this.resources.electricity >= RETROFIT_POWER_COST ? 'ready' : 'power';
  }

  public retrofitHousing(id: string): boolean {
    const home = this.buildings.find(building => building.id === id);
    if (!home || this.getRetrofitStatus(home) !== 'ready') return false;
    this.resources.electricity -= RETROFIT_POWER_COST;
    home.weatherproofed = true;
    this.recordAction('housingRetrofit', home.type, {
      buildingId: home.id, gridX: home.gridX, gridZ: home.gridZ
    });
    this.emit('housingRetrofit', home);
    this.emit('resourceChange', this.resources);
    return true;
  }

  public getHeatRepairDays(): number | null {
    return this.heatRepairDays;
  }

  public hasUnheatedResidents(): boolean {
    const homes = this.buildings.filter((building) => building.type === 'microrayon');
    const heatedHomes = homes.filter((home) => this.connectionChecker?.(home).hasHeat !== false);
    return this.unheatedOccupiedHomes(homes.length, heatedHomes.length) > 0;
  }

  private unheatedOccupiedHomes(totalHomes: number, heatedHomes: number): number {
    // Residents can share heated flats. An empty block off the network can wait.
    const occupied = Math.min(totalHomes, Math.ceil(this.resources.population / HOUSING_CAPACITY_PER_MICRORAYON));
    return Math.max(0, occupied - heatedHomes);
  }

  public getHeatBudget(): HeatBudget {
    // Run the same producer and consumer steps as the next delivery, on a private
    // copy of the stock. This sees weather as soon as it changes, even with full storage.
    const { heatChange, totalHomes, heatedHomes } = this.processBuildings({ ...this.resources });
    const reactorHeat = heatChange.reactor;
    const stationHeat = heatChange.thermal_plant;
    const production = reactorHeat + stationHeat;
    const homeDemand = Math.abs(heatChange.microrayon);
    const distillerDemand = Math.abs(heatChange.distiller);
    const demand = homeDemand + distillerDemand;
    const margin = production - demand;
    const reserve = this.resources.heat;
    const daysOfCover = margin < 0 ? Math.floor(Math.max(0, reserve) / -margin) : null;
    const unheatedHomes = this.unheatedOccupiedHomes(totalHomes, heatedHomes);
    // The last tick of winter clears a newly opened repair window at the spring
    // boundary. A repair already in progress can still expire on that tick.
    const winterChecksLeft = SEASON_LENGTH - 1 - (this.day - 1) % SEASON_LENGTH;
    let status: HeatBudgetStatus = 'steady';
    if (this.heatRepairDays !== null) {
      status = 'repair';
    } else if (this.getSeason() === 'winter' && winterChecksLeft > 0 && totalHomes > 0 && this.resources.population > 0) {
      if (unheatedHomes > 0) status = 'unserved';
      else if (daysOfCover !== null && daysOfCover < winterChecksLeft) {
        status = daysOfCover <= 2 ? 'urgent' : 'drawing';
      }
    }
    return { reserve, reactorHeat, stationHeat, production, homeDemand, distillerDemand, demand,
      margin, daysOfCover, unheatedHomes, status };
  }

  public canDispatchSupply(resource: ReserveSupply): boolean {
    return (
      !this.gameOver &&
      this.completedOrders >= 4 &&
      this.day >= this.nextDispatchDay &&
      this.resources.electricity >= RESERVE_POWER_COST &&
      this.resources[resource] < RESOURCE_CAPS[resource]!
    );
  }

  public dispatchSupply(resource: ReserveSupply): boolean {
    if (!this.canDispatchSupply(resource)) return false;
    const amount = Math.min(
      RESERVE_SUPPLIES[resource],
      RESOURCE_CAPS[resource]! - this.resources[resource]
    );
    this.resources.electricity -= RESERVE_POWER_COST;
    this.resources[resource] += amount;
    this.nextDispatchDay = this.day + this.getReserveCrewDays();
    if (this.passengerRoute?.destination === 'maek') this.passengerDestinationLockedUntil = this.nextDispatchDay;
    this.recordAction('reserveShift', resource);
    this.emit('resourceChange', this.resources);
    return true;
  }

  public getCivicProject(): Readonly<CivicProject> | null {
    return this.civicProject;
  }

  public isDistrictEstablished(): boolean {
    return this.districtEstablished;
  }

  public getVictoryDay(): number | null {
    return this.victoryDay;
  }

  public hasConnectedInlandHome(): boolean {
    return this.inlandHomeConnected;
  }

  public isInlandExpansionUnlocked(): boolean {
    return !this.gameOver && this.completedOrders >= STREET_UNLOCK_ORDERS;
  }

  public getStreets(): GridPosition[] {
    return this.streets.snapshot();
  }

  public hasStreet(x: number, z: number): boolean {
    return this.streets.has(x, z);
  }

  public getStreetDepth(): number {
    return this.streets.getDepth();
  }

  public isInlandQuarterOpen(): boolean {
    return this.inlandQuarterOpened;
  }

  public hasInlandFrontage(x: number, z: number): boolean {
    return this.streets.getDepth() >= STREET_TARGET &&
      z >= BOULEVARD_ROW + STREET_TARGET - 1 && this.streets.borders(x, z);
  }

  private planAccessStreet(type: BuildingType | CivicProjectKind, x: number, z: number): GridPosition[] | null {
    if (type === 'pump') return null;
    const isBlocked = (roadX: number, roadZ: number) =>
      plannedBuildingLots.has(streetKey(roadX, roadZ)) ||
      Boolean(this.getBuildingAt(roadX, roadZ)) ||
      (this.civicProject?.gridX === roadX && this.civicProject.gridZ === roadZ) ||
      Boolean(this.fixedStreetChecker?.(roadX, roadZ));
    return this.streets.planAccess(x, z, isBlocked, type === 'microrayon');
  }

  private extendStreetTo(type: BuildingType | CivicProjectKind, x: number, z: number): void {
    const access = this.planAccessStreet(type, x, z);
    if (!access?.length) return;
    for (const tile of access) this.streets.add(tile.x, tile.z);
    this.emit('streetsChange');
  }

  public canDevelopInlandHome(x: number, z: number): boolean {
    if (!this.isInlandExpansionUnlocked() || z < BOULEVARD_ROW + STREET_TARGET - 1) return false;
    if (this.hasInlandFrontage(x, z)) return true;
    const access = this.planAccessStreet('microrayon', x, z);
    return !!access?.length && (this.getStreetDepth() >= STREET_TARGET ||
      access.some(tile => tile.z >= BOULEVARD_ROW + STREET_TARGET - 1));
  }

  public removeStreet(x: number, z: number): boolean {
    if (this.gameOver || !this.streets.remove(x, z)) return false;
    this.recordAction('streetRemoved', 'road', { gridX: x, gridZ: z });
    this.emit('streetsChange');
    return true;
  }

  private checkInlandQuarter(): void {
    if (this.inlandQuarterOpened || !this.isInlandExpansionUnlocked() || this.getStreetDepth() < STREET_TARGET) return;
    const check = this.connectionChecker;
    if (!check) return;
    let servedHomes = 0;
    let inlandHome: Building | undefined;
    for (const home of this.buildings) {
      if (home.type !== 'microrayon' || !check(home).isFullyOperational) continue;
      servedHomes++;
      if (this.hasInlandFrontage(home.gridX, home.gridZ)) inlandHome ??= home;
    }
    if (!inlandHome) return;

    this.inlandQuarterOpened = true;
    const residents = Math.min(INLAND_NEW_RESIDENTS,
      Math.max(0, servedHomes * HOUSING_CAPACITY_PER_MICRORAYON - this.resources.population));
    const power = Math.min(INLAND_WORKS_GRANT,
      Math.max(0, RESOURCE_CAPS.electricity! - this.resources.electricity));
    this.resources.population += residents;
    this.resources.electricity += power;
    this.recordAction('inlandQuarterOpened', 'housing', {
      buildingId: inlandHome.id, gridX: inlandHome.gridX, gridZ: inlandHome.gridZ
    });
    this.emit('inlandQuarterOpened', { residents, power });
  }

  private checkInlandHome(): void {
    const check = this.connectionChecker;
    if (this.inlandHomeConnected || !check || !this.buildings.some(b => b.type === 'water_tank')) return;
    const sources = this.buildings.filter(b => isProducer(b.type, 'heat'));
    if (!sources.length) return;
    // Beyond every source's reach, a served home can only have received heat through a main.
    this.inlandHomeConnected = this.buildings.some(home =>
      home.type === 'microrayon' &&
      home.gridZ - getCoastlineZ(home.gridX) > MAX_PIPE_DISTANCE &&
      sources.every(b => Math.hypot(b.gridX - home.gridX, b.gridZ - home.gridZ) > MAX_PIPE_DISTANCE) &&
      check(home).isFullyOperational
    );
  }

  public getFieldSeason(): Readonly<FieldSeason> | null {
    return this.fieldSeason;
  }

  public startFieldSeason(): boolean {
    if (this.gameOver || !this.districtEstablished || this.fieldSeason || this.getSeason() !== 'spring') {
      return false;
    }
    this.fieldSeason = { phase: 'housing' };
    this.recordAction('fieldSeason', 'started');
    this.emit('fieldSeasonChange', this.fieldSeason);
    return true;
  }

  public chooseFieldCrew(send: boolean): boolean {
    if (this.gameOver || this.fieldSeason?.phase !== 'housing') return false;
    if (this.getOrderProgress(FIELD_HOUSING) < FIELD_HOUSING.target) return false;
    if (send && this.day < this.nextDispatchDay) return false;

    const completionDay = this.day + (send ? RESERVE_CREW_DAYS : 2 * RESERVE_CREW_DAYS);
    if (send) this.nextDispatchDay = completionDay;
    this.fieldSeason = { phase: 'trial', sentCrew: send, completionDay };
    this.recordAction('fieldSeason', send ? 'sent crew' : 'kept crew');
    this.emit('fieldSeasonChange', this.fieldSeason);
    return true;
  }

  private advanceFieldSeason(): void {
    const field = this.fieldSeason;
    if (!field || field.phase === 'housing' || field.phase === 'returned') return;
    const phase = fieldPhaseOn(this.day, field.completionDay);
    if (phase !== field.phase) {
      this.fieldSeason = { ...field, phase };
      this.emit('fieldSeasonChange', this.fieldSeason);
    }
  }

  public commissionCivicProject(kind: CivicProjectKind): boolean {
    if (this.gameOver || this.completedOrders < DISTRICT_ORDERS.length || this.civicProject)
      return false;
    const project = CIVIC_PROJECTS[kind];
    if (
      this.resources.electricity < CIVIC_POWER_COST ||
      this.resources[project.resource] < CIVIC_MATERIAL_COST
    )
      return false;
    const reactor = this.buildings.find((b) => b.type === 'reactor');
    if (!reactor) return false;

    // Existing cities can already occupy the designated lot. Find its closest clear alternative.
    const preferredX = reactor.gridX + project.offsetX;
    const preferredZ = reactor.gridZ + project.offsetZ;
    let site: CivicProject | null = null;
    let nearest = Infinity;
    for (let gridZ = 0; gridZ < GRID_SIZE; gridZ++) {
      for (let gridX = 0; gridX < GRID_SIZE; gridX++) {
        const distance = (gridX - preferredX) ** 2 + (gridZ - preferredZ) ** 2;
        if (distance >= nearest || getTileTypeAt(gridX, gridZ) === 'sea') continue;
        if (this.hasStreet(gridX, gridZ)) continue;
        if (this.fixedSiteChecker?.(kind, gridX, gridZ)) continue;
        if (this.buildings.some((b) => overlapsSite(b, gridX, gridZ))) continue;
        nearest = distance;
        site = { kind, gridX, gridZ };
      }
    }
    if (!site) return false;
    this.resources.electricity -= CIVIC_POWER_COST;
    this.resources[project.resource] -= CIVIC_MATERIAL_COST;
    this.civicProject = site;
    this.extendStreetTo(kind, site.gridX, site.gridZ);
    this.recordAction('civicProject', kind, { gridX: site.gridX, gridZ: site.gridZ });
    this.emit('civicProjectChange', site);
    this.checkInlandQuarter();
    this.checkDistrictGoal();
    this.emit('resourceChange', this.resources);
    return true;
  }

  private meetsVictoryConditions(): boolean {
    return !this.gameOver && this.day >= CHARTER_DAY && this.completedOrders === DISTRICT_ORDERS.length &&
      this.civicProject !== null &&
      this.resources.population >= WATERFRONT_EXPANSION.residents.target &&
      this.getOperationalCount('microrayon') >= WATERFRONT_EXPANSION.homes.target;
  }

  private checkDistrictGoal(checkpointDue = false): void {
    const newHomeSupplied = this.firstHomeHandoff && !this.needsFirstIndependentHome();
    if (newHomeSupplied) this.firstHomeHandoff = false;
    const won = !this.districtEstablished && this.meetsVictoryConditions();
    if (won) {
      this.districtEstablished = true;
      this.victoryDay = this.day;
    }
    if (this.history && (won || newHomeSupplied || checkpointDue)) this.captureCheckpoint();
    if (won) this.emit('districtEstablished', this.victoryDay);
  }

  public getOrderProgress(order: DistrictOrder): number {
    if (order.measure === 'population') return this.resources.population;
    if (order.measure === 'day') return this.day;
    return this.getOperationalCount(order.measure);
  }

  public getOperationalCount(type: BuildingType): number {
    return this.buildings.filter(
      (building) => building.type === type && this.connectionChecker?.(building).isFullyOperational
    ).length;
  }

  private settleSuppliedHomes(animate = true): void {
    for (const home of this.buildings) {
      if (home.type !== 'microrayon' || home.settled || !this.connectionChecker?.(home).isFullyOperational) continue;
      home.settled = true;
      this.emit('homeSettled', { home, animate });
    }
  }

  private advanceOrders(grantRewards = true): void {
    let order = DISTRICT_ORDERS[this.completedOrders];
    while (order && this.getOrderProgress(order) >= order.target) {
      this.completedOrders++;
      if (grantRewards && order.reward) {
        const { resource, amount } = order.reward;
        const capacity =
          resource === 'population'
            ? this.getOperationalCount('microrayon') * HOUSING_CAPACITY_PER_MICRORAYON
            : RESOURCE_CAPS[resource]!;
        this.resources[resource] += Math.max(
          0,
          Math.min(amount, capacity - this.resources[resource])
        );
      }
      if (grantRewards) this.emit('orderComplete', order);
      order = DISTRICT_ORDERS[this.completedOrders];
    }
  }

  public isGameOver(): boolean {
    return this.gameOver;
  }

  public getGameOverReason(): GameOverReason | undefined {
    return this.gameOverReason;
  }

  public getBuildings(): readonly Building[] {
    return this.buildings;
  }

  public getConstructionCount(): number {
    return this.buildingIdCounter - this.starterBuildingCount;
  }

  public placeStarterDistrict(): void {
    for (const { type, x, z } of STARTER_DISTRICT) {
      if (this.placeBuilding(type, x, z)) this.starterBuildingCount++;
    }
  }

  public getState(): GameStateData {
    return {
      resources: { ...this.resources },
      reactor: { ...this.reactor },
      buildings: [...this.buildings],
      day: this.day,
      gameOver: this.gameOver,
      gameOverReason: this.gameOverReason
    };
  }

  public getResourceTrend(): Readonly<ResourceTrend> {
    return this.resourceTrend;
  }

  public getSeason(): Season {
    return seasonOn(this.day);
  }

  public getSeasonMultiplier(): number {
    const baseMult = SEASON_HEAT_MULTIPLIER[this.getSeason()];

    // Each year (120 days), winter gets 10% harder
    const yearsElapsed = Math.floor((this.day - 1) / (SEASON_LENGTH * 4));
    const winterEscalation = this.getSeason() === 'winter' ? yearsElapsed * 0.1 : 0;

    return baseMult + winterEscalation;
  }

  /**
   * Calculate population-based consumption penalty.
   * More people = higher per-capita consumption, creating pressure as population grows.
   * Every 50 people above 100 adds 3% consumption.
   * At 100 pop: 1.0× (baseline)
   * At 200 pop: 1.06× consumption
   * At 500 pop: 1.24× consumption
   * At 1000 pop: 1.54× consumption
   */
  public getPopulationEfficiencyPenalty(): number {
    const pop = this.resources.population;
    if (pop <= 100) return 1.0;

    const excessPop = pop - 100;
    return 1 + (excessPop / 50) * 0.03;
  }

  // ============================================
  // Building Management
  // ============================================

  /**
   * Returns the effective cost for placing a building.
   * First reactor is free to prevent energy deadlock.
   * Returns null if building limit is reached.
   */
  public getEffectiveCost(type: BuildingType, lot?: GridPosition): Partial<Resources> | null {
    const count = this.buildings.filter((b) => b.type === type).length;
    const maxAllowed = BUILDING_MAX_ALLOWED[type];

    // Return null if max limit reached (can't build more)
    if (maxAllowed !== undefined && count >= maxAllowed) {
      return null;
    }

    // Check scaling limits (e.g., thermal plants require microrayons)
    const scalingLimit = BUILDING_SCALING_LIMITS[type];
    if (scalingLimit) {
      const requiredCount = this.buildings.filter(
        (b) => b.type === scalingLimit.requiredBuilding
      ).length;
      const maxAllowedByScaling =
        scalingLimit.freeCount + Math.floor(requiredCount / scalingLimit.countPerAllowed);

      if (count >= maxAllowedByScaling) {
        return null;
      }
    }

    // First reactor is free
    if (type === 'reactor' && count === 0) {
      return {};
    }

    // Apply scaling: each building costs 15% more than the previous
    const baseCost = BUILDING_COSTS[type];
    const discount = type === 'microrayon' && lot && this.canDevelopInlandHome(lot.x, lot.z)
      ? STREET_HOME_DISCOUNT : 0;
    const scalingMultiplier = 1 + count * COST_SCALING_FACTOR;

    const scaledCost: Partial<Resources> = {};
    for (const [resource, amount] of Object.entries(baseCost)) {
      if (amount !== undefined) {
        const standard = Math.ceil(amount * scalingMultiplier);
        scaledCost[resource as keyof Resources] = Math.ceil(standard * (1 - discount));
      }
    }

    return scaledCost;
  }

  public canPlaceBuilding(
    type: BuildingType,
    gridX: number,
    gridZ: number,
    tileType: TileType,
    requireResources = true
  ): { canPlace: boolean; reason?: string } {
    // Check if game is over
    if (this.gameOver) {
      return { canPlace: false, reason: 'Game is over' };
    }

    if (this.hasStreet(gridX, gridZ) || this.fixedSiteChecker?.(type, gridX, gridZ)) {
      return { canPlace: false, reason: 'Tile is already occupied' };
    }

    // Check tile type compatibility
    const allowedTiles = BUILDING_PLACEMENT[type];
    if (!allowedTiles.includes(tileType)) {
      return {
        canPlace: false,
        reason: `${type} cannot be placed on ${tileType}`
      };
    }

    // Pumps must be near the coastline
    if (type === 'pump') {
      const coastlineZ = getCoastlineZ(gridX);
      const distanceFromCoast = coastlineZ - gridZ;
      if (distanceFromCoast > MAX_PUMP_DISTANCE_FROM_COAST) {
        return {
          canPlace: false,
          reason: 'Pump must be placed near the coastline'
        };
      }
    }

    // Check if tile is occupied
    const occupied = this.buildings.some((b) => b.gridX === gridX && b.gridZ === gridZ);
    if (occupied) {
      return { canPlace: false, reason: 'Tile is already occupied' };
    }

    if (this.civicProject && overlapsSite(this.civicProject, gridX, gridZ)) {
      return { canPlace: false, reason: 'Civic project lot is occupied' };
    }

    // Check minimum spacing between buildings
    const tooClose = this.buildings.some((b) => overlapsSite(b, gridX, gridZ));
    if (tooClose) {
      return { canPlace: false, reason: 'Too close to another building' };
    }

    // Check if max limit reached
    const cost = this.getEffectiveCost(type, requireResources ? { x: gridX, z: gridZ } : undefined);
    if (cost === null) {
      return { canPlace: false, reason: 'Maximum limit reached' };
    }

    // Check scaling limits (e.g., thermal plants require microrayons)
    const scalingLimit = BUILDING_SCALING_LIMITS[type];
    if (scalingLimit) {
      const currentCount = this.buildings.filter((b) => b.type === type).length;
      const requiredCount = this.buildings.filter(
        (b) => b.type === scalingLimit.requiredBuilding
      ).length;
      const maxAllowedByScaling =
        scalingLimit.freeCount + Math.floor(requiredCount / scalingLimit.countPerAllowed);

      if (currentCount >= maxAllowedByScaling) {
        return {
          canPlace: false,
          reason: `Need ${scalingLimit.countPerAllowed} more ${scalingLimit.requiredBuilding}s`
        };
      }
    }

    // Preview a physical site even while the city is saving up to build it.
    if (!requireResources) return { canPlace: true };
    for (const [resource, amount] of Object.entries(cost)) {
      if (this.resources[resource as keyof Resources] < (amount ?? 0)) {
        return { canPlace: false, reason: `Not enough ${resource}` };
      }
    }

    return { canPlace: true };
  }

  public placeBuilding(
    type: BuildingType,
    gridX: number,
    gridZ: number,
    describeMissing?: (building: Building) => readonly PipeType[]
  ): Building | null {
    if (this.hasStreet(gridX, gridZ) || this.fixedSiteChecker?.(type, gridX, gridZ)) return null;
    // Deduct costs
    const cost = this.getEffectiveCost(type, { x: gridX, z: gridZ });
    if (cost === null) {
      return null; // Max limit reached
    }
    for (const [resource, amount] of Object.entries(cost)) {
      this.resources[resource as keyof Resources] -= amount ?? 0;
    }

    // Create building
    const building: Building = {
      id: `building_${this.buildingIdCounter++}`,
      type,
      gridX,
      gridZ
    };

    this.buildings.push(building);
    this.extendStreetTo(type, gridX, gridZ);
    this.emit('buildingPlaced', building);
    this.settleSuppliedHomes();
    this.checkInlandHome();
    this.advanceOrders();
    this.checkInlandQuarter();
    // Player placements provide the allocated utilities after the network settles.
    // Include the journal entry in any checkpoint triggered by this action.
    if (describeMissing) {
      this.recordAction('built', type, { gridX, gridZ, buildingId: building.id, missing: describeMissing(building) });
    }
    // The clock stays on day one during the guide, so the usual five-day checkpoint never fires.
    this.checkDistrictGoal(this.firstShift);
    this.emit('resourceChange', this.resources);
    // Restoring a saved mesh also emits buildingPlaced. Only new construction reaches here.
    this.emit('buildingConstructed', building);
    return building;
  }

  public removeBuilding(buildingId: string, source?: 'player'): boolean {
    const index = this.buildings.findIndex((b) => b.id === buildingId);
    if (index === -1) return false;

    const [removed] = this.buildings.splice(index, 1);
    this.emit('buildingRemoved', removed);
    this.settleSuppliedHomes();
    this.checkInlandHome();
    this.checkInlandQuarter();
    if (source === 'player') {
      this.recordAction('demolished', removed.type, { gridX: removed.gridX, gridZ: removed.gridZ, buildingId });
    }
    this.checkDistrictGoal();
    this.emit('resourceChange', this.resources);
    return true;
  }

  public getBuildingAt(gridX: number, gridZ: number): Building | undefined {
    return this.buildings.find((b) => b.gridX === gridX && b.gridZ === gridZ);
  }

  // ============================================
  // Simulation Tick
  // ============================================

  public tick(): void {
    if (this.gameOver) return;

    this.previousResources = { ...this.resources };
    const prevSeason = this.getSeason();

    const { runningDistillers } = this.processBuildings(this.resources);
    this.processMaintenanceCosts();
    this.processPopulation();
    this.processReactor(runningDistillers);

    // Apply resource caps to prevent unbounded accumulation
    for (const [resource, cap] of Object.entries(RESOURCE_CAPS)) {
      if (cap !== undefined) {
        const key = resource as keyof Resources;
        this.resources[key] = Math.min(this.resources[key], cap);
      }
    }

    this.checkFailStates();

    if (!this.gameOver) {
      this.day++;
      this.unloadHarborRun();
      const newSeason = this.getSeason();
      if (prevSeason === 'winter' && newSeason === 'spring') this.heatRepairDays = null;
      this.advanceOrders();
      this.advanceFieldSeason();
      this.calculateTrend();

      if (newSeason !== prevSeason) {
        this.emit('seasonChange', {
          season: newSeason,
          multiplier: SEASON_HEAT_MULTIPLIER[newSeason]
        });
      }

      this.emit('dayAdvance', this.day);
      this.emit('resourceChange', this.resources);
      this.emit('resourceTrend', this.resourceTrend);
      if (this.waterRepairDays === WATER_REPAIR_DAYS) {
        this.recordAction('shortage', 'freshWater');
        this.emit('waterShortage');
      }
      if (this.heatRepairDays === HEAT_REPAIR_DAYS) {
        this.recordAction('shortage', 'heat');
        this.emit('heatShortage');
      }
      this.checkDistrictGoal((this.day - 1) % CHECKPOINT_INTERVAL === 0);
    }
  }

  private processMaintenanceCosts(): void {
    // All buildings consume maintenance costs (primarily electricity)
    for (const building of this.buildings) {
      const maintenance = BUILDING_MAINTENANCE[building.type];
      for (const [resource, amount] of Object.entries(maintenance)) {
        if (amount !== undefined) {
          this.resources[resource as keyof Resources] -= amount;
        }
      }
    }
  }

  private calculateTrend(): void {
    this.resourceTrend = {
      seawater: this.resources.seawater - this.previousResources.seawater,
      freshWater: this.resources.freshWater - this.previousResources.freshWater,
      heat: this.resources.heat - this.previousResources.heat,
      electricity: this.resources.electricity - this.previousResources.electricity,
      population: this.resources.population - this.previousResources.population,
      happiness: this.resources.happiness - this.previousResources.happiness
    };
  }

  private processPopulation(): void {
    const { happiness, freshWater, population } = this.resources;

    if (population <= 0) return;

    // Count connected microrayons for housing capacity
    const connectedMicrorayons = this.getOperationalCount('microrayon');

    if (connectedMicrorayons === 0) return;

    const housingCapacity = connectedMicrorayons * HOUSING_CAPACITY_PER_MICRORAYON;

    // Growth: Only when happy AND have water AND below housing capacity
    if (happiness > 60 && freshWater > 20 && population < housingCapacity) {
      const maxGrowth = Math.max(1, Math.floor(population * 0.02));
      const roomLeft = housingCapacity - population;
      const growth = Math.min(maxGrowth, roomLeft);
      this.resources.population += growth;
      this.emit('populationChange', { delta: growth, reason: 'growth' });
    }
    // Decline: When unhappy OR low water (heat removed - always abundant)
    else if (happiness < 40 || freshWater < 15) {
      const decline = Math.max(1, Math.floor(population * 0.05));
      this.resources.population = Math.max(0, population - decline);
      this.emit('populationChange', { delta: -decline, reason: 'decline' });
    }
  }

  private processBuildings(stock: Resources) {
    // Supply power and heat before the pumps, desalination plants and homes draw on them.
    const buildingCounts: Record<BuildingType, number> = {
      reactor: 0,
      thermal_plant: 0,
      pump: 0,
      distiller: 0,
      microrayon: 0,
      water_tank: 0
    };
    const heatChange = { ...buildingCounts };

    let connectedMicrorayons = 0;
    let heatedHomes = 0;
    let weatherproofedMicrorayons = 0;
    let disconnectedMicrorayons = 0;

    for (const building of this.buildings) {
      // Distillers only produce when fully connected (pump + reactor)
      if (building.type === 'distiller') {
        if (this.connectionChecker && this.connectionChecker(building).isFullyOperational) {
          buildingCounts[building.type]++;
        }
      } else if (building.type === 'microrayon') {
        // Microrayons need connection to distiller for happiness
        const supply = this.connectionChecker?.(building);
        if (supply?.hasHeat !== false) heatedHomes++;
        if (supply?.isFullyOperational) {
          connectedMicrorayons++;
          if (building.weatherproofed) weatherproofedMicrorayons++;
          buildingCounts[building.type]++;
        } else {
          disconnectedMicrorayons++;
          // Disconnected microrayons do NOT consume resources - they're not operational
          // They only cause happiness penalty
        }
      } else {
        buildingCounts[building.type]++;
      }
    }

    const seasonMultiplier = this.getSeasonMultiplier();
    const eventModifiers = this.getEventModifiers();
    // Combine season and event heat multipliers
    const heatingEfficiency =
      this.civicProject?.kind === 'district_heating' ? 1 - CIVIC_SAVINGS : 1;
    const totalHeatMultiplier =
      seasonMultiplier * eventModifiers.heatMultiplier * heatingEfficiency;
    // Population-based consumption penalty for microrayons
    const populationPenalty = this.getPopulationEfficiencyPenalty();

    let runningDistillers = 0;
    for (const type of Object.keys(buildingCounts) as BuildingType[]) {
      const count = buildingCounts[type];
      if (count === 0) continue;

      const heatBefore = stock.heat;
      const production = BUILDING_PRODUCTION[type];
      const inputs = Object.entries(production.consumes) as [keyof Resources, number][];
      let running = count;
      // Plants share the available inputs. Homes still draw their full daily demand.
      if (type !== 'microrayon') {
        for (const [resource, baseAmount] of inputs) {
          const perPlant = resource === 'heat' ? baseAmount * totalHeatMultiplier : baseAmount;
          if (perPlant === 0) continue;
          const available = Math.max(0, Math.floor(stock[resource]));
          running = Math.min(running, Math.floor(available / perPlant));
        }
      }
      if (running === 0) continue;
      if (type === 'distiller') runningDistillers = running;

      for (const [resource, baseAmount] of inputs) {
        let amount = baseAmount * running;
        if (type === 'microrayon' && resource === 'heat') {
          amount -= baseAmount * weatherproofedMicrorayons * RETROFIT_HEAT_SAVINGS;
        }
        if (resource === 'heat') amount = Math.ceil(amount * totalHeatMultiplier);
        if (type === 'microrayon') {
          if (resource === 'freshWater' && this.civicProject?.kind === 'public_garden') {
            amount *= 1 - CIVIC_SAVINGS;
          }
          amount = Math.ceil(amount * populationPenalty);
        }
        stock[resource] -= amount;
      }

      for (const [resource, amount] of Object.entries(production.produces)) {
        if (type === 'microrayon' && resource === 'happiness') continue;

        let produced = amount * running;
        if (type === 'pump' && resource === 'seawater') {
          produced = Math.floor(produced * eventModifiers.pumpEfficiency);
        }
        if (resource === 'electricity' && (type === 'reactor' || type === 'thermal_plant')) {
          produced = Math.floor(produced * eventModifiers.electricityMultiplier);
        }
        if (type === 'distiller' && resource === 'freshWater') {
          produced = Math.floor(produced * (eventModifiers.waterMultiplier ?? 1));
        }
        stock[resource as keyof Resources] += produced;
      }
      heatChange[type] = stock.heat - heatBefore;
    }

    // Handle microrayon happiness separately based on connection status
    // Connected microrayons produce happiness, disconnected ones deduct it
    const happinessGain = connectedMicrorayons * 1;
    const happinessLoss = disconnectedMicrorayons * 2;
    const eveningBus = this.passengerRoute?.destination === 'abay' ? ABAY_MORALE_BONUS : 0;
    stock.happiness += happinessGain - happinessLoss + eventModifiers.happinessBonus + eveningBus;

    // Clamp happiness to 0-100 range
    stock.happiness = Math.max(0, Math.min(100, stock.happiness));
    return { runningDistillers, heatChange, heatedHomes, totalHomes: connectedMicrorayons + disconnectedMicrorayons };
  }

  private processReactor(runningDistillers: number): void {
    const reactorCount = this.buildings.filter((b) => b.type === 'reactor').length;
    if (reactorCount > 0) {
      const heatGenerated = reactorCount * 1;
      const coolingCapacity = runningDistillers * 0.8;

      this.reactor.temperature = Math.max(
        0,
        this.reactor.temperature + heatGenerated - coolingCapacity
      );
      this.reactor.coolingActive = runningDistillers > 0;

      if (this.reactor.temperature >= 80 && this.reactor.temperature < 100) {
        this.emit('reactorWarning', this.reactor.temperature);
      }
    }
  }

  private checkFailStates(): void {
    if (this.reactor.temperature >= 100) {
      this.triggerGameOver('meltdown');
      return;
    }

    const missedHeating =
      this.getSeason() === 'winter' &&
      this.resources.population > 0 &&
      ((this.resources.heat < 0 && this.buildings.some((b) => b.type === 'microrayon')) ||
        this.hasUnheatedResidents());
    this.waterRepairDays = remainingRepairDays(
      this.resources.freshWater < 0,
      this.waterRepairDays,
      WATER_REPAIR_DAYS
    );
    this.heatRepairDays = remainingRepairDays(missedHeating, this.heatRepairDays, HEAT_REPAIR_DAYS);
    this.resources.freshWater = Math.max(0, this.resources.freshWater);
    this.resources.heat = Math.max(0, this.resources.heat);
    if (this.waterRepairDays === 0) {
      this.triggerGameOver('drought');
      return;
    }
    if (this.heatRepairDays === 0) {
      this.triggerGameOver('freeze');
      return;
    }

    if (this.resources.population <= 0 && this.buildings.some((b) => b.type === 'microrayon')) {
      this.resources.population = 0;
      this.triggerGameOver('extinction');
      return;
    }

    if (this.resources.happiness <= 0 && this.resources.population > 0) {
      this.resources.happiness = 0;
      this.triggerGameOver('revolt');
      return;
    }
  }

  private triggerGameOver(reason: GameOverReason): void {
    this.gameOver = true;
    this.gameOverReason = reason;
    this.calculateTrend();
    this.recordAction('gameOver', reason);
    this.emit('gameOver', { reason, day: this.day });
    console.log(`GAME OVER - ${reason.toUpperCase()} on Day ${this.day}`);
  }

  // ============================================
  // Reset
  // ============================================

  public reset(): void {
    this.cityId = newSaveId();
    this.history = null;
    this.historyRaw = undefined;
    this.checkpointFailed = false;
    this.lastSaveTime = 0;
    this.resources = { ...STARTING_RESOURCES };
    this.previousResources = { ...STARTING_RESOURCES };
    this.resourceTrend = {
      seawater: 0,
      freshWater: 0,
      heat: 0,
      electricity: 0,
      population: 0,
      happiness: 0
    };
    this.reactor = { temperature: 0, coolingActive: false };
    this.buildings = [];
    this.day = 1;
    this.journal.restore(undefined, this.day);
    this.completedOrders = 0;
    this.firstShift = false;
    this.firstHomeHandoff = false;
    this.nextDispatchDay = 0;
    this.passengerRoute = null;
    this.passengerDestinationLockedUntil = null;
    this.harborRun = null;
    this.waterRepairDays = null;
    this.heatRepairDays = null;
    this.civicProject = null;
    this.districtEstablished = false;
    this.victoryDay = null;
    this.inlandHomeConnected = false;
    this.streets.restore();
    this.inlandQuarterOpened = false;
    this.fieldSeason = null;
    this.emit('fieldSeasonChange', null);
    this.emit('passengerRouteChange', null);
    this.emit('civicProjectChange', null);
    this.emit('streetsChange');
    this.weatherPersistence?.restore(undefined);
    this.gameOver = false;
    this.gameOverReason = undefined;
    this.buildingIdCounter = 0;
    this.starterBuildingCount = 0;
    this.emit('resourceChange', this.resources);
    this.emit('resourceTrend', this.resourceTrend);
  }

  public recordAction(action: CityAction, subject: string, details: ActionDetails = {}): void {
    this.journal.record(this.day, this.resources, action, subject, details);
  }

  public recordBuildRejected(type: BuildingType, reason: string, lot?: { x: number; z: number }): void {
    this.recordAction('buildRejected', type, { reason, gridX: lot?.x, gridZ: lot?.z });
  }

  private citySnapshot(): CitySave {
    return {
      resources: { ...this.resources },
      reactor: { ...this.reactor },
      buildings: this.buildings.map(({ id, type, gridX, gridZ, weatherproofed, settled }) => ({
        id, type, gridX, gridZ, weatherproofed, settled
      })),
      day: this.day,
      completedOrders: this.completedOrders,
      firstShift: this.firstShift,
      firstHomeHandoff: this.firstHomeHandoff,
      nextDispatchDay: this.nextDispatchDay,
      passengerRoute: this.passengerRoute && { ...this.passengerRoute },
      passengerDestinationLockedUntil: this.getPassengerDestinationLockedUntil(),
      harborRun: this.harborRun && { ...this.harborRun },
      waterRepairDays: this.waterRepairDays,
      heatRepairDays: this.heatRepairDays,
      civicProject: this.civicProject && { ...this.civicProject },
      districtEstablished: this.districtEstablished,
      victoryDay: this.victoryDay,
      inlandHomeConnected: this.inlandHomeConnected,
      streets: this.streets.snapshot(),
      inlandQuarterOpened: this.inlandQuarterOpened,
      fieldSeason: this.fieldSeason && { ...this.fieldSeason },
      weather: this.weatherPersistence?.save(),
      buildingIdCounter: this.buildingIdCounter,
      starterBuildingCount: this.starterBuildingCount
    };
  }

  public getDiagnosticReport(describeBuilding?: (building: Building) => {
    operational: boolean;
    missing: readonly string[];
  }) {
    return {
      formatVersion: 1,
      city: this.citySnapshot(),
      actions: this.journal.snapshot(),
      gameOver: this.gameOver,
      gameOverReason: this.gameOverReason,
      resourceTrend: { ...this.resourceTrend },
      buildingStatus: this.buildings.map(building => {
        if (describeBuilding) return { id: building.id, ...describeBuilding(building) };
        const status = this.connectionChecker?.(building);
        return {
          id: building.id,
          operational: status?.isFullyOperational,
          hasHeat: building.type === 'distiller' || building.type === 'microrayon' ? status?.hasHeat : undefined
        };
      })
    };
  }

  private snapshotForStorage(): CitySave | null {
    if (this.gameOver) return null;
    const snapshot = {
      ...this.citySnapshot(), cityId: this.cityId, savedAt: this.nextSaveTime(), actions: this.journal.snapshot()
    };
    return isCitySave(snapshot) ? snapshot : null;
  }

  private nextSaveTime(): number {
    this.lastSaveTime = Math.max(Date.now(), this.lastSaveTime + 1);
    return this.lastSaveTime;
  }

  public save(): boolean {
    try {
      const snapshot = this.snapshotForStorage();
      if (!snapshot) return false;
      writeManualSave(snapshot);
      return true;
    } catch {
      return false;
    }
  }

  private reportCheckpointFailure(): false {
    const firstFailure = !this.checkpointFailed;
    this.checkpointFailed = true;
    if (firstFailure) this.emit('checkpointError');
    return false;
  }

  public hasCheckpointError(): boolean {
    return this.checkpointFailed;
  }

  private persistHistory(next: CheckpointHistory): boolean {
    try {
      if (this.historyRaw === undefined) this.historyRaw = readHistory().raw;
      const written = writeHistory(next, this.historyRaw);
      if (written === null) return this.reportCheckpointFailure();
      this.history = next;
      this.historyRaw = written;
      this.checkpointFailed = false;
      this.emit('checkpointChange');
      return true;
    } catch { return this.reportCheckpointFailure(); }
  }

  private captureCheckpoint(): boolean {
    if (!this.history) return false;
    try {
      const city = this.snapshotForStorage();
      if (!city) return this.gameOver ? false : this.reportCheckpointFailure();
      return this.persistHistory({
        cityId: this.cityId, updatedAt: city.savedAt!, entries: withCheckpoint(this.history.entries, city)
      });
    } catch { return this.reportCheckpointFailure(); }
  }

  // Called after the new waterfront is fully built. Looking at the title or resetting a
  // simulation object leaves the last city and the player's manual save untouched.
  public beginCheckpointHistory(): boolean {
    if (this.gameOver || this.history) return false;
    this.history = { cityId: this.cityId, updatedAt: 0, entries: [] };
    return this.captureCheckpoint();
  }

  public saveVictoryCheckpoint(): boolean {
    if (this.gameOver || !this.districtEstablished) return false;
    return this.history ? this.captureCheckpoint() : this.beginCheckpointHistory();
  }

  public getCheckpoints(): SavePoint[] {
    try {
      const { history } = readHistory();
      const points = checkpointPoints(history);
      if (!this.history) return points;
      if (history?.cityId !== this.cityId) return [];
      // If the rewind was successful but persisting it failed, offer only checkpoints
      // from the chosen branch that are still present on disk.
      const kept = new Set(this.history.entries.map(entry => entry.id));
      return points.filter(point => kept.has(point.id));
    } catch { return []; }
  }

  public resumeLatest(): boolean {
    return resumeCandidates().some(point => this.loadSavePoint(point));
  }

  public loadSavePoint(point: SavePoint): boolean {
    if (point.source === 'checkpoint') return this.loadCheckpoint(point.id);
    const saved = readManualSave();
    return !!saved && saved.day === point.day && (saved.savedAt ?? 0) === point.savedAt &&
      manualFingerprint(saved) === point.manualFingerprint && this.restoreManualSave(saved);
  }

  public load(): boolean {
    const saved = readManualSave();
    return !!saved && this.restoreManualSave(saved);
  }

  private restoreManualSave(saved: CitySave): boolean {
    if (!this.restoreCity(saved)) return false;
    this.cityId = saved.cityId ?? newSaveId();
    this.lastSaveTime = Math.max(this.lastSaveTime, saved.savedAt ?? 0);
    this.history = { cityId: this.cityId, updatedAt: 0, entries: [] };
    this.historyRaw = undefined;
    try {
      const { raw, history } = readHistory();
      this.historyRaw = raw;
      if (history?.cityId === this.cityId) this.history.entries = history.entries.filter(e => e.city.day < saved.day);
      // Don't replace unrecognizable history merely by opening a manual save.
      if (raw !== null && !history) return true;
      this.captureCheckpoint();
    } catch { this.reportCheckpointFailure(); }
    return true;
  }

  public loadCheckpoint(id?: string): boolean {
    try {
      const { raw, history } = readHistory();
      if (!history) return false;
      for (const [index, entry] of history.entries.entries()) {
        if (id !== undefined && entry.id !== id) continue;
        if (!this.restoreCity(structuredClone(entry.city))) continue;
        this.cityId = history.cityId;
        this.historyRaw = raw;
        this.lastSaveTime = Math.max(this.lastSaveTime, history.updatedAt);
        this.history = { ...history, entries: history.entries.slice(index) };
        this.persistHistory({ ...this.history, updatedAt: this.nextSaveTime() });
        return true;
      }
    } catch { return false; }
    return false;
  }

  private restoreCity(data: CitySave): boolean {
    try {
      if (this.weatherPersistence && !this.weatherPersistence.restore(data.weather)) return false;

      this.resources = data.resources;
      this.previousResources = { ...data.resources };
      this.reactor = data.reactor;
      const previousBuildings = this.buildings;
      this.buildings = [];
      for (const building of previousBuildings) this.emit('buildingRemoved', building);
      this.completedOrders = data.completedOrders ?? 0;
      this.firstShift = data.firstShift ?? false;
      this.firstHomeHandoff = data.firstHomeHandoff ?? false;
      this.nextDispatchDay = data.nextDispatchDay ?? 0;
      this.passengerRoute = data.passengerRoute ?? null;
      this.passengerDestinationLockedUntil = data.passengerDestinationLockedUntil ?? null;
      this.harborRun = data.harborRun ?? null;
      this.waterRepairDays = data.waterRepairDays ?? null;
      this.heatRepairDays = data.heatRepairDays ?? null;
      this.civicProject = data.civicProject ?? null;
      this.districtEstablished = data.districtEstablished ?? false;
      this.victoryDay = data.victoryDay ?? null;
      this.inlandHomeConnected = data.inlandHomeConnected ?? false;
      this.streets.restore(data.streets);
      this.inlandQuarterOpened = data.inlandQuarterOpened ?? false;
      this.fieldSeason = data.fieldSeason ?? null;
      this.day = data.day;
      this.journal.restore(data.actions, this.day);
      this.buildingIdCounter = data.buildingIdCounter ?? 0;
      for (const { id } of data.buildings) {
        const suffix = /^building_(\d+)$/.exec(id)?.[1];
        if (suffix) this.buildingIdCounter = Math.max(this.buildingIdCounter, Number(suffix) + 1);
      }
      this.starterBuildingCount = data.starterBuildingCount ?? inferStarterBuildingCount(data, this.buildingIdCounter);
      this.gameOver = false;
      this.gameOverReason = undefined;
      this.resourceTrend = {
        seawater: 0,
        freshWater: 0,
        heat: 0,
        electricity: 0,
        population: 0,
        happiness: 0
      };

      for (const b of data.buildings) {
        const building: Building = {
          id: b.id,
          type: b.type,
          gridX: b.gridX,
          gridZ: b.gridZ,
          weatherproofed: b.weatherproofed,
          settled: b.settled
        };
        this.buildings.push(building);
        this.emit('buildingPlaced', building);
      }

      // Legacy cities keep their saved balances while receiving credit for existing infrastructure.
      this.settleSuppliedHomes(false);
      this.checkInlandHome();
      this.advanceOrders(data.completedOrders !== undefined);
      this.firstHomeHandoff &&= this.needsFirstIndependentHome();
      this.emit('civicProjectChange', this.civicProject);
      this.emit('fieldSeasonChange', this.fieldSeason);
      this.emit('passengerRouteChange', this.passengerRoute);
      this.emit('streetsChange');
      // Old cities can have completed the waterfront before victory dates were recorded.
      this.districtEstablished ||= this.meetsVictoryConditions();
      this.emit('resourceChange', this.resources);
      this.emit('seasonChange', {
        season: this.getSeason(),
        multiplier: this.getSeasonMultiplier()
      });
      this.emit('resourceTrend', this.resourceTrend);
      this.recordAction('loaded', 'city', {
        reason: Array.isArray(data.actions) ? 'Saved city' : 'Earlier actions were not recorded'
      });
      this.emit('cityLoaded');
      return true;
    } catch {
      return false;
    }
  }

  public hasSave(): boolean {
    return readManualSave() !== null;
  }

  public deleteSave(): void {
    deleteManualSave();
  }
}

// Singleton instance
export const gameState = new GameState();
