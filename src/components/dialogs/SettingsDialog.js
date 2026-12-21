import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  FormControlLabel,
  Switch,
  Grid,
  TextField,
  Typography,
  Divider,
  Avatar,
  Box,
} from '@mui/material';
import {
  ROW_COLORS,
  ROW_COLOR_LABELS,
  DEFAULT_ROW_COLORS,
  normalizeHex,
} from '../../colors';
import { defaultRowColors } from '../../settings';

const smallText = { fontSize: 16 };

/**
 * One row-color editor: native color picker + hex text field + reset.
 */
function RowColorField({ color, value, onChange, onReset }) {
  const effective = normalizeHex(value) || DEFAULT_ROW_COLORS[color];
  const [draft, setDraft] = useState(effective);
  const [error, setError] = useState(false);

  // Keep the text field in sync when the color changes elsewhere (picker, reset),
  // but never rewrite what the user is typing if it already means this color.
  useEffect(() => {
    setDraft((current) => (normalizeHex(current) === effective ? current : effective));
    setError(false);
  }, [effective]);

  const label = ROW_COLOR_LABELS[color];

  // Only a full 6-digit code is applied while typing, so deleting characters
  // never gets "corrected" mid-edit (e.g. #abc expanding to #aabbcc).
  const isFullHex = (text) => /^#?[0-9a-f]{6}$/i.test(text.trim());
  // Partial input is fine while typing; only flag characters that can never be valid.
  const isPossibleHex = (text) => /^#?[0-9a-f]{0,6}$/i.test(text.trim());

  const handleText = (event) => {
    const text = event.target.value;
    setDraft(text);
    setError(!isPossibleHex(text));
    if (isFullHex(text)) {
      const hex = normalizeHex(text);
      if (hex && hex !== effective) onChange(color, hex);
    }
  };

  // On blur or Enter, accept a short #RGB code too; otherwise go back to the applied color.
  const commit = () => {
    const hex = normalizeHex(draft);
    if (hex) {
      if (hex !== effective) onChange(color, hex);
      setDraft(hex);
    } else {
      setDraft(effective);
    }
    setError(false);
  };

  return (
    <Grid container item alignItems="center" spacing={1} wrap="nowrap">
      <Grid item style={{ width: 72 }}>
        <Typography style={smallText}>{label}</Typography>
      </Grid>
      <Grid item>
        <input
          type="color"
          aria-label={`${label} row color picker`}
          data-testid={`color-picker-${color}`}
          value={effective}
          onChange={(e) => onChange(color, normalizeHex(e.target.value))}
          style={{ width: 44, height: 36, padding: 0, border: 'none', background: 'none', cursor: 'pointer' }}
        />
      </Grid>
      <Grid item xs>
        <TextField
          size="small"
          value={draft}
          onChange={handleText}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
          error={error}
          helperText={error ? 'Use #RGB or #RRGGBB' : ' '}
          inputProps={{
            'aria-label': `${label} row hex color`,
            'data-testid': `color-hex-${color}`,
            spellCheck: false,
            autoCapitalize: 'off',
            autoCorrect: 'off',
            style: { ...smallText, fontFamily: 'monospace' },
          }}
          FormHelperTextProps={{ style: { fontSize: 12, marginTop: 0 } }}
        />
      </Grid>
      <Grid item>
        <Button
          size="small"
          onClick={() => onReset(color)}
          disabled={!normalizeHex(value)}
          aria-label={`Reset ${label} row color`}
          style={smallText}
        >
          Reset
        </Button>
      </Grid>
    </Grid>
  );
}

/**
 * Google sign-in for syncing history and settings. Actions apply at once
 * (not on Save). Not shown when sign-in is unavailable.
 */
