import { expect, test } from 'bun:test';
import { NullEngine, Scene } from '@babylonjs/core';
import { CityModels } from '../src/models/CityModels';
import { GameState } from '../src/simulation/GameState';
import type { Building } from '../src/types';

test('a family moves in on first supply, persists through an outage, and restores quietly', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let saved = '';
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => saved,
      setItem: (_key: string, value: string) => { saved = value; }
    }
  });
  try {
    const city = new GameState();
    const arrivals: { home: Building; animate: boolean }[] = [];
    city.on('homeSettled', data => arrivals.push(data as (typeof arrivals)[number]));
    city.setConnectionChecker(() => ({
      isFullyOperational: city.getBuildings().some(b => b.type === 'water_tank'),
      hasHeat: true
    }));
    const home = city.placeBuilding('microrayon', 28, 20)!;
    expect(home.settled).toBeUndefined();
    const relay = city.placeBuilding('water_tank', 26, 20)!;
    expect(arrivals).toEqual([{ home, animate: true }]);
    city.removeBuilding(relay.id);
    expect(city.save()).toBe(true);
    expect(city.load()).toBe(true);
    expect(city.getBuildingAt(28, 20)?.settled).toBe(true);
    city.placeBuilding('water_tank', 26, 20);
    expect(arrivals).toHaveLength(1);

    expect(city.save()).toBe(true);
    const legacy = JSON.parse(saved);
    delete legacy.buildings[0].settled;
    saved = JSON.stringify(legacy);
    expect(city.load()).toBe(true);
    expect(arrivals[1]).toMatchObject({ home: { id: home.id, settled: true }, animate: false });
    const newHome = city.placeBuilding('microrayon', 30, 20)!;
    expect(arrivals[2]).toEqual({ home: newHome, animate: true });

    legacy.buildings[1].settled = true;
    saved = JSON.stringify(legacy);
    expect(city.load()).toBe(false);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('occupied flats draw their complete furnished geometry in a single batch through a retrofit', () => {
  const engine = new NullEngine();
  try {
    const models = CityModels.forScene(new Scene(engine));
    const flat = models.create('microrayon', 'home', 1);
    const original = flat.geometry;
    const emptyIndices = flat.getTotalIndices();
    models.updateApartment(flat, 1, false, true);
    expect(flat.getTotalIndices()).toBeGreaterThan(emptyIndices);
    expect(flat.geometry).not.toBe(original);
    expect(flat.geometry).toBe(models.create('microrayon', 'another household', 1, false, true).geometry);
    for (const sealed of [false, true]) {
      models.updateApartment(flat, 1, sealed, true);
      expect(flat.subMeshes).toHaveLength(1);
      expect(flat.subMeshes[0].indexCount).toBe(flat.getTotalIndices());
    }
  } finally {
    engine.dispose();
  }
});
