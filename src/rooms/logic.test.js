import {
  turnOrder,
  nextTurn,
  activeTurn,
  turnAfterLeaving,
  CODE_ALPHABET,
  CODE_LENGTH,
  generateRoomCode,
  normalizeRoomCode,
  isValidRoomCode,
  joinUrl,
  roomCodeFromUrl,
  cleanName,
  marksToBits,
  bitsToMarks,
  compactCard,
  strikeCount,
  cardLocks,
  reconcileLocks,
  lockWrite,
  gameOverReason,
  isGameOver,
  rankPlayers,
  currentPlayers,
  timeMillis,
  nextHost,
  loadRoomMembership,
  saveRoomMembership,
  roomErrorMessage,
  LAST,
  LOCK,
} from './logic';

const row = (marked = []) => {
  const marks = new Array(12).fill(false);
  marked.forEach((i) => { marks[i] = true; });
  return [marks, new Array(12).fill(false)];
};
const card = (rows = {}, strikes = 0) => ({
  red: row(rows.red), yellow: row(rows.yellow), green: row(rows.green), blue: row(rows.blue),
  strikes: [0, 1, 2, 3].map((i) => i < strikes),
});

describe('room codes', () => {
  test('codes are 4 letters from an alphabet without I, L or O', () => {
    expect(CODE_LENGTH).toBe(4);
    expect(CODE_ALPHABET).not.toMatch(/[ILO]/);
    for (let i = 0; i < 200; i += 1) {
      const code = generateRoomCode();
      expect(code).toMatch(/^[A-Z]{4}$/);
      expect(isValidRoomCode(code)).toBe(true);
    }
  });

  test('uses the random source for every letter, first and last letter included', () => {
    expect(generateRoomCode(() => 0)).toBe('AAAA');
    expect(generateRoomCode(() => 0.9999)).toBe('ZZZZ');
  });

  test('normalizes typed and pasted codes', () => {
    expect(normalizeRoomCode(' kq-wx ')).toBe('KQWX');
    expect(normalizeRoomCode(null)).toBe('');
    expect(isValidRoomCode('KQWX')).toBe(true);
    expect(isValidRoomCode('KQW')).toBe(false);
    expect(isValidRoomCode('KQWXY')).toBe(false);
    expect(isValidRoomCode('KOWX')).toBe(false); // O is never used
    expect(isValidRoomCode('kqwx')).toBe(false);
  });

  test('join URL keeps the app path and replaces the query', () => {
    expect(joinUrl('KQWX', { href: 'https://qwixx.happylittlecodes.com/?x=1#a' }))
      .toBe('https://qwixx.happylittlecodes.com/?room=KQWX');
    expect(joinUrl('KQWX', { href: 'https://brad.github.io/qwixx-app/index.html' }))
      .toBe('https://brad.github.io/qwixx-app/index.html?room=KQWX');
  });

  test('reads the code from a URL', () => {
    expect(roomCodeFromUrl({ href: 'https://brad.github.io/qwixx-app/?room=kqwx' })).toBe('KQWX');
    expect(roomCodeFromUrl({ href: 'https://brad.github.io/qwixx-app/?room=bad' })).toBeNull();
    expect(roomCodeFromUrl({ href: 'https://brad.github.io/qwixx-app/' })).toBeNull();
  });

  test('names are trimmed and capped at 24 characters', () => {
    expect(cleanName('  Brad   Pitcher ')).toBe('Brad Pitcher');
    expect(cleanName('x'.repeat(40))).toHaveLength(24);
    expect(cleanName(undefined)).toBe('');
  });
});

describe('compact cards', () => {
  test('marks round-trip through bits', () => {
    const marks = row([0, 3, LAST, LOCK])[0];
    expect(bitsToMarks(marksToBits(marks))).toEqual(marks);
    expect(marksToBits(new Array(12).fill(true))).toBe(4095);
  });

  test('compactCard, strikeCount and cardLocks', () => {
    const c = card({ red: [0, 1], blue: [LAST, LOCK], green: [LOCK] }, 2);
    expect(compactCard(c)).toEqual({ red: 3, yellow: 0, green: 1 << LOCK, blue: (1 << LAST) | (1 << LOCK) });
    expect(strikeCount(c)).toBe(2);
    expect(cardLocks(c)).toEqual({ red: false, yellow: false, green: true, blue: true });
  });
});

