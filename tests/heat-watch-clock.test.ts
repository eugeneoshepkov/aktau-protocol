import { expect, test } from 'bun:test';
import { HeatWatchClock } from '../src/simulation/HeatWatchClock';
import { NORMAL_DAY_MS, TickSystem } from '../src/simulation/TickSystem';

test('heat alerts slow fast play, escalate once and respect the player resuming', () => {
  const clock = new TickSystem(250);
  const watch = new HeatWatchClock(clock);
  watch.update('drawing');
  expect(clock.getTickRate()).toBe(NORMAL_DAY_MS);
  expect(clock.isPausedState()).toBe(false);
  clock.setTickRate(250);
  watch.update('drawing');
  expect(clock.getTickRate()).toBe(250);
  watch.update('urgent');
  expect(clock.getTickRate()).toBe(NORMAL_DAY_MS);
  expect(clock.isPausedState()).toBe(true);

  clock.resume();
  for (const status of ['urgent', 'repair', 'urgent', 'drawing', 'drawing'] as const) {
    watch.update(status);
    expect(clock.isPausedState()).toBe(false);
  }
  watch.update('urgent');
  expect(clock.isPausedState()).toBe(true);
  clock.resume();
  watch.update('steady');
  watch.update('urgent');
  expect(clock.isPausedState()).toBe(true);
});

test('losing a heat connection while inspecting a city holds the clock after dialogs close', () => {
  const clock = new TickSystem();
  const watch = new HeatWatchClock(clock);
  clock.onModalOpen();
  clock.onModalOpen();
  watch.update('unserved');
  clock.onModalClose();
  clock.onModalClose();
  expect(clock.isPausedState()).toBe(true);
  clock.resume();
  watch.update('unserved');
  expect(clock.isPausedState()).toBe(false);
  watch.reset(); // An explicit restore starts a fresh assessment of this saved day.
  watch.update('unserved');
  expect(clock.isPausedState()).toBe(true);
});
