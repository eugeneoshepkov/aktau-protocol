import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { isCitySave, type CitySave } from '../src/simulation/CitySaveFormat';
import { getResumePoint } from '../src/simulation/CitySaves';
import { DISTRICT_ORDERS, STARTER_DISTRICT } from '../src/simulation/DistrictPlan';
import { GameState } from '../src/simulation/GameState';
import { BUILDING_COSTS, STARTING_RESOURCES } from '../src/types';

const manualKey = 'aktau-save';
const historyKey = 'aktau-checkpoints';
let originalStorage: PropertyDescriptor | undefined;
let storage: Map<string, string>;
let quotaExceeded: boolean;

beforeEach(() => {
  originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  storage = new Map();
  quotaExceeded = false;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (quotaExceeded) throw new DOMException('Storage full', 'QuotaExceededError');
        storage.set(key, value);
      },
      removeItem: (key: string) => storage.delete(key)
    }
  });
});

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

function charter(day: number, population: number): CitySave {
  const waterfront = [
    ...STARTER_DISTRICT, ...[[39, 15], [40, 12], [42, 13], [37, 10]].map(([x, z]) => ({
      type: 'microrayon' as const, x, z
    }))
  ];
  return {
    day, cityId: 'waterfront', completedOrders: DISTRICT_ORDERS.length,
    resources: { ...STARTING_RESOURCES, freshWater: 200, heat: 200, happiness: 80, population },
    buildings: waterfront.map(({ type, x, z }, i) => ({ id: 'building_' + i, type, gridX: x, gridZ: z })),
    reactor: { temperature: 0, coolingActive: false },
    civicProject: { kind: 'district_heating', gridX: 44, gridZ: 12 },
    districtEstablished: false
  };
}

function openCity(snapshot: CitySave, celebrate = mock()) {
  storage.set(manualKey, JSON.stringify(snapshot));
  const city = new GameState();
  city.setConnectionChecker(() => ({ isFullyOperational: true, hasHeat: true }));
  city.on('districtEstablished', celebrate);
  expect(city.load()).toBe(true);
  return city;
}

function latestCheckpoint(): CitySave {
  return JSON.parse(storage.get(historyKey)!).entries[0].city;
}

test('reaching 250 on a checkpoint day celebrates once and saves the completed day once', () => {
  const celebrate = mock();
  const city = openCity(charter(125, 249), celebrate);
  expect(city.isDistrictEstablished()).toBe(false);
  expect(city.getVictoryDay()).toBeNull();
  expect(city.saveVictoryCheckpoint()).toBe(false);
  const checkpointChange = mock();
  city.on('checkpointChange', checkpointChange);
  city.on('dayAdvance', () => city.recordAction('weather', 'cold_snap'));
  city.tick();
  expect(city.getDay()).toBe(126);
  expect(city.getResources().population).toBe(250);
  expect(city.getVictoryDay()).toBe(126);
  expect(celebrate).toHaveBeenCalledTimes(1);
  expect(checkpointChange).toHaveBeenCalledTimes(1);
  const winning = latestCheckpoint();
  expect(winning).toMatchObject({ day: 126, districtEstablished: true, victoryDay: 126 });
  expect(winning.actions).toContainEqual(expect.objectContaining({ action: 'weather', day: 126 }));

  expect(city.loadCheckpoint(city.getCheckpoints()[0].id)).toBe(true);
  expect(celebrate).toHaveBeenCalledTimes(1);
  city.addResources({ population: -50 });
  city.tick();
  expect(city.getResources().population).toBeLessThan(250);
  expect(city.isDistrictEstablished()).toBe(true);
  expect(city.saveVictoryCheckpoint()).toBe(true);
  expect(latestCheckpoint()).toMatchObject({ day: 127, districtEstablished: true, victoryDay: 126 });
  city.adjustReactorTemp(120);
  city.tick();
  expect(city.isGameOver()).toBe(true);
  expect(city.getVictoryDay()).toBe(126);
  expect(city.saveVictoryCheckpoint()).toBe(false);
  expect(celebrate).toHaveBeenCalledTimes(1);
  expect(latestCheckpoint().day).toBe(127);
});

