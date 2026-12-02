import { expect, test } from 'bun:test';
import type { GridPosition } from '../src/grid/GridCoords';
import { getTileTypeAt } from '../src/grid/TileTypes';
import { bordersBoulevard } from '../src/simulation/Boulevards';
import { isStreetLayout, StreetNetwork, streetKey } from '../src/simulation/StreetNetwork';
import { GRID_SIZE } from '../src/types';

const clear = () => false;
const distance = (a: GridPosition, b: GridPosition) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
const key = (point: GridPosition) => streetKey(point.x, point.z);

function checkRoute(
  network: StreetNetwork,
  route: GridPosition[],
  lot: GridPosition,
  blocked: (x: number, z: number) => boolean = clear
) {
  expect(route.length).toBeGreaterThan(0);
  expect(new Set(route.map(key)).size).toBe(route.length);
  expect(bordersBoulevard(route[0].x, route[0].z) || network.borders(route[0].x, route[0].z)).toBe(true);
  for (const [i, cell] of route.entries()) {
    expect(cell.x >= 0 && cell.x < GRID_SIZE && cell.z >= 0 && cell.z < GRID_SIZE).toBe(true);
    expect(getTileTypeAt(cell.x, cell.z)).not.toBe('sea');
    expect(blocked(cell.x, cell.z)).toBe(false);
    expect(network.has(cell.x, cell.z)).toBe(false);
    expect(cell).not.toEqual(lot);
    if (i > 0) expect(distance(route[i - 1], cell)).toBe(1);
  }
  expect(distance(route.at(-1)!, lot)).toBe(1);
}

test('residential frontage follows the shortest cardinal connection from either side of the old boulevards', () => {
  const net = new StreetNetwork();
  const seawardLot = { x: 38, z: 11 };
  expect(net.planAccess(seawardLot.x, seawardLot.z, clear)).toEqual([
    { x: 38, z: 13 }, { x: 38, z: 12 }
  ]);
  expect(net.planAccess(38, 13, clear)).toEqual([]);
  expect(net.planAccess(38, 14, clear)).toEqual([]);
  const inlandLot = { x: 38, z: 24 };
  const path = net.planAccess(inlandLot.x, inlandLot.z, clear)!;
  expect(path).toHaveLength(6);
  checkRoute(net, path, inlandLot);
  expect(net.snapshot()).toEqual([]);
});

test('blocked direct routes take a deterministic shortest detour, and sealed or off-map sites have no access', () => {
  const net = new StreetNetwork();
  const lot = { x: 38, z: 24 };
  const obstacle = (x: number, z: number) => x === lot.x && z === 20;
  const detour = net.planAccess(lot.x, lot.z, obstacle)!;
  expect(detour).toHaveLength(7);
  checkRoute(net, detour, lot, obstacle);
  expect(net.planAccess(lot.x, lot.z, obstacle)).toEqual(detour);
  expect(net.planAccess(lot.x, lot.z, (x, z) => distance({ x, z }, lot) === 1)).toBeNull();
  expect(net.planAccess(-1, lot.z, clear)).toBeNull();
  expect(net.planAccess(GRID_SIZE, lot.z, clear)).toBeNull();
  const farWest = { x: 0, z: 25 };
  checkRoute(net, net.planAccess(farWest.x, farWest.z, clear)!, farWest);
});

test('existing streets provide free access and shorten new branches without paving their occupied tiles again', () => {
  const net = new StreetNetwork();
  for (let z = 18; z <= 22; z++) net.add(36, z);
  const old = net.snapshot();
  expect(net.planAccess(37, 22, clear)).toEqual([]);
  expect(net.planAccess(38, 22, clear)).toEqual([{ x: 37, z: 22 }]);
  expect(net.snapshot()).toEqual(old);
  net.add(37, 22);
  expect(net.planAccess(38, 22, clear)).toEqual([]);
});

test('the first deep inland lot can use a three-tile side street to earn the depth milestone', () => {
  const net = new StreetNetwork();
  const lot = { x: 35, z: 20 };
  const standard = net.planAccess(lot.x, lot.z, clear)!;
  expect(standard).toEqual([{ x: 35, z: 18 }, { x: 35, z: 19 }]);
  const deep = net.planAccess(lot.x, lot.z, clear, true)!;
  expect(deep).toHaveLength(3);
  checkRoute(net, deep, lot);
  expect(deep.at(-1)?.z).toBe(lot.z);
  for (const cell of deep) net.add(cell.x, cell.z);
  expect(net.getDepth()).toBe(3);
  expect(net.planAccess(lot.x, lot.z, clear, true)).toEqual([]);
});

test('legacy lower-boulevard and new seaward branches both restore, while blocked, duplicate and detached roads fail validation', () => {
  const old = [{ x: 36, z: 18 }, { x: 36, z: 19 }, { x: 36, z: 20 }];
  const seaward = [{ x: 38, z: 13 }, { x: 38, z: 12 }];
  const combined = [...old, ...seaward];
  expect(isStreetLayout(old, new Set())).toBe(true);
  expect(isStreetLayout(combined, new Set())).toBe(true);
  const restored = new StreetNetwork();
  restored.restore(combined);
  expect(restored.snapshot()).toEqual(combined);
  expect(restored.planAccess(38, 11, clear)).toEqual([]);
  expect(restored.remove(38, 13)).toBe(false);
  expect(restored.snapshot()).toEqual(combined);
  expect(isStreetLayout(combined, new Set([key(seaward[1])]))).toBe(false);
  expect(isStreetLayout([...combined, seaward[0]], new Set())).toBe(false);
  expect(isStreetLayout([...combined, { x: 4, z: 28 }], new Set())).toBe(false);
  expect(isStreetLayout([...combined, { x: 37, z: 21 }], new Set())).toBe(false);
  const toShore = [...seaward, { x: 38, z: 11 }, { x: 38, z: 10 }, { x: 38, z: 9 }];
  expect(isStreetLayout(toShore, new Set())).toBe(true);
  expect(isStreetLayout([...toShore, { x: 38, z: 8 }], new Set())).toBe(false);
});
