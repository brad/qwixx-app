import {
  isValidRoll,
  squareValue,
  squareIndex,
  isLegalSquare,
  currentRoll,
  randomDice,
  turnKey,
  blankTurn,
  advanceTurn,
  legalMoves,
  highlightMap,
  lockedRows,
  gateMark,
  gateStrike,
  needsStrikePrompt,
  recordMark,
  recordAuto,
  recordStrike,
} from './turn';
import { LAST, LOCK } from './logic';

const row = (marked = []) => {
  const marks = new Array(12).fill(false);
  marked.forEach((i) => { marks[i] = true; });
  return [marks, new Array(12).fill(false)];
};
const card = (rows = {}) => ({
  red: row(rows.red), yellow: row(rows.yellow), green: row(rows.green), blue: row(rows.blue),
});
const roll = (o = {}) => ({ w1: 3, w2: 4, red: 2, yellow: 6, green: 1, blue: 5, by: 'me', at: 100, ...o });
const noLocks = { red: false, yellow: false, green: false, blue: false };

describe('roll shape', () => {
  test('valid rolls', () => {
    expect(isValidRoll(roll())).toBe(true);
    expect(isValidRoll(roll({ red: null, blue: null }))).toBe(true);
  });
  test('invalid rolls', () => {
    expect(isValidRoll(null)).toBe(false);
    expect(isValidRoll(roll({ w1: 0 }))).toBe(false);
    expect(isValidRoll(roll({ w2: 7 }))).toBe(false);
    expect(isValidRoll(roll({ w1: null }))).toBe(false);
    expect(isValidRoll(roll({ red: 2.5 }))).toBe(false);
    expect(isValidRoll(roll({ green: '3' }))).toBe(false);
    expect(isValidRoll(roll({ by: 7 }))).toBe(false);
    expect(isValidRoll(roll({ at: 'now' }))).toBe(false);
    const missing = roll(); delete missing.yellow;
    expect(isValidRoll(missing)).toBe(false);
  });
  test('the roll counts only for the player whose turn it is, while playing', () => {
    expect(currentRoll({ status: 'playing', roll: roll() }, 'me')).toEqual(roll());
    expect(currentRoll({ status: 'playing', roll: roll() }, 'other')).toBeNull();
    expect(currentRoll({ status: 'ended', roll: roll() }, 'me')).toBeNull();
    expect(currentRoll({ status: 'playing', roll: roll({ w1: 9 }) }, 'me')).toBeNull();
    expect(currentRoll({ status: 'playing' }, 'me')).toBeNull();
    expect(currentRoll({ status: 'playing', roll: roll() }, null)).toBeNull();
  });
  test('random dice: 1–6, locked colors null', () => {
    let n = 0;
    const seq = () => { n += 1; return (n % 6) / 6; };
    const dice = randomDice({ red: true }, seq);
    expect(dice.red).toBeNull();
    ['w1', 'w2', 'yellow', 'green', 'blue'].forEach((k) => {
      expect(dice[k]).toBeGreaterThanOrEqual(1);
      expect(dice[k]).toBeLessThanOrEqual(6);
    });
  });
});

describe('squares', () => {
  test('values and indexes in both directions', () => {
    expect(squareValue('red', 0)).toBe(2);
    expect(squareValue('yellow', LAST)).toBe(12);
    expect(squareValue('green', 0)).toBe(12);
    expect(squareValue('blue', LAST)).toBe(2);
    expect(squareIndex('red', 7)).toBe(5);
    expect(squareIndex('green', 7)).toBe(5);
    expect(squareIndex('blue', 12)).toBe(0);
    expect(squareIndex('red', 13)).toBe(-1);
    expect(squareIndex('red', 1)).toBe(-1);
  });
  test('only right of the last X', () => {
    const [marks] = row([3]);
    expect(isLegalSquare(marks, 2)).toBe(false);
    expect(isLegalSquare(marks, 3)).toBe(false);
    expect(isLegalSquare(marks, 4)).toBe(true);
  });
  test('the last number needs 5 X\'s', () => {
    expect(isLegalSquare(row([0, 1, 2, 3])[0], LAST)).toBe(false);
    expect(isLegalSquare(row([0, 1, 2, 3, 4])[0], LAST)).toBe(true);
  });
  test('nothing in a locked row', () => {
    expect(isLegalSquare(row([LOCK])[0], 4)).toBe(false);
    expect(isLegalSquare(row()[0], 4, true)).toBe(false);
  });
  test('locked rows: on the card or room-wide', () => {
    expect(lockedRows(card({ red: [LOCK] }), { blue: true })).toEqual({ red: true, yellow: false, green: false, blue: true });
  });
});

