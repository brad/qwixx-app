import React from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';
import RoomResults from '../RoomResults';
import { rankPlayers } from '../../rooms/logic';

/**
 * Game over. Solo: "Did you win?". In a room: everyone's results, ranked; the
 * result is saved as a win when this player ranks first (ties included), and
 * the host can start a rematch.
 */
export default function EndGameDialog(props) {
  const { open, onClose, onLoss, onWin, score, room } = props;

  if (room) {
    const me = rankPlayers(room.players).find((p) => p.uid === room.uid);
    const won = !!me && me.rank === 1;
    return (
      <Dialog open={open} onClose={onClose} aria-labelledby="end-game-title">
        <DialogTitle id="end-game-title">Game Over</DialogTitle>
        <DialogContent>
          <RoomResults players={room.players} myUid={room.uid} />
          {!room.isHost && (
            <DialogContentText sx={{ fontSize: 14, mt: 1 }}>
              The host can start a rematch.
            </DialogContentText>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} color="primary">Close</Button>
          {!room.recorded && (
            <Button onClick={won ? onWin : onLoss} color="primary" autoFocus>
              Save to history
            </Button>
          )}
          {room.isHost && (
            <Button onClick={room.onRematch} color="primary" variant="contained">
              Rematch
            </Button>
          )}
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog
      fullScreen={false}
      open={open}
      onClose={onClose}
      aria-labelledby="responsive-dialog-title"
    >
      <DialogTitle id="responsive-dialog-title">Game Over</DialogTitle>
      <DialogContent>
        <DialogContentText>
          Your score: {score}<br/>Did you win?
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="primary">
          Close
        </Button>
        <Button onClick={onLoss} color="primary">
          No
        </Button>
        <Button onClick={onWin} color="primary" autoFocus>
          Yes!
        </Button>
      </DialogActions>
    </Dialog>
  );
}
