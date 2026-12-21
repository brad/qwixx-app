// Pure logic for game rooms (no Firebase here, so it stays in the main bundle
// cheaply and is easy to test).
//
// Data layout (see firestore.rules):
//   rooms/{code}               { hostUid, createdAt, status, settings: { is67RuleEnabled },
//                                locks: { red, yellow, green, blue }, round }
//   rooms/{code}/players/{uid} { name, score, strikes, card: { red, yellow, green, blue },
//                                round, joinedAt, updatedAt }

export const ROW_COLORS = ['red', 'yellow', 'green', 'blue'];
export const LAST = 10; // index of the last number on a row
export const LOCK = 11; // index of the lock on a row

// No I, L or O: they are easy to mix up with 1 and 0 when read aloud or typed.
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 4;
export const NAME_MAX = 24;

const ROOM_KEY = 'QwixxRoom';

/** A random room code, e.g. "KQWX". `random` returns [0, 1). */
export const generateRoomCode = (random = Math.random) => {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  }
  return code;
};

/** The code as typed or pasted, cleaned up ("kq wx" -> "KQWX"). */
export const normalizeRoomCode = (input) => String(input || '')
  .toUpperCase()
  .replace(/[^A-Z]/g, '');

export const isValidRoomCode = (code) => typeof code === 'string'
  && code.length === CODE_LENGTH
  && [...code].every((c) => CODE_ALPHABET.includes(c));

/** The link that joins a room: this app's own address with ?room=CODE. */
export const joinUrl = (code, location = window.location) => {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.toString();
};

/** The room code in a URL's query (?room=CODE), or null. */
export const roomCodeFromUrl = (location = window.location) => {
  try {
    const code = normalizeRoomCode(new URL(location.href).searchParams.get('room'));
    return isValidRoomCode(code) ? code : null;
  } catch (e) {
    return null;
  }
};

/** A display name the rules accept: trimmed, at most NAME_MAX characters. */
export const cleanName = (name) => String(name || '').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);

// ---- The room this device is in (survives reloads)

/** { code, name, round, recordedRound } or null. */
export const loadRoomMembership = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(ROOM_KEY) || 'null');
    if (saved && isValidRoomCode(saved.code)) {
      return {
        code: saved.code,
        name: typeof saved.name === 'string' ? saved.name : '',
        round: Number.isInteger(saved.round) ? saved.round : null,
        recordedRound: Number.isInteger(saved.recordedRound) ? saved.recordedRound : null,
      };
    }
  } catch (e) {
    // fall through
  }
  return null;
};

export const saveRoomMembership = (membership) => {
  try {
    if (membership) {
      localStorage.setItem(ROOM_KEY, JSON.stringify(membership));
    } else {
      localStorage.removeItem(ROOM_KEY);
    }
  } catch (e) {
    // The room still works; it just won't be rejoined after a reload.
  }
};

// ---- Cards

/** A row's 12 marks as a number (bit i = square i), so a card is tiny. */
export const marksToBits = (marks = []) => marks.reduce((bits, marked, i) => (marked ? bits | (1 << i) : bits), 0);
export const bitsToMarks = (bits = 0) => Array.from({ length: 12 }, (_, i) => Boolean(bits & (1 << i)));

/** The compact card a player shares with the room. */
export const compactCard = (state) => ROW_COLORS.reduce((card, color) => {
  card[color] = marksToBits(state[color] ? state[color][0] : []);
  return card;
}, {});

export const strikeCount = (state) => (state.strikes || []).filter(Boolean).length;

/** Which rows are locked on this card. */
export const cardLocks = (state) => ROW_COLORS.reduce((locks, color) => {
  locks[color] = Boolean(state[color] && state[color][0][LOCK]);
  return locks;
}, {});

export const blankLocks = () => ({ red: false, yellow: false, green: false, blue: false });

// ---- Shared locks

/**
 * Brings this card in line with the room's locks.
 *
 * - `apply`: rows to lock or unlock on this card ({ color, locked }), the same
 *   as the player tapping the lock after someone else locked the row.
 * - `reassert`: rows this player locked themselves (their last number is
 *   crossed) that the room shows unlocked: they stay locked here and are
 *   written back to the room.
 */
export const reconcileLocks = (roomLocks, state) => {
  const apply = [];
  const reassert = [];
  const locks = { ...blankLocks(), ...(roomLocks || {}) };
  ROW_COLORS.forEach((color) => {
    const marks = state[color][0];
    const roomLocked = Boolean(locks[color]);
    if (roomLocked === Boolean(marks[LOCK])) return;
    if (roomLocked) {
      apply.push({ color, locked: true });
    } else if (marks[LAST]) {
      reassert.push(color);
    } else {
      apply.push({ color, locked: false });
    }
  });
  return { apply, reassert };
};

/**
 * The value to write to the room when this card's lock on a row changes, or
 * null for no write. Unlocking (undoing the last number) only unlocks the
 * room when no other player has that row's last number crossed.
 */