test('finishing a civic project can win between regular checkpoints; rewinding restores an unwon branch', () => {
  const start = { ...charter(122, 250), civicProject: null };
  const celebrate = mock();
  const city = openCity(start, celebrate);
  const first = city.getCheckpoints()[0];
  const manual = storage.get(manualKey);
  city.tick();
  const changes = mock();
  city.on('checkpointChange', changes);
  expect(city.commissionCivicProject('public_garden')).toBe(true);
  expect(celebrate).toHaveBeenCalledTimes(1);
  expect(changes).toHaveBeenCalledTimes(1);
  expect(latestCheckpoint()).toMatchObject({
    day: 123, districtEstablished: true, victoryDay: 123, civicProject: { kind: 'public_garden' }
  });
  const wonId = city.getCheckpoints()[0].id;
  expect(getResumePoint()).toMatchObject({ id: wonId, campaignWon: true });
  expect(storage.get(manualKey)).toBe(manual);
  expect(city.loadCheckpoint(first.id)).toBe(true);
  expect(city.getVictoryDay()).toBeNull();
  expect(city.isDistrictEstablished()).toBe(false);
  expect(getResumePoint()).toMatchObject({ id: first.id, campaignWon: false });
  expect(city.loadCheckpoint(wonId)).toBe(false);
  expect(city.startFieldSeason()).toBe(false);
  city.tick();
  city.tick();
  expect(city.commissionCivicProject('district_heating')).toBe(true);
  expect(city.getVictoryDay()).toBe(124);
  expect(celebrate).toHaveBeenCalledTimes(2);
  expect(latestCheckpoint().victoryDay).toBe(124);
});

test('a fifth supplied home can win immediately, even when automatic storage is unavailable', () => {
  const start = charter(130, 250);
  start.buildings.pop();
  const celebrate = mock();
  const city = openCity(start, celebrate);
  const recovery = storage.get(historyKey);
  const manual = storage.get(manualKey);
  const errors = mock();
  city.on('checkpointError', errors);
  quotaExceeded = true;
  expect(city.placeBuilding('microrayon', 37, 10)).not.toBeNull();
  expect(city.getVictoryDay()).toBe(130);
  expect(celebrate).toHaveBeenCalledTimes(1);
  expect(errors).toHaveBeenCalledTimes(1);
  expect(city.saveVictoryCheckpoint()).toBe(false);
  expect(storage.get(historyKey)).toBe(recovery);
  quotaExceeded = false;
  expect(city.saveVictoryCheckpoint()).toBe(true);
  expect(latestCheckpoint()).toMatchObject({ day: 130, victoryDay: 130 });
  expect(storage.get(manualKey)).toBe(manual);

  const other = new GameState();
  for (const { type, x, z } of STARTER_DISTRICT) other.placeBuilding(type, x, z);
  expect(other.beginCheckpointHistory()).toBe(true);
  const otherHistory = storage.get(historyKey);
  expect(city.saveVictoryCheckpoint()).toBe(false);
  expect(storage.get(historyKey)).toBe(otherHistory);
  expect(celebrate).toHaveBeenCalledTimes(1);
});

test('historical wins retain an unknown victory date and malformed milestone dates are rejected', () => {
  const legacy = { ...charter(160, 200), districtEstablished: true };
  const celebrate = mock();
  const city = openCity(legacy, celebrate);
  expect(city.isDistrictEstablished()).toBe(true);
  expect(city.getVictoryDay()).toBeNull();
  expect(celebrate).not.toHaveBeenCalled();
  city.tick();
  expect(city.save()).toBe(true);
  expect(JSON.parse(storage.get(manualKey)!).victoryDay ?? null).toBeNull();
  const beforeMilestones = charter(160, 250);
  delete beforeMilestones.districtEstablished;
  const recovered = openCity(beforeMilestones, celebrate);
  expect(recovered.isDistrictEstablished()).toBe(true);
  expect(recovered.getVictoryDay()).toBeNull();
  expect(celebrate).not.toHaveBeenCalled();
  const dated = { ...legacy, victoryDay: 128 };
  expect(isCitySave(dated)).toBe(true);
  for (const fields of [
    { victoryDay: 0 }, { victoryDay: 120 }, { victoryDay: 161 }, { victoryDay: 126.5 },
    { victoryDay: '128' }, { districtEstablished: false }, { civicProject: null }
  ]) expect(isCitySave({ ...dated, ...fields })).toBe(false);
});

test('a terminal tick cannot credit a city with victory even if its population reaches the target', () => {
  const start = charter(125, 249);
  const celebrate = mock();
  const city = openCity(start, celebrate);
  const recovery = storage.get(historyKey);
  city.adjustReactorTemp(120);
  city.tick();
  expect(city.getResources().population).toBe(250);
  expect(city.getGameOverReason()).toBe('meltdown');
  expect(city.getVictoryDay()).toBeNull();
  expect(city.isDistrictEstablished()).toBe(false);
  expect(celebrate).not.toHaveBeenCalled();
  expect(storage.get(historyKey)).toBe(recovery);
  expect(city.saveVictoryCheckpoint()).toBe(false);
});

