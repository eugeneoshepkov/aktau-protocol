import { getTileTypeAt } from '../grid/TileTypes';
import { GRID_SIZE, TILE_SIZE } from '../types';

export const BOULEVARD_ROW = 18;
export const BOULEVARD_ASPHALT_WIDTH = 0.36;

// World-space centre lines shared by the old-town model and the street planner.
export const CITY_BOULEVARDS = [
  { x: 44.75, z: 14, length: 25.5, horizontal: true },
  { x: 43, z: BOULEVARD_ROW, length: 29, horizontal: true },
  { x: 32.9, z: 14.58, length: 7.55, horizontal: false },
  { x: 42, z: 12.3, length: 11.55, horizontal: false },
  { x: 57.35, z: 17.26, length: 11.57, horizontal: false },
  { x: 54.18, z: 23.03, length: 6.34, horizontal: true }
] as const;

interface BoulevardLink {
  readonly dx: number;
  readonly dz: number;
  readonly distance: number;
}

// Keep both verges of a road whose centre line sits just off a tile boundary (e.g. x=32.9).
// Roots stop at the actual ends of the asphalt and cannot sit on water or beyond the map.
const verges = new Map<number, BoulevardLink[]>();
for (let z = 0; z < GRID_SIZE; z++) {
  for (let x = 0; x < GRID_SIZE; x++) {
    const cx = (x + 0.5) * TILE_SIZE,
      cz = (z + 0.5) * TILE_SIZE;
    for (const road of CITY_BOULEVARDS) {
      const offset = road.horizontal ? road.z - cz : road.x - cx;
      const along = road.horizontal ? cx - road.x : cz - road.z;
      if (
        Math.abs(along) > road.length / 2 ||
        Math.abs(offset) > (TILE_SIZE + BOULEVARD_ASPHALT_WIDTH) / 2
      )
        continue;
      if (getTileTypeAt(x, z) === 'sea') continue;
      const key = x + z * GRID_SIZE;
      let links = verges.get(key);
      if (!links) verges.set(key, (links = []));
      links.push({
        dx: road.horizontal ? 0 : Math.sign(offset),
        dz: road.horizontal ? Math.sign(offset) : 0,
        distance: Math.abs(offset)
      });
    }
  }
}

const noLinks: readonly BoulevardLink[] = [];

export function boulevardLinks(x: number, z: number): readonly BoulevardLink[] {
  if (!Number.isInteger(x) || !Number.isInteger(z) || x < 0 || x >= GRID_SIZE) return noLinks;
  return verges.get(x + z * GRID_SIZE) ?? noLinks;
}

export function bordersBoulevard(x: number, z: number): boolean {
  return boulevardLinks(x, z).length > 0;
}