export const lockWrite = (color, locked, roomLocks, players = [], myUid = null) => {
  const roomLocked = Boolean(roomLocks && roomLocks[color]);
  if (locked === roomLocked) return null;
  if (locked) return true;
  const lockedByOther = players.some((p) => p.uid !== myUid
    && p.card && (p.card[color] & (1 << LAST)));
  return lockedByOther ? null : false;
};

// ---- Game end and results

/** Players in the room's current round. */
export const currentPlayers = (players = [], round = 0) => players.filter((p) => (p.round || 0) === (round || 0));

/**
 * Why the room's game is over, or null: two rows locked room-wide, or a
 * player in this round has 4 strikes.
 */
export const gameOverReason = (room, players = []) => {
  if (!room) return null;
  if (room.status === 'ended') return 'ended';
  const locked = ROW_COLORS.filter((c) => room.locks && room.locks[c]).length;
  if (locked >= 2) return 'locks';
  if (currentPlayers(players, room.round).some((p) => (p.strikes || 0) >= 4)) return 'strikes';
  return null;
};

export const isGameOver = (room, players) => gameOverReason(room, players) !== null;

/**
 * Players ranked by score, highest first. Ties share a rank (1, 1, 3) and are
 * listed by name.
 */
export const rankPlayers = (players = []) => {
  const sorted = [...players].sort((a, b) => (b.score || 0) - (a.score || 0)
    || String(a.name || '').localeCompare(String(b.name || '')));
  let rank = 0;
  return sorted.map((p, i) => {
    if (i === 0 || (p.score || 0) !== (sorted[i - 1].score || 0)) rank = i + 1;
    return { ...p, rank };
  });
};

/** A friendly message for a room error (solo play is never affected). */
export const roomErrorMessage = (error) => {
  const code = (error && error.code) || '';
  if (code === 'permission-denied' || code === 'firestore/permission-denied') {
    return 'Game rooms aren\'t available yet. Your card works as usual.';
  }
  if (code === 'room/not-found') {
    return (error && error.message) || 'No room with that code.';
  }
  if (code === 'room/no-code') {
    return 'Could not find a free room code. Please try again.';
  }
  if (code === 'unavailable' || code === 'firestore/unavailable' || code === 'auth/network-request-failed') {
    return 'You\'re offline. Rooms need a connection; your card still works.';
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return 'Guest sign-in isn\'t turned on yet. Your card works as usual.';
  }
  return 'Something went wrong with the room. Your card works as usual.';
};

// ---- Host handoff

/** How often a player's app refreshes its entry while it is open. */
export const HEARTBEAT_MS = 30 * 1000;
/** A player whose entry is older than this is away (matches firestore.rules). */
export const STALE_MS = 2 * 60 * 1000;

/**
 * A Firestore timestamp (or Date, or millis) as milliseconds, or `fallback`
 * when it is not known yet (a server timestamp still being written).
 */
export const timeMillis = (value, fallback = null) => {
  if (value == null) return fallback;
  if (typeof value === 'number') return value;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return fallback;
};

/**
 * True when a player's entry hasn't been refreshed for STALE_MS. A missing
 * entry is stale; an entry whose time is still being written is fresh.
 */
export const isStale = (player, now = Date.now(), maxAge = STALE_MS) => {
  if (!player) return true;
  const updated = timeMillis(player.updatedAt, null);
  if (updated === null) return false;
  return updated < now - maxAge;
};

/** True when the room's host has left or their app hasn't been seen for STALE_MS. */
export const isHostAbsent = (room, players = [], now = Date.now()) => {
  if (!room || !room.hostUid) return false;
  return isStale(players.find((p) => p.uid === room.hostUid), now);
};

/** Players by when they joined, earliest first (ties by uid, so every app agrees). */
const byJoined = (now) => (a, b) => (timeMillis(a.joinedAt, now) - timeMillis(b.joinedAt, now))
  || String(a.uid).localeCompare(String(b.uid));

/**
 * Who becomes host when `leavingUid` goes: the earliest-joined active player
 * still in the room, else the earliest-joined of the rest. null when nobody is left.
 */
export const nextHost = (players = [], leavingUid, now = Date.now()) => {
  const rest = players.filter((p) => p.uid && p.uid !== leavingUid).sort(byJoined(now));
  const active = rest.filter((p) => !isStale(p, now));
  const pick = active[0] || rest[0];
  return pick ? pick.uid : null;
};

/**
 * Whether this app should claim host: the host is absent and I am the
 * earliest-joined active player (so only one app ever tries).
 */
export const shouldClaimHost = (room, players = [], myUid, now = Date.now()) => {
  if (!room || !myUid || room.hostUid === myUid) return false;
  if (!isHostAbsent(room, players, now)) return false;
  const candidates = players
    .filter((p) => p.uid !== room.hostUid && !isStale(p, now))
    .sort(byJoined(now));
  return candidates.length > 0 && candidates[0].uid === myUid;
};