describe('legal moves', () => {
  test('no roll, nothing glows', () => {
    expect(legalMoves({ card: card(), roll: null, roomLocks: noLocks, isRoller: false, turn: blankTurn() }))
      .toEqual({ white: {}, color: {} });
  });
  test('white sum in every open row, both directions', () => {
    // white 3 + 4 = 7: red/yellow index 5, green/blue index 5
    const m = legalMoves({ card: card(), roll: roll(), roomLocks: noLocks, isRoller: false, turn: blankTurn() });
    expect(m.white).toEqual({ red: [5], yellow: [5], green: [5], blue: [5] });
    expect(m.color).toEqual({});
  });
  test('white sum 10: red index 8, green index 2', () => {
    const m = legalMoves({ card: card(), roll: roll({ w1: 4, w2: 6 }), roomLocks: noLocks, isRoller: false, turn: blankTurn() });
    expect(m.white.red).toEqual([8]);
    expect(m.white.green).toEqual([2]);
  });
  test('rows locked (card or room) and squares left of an X are left out', () => {
    const m = legalMoves({
      card: card({ red: [LOCK], green: [7] }), roll: roll(), roomLocks: { ...noLocks, blue: true }, isRoller: false, turn: blankTurn(),
    });
    expect(m.white).toEqual({ yellow: [5] });
  });
  test('the roller also gets the color combos (either white die + that row\'s die)', () => {
    const m = legalMoves({ card: card(), roll: roll(), roomLocks: noLocks, isRoller: true, turn: blankTurn() });
    // red 2: 3+2=5, 4+2=6 -> red idx 3, 4; green 1: 4, 5 -> green idx 8, 7; blue 5: 8, 9 -> blue idx 4, 3
    expect(m.color.red.sort()).toEqual([3, 4]);
    expect(m.color.yellow.sort()).toEqual([7, 8]);
    expect(m.color.green.sort()).toEqual([7, 8]);
    expect(m.color.blue.sort()).toEqual([3, 4]);
  });
  test('a locked color (null die) has no combos', () => {
    const m = legalMoves({ card: card(), roll: roll({ red: null }), roomLocks: noLocks, isRoller: true, turn: blankTurn() });
    expect(m.color.red).toBeUndefined();
  });
  test('the last number by combo only with 5 X\'s', () => {
    // red: 6+6=12 -> LAST
    const r = roll({ w1: 6, w2: 1, red: 6 });
    expect(legalMoves({ card: card({ red: [0, 1, 2, 3] }), roll: r, roomLocks: noLocks, isRoller: true, turn: blankTurn() }).color.red)
      .toEqual([5]);
    expect(legalMoves({ card: card({ red: [0, 1, 2, 3, 4] }), roll: r, roomLocks: noLocks, isRoller: true, turn: blankTurn() }).color.red)
      .toEqual([LAST, 5]);
  });
  test('non-roller: one mark, then nothing glows', () => {
    const turn = recordMark(blankTurn(), 'red', 5, 'white', true);
    const m = legalMoves({ card: card({ red: [5] }), roll: roll(), roomLocks: noLocks, isRoller: false, turn });
    expect(m).toEqual({ white: {}, color: {} });
  });
  test('roller: after the white step only combos glow (computed after that X)', () => {
    const turn = recordMark(blankTurn(), 'red', 5, 'white', true);
    const m = legalMoves({ card: card({ red: [5] }), roll: roll(), roomLocks: noLocks, isRoller: true, turn });
    expect(m.white).toEqual({});
    expect(m.color.red).toBeUndefined(); // 5 and 6 are left of the 7 now
    expect(m.color.yellow.sort()).toEqual([7, 8]);
  });
  test('roller: after a combo, nothing (white step can\'t come after color)', () => {
    const turn = recordMark(blankTurn(), 'yellow', 8, 'color', true);
    expect(legalMoves({ card: card({ yellow: [8] }), roll: roll(), roomLocks: noLocks, isRoller: true, turn }))
      .toEqual({ white: {}, color: {} });
  });
  test('after a strike, nothing glows', () => {
    const turn = recordStrike(blankTurn(), 0, true);
    expect(legalMoves({ card: card(), roll: roll(), roomLocks: noLocks, isRoller: true, turn })).toEqual({ white: {}, color: {} });
  });
  test('highlight map: white wins where a square is both', () => {
    const map = highlightMap({ white: { red: [5] }, color: { red: [4, 5] } });
    expect(map.red).toEqual({ 4: 'color', 5: 'white' });
    expect(map.blue).toEqual({});
  });
});

