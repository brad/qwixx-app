import React from 'react';
import { rankPlayers } from '../rooms/logic';

const panel = {
  position: 'fixed',
  top: 2,
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 50,
  maxWidth: '70vw',
  padding: '1px 8px',
  borderRadius: 8,
  background: 'rgba(20, 22, 28, 0.72)',
  color: 'white',
  fontSize: 12,
  lineHeight: '16px',
  fontFamily: 'sans-serif',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  // Taps go through to the squares underneath.
  pointerEvents: 'none',
};

/** Unobtrusive one-line list of the room's players and their totals. */
export default function RoomPlayers({ code, players = [], myUid }) {
  const ranked = rankPlayers(players);
  return (
    <div style={panel} data-testid="room-players" aria-label={`Room ${code} scores`}>
      <strong>{code}</strong>
      {ranked.map((p) => (
        <span key={p.uid} style={{ marginLeft: 8, fontWeight: p.uid === myUid ? 'bold' : 'normal' }}>
          {p.name} {p.score || 0}
        </span>
      ))}
    </div>
  );
}
