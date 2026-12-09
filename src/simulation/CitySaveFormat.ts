import { BUILDING_COSTS, GRID_SIZE, STARTING_RESOURCES, type Building, type Resources, type ReactorState } from '../types';
import type { GridPosition } from '../grid/GridCoords';
import { getTileTypeAt } from '../grid/TileTypes';
import { CHARTER_DAY, DISTRICT_ORDERS, FIRST_SHIFT_ORDERS, CIVIC_PROJECTS, fieldPhaseOn, overlapsSite, type CivicProject, type FieldSeason } from './DistrictPlan';
import { HEAT_REPAIR_DAYS, WATER_REPAIR_DAYS, seasonOn } from './CityCalendar';
import { HARBOR_UNLOCK_ORDERS, harborOffersOn, isHarborRun, type HarborRun } from './HarborRun';
import { isPassengerRoute, type PassengerRoute } from './PassengerRoute';
import { STREET_UNLOCK_ORDERS, isStreetLayout, streetKey } from './StreetNetwork';
import { isWeatherSnapshot } from './WeatherSave';

export interface CitySave {
  cityId?: string;
  savedAt?: number;
  resources: Resources;
  reactor: ReactorState;
  buildings: Building[];
  day: number;
  buildingIdCounter?: number;
  starterBuildingCount?: number;
  completedOrders?: number;
  firstShift?: boolean;
  firstHomeHandoff?: boolean;
  nextDispatchDay?: number;
  passengerRoute?: PassengerRoute | null;
  passengerDestinationLockedUntil?: number | null;
  harborRun?: HarborRun | null;
  waterRepairDays?: number | null;
  heatRepairDays?: number | null;
  weather?: unknown;
  actions?: unknown;
  civicProject?: CivicProject | null;
  districtEstablished?: boolean;
  victoryDay?: number | null;
  inlandHomeConnected?: boolean;
  streets?: GridPosition[];
  inlandQuarterOpened?: boolean;
  fieldSeason?: FieldSeason | null;
}

