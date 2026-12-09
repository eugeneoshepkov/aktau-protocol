import { expect, test } from 'bun:test';
import { GameState } from '../src/simulation/GameState';
import { installPracticeStorage } from '../src/ui/PracticeStorage';

type Stores = Pick<Window, 'localStorage' | 'sessionStorage'>;

test('practice runs real city persistence in a fresh document and the original city can still resume', () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const realDocument = {} as Stores;
  installPracticeStorage(realDocument, 'ru', false);
  const bind = (store: Storage) => Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  try {
    bind(realDocument.localStorage);
    const original = new GameState();
    original.placeStarterDistrict();
    original.beginCheckpointHistory();
    original.tick();
    expect(original.save()).toBe(true);
    localStorage.setItem('aktau-chronicle-filed', '["welcome-aktau"]');
    localStorage.setItem('aktau-volume', '0.6');
    const before = Array.from({ length: localStorage.length }, (_, i) => {
      const key = localStorage.key(i)!;
      return [key, localStorage.getItem(key)];
    });
    const practiceDocument = {} as Stores;
    installPracticeStorage(practiceDocument, 'ru', false);
    bind(practiceDocument.localStorage);
    const practice = new GameState();
    expect(practice.resumeLatest()).toBe(false);
    expect(localStorage.getItem('aktau-locale')).toBe('ru');
    practice.setConnectionChecker(() => ({ isFullyOperational: true, hasHeat: true }));
    practice.placeStarterDistrict();
    practice.setFirstShift(true);
    practice.beginCheckpointHistory();
    expect(practice.placeBuilding('microrayon', 39, 15)).toBeTruthy();
    expect(practice.save()).toBe(true);
    expect(practice.getCompletedOrders()).toBe(1);
    expect(practice.getDay()).toBe(1);
    localStorage.setItem('aktau-muted', 'true');
    localStorage.removeItem('aktau-chronicle-filed');
    practiceDocument.sessionStorage.setItem('session', 'practice');

    bind(realDocument.localStorage);
    expect(localStorage.length).toBe(before.length);
    for (const [key, value] of before) expect(localStorage.getItem(key!)).toBe(value);
    expect(realDocument.sessionStorage.length).toBe(0);
    expect(original.getDay()).toBe(2);
    const restored = new GameState();
    expect(restored.resumeLatest()).toBe(true);
    expect(restored.getDay()).toBe(2);
    expect(restored.getCompletedOrders()).toBe(0);

    const nextPractice = {} as Stores;
    installPracticeStorage(nextPractice, 'ru', false);
    expect(nextPractice.localStorage.getItem('aktau-save')).toBeNull();
    expect(nextPractice.sessionStorage.length).toBe(0);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
