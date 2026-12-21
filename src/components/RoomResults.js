import React, { useState } from 'react';
import { Button, Table, TableBody, TableCell, TableRow } from '@mui/material';
import { rankPlayers } from '../rooms/logic';

const cell = { fontSize: 15, lineHeight: 1.2, py: 0.5, px: 1 };
const hostLabel = { marginLeft: 6, fontSize: 12, color: '#9a7b00', whiteSpace: 'nowrap' };

/**
 * Every player in the room, ranked by score. With `hostUid` the host is
 * marked; with `onMakeHost` (shown to the host) each other player gets a
 * "Make host" action; with `onRemove` (also the host's), a "Remove" action
 * that asks once more before removing them from the room.
 */
export default function RoomResults({ players = [], myUid, hostUid, onMakeHost, onRemove }) {
  const ranked = rankPlayers(players);
  const [confirming, setConfirming] = useState(null);
  const action = { fontSize: 12, minWidth: 0, padding: '0 4px', textTransform: 'none' };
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
            {(onMakeHost || onRemove) && (
              <TableCell sx={{ ...cell, py: 0, whiteSpace: 'nowrap' }} align="right">
                {onMakeHost && confirming !== p.uid && p.uid !== myUid && p.uid !== hostUid && (
                  <Button
                    size="small"
                    onClick={() => onMakeHost(p.uid)}
                    style={action}
                    data-testid={`make-host-${p.uid}`}
                  >
                    Make host
                  </Button>
                )}
                {onRemove && p.uid !== myUid && p.uid !== hostUid && (confirming === p.uid ? (
                  <>
                    <Button
                      size="small"
                      color="error"
                      onClick={() => { setConfirming(null); onRemove(p.uid); }}
                      style={action}
                      data-testid={`confirm-remove-${p.uid}`}
                    >
                      Remove {p.name}?
                    </Button>
                    <Button
                      size="small"
                      onClick={() => setConfirming(null)}
                      style={action}
                      data-testid={`cancel-remove-${p.uid}`}
                    >
                      Keep
                    </Button>
                  </>
                ) : (
                  <Button
                    size="small"
                    color="error"
                    onClick={() => setConfirming(p.uid)}
                    style={action}
                    data-testid={`remove-${p.uid}`}
                  >
                    Remove
                  </Button>
                ))}
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
