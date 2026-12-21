import React from 'react';
import { rankPlayers } from '../rooms/logic';

const panel = {
  position: 'fixed',
  top: 2,
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 50,
  maxWidth: '80vw',
  display: 'flex',
  alignItems: 'center',
  padding: '1px 8px',
  borderRadius: 8,
  background: 'rgba(20, 22, 28, 0.72)',
  color: 'white',
  fontSize: 12,
  lineHeight: '16px',
  fontFamily: 'sans-serif',
  whiteSpace: 'nowrap',
  // Taps go through to the squares underneath (except the turn button).
  pointerEvents: 'none',
};

const names = { overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 };

const yourRoll = {
  marginLeft: 8,
  padding: '0 5px',
  borderRadius: 6,
  background: 'rgba(255, 214, 0, 0.9)',
  color: '#222',
  fontWeight: 'bold',
  flexShrink: 0,
};

const passButton = {
  marginLeft: 6,
  padding: '0 7px',
  border: '1px solid rgba(255, 255, 255, 0.7)',
  borderRadius: 6,
  background: 'transparent',
  color: 'white',
  font: 'inherit',
  lineHeight: '15px',
  cursor: 'pointer',
  flexShrink: 0,
  pointerEvents: 'auto',
};

/**
 * Unobtrusive one-line list of the room's players and their totals. 🎲 marks
 * whose roll it is (`turnUid`); on that player's phone a "Your roll" tag and
 * a "Done" button show. With `onPass` but not my roll (the host), a "Next"
 * button moves the dice along.
 */
export default function RoomPlayers({ code, players = [], myUid, turnUid = null, onPass }) {
  const ranked = rankPlayers(players);
  const myTurn = !!turnUid && turnUid === myUid;
  return (
    <div style={panel} data-testid="room-players" aria-label={`Room ${code} scores`}>
      <span style={names}>
        <strong>{code}</strong>
        {ranked.map((p) => (
          <span
            key={p.uid}
            style={{ marginLeft: 8, fontWeight: p.uid === myUid ? 'bold' : 'normal' }}
            data-testid={p.uid === turnUid ? 'turn-player' : undefined}
          >
            {p.uid === turnUid && <span aria-label="rolling">🎲</span>}
            {p.name} {p.score || 0}
          </span>
        ))}
      </span>
      {myTurn && <span style={yourRoll} data-testid="your-roll">Your roll</span>}
      {onPass && (
        <button
          type="button"
          style={passButton}
          onClick={onPass}
          data-testid="turn-pass"
          aria-label={myTurn ? 'Done: pass the dice' : 'Pass the dice to the next player'}
        >
          {myTurn ? 'Done' : 'Next 🎲'}
        </button>
      )}
    </div>
  );
}
