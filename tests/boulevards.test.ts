import { expect, test } from 'bun:test';
import { bordersBoulevard, boulevardLinks } from '../src/simulation/Boulevards';

test('street verges meet the painted boulevard on either side of its real centre line', () => {
  expect(boulevardLinks(36, 13)).toEqual([{ dx: 0, dz: 1, distance: 0.5 }]);
  expect(boulevardLinks(36, 14)).toEqual([{ dx: 0, dz: -1, distance: 0.5 }]);
  for (const [x, direction] of [
    [32, 1],
    [33, -1]
  ]) {
    const [link] = boulevardLinks(x, 11);
    expect(link.dx).toBe(direction);
    expect(link.dz).toBe(0);
    expect(x + 0.5 + link.dx * link.distance).toBeCloseTo(32.9);
  }
  for (let x = 29; x < 50; x++) expect(bordersBoulevard(x, 18)).toBe(true);
  expect(bordersBoulevard(31, 13)).toBe(false); // Beyond the short boulevard's end.
  expect(bordersBoulevard(36, 15)).toBe(false); // An interior lot still needs a street.
  expect(bordersBoulevard(57, 15)).toBe(false); // Painted old town outside the buildable map.
  expect(bordersBoulevard(32, 9)).toBe(false); // Water at the edge of the harbor.
});
