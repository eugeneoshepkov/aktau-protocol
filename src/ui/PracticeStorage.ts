// The practice document installs these stores before any game module or its singletons load.
class PracticeStorage implements Storage {
  private readonly items = new Map<string, string>();

  get length(): number { return this.items.size; }
  key(index: number): string | null { return [...this.items.keys()][index] ?? null; }
  getItem(key: string): string | null { return this.items.get(String(key)) ?? null; }
  setItem(key: string, value: string): void { this.items.set(String(key), String(value)); }
  removeItem(key: string): void { this.items.delete(String(key)); }
  clear(): void { this.items.clear(); }
}

export function installPracticeStorage(
  scope: Pick<Window, 'localStorage' | 'sessionStorage'>,
  locale: string | null,
  muted: boolean
): void {
  const local = new PracticeStorage();
  if (locale === 'ru' || locale === 'en') local.setItem('aktau-locale', locale);
  local.setItem('aktau-muted', String(muted));
  Object.defineProperties(scope, {
    localStorage: { configurable: true, value: local },
    sessionStorage: { configurable: true, value: new PracticeStorage() }
  });
}
