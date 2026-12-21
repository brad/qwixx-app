import React, { useState } from 'react';
import { useTheme } from '@mui/material/styles';
import { DICE, randomDice } from '../rooms/turn';
import './Turn.css';

// A slim bar over the bottom row where the roller enters the dice: tap a
// number to fill the selected die (it moves on to the next empty one), tap
// a die to change it. "Roll for me" fills them all at random.

const bar = {
  position: 'fixed',
  left: 0,
  right: 0,
  bottom: 0,
  zIndex: 60,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexWrap: 'wrap',
  gap: 6,
  padding: '6px 8px',
  paddingBottom: 'calc(6px + env(safe-area-inset-bottom))',
  background: 'rgba(20, 22, 28, 0.94)',
  borderTop: '1px solid rgba(255, 255, 255, 0.25)',
  fontFamily: 'sans-serif',
  color: 'white',
};

const dieBase = {
  width: 36,
  height: 36,
  borderRadius: 8,
  border: '2px solid rgba(255, 255, 255, 0.35)',
  fontSize: 22,
  fontWeight: 'bold',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  padding: 0,
  font: 'inherit',
};

const key = {
  width: 34,
  height: 34,
  borderRadius: 17,
  border: '1px solid rgba(255, 255, 255, 0.6)',
  background: 'transparent',
  color: 'white',
  fontSize: 18,
  fontWeight: 'bold',
  cursor: 'pointer',
  padding: 0,
};

const action = {
  height: 34,
  padding: '0 10px',
  borderRadius: 8,
  border: '1px solid rgba(255, 255, 255, 0.7)',
  background: 'transparent',
  color: 'white',
  fontSize: 15,
  cursor: 'pointer',
};

const gap = { width: 10 };

/**
 * @param {Object} locked rows locked room-wide ({ red: true, ... }): no die for them
 * @param {Object} initial dice to start from (the roll already sent, when editing)
 * @param {Function} onSend (dice) => void, colors of locked rows null
 * @param {Function} onClose hides the tray (dice read off the table instead)
 */
export default function DiceTray({ locked = {}, initial = null, onSend, onClose }) {
  const theme = useTheme();
  const keys = DICE.filter((k) => !locked[k]);
  const [dice, setDice] = useState(() => keys.reduce((d, k) => {
    d[k] = initial && Number.isInteger(initial[k]) ? initial[k] : null;
    return d;
  }, {}));
  const [selected, setSelected] = useState(() => keys.find((k) => dice[k] === null) || keys[0]);
  const complete = keys.every((k) => Number.isInteger(dice[k]));

  const enter = (value) => {
    const next = { ...dice, [selected]: value };
    setDice(next);
    const at = keys.indexOf(selected);
    const after = [...keys.slice(at + 1), ...keys.slice(0, at)].find((k) => next[k] === null);
    if (after) setSelected(after);
  };

  const rollForMe = () => {
    const rolled = randomDice(locked);
    setDice(keys.reduce((d, k) => ({ ...d, [k]: rolled[k] }), {}));
  };

  const send = () => {
    if (!complete) return;
    onSend(DICE.reduce((d, k) => ({ ...d, [k]: keys.includes(k) ? dice[k] : null }), {}));
  };

  const faceStyle = (k) => {
    const white = k === 'w1' || k === 'w2';
    const palette = !white && theme.palette[k];
    return {
      ...dieBase,
      background: white ? '#fafafa' : (palette ? palette.main : k),
      color: '#111',
      borderColor: k === selected ? '#ffd600' : 'rgba(255, 255, 255, 0.35)',
      boxShadow: k === selected ? '0 0 0 2px #ffd600' : 'none',
    };
  };

  return (
    <div style={bar} className="qwixx-tray" data-testid="dice-tray" role="group" aria-label="Enter the dice">
      {keys.map((k) => (
        <button
          type="button"
          key={k}
          style={faceStyle(k)}
          onClick={() => setSelected(k)}
          data-testid={`die-${k}`}
          aria-label={`${k === 'w1' || k === 'w2' ? 'white' : k} die${dice[k] ? ` ${dice[k]}` : ''}`}
          aria-pressed={k === selected}
        >
          {dice[k] || ''}
        </button>
      ))}
      <span style={gap} />
      {[1, 2, 3, 4, 5, 6].map((v) => (
        <button type="button" key={v} style={key} onClick={() => enter(v)} data-testid={`dice-key-${v}`}>{v}</button>
      ))}
      <span style={gap} />
      <button type="button" style={action} onClick={rollForMe} data-testid="dice-random">Roll for me</button>
      <button
        type="button"
        style={{ ...action, background: complete ? '#ffd600' : 'transparent', color: complete ? '#222' : 'rgba(255,255,255,0.5)', fontWeight: 'bold' }}
        onClick={send}
        disabled={!complete}
        data-testid="dice-send"
      >
        Send
      </button>
      <button type="button" style={{ ...action, border: 'none', padding: '0 6px' }} onClick={onClose} aria-label="Hide the dice" data-testid="dice-close">✕</button>
    </div>
  );
}
