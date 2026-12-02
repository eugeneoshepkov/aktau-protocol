import type { HeatBudgetStatus } from './GameState';
import { NORMAL_DAY_MS, type TickSystem } from './TickSystem';

export class HeatWatchClock {
  private readonly clock: TickSystem;
  private reached: 'steady' | 'drawing' | 'urgent' = 'steady';

  constructor(clock: TickSystem) {
    this.clock = clock;
  }

  reset(): void {
    this.reached = 'steady';
  }

  update(status: HeatBudgetStatus): void {
    if (status === 'steady') {
      this.reset();
      return;
    }
    if (status === 'repair') {
      // The first missed delivery already pauses the city and opens its repair countdown.
      this.reached = 'urgent';
      return;
    }
    if (status === 'drawing') {
      const newWatch = this.reached === 'steady';
      this.reached = 'drawing';
      // Refilled reserves can buy several days without fixing the underlying deficit.
      // Keep playing, but warn again if a later storm makes heating urgent.
      if (!newWatch) return;
    } else {
      if (this.reached === 'urgent') return;
      this.reached = 'urgent';
      this.clock.pause();
    }
    if (this.clock.getTickRate() < NORMAL_DAY_MS) this.clock.setTickRate(NORMAL_DAY_MS);
  }
}
