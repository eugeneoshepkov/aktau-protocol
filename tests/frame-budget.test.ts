import { expect, test } from 'bun:test';
import { FrameBudget } from '../src/engine/FrameBudget';

test('sustained slow rendering scales down promptly and recovers after a fast stretch', () => {
  const budget = new FrameBudget();
  const collectChanges = (frameMs: number, count: number) => {
    const scales: number[] = [];
    for (let frame = 0; frame < count; frame++) {
      const scale = budget.sample(frameMs);
      if (scale !== undefined) scales.push(scale);
    }
    return scales;
  };
  expect(collectChanges(60, 120)).toEqual([1.25, 1.5, 1.75, 2]);
  expect(collectChanges(16, 200)).toEqual([]);
  budget.resetSample();
  expect(collectChanges(16, 200)).toEqual([]);
  expect(collectChanges(16, 30)).toEqual([1.75]);
  expect(collectChanges(16, 800)).toEqual([1.5, 1.25, 1]);
});
