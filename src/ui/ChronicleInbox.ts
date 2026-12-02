import { HISTORICAL_FACTS, type HistoricalFact } from '../data/historicalFacts';

const filedKey = 'aktau-chronicle-filed';
const stories = new Map(HISTORICAL_FACTS.map(fact => [fact.id, fact]));

export function loadStoryIds(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    const ids: unknown = raw === null ? [] : JSON.parse(raw);
    if (Array.isArray(ids)) return new Set(ids.filter(id => stories.has(id)));
  } catch {
    // Keep the collection available if storage is disabled or damaged.
  }
  return new Set();
}

export function saveStoryIds(key: string, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // In-memory progress still lasts for this session.
  }
}

function priority(fact: HistoricalFact): number {
  if (fact.id === 'first-housing') return 2;
  return fact.trigger.type === 'day' ? 0 : 1;
}

export class ChronicleInbox {
  private readonly filed = loadStoryIds(filedKey);

  pending(discovered: ReadonlySet<string>, read: ReadonlySet<string>): HistoricalFact[] {
    const offered: HistoricalFact[] = [];
    for (const id of discovered) {
      const story = stories.get(id);
      if (story && !read.has(id) && !this.filed.has(id)) offered.push(story);
    }
    // Discovery insertion order breaks ties, putting the newest clipping first.
    return offered.reverse().sort((a, b) => priority(b) - priority(a));
  }

  fileLater(offered: readonly HistoricalFact[]): void {
    for (const id of loadStoryIds(filedKey)) this.filed.add(id);
    for (const story of offered) {
      if (stories.has(story.id)) this.filed.add(story.id);
    }
    saveStoryIds(filedKey, this.filed);
  }

  reset(): void {
    this.filed.clear();
    saveStoryIds(filedKey, this.filed);
  }
}
