import { expect, mock, test } from 'bun:test';
import { DISTRICT_ORDERS, STARTER_DISTRICT } from '../src/simulation/DistrictPlan';
import { GameState } from '../src/simulation/GameState';
import {
  BOULEVARD_ROW,
  INLAND_NEW_RESIDENTS,
  INLAND_WORKS_GRANT,
  STREET_POWER_COST,
  STREET_TARGET,
  STREET_UNLOCK_ORDERS
} from '../src/simulation/StreetNetwork';

test('a connected inland street opens cheaper housing and rewards only the first supplied block', () => {
  const city = new GameState();
  const streetX = 36;
  const home = { x: 35, z: BOULEVARD_ROW + STREET_TARGET - 1 };
  city.setConnectionChecker((building) => ({
    isFullyOperational:
      building.type !== 'microrayon' ||
      building.gridZ !== home.z ||
      Boolean(city.getBuildingAt(34, BOULEVARD_ROW))
  }));
  for (const { type, x, z } of STARTER_DISTRICT) city.placeBuilding(type, x, z);
  expect(city.checkStreetSite(streetX, BOULEVARD_ROW)).toBe('locked');
  for (const { measure, sites } of DISTRICT_ORDERS.slice(0, STREET_UNLOCK_ORDERS)) {
    if (!sites || measure === 'day' || measure === 'population')
      throw new Error('Expected building order');
    for (const [x, z] of sites) expect(city.placeBuilding(measure, x, z)).not.toBeNull();
  }
  expect(city.canBuildStreets()).toBe(true);
  expect(city.checkStreetSite(streetX, BOULEVARD_ROW + 1)).toBe('link');
  expect(city.checkStreetSite(streetX, BOULEVARD_ROW - 1)).toBe('ground');
  city.addResources({ electricity: 5 - city.getResources().electricity });
  expect(city.checkStreetSite(streetX, BOULEVARD_ROW)).toBe('power');
  city.addResources({ electricity: 95 });
  const regularCost = city.getEffectiveCost('microrayon')!;
  for (let i = 0; i < STREET_TARGET; i++) {
    expect(city.paveStreet(streetX, BOULEVARD_ROW + i)).toBe(true);
  }
  expect(city.getStreetDepth()).toBe(STREET_TARGET);
  expect(city.getResources().electricity).toBe(100 - STREET_TARGET * STREET_POWER_COST);
  expect(city.getEffectiveCost('microrayon', home)).toEqual({ freshWater: 24, heat: 12 });
  expect(city.getEffectiveCost('microrayon', { x: 35, z: 17 })).toEqual(regularCost);
  expect(city.placeBuilding('water_tank', streetX, BOULEVARD_ROW)).toBeNull();
  const laid = city.getStreets();
  expect(city.removeStreet(streetX, BOULEVARD_ROW)).toBe(false);
  expect(city.getStreets()).toEqual(laid);

  const opened = mock(() => {});
  city.on('inlandQuarterOpened', opened);
  const before = { ...city.getResources() };
  expect(city.placeBuilding('microrayon', home.x, home.z)).not.toBeNull();
  expect(city.getResources().freshWater).toBe(before.freshWater - 24);
  expect(city.getResources().heat).toBe(before.heat - 12);
  expect(city.isInlandQuarterOpen()).toBe(false);
  expect(city.placeBuilding('water_tank', 34, BOULEVARD_ROW)).not.toBeNull();
  expect(city.isInlandQuarterOpen()).toBe(true);
  expect(opened).toHaveBeenCalledWith({
    residents: INLAND_NEW_RESIDENTS,
    power: INLAND_WORKS_GRANT
  });
  expect(city.getResources().population - before.population).toBe(INLAND_NEW_RESIDENTS);
  expect(city.removeStreet(streetX, BOULEVARD_ROW + 2)).toBe(true);
  expect(city.paveStreet(streetX, BOULEVARD_ROW + 2)).toBe(true);
  expect(opened).toHaveBeenCalledTimes(1);
});

test('legacy cities can pave roads and a saved road layout must stay connected and clear of buildings', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let saved: string | null = null;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value;
      }
    }
  });
  try {
    const city = new GameState();
    city.setConnectionChecker(() => ({ isFullyOperational: true }));
    for (const { type, x, z } of STARTER_DISTRICT) city.placeBuilding(type, x, z);
    for (const { measure, sites } of DISTRICT_ORDERS) {
      if (measure === 'day' || measure === 'population') continue;
      for (const [x, z] of sites!) expect(city.placeBuilding(measure, x, z)).not.toBeNull();
    }
    expect(city.save()).toBe(true);
    const legacy = JSON.parse(saved!);
    delete legacy.streets;
    delete legacy.inlandQuarterOpened;
    saved = JSON.stringify(legacy);
    expect(city.load()).toBe(true);
    expect(city.getStreets()).toEqual([]);
    expect(city.paveStreet(36, BOULEVARD_ROW)).toBe(true);
    expect(city.paveStreet(36, BOULEVARD_ROW + 1)).toBe(true);
    expect(city.paveStreet(36, BOULEVARD_ROW + 2)).toBe(true);
    expect(city.placeBuilding('microrayon', 35, BOULEVARD_ROW + 2)).not.toBeNull();
    expect(city.save()).toBe(true);
    const checkpoint = JSON.parse(saved!);
    city.reset();
    expect(city.load()).toBe(true);
    expect(city.getStreets()).toEqual(checkpoint.streets);
    expect(city.isInlandQuarterOpen()).toBe(true);
    for (const streets of [
      checkpoint.streets.slice(1),
      [...checkpoint.streets, { x: 35, z: BOULEVARD_ROW + 2 }],
      [...checkpoint.streets, checkpoint.streets[0]]
    ]) {
      saved = JSON.stringify({ ...checkpoint, streets });
      expect(city.load()).toBe(false);
      expect(city.getStreets()).toEqual(checkpoint.streets);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
