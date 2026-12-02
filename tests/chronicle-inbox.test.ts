import { afterEach, beforeEach, expect, test } from 'bun:test';
import { HISTORICAL_FACTS } from '../src/data/historicalFacts';
import { ChronicleInbox } from '../src/ui/ChronicleInbox';

const filedKey = 'aktau-chronicle-filed';
let originalStorage: PropertyDescriptor | undefined;
let stored: Map<string, string>;

beforeEach(() => {
  originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  stored = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key)
    }
  });
});

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

test('old unread clippings are grouped by relevance and recency, using the existing archive read state', () => {
  const inbox = new ChronicleInbox();
  const discovered = new Set([
    'welcome-aktau', 'first-pump', 'mangyshlak-peninsula', 'first-housing', 'first-tank', 'bn350-intro'
  ]);
  const read = new Set(['first-pump']);
  const offer = inbox.pending(discovered, read);
  expect(offer.map(fact => fact.id)).toEqual([
    'first-housing', 'first-tank', 'bn350-intro', 'mangyshlak-peninsula', 'welcome-aktau'
  ]);
  expect(inbox.pending(discovered, read)).toEqual(offer);
  read.add(offer[0].id);
  expect(new ChronicleInbox().pending(discovered, read)).toEqual(offer.slice(1));
  expect(discovered.size).toBe(6);
  expect(stored.has(filedKey)).toBe(false);
});

test('Later files only the offered group, leaves it unread in the archive and survives a reload', () => {
  const inbox = new ChronicleInbox();
  const discovered = new Set(['welcome-aktau', 'mangyshlak-peninsula']);
  const read = new Set<string>();
  const offer = inbox.pending(discovered, read);
  // The player can still act on the displayed card when another story has just arrived.
  discovered.add('first-housing');
  inbox.fileLater(offer);
  expect(new Set(JSON.parse(stored.get(filedKey)!))).toEqual(new Set(offer.map(story => story.id)));
  expect(inbox.pending(discovered, read).map(fact => fact.id)).toEqual(['first-housing']);
  expect(read.size).toBe(0);

  const reopened = new ChronicleInbox();
  const latest = reopened.pending(discovered, read);
  expect(latest.map(fact => fact.id)).toEqual(['first-housing']);
  reopened.fileLater(latest);
  expect(reopened.pending(discovered, read)).toEqual([]);
  expect(discovered.size).toBe(3);
  reopened.reset();
  expect(new ChronicleInbox().pending(discovered, read)).toHaveLength(3);
});

test('unknown or damaged storage cannot grow the known story list or prevent filing in memory', () => {
  const noneRead = new Set<string>();
  const allIds = HISTORICAL_FACTS.map(fact => fact.id);
  const discovered = new Set([...allIds, 'obsolete-clipping']);
  stored.set(filedKey, '{');
  expect(new ChronicleInbox().pending(discovered, noneRead)).toHaveLength(allIds.length);
  stored.set(filedKey, JSON.stringify(['welcome-aktau', 'obsolete-clipping', 7]));
  const inbox = new ChronicleInbox();
  const offer = inbox.pending(discovered, noneRead);
  expect(offer).toHaveLength(allIds.length - 1);
  inbox.fileLater(offer);
  expect(new Set(JSON.parse(stored.get(filedKey)!))).toEqual(new Set(allIds));

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new Error('Storage unavailable'); }
  });
  const session = new ChronicleInbox();
  session.fileLater(session.pending(discovered, noneRead));
  expect(session.pending(discovered, noneRead)).toEqual([]);
  session.reset();
  expect(session.pending(discovered, noneRead)).toHaveLength(allIds.length);
});
