import type { GridPosition } from '../grid/GridCoords';
import { getTileTypeAt } from '../grid/TileTypes';
import { GRID_SIZE } from '../types';

export const STREET_UNLOCK_ORDERS = 4;
export const BOULEVARD_ROW = 18;
export const STREET_TARGET = 3;
export const STREET_POWER_COST = 6;
export const STREET_HOME_DISCOUNT = 0.25;
export const INLAND_NEW_RESIDENTS = 25;
export const INLAND_WORKS_GRANT = 30;

export const STREET_DIRECTIONS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
] as const;

export function streetKey(x: number, z: number): number {
  return x + z * GRID_SIZE;
}

export function meetsBoulevard(x: number, z: number): boolean {
  return z === BOULEVARD_ROW && x >= 29 && x < GRID_SIZE;
}

export function isStreetGround(x: number, z: number): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(z) &&
    x >= 0 &&
    x < GRID_SIZE &&
    z >= BOULEVARD_ROW &&
    z < GRID_SIZE &&
    getTileTypeAt(x, z) !== 'sea'
  );
}

function connectedToBoulevard(tiles: ReadonlyMap<number, GridPosition>): boolean {
  const queue = [...tiles.values()].filter(({ x, z }) => meetsBoulevard(x, z));
  const seen = new Set(queue.map(({ x, z }) => streetKey(x, z)));
  for (let i = 0; i < queue.length; i++) {
    const { x, z } = queue[i];
    for (const [dx, dz] of STREET_DIRECTIONS) {
      const nextX = x + dx;
      if (nextX < 0 || nextX >= GRID_SIZE) continue;
      const key = streetKey(nextX, z + dz);
      const tile = tiles.get(key);
      if (!tile || seen.has(key)) continue;
      seen.add(key);
      queue.push(tile);
    }
  }
  return seen.size === tiles.size;
}

export function isStreetLayout(
  value: unknown,
  occupied: ReadonlySet<number>
): value is GridPosition[] {
  if (!Array.isArray(value) || value.length > GRID_SIZE * (GRID_SIZE - BOULEVARD_ROW)) return false;
  const tiles = new Map<number, GridPosition>();
  for (const cell of value) {
    if (!cell || typeof cell !== 'object') return false;
    const { x, z } = cell;
    if (typeof x !== 'number' || typeof z !== 'number' || !isStreetGround(x, z)) return false;
    const key = streetKey(x, z);
    if (tiles.has(key) || occupied.has(key)) return false;
    tiles.set(key, { x, z });
  }
  return connectedToBoulevard(tiles);
}

export class StreetNetwork {
  private readonly tiles = new Map<number, GridPosition>();
  private depth = 0;

  public getDepth(): number {
    return this.depth;
  }

  public has(x: number, z: number): boolean {
    return x >= 0 && x < GRID_SIZE && this.tiles.has(streetKey(x, z));
  }

  public borders(x: number, z: number): boolean {
    return STREET_DIRECTIONS.some(([dx, dz]) => this.has(x + dx, z + dz));
  }

  public canReach(x: number, z: number): boolean {
    return meetsBoulevard(x, z) || this.borders(x, z);
  }

  public add(x: number, z: number): void {
    this.tiles.set(streetKey(x, z), { x, z });
    this.depth = Math.max(this.depth, z - BOULEVARD_ROW + 1);
  }

  public remove(x: number, z: number): boolean {
    const key = streetKey(x, z);
    if (!this.tiles.has(key)) return false;
    const remaining = new Map(this.tiles);
    remaining.delete(key);
    if (!connectedToBoulevard(remaining)) return false;
    this.tiles.delete(key);
    this.depth = 0;
    for (const cell of this.tiles.values())
      this.depth = Math.max(this.depth, cell.z - BOULEVARD_ROW + 1);
    return true;
  }

  public snapshot(): GridPosition[] {
    return [...this.tiles.values()].map(({ x, z }) => ({ x, z }));
  }

  public restore(tiles: readonly GridPosition[] = []): void {
    this.tiles.clear();
    this.depth = 0;
    for (const { x, z } of tiles) this.add(x, z);
  }
}