export function isCitySave(value: unknown): value is CitySave {
  const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const whole = (v: unknown): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  if (!record(value) || !record(value.resources) || !record(value.reactor)) return false;
  if (value.cityId !== undefined && (typeof value.cityId !== 'string' || !value.cityId.trim())) return false;
  if (value.savedAt !== undefined && (!whole(value.savedAt) || value.savedAt > 8_640_000_000_000_000)) return false;
  if (value.gameOver !== undefined && value.gameOver !== false) return false;
  if (value.gameOverReason != null || (value.weather !== undefined && !isWeatherSnapshot(value.weather))) return false;
  const {
    resources,
    reactor,
    buildings,
    day,
    completedOrders,
    buildingIdCounter,
    nextDispatchDay,
    waterRepairDays,
    heatRepairDays
  } = value;
  if (
    !whole(day) ||
    day < 1 ||
    typeof reactor.temperature !== 'number' || !Number.isFinite(reactor.temperature) ||
    typeof reactor.coolingActive !== 'boolean'
  )
    return false;
  // A SCRAM can add heat after today's failure checks. The final city journal entry
  // distinguishes an actual meltdown from a live reactor the player can still cool.
  const lastAction: unknown = Array.isArray(value.actions) ? value.actions.at(-1) : null;
  if (record(lastAction) && lastAction.action === 'gameOver' && lastAction.day === day &&
      whole(lastAction.step) && lastAction.step > 0) return false;
  if (!Object.keys(STARTING_RESOURCES).every((key) => Number.isFinite(resources[key])))
    return false;
  if (
    completedOrders !== undefined &&
    (!whole(completedOrders) || completedOrders > DISTRICT_ORDERS.length)
  )
    return false;
  if (value.firstShift !== undefined && typeof value.firstShift !== 'boolean') return false;
  if (value.firstHomeHandoff !== undefined && typeof value.firstHomeHandoff !== 'boolean') return false;
  if (value.firstHomeHandoff && (value.firstShift || completedOrders !== FIRST_SHIFT_ORDERS.length)) return false;
  if (buildingIdCounter !== undefined && !whole(buildingIdCounter)) return false;
  if (value.starterBuildingCount !== undefined &&
      (!whole(value.starterBuildingCount) || !whole(buildingIdCounter) || value.starterBuildingCount > buildingIdCounter)) return false;
  if (nextDispatchDay !== undefined && !whole(nextDispatchDay)) return false;
  if (value.passengerRoute != null &&
    (!completedOrders || !isPassengerRoute(value.passengerRoute))) return false;
  const run = value.harborRun;
  if (run != null && (
    (completedOrders ?? 0) < HARBOR_UNLOCK_ORDERS ||
    !isHarborRun(run, day) ||
    !harborOffersOn(run.departureDay).includes(run.cargo)
  )) return false;
  const lockedUntil = value.passengerDestinationLockedUntil;
  if (lockedUntil != null &&
    (!whole(lockedUntil) || lockedUntil <= day || lockedUntil !== nextDispatchDay ||
      value.passengerRoute?.destination !== 'maek')) return false;
  if (
    waterRepairDays != null &&
    (!whole(waterRepairDays) || waterRepairDays < 1 || waterRepairDays > WATER_REPAIR_DAYS)
  )
    return false;
  if (
    heatRepairDays != null &&
    (!whole(heatRepairDays) ||
      heatRepairDays < 1 ||
      heatRepairDays > HEAT_REPAIR_DAYS ||
      seasonOn(day) !== 'winter')
  )
    return false;
  if (!Array.isArray(buildings) || buildings.length > GRID_SIZE * GRID_SIZE) return false;
  if (typeof resources.population !== 'number' || typeof resources.happiness !== 'number') return false;
  if (resources.population > 0 && resources.happiness <= 0) return false;
  if (resources.population <= 0 && buildings.some(b => b?.type === 'microrayon')) return false;
  const ids = new Set<string>();
  const lots = new Set<number>();
  for (const building of buildings) {
    if (!record(building)) return false;
    const { id, type, gridX, gridZ, weatherproofed, settled } = building;
    if (typeof id !== 'string' || !id || ids.has(id)) return false;
    const suffix = /^building_(\d+)$/.exec(id)?.[1];
    if (suffix && !Number.isSafeInteger(Number(suffix) + 1)) return false;
    if (typeof type !== 'string' || !Object.hasOwn(BUILDING_COSTS, type)) return false;
    if (weatherproofed !== undefined && (type !== 'microrayon' || weatherproofed !== true)) return false;
    if (settled !== undefined && (type !== 'microrayon' || settled !== true)) return false;
    if (!whole(gridX) || !whole(gridZ) || gridX >= GRID_SIZE || gridZ >= GRID_SIZE) return false;
    const lot = gridX + gridZ * GRID_SIZE;
    if (lots.has(lot)) return false;
    ids.add(id);
    lots.add(lot);
  }
  const project = value.civicProject;
  if (project !== undefined && project !== null) {
    if (
      !record(project) ||
      typeof project.kind !== 'string' ||
      !Object.hasOwn(CIVIC_PROJECTS, project.kind)
    )
      return false;
    const { gridX, gridZ } = project;
    if (!whole(gridX) || !whole(gridZ) || gridX >= GRID_SIZE || gridZ >= GRID_SIZE) return false;
    if (completedOrders !== DISTRICT_ORDERS.length || getTileTypeAt(gridX, gridZ) === 'sea')
      return false;
    if (buildings.some((b) => overlapsSite(b, gridX, gridZ))) return false;
    lots.add(streetKey(gridX, gridZ));
  }
  if (value.streets !== undefined && !isStreetLayout(value.streets, lots)) return false;
  if (value.inlandQuarterOpened !== undefined &&
    (typeof value.inlandQuarterOpened !== 'boolean' ||
      (value.inlandQuarterOpened && (completedOrders ?? 0) < STREET_UNLOCK_ORDERS))) return false;
  if (value.districtEstablished !== undefined && typeof value.districtEstablished !== 'boolean')
    return false;
  if (value.victoryDay != null && (!whole(value.victoryDay) || value.victoryDay < CHARTER_DAY ||
      value.victoryDay > day || value.districtEstablished !== true)) return false;
  if (value.inlandHomeConnected !== undefined && typeof value.inlandHomeConnected !== 'boolean')
    return false;
  if (value.districtEstablished && !project) return false;
  const field = value.fieldSeason;
  if (field != null) {
    if (!value.districtEstablished || !record(field)) return false;
    if (field.phase !== 'housing') {
      const { completionDay, sentCrew } = field;
      if (!whole(completionDay) || completionDay < 1 || typeof sentCrew !== 'boolean') return false;
      if (field.phase !== fieldPhaseOn(day, completionDay)) return false;
      if (
        field.phase === 'trial' && sentCrew &&
        (!whole(nextDispatchDay) || nextDispatchDay < completionDay)
      ) return false;
    }
  }
  return true;
}
