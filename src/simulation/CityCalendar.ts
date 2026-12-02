export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];
export const SEASON_HEAT_MULTIPLIER: Record<Season, number> = {
  spring: 1.0,
  summer: 0.5,
  autumn: 1.2,
  winter: 2.0
};
export const SEASON_LENGTH = 30;

export function seasonOn(day: number): Season {
  return SEASONS[seasonIndex(day) % SEASONS.length];
}

export function seasonIndex(day: number): number {
  return Math.floor((day - 1) / SEASON_LENGTH);
}

export const WATER_REPAIR_DAYS = 7;
export const HEAT_REPAIR_DAYS = 5;
