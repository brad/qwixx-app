// Create, join, share and leave a game room. Loaded on demand (with the QR
// code library) so the score card's own bundle stays small.
import React, { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import RoomResults from '../RoomResults';
import { cleanName, joinUrl, normalizeRoomCode, isValidRoomCode, CODE_LENGTH, NAME_MAX } from '../../rooms/logic';

const small = { fontSize: 16 };
const hint = { fontSize: 13, color: 'text.secondary' };

const qrDataUrl = (text) => {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createDataURL(4, 2);
};

function JoinOrCreate({ defaultName, initialCode, busy, error, onCreate, onJoin }) {
  const [name, setName] = useState(defaultName || '');
  const [code, setCode] = useState(initialCode || '');
  const cleaned = cleanName(name);
  const normalized = normalizeRoomCode(code);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <TextField
        label="Your name"
        size="small"
        value={name}
        onChange={(e) => setName(e.target.value)}
        inputProps={{ maxLength: NAME_MAX, 'data-testid': 'room-name', style: small }}
      />
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField
          label="Room code"
          size="small"
          value={code}
          onChange={(e) => setCode(normalizeRoomCode(e.target.value).slice(0, CODE_LENGTH))}
          inputProps={{
            'data-testid': 'room-code-input',
            autoCapitalize: 'characters',
            autoCorrect: 'off',
            spellCheck: false,
            style: { ...small, letterSpacing: 4, fontFamily: 'monospace', width: 90 },
          }}
        />
        <Button
          variant="contained"
          disabled={busy || !cleaned || !isValidRoomCode(normalized)}
          onClick={() => onJoin(normalized, cleaned)}
          style={small}
        >
          Join
        </Button>
        <Typography sx={hint}>or</Typography>
        <Button
          variant="outlined"
          disabled={busy || !cleaned}
          onClick={() => onCreate(cleaned)}
          style={small}
        >
          Create room
        </Button>
      </Box>
      <Typography sx={hint}>
        Your current card is cleared when you join or create a room. No account needed.
      </Typography>
      {busy && <Typography sx={hint}>Connecting…</Typography>}
      {error && <Typography role="alert" sx={{ fontSize: 14, color: 'error.main' }}>{error}</Typography>}
    </Box>
  );
}

function InRoom({ room, onSetRule, onRematch, onLeave, onMakeHost, onRemovePlayer }) {
  const url = useMemo(() => joinUrl(room.code), [room.code]);
  const qr = useMemo(() => {
    try {
      return qrDataUrl(url);
    } catch (e) {
      return null;
    }
  }, [url]);
  const [copied, setCopied] = useState(false);
  const rule = !!(room.data && room.data.settings && room.data.settings.is67RuleEnabled);

  const copy = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(() => {});
    }
  };

  return (
    <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
      <Box sx={{ textAlign: 'center' }}>
        <Typography sx={hint}>Room code</Typography>
        <Typography data-testid="room-code" sx={{ fontSize: 32, fontFamily: 'monospace', letterSpacing: 6 }}>
          {room.code}
        </Typography>
        {qr && <img src={qr} alt={`QR code to join room ${room.code}`} style={{ width: 132, height: 132 }} />}
        <Box>
          <Button size="small" onClick={copy} style={{ fontSize: 13 }}>{copied ? 'Link copied' : 'Copy link'}</Button>
        </Box>
      </Box>
      <Box sx={{ flex: 1, minWidth: 200 }}>
        <RoomResults
          players={room.players}
          myUid={room.uid}
          hostUid={room.data && room.data.hostUid}
          onMakeHost={room.isHost && onMakeHost ? onMakeHost : undefined}
          onRemove={room.isHost && onRemovePlayer ? onRemovePlayer : undefined}
        />
        <Divider sx={{ my: 1 }} />
        {room.isHost ? (
          <FormControlLabel
            control={<Switch checked={rule} onChange={(e) => onSetRule(e.target.checked)} />}
            label={<span style={small}>"6-7" rule for this room</span>}
          />
        ) : (
          <Typography sx={{ fontSize: 14 }}>"6-7" rule: {rule ? 'on' : 'off'} (set by the host)</Typography>
        )}
        {room.error && <Typography role="alert" sx={{ fontSize: 14, color: 'error.main' }}>{room.error}</Typography>}
        <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
          {room.isHost && (
            <Button variant="outlined" size="small" onClick={onRematch} style={small}>Rematch</Button>
          )}
          <Button color="error" size="small" onClick={onLeave} style={small}>Leave room</Button>
        </Box>
      </Box>
    </Box>
  );
}

export default function RoomDialog(props) {
  const { open, onClose, room, defaultName, initialCode, busy, error, onCreate, onJoin, onSetRule, onRematch, onLeave, onMakeHost, onRemovePlayer } = props;
  const inRoom = !!(room && room.data);

  // Reset the join form each time the dialog opens.
  const [key, setKey] = useState(0);
  useEffect(() => {
    if (open) setKey((k) => k + 1);
  }, [open]);

  return (
    <Dialog open={open} onClose={onClose} scroll="paper" maxWidth="md">
      <DialogTitle>{inRoom ? 'Game room' : 'Play together'}</DialogTitle>
      <DialogContent dividers>
        {inRoom ? (
          <InRoom room={room} onSetRule={onSetRule} onRematch={onRematch} onLeave={onLeave} onMakeHost={onMakeHost} onRemovePlayer={onRemovePlayer} />
        ) : (
          <JoinOrCreate
            key={key}
            defaultName={defaultName}
            initialCode={initialCode}
            busy={busy}
            error={error}
            onCreate={onCreate}
            onJoin={onJoin}
          />
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="primary">Close</Button>
      </DialogActions>
    </Dialog>
  );
}
