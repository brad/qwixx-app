// Dice, legal moves and turn rules for game rooms (pure, no Firebase).
//
// The roll lives on the room doc:
//   roll: { w1, w2, red, yellow, green, blue, by, at } or null
// w1/w2 are the white dice; a color is null when its row is locked
// room-wide. `by` is the roller (the room's turnUid when it was sent) and
// `at` the send time in ms. Passing the turn clears it.
//
// Turn rules once a roll is in (always on in rooms; solo never uses this):
// - everyone may cross the white-dice sum in one row (one mark);
// - the roller may then also cross one white + color combo (two marks at
//   most, white step first); a roller who crosses nothing takes a strike;
// - only the roller takes strikes;
// - a mark taken back this turn frees its slot; the 6-7 rule's automatic 8
//   never counts.
import { ROW_COLORS, LAST, LOCK } from './logic';

export const WHITE_DICE = ['w1', 'w2'];
export const DICE = [...WHITE_DICE, ...ROW_COLORS];
export const DIE_FACE = { w1: '⚪', w2: '⚪', red: '🔴', yellow: '🟡', green: '🟢', blue: '🔵' };

const ASCENDING = { red: true, yellow: true, green: false, blue: false };

const isDie = (v) => Number.isInteger(v) && v >= 1 && v <= 6;

/** A roll the rules accept (white dice 1–6, colors 1–6 or null). */
export const isValidRoll = (roll) => !!roll
  && typeof roll === 'object'
  && WHITE_DICE.every((k) => isDie(roll[k]))
  && ROW_COLORS.every((c) => roll[c] === null || isDie(roll[c]))
  && typeof roll.by === 'string'
  && Number.isInteger(roll.at);

/** The number printed on a square (red/yellow 2..12, green/blue 12..2). */
export const squareValue = (color, index) => (ASCENDING[color] ? index + 2 : 12 - index);

/** The square for a number in a row, or -1. */
export const squareIndex = (color, value) => {
  if (!Number.isInteger(value) || value < 2 || value > 12) return -1;
  return ASCENDING[color] ? value - 2 : 12 - value;
};

/** Rows locked on the card or room-wide. */
export const lockedRows = (card, roomLocks = {}) => ROW_COLORS.reduce((locked, color) => {
  locked[color] = Boolean((card[color] && card[color][0][LOCK]) || (roomLocks && roomLocks[color]));
  return locked;
}, {});

/**
 * Whether a number square may be crossed: the row is open, the square is
 * right of the row's last X, and the last number needs 5 X's first.
 */
export const isLegalSquare = (marks, index, rowLocked = false) => {
  if (rowLocked || marks[LOCK] || index < 0 || index > LAST || marks[index]) return false;
  const numbers = marks.slice(0, LAST + 1);
  if (index <= numbers.lastIndexOf(true)) return false;
  if (index === LAST && numbers.filter(Boolean).length < 5) return false;
  return true;
};

/** The roll sent for the current turn, or null (none yet, stale, or game over). */
export const currentRoll = (room, turnUid) => {
  if (!room || !turnUid || room.status === 'ended') return null;
  const { roll } = room;
  return isValidRoll(roll) && roll.by === turnUid ? roll : null;
};

/** A random roll; dice of locked rows are null. `random` returns [0, 1). */
export const randomDice = (locked = {}, random = Math.random) => DICE.reduce((dice, key) => {
  dice[key] = ROW_COLORS.includes(key) && locked[key] ? null : 1 + Math.floor(random() * 6);
  return dice;
}, {});

// ---- This player's turn record: { key, marks: [{ color, index, step }], auto: [...], strike }

/** Identifies a turn: room round, who rolls, which roll. */
export const turnKey = (round, turnUid, roll) => `${round || 0}|${turnUid || ''}|${roll ? roll.at : ''}`;

export const blankTurn = (key = '') => ({ key, marks: [], auto: [], strike: null });

/**
 * The turn record after the room moves to `key`. Sending the roll keeps what
 * was crossed earlier in the same turn (dice read off the table first);
 * anything else starts a new turn.
 */
export const advanceTurn = (turn, key) => {
  if (turn && turn.key === key) return turn;
  if (turn) {
    const [round, uid, at] = turn.key.split('|');
    const [nRound, nUid, nAt] = key.split('|');
    if (round === nRound && uid === nUid && at === '' && nAt !== '') return { ...turn, key };
  }
  return blankTurn(key);
};

const has = (list, color, index) => list.some((m) => m.color === color && m.index === index);

/**
 * The squares this player may cross now: { white: { color: [indexes] },
 * color: { color: [indexes] } }. Empty without a roll.
 */