describe('lock merge', () => {
  test('a row locked by someone else is locked here', () => {
    const { apply, reassert } = reconcileLocks({ red: true, yellow: false, green: false, blue: false }, card());
    expect(apply).toEqual([{ color: 'red', locked: true }]);
    expect(reassert).toEqual([]);
  });

  test('a row unlocked by its owner is unlocked here', () => {
    const { apply } = reconcileLocks({ red: false, yellow: false, green: false, blue: false }, card({ yellow: [LOCK] }));
    expect(apply).toEqual([{ color: 'yellow', locked: false }]);
  });

  test('a row this player locked by crossing its last number stays locked and is reasserted', () => {
    const { apply, reassert } = reconcileLocks({ red: false }, card({ green: [0, 1, 2, 3, 4, LAST, LOCK] }));
    expect(apply).toEqual([]);
    expect(reassert).toEqual(['green']);
  });

  test('nothing to do when the card matches the room', () => {
    expect(reconcileLocks({ red: true }, card({ red: [LOCK] }))).toEqual({ apply: [], reassert: [] });
    expect(reconcileLocks(null, card())).toEqual({ apply: [], reassert: [] });
  });

  test('lockWrite: locking writes true, matching the room writes nothing', () => {
    expect(lockWrite('red', true, { red: false }, [], 'me')).toBe(true);
    expect(lockWrite('red', true, { red: true }, [], 'me')).toBeNull();
    expect(lockWrite('red', false, { red: false }, [], 'me')).toBeNull();
  });

  test('lockWrite: unlocking writes false unless another player crossed the last number', () => {
    const other = { uid: 'other', card: { red: 1 << LAST, yellow: 0, green: 0, blue: 0 } };
    const me = { uid: 'me', card: { red: 1 << LAST, yellow: 0, green: 0, blue: 0 } };
    expect(lockWrite('red', false, { red: true }, [me], 'me')).toBe(false);
    expect(lockWrite('red', false, { red: true }, [me, other], 'me')).toBeNull();
    expect(lockWrite('yellow', false, { yellow: true }, [me, other], 'me')).toBe(false);
  });
});

describe('game end', () => {
  const room = (locks = {}, extra = {}) => ({
    status: 'playing', round: 0, locks: { red: false, yellow: false, green: false, blue: false, ...locks }, ...extra,
  });

  test('not over with one locked row and fewer than 4 strikes', () => {
    expect(gameOverReason(room({ red: true }), [{ uid: 'a', strikes: 3, round: 0 }])).toBeNull();
    expect(isGameOver(null, [])).toBe(false);
  });

  test('over when two rows are locked room-wide', () => {
    expect(gameOverReason(room({ red: true, blue: true }), [])).toBe('locks');
  });

  test('over when any player in this round has 4 strikes', () => {
    expect(gameOverReason(room(), [{ uid: 'a', strikes: 1, round: 0 }, { uid: 'b', strikes: 4, round: 0 }])).toBe('strikes');
  });

  test('strikes from the previous round do not end a rematch', () => {
    const players = [{ uid: 'b', strikes: 4, round: 0 }];
    expect(gameOverReason(room({}, { round: 1 }), players)).toBeNull();
    expect(currentPlayers(players, 1)).toEqual([]);
  });

  test('over when the room says so', () => {
    expect(gameOverReason(room({}, { status: 'ended' }), [])).toBe('ended');
  });
});

describe('ranking', () => {
  test('highest score first; ties share a rank and sort by name', () => {
    const ranked = rankPlayers([
      { uid: '1', name: 'Zed', score: 40 },
      { uid: '2', name: 'Amy', score: 55 },
      { uid: '3', name: 'Bob', score: 40 },
      { uid: '4', name: 'Cy', score: -10 },
    ]);
    expect(ranked.map((p) => [p.name, p.rank])).toEqual([['Amy', 1], ['Bob', 2], ['Zed', 2], ['Cy', 4]]);
  });

  test('missing scores count as 0', () => {
    expect(rankPlayers([{ uid: '1', name: 'A' }, { uid: '2', name: 'B', score: 1 }]).map((p) => p.uid)).toEqual(['2', '1']);
    expect(rankPlayers()).toEqual([]);
  });
});

describe('membership', () => {
  beforeEach(() => localStorage.clear());

  test('round-trips and clears', () => {
    expect(loadRoomMembership()).toBeNull();
    saveRoomMembership({ code: 'KQWX', name: 'Brad', round: 2, recordedRound: 1 });
    expect(loadRoomMembership()).toEqual({ code: 'KQWX', name: 'Brad', round: 2, recordedRound: 1 });
    saveRoomMembership(null);
    expect(loadRoomMembership()).toBeNull();
  });

  test('ignores junk', () => {
    localStorage.setItem('QwixxRoom', '{"code":"no"}');
    expect(loadRoomMembership()).toBeNull();
    localStorage.setItem('QwixxRoom', 'not json');
    expect(loadRoomMembership()).toBeNull();
  });
});

