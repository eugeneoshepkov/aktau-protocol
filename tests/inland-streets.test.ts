import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { getTileTypeAt } from '../src/grid/TileTypes';
import { DISTRICT_ORDERS, FIELD_HOUSING, STARTER_DISTRICT } from '../src/simulation/DistrictPlan';
import { GameState } from '../src/simulation/GameState';
import { BOULEVARD_ROW, INLAND_NEW_RESIDENTS, INLAND_WORKS_GRANT } from '../src/simulation/StreetNetwork';

let storage: Map<string, string>;
let previousStorage: PropertyDescriptor | undefined;

beforeEach(() => {
  previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  storage = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value)
    }
  });
});

afterEach(() => {
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

test('land development joins the street network from day one without charging for pavement', () => {
  const city = new GameState();
  city.setConnectionChecker(() => ({ isFullyOperational: true }));
  expect(city.placeBuilding('pump', 35, 9)).not.toBeNull();
  expect(city.getStreets()).toEqual([]);
  expect(city.placeBuilding('water_tank', 45, BOULEVARD_ROW)).not.toBeNull();
  expect(city.getStreets()).toEqual([]);

  // A single open corridor makes the frontage, its shared middle and its dead end unambiguous.
  city.setFixedStreetChecker(x => x !== 36);
  const lot = { x: 37, z: 25 };
  city.addResources({ electricity: -city.getResources().electricity });
  const before = { ...city.getResources() };
  expect(city.isInlandExpansionUnlocked()).toBe(false);
  expect(city.getEffectiveCost('microrayon', lot)).toEqual({ freshWater: 20, heat: 10 });
  const home = city.placeBuilding('microrayon', lot.x, lot.z)!;
  expect(home).not.toBeNull();
  expect(city.getResources()).toMatchObject({
    freshWater: before.freshWater - 20, heat: before.heat - 10,
    electricity: 0, population: before.population
  });
  expect(city.isInlandQuarterOpen()).toBe(false);
  for (let z = BOULEVARD_ROW + 1; z <= lot.z; z++) expect(city.hasStreet(36, z)).toBe(true);
  expect(city.getStreets().every(({ x, z }) => x === 36 && getTileTypeAt(x, z) !== 'sea')).toBe(true);
  expect(city.hasStreet(lot.x, lot.z)).toBe(false);
  expect(city.placeBuilding('water_tank', 36, 22)).toBeNull();

  const laid = city.getStreets();
  city.addResources({ electricity: 60 });
  expect(city.placeBuilding('water_tank', 35, 21)).not.toBeNull();
  expect(city.getStreets()).toEqual(laid);
  expect(city.removeStreet(36, 22)).toBe(false);
  expect(city.getStreets()).toEqual(laid);
  expect(city.removeBuilding(home.id)).toBe(true);
  const power = city.getResources().electricity;
  expect(city.removeStreet(36, lot.z)).toBe(true);
  expect(city.getResources().electricity).toBe(power);
});

test('an isolated lot can develop without an orphan road, and rejected construction leaves no road', () => {
  const city = new GameState();
  const lot = { x: 35, z: 28 };
  city.setFixedStreetChecker((x, z) => Math.abs(x - lot.x) + Math.abs(z - lot.z) === 1);
  city.setFixedSiteChecker((_type, x, z) => x === lot.x && z === lot.z);
  expect(city.placeBuilding('microrayon', lot.x, lot.z)).toBeNull();
  expect(city.getStreets()).toEqual([]);
  city.setFixedSiteChecker(undefined);
  expect(city.placeBuilding('microrayon', lot.x, lot.z)).not.toBeNull();
  expect(city.getStreets()).toEqual([]);
});

test('street crews leave the marked district and field-season lots available for construction', () => {
  const districtSite = DISTRICT_ORDERS.find(order => order.id === 'district')!.sites![0];
  const fieldSite = FIELD_HOUSING.sites![0];
  for (const [x, z] of [districtSite, fieldSite]) {
    const city = new GameState();
    // The reserved site would be the only way out from its northern neighbour.
    city.setFixedStreetChecker((roadX, roadZ) =>
      Math.abs(roadX - x) + Math.abs(roadZ - (z - 1)) === 1 && (roadX !== x || roadZ !== z));
    expect(city.placeBuilding('water_tank', x, z - 1)).not.toBeNull();
    expect(city.hasStreet(x, z)).toBe(false);
    expect(city.getStreets()).toEqual([]);
  }
});

function completeFourOrders(city: GameState): void {
  for (const { type, x, z } of STARTER_DISTRICT) {
    expect(city.placeBuilding(type, x, z)).not.toBeNull();
  }
  for (const { measure, sites } of DISTRICT_ORDERS.slice(0, 4)) {
    if (!sites || measure === 'day' || measure === 'population') throw new Error('Expected building order');
    for (const [x, z] of sites) expect(city.placeBuilding(measure, x, z)).not.toBeNull();
  }
  expect(city.isInlandExpansionUnlocked()).toBe(true);
}

test('inland housing quotes include its future street and the works grant waits for real supply', () => {
  const city = new GameState();
  const home = { x: 36, z: 25 };
  let supplied = false;
  city.setConnectionChecker(building => ({
    isFullyOperational: building.gridZ !== home.z || supplied
  }));
  completeFourOrders(city);
  expect(city.hasInlandFrontage(home.x, home.z)).toBe(false);
  const roadsBeforeQuote = city.getStreets();
  expect(city.getEffectiveCost('microrayon')).toEqual({ freshWater: 32, heat: 16 });
  expect(city.getEffectiveCost('microrayon', home)).toEqual({ freshWater: 24, heat: 12 });
  expect(city.getStreets()).toEqual(roadsBeforeQuote);
  const inaccessible = { x: 33, z: 30 };
  city.setFixedStreetChecker((x, z) => Math.abs(x - inaccessible.x) + Math.abs(z - inaccessible.z) === 1);
  expect(city.getEffectiveCost('microrayon', inaccessible)).toEqual({ freshWater: 32, heat: 16 });

  const opened = mock(() => {});
  city.on('inlandQuarterOpened', opened);
  city.addResources({
    electricity: 100 - city.getResources().electricity,
    freshWater: 24 - city.getResources().freshWater,
    heat: 12 - city.getResources().heat
  });
  expect(city.canPlaceBuilding('microrayon', home.x, home.z, getTileTypeAt(home.x, home.z)).canPlace).toBe(true);
  const before = { ...city.getResources() };
  expect(city.placeBuilding('microrayon', home.x, home.z)).not.toBeNull();
  expect(city.hasInlandFrontage(home.x, home.z)).toBe(true);
  expect(city.getResources()).toMatchObject({
    freshWater: before.freshWater - 24, heat: before.heat - 12, electricity: 100
  });
  expect(city.isInlandQuarterOpen()).toBe(false);
  expect(opened).not.toHaveBeenCalled();
  supplied = true;
  const mainCost = city.getEffectiveCost('water_tank')!.electricity!;
  expect(city.placeBuilding('water_tank', 45, BOULEVARD_ROW)).not.toBeNull();
  expect(city.isInlandQuarterOpen()).toBe(true);
  expect(opened).toHaveBeenCalledWith({ residents: INLAND_NEW_RESIDENTS, power: INLAND_WORKS_GRANT });
  expect(city.getResources().population - before.population).toBe(INLAND_NEW_RESIDENTS);
  expect(city.getResources().electricity).toBe(100 - mainCost + INLAND_WORKS_GRANT);
  expect(city.save()).toBe(true);
  const paved = city.getStreets();
  expect(city.load()).toBe(true);
  expect(city.getStreets()).toEqual(paved);
  expect(city.isInlandQuarterOpen()).toBe(true);
  expect(opened).toHaveBeenCalledTimes(1);
});

test('a civic access road opens the quarter for an existing supplied home', () => {
  const city = new GameState();
  city.setConnectionChecker(() => ({ isFullyOperational: true }));
  completeFourOrders(city);
  expect(city.save()).toBe(true);
  const legacy = JSON.parse(storage.get('aktau-save')!);
  delete legacy.streets;
  legacy.day = 121;
  legacy.completedOrders = DISTRICT_ORDERS.length;
  legacy.resources.electricity = legacy.resources.freshWater = 150;
  legacy.buildings.push({ id: 'existing-flat', type: 'microrayon', gridX: 36, gridZ: 22 });
  storage.set('aktau-save', JSON.stringify(legacy));
  expect(city.load()).toBe(true);
  expect(city.isInlandQuarterOpen()).toBe(false);

  // The waterfront sites are occupied; the garden crew uses the clear inland lot.
  city.setFixedSiteChecker((kind, x, z) => kind === 'public_garden' && (x !== 35 || z !== 25));
  const opened = mock(() => {});
  city.on('inlandQuarterOpened', opened);
  expect(city.commissionCivicProject('public_garden')).toBe(true);
  expect(city.hasInlandFrontage(36, 22)).toBe(true);
  expect(city.isInlandQuarterOpen()).toBe(true);
  expect(opened).toHaveBeenCalledTimes(1);
});

test('old cities restore their exact roads and early automatic roads survive save validation', () => {
  const city = new GameState();
  expect(city.placeBuilding('water_tank', 35, 26)).not.toBeNull();
  expect(city.placeBuilding('water_tank', 36, 10)).not.toBeNull();
  const roads = city.getStreets();
  expect(roads.some(tile => tile.z > BOULEVARD_ROW)).toBe(true);
  expect(roads.some(tile => tile.z < 14)).toBe(true);
  expect(city.getCompletedOrders()).toBe(0);
  expect(city.save()).toBe(true);
  const saved = JSON.parse(storage.get('aktau-save')!);
  expect(city.load()).toBe(true);
  expect(city.getStreets()).toEqual(roads);

  const { streets: _roads, inlandQuarterOpened: _opened, ...legacy } = saved;
  storage.set('aktau-save', JSON.stringify(legacy));
  expect(city.load()).toBe(true);
  expect(city.getStreets()).toEqual([]);
  const manual = [0, 1, 2].map(distance => ({ x: 36, z: BOULEVARD_ROW + distance }));
  const oldManualCity = { ...legacy, completedOrders: 4, streets: manual };
  storage.set('aktau-save', JSON.stringify(oldManualCity));
  expect(city.load()).toBe(true);
  expect(city.getStreets()).toEqual(manual);
  // Follow dry land north from the upper boulevard until the last square enters the sea.
  const acrossShore = Array.from({ length: 6 }, (_, i) => ({ x: 37, z: 13 - i }));
  for (const invalid of [
    [...manual, { x: 34, z: 30 }], // detached island
    [...manual, manual[1]], // duplicate
    [...roads, { x: 35, z: 26 }], // building lot (connected to road)
    [...manual, ...acrossShore]
  ]) {
    storage.set('aktau-save', JSON.stringify({ ...oldManualCity, streets: invalid }));
    expect(city.load()).toBe(false);
    expect(city.getStreets()).toEqual(manual);
  }
});
