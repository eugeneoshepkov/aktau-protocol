export const FORCED_EVENT_INTERVAL = 20;

export const WEATHER_DURATIONS = {
  sandstorm: 5,
  cold_snap: 3,
  equipment_failure: 2,
  population_surge: 7,
  reactor_scram: 3,
  water_contamination: 4,
  favorable_winds: 5,
  heat_wave: 4,
  algae_bloom: 5,
  blizzard: 4,
  arctic_front: 5,
  pipe_freeze: 2
} as const;

export interface WeatherSnapshot {
  daysSinceLastEvent: number;
  activeEvents: { id: keyof typeof WEATHER_DURATIONS; remainingDays: number }[];
}

export function isWeatherSnapshot(snapshot: unknown): snapshot is WeatherSnapshot {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const { daysSinceLastEvent, activeEvents } = snapshot as Record<string, unknown>;
  if (
    typeof daysSinceLastEvent !== 'number' ||
    !Number.isSafeInteger(daysSinceLastEvent) ||
    daysSinceLastEvent < 0 ||
    daysSinceLastEvent > FORCED_EVENT_INTERVAL ||
    !Array.isArray(activeEvents)
  ) return false;
  const seen = new Set<string>();
  for (const entry of activeEvents) {
    if (!entry || typeof entry !== 'object') return false;
    const { id, remainingDays } = entry;
    if (
      typeof id !== 'string' || !Object.hasOwn(WEATHER_DURATIONS, id) || seen.has(id) ||
      !Number.isSafeInteger(remainingDays) || remainingDays < 1 ||
      remainingDays > WEATHER_DURATIONS[id as keyof typeof WEATHER_DURATIONS]
    ) return false;
    seen.add(id);
  }
  return true;
}
