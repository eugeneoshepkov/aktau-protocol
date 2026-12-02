import { seasonOn } from './CityCalendar';

export const HARBOR_UNLOCK_ORDERS = 3;
export const HARBOR_TRAVEL_DAYS = 4;

export const HARBOR_CARGO = {
  batteries: { cost: 'freshWater', payment: 45, supply: 'electricity', amount: 65 },
  water: { cost: 'electricity', payment: 35, supply: 'freshWater', amount: 65 },
  fuel: { cost: 'electricity', payment: 35, supply: 'heat', amount: 70 }
} as const;

export type HarborCargo = keyof typeof HARBOR_CARGO;

export interface HarborRun {
  cargo: HarborCargo;
  departureDay: number;
}

export function harborArrivalDay(run: HarborRun): number {
  return run.departureDay + HARBOR_TRAVEL_DAYS;
}

export function isHarborRun(value: unknown, day: number): value is HarborRun {
  if (!value || typeof value !== 'object') return false;
  const { cargo, departureDay } = value as Record<string, unknown>;
  return (
    typeof cargo === 'string' &&
    Object.hasOwn(HARBOR_CARGO, cargo) &&
    typeof departureDay === 'number' &&
    Number.isSafeInteger(departureDay + HARBOR_TRAVEL_DAYS) &&
    Number.isSafeInteger(departureDay) &&
    departureDay >= 1 &&
    departureDay <= day
  );
}

export function harborOffersOn(day: number): readonly HarborCargo[] {
  const season = seasonOn(day);
  return ['batteries', season === 'autumn' || season === 'winter' ? 'fuel' : 'water'];
}