describe('gating taps', () => {
  const ctx = (o = {}) => ({
    inRoom: true, rollActive: true, isRoller: false, turn: blankTurn(), marked: false, isLock: false,
    moves: { white: { red: [5] }, color: {} }, ...o,
  });
  test('solo and before a roll: anything goes', () => {
    expect(gateMark('red', 0, ctx({ inRoom: false }))).toEqual({ ok: true, step: null });
    expect(gateMark('red', 0, ctx({ rollActive: false }))).toEqual({ ok: true, step: null });
  });
  test('locks are never gated', () => {
    expect(gateMark('red', LOCK, ctx({ isLock: true }))).toEqual({ ok: true, step: null });
  });
  test('a highlighted white sum is allowed; anything else blocked', () => {
    expect(gateMark('red', 5, ctx())).toEqual({ ok: true, step: 'white' });
    expect(gateMark('red', 6, ctx())).toMatchObject({ ok: false, reason: 'Only the white dice sum' });
  });
  test('second mark for a non-roller: "One mark per turn"', () => {
    const turn = recordMark(blankTurn(), 'red', 5, 'white', true);
    expect(gateMark('yellow', 5, ctx({ turn, moves: { white: {}, color: {} } })))
      .toMatchObject({ ok: false, reason: 'One mark per turn' });
  });
  test('roller: white then color, a third mark blocked', () => {
    const moves = { white: { red: [5] }, color: { yellow: [7] } };
    expect(gateMark('yellow', 7, ctx({ isRoller: true, moves }))).toEqual({ ok: true, step: 'color' });
    let turn = recordMark(blankTurn(), 'red', 5, 'white', true);
    expect(gateMark('yellow', 7, ctx({ isRoller: true, turn, moves: { white: {}, color: { yellow: [7] } } })))
      .toEqual({ ok: true, step: 'color' });
    turn = recordMark(turn, 'yellow', 7, 'color', true);
    expect(gateMark('blue', 3, ctx({ isRoller: true, turn, moves: { white: {}, color: {} } })))
      .toMatchObject({ ok: false, reason: 'Two marks per turn' });
  });
  test('undo frees the slot again', () => {
    let turn = recordMark(blankTurn(), 'red', 5, 'white', true);
    expect(gateMark('red', 5, ctx({ turn, marked: true }))).toEqual({ ok: true, step: null });
    turn = recordMark(turn, 'red', 5, null, false);
    expect(turn.marks).toEqual([]);
    expect(legalMoves({ card: card(), roll: roll(), roomLocks: noLocks, isRoller: false, turn }).white.red).toEqual([5]);
  });
  test('earlier turns\' marks can\'t be taken back during a roll', () => {
    expect(gateMark('red', 2, ctx({ marked: true }))).toMatchObject({ ok: false, reason: 'Only this turn\'s marks can be undone' });
    expect(gateMark('red', 2, ctx({ marked: true, rollActive: false }))).toMatchObject({ ok: true });
  });
  test('the 6-7 rule\'s automatic 8 is not counted, and can be undone', () => {
    let turn = recordMark(blankTurn(), 'red', 4, 'white', true); // 6
    turn = recordMark(turn, 'red', 5, 'color', true); // 7
    turn = recordAuto(turn, 'red', 6); // 8
    expect(turn.marks).toHaveLength(2);
    expect(gateMark('red', 6, ctx({ isRoller: true, turn, marked: true }))).toEqual({ ok: true, step: null });
    turn = recordMark(turn, 'red', 6, null, false);
    expect(turn.auto).toEqual([]);
    expect(turn.marks).toHaveLength(2);
    // a non-roller's single mark plus an auto 8 still leaves them at one
    const solo = recordAuto(recordMark(blankTurn(), 'red', 5, 'white', true), 'red', 6);
    expect(solo.marks).toHaveLength(1);
  });
  test('after a strike, no marks', () => {
    const turn = recordStrike(blankTurn(), 1, true);
    expect(gateMark('red', 7, ctx({ isRoller: true, turn, moves: { white: {}, color: {} } })))
      .toMatchObject({ ok: false, reason: 'You took a strike this turn' });
  });
});

