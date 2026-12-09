import { expect, spyOn, test } from 'bun:test';
import { NullEngine, Scene } from '@babylonjs/core';
import { getTileTypeAt } from '../src/grid/TileTypes';
import { PipeManager } from '../src/managers/PipeManager';
import { allocatePipeNetwork } from '../src/simulation/PipeNetwork';
import { GameState, gameState } from '../src/simulation/GameState';
import type { Building, BuildingType } from '../src/types';

function lot(type: BuildingType, gridX: number, gridZ: number): Building {
  return { type, gridX, gridZ, id: type + '-' + gridX + '-' + gridZ };
}

test.each([9, 10])('a new distiller at (37,%i) gets the spare pump and leaves existing homes supplied after reload', z => {
  const city = new GameState();
  using layouts = spyOn(gameState, 'getBuildings').mockImplementation(() => city.getBuildings());
  const engine = new NullEngine();
  const pipes = new PipeManager(new Scene(engine));
  const refresh = () => pipes.rebuildPipes();
  city.on('buildingPlaced', refresh);
  city.on('buildingRemoved', refresh);
  city.setConnectionChecker(b => ({ isFullyOperational: pipes.isFullyOperational(b), hasHeat: pipes.isSuppliedWith(b, 'heat') }));
  const storage = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value)
    }
  });
  try {
    city.placeStarterDistrict();
    city.placeBuilding('microrayon', 39, 15);
    const pump = city.placeBuilding('pump', 38, 7)!;
    expect(city.canPlaceBuilding('distiller', 37, z, getTileTypeAt(37, z)).canPlace).toBe(true);
    expect(city.getCompletedOrders()).toBe(2);
    const original = pipes.getNetworkSnapshot();
    const preview = { ...lot('distiller', 37, z), id: 'virtual_preview' };
    expect(pipes.getPlacementImpact('distiller', 37, z)).toEqual([]);
    expect(pipes.getLotConnections('distiller', 37, z)).toEqual({ water: true, heat: true });
    expect(pipes.getConnectionsForBuilding(preview)).toContainEqual({ type: 'water', direction: 'incoming', building: pump });
    expect(pipes.getNetworkSnapshot()).toEqual(original);
    const plant = city.placeBuilding('distiller', 37, z)!;
    expect(pipes.getConnectionsForBuilding(plant)).toContainEqual({ type: 'water', direction: 'incoming', building: pump });
    expect(city.getCompletedOrders()).toBe(3);
    expect(city.getOperationalCount('microrayon')).toBe(2);
    const built = pipes.getNetworkSnapshot();
    expect(city.save()).toBe(true);
    expect(city.load()).toBe(true);
    expect(pipes.getNetworkSnapshot()).toEqual(built);
    expect(city.getOperationalCount('distiller')).toBe(2);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    pipes.dispose();
    engine.dispose();
  }
});

test('a provider can change without interrupting an earlier plant to serve a later plant with only one reachable pump', () => {
  const pumpA = lot('pump', 6, 5), pumpB = lot('pump', 12, 5);
  const old = lot('distiller', 8, 5), next = lot('distiller', 4, 5);
  const before = [pumpA, pumpB, old];
  const pumping = (buildings: Building[]) => allocatePipeNetwork(buildings).supplyAllocations
    .filter(a => a.resource === 'seawater').map(a => [a.consumer.id, a.producer.id]);
  expect(pumping(before)).toEqual([[old.id, pumpA.id]]);
  expect(pumping([...before, next])).toEqual([[old.id, pumpB.id], [next.id, pumpA.id]]);
});

test('the preview names the two existing homes that will lose heat to a higher-priority distiller', () => {
  const homes = [lot('microrayon', 29, 17), lot('microrayon', 31, 17),
    lot('microrayon', 25, 18), lot('microrayon', 27, 19)];
  const buildings = [lot('thermal_plant', 29, 15), lot('pump', 29, 10), lot('pump', 24, 12),
    lot('distiller', 31, 14), lot('water_tank', 27, 15), ...homes];
  using layouts = spyOn(gameState, 'getBuildings').mockReturnValue(buildings);
  const engine = new NullEngine();
  const pipes = new PipeManager(new Scene(engine));
  try {
    pipes.rebuildPipes();
    const site = lot('distiller', 30, 12);
    const before = pipes.captureSupply();
    const impact = pipes.getPlacementImpact(site.type, site.gridX, site.gridZ);
    expect(impact).toEqual(homes.slice(2).map(building => ({ building, resources: ['heat'] })));
    expect(pipes.isSuitableLot(site.type, site.gridX, site.gridZ)).toBe(false);
    expect(pipes.wouldBeOperational(site.type, site.gridX, site.gridZ)).toBe(true);
    buildings.push(site);
    pipes.rebuildPipes();
    const after = pipes.captureSupply();
    for (const [id, received] of before) {
      expect(received.filter(r => !after.get(id)!.includes(r))).toEqual(impact.find(row => row.building.id === id)?.resources ?? []);
    }
    expect(pipes.isFullyOperational(site)).toBe(true);
  } finally {
    pipes.dispose();
    engine.dispose();
  }
});
