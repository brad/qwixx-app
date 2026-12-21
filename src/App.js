import React, { Component, Suspense } from 'react';
import cloneDeep from 'lodash.clonedeep';
import { Grid, Dialog, DialogActions, DialogContent, Button } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { withStyles } from '@mui/styles';
import PortraitMode from './components/PortraitMode';
import ScoreCard, { cardTotal } from './components/ScoreCard';
import { EndGameDialog, ResetDialog, HistoryDialog, HistoryViewDialog, SettingsDialog } from './components/dialogs';
import { loadSettings, saveSettings } from './settings';
import { loadHistory, saveHistory, newGameId } from './history';
import { cloudAvailable, startCloud } from './firebase';
import { buildTheme, buildDialogTheme } from './colors';
import MemeDisplay from './components/MemeDisplay';
import RoomPlayers from './components/RoomPlayers';
import DiceTray from './components/DiceTray';
import {
  ROW_COLORS,
  compactCard,
  strikeCount,
  cardLocks,
  reconcileLocks,
  lockWrite,
  gameOverReason,
  roomCodeFromUrl,
  loadRoomMembership,
  saveRoomMembership,
  roomErrorMessage,
  cleanName,
  nextHost,
  nextTurn,
  activeTurn,
  turnAfterLeaving,
} from './rooms/logic';
import {
  blankTurn,
  turnKey,
  advanceTurn,
  currentRoll,
  legalMoves,
  highlightMap,
  lockedRows,
  gateMark,
  gateStrike,
  needsStrikePrompt,
  recordMark,
  recordAuto,
  recordStrike,
} from './rooms/turn';
import sixSevenSound from './assets/six-seven.wav';

// The room dialog (and its QR code library) loads only when it is opened.
const RoomDialog = React.lazy(() => import(/* webpackChunkName: "room" */ './components/dialogs/RoomDialog'));

const scoring = [0, 1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 66, 78];
const styles = (theme) => ({
  cardSubTitle: {
    color: theme.palette.grey.main,
    display: 'inline-block',
    fontWeight: 'bold',
    flexGrow: 1,
  },
  disclaimer: {
    textAlign: 'center',
    margin: `${theme.spacing(2)} auto`,
    fontSize: 14,
  },
  row: {
    height: '20%',
  },
  game: {
    backgroundColor: '#282c34',
    height: '100vh',
    paddingBottom: `env(safe-area-inset-bottom)`,
  },
});

const diceIndex = { red: 2, yellow: 3, green: 4, blue: 5 };

const toastStyle = {
  position: 'fixed',
  left: '50%',
  bottom: '24vh',
  transform: 'translateX(-50%)',
  zIndex: 70,
  padding: '6px 14px',
  borderRadius: 16,
  background: 'rgba(20, 22, 28, 0.9)',
  color: 'white',
  fontFamily: 'sans-serif',
  fontSize: 15,
  pointerEvents: 'none',
  whiteSpace: 'nowrap',
};
const blankState = {
  moves: [],
  blue: [
    new Array(12).fill(false),
    [false, false, false, false, false, false, false, false, false, false, true, false]
  ],
  blueScore: 0,
  disabledDice: new Array(6).fill(false),
  endGameDialogOpen: false,
  resetDialogOpen: false,
  historyDialogOpen: false,
  settingsDialogOpen: false,
  green: [
    new Array(12).fill(false),
    [false, false, false, false, false, false, false, false, false, false, true, false]
  ],
  greenScore: 0,
  red: [
    new Array(12).fill(false),
    [false, false, false, false, false, false, false, false, false, false, true, false]
  ],
  redScore: 0,
  strikes: new Array(4).fill(false),
  strikesScore: 0,
  yellow: [
    new Array(12).fill(false),
    [false, false, false, false, false, false, false, false, false, false, true, false]
  ],
  yellowScore: 0,
}


// The parts of the state that make up the game in progress. Dialogs, the
// meme, the viewed history entry, orientation and settings are never saved.
const GAME_KEYS = [
  'moves', 'disabledDice', 'strikes', 'strikesScore',
  'red', 'redScore', 'yellow', 'yellowScore',
  'green', 'greenScore', 'blue', 'blueScore',
];

const pickGame = (state) => GAME_KEYS.reduce((game, key) => {
  if (state[key] !== undefined) {
    game[key] = state[key];
  }
  return game;
}, {});

/** The saved game, or null. Only game keys are taken from storage. */
const loadGame = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('QwixxState') || 'null');
    return saved && typeof saved === 'object' ? pickGame(saved) : null;
  } catch (e) {
    return null;
  }
};

const TURN_KEY = 'QwixxTurn';
const TOAST_MS = 1600;

/** This player's record of the current room turn ({ code, turn }), or null. */
const loadTurn = (code) => {
  try {
    const saved = JSON.parse(localStorage.getItem(TURN_KEY) || 'null');
    if (saved && saved.code === code && saved.turn && Array.isArray(saved.turn.marks)
      && Array.isArray(saved.turn.auto) && typeof saved.turn.key === 'string') {
      return { ...blankTurn(), ...saved.turn };
    }
  } catch (e) {
    // fall through
  }
  return null;
};

const LAST = 10; // index of the last number (12 on red/yellow, 2 on green/blue)
const LOCK = 11; // index of the lock

/** Score and disabled squares for a row's marks. */
const rowState = (marks) => {
  // The lock only counts as a mark when the last number is crossed.
  const numMarks = marks.filter(value => value).length - (marks[LOCK] && !marks[LAST] ? 1 : 0);
  const lastMarked = marks.lastIndexOf(true);
  const disabled = marks.map((element, i) => (i === LAST && numMarks < 5) || i < lastMarked);
  // Last number crossed with its lock: keep it tappable so it can be undone.
  if (marks[LAST] && marks[LOCK]) {
    disabled[LAST] = false;
  }
  return { score: scoring[numMarks], disabled };
};

