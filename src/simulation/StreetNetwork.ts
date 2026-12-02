import type { GridPosition } from '../grid/GridCoords';
import { getTileTypeAt } from '../grid/TileTypes';
import { GRID_SIZE } from '../types';
import { BOULEVARD_ROW, bordersBoulevard } from './Boulevards';

export const STREET_UNLOCK_ORDERS = 4;
export { BOULEVARD_ROW } from './Boulevards';
export const STREET_TARGET = 3;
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

function isDryGround(x: number, z: number): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(z) &&
    x >= 0 &&
    x < GRID_SIZE &&
    z >= 0 &&
    z < GRID_SIZE &&
    getTileTypeAt(x, z) !== 'sea'
  );
}

function connectedToBoulevard(tiles: ReadonlyMap<number, GridPosition>): boolean {
  const queue = [...tiles.values()].filter(({ x, z }) => bordersBoulevard(x, z));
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
  if (!Array.isArray(value) || value.length > GRID_SIZE * GRID_SIZE) return false;
  const tiles = new Map<number, GridPosition>();
  for (const cell of value) {
    if (!cell || typeof cell !== 'object') return false;
    const { x, z } = cell;
    if (typeof x !== 'number' || typeof z !== 'number' || !isDryGround(x, z)) return false;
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

  /** New tiles in paving order, an empty route for existing frontage, or null if isolated. */
  public planAccess(
    x: number, z: number, isBlocked: (x: number, z: number) => boolean, preferDeepFrontage = false
  ): GridPosition[] | null {
    if (!isDryGround(x, z) || this.has(x, z)) return null;
    if (bordersBoulevard(x, z) || this.borders(x, z)) return [];

    const sideFronts = [[-1, 0], [1, 0]] as const;
    const deepRow = BOULEVARD_ROW + STREET_TARGET - 1;
    const deepHome = preferDeepFrontage && z >= deepRow;
    const unavailable = new Set([streetKey(x, z)]);

    // Work outward from the front doors. Every square adjoining an existing street
    // or a boulevard is a possible end of the search and beginning of the build.
    const search = (fronts: readonly (readonly [number, number])[], limit = Infinity) => {
      const towardLot = new Map<number, number>();
      const queue: number[] = [];
      const enqueue = (nx: number, nz: number, previous: number) => {
        if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) return;
        const key = streetKey(nx, nz);
        if (towardLot.has(key) || unavailable.has(key)) return;
        if (!isDryGround(nx, nz) || isBlocked(nx, nz)) {
          unavailable.add(key);
          return;
        }
        towardLot.set(key, previous);
        queue.push(key);
      };
      for (const [dx, dz] of fronts) enqueue(x + dx, z + dz, -1);
      let start = 0;
      for (let length = 1; start < queue.length && length <= limit; length++) {
        const end = queue.length;
        for (let i = start; i < end; i++) {
          let key = queue[i];
          const cx = key % GRID_SIZE, cz = Math.floor(key / GRID_SIZE);
          if (!this.borders(cx, cz) && !bordersBoulevard(cx, cz)) continue;
          const route: GridPosition[] = [];
          while (key !== -1) {
            route.push({ x: key % GRID_SIZE, z: Math.floor(key / GRID_SIZE) });
            key = towardLot.get(key)!;
          }
          return route;
        }
        if (length === limit) break;
        for (let i = start; i < end; i++) {
          const key = queue[i], cx = key % GRID_SIZE, cz = Math.floor(key / GRID_SIZE);
          for (const [dx, dz] of STREET_DIRECTIONS) enqueue(cx + dx, cz + dz, key);
        }
        start = end;
      }
      return null;
    };

    const fronts = deepHome ? [...sideFronts, [0, -1] as const, [0, 1] as const] : STREET_DIRECTIONS;
    const shortest = search(fronts);
    if (!shortest || !deepHome || this.depth >= STREET_TARGET || shortest.some(tile => tile.z >= deepRow)) {
      return shortest;
    }
    // Give the first inland block a street on its own row if one more tile opens
    // the quarter. Existing frontage was handled above and is never paved twice.
    return search(sideFronts, shortest.length + 1) ?? shortest;
  }

  public add(x: number, z: number): void {
    this.tiles.set(streetKey(x, z), { x, z });
    this.depth = Math.max(this.depth, z - BOULEVARD_ROW + 1);
  }

  public remove(x: number, z: number): boolean {
    if (!this.has(x, z)) return false;
    const key = streetKey(x, z);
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
