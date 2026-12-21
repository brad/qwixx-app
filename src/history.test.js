import {
  legacyGameId, gameId, withIds, mergeHistory, toGameDoc, fromGameDoc, loadHistory, sortHistory,
} from './history';
import { olderGame, newerGame } from './testUtils/historyFixtures';

describe('history ids', () => {
  test('old records get a deterministic id from date + score', () => {
    const a = legacyGameId({ date: '2026-12-17T19:30:00.000Z', score: 45 });
    expect(a).toBe(legacyGameId({ date: '2026-12-17T19:30:00.000Z', score: 45, won: true }));
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(a).not.toBe(legacyGameId({ date: '2026-12-17T19:30:00.000Z', score: 46 }));
  });

  test('a record keeps its own id', () => {
    expect(gameId({ id: 'abc-123', date: 'x', score: 1 })).toBe('abc-123');
    // ids Firestore cannot use fall back to the derived one
    expect(gameId({ id: 'a/b', date: 'x', score: 1 })).toBe(legacyGameId({ date: 'x', score: 1 }));
  });

  test('reading history adds ids without rewriting storage', () => {
    localStorage.setItem('QuixxHistory', JSON.stringify([olderGame]));
    const before = localStorage.getItem('QuixxHistory');
    expect(loadHistory()[0].id).toBe(legacyGameId(olderGame));
    expect(localStorage.getItem('QuixxHistory')).toBe(before);
  });

  test('broken storage reads as empty', () => {
    localStorage.setItem('QuixxHistory', '{oops');
    expect(loadHistory()).toEqual([]);
  });
});

describe('mergeHistory', () => {
  const remoteOf = (record) => fromGameDoc(gameId(record), toGameDoc(record));

  test('a game on both sides is kept once and not uploaded again', () => {
    const local = [olderGame, newerGame]; // old records, no ids
    const remote = [remoteOf(olderGame)];
    const { merged, toUpload } = mergeHistory(local, remote);
    expect(merged.map((r) => r.id)).toEqual(withIds(local).map((r) => r.id));
    expect(toUpload.map((r) => r.id)).toEqual([legacyGameId(newerGame)]);
  });

  test('merging twice changes nothing', () => {
    const first = mergeHistory([olderGame], [remoteOf(newerGame)]).merged;
    const remote = first.map(remoteOf);
    const second = mergeHistory(first, remote);
    expect(second.merged.map((r) => r.id)).toEqual(first.map((r) => r.id));
    expect(second.toUpload).toEqual([]);
  });

  test('games from another device are added in date order', () => {
    const a = { id: 'a', date: '2026-12-01T10:00:00.000Z', score: 10, won: false };
    const b = { id: 'b', date: '2026-12-02T10:00:00.000Z', score: 20, won: true };
    const c = { id: 'c', date: '2026-12-03T10:00:00.000Z', score: 30, won: false };
    const { merged } = mergeHistory([a, c], [b]);
    expect(merged.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  test('a synced game deleted elsewhere is dropped, but not from an incomplete (cached) list', () => {
    const a = { id: 'a', date: '2026-12-01T10:00:00.000Z', score: 10, won: false };
    const synced = new Set(['a']);
    expect(mergeHistory([a], [], synced).merged).toEqual([]);
    expect(mergeHistory([a], [], synced, false).merged.map((r) => r.id)).toEqual(['a']);
    expect(mergeHistory([a], [], synced).toUpload).toEqual([]);
  });

  test('unparseable dates keep their order', () => {
    const list = [{ id: 'x', date: 'not a date' }, { id: 'y', date: 'also not' }];
    expect(sortHistory(list).map((r) => r.id)).toEqual(['x', 'y']);
  });
});

describe('Firestore documents', () => {
  test('the board state (nested arrays) round-trips as JSON', () => {
    const doc = toGameDoc(olderGame);
    expect(typeof doc.state).toBe('string');
    expect(doc).toMatchObject({ date: olderGame.date, score: olderGame.score, won: true });
    const back = fromGameDoc('id1', doc);
    expect(back.state).toEqual(olderGame.state);
    expect(back.id).toBe('id1');
  });

  test('a record without a card has no state', () => {
    const back = fromGameDoc('id2', toGameDoc({ date: 'd', score: 3, won: false }));
    expect(back.state).toBeUndefined();
  });
});