export const legalMoves = ({ card, roll, roomLocks, isRoller, turn }) => {
  const white = {};
  const color = {};
  if (!roll || !card) return { white, color };
  const t = turn || blankTurn();
  if (t.strike !== null) return { white, color };
  const locked = lockedRows(card, roomLocks);
  const whiteDone = t.marks.some((m) => m.step === 'white');
  const colorDone = t.marks.some((m) => m.step === 'color');
  const add = (target, c, value) => {
    const i = squareIndex(c, value);
    if (isLegalSquare(card[c][0], i, locked[c])) {
      target[c] = target[c] || [];
      if (!target[c].includes(i)) target[c].push(i);
    }
  };
  const whiteSum = roll.w1 + roll.w2;
  if (isRoller) {
    if (colorDone) return { white, color };
    if (!whiteDone) ROW_COLORS.forEach((c) => add(white, c, whiteSum));
    ROW_COLORS.forEach((c) => {
      if (roll[c] === null || roll[c] === undefined) return;
      add(color, c, roll.w1 + roll[c]);
      add(color, c, roll.w2 + roll[c]);
    });
  } else if (t.marks.length === 0) {
    ROW_COLORS.forEach((c) => add(white, c, whiteSum));
  }
  return { white, color };
};

/** Per row: index -> 'white' | 'color', what each square glows with. */
export const highlightMap = (moves) => ROW_COLORS.reduce((map, c) => {
  const row = {};
  (moves.color[c] || []).forEach((i) => { row[i] = 'color'; });
  (moves.white[c] || []).forEach((i) => { row[i] = 'white'; });
  map[c] = row;
  return map;
}, {});

/**
 * Whether a tap on a number square is allowed.
 * ctx: { inRoom, rollActive, isRoller, turn, moves, marked (square has an X), isLock }
 * Returns { ok: true, step } (step: 'white' | 'color' | null for no
 * bookkeeping) or { ok: false, reason }.
 */
export const gateMark = (color, index, ctx) => {
  const { inRoom, rollActive, isRoller, turn, moves, marked, isLock } = ctx;
  if (!inRoom || !rollActive || isLock) return { ok: true, step: null };
  const t = turn || blankTurn();
  if (marked) {
    if (has(t.marks, color, index) || has(t.auto, color, index)) return { ok: true, step: null };
    return { ok: false, reason: 'Only this turn\'s marks can be undone' };
  }
  if ((moves.white[color] || []).includes(index)) return { ok: true, step: 'white' };
  if ((moves.color[color] || []).includes(index)) return { ok: true, step: 'color' };
  if (t.strike !== null) return { ok: false, reason: 'You took a strike this turn' };
  const limit = isRoller ? 2 : 1;
  if (t.marks.length >= limit || (isRoller && t.marks.some((m) => m.step === 'color'))) {
    return { ok: false, reason: isRoller ? 'Two marks per turn' : 'One mark per turn' };
  }
  return { ok: false, reason: isRoller ? 'Not a legal mark for this roll' : 'Only the white dice sum' };
};

/**
 * Whether a tap on a strike box is allowed.
 * ctx: { inRoom, hasTurn (someone holds the dice), rollActive, isRoller, turn, marked }
 */
export const gateStrike = (index, ctx) => {
  const { inRoom, hasTurn, rollActive, isRoller, turn, marked } = ctx;
  if (!inRoom || !hasTurn) return { ok: true };
  const t = turn || blankTurn();
  if (marked) {
    return t.strike === index ? { ok: true } : { ok: false, reason: 'Strikes can\'t be taken back' };
  }
  if (!isRoller) return { ok: false, reason: 'Only the roller takes strikes' };
  if (!rollActive) return { ok: true };
  if (t.strike !== null) return { ok: false, reason: 'One strike per turn' };
  if (t.marks.length > 0) return { ok: false, reason: 'No strike after a mark' };
  return { ok: true };
};

/** The roller pressed Done: ask "Take a strike?" when nothing was crossed. */
export const needsStrikePrompt = ({ rollActive, isRoller, turn }) => !!(rollActive && isRoller
  && turn && turn.marks.length === 0 && turn.strike === null);

/** The turn record after a mark (step from gateMark) or taking one back. */
export const recordMark = (turn, color, index, step, marking) => {
  const t = turn || blankTurn();
  if (marking) {
    return step ? { ...t, marks: [...t.marks, { color, index, step }] } : t;
  }
  const drop = (list) => list.filter((m) => !(m.color === color && m.index === index));
  return { ...t, marks: drop(t.marks), auto: drop(t.auto) };
};

/** The 6-7 rule's automatic 8: undoable this turn, never counted. */
export const recordAuto = (turn, color, index) => {
  const t = turn || blankTurn();
  return { ...t, auto: [...t.auto, { color, index }] };
};

export const recordStrike = (turn, index, marking) => {
  const t = turn || blankTurn();
  return { ...t, strike: marking ? index : null };
};
