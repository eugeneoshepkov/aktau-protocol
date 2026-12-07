import type { BuildingType } from '../types';

interface Lot {
  type: BuildingType;
  x: number;
  z: number;
}

export const STARTER_DISTRICT: Lot[] = [
  { type: 'reactor', x: 38, z: 12 },
  { type: 'pump', x: 35, z: 9 },
  { type: 'distiller', x: 35, z: 12 },
  { type: 'microrayon', x: 37, z: 15 },
  { type: 'water_tank', x: 34, z: 15 },
  { type: 'thermal_plant', x: 42, z: 16 }
];

export interface DistrictOrder {
  id: string;
  measure: BuildingType | 'population' | 'day';
  target: number;
  reward?: { resource: 'population' | 'electricity' | 'freshWater'; amount: number };
  sites?: [number, number][];
}

export const CHARTER_DAY = 121;

export const FIRST_SHIFT_ORDERS = [
  {
    id: 'homes',
    measure: 'microrayon',
    target: 2,
    reward: { resource: 'population', amount: 25 },
    sites: [[39, 15]]
  },
  {
    id: 'intake',
    measure: 'pump',
    target: 2,
    reward: { resource: 'electricity', amount: 30 },
    sites: [[38, 7]]
  },
  {
    id: 'water',
    measure: 'distiller',
    target: 2,
    reward: { resource: 'freshWater', amount: 40 },
    sites: [[40, 9]]
  }
] satisfies DistrictOrder[];

export const DISTRICT_ORDERS: DistrictOrder[] = [
  ...FIRST_SHIFT_ORDERS,
  {
    id: 'district',
    measure: 'microrayon',
    target: 4,
    reward: { resource: 'population', amount: 30 },
    sites: [
      [40, 12],
      [42, 13]
    ]
  },
  {
    id: 'residents',
    measure: 'population',
    target: 180
  },
  {
    id: 'winter',
    measure: 'day',
    target: CHARTER_DAY
  }
];

export const CIVIC_PROJECTS = {
  public_garden: { resource: 'freshWater', offsetX: -7, offsetZ: 0 },
  district_heating: { resource: 'heat', offsetX: 6, offsetZ: -2 }
} as const;
export type CivicProjectKind = keyof typeof CIVIC_PROJECTS;
export interface CivicProject {
  kind: CivicProjectKind;
  gridX: number;
  gridZ: number;
}
export const CIVIC_POWER_COST = 80;
export const CIVIC_MATERIAL_COST = 40;
export const CIVIC_SAVINGS = 0.25;

export const WATERFRONT_EXPANSION: Record<'homes' | 'residents', DistrictOrder> = {
  homes: { id: 'fifth', measure: 'microrayon', target: 5, sites: [[37, 10]] },
  residents: { id: 'settle', measure: 'population', target: 250 }
};

export const FIELD_HOUSING: DistrictOrder = {
  id: 'sixth', measure: 'microrayon', target: 6, sites: [[38, 17]]
};
export const FIELD_RETURN_DELAY = 121;
export type FieldSeason =
  | { phase: 'housing' }
  | { phase: 'trial' | 'tower' | 'returned'; sentCrew: boolean; completionDay: number };

export function fieldPhaseOn(day: number, completionDay: number): 'trial' | 'tower' | 'returned' {
  if (day < completionDay) return 'trial';
  return day < completionDay + FIELD_RETURN_DELAY ? 'tower' : 'returned';
}

// Minimum spacing between buildings (in tiles) - prevents cramped placement
const MIN_BUILDING_SPACING = 1;

export function overlapsSite(site: { gridX: number; gridZ: number }, x: number, z: number): boolean {
  return (
    Math.abs(site.gridX - x) <= MIN_BUILDING_SPACING &&
    Math.abs(site.gridZ - z) <= MIN_BUILDING_SPACING
  );
}
