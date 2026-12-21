// Google sign-in and Firestore sync of finished games and settings.
//
// Data layout (see firestore.rules):
//   users/{uid}                 { settings: { is67RuleEnabled, rowColors }, updatedAt }
//   users/{uid}/games/{gameId}  { date, score, won, state (JSON string), updatedAt }
//
// localStorage stays the app's own copy: every game is always saved there, and
// while signed in it mirrors the merged Firestore list.
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInAnonymously,
  signOut,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { mergeHistory, toGameDoc, fromGameDoc } from '../history';
import { sanitizeRowColors, defaultSettings } from '../settings';
import { createRooms } from './rooms';

const SYNC_KEY = 'QwixxCloudSync';

// Popup errors that mean "this browser can't do popups": use a redirect instead.
const REDIRECT_ERRORS = [
  'auth/popup-blocked',
  'auth/operation-not-supported-in-environment',
  'auth/web-storage-unsupported',
];
// The user closed or replaced the popup: not an error.
const CANCELLED_ERRORS = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'];

/** Which local games are confirmed in Firestore, and deletes made while signed out. */
const loadBook = (uid) => {
  try {
    const book = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null');
    if (book && (uid === undefined || book.uid === uid)) {
      return { uid: book.uid, synced: book.synced || [], deleted: book.deleted || [] };
    }
  } catch (e) {
    // fall through
  }
  return { uid, synced: [], deleted: [] };
};

const saveBook = (book) => {
  try {
    localStorage.setItem(SYNC_KEY, JSON.stringify(book));
  } catch (e) {
    // Bookkeeping only; sync still works without it.
  }
};

const userSummary = (user) => (user ? {
  uid: user.uid,
  displayName: user.displayName || null,
  email: user.email || null,
  photoURL: user.photoURL || null,
  isAnonymous: Boolean(user.isAnonymous),
} : null);

/** Only the settings that sync, cleaned up. */
export const syncedSettings = (settings = {}) => ({
  is67RuleEnabled: typeof settings.is67RuleEnabled === 'boolean'
    ? settings.is67RuleEnabled
    : defaultSettings.is67RuleEnabled,
  rowColors: sanitizeRowColors(settings.rowColors),
});

const errorMessage = (error) => (error && (error.code || error.message)) || 'Something went wrong';

