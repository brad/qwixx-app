import React from 'react';
import { Button, Table, TableBody, TableCell, TableRow } from '@mui/material';
import { rankPlayers } from '../rooms/logic';

const cell = { fontSize: 15, lineHeight: 1.2, py: 0.5, px: 1 };
const hostLabel = { marginLeft: 6, fontSize: 12, color: '#9a7b00', whiteSpace: 'nowrap' };

/**
 * Every player in the room, ranked by score. With `hostUid` the host is
 * marked; with `onMakeHost` (shown to the host) each other player gets a
 * "Make host" action.
 */
export default function RoomResults({ players = [], myUid, hostUid, onMakeHost }) {
  const ranked = rankPlayers(players);
  return (
    <Table size="small" data-testid="room-results">
      <TableBody>
        {ranked.map((p) => (
          <TableRow key={p.uid} selected={p.uid === myUid}>
            <TableCell sx={cell}>{p.rank}.</TableCell>
            <TableCell sx={{ ...cell, fontWeight: p.uid === myUid ? 'bold' : 'normal' }}>
              {p.name}
              {hostUid && p.uid === hostUid && (
                <span style={hostLabel} data-testid="host-label" aria-label="host">
                  <span aria-hidden="true">👑</span> host
                </span>
              )}
            </TableCell>
            <TableCell sx={cell} align="right">{p.score || 0}</TableCell>
            {onMakeHost && (
              <TableCell sx={{ ...cell, py: 0 }} align="right">
                {p.uid !== myUid && p.uid !== hostUid && (
                  <Button
                    size="small"
                    onClick={() => onMakeHost(p.uid)}
                    style={{ fontSize: 12, minWidth: 0, padding: '0 4px', textTransform: 'none' }}
                    data-testid={`make-host-${p.uid}`}
                  >
                    Make host
                  </Button>
                )}
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