test('friendly error messages', () => {
  expect(roomErrorMessage({ code: 'permission-denied' })).toMatch(/aren't available yet/);
  expect(roomErrorMessage({ code: 'unavailable' })).toMatch(/offline/);
  expect(roomErrorMessage({ code: 'room/not-found', message: 'No room with code KQWX.' })).toBe('No room with code KQWX.');
  expect(roomErrorMessage(null)).toMatch(/Something went wrong/);
});

describe('host handoff', () => {
  const NOW = 1_000_000_000;
  const ts = (ms) => ({ toMillis: () => ms });
  const p = (uid, joinedAgoS, seenAgoS) => ({
    uid, joinedAt: ts(NOW - joinedAgoS * 1000), updatedAt: seenAgoS === null ? null : ts(NOW - seenAgoS * 1000),
  });

  test('timeMillis reads Firestore timestamps, dates and millis; unknown is the fallback', () => {
    expect(timeMillis(ts(5))).toBe(5);
    expect(timeMillis(new Date(7))).toBe(7);
    expect(timeMillis(9)).toBe(9);
    expect(timeMillis(null, 1)).toBe(1);
    expect(timeMillis({ __serverTimestamp: true }, 2)).toBe(2);
  });

  test('nextHost: the earliest-joined remaining player', () => {
    const players = [p('h', 900, 1), p('late', 100, 1), p('early', 800, 1), p('mid', 500, 1)];
    expect(nextHost(players, 'h', NOW)).toBe('early');
    // how long ago a player's app was seen doesn't matter, only when they joined
    expect(nextHost([p('h', 900, 1), p('early', 800, 500), p('mid', 500, 1)], 'h', NOW)).toBe('early');
    expect(nextHost([p('h', 900, 1), p('early', 800, 500)], 'h', NOW)).toBe('early');
    expect(nextHost([p('h', 900, 1)], 'h', NOW)).toBeNull();
    expect(nextHost([], 'h', NOW)).toBeNull();
  });

  test('nextHost: same join time breaks ties by uid, so every app agrees', () => {
    expect(nextHost([p('h', 9, 1), p('zed', 5, 1), p('amy', 5, 1)], 'h', NOW)).toBe('amy');
  });
});

describe('turns', () => {
  const NOW = 1_000_000_000;
  const ts = (ms) => ({ toMillis: () => ms });
  const p = (uid, joinedAgoS) => ({ uid, joinedAt: ts(NOW - joinedAgoS * 1000) });
  // joined: host first, then amy, then bob
  const players = [p('bob', 10), p('host', 300), p('amy', 100)];

  test('turn order is join order, ties by uid; a write still on its way counts as now', () => {
    expect(turnOrder(players, NOW)).toEqual(['host', 'amy', 'bob']);
    expect(turnOrder([p('zed', 5), p('al', 5), { uid: 'new', joinedAt: { __serverTimestamp: true } }], NOW))
      .toEqual(['al', 'zed', 'new']);
  });

  test('nextTurn goes in order and wraps around', () => {
    expect(nextTurn(players, 'host', { now: NOW })).toBe('amy');
    expect(nextTurn(players, 'amy', { now: NOW })).toBe('bob');
    expect(nextTurn(players, 'bob', { now: NOW })).toBe('host');
    expect(nextTurn([p('solo', 1)], 'solo', { now: NOW })).toBe('solo');
  });

  test('nobody holding the dice (or a departed holder): the first player in order', () => {
    expect(nextTurn(players, null, { now: NOW })).toBe('host');
    expect(nextTurn(players, 'gone', { now: NOW })).toBe('host');
    expect(nextTurn([], 'gone', { now: NOW })).toBeNull();
  });

  test('departed players are skipped: they are no longer in the list', () => {
    const afterAmyLeft = players.filter((x) => x.uid !== 'amy');
    expect(nextTurn(afterAmyLeft, 'host', { now: NOW })).toBe('bob');
  });

  test('without: skips players on their way out', () => {
    expect(nextTurn(players, 'host', { without: ['amy'], now: NOW })).toBe('bob');
    expect(nextTurn(players, 'bob', { without: ['host', 'amy'], now: NOW })).toBe('bob');
    expect(nextTurn(players, 'bob', { without: ['host', 'amy', 'bob'], now: NOW })).toBeNull();
  });

  test('activeTurn: turnUid only while that player is in the room; missing turnUid is nobody', () => {
    expect(activeTurn({ turnUid: 'amy' }, players)).toBe('amy');
    expect(activeTurn({ turnUid: 'gone' }, players)).toBeNull();
    expect(activeTurn({}, players)).toBeNull();
    expect(activeTurn({ turnUid: null }, players)).toBeNull();
    expect(activeTurn(null, players)).toBeNull();
  });

  test('the active player leaving passes the dice to the next player', () => {
    expect(turnAfterLeaving({ turnUid: 'amy' }, players, 'amy', NOW)).toEqual({ turnUid: 'bob' });
    expect(turnAfterLeaving({ turnUid: 'bob' }, players, 'bob', NOW)).toEqual({ turnUid: 'host' });
    // the last player leaving clears it
    expect(turnAfterLeaving({ turnUid: 'x' }, [p('x', 1)], 'x', NOW)).toEqual({ turnUid: null });
  });

  test('someone else leaving does not touch the turn', () => {
    expect(turnAfterLeaving({ turnUid: 'amy' }, players, 'bob', NOW)).toBeNull();
    expect(turnAfterLeaving({}, players, 'bob', NOW)).toBeNull();
    expect(turnAfterLeaving(null, players, 'bob', NOW)).toBeNull();
  });
});
