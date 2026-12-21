import React from 'react';
import { Table, TableBody, TableCell, TableRow } from '@mui/material';
import { rankPlayers } from '../rooms/logic';

const cell = { fontSize: 15, lineHeight: 1.2, py: 0.5, px: 1 };

/** Every player in the room, ranked by score. */
export default function RoomResults({ players = [], myUid }) {
  const ranked = rankPlayers(players);
  return (
    <Table size="small" data-testid="room-results">
      <TableBody>
        {ranked.map((p) => (
          <TableRow key={p.uid} selected={p.uid === myUid}>
            <TableCell sx={cell}>{p.rank}.</TableCell>
            <TableCell sx={{ ...cell, fontWeight: p.uid === myUid ? 'bold' : 'normal' }}>{p.name}</TableCell>
            <TableCell sx={cell} align="right">{p.score || 0}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