const openFirestore = (app) => {
  try {
    // Offline cache in IndexedDB, shared by open tabs. Firestore falls back to
    // memory itself when IndexedDB is unavailable (e.g. some private modes).
    return initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch (e) {
    // Already initialized (hot reload) or the cache option is unsupported.
    return getFirestore(app);
  }
};

/**
 * Starts auth and sync.
 * @param {Object} config Firebase web config
 * @param {Object} handlers
 * @param {Function} handlers.getLocalHistory () => records, oldest first
 * @param {Function} handlers.setLocalHistory (records) => void
 * @param {Function} handlers.getSettings () => settings
 * @param {Function} handlers.applySettings (settings) => void
 * @param {Function} handlers.onUser (userSummary|null) => void
 * @param {Function} handlers.onError (message) => void
 */
export function start(config, handlers) {
  const app = getApps().length ? getApps()[0] : initializeApp(config);
  const auth = getAuth(app);
  const db = openFirestore(app);
  const report = (error) => {
    console.error('Sync error:', error);
    if (handlers.onError) handlers.onError(errorMessage(error));
  };

  const gamesRef = (uid) => collection(db, 'users', uid, 'games');
  const gameRef = (uid, id) => doc(db, 'users', uid, 'games', id);
  const userRef = (uid) => doc(db, 'users', uid);

  let session = null;

  const stopSession = () => {
    if (session) {
      session.unsubscribers.forEach((unsubscribe) => unsubscribe());
      session = null;
    }
  };

  const upload = (s, record) => {
    if (s.inFlight.has(record.id)) return;
    s.inFlight.add(record.id);
    setDoc(gameRef(s.uid, record.id), { ...toGameDoc(record), updatedAt: serverTimestamp() })
      .then(() => {
        if (!s.book.synced.includes(record.id)) {
          s.book.synced.push(record.id);
          saveBook(s.book);
        }
      })
      .catch(report)
      .finally(() => s.inFlight.delete(record.id));
  };

  const removeRemote = (s, id) => {
    deleteDoc(gameRef(s.uid, id))
      .then(() => {
        s.book.deleted = s.book.deleted.filter((d) => d !== id);
        s.book.synced = s.book.synced.filter((d) => d !== id);
        saveBook(s.book);
      })
      .catch(report);
  };

  const uploadSettings = (s, settings) => setDoc(
    userRef(s.uid),
    { settings: syncedSettings(settings), updatedAt: serverTimestamp() },
    { merge: true }
  ).catch(report);

  const startSession = (uid) => {
    const book = loadBook(uid);
    saveBook(book);
    const s = { uid, book, inFlight: new Set(), unsubscribers: [] };
    session = s;

    // Games deleted on this device while signed out.
    book.deleted.forEach((id) => removeRemote(s, id));

    s.unsubscribers.push(onSnapshot(gamesRef(uid), (snapshot) => {
      if (session !== s) return;
      const deleted = new Set(s.book.deleted);
      const remote = snapshot.docs
        .filter((d) => !deleted.has(d.id))
        .map((d) => fromGameDoc(d.id, d.data()));
      const remoteComplete = !(snapshot.metadata && snapshot.metadata.fromCache);
      const { merged, toUpload } = mergeHistory(
        handlers.getLocalHistory(), remote, new Set(s.book.synced), remoteComplete
      );
      // Confirmed = on the server (no pending local write) and still in the list.
      const confirmed = new Set(s.book.synced);
      snapshot.docs.forEach((d) => {
        if (!(d.metadata && d.metadata.hasPendingWrites)) confirmed.add(d.id);
      });
      const mergedIds = new Set(merged.map((r) => r.id));
      s.book.synced = [...confirmed].filter((id) => mergedIds.has(id));
      saveBook(s.book);
      handlers.setLocalHistory(merged);
      toUpload.forEach((record) => upload(s, record));
    }, report));

    s.unsubscribers.push(onSnapshot(userRef(uid), (snapshot) => {
      if (session !== s) return;
      const data = snapshot.exists() ? snapshot.data() : null;
      if (data && data.settings) {
        const remote = syncedSettings(data.settings);
        const local = handlers.getSettings();
        if (JSON.stringify(remote) !== JSON.stringify(syncedSettings(local))) {
          handlers.applySettings({ ...local, ...remote });
        }
      } else if (!(snapshot.metadata && snapshot.metadata.fromCache)) {
        // First sign-in on any device: this device's settings become the account's.
        uploadSettings(s, handlers.getSettings());
      }
    }, report));
  };

  getRedirectResult(auth).catch(report);

  const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
    stopSession();
    handlers.onUser(userSummary(user));
    // Anonymous users (future game rooms) don't sync history.
    if (user && !user.isAnonymous) {
      startSession(user.uid);
    }
  });

  /** Signs in anonymously unless someone is (or is being restored as) signed in. */
  const ensureSignedIn = async () => {
    if (auth.authStateReady) await auth.authStateReady();
    return auth.currentUser || (await signInAnonymously(auth)).user;
  };

  const rooms = createRooms(db, ensureSignedIn);

  return {
    /** Google sign-in: popup, or a full-page redirect where popups don't work. */
    signInWithGoogle: async () => {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        await signInWithPopup(auth, provider);
      } catch (error) {
        if (REDIRECT_ERRORS.includes(error && error.code)) {
          await signInWithRedirect(auth, provider);
          return;
        }
        if (CANCELLED_ERRORS.includes(error && error.code)) {
          return;
        }
        throw error;
      }
    },

    signOut: () => signOut(auth),

    /** Signs in anonymously unless someone is signed in (for game rooms). */
    ensureSignedIn,

    /** Game rooms (see ./rooms). */
    rooms,

    /** Saves a finished game to Firestore when signed in. */
    recordGame: (record) => {
      if (session) upload(session, record);
    },

    /** Deletes a game from Firestore now, or at the next sign-in. */
    deleteGame: (id) => {
      if (session) {
        removeRemote(session, id);
        return;
      }
      const book = loadBook();
      if (book.uid && book.synced.includes(id) && !book.deleted.includes(id)) {
        book.deleted.push(id);
        saveBook(book);
      }
    },

    /** Saves settings to the account when signed in. */
    saveSettings: (settings) => {
      if (session) uploadSettings(session, settings);
    },

    stop: () => {
      rooms.cancel();
      stopSession();
      unsubscribeAuth();
    },
  };
}
