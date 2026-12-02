import { expect, mock, test } from 'bun:test';
import { DISTRICT_ORDERS, STARTER_DISTRICT } from '../src/simulation/DistrictPlan';
import { GameState } from '../src/simulation/GameState';
import { HARBOR_CARGO, HARBOR_UNLOCK_ORDERS } from '../src/simulation/HarborRun';
import { RESOURCE_CAPS } from '../src/types';

function starterCity() {
  const city = new GameState();
  city.setConnectionChecker(() => ({ isFullyOperational: true, hasHeat: true }));
  for (const { type, x, z } of STARTER_DISTRICT) city.placeBuilding(type, x, z);
  return city;
}

function openHarbor(city: GameState) {
  for (const { measure, sites } of DISTRICT_ORDERS.slice(0, HARBOR_UNLOCK_ORDERS)) {
    if (!sites || measure === 'day' || measure === 'population')
      throw new Error('Expected building order');
    for (const [x, z] of sites) expect(city.placeBuilding(measure, x, z)).not.toBeNull();
  }
}

function withSave(run: (storage: Map<string, string>) => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value)
    }
  });
  try {
    run(storage);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}

test('a harbor run unlocks with the second supply line and charges only when booked', () => {
  const city = starterCity();
  expect(city.getHarborStatus()).toBe('closed');
  expect(city.dispatchHarborRun('batteries')).toBe(false);
  openHarbor(city);
  expect(city.getHarborStatus()).toBe('open');
  expect(city.getHarborOffers()).toEqual(['batteries', 'water']);
  expect(city.dispatchHarborRun('fuel')).toBe(false);

  const { cost, payment, supply } = HARBOR_CARGO.batteries;
  city.addResources({ [cost]: payment - 1 - city.getResources()[cost] });
  expect(city.dispatchHarborRun('batteries')).toBe(false);
  expect(city.getHarborRun()).toBeNull();
  city.addResources({ [cost]: 11 });
  const power = city.getResources()[supply];
  expect(city.dispatchHarborRun('batteries')).toBe(true);
  expect(city.getResources()[cost]).toBe(10);
  expect(city.getResources()[supply]).toBe(power);
  expect(city.getHarborStatus()).toBe('underway');
  expect(city.dispatchHarborRun('water')).toBe(false);
  city.reset();
  expect(city.getHarborStatus()).toBe('closed');
  expect(city.getHarborRun()).toBeNull();
});

test('a saved run unloads once, within storage limits, and uses the departure season slot', () => {
  withSave((storage) => {
    const city = starterCity();
    openHarbor(city);
    expect(city.save()).toBe(true);
    const earlierCity = JSON.parse(storage.get('aktau-save')!);
    delete earlierCity.harborRun;
    storage.set('aktau-save', JSON.stringify({ ...earlierCity, day: 59 }));
    expect(city.load()).toBe(true);
    expect(city.getHarborRun()).toBeNull();

    expect(city.dispatchHarborRun('water')).toBe(true);
    city.tick();
    city.tick();
    expect(city.getDay()).toBe(61);
    expect(city.getHarborOffers()).toEqual(['batteries', 'fuel']);
    expect(city.dispatchHarborRun('fuel')).toBe(false);
    expect(city.save()).toBe(true);
    const midRun = JSON.parse(storage.get('aktau-save')!);
    expect(midRun.harborRun).toEqual({ cargo: 'water', departureDay: 59 });

    const resumed = starterCity();
    const arrived = mock(() => {});
    resumed.on('harborArrival', arrived);
    expect(resumed.load()).toBe(true);
    expect(resumed.getHarborRun()).toEqual(midRun.harborRun);
    expect(resumed.getResources().electricity).toBe(midRun.resources.electricity);
    resumed.tick();
    expect(arrived).not.toHaveBeenCalled();
    resumed.tick();
    expect(resumed.getDay()).toBe(63);
    expect(arrived).toHaveBeenCalledTimes(1);

    const withoutCargo = starterCity();
    storage.set('aktau-save', JSON.stringify({ ...midRun, harborRun: null }));
    expect(withoutCargo.load()).toBe(true);
    withoutCargo.tick();
    withoutCargo.tick();
    const dailySupply = withoutCargo.getResources().freshWater;
    const loaded = Math.min(HARBOR_CARGO.water.amount, RESOURCE_CAPS.freshWater! - dailySupply);
    expect(loaded).toBeGreaterThan(0);
    expect(loaded).toBeLessThan(HARBOR_CARGO.water.amount);
    expect(arrived).toHaveBeenCalledWith({ cargo: 'water', received: loaded });
    expect(resumed.getResources().freshWater).toBe(dailySupply + loaded);
    expect(resumed.getHarborStatus()).toBe('open');
    expect(resumed.save()).toBe(true);
    expect(resumed.load()).toBe(true);
    resumed.tick();
    expect(arrived).toHaveBeenCalledTimes(1);
    expect(
      resumed.getDiagnosticReport().actions.filter((e) => e.action === 'harborArrival')
    ).toHaveLength(1);

    expect(resumed.dispatchHarborRun('fuel')).toBe(true);
    for (let n = 0; n < 4; n++) resumed.tick();
    expect(resumed.getHarborStatus()).toBe('returned');
    expect(resumed.dispatchHarborRun('batteries')).toBe(false);
    const receipt = resumed.getHarborRun();
    storage.set(
      'aktau-save',
      JSON.stringify({ ...midRun, harborRun: { cargo: 'fuel', departureDay: 59 } })
    );
    expect(resumed.load()).toBe(false);
    expect(resumed.getHarborRun()).toEqual(receipt);
  });
});
