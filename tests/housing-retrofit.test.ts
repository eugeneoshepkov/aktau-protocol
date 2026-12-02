import { expect, mock, test } from 'bun:test';
import { DISTRICT_ORDERS, STARTER_DISTRICT } from '../src/simulation/DistrictPlan';
import { GameState } from '../src/simulation/GameState';
import { RETROFIT_HEAT_SAVINGS, RETROFIT_POWER_COST } from '../src/simulation/HousingRetrofit';
import { BUILDING_PRODUCTION } from '../src/types';

test('a connected home can be sealed once and uses less winter heat after reloading', () => {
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
    const connected = (home: { gridX: number }) => ({
      isFullyOperational: home.gridX !== 20,
      hasHeat: true
    });
    city.setConnectionChecker(connected);
    for (const { type, x, z } of STARTER_DISTRICT) city.placeBuilding(type, x, z);
    const home = city.getBuildings().find((building) => building.type === 'microrayon')!;
    expect(city.retrofitHousing(home.id)).toBe(false);
    for (const { measure, sites } of DISTRICT_ORDERS) {
      if (measure === 'day' || measure === 'population') continue;
      for (const [x, z] of sites!) expect(city.placeBuilding(measure, x, z)).not.toBeNull();
    }
    expect(city.isHousingRetrofitAvailable()).toBe(true);
    const offGrid = city.placeBuilding('microrayon', 20, 20)!;
    expect(city.getRetrofitStatus(offGrid)).toBe('unserved');
    expect(city.retrofitHousing(offGrid.id)).toBe(false);
    city.removeBuilding(offGrid.id);
    city.addResources({ electricity: RETROFIT_POWER_COST - 1 - city.getResources().electricity });
    expect(city.getRetrofitStatus(home)).toBe('power');
    expect(city.retrofitHousing(home.id)).toBe(false);
    city.addResources({ electricity: 61 });
    expect(city.save()).toBe(true);
    const original = JSON.parse(saved!);
    // Load the same earlier city into two winter runs with headroom in the heat reserve.
    saved = JSON.stringify({
      ...original,
      day: 95,
      resources: { ...original.resources, heat: 65 }
    });
    const baseline = saved;
    expect(city.load()).toBe(true);
    const unsealed = new GameState();
    unsealed.setConnectionChecker(connected);
    expect(unsealed.load()).toBe(true);

    const changed = mock(() => {});
    city.on('housingRetrofit', changed);
    const power = city.getResources().electricity;
    expect(city.retrofitHousing(home.id)).toBe(true);
    expect(city.retrofitHousing(home.id)).toBe(false);
    expect(city.getResources().electricity).toBe(power - RETROFIT_POWER_COST);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(city.save()).toBe(true);
    expect(city.load()).toBe(true);
    expect(city.getBuildingAt(home.gridX, home.gridZ)?.weatherproofed).toBe(true);
    expect(city.getDiagnosticReport().actions.some((e) => e.action === 'housingRetrofit')).toBe(
      true
    );

    const baseHeat = BUILDING_PRODUCTION.microrayon.consumes.heat!;
    const demand = (homes: number) =>
      Math.ceil(
        Math.ceil(homes * baseHeat * city.getSeasonMultiplier()) *
          city.getPopulationEfficiencyPenalty()
      );
    const savedHeat = demand(4) - demand(4 - RETROFIT_HEAT_SAVINGS);
    expect(savedHeat).toBeGreaterThan(0);
    city.tick();
    unsealed.tick();
    expect(city.getResources().heat).toBe(unsealed.getResources().heat + savedHeat);

    const broken = JSON.parse(baseline);
    broken.buildings.find((b: { type: string }) => b.type === 'reactor').weatherproofed = true;
    saved = JSON.stringify(broken);
    expect(city.load()).toBe(false);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