class QuixxScoreCard extends Component {
  state = {
    ...cloneDeep(blankState),
    settings: loadSettings(),
    lastClick: null,
    showMeme: false,
    isPortrait: false, // Assume landscape initially to prevent flash
    // History entry shown in the read-only view (a parsed copy, never written back)
    viewedGame: null,
    // Google sign-in and sync. Hidden when Firebase is not configured.
    account: { available: cloudAvailable(), user: null, busy: false, error: null },
    // Bumped when the cloud sync rewrites the history, so it is shown again.
    historyRev: 0,
    // Game room: null when playing solo, else
    // { code, uid, isHost, data (room doc), players, recorded, error }
    room: null,
    roomDialogOpen: false,
    roomBusy: false,
    roomError: null,
    roomInitialCode: '',
    // Room turn rules: what I crossed this turn, the dice tray, feedback.
    turn: blankTurn(),
    trayOpen: false,
    shake: null,
    turnToast: null,
    strikePromptOpen: false,
  };

  componentDidMount() {
    const handleOrientationChange = () => {
      const isPortrait = window.matchMedia('(orientation: portrait)').matches;
      // In some iOS PWA cases, matchMedia might be unreliable,
      // so we also check window dimensions as a fallback.
      const isPortraitFallback = window.innerHeight > window.innerWidth;
      this.setState({ isPortrait: isPortrait || isPortraitFallback });
    };

    // A timeout is used to work around an iOS orientation bug on initial load
    const orientationCheckTimeout = setTimeout(handleOrientationChange, 100);

    const portraitMediaQuery = window.matchMedia('(orientation: portrait)');

    // Modern way to listen for orientation changes
    if (portraitMediaQuery.addEventListener) {
      portraitMediaQuery.addEventListener('change', handleOrientationChange);
    } else {
      // Fallback for older browsers
      portraitMediaQuery.addListener(handleOrientationChange);
    }

    window.addEventListener('resize', handleOrientationChange);
    window.addEventListener('orientationchange', handleOrientationChange);

    this.removeOrientationListener = () => {
      if (portraitMediaQuery.removeEventListener) {
        portraitMediaQuery.removeEventListener('change', handleOrientationChange);
      } else {
        portraitMediaQuery.removeListener(handleOrientationChange);
      }
      window.removeEventListener('resize', handleOrientationChange);
      window.removeEventListener('orientationchange', handleOrientationChange);
      clearTimeout(orientationCheckTimeout);
    };

    // If there is a saved game, reload it. It is kept in storage (not removed)
    // so a game survives the app being killed again before the next change.
    const savedState = loadGame();
    if (savedState) {
      this.setState(savedState);
    }

    // Save the game whenever the app is hidden or closed. Mobile browsers may
    // kill a backgrounded app without firing pagehide, so visibilitychange
    // (hidden) is the reliable one; componentDidUpdate also saves every change.
    this.handlePageHide = () => {
      this.saveGame(true);
      this.flushRoom();
    };
    this.handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        this.saveGame(true);
        this.flushRoom();
      } else {
        this.retryRoom();
      }
    };
    window.addEventListener('pagehide', this.handlePageHide);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    this.handleOnline = () => this.retryRoom();
    window.addEventListener('online', this.handleOnline);

    // A join link (?room=CODE) opens the join form; a room this device was in
    // is rejoined once sign-in is ready.
    this.membership = loadRoomMembership();
    const linkCode = roomCodeFromUrl();
    if (linkCode) {
      this.clearRoomFromUrl();
      if (!this.membership || this.membership.code !== linkCode) {
        this.setState({ roomDialogOpen: true, roomInitialCode: linkCode });
      }
    }

    this.startCloud();
  }

  /** Loads sign-in and sync (a separate chunk) when Firebase is configured. */
  startCloud = () => {
    if (!this.state.account.available) {
      return;
    }
    startCloud({
      getLocalHistory: loadHistory,
      setLocalHistory: (history) => {
        if (JSON.stringify(history) !== JSON.stringify(loadHistory())) {
          saveHistory(history);
          this.safeSetState(({ historyRev }) => ({ historyRev: historyRev + 1 }));
        }
      },
      getSettings: () => this.state.settings,
      applySettings: (settings) => {
        saveSettings(settings);
        this.safeSetState({ settings });
      },
      onUser: (user) => this.setAccount({ user, busy: false }),
      onError: (error) => this.setAccount({ error, busy: false }),
    }).then((cloud) => {
      if (this.unmounted) {
        if (cloud) cloud.stop();
        return;
      }
      this.cloud = cloud;
      if (!cloud) {
        this.setAccount({ available: false });
        return;
      }
      if (cloud.rooms && cloud.rooms.setErrorHandler) {
        cloud.rooms.setErrorHandler(this.handleRoomError);
      }
      if (this.membership) {
        this.rejoinRoom();
      }
    });
  }

  safeSetState = (update) => {
    if (!this.unmounted) {
      this.setState(update);
    }
  }

  setAccount = (changes) => {
    this.safeSetState(({ account }) => ({ account: { ...account, ...changes } }));
  }

  /**
   * In a room, signing in or out changes who this player is: their entry is
   * removed first and the room is rejoined as the new user afterwards.
   */
  leaveRoomEntry = () => {
    const { room } = this.state;
    if (!room || !room.uid || !this.cloud || !this.cloud.rooms) return Promise.resolve();
    this.stopWatchingRoom();
    return this.cloud.rooms.leave(room.code, room.uid, this.hostAfterMe(room), this.turnAfterMe(room))
      .catch((error) => console.error('Could not leave the room:', error));
  }

  rejoinAfterAccountChange = () => {
    if (this.membership && this.state.room) {
      this.rejoinRoom();
    }
  }

  handleSignIn = () => {
    if (!this.cloud) return;
    this.setAccount({ busy: true, error: null });
    this.leaveRoomEntry()
      .then(() => this.cloud.signInWithGoogle())
      .then(() => this.setAccount({ busy: false }))
      .catch((error) => this.setAccount({ busy: false, error: (error && (error.code || error.message)) || 'Sign-in failed' }))
      .then(this.rejoinAfterAccountChange);
  }

  handleSignOut = () => {
    if (!this.cloud) return;
    this.setAccount({ error: null });
    this.leaveRoomEntry()
      .then(() => this.cloud.signOut())
      .catch((error) => this.setAccount({ error: (error && error.code) || 'Sign-out failed' }))
      .then(this.rejoinAfterAccountChange);
  }

  componentDidUpdate() {
    this.saveGame();
    this.syncToRoom();
    this.syncTurn();
  }

  // ---- Room turns: dice, legal moves and the one-mark / two-mark rules

  /**
   * Where the room's turn stands for this player: { active (a room game in
   * progress), turnUid, isRoller, roll (sent this turn, or null), moves }.
   */
  turnContext = (state = this.state) => {
    const { room } = state;
    const active = !!(room && room.uid && room.data && room.data.status !== 'ended');
    if (!active) {
      return { active: false, turnUid: null, isRoller: false, roll: null, moves: { white: {}, color: {} } };
    }
    const turnUid = activeTurn(room.data, room.players);
    const roll = currentRoll(room.data, turnUid);
    const isRoller = !!turnUid && turnUid === room.uid;
    const moves = legalMoves({ card: state, roll, roomLocks: room.data.locks, isRoller, turn: state.turn });
    return { active, turnUid, isRoller, roll, moves };
  }

  /** Starts a fresh turn record when the dice move on or a new roll comes in. */
  syncTurn = () => {
    const { room, turn } = this.state;
    if (!room || !room.data) return;
    const { active, turnUid, isRoller, roll } = this.turnContext();
    const key = active ? turnKey(room.data.round, turnUid, roll) : '';
    const next = advanceTurn(turn, key);
    if (next !== turn) {
      this.setState({ turn: next });
      this.saveTurn(next);
    }
    // The tray opens by itself once at the start of my roll (with others in the room).
    const trayKey = `${room.code}|${room.data.round || 0}|${turnUid}`;
    if (active && isRoller && !roll && room.players.length > 1 && this.trayShownFor !== trayKey) {
      this.trayShownFor = trayKey;
      this.setState({ trayOpen: true });
    }
  }

  saveTurn = (turn) => {
    const { room } = this.state;
    try {
      if (room) localStorage.setItem(TURN_KEY, JSON.stringify({ code: room.code, turn }));
    } catch (e) {
      // A reload mid-turn just starts the turn record over.
    }
  }

  setTurnRecord = (update) => {
    this.setState(({ turn }) => {
      const next = update(turn);
      this.saveTurn(next);
      return { turn: next };
    });
  }

  /** Gentle feedback for a tap the turn rules don't allow. */
  blockTap = (reason, square = null) => {
    const at = Date.now();
    this.setState({ turnToast: { text: reason, at }, shake: square ? { ...square, at } : null });
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.safeSetState({ turnToast: null, shake: null }), TOAST_MS);
  }

  handleSendRoll = (dice) => {
    const { room } = this.state;
    const { active, turnUid, isRoller } = this.turnContext();
    this.setState({ trayOpen: false });
    if (!active || (!isRoller && !room.isHost) || !turnUid || !this.cloud || !this.cloud.rooms) return;
    this.cloud.rooms.setRoll(room.code, turnUid, dice).catch(this.handleRoomError);
  }

  handleStrikePromptYes = () => {
    this.setState({ strikePromptOpen: false });
    const index = this.state.strikes.findIndex((s) => !s);
    if (index >= 0) this.handleClickStrikes(index);
    this.passTurn();
  }

  /** Writes the game (never dialogs or other transient UI) to storage when it changed. */
  saveGame = (force = false) => {
    const json = JSON.stringify(pickGame(this.state));
    if (force || json !== this.lastSavedGame) {
      this.lastSavedGame = json;
      try {
        localStorage.setItem('QwixxState', json);
      } catch (e) {
        console.error('Failed to save game:', e);
      }
    }
  }

  componentWillUnmount() {
    this.unmounted = true;
    clearTimeout(this.toastTimer);
    this.stopWatchingRoom();
    window.removeEventListener('online', this.handleOnline);
    if (this.cloud) {
      this.cloud.stop();
    }
    if (this.removeOrientationListener) {
      this.removeOrientationListener();
    }
    window.removeEventListener('pagehide', this.handlePageHide);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
  }
  
  /**
   * Handles clicks for the colored number rows
   * @param {String} color The color of the row
   * @param {Number} index The index of the clicked square
   * @param {Boolean} isLock Whether or not the square clicked is a lock
  */
  handleClick = (color, index, isLock, isUndo = false) => {
    const { disabledDice, moves, lastClick } = this.state;
    const settings = this.effectiveSettings();
    const now = Date.now();
    const [marks, disabled] = this.state[color];
    const isMarking = !marks[index];
    const dieIndex = diceIndex[color];

    // In a room, once the dice are in: only the marks this roll allows.
    const ctx = this.turnContext();
    const gate = gateMark(color, index, {
      inRoom: ctx.active,
      rollActive: !!ctx.roll,
      isRoller: ctx.isRoller,
      turn: this.state.turn,
      moves: ctx.moves,
      marked: !isMarking,
      isLock,
    });
    if (!gate.ok) {
      this.blockTap(gate.reason, { color, index });
      return;
    }

    // if disabled do nothing. Undo may take back a mark left of a later one
    // (the 6-7 rule's 8 on green/blue) unless the row is locked.
    if (disabled[index] && !(isUndo && !isMarking && !marks[LOCK])) {
      return;
    }

    // 6-7 rule check: decide now, apply after this square is marked
    let autoEightIndex = null;
    if (settings.is67RuleEnabled && !isLock && isMarking) {
      const isAscending = ['red', 'yellow'].includes(color);
      const sixIndex = isAscending ? 4 : 6;
      const sevenIndex = 5; // Same for both
      const eightIndex = isAscending ? 6 : 4;

      if ((index === sixIndex || index === sevenIndex) && lastClick) {
        const timeDiff = now - lastClick.timestamp;
        const otherIndex = index === sixIndex ? sevenIndex : sixIndex;

        if (lastClick.color === color && lastClick.index === otherIndex && timeDiff < 2000) {
          // Rule triggered!
          autoEightIndex = eightIndex;
        }
      }
    }

    // Undo history: a new mark goes on top; removing a mark (tap or undo)
    // takes that mark out of the history so undo never puts it back.
    if (!isLock) {
      if (isMarking) {
        moves.unshift([color, index]);
      } else {
        const at = moves.findIndex(([c, i]) => c === color && i === index);
        if (at !== -1) {
          moves.splice(at, 1);
        }
      }
    }

    // A lock tap toggles the lock and the die together when they agree
    // (another player locked the row, or it is being unlocked).
    if (isLock && marks[index] === disabledDice[dieIndex]) {
      disabledDice[dieIndex] = !disabledDice[dieIndex];
    }

    // mark the square
    marks[index] = !marks[index];

    // Crossing the last number locks the row too (it can only be tapped once
    // the row has 5 X's); taking it back unlocks the row again.
    if (!isLock && index === LAST) {
      marks[LOCK] = isMarking;
      disabledDice[dieIndex] = isMarking;
    }

    this.updateRow(color, marks);

    if (ctx.active && !isLock) {
      this.setTurnRecord((turn) => recordMark(turn, color, index, gate.step, isMarking));
    }

    if (autoEightIndex !== null) {
      this.trigger67Rule(color, autoEightIndex);
    }

    // If two rows have become locked, end the game
    const lockedRows = ['red', 'yellow', 'green', 'blue']
      .filter((c) => this.state[c][0][LOCK]).length;
    if (lockedRows > 1) {
      this.setState({endGameDialogOpen: true});
    }

    if (!isLock && isMarking) {
      this.setState({ lastClick: { color, index, timestamp: now } });
    }
  }

  /** Stores a row's marks with its recomputed score and disabled squares. */
  updateRow = (color, marks) => {
    const { score, disabled } = rowState(marks);
    this.setState({
      moves: this.state.moves,
      disabledDice: this.state.disabledDice,
      [color]: [marks, disabled],
      [`${color}Score`]: score,
    });
  }

  trigger67Rule = (color, eightIndex) => {
    this.setState({ showMeme: true });

    // Play sound
    try {
      const audio = new Audio(sixSevenSound);
      audio.play().catch(error => console.error("Audio playback failed:", error));
    } catch (error) {
      console.error("Failed to play audio:", error);
    }

    setTimeout(() => {
      this.setState({ showMeme: false });
    }, 3000);

    this.handleAutoCheck(color, eightIndex);
  }

  /** Marks the 8 for the 6-7 rule and puts it on top of the undo history. */
  handleAutoCheck = (color, index) => {
    const [marks] = this.state[color];
    if (marks[index]) {
      return;
    }
    marks[index] = true;
    this.state.moves.unshift([color, index]);
    this.updateRow(color, marks);
    // Never counts against the turn's marks, but can be undone this turn.
    if (this.turnContext().active) {
      this.setTurnRecord((turn) => recordAuto(turn, color, index));
    }
  }

  handleClickUndo = () => {
    const moves = this.state.moves;
    if (moves.length > 0) {
      this.handleClick(moves[0][0], moves[0][1], false, true);
    }
  }

  /**
   * Handles clicks for the strike row 
   * @param {Number} index The index of the Strike that was clicked
   */
  handleClickStrikes = (index) => {
    const marks = this.state.strikes;

    // In a room only the roller takes a strike (and not after crossing a number).
    const ctx = this.turnContext();
    const gate = gateStrike(index, {
      inRoom: ctx.active,
      hasTurn: !!ctx.turnUid,
      rollActive: !!ctx.roll,
      isRoller: ctx.isRoller,
      turn: this.state.turn,
      marked: !!marks[index],
    });
    if (!gate.ok) {
      this.blockTap(gate.reason);
      return;
    }
    if (ctx.active) {
      const marking = !marks[index];
      this.setTurnRecord((turn) => recordStrike(turn, index, marking));
    }

    // mark the square
    marks[index] = !marks[index];

    // calculate new score
    const score = marks.filter(value => value).length * 5;

    this.setState({
      strikes: marks,
      strikesScore: score,
    });

    // If all strikes have been used, end the game
    if (marks.reduce((a, b) => a + b, 0) === 4) {
      this.setState({endGameDialogOpen: true});
    }
  }

  handleReset = () => {
    this.setState(cloneDeep(blankState));
  }

  /** Theme with the user's custom row colors, rebuilt only when they change. */
  getTheme = (rowColors) => {
    const key = JSON.stringify(rowColors || {});
    if (this.themeKey !== key) {
      this.themeKey = key;
      this.theme = buildTheme(rowColors);
      this.dialogTheme = buildDialogTheme(rowColors);
    }
    return this.theme;
  };

  /** Same colors as the board theme, but normal-sized text for dialogs. */
  getDialogTheme = (rowColors) => {
    this.getTheme(rowColors);
    return this.dialogTheme;
  };

  handleSettingsChange = (settings) => {
    this.setState({ settings });
    saveSettings(settings);
    if (this.cloud) {
      this.cloud.saveSettings(settings);
    }
  };

  handleDelete = (i) => {
    // TODO: Use proper dialog
    if (window.confirm('Are you sure you want to delete the record?'))
    {
      var history = this.getQwixxHistory().reverse();
      const [removed] = history.splice(i, 1);
      this.setQwixxHistory(history.reverse());
      if (removed && this.cloud) {
        this.cloud.deleteGame(removed.id);
      }
      // Cause the dialog to refresh
      this.setState({historyDialogOpen: true});
    }
  }

  /**
   * Opens the read-only view of a past game.
   * @param {Number} i Index in the history as shown (newest first)
   */
  handleView = (i) => {
    const history = this.getQwixxHistory().reverse();
    this.setState({ viewedGame: history[i] || null });
  }

  /** Finished games, oldest first, each with an id. */
  getQwixxHistory = () => loadHistory();
  setQwixxHistory = (history) => saveHistory(history);

  // ---- Game rooms

  /** Settings in effect: in a room, the host's house rules apply. */
  effectiveSettings = () => {
    const { settings, room } = this.state;
    if (room && room.data && room.data.settings) {
      return { ...settings, is67RuleEnabled: !!room.data.settings.is67RuleEnabled };
    }
    return settings;
  }

  clearRoomFromUrl = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('room');
      window.history.replaceState(window.history.state, '', url.toString());
    } catch (e) {
      // Leaving ?room= in the address bar is harmless.
    }
  }

  defaultRoomName = () => {
    if (this.membership && this.membership.name) return this.membership.name;
    const { user } = this.state.account;
    return user && !user.isAnonymous && user.displayName ? cleanName(user.displayName) : '';
  }

  /** What this player shares with the room. */
  playerSnapshot = (state = this.state) => ({
    score: cardTotal(state),
    strikes: strikeCount(state),
    card: compactCard(state),
    round: (this.membership && this.membership.round) || 0,
  });

  setMembership = (membership) => {
    this.membership = membership;
    saveRoomMembership(membership);
  }

  handleRoomError = (error) => {
    console.error('Room error:', error);
    // A card write that was on its way when the host removed this player.
    if (!this.state.room && this.removedFromRoom) return;
    const message = roomErrorMessage(error);
    this.safeSetState(({ room }) => (room ? { room: { ...room, error: message } } : { roomError: message }));
  }

  /** A fresh card for a new room game (dialogs closed). */
  resetCardForRoom = () => {
    this.setState({ ...cloneDeep(blankState) });
  }

  handleCreateRoom = (name) => {
    const rooms = this.cloud && this.cloud.rooms;
    if (!rooms) return;
    this.setState({ roomBusy: true, roomError: null });
    this.resetCardForRoom();
    const blank = { ...cloneDeep(blankState) };
    rooms.create({ name, settings: this.state.settings, player: this.playerSnapshot(blank) })
      .then(({ code, uid }) => this.enterRoom({ code, uid, name, round: 0 }))
      .catch((error) => {
        console.error('Could not create a room:', error);
        this.safeSetState({ roomBusy: false, roomError: roomErrorMessage(error) });
      });
  }

  handleJoinRoom = (code, name) => {
    const rooms = this.cloud && this.cloud.rooms;
    if (!rooms) return;
    this.setState({ roomBusy: true, roomError: null });
    this.resetCardForRoom();
    const blank = { ...cloneDeep(blankState) };
    rooms.join(code, { name, player: this.playerSnapshot(blank) })
      .then(({ uid, room }) => this.enterRoom({ code, uid, name, round: room.round || 0 }))
      .catch((error) => {
        console.error('Could not join the room:', error);
        this.safeSetState({ roomBusy: false, roomError: roomErrorMessage(error) });
      });
  }

  /** Back into the room this device was in (reload, phone woke up). */
  rejoinRoom = () => {
    const rooms = this.cloud && this.cloud.rooms;
    const membership = this.membership;
    if (!rooms || !membership || this.rejoining) return;
    this.rejoining = true;
    rooms.join(membership.code, { name: membership.name || 'Player', player: this.playerSnapshot() })
      .then(({ uid, room }) => {
        this.rejoining = false;
        const round = room.round || 0;
        if (membership.round !== null && membership.round !== round) {
          this.resetCardForRoom();
        }
        this.enterRoom({ ...membership, uid, round }, true);
      })
      .catch((error) => {
        this.rejoining = false;
        console.error('Could not rejoin the room:', error);
        if (error && (error.code === 'room/not-found' || error.code === 'permission-denied')) {
          // The room is gone or rooms are unavailable: play solo.
          this.setMembership(null);
          this.safeSetState({ room: null, roomError: roomErrorMessage(error) });
        } else {
          // Probably offline: show the room as reconnecting and try again later.
          this.safeSetState({
            room: { code: membership.code, uid: null, isHost: false, data: null, players: [], recorded: false, error: roomErrorMessage(error) },
          });
        }
      });
  }

  retryRoom = () => {
    const { room } = this.state;
    if (this.membership && room && !room.data && !this.rejoining) {
      this.rejoinRoom();
    }
  }

  enterRoom = ({ code, uid, name, round }, rejoin = false) => {
    if (this.unmounted) return;
    const previous = this.membership && this.membership.code === code ? this.membership : null;
    this.setMembership({
      code,
      name,
      round,
      recordedRound: previous ? previous.recordedRound : null,
    });
    this.lastSharedPlayer = null;
    this.seenSelfInRoom = false;
    this.removedFromRoom = false;
    this.prevLocks = cardLocks(this.state);
    this.endShownRound = null;
    this.setState({
      turn: loadTurn(code) || blankTurn(),
      trayOpen: false,
      roomBusy: false,
      roomError: null,
      roomDialogOpen: rejoin ? this.state.roomDialogOpen : true,
      room: { code, uid, isHost: false, data: null, players: [], recorded: this.membership.recordedRound === round, error: null },
    });
    this.watchRoom(code);
  }

  watchRoom = (code) => {
    this.stopWatchingRoom();
    this.unwatchRoom = this.cloud.rooms.watch(code, {
      onRoom: (data) => this.handleRoomSnapshot(code, data),
      onPlayers: (players) => this.handlePlayersSnapshot(code, players),
      onError: this.handleRoomError,
    });
  }

  stopWatchingRoom = () => {
    if (this.unwatchRoom) {
      this.unwatchRoom();
      this.unwatchRoom = null;
    }
  }

  /** Who takes over as host when I leave, or null when I'm not the host. */
  hostAfterMe = (room) => (room && room.isHost ? nextHost(room.players, room.uid) : null);

  /** The turn write when I leave holding the dice ({ turnUid }), else null. */
  turnAfterMe = (room) => (room && room.data ? turnAfterLeaving(room.data, room.players, room.uid) : null);

  /** The active player passes the dice on; the host may too (someone wandered off). */
  handlePassTurn = () => {
    const { room } = this.state;
    if (!room || !room.data) return;
    const { roll, isRoller } = this.turnContext();
    // The roller crossed nothing for this roll: that's a strike.
    if (isRoller && needsStrikePrompt({ rollActive: !!roll, isRoller, turn: this.state.turn })) {
      this.setState({ strikePromptOpen: true });
      return;
    }
    this.passTurn();
  }

  passTurn = () => {
    const { room } = this.state;
    if (!room || !room.data || !this.cloud || !this.cloud.rooms) return;
    const current = activeTurn(room.data, room.players);
    if (current !== room.uid && !room.isHost) return;
    const next = nextTurn(room.players, current);
    if (!next || next === room.data.turnUid) return;
    this.cloud.rooms.setTurn(room.code, next).catch(this.handleRoomError);
  }

  /** Host only: removes another player (the dice pass on if they held them). */
  handleRemovePlayer = (uid) => {
    const { room } = this.state;
    if (!room || !room.isHost || !room.data || !uid || uid === room.uid || !this.cloud || !this.cloud.rooms) return;
    const turn = turnAfterLeaving(room.data, room.players, uid);
    this.cloud.rooms.removePlayer(room.code, uid, turn).catch(this.handleRoomError);
  }

  /** The host removed me: back to solo, and a reload won't rejoin. */
  handleRemovedFromRoom = () => {
    this.stopWatchingRoom();
    if (this.cloud && this.cloud.rooms) this.cloud.rooms.cancel();
    this.removedFromRoom = true;
    this.setMembership(null);
    this.setState({
      room: null,
      roomDialogOpen: true,
      roomError: 'The host removed you from the room.',
      turn: blankTurn(),
      trayOpen: false,
    });
  }

  /** Host only: hands the room to another player. */
  handleMakeHost = (uid) => {
    const { room } = this.state;
    if (!room || !room.isHost || !uid || uid === room.uid || !this.cloud || !this.cloud.rooms) return;
    this.cloud.rooms.makeHost(room.code, uid)
      .catch((error) => console.warn('Could not hand the room over:', error));
  }

  flushRoom = () => {
    if (this.state.room && this.cloud && this.cloud.rooms) {
      this.cloud.rooms.flush().catch(this.handleRoomError);
    }
  }

  handleRoomSnapshot = (code, data) => {
    const { room } = this.state;
    if (!room || room.code !== code || this.unmounted) return;
    if (!data) {
      this.handleLeaveRoom();
      this.setState({ roomError: 'That room no longer exists.' });
      return;
    }
    const round = data.round || 0;
    const newRound = this.membership && this.membership.round !== round;
    if (newRound) {
      // Rematch: a fresh card for everyone, same room.
      this.setMembership({ ...this.membership, round });
      this.endShownRound = null;
      // The cleared locks came from the room: don't write them back.
      this.prevLocks = cardLocks(blankState);
      this.setState({ ...cloneDeep(blankState) });
    }
    this.setState(({ room: current }) => (current && current.code === code && this.membership ? {
      room: {
        ...current,
        data,
        isHost: data.hostUid === current.uid,
        recorded: this.membership.recordedRound === round,
        error: null,
      },
    } : null), () => {
      this.applyRoomLocks();
      this.checkRoomGameOver();
    });
  }

  handlePlayersSnapshot = (code, players) => {
    const { room } = this.state;
    if (!room || room.code !== code || this.unmounted) return;
    // My entry was there and now is gone: the host removed me. (Leaving
    // myself stops watching first, so it never gets here.)
    if (room.uid && players.some((p) => p.uid === room.uid)) {
      this.seenSelfInRoom = true;
    } else if (room.uid && this.seenSelfInRoom) {
      this.handleRemovedFromRoom();
      return;
    }
    this.setState(({ room: current }) => (current && current.code === code ? { room: { ...current, players } } : null), () => {
      this.checkRoomGameOver();
    });
  }

  /** Locks (or unlocks) rows on this card to match the room. */
  applyRoomLocks = () => {
    const { room } = this.state;
    if (!room || !room.data) return;
    const { apply, reassert } = reconcileLocks(room.data.locks, this.state);
    apply.forEach(({ color, locked }) => this.applyRoomLock(color, locked));
    reassert.forEach((color) => this.cloud.rooms.setLock(room.code, color, true).catch(this.handleRoomError));
    // Locks that came from the room are not written back.
    this.prevLocks = cardLocks(this.state);
  }

  /** The same change as tapping the lock after another player locked the row. */
  applyRoomLock = (color, locked) => {
    const [marks] = this.state[color];
    const { disabledDice } = this.state;
    marks[LOCK] = locked;
    disabledDice[diceIndex[color]] = locked;
    this.updateRow(color, marks);
  }

  checkRoomGameOver = () => {
    const { room } = this.state;
    if (!room || !room.data) return;
    const reason = gameOverReason(room.data, room.players);
    if (!reason) return;
    const round = room.data.round || 0;
    if (room.isHost && room.data.status !== 'ended') {
      this.cloud.rooms.end(room.code).catch(this.handleRoomError);
    }
    if (this.endShownRound !== round && !room.recorded) {
      this.endShownRound = round;
      this.setState({ endGameDialogOpen: true });
    }
  }

  /** Shares lock changes and this player's card with the room. */
  syncToRoom = () => {
    const { room } = this.state;
    if (!room || !room.data || !this.cloud || !this.cloud.rooms) return;
    const rooms = this.cloud.rooms;

    const locks = cardLocks(this.state);
    const previous = this.prevLocks || locks;
    this.prevLocks = locks;
    ROW_COLORS.forEach((color) => {
      if (locks[color] === previous[color]) return;
      const value = lockWrite(color, locks[color], room.data.locks, room.players, room.uid);
      if (value !== null) {
        rooms.setLock(room.code, color, value).catch(this.handleRoomError);
      }
    });

    const player = this.playerSnapshot();
    const json = JSON.stringify(player);
    if (json !== this.lastSharedPlayer) {
      this.lastSharedPlayer = json;
      rooms.updatePlayer(room.code, room.uid, this.membership.name, player);
    }
  }

  handleLeaveRoom = () => {
    const { room } = this.state;
    this.stopWatchingRoom();
    if (room && room.uid && this.cloud && this.cloud.rooms) {
      this.cloud.rooms.leave(room.code, room.uid, this.hostAfterMe(room), this.turnAfterMe(room))
        .catch((error) => console.error('Could not leave the room:', error));
    }
    this.setMembership(null);
    this.setState({ room: null, roomDialogOpen: false, roomError: null, turn: blankTurn(), trayOpen: false });
  }

  handleSetRoomRule = (is67RuleEnabled) => {
    const { room } = this.state;
    if (!room || !room.isHost) return;
    this.cloud.rooms.setSettings(room.code, { is67RuleEnabled }).catch(this.handleRoomError);
  }

  handleRematch = () => {
    const { room } = this.state;
    if (!room || !room.isHost || !room.data) return;
    // The host rolls first in the new game.
    this.cloud.rooms.rematch(room.code, room.data.round || 0, room.uid).catch(this.handleRoomError);
  }

  render() {
    const { classes } = this.props;
    // const theme = useTheme();
    // const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
    const {
      isPortrait,
      blueScore = 0,
      greenScore = 0,
      redScore = 0,
      strikesScore = 0,
      yellowScore = 0,
      endGameDialogOpen,
      resetDialogOpen,
      historyDialogOpen,
      settingsDialogOpen,
      settings,
      showMeme,
      viewedGame,
      account,
      room,
      roomDialogOpen,
    } = this.state;
    const roomsAvailable = account.available;
    // My own entry shows my live score, without waiting for the debounced write.
    const roomView = room && room.uid ? {
      ...room,
      players: [
        ...room.players.filter((p) => p.uid !== room.uid),
        {
          ...(room.players.find((p) => p.uid === room.uid) || {}),
          uid: room.uid,
          name: (this.membership && this.membership.name) || 'Player',
          score: cardTotal(this.state),
        },
      ],
    } : room;

    // Whose roll it is (a room's game only; nobody when the game is over).
    const turnUid = room && room.data && room.data.status !== 'ended'
      ? activeTurn(room.data, room.players) : null;
    const canPassTurn = !!(room && room.data && room.data.status !== 'ended'
      && (turnUid === room.uid || room.isHost) && room.players.length > 1);
    const turnCtx = this.turnContext();
    const highlights = turnCtx.roll ? highlightMap(turnCtx.moves) : null;
    const showTray = turnCtx.active && turnCtx.isRoller && this.state.trayOpen;

    if (isPortrait) {
      return <PortraitMode />;
    }

    const getTotalScore = () => cardTotal({ redScore, yellowScore, greenScore, blueScore, strikesScore });
  
    const handleLoss = (e) => handleRecordScore(e, false);
    const handleWin = (e) => handleRecordScore(e, true);

    const handleEndGame = () => {
      this.setState({endGameDialogOpen: true});
    };
    
    const handleRecordScore = (e, won) => {
      this.setState({endGameDialogOpen: false});
      const scores = this.getQwixxHistory();
      const {
        account: _account, historyRev: _historyRev, room: inRoom,
        roomDialogOpen: _rd, roomBusy: _rb, roomError: _re, roomInitialCode: _rc,
        turn: _turn, trayOpen: _to, shake: _sh, turnToast: _tt, strikePromptOpen: _sp,
        ...cardState
      } = this.state;
      const record = {
        'id': newGameId(),
        'date': (new Date()).toISOString(),
        'score': getTotalScore(),
        'won': won,
        'state': cloneDeep({ ...cardState, viewedGame: null }),
      };
      scores.push(record);
      // Always kept on the device; also saved to the account when signed in.
      this.setQwixxHistory(scores);
      if (this.cloud) {
        this.cloud.recordGame(record);
      }
      if (inRoom && inRoom.data) {
        // In a room the card stays until the host starts a rematch.
        const round = inRoom.data.round || 0;
        this.setMembership({ ...this.membership, recordedRound: round });
        this.setState(({ room }) => ({ room: room && { ...room, recorded: true } }));
        return;
      }
      this.handleReset();
    };

    return (
      <ThemeProvider theme={this.getTheme(settings.rowColors)}>
      <Grid
        className={classes.game}
        container
        direction="column"
        justifyContent="center"
        alignItems="center"
      >
        <ScoreCard
          card={this.state}
          rowClassName={classes.row}
          onClick={this.handleClick}
          onClickStrikes={this.handleClickStrikes}
          onClickUndo={this.handleClickUndo}
          onEndGame={handleEndGame}
          onReset={() => this.setState({resetDialogOpen: true})}
          onHistory={() => this.setState({historyDialogOpen: true})}
          onSettings={() => this.setState({settingsDialogOpen: true})}
          onRoom={roomsAvailable ? () => this.setState({ roomDialogOpen: true, roomError: null }) : null}
          inRoom={!!room}
          highlights={highlights}
          shake={this.state.shake}
        />

        {room && (
          <RoomPlayers
            code={room.code}
            players={roomView.players}
            myUid={room.uid}
            turnUid={turnUid}
            onPass={canPassTurn ? this.handlePassTurn : undefined}
            roll={turnCtx.roll}
            onDice={turnCtx.active && turnCtx.isRoller ? () => this.setState(({ trayOpen }) => ({ trayOpen: !trayOpen })) : undefined}
          />
        )}

        {showTray && (
          <DiceTray
            key={`${turnCtx.turnUid}|${turnCtx.roll ? turnCtx.roll.at : ''}`}
            locked={lockedRows(this.state, room.data.locks)}
            initial={turnCtx.roll}
            onSend={this.handleSendRoll}
            onClose={() => this.setState({ trayOpen: false })}
          />
        )}

        {this.state.turnToast && (
          <div className="qwixx-toast" role="status" data-testid="turn-toast" style={toastStyle}>
            {this.state.turnToast.text}
          </div>
        )}

        <ThemeProvider theme={this.getDialogTheme(settings.rowColors)}>
        <MemeDisplay open={showMeme} onClose={() => this.setState({ showMeme: false })} />

        <Dialog open={this.state.strikePromptOpen} onClose={() => this.setState({ strikePromptOpen: false })}>
          <DialogContent style={{ fontSize: 18 }} data-testid="strike-prompt">
            You crossed nothing this roll. Take a strike?
          </DialogContent>
          <DialogActions>
            <Button onClick={() => this.setState({ strikePromptOpen: false })}>Cancel</Button>
            <Button variant="contained" onClick={this.handleStrikePromptYes} data-testid="strike-prompt-yes">Yes</Button>
          </DialogActions>
        </Dialog>

        <SettingsDialog
          open={settingsDialogOpen}
          onClose={() => this.setState({settingsDialogOpen: false})}
          settings={settings}
          onSettingsChange={this.handleSettingsChange}
          account={account}
          onSignIn={this.handleSignIn}
          onSignOut={this.handleSignOut}
        />

        <EndGameDialog
          open={endGameDialogOpen}
          onClose={() => this.setState({endGameDialogOpen: false})}
          onLoss={handleLoss}
          onWin={handleWin}
          score={getTotalScore()}
          room={room && room.data ? { ...roomView, onRematch: this.handleRematch } : null}
        />

        {roomsAvailable && roomDialogOpen && (
          <Suspense fallback={null}>
            <RoomDialog
              open={roomDialogOpen}
              onClose={() => this.setState({ roomDialogOpen: false })}
              room={roomView}
              defaultName={this.defaultRoomName()}
              initialCode={this.state.roomInitialCode}
              busy={this.state.roomBusy}
              error={this.state.roomError}
              onCreate={this.handleCreateRoom}
              onJoin={this.handleJoinRoom}
              onSetRule={this.handleSetRoomRule}
              onRematch={this.handleRematch}
              onLeave={this.handleLeaveRoom}
              onMakeHost={this.handleMakeHost}
              onRemovePlayer={this.handleRemovePlayer}
            />
          </Suspense>
        )}

        <ResetDialog
          open={resetDialogOpen}
          onClose={() => this.setState({resetDialogOpen: false})}
          onReset={this.handleReset}
        />

        <HistoryDialog
          qwixxHistory={this.getQwixxHistory().reverse()}
          open={historyDialogOpen}
          onClose={() => this.setState({historyDialogOpen: false})}
          onViewHistory={this.handleView}
          onDeleteHistory={this.handleDelete}
        />

        <HistoryViewDialog
          open={!!viewedGame}
          game={viewedGame}
          boardTheme={this.getTheme(settings.rowColors)}
          onClose={() => this.setState({viewedGame: null})}
        />
        </ThemeProvider>
      </Grid>
      </ThemeProvider>
    );
  }
}

export default withStyles(styles)(React.memo(QuixxScoreCard));
