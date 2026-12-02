import { expect, test } from 'bun:test';
import { isCitySave, type CitySave } from '../src/simulation/CitySaveFormat';
import { STARTING_RESOURCES } from '../src/types';

const city: CitySave = {
  day: 1,
  buildings: [{ id: 'building_3', type: 'microrayon', gridX: 37, gridZ: 15 }],
  reactor: { temperature: 0, coolingActive: true },
  resources: { ...STARTING_RESOURCES }
};

test('the save picker and loader can distinguish a playable shortage from a terminal city', () => {
  expect(isCitySave(city)).toBe(true);
  expect(isCitySave({ ...city, cityId: 'original', savedAt: 0, waterRepairDays: 1 })).toBe(true);
  expect(isCitySave({ ...city, day: 91, heatRepairDays: 1 })).toBe(true);
  for (const fields of [
    { savedAt: -1 }, { cityId: ' ' }, { gameOver: true }, { gameOverReason: 'drought' },
    { actions: [{ step: 1, day: 1, action: 'gameOver', subject: 'meltdown' }] }, { waterRepairDays: 0 },
    { day: 91, heatRepairDays: 0 }, { heatRepairDays: 1 },
    { resources: { ...city.resources, population: 0 } },
    { resources: { ...city.resources, happiness: 0 } }
  ]) expect(isCitySave({ ...city, ...fields })).toBe(false);
});

test('validating weather in a stored city uses the event durations without starting the simulation', () => {
  const event = { id: 'sandstorm', remainingDays: 5 };
  const weather = { daysSinceLastEvent: 3, activeEvents: [event] };
  expect(isCitySave({ ...city, weather })).toBe(true);
  for (const invalid of [
    { ...weather, daysSinceLastEvent: 21 }, { ...weather, activeEvents: [event, event] },
    { ...weather, activeEvents: [{ ...event, remainingDays: 6 }] },
    { ...weather, activeEvents: [{ ...event, id: 'absent' }] }
  ]) expect(isCitySave({ ...city, weather: invalid })).toBe(false);
});

test('a saved starter count must fit within the number of allocated buildings', () => {
  expect(isCitySave({ ...city, buildingIdCounter: 4, starterBuildingCount: 1 })).toBe(true);
  for (const fields of [
    { starterBuildingCount: 6 },
    { buildingIdCounter: 4, starterBuildingCount: 6 },
    { buildingIdCounter: 4, starterBuildingCount: -1 }
  ]) expect(isCitySave({ ...city, ...fields })).toBe(false);
});
