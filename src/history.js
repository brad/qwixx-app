// Finished-game history ('QuixxHistory' in localStorage) and the helpers the
// cloud sync uses to merge it with Firestore.

export const HISTORY_KEY = 'QuixxHistory';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** A deterministic id for a record saved before records had ids (date + score). */
export const legacyGameId = (record) =>
  `g-${String(record.date)}-${String(record.score)}`.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 128);

/** The record's id, or the deterministic legacy id when it has none. */
export const gameId = (record) =>
  (record && typeof record.id === 'string' && ID_PATTERN.test(record.id)) ? record.id : legacyGameId(record);

/** A new random id for a game finished now. */
export const newGameId = () => {
  const c = typeof window !== 'undefined' ? window.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};

/** Every record with its id set (legacy records get the derived one). */
export const withIds = (history) => history.map((record) => ({ ...record, id: gameId(record) }));

/** History from localStorage, oldest first, each record with an id. Reading never writes. */
export const loadHistory = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(parsed) ? withIds(parsed.filter((r) => r && typeof r === 'object')) : [];
  } catch (e) {
    return [];
  }
};

export const saveHistory = (history) => {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch (e) {
    console.error('Failed to save history:', e);
  }
};

const time = (record) => {
  const t = Date.parse(record.date);
  return Number.isNaN(t) ? null : t;
};

/** Oldest first. Records whose date does not parse keep their place. */
export const sortHistory = (history) => history
  .map((record, i) => ({ record, i, t: time(record) }))
  .sort((a, b) => (a.t !== null && b.t !== null && a.t !== b.t ? a.t - b.t : a.i - b.i))
  .map(({ record }) => record);

/**
 * Merges this device's history with the games in Firestore.
 *
 * - A game in both (same id) is kept once, the Firestore copy.
 * - A local game already confirmed in Firestore (in syncedIds) but missing
 *   there now was deleted on another device: it is dropped, unless the
 *   remote list may be incomplete (remoteComplete false, e.g. an offline cache).
 * - Any other local game is kept and returned in toUpload.
 *
 * @returns {{ merged: Object[], toUpload: Object[] }}
 */
export const mergeHistory = (local, remote, syncedIds = new Set(), remoteComplete = true) => {
  const remoteIds = new Set(remote.map((r) => r.id));
  const kept = [];
  const toUpload = [];
  withIds(local).forEach((record) => {
    if (remoteIds.has(record.id)) {
      return;
    }
    if (syncedIds.has(record.id)) {
      if (!remoteComplete) {
        kept.push(record);
      }
      return;
    }
    kept.push(record);
    toUpload.push(record);
  });
  // Local order first (it is the device's own order), then games from elsewhere.
  const localIds = withIds(local).map((r) => r.id);
  const byId = new Map([...kept, ...remote].map((r) => [r.id, r]));
  const ordered = [
    ...localIds.filter((id) => byId.has(id)).map((id) => byId.get(id)),
    ...remote.filter((r) => !localIds.includes(r.id)),
  ];
  return { merged: sortHistory(ordered), toUpload };
};

/** The Firestore document for a record. Firestore has no nested arrays, so the board state is JSON. */
export const toGameDoc = (record) => ({
  date: String(record.date),
  score: Number.isInteger(record.score) ? record.score : Math.round(Number(record.score) || 0),
  won: Boolean(record.won),
  state: JSON.stringify(record.state === undefined ? null : record.state),
});

/** A history record from a Firestore document. */
export const fromGameDoc = (id, data) => {
  let state = null;
  try {
    state = typeof data.state === 'string' ? JSON.parse(data.state) : (data.state || null);
  } catch (e) {
    state = null;
  }
  const record = { id, date: data.date, score: data.score, won: Boolean(data.won) };
  if (state) {
    record.state = state;
  }
  return record;
};