describe('strikes', () => {
  const ctx = (o = {}) => ({ inRoom: true, hasTurn: true, rollActive: true, isRoller: false, turn: blankTurn(), marked: false, ...o });
  test('solo, or nobody holding the dice: unchanged', () => {
    expect(gateStrike(0, ctx({ inRoom: false }))).toEqual({ ok: true });
    expect(gateStrike(0, ctx({ hasTurn: false }))).toEqual({ ok: true });
  });
  test('non-rollers never take strikes, even before a roll', () => {
    expect(gateStrike(0, ctx())).toMatchObject({ ok: false, reason: 'Only the roller takes strikes' });
    expect(gateStrike(0, ctx({ rollActive: false }))).toMatchObject({ ok: false });
  });
  test('the roller: a strike only with no number crossed, one per turn', () => {
    expect(gateStrike(0, ctx({ isRoller: true }))).toEqual({ ok: true });
    const marked = recordMark(blankTurn(), 'red', 5, 'white', true);
    expect(gateStrike(0, ctx({ isRoller: true, turn: marked }))).toMatchObject({ ok: false, reason: 'No strike after a mark' });
    const struck = recordStrike(blankTurn(), 0, true);
    expect(gateStrike(1, ctx({ isRoller: true, turn: struck }))).toMatchObject({ ok: false, reason: 'One strike per turn' });
    // before the dice are in, the roller may (physical dice)
    expect(gateStrike(0, ctx({ isRoller: true, rollActive: false, turn: marked }))).toEqual({ ok: true });
  });
  test('a strike taken this turn can be taken back; older ones can\'t', () => {
    const struck = recordStrike(blankTurn(), 0, true);
    expect(gateStrike(0, ctx({ isRoller: true, turn: struck, marked: true }))).toEqual({ ok: true });
    expect(gateStrike(1, ctx({ isRoller: true, marked: true }))).toMatchObject({ ok: false });
    expect(recordStrike(struck, 0, false).strike).toBeNull();
  });
  test('Done prompt: only the roller, only after a roll, only with nothing crossed', () => {
    expect(needsStrikePrompt({ rollActive: true, isRoller: true, turn: blankTurn() })).toBe(true);
    expect(needsStrikePrompt({ rollActive: false, isRoller: true, turn: blankTurn() })).toBe(false);
    expect(needsStrikePrompt({ rollActive: true, isRoller: false, turn: blankTurn() })).toBe(false);
    expect(needsStrikePrompt({ rollActive: true, isRoller: true, turn: recordMark(blankTurn(), 'red', 5, 'white', true) })).toBe(false);
    expect(needsStrikePrompt({ rollActive: true, isRoller: true, turn: recordStrike(blankTurn(), 0, true) })).toBe(false);
    // the auto 8 alone doesn't count as crossing a number (it can't happen alone anyway)
    expect(needsStrikePrompt({ rollActive: true, isRoller: true, turn: recordAuto(blankTurn(), 'red', 6) })).toBe(true);
  });
});

describe('turn record', () => {
  test('a new turn (dice passed) starts fresh', () => {
    const t = recordMark(blankTurn(turnKey(0, 'a', roll({ at: 1 }))), 'red', 5, 'white', true);
    expect(advanceTurn(t, turnKey(0, 'b', null))).toEqual(blankTurn('0|b|'));
  });
  test('the same key keeps the record (same object)', () => {
    const t = blankTurn(turnKey(0, 'a', null));
    expect(advanceTurn(t, '0|a|')).toBe(t);
  });
  test('sending the roll keeps what was crossed earlier this turn', () => {
    const t = { ...blankTurn('0|a|'), strike: 2 };
    expect(advanceTurn(t, turnKey(0, 'a', roll({ at: 5 })))).toEqual({ ...t, key: '0|a|5' });
  });
  test('a new roll, or a new round, starts fresh', () => {
    const t = { ...blankTurn('0|a|5'), strike: 2 };
    expect(advanceTurn(t, '0|a|6').strike).toBeNull();
    expect(advanceTurn({ ...blankTurn('0|a|'), strike: 1 }, '1|a|7').strike).toBeNull();
  });
});
