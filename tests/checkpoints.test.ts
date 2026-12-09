import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { GameState } from '../src/simulation/GameState';
import { getResumePoint, listSavePoints } from '../src/simulation/CitySaves';
import { STARTER_DISTRICT } from '../src/simulation/DistrictPlan';

const historyKey = 'aktau-checkpoints';
const manualKey = 'aktau-save';
let previousStorage: PropertyDescriptor | undefined;
let blockedWrites: boolean;
let items: Map<string, string>;

beforeEach(() => {
  previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  items = new Map();
  blockedWrites = false;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (blockedWrites) throw new DOMException('Storage full', 'QuotaExceededError');
        items.set(key, value);
      },
      removeItem: (key: string) => items.delete(key)
    }
  });
});

afterEach(() => {
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

function newCity(): GameState {
  const city = new GameState();
  city.setConnectionChecker(() => ({ isFullyOperational: true, hasHeat: true }));
  city.placeStarterDistrict();
  city.beginCheckpointHistory();
  return city;
}

function advance(city: GameState, target: number): void {
  for (let day = city.getDay(); day < target; day++) city.tick();
  expect(city.getDay()).toBe(target);
}

function buildAndRemovePump(city: GameState): void {
  const pump = city.placeBuilding('pump', 38, 7)!;
  expect(city.removeBuilding(pump.id)).toBe(true);
}

test('a first shift resumes at its last building and skipping it updates recovery without changing a manual save', () => {
  const city = newCity();
  city.setFirstShift(true);
  city.placeBuilding('microrayon', 39, 15);
  expect(city.save()).toBe(true);
  const manual = getResumePoint()!;
  expect(manual.source).toBe('manual');
  city.placeBuilding('pump', 38, 7);
  const restored = new GameState();
  expect(restored.resumeLatest()).toBe(true);
  expect(restored.isFirstShift()).toBe(true);
  expect(restored.getCompletedOrders()).toBe(2);
  expect(restored.getDay()).toBe(1);
  restored.setFirstShift(false);
  expect(restored.resumeLatest()).toBe(true);
  expect(restored.isFirstShift()).toBe(false);
  expect(restored.isFirstHomeHandoff()).toBe(false);
  expect(restored.getCompletedOrders()).toBe(2);
  expect(restored.loadSavePoint(manual)).toBe(true);
  expect(restored.isFirstShift()).toBe(true);
  expect(restored.getCompletedOrders()).toBe(1);

  const legacy = JSON.parse(items.get(manualKey)!);
  delete legacy.firstShift;
  items.set(manualKey, JSON.stringify(legacy));
  expect(restored.load()).toBe(true);
  expect(restored.isFirstShift()).toBe(false);
});

test('the first independent lot survives a reload until the player supplies a third home or opens the full plan', () => {
  const city = newCity();
  city.setFirstShift(true);
  city.placeBuilding('microrayon', 39, 15);
  city.placeBuilding('pump', 38, 7);
  city.placeBuilding('distiller', 40, 9);
  expect(city.getCompletedOrders()).toBe(3);
  city.setFirstShift(false);
  expect(city.isFirstHomeHandoff()).toBe(true);
  expect(city.save()).toBe(true);

  const restored = new GameState();
  let thirdHomeSupplied = false;
  restored.setConnectionChecker((building) => ({
    isFullyOperational: building.type !== 'microrayon' || building.gridX !== 40 || thirdHomeSupplied,
    hasHeat: true
  }));
  expect(restored.resumeLatest()).toBe(true);
  expect(restored.isFirstHomeHandoff()).toBe(true);
  restored.addResources({ electricity: 100, freshWater: 100 });
  restored.placeBuilding('microrayon', 40, 12);
  expect(restored.isFirstHomeHandoff()).toBe(true);
  thirdHomeSupplied = true;
  restored.placeBuilding('water_tank', 40, 14);
  expect(restored.isFirstHomeHandoff()).toBe(false);
  expect(restored.resumeLatest()).toBe(true);
  expect(restored.getOperationalCount('microrayon')).toBe(3);
  expect(restored.isFirstHomeHandoff()).toBe(false);

  expect(restored.load()).toBe(true);
  expect(restored.isFirstHomeHandoff()).toBe(true);
  restored.dismissFirstHomeHandoff();
  expect(restored.resumeLatest()).toBe(true);
  expect(restored.isFirstHomeHandoff()).toBe(false);
  expect(restored.getOperationalCount('microrayon')).toBe(2);
});

test('only new construction announces a building; both restore paths still rebuild the map', () => {
  const city = newCity();
  const firstDay = city.getCheckpoints()[0];
  const constructed = mock();
  const placed = mock();
  city.on('buildingConstructed', constructed);
  city.on('buildingPlaced', placed);
  const home = city.placeBuilding('microrayon', 39, 15);
  expect(home?.settled).toBe(true);
  expect(constructed).toHaveBeenCalledWith(home);
  expect(placed).toHaveBeenCalledWith(home);
  expect(city.save()).toBe(true);
  expect(city.placeBuilding('reactor', 30, 20)).toBeNull();
  placed.mockClear();
  expect(city.loadCheckpoint(firstDay.id)).toBe(true);
  expect(placed).toHaveBeenCalledTimes(STARTER_DISTRICT.length);
  placed.mockClear();
  expect(city.load()).toBe(true);
  expect(constructed).toHaveBeenCalledTimes(1);
  expect(placed).toHaveBeenCalledTimes(STARTER_DISTRICT.length + 1);
  const pump = city.placeBuilding('pump', 38, 7);
  expect(constructed).toHaveBeenLastCalledWith(pump);
  expect(constructed).toHaveBeenCalledTimes(2);
});

test('construction milestones count additions across reloads, retain demolished work and follow a rewind', () => {
  const city = newCity();
  const firstDay = city.getCheckpoints()[0];
  expect(city.getConstructionCount()).toBe(0);
  city.tick();
  city.addResources({ electricity: 1000 });
  for (let i = 0; i < 4; i++) buildAndRemovePump(city);
  expect(city.save()).toBe(true);
  const resumed = new GameState();
  expect(resumed.load()).toBe(true);
  expect(resumed.getConstructionCount()).toBe(4);
  buildAndRemovePump(resumed);
  expect(resumed.getConstructionCount()).toBe(5);
  for (let i = 0; i < 5; i++) buildAndRemovePump(resumed);
  expect(resumed.getConstructionCount()).toBe(10);
  expect(resumed.loadCheckpoint(firstDay.id)).toBe(true);
  expect(resumed.getConstructionCount()).toBe(0);
});

test.each([true, false])('the old opening with a seeded reactor = %s keeps its construction progress after migration', seeded => {
  const city = new GameState();
  const buildings = seeded ? [city.placeBuilding('reactor', 38, 12)!] : [];
  // The original save format predates district orders and describes the opening only by its buildings.
  items.set(manualKey, JSON.stringify({
    day: 1, resources: city.getResources(), reactor: city.getReactorState(), buildings,
    buildingIdCounter: buildings.length
  }));
  expect(city.load()).toBe(true);
  expect(city.getConstructionCount()).toBe(0);
  city.addResources({ electricity: 1000 });
  for (let i = 0; i < 4; i++) buildAndRemovePump(city);
  expect(city.save()).toBe(true);
  expect(JSON.parse(items.get(manualKey)!)).toMatchObject({
    completedOrders: 0, starterBuildingCount: seeded ? 1 : 0
  });
  const resumed = new GameState();
  expect(resumed.load()).toBe(true);
  const milestones: number[] = [];
  resumed.on('buildingConstructed', () => milestones.push(resumed.getConstructionCount()));
  for (let i = 0; i < 6; i++) buildAndRemovePump(resumed);
  expect(milestones).toEqual([5, 6, 7, 8, 9, 10]);
});

test('a previously migrated city with one seeded reactor can be identified by its early building sites', () => {
  const city = newCity();
  expect(city.save()).toBe(true);
  const old = JSON.parse(items.get(manualKey)!);
  delete old.starterBuildingCount;
  old.buildingIdCounter = 7;
  old.buildings = [old.buildings[0], { ...old.buildings[1], gridX: 38, gridZ: 7 }];
  items.set(manualKey, JSON.stringify(old));
  expect(city.load()).toBe(true);
  expect(city.getConstructionCount()).toBe(6);
});

test('the three rolling checkpoints and independent manual save restore the selected timeline', () => {
  let clock = 1_000;
  using now = spyOn(Date, 'now').mockImplementation(() => ++clock);
  const city = newCity();
  expect(city.getCheckpoints().map(p => p.day)).toEqual([1]);
  advance(city, 5);
  expect(city.getCheckpoints().map(p => p.day)).toEqual([1]);
  advance(city, 11);
  expect(city.getCheckpoints().map(p => p.day)).toEqual([11, 6, 1]);
  advance(city, 12);
  expect(city.save()).toBe(true);
  const manual = items.get(manualKey);
  expect(getResumePoint()).toMatchObject({ source: 'manual', day: 12, population: city.getResources().population });
  advance(city, 16);
  expect(getResumePoint()).toMatchObject({ source: 'checkpoint', day: 16 });
  expect(city.getCheckpoints().map(p => p.day)).toEqual([16, 11, 6]);
  expect(items.get(manualKey)).toBe(manual);
  expect(listSavePoints().map(p => p.day)).toEqual([16, 12, 11, 6]);

  const originalDay16 = city.getCheckpoints()[0];
  const day6 = city.getCheckpoints()[2];
  expect(city.loadCheckpoint(day6.id)).toBe(true);
  expect(city.getDay()).toBe(6);
  expect(city.getCheckpoints().map(p => p.day)).toEqual([6]);
  expect(getResumePoint()).toMatchObject({ source: 'checkpoint', day: 6 });
  expect(items.get(manualKey)).toBe(manual);
  expect(city.loadCheckpoint(originalDay16.id)).toBe(false);
  advance(city, 11);
  expect(city.getCheckpoints().map(p => p.day)).toEqual([11, 6]);
  expect(city.load()).toBe(true);
  expect(city.getDay()).toBe(12);
});

test('starting a new city replaces its recovery history and an older tab cannot overwrite it', () => {
  const first = newCity();
  advance(first, 9);
  expect(first.save()).toBe(true);
  const manual = items.get(manualKey);
  const before = items.get(historyKey);
  const idleTitle = new GameState();
  idleTitle.reset();
  expect(items.get(historyKey)).toBe(before);

  const second = newCity();
  const replacement = items.get(historyKey);
  expect(replacement).not.toBe(before);
  expect(second.getCheckpoints().map(p => p.day)).toEqual([1]);
  expect(getResumePoint()).toMatchObject({ day: 1, source: 'checkpoint' });
  advance(first, 11);
  expect(items.get(historyKey)).toBe(replacement);
  expect(items.get(manualKey)).toBe(manual);
  const fromTitle = new GameState();
  expect(fromTitle.resumeLatest()).toBe(true);
  expect(fromTitle.getDay()).toBe(1);
  expect(fromTitle.load()).toBe(true);
  expect(fromTitle.getDay()).toBe(9);
});

test('water emergencies retain a healthy checkpoint and a terminal city cannot overwrite a save', () => {
  const city = newCity();
  const healthy = city.getCheckpoints()[0];
  expect(city.save()).toBe(true);
  const manual = items.get(manualKey);
  // Miss repeated deliveries, with relief between checkpoint days 6, 11 and 16.
  for (let day = 1; day < 16; day++) {
    const relief = day === 7 || day === 13;
    city.addResources({ freshWater: (relief ? 100 : -100) - city.getResources().freshWater });
    city.tick();
  }
  expect(city.getDay()).toBe(16);
  const points = city.getCheckpoints();
  expect(points.map(p => p.day)).toEqual([16, 11, 1]);
  expect(points[0].waterRepairDays).toBeGreaterThan(0);
  expect(points[2]).toMatchObject({ id: healthy.id, waterRepairDays: null, heatRepairDays: null });
  city.adjustReactorTemp(105);
  city.tick();
  expect(city.isGameOver()).toBe(true);
  const lastHistory = items.get(historyKey);
  expect(city.save()).toBe(false);
  city.tick();
  expect(items.get(historyKey)).toBe(lastHistory);
  expect(items.get(manualKey)).toBe(manual);
  expect(city.loadCheckpoint(healthy.id)).toBe(true);
  expect(city.getDay()).toBe(1);
  expect(city.getWaterRepairDays()).toBeNull();
  expect(city.isGameOver()).toBe(false);
});

test('a damaged checkpoint is skipped without applying its state or invalidating its older siblings', () => {
  const city = newCity();
  advance(city, 11);
  const invalidId = city.getCheckpoints()[0].id;
  const history = JSON.parse(items.get(historyKey)!);
  history.entries[0].city.weather = { daysSinceLastEvent: 0, activeEvents: [{ id: 'missing', remainingDays: 2 }] };
  items.set(historyKey, JSON.stringify(history));
  expect(listSavePoints().map(p => p.day)).toEqual([6, 1]);
  const reopened = new GameState();
  expect(reopened.loadCheckpoint(invalidId)).toBe(false);
  expect(reopened.getDay()).toBe(1);
  expect(reopened.loadCheckpoint()).toBe(true);
  expect(reopened.getDay()).toBe(6);
  expect(reopened.getBuildings()).toHaveLength(STARTER_DISTRICT.length);
});

test('failed writes retain the last saved checkpoints and automatic writes recover when space returns', () => {
  const city = newCity();
  advance(city, 6);
  expect(city.save()).toBe(true);
  const manual = items.get(manualKey);
  const lastHistory = items.get(historyKey);
  const onError = mock();
  city.on('checkpointError', onError);
  blockedWrites = true;
  advance(city, 16);
  expect(onError).toHaveBeenCalledTimes(1);
  expect(city.save()).toBe(false);
  expect(items.get(historyKey)).toBe(lastHistory);
  expect(items.get(manualKey)).toBe(manual);
  blockedWrites = false;
  advance(city, 21);
  expect(city.getCheckpoints().map(p => p.day)).toEqual([21, 6, 1]);
  blockedWrites = true;
  advance(city, 26);
  expect(onError).toHaveBeenCalledTimes(2);
  expect(city.getCheckpoints()[0].day).toBe(21);
});

test('a manual save from before checkpoints starts its own history and the original stays readable', () => {
  const original = newCity();
  advance(original, 9);
  expect(original.save()).toBe(true);
  const legacy = JSON.parse(items.get(manualKey)!);
  delete legacy.cityId;
  delete legacy.savedAt;
  items.clear();
  const raw = JSON.stringify(legacy);
  items.set(manualKey, raw);

  expect(getResumePoint()).toMatchObject({ day: 9, source: 'manual', savedAt: 0 });
  const reboot = new GameState();
  expect(reboot.resumeLatest()).toBe(true);
  expect(reboot.getDay()).toBe(9);
  advance(reboot, 11);
  expect(reboot.getCheckpoints()[0].day).toBe(11);
  expect(items.get(manualKey)).toBe(raw);
});

test('a failed first write for a new city leaves the previous city recoverable', () => {
  const original = newCity();
  advance(original, 6);
  const previous = items.get(historyKey);
  blockedWrites = true;
  const replacement = newCity();
  expect(items.get(historyKey)).toBe(previous);
  expect(getResumePoint()).toMatchObject({ source: 'checkpoint', day: 6 });
  blockedWrites = false;
  advance(replacement, 6);
  expect(items.get(historyKey)).not.toBe(previous);
  expect(replacement.getCheckpoints().map(point => point.day)).toEqual([6]);
});

test('a live reactor can recover from a SCRAM after day-advance, including after a checkpoint restore', () => {
  const city = newCity();
  city.placeBuilding('pump', 38, 7);
  city.placeBuilding('distiller', 40, 9);
  advance(city, 5);
  city.adjustReactorTemp(85.7 - city.getReactorState().temperature);
  city.on('dayAdvance', day => {
    if (day === 6) city.adjustReactorTemp(15);
  });
  city.tick();
  expect(city.getReactorState().temperature).toBeGreaterThanOrEqual(100);
  expect(city.isGameOver()).toBe(false);
  const checkpoint = city.getCheckpoints()[0];
  expect(checkpoint.day).toBe(6);
  expect(city.save()).toBe(true);
  expect(city.loadCheckpoint(checkpoint.id)).toBe(true);
  city.tick();
  expect(city.getReactorState().temperature).toBeLessThan(100);
  expect(city.isGameOver()).toBe(false);
});

test('selecting a stale manual save does not open a different snapshot of the same day', () => {
  const city = newCity();
  expect(city.save()).toBe(true);
  const manual = listSavePoints().find(point => point.source === 'manual')!;
  const saved = JSON.parse(items.get(manualKey)!);
  saved.resources.population++;
  items.set(manualKey, JSON.stringify(saved));
  expect(city.loadSavePoint(manual)).toBe(false);
  expect(city.getResources().population).toBe(manual.population);
});
