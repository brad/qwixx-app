// Game rooms in Firestore (part of the lazily loaded cloud chunk).
// See src/rooms/logic.js for the data layout and firestore.rules for who may
// write what.
import {
  doc,
  collection,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { generateRoomCode, blankLocks, cleanName } from '../rooms/logic';

const PLAYER_WRITE_DELAY = 600; // ms: card and score writes are debounced

const roomError = (code, message) => Object.assign(new Error(message), { code });

/**
 * Room operations for one Firestore instance.
 * @param {Object} db Firestore
 * @param {Function} ensureSignedIn () => Promise<user>, anonymous when nobody is signed in
 */
export function createRooms(db, ensureSignedIn) {
  const roomRef = (code) => doc(db, 'rooms', code);
  const playerRef = (code, uid) => doc(db, 'rooms', code, 'players', uid);
  const playersRef = (code) => collection(db, 'rooms', code, 'players');

  // Pending debounced player write: { code, uid, data, timer }.
  let pending = null;

  const writePlayer = (code, uid, data) => setDoc(
    playerRef(code, uid),
    { ...data, updatedAt: serverTimestamp() },
    { merge: true }
  );

  const flush = () => {
    if (!pending) return Promise.resolve();
    const { code, uid, data, timer } = pending;
    clearTimeout(timer);
    pending = null;
    return writePlayer(code, uid, data);
  };

  const playerData = (name, player) => ({
    name: cleanName(name) || 'Player',
    score: player.score,
    strikes: player.strikes,
    card: player.card,
    round: player.round,
  });

  /** Creates a room with this player as host. Resolves to { code, uid }. */
  const create = async ({ name, settings, player }) => {
    const user = await ensureSignedIn();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const code = generateRoomCode();
      // A taken code fails the create rule anyway; checking first avoids the error.
      // eslint-disable-next-line no-await-in-loop
      const existing = await getDoc(roomRef(code));
      if (existing.exists()) continue;
      // eslint-disable-next-line no-await-in-loop
      await setDoc(roomRef(code), {
        hostUid: user.uid,
        createdAt: serverTimestamp(),
        status: 'playing',
        settings: { is67RuleEnabled: Boolean(settings && settings.is67RuleEnabled) },
        locks: blankLocks(),
        round: 0,
        // The host rolls first.
        turnUid: user.uid,
      });
      // eslint-disable-next-line no-await-in-loop
      await writePlayer(code, user.uid, {
        ...playerData(name, { ...player, round: 0 }),
        joinedAt: serverTimestamp(),
      });
      return { code, uid: user.uid };
    }
    throw roomError('room/no-code', 'Could not find a free room code. Try again.');
  };

  /** Joins (or rejoins) a room. Resolves to { code, uid, room }. */
  const join = async (code, { name, player }) => {
    const user = await ensureSignedIn();
    const snapshot = await getDoc(roomRef(code));
    if (!snapshot.exists()) {
      throw roomError('room/not-found', `No room with code ${code}.`);
    }
    const room = snapshot.data();
    const me = await getDoc(playerRef(code, user.uid));
    const data = playerData(name, { ...player, round: room.round || 0 });
    await writePlayer(code, user.uid, me.exists() ? data : { ...data, joinedAt: serverTimestamp() });
    return { code, uid: user.uid, room };
  };

  /** Listens to the room and its players. Returns an unsubscribe function. */
  const watch = (code, { onRoom, onPlayers, onError }) => {
    const unsubRoom = onSnapshot(roomRef(code), (snapshot) => {
      onRoom(snapshot.exists() ? snapshot.data() : null);
    }, onError);
    const unsubPlayers = onSnapshot(playersRef(code), (snapshot) => {
      // Estimated times for writes still on their way, so a fresh entry never looks stale.
      onPlayers(snapshot.docs.map((d) => ({ uid: d.id, ...d.data({ serverTimestamps: 'estimate' }) })));
    }, onError);
    return () => {
      unsubRoom();
      unsubPlayers();
    };
  };

  /** Shares this player's card and score (debounced). */
  const updatePlayer = (code, uid, name, player) => {
    if (pending && (pending.code !== code || pending.uid !== uid)) flush();
    if (pending) clearTimeout(pending.timer);
    pending = {
      code,
      uid,
      data: playerData(name, player),
      timer: setTimeout(() => flush().catch(onWriteError), PLAYER_WRITE_DELAY),
    };
  };

  /** Host only: hands the room to another player (only hostUid is written). */
  const makeHost = (code, uid) => updateDoc(roomRef(code), { hostUid: uid });

  let onWriteError = (error) => console.error('Room write failed:', error);

  /** Locks or unlocks a row for everyone (only that field is written). */
  const setLock = (code, color, locked) => updateDoc(roomRef(code), { [`locks.${color}`]: locked });

  /** Host only: the room's house rules. */
  const setSettings = (code, settings) => updateDoc(roomRef(code), {
    settings: { is67RuleEnabled: Boolean(settings.is67RuleEnabled) },
  });

  /** Host only: marks the room's game as ended. */
  const end = (code) => updateDoc(roomRef(code), { status: 'ended' });

  /** Host only: a new game in the same room, every card reset; `turnUid` rolls first. */
  const rematch = (code, round, turnUid) => updateDoc(roomRef(code), {
    status: 'playing',
    round: round + 1,
    locks: blankLocks(),
    roll: null,
    ...(turnUid !== undefined ? { turnUid } : {}),
  });

  /** Passes the dice (turnUid; null clears it). The last roll goes with it. */
  const setTurn = (code, uid) => updateDoc(roomRef(code), { turnUid: uid || null, roll: null });

  /**
   * The roller (or the host) sends this turn's dice: { w1, w2, red, yellow,
   * green, blue } with colors of locked rows null. Only `roll` is written.
   */
  const setRoll = (code, byUid, dice) => updateDoc(roomRef(code), {
    roll: { ...dice, by: byUid, at: Date.now() },
  });

  /** A turn write that must not stop a leave or removal (rules not published yet). */
  const passTurnQuietly = async (code, turn) => {
    if (!turn) return;
    try {
      await setTurn(code, turn.turnUid);
    } catch (error) {
      console.warn('Could not pass the turn:', error);
    }
  };

  /**
   * Host only: removes another player from the room. `turn` ({ turnUid }) is
   * written first when they held the dice.
   */
  const removePlayer = async (code, uid, turn = null) => {
    await passTurnQuietly(code, turn);
    await deleteDoc(playerRef(code, uid));
  };

  /**
   * Leaves the room: this player's entry is removed. A leaving host passes
   * the room to `nextHostUid` first; if that is refused (rules not published
   * yet) they still leave. `turn` ({ turnUid }) passes the dice on first
   * when this player held them.
   */
  const leave = async (code, uid, nextHostUid = null, turn = null) => {
    if (pending && pending.code === code) {
      clearTimeout(pending.timer);
      pending = null;
    }
    await passTurnQuietly(code, turn);
    if (nextHostUid && nextHostUid !== uid) {
      try {
        await makeHost(code, nextHostUid);
      } catch (error) {
        console.warn('Could not hand the room to the next host:', error);
      }
    }
    await deleteDoc(playerRef(code, uid));
  };

  /** Drops a pending player write (the app is closing down). */
  const cancel = () => {
    if (pending) clearTimeout(pending.timer);
    pending = null;
  };

  return {
    cancel,
    create,
    join,
    watch,
    updatePlayer,
    flush,
    makeHost,
    setLock,
    setSettings,
    end,
    rematch,
    setTurn,
    setRoll,
    removePlayer,
    leave,
    setErrorHandler: (handler) => { onWriteError = handler; },
  };
}
