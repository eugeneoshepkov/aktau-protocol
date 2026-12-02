import { afterEach, beforeEach, expect, test } from 'bun:test';
import { GameState, HEAT_REPAIR_DAYS } from '../src/simulation/GameState';
import { DISTRICT_ORDERS } from '../src/simulation/DistrictPlan';
import { STARTING_RESOURCES, type Building, type BuildingType, type Resources } from '../src/types';

let saved: Map<string, string>;
let previousStorage: PropertyDescriptor | undefined;

beforeEach(() => {
  previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  saved = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value)
    }
  });
});

afterEach(() => {
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

function district(options: {
  day: number;
  homes: number;
  reactor?: boolean;
  stations?: number;
  distillers?: number;
  pumps?: number;
  sealedHomes?: number;
  districtHeating?: boolean;
  resources?: Partial<Resources>;
}): GameState {
  const buildings: Building[] = [];
  function row(type: BuildingType, count: number, gridZ: number) {
    for (let i = 0; i < count; i++) {
      buildings.push({
        id: type + i, type, gridX: 26 + 2 * i, gridZ,
        weatherproofed: type === 'microrayon' && i < (options.sealedHomes ?? 0) ? true : undefined
      });
    }
  }
  row('reactor', options.reactor ? 1 : 0, 12);
  row('pump', options.pumps ?? 0, 5);
  row('distiller', options.distillers ?? 0, 14);
  row('thermal_plant', options.stations ?? 0, 16);
  row('microrayon', options.homes, 18);
  saved.set('aktau-save', JSON.stringify({
    day: options.day, buildings, reactor: { temperature: 0, coolingActive: false },
    resources: { ...STARTING_RESOURCES, ...options.resources },
    completedOrders: DISTRICT_ORDERS.length,
    civicProject: options.districtHeating ? { kind: 'district_heating', gridX: 48, gridZ: 40 } : null
  }));
  const city = new GameState();
  city.setConnectionChecker(() => ({ isFullyOperational: true, hasHeat: true }));
  expect(city.load()).toBe(true);
  return city;
}

function setWeather(city: GameState, heatMultiplier: number): void {
  city.setEventModifiersGetter(() => ({
    pumpEfficiency: 1, heatMultiplier, electricityMultiplier: 1, happinessBonus: 0
  }));
}

test('winter drawdown is visible at a full reserve, before a blizzard turns it into a missed delivery', () => {
  const city = district({
    day: 106, homes: 8, reactor: true, stations: 3, pumps: 5, distillers: 5,
    resources: { heat: 200, population: 400, seawater: 200, freshWater: 200 }
  });
  const healthy = city.getState();
  expect(city.getHeatBudget()).toMatchObject({
    reserve: 200, reactorHeat: 70, stationHeat: 90, production: 160, homeDemand: 95,
    distillerDemand: 80, demand: 175, margin: -15, daysOfCover: 13, unheatedHomes: 0, status: 'drawing'
  });
  expect(city.getState()).toEqual(healthy);
  for (const reserve of [185, 170, 155, 140]) {
    const forecast = city.getHeatBudget();
    city.tick();
    expect(city.getResources().heat).toBe(forecast.reserve + forecast.margin);
    expect(city.getResources().heat).toBe(reserve);
  }
  expect(city.getDay()).toBe(110);
  setWeather(city, 2);
  expect(city.getHeatBudget()).toMatchObject({
    reserve: 140, production: 160, homeDemand: 189, distillerDemand: 160, demand: 349,
    margin: -189, daysOfCover: 0, status: 'urgent'
  });
  city.tick();
  expect(city.getResources().heat).toBe(0);
  expect(city.getHeatRepairDays()).toBe(HEAT_REPAIR_DAYS);
  expect(city.getHeatBudget().status).toBe('repair');
});

test('the heat forecast accounts for running plants when electricity, seawater or heat limits the next tick', () => {
  const city = district({
    day: 95, homes: 8, stations: 3, reactor: true, distillers: 3,
    resources: { electricity: 0, seawater: 12, heat: 20, population: 100 }
  });
  // The reactor can start two stations. One distiller can draw seawater.
  expect(city.getHeatBudget()).toMatchObject({
    production: 130, reactorHeat: 70, stationHeat: 60, homeDemand: 80, distillerDemand: 16,
    demand: 96, margin: 34, daysOfCover: null, status: 'steady'
  });
  city.tick();
  expect(city.getResources().heat).toBe(54);

  const coldPlants = district({ day: 100, homes: 0, distillers: 3, resources: { heat: 20, seawater: 200 } });
  // The heat available can run only the first of the three connected distillers.
  expect(coldPlants.getHeatBudget()).toMatchObject({ production: 0, distillerDemand: 16, demand: 16, margin: -16 });
  coldPlants.tick();
  expect(coldPlants.getResources().heat).toBe(4);
});

test('retrofits, district heating and population affect the forecast with the same rounding as the simulation', () => {
  const city = district({
    day: 106, reactor: true, homes: 3, sealedHomes: 2, distillers: 2, districtHeating: true,
    resources: { population: 250, heat: 50 }
  });
  setWeather(city, 1.5);
  // 2.3 equivalent blocks, winter, a cold snap, 25% civic savings, then the population penalty.
  expect(city.getHeatBudget()).toMatchObject({ production: 70, homeDemand: 29, distillerDemand: 36, margin: 5 });
  city.tick();
  expect(city.getResources().heat).toBe(55);
});

test('only occupied unheated blocks raise a connection warning; restoring heat clears the repair on the next tick', () => {
  const city = district({ day: 106, homes: 2, reactor: true, resources: { population: 50, heat: 200 } });
  city.setConnectionChecker(b => ({ isFullyOperational: b.id !== 'microrayon1', hasHeat: b.id !== 'microrayon1' }));
  expect(city.getHeatBudget()).toMatchObject({ unheatedHomes: 0, homeDemand: 10, status: 'steady' });
  city.addResources({ population: 1 });
  expect(city.getHeatBudget()).toMatchObject({ unheatedHomes: 1, status: 'unserved' });
  city.tick();
  expect(city.getResources().heat).toBe(200);
  expect(city.getHeatBudget().status).toBe('repair');
  city.setConnectionChecker(() => ({ isFullyOperational: true, hasHeat: true }));
  expect(city.getHeatBudget()).toMatchObject({ unheatedHomes: 0, status: 'repair' });
  city.tick();
  expect(city.getHeatBudget()).toMatchObject({ unheatedHomes: 0, margin: 50, status: 'steady' });
});

test('coverage counts full remaining winter deliveries and a balanced city can run on an empty reserve', () => {
  const balanced = district({ day: 96, homes: 3, stations: 1, resources: { heat: 0 } });
  expect(balanced.getHeatBudget()).toMatchObject({ reserve: 0, production: 30, demand: 30, daysOfCover: null, status: 'steady' });
  balanced.tick();
  expect(balanced.getHeatRepairDays()).toBeNull();

  const early = district({ day: 117, homes: 1, resources: { heat: 20 } });
  expect(early.getHeatBudget()).toMatchObject({ margin: -10, daysOfCover: 2, status: 'urgent' });
  const last = district({ day: 120, homes: 1, resources: { heat: 10 } });
  expect(last.getHeatBudget()).toMatchObject({ margin: -10, daysOfCover: 1, status: 'steady' });
  last.tick();
  expect(last.getHeatRepairDays()).toBeNull();
  expect(last.getHeatBudget()).toMatchObject({ margin: -5, daysOfCover: 0, status: 'steady' });
});

test('new warnings stop at the spring thaw but the last playable winter repair is still forecast', () => {
  const coast = district({ day: 119, homes: 1, resources: { heat: 10 } });
  expect(coast.getHeatBudget()).toMatchObject({ daysOfCover: 1, status: 'steady' });
  coast.tick();
  expect(coast.getHeatBudget()).toMatchObject({ daysOfCover: 0, status: 'steady' });
  coast.setConnectionChecker(() => ({ isFullyOperational: false, hasHeat: false }));
  expect(coast.getHeatBudget()).toMatchObject({ unheatedHomes: 1, status: 'steady' });
  coast.tick();
  expect(coast.getDay()).toBe(121);
  expect(coast.getHeatRepairDays()).toBeNull();

  const repair = district({ day: 119, homes: 1, resources: { heat: 0 } });
  expect(repair.getHeatBudget().status).toBe('urgent');
  repair.tick();
  expect(repair.getDay()).toBe(120);
  expect(repair.getHeatBudget().status).toBe('repair');
  expect(repair.getHeatRepairDays()).toBe(HEAT_REPAIR_DAYS);
});