export function AccountSection({ account, onSignIn, onSignOut }) {
  if (!account || !account.available) {
    return null;
  }
  const { user, busy, error } = account;
  const signedIn = user && !user.isAnonymous;
  const name = signedIn ? (user.displayName || user.email || 'Signed in') : null;

  return (
    <Box data-testid="account-section" sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
      {signedIn ? (
        <>
          <Avatar
            src={user.photoURL || undefined}
            alt={name}
            imgProps={{ referrerPolicy: 'no-referrer' }}
            sx={{ width: 28, height: 28, fontSize: 14 }}
          >
            {name.charAt(0).toUpperCase()}
          </Avatar>
          <Typography sx={{ fontSize: 16, flexGrow: 1, minWidth: 0 }} noWrap>
            {name}
            <Typography component="span" sx={{ fontSize: 13, color: 'text.secondary', ml: 1 }}>
              History and settings sync
            </Typography>
          </Typography>
          <Button size="small" onClick={onSignOut} style={smallText}>
            Sign out
          </Button>
        </>
      ) : (
        <>
          <Button
            variant="outlined"
            size="small"
            onClick={onSignIn}
            disabled={busy}
            style={smallText}
          >
            {busy ? 'Signing in…' : 'Sign in with Google'}
          </Button>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Sync history and settings across devices
          </Typography>
        </>
      )}
      {error && (
        <Typography role="alert" sx={{ fontSize: 13, color: 'error.main', width: '100%' }}>
          {error}
        </Typography>
      )}
    </Box>
  );
}

const SettingsDialog = ({ open, onClose, settings, onSettingsChange, account, onSignIn, onSignOut }) => {
  // Edits are kept in a draft and only applied when the user taps Save.
  const [draft, setDraft] = useState(settings);

  // Start each visit from the saved settings, discarding any unsaved edits.
  useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);

  const rowColors = { ...defaultRowColors, ...(draft.rowColors || {}) };
  const hasCustomColors = ROW_COLORS.some((c) => normalizeHex(rowColors[c]));
  const isDirty = JSON.stringify(draft) !== JSON.stringify(settings);

  const handleToggle = (event) => {
    const { name, checked } = event.target;
    setDraft((d) => ({ ...d, [name]: checked }));
  };

  const setRowColor = (color, hex) => {
    if (!hex) return;
    setDraft((d) => ({ ...d, rowColors: { ...defaultRowColors, ...(d.rowColors || {}), [color]: hex } }));
  };

  const resetRowColor = (color) => {
    setDraft((d) => ({ ...d, rowColors: { ...defaultRowColors, ...(d.rowColors || {}), [color]: null } }));
  };

  const resetAllColors = () => {
    setDraft((d) => ({ ...d, rowColors: { ...defaultRowColors } }));
  };

  const handleSave = () => {
    onSettingsChange(draft);
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} scroll="paper">
      <DialogTitle>Settings</DialogTitle>
      <DialogContent dividers>
        <Grid container direction="column" spacing={2}>
          {account && account.available && (
            <>
              <Grid item>
                <AccountSection account={account} onSignIn={onSignIn} onSignOut={onSignOut} />
              </Grid>
              <Grid item>
                <Divider />
              </Grid>
            </>
          )}
          <Grid item>
            <FormControlLabel
              control={
                <Switch
                  checked={draft.is67RuleEnabled}
                  onChange={handleToggle}
                  name="is67RuleEnabled"
                  color="primary"
                />
              }
              label='Enable "6-7" Rule'
            />
          </Grid>
          <Grid item>
            <p>Allows taking 8 any time you have also taken 6 and 7 on a single turn.</p>
          </Grid>
          <Grid item>
            <Divider />
          </Grid>
          <Grid item>
            <Typography variant="h6" style={{ fontSize: 20 }}>Row colors</Typography>
            <Typography style={{ fontSize: 14, color: '#666' }}>
              Pick a color or type a hex code (#RGB or #RRGGBB).
            </Typography>
          </Grid>
          <Grid container item direction="column" spacing={1}>
            {ROW_COLORS.map((color) => (
              <RowColorField
                key={color}
                color={color}
                value={rowColors[color]}
                onChange={setRowColor}
                onReset={resetRowColor}
              />
            ))}
          </Grid>
          <Grid item>
            <Button
              variant="outlined"
              size="small"
              onClick={resetAllColors}
              disabled={!hasCustomColors}
              style={smallText}
            >
              Reset all colors
            </Button>
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="primary">
          Cancel
        </Button>
        <Button onClick={handleSave} color="primary" variant="contained" disabled={!isDirty}>
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default React.memo(SettingsDialog);