test('a winning construction checkpoint includes the finished placement and its own missing service', () => {
  const celebrate = mock();
  const city = openCity({ ...charter(125, 250), civicProject: null }, celebrate);
  const fifth = city.getBuildingAt(37, 10)!;
  city.setConnectionChecker(building => {
    const newMain = city.getBuildingAt(40, 18);
    // The main carries drinking water to the fifth block; the main itself lacks a heat feed.
    return {
      isFullyOperational: building.id !== newMain?.id && (building.id !== fifth.id || !!newMain),
      hasHeat: building.id !== newMain?.id
    };
  });
  expect(city.commissionCivicProject('public_garden')).toBe(true);
  expect(city.getVictoryDay()).toBeNull();
  expect(celebrate).not.toHaveBeenCalled();
  const changed = mock();
  city.on('checkpointChange', changed);
  const placed = mock();
  city.on('buildingPlaced', placed);
  const before = { ...city.getResources() };
  const cost = city.getEffectiveCost('water_tank', { x: 40, z: 18 })!;
  const describeMissing = mock((building: { id: string }) => {
    expect(placed).toHaveBeenCalledWith(building);
    return ['heat'] as const;
  });
  const main = city.placeBuilding('water_tank', 40, 18, describeMissing)!;
  expect(main).not.toBeNull();
  expect(describeMissing).toHaveBeenCalledTimes(1);
  expect(city.getVictoryDay()).toBe(125);
  expect(celebrate).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledTimes(1);
  const winning = latestCheckpoint();
  const resources = { ...before, electricity: before.electricity - cost.electricity! };
  expect(winning.resources).toEqual(resources);
  expect(winning.buildings).toContainEqual(expect.objectContaining({ id: main.id }));
  const actions = city.getDiagnosticReport().actions;
  expect(winning.actions).toEqual(actions);
  expect(actions.filter(entry => entry.action === 'built')).toEqual([{
    step: expect.any(Number), day: 125, action: 'built', subject: 'water_tank',
    buildingId: main.id, gridX: 40, gridZ: 18, missing: ['heat'], resources
  }]);
});

test('removing a competing building records the player demolition and its refund before the winning checkpoint', () => {
  const city = openCity({ ...charter(125, 250), civicProject: null });
  const competing = city.getBuildingAt(34, 15)!;
  const fifth = city.getBuildingAt(37, 10)!;
  city.setConnectionChecker(building => ({
    isFullyOperational: building.id !== fifth.id || !city.getBuildingAt(34, 15), hasHeat: true
  }));
  expect(city.commissionCivicProject('public_garden')).toBe(true);
  expect(city.isDistrictEstablished()).toBe(false);
  const changes = mock();
  city.on('checkpointChange', changes);
  const before = { ...city.getResources() };
  // The demolition tool credits the refund immediately before asking the city to remove the building.
  const refund = Math.floor(BUILDING_COSTS.water_tank.electricity! / 2);
  city.addResources({ electricity: refund });
  expect(city.removeBuilding(competing.id, 'player')).toBe(true);
  expect(city.getVictoryDay()).toBe(125);
  expect(changes).toHaveBeenCalledTimes(1);
  const winning = latestCheckpoint();
  const resources = { ...before, electricity: before.electricity + refund };
  expect(winning.resources).toEqual(resources);
  expect(winning.buildings.some(building => building.id === competing.id)).toBe(false);
  const actions = city.getDiagnosticReport().actions;
  expect(winning.actions).toEqual(actions);
  expect(actions.filter(entry => entry.action === 'demolished')).toEqual([{
    step: expect.any(Number), day: 125, action: 'demolished', subject: 'water_tank',
    buildingId: competing.id, gridX: 34, gridZ: 15, resources
  }]);
  expect(city.removeBuilding(competing.id, 'player')).toBe(false);
  expect(changes).toHaveBeenCalledTimes(1);
});

test('starter placement and save restoration do not log construction on behalf of the player', () => {
  const city = new GameState();
  city.setConnectionChecker(() => ({ isFullyOperational: true, hasHeat: true }));
  for (const { type, x, z } of STARTER_DISTRICT) city.placeBuilding(type, x, z);
  expect(city.getDiagnosticReport().actions.filter(e => e.action === 'built')).toEqual([]);
  const home = city.placeBuilding('microrayon', 39, 15, () => [])!;
  const built = city.getDiagnosticReport().actions.filter(e => e.action === 'built');
  expect(built).toHaveLength(1);
  expect(built[0]).toMatchObject({ buildingId: home.id, missing: [] });
  expect(city.save()).toBe(true);
  expect(city.load()).toBe(true);
  expect(city.getDiagnosticReport().actions.filter(e => e.action === 'built')).toEqual(built);
});
