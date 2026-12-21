// In-memory stand-ins for the parts of the Firebase SDK the app uses.
// setupTests.js mocks 'firebase/app', 'firebase/auth' and 'firebase/firestore'
// with these, so no test touches the network. Tests drive it through `fake`.

// Plain functions, not jest.fn: react-scripts sets resetMocks, which would clear them.
const fn = (impl) => impl;

const listeners = { auth: new Set(), snapshots: new Set() };

export const fake = {
  docs: new Map(), // path -> data
  currentUser: null,
  nextUser: null, // who signInWithPopup signs in
  popupError: null, // error signInWithPopup throws, if set
  calls: [], // [name, ...args] for setDoc / deleteDoc / sign-in calls
  deny: null, // RegExp: reads and writes of matching paths fail with permission-denied
  denyWrite: null, // (path, data) => bool: matching writes fail with permission-denied
  reset() {
    this.deny = null;
    this.denyWrite = null;
    this.docs = new Map();
    this.currentUser = null;
    this.nextUser = null;
    this.popupError = null;
    this.calls = [];
    listeners.auth.clear();
    listeners.snapshots.clear();
  },
  setUser(user) {
    this.currentUser = user;
    listeners.auth.forEach((cb) => cb(user));
  },
  /** Notifies every snapshot listener of the current data. */
  flush() {
    listeners.snapshots.forEach((l) => l.emit());
  },
};

const checkAccess = (path) => {
  if (fake.deny && fake.deny.test(path)) {
    throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
  }
};

const checkWrite = (path, data) => {
  checkAccess(path);
  if (fake.denyWrite && fake.denyWrite(path, data)) {
    throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
  }
};

// Applies an update (dotted field paths like 'locks.red' allowed) to a stored doc.
const applyUpdate = (path, data) => {
  const current = fake.docs.get(path);
  if (current === undefined) throw Object.assign(new Error('No document to update'), { code: 'not-found' });
  const next = JSON.parse(JSON.stringify(current));
  Object.entries(data).forEach(([key, value]) => {
    const parts = key.split('.');
    let target = next;
    parts.slice(0, -1).forEach((part) => {
      if (!target[part] || typeof target[part] !== 'object') target[part] = {};
      target = target[part];
    });
    target[parts[parts.length - 1]] = value;
  });
  fake.docs.set(path, next);
};

const isUnder = (path, collectionPath) =>
  path.startsWith(`${collectionPath}/`) && !path.slice(collectionPath.length + 1).includes('/');

// --- firebase/app
export const app = {
  initializeApp: fn((config) => ({ config })),
  getApps: fn(() => []),
};

// --- firebase/auth
class GoogleAuthProvider {
  setCustomParameters(params) {
    this.params = params;
  }
}

export const auth = {
  getAuth: fn(() => ({
    get currentUser() {
      return fake.currentUser;
    },
    authStateReady: async () => {},
  })),
  GoogleAuthProvider,
  onAuthStateChanged: fn((authInstance, cb) => {
    listeners.auth.add(cb);
    Promise.resolve().then(() => {
      if (listeners.auth.has(cb)) cb(fake.currentUser);
    });
    return () => listeners.auth.delete(cb);
  }),
  signInWithPopup: fn(async () => {
    fake.calls.push(['signInWithPopup']);
    if (fake.popupError) throw fake.popupError;
    fake.setUser(fake.nextUser);
    return { user: fake.nextUser };
  }),
  signInWithRedirect: fn(async () => {
    fake.calls.push(['signInWithRedirect']);
  }),
  getRedirectResult: fn(async () => null),
  signInAnonymously: fn(async () => {
    fake.calls.push(['signInAnonymously']);
    const user = { uid: 'anon-1', isAnonymous: true };
    fake.setUser(user);
    return { user };
  }),
  signOut: fn(async () => {
    fake.calls.push(['signOut']);
    fake.setUser(null);
  }),
};

// --- firebase/firestore
const SERVER_TIMESTAMP = { __serverTimestamp: true };

const snapshotOf = (ref) => {
  if (ref.type === 'collection') {
    const docs = [...fake.docs.entries()]
      .filter(([path]) => isUnder(path, ref.path))
      .map(([path, data]) => ({
        id: path.split('/').pop(),
        data: () => data,
        metadata: { hasPendingWrites: false },
      }));
    return { docs, metadata: { fromCache: false } };
  }
  const data = fake.docs.get(ref.path);
  return {
    id: ref.path.split('/').pop(),
    exists: () => data !== undefined,
    data: () => data,
    metadata: { fromCache: false, hasPendingWrites: false },
  };
};

export const firestore = {
  initializeFirestore: fn(() => ({})),
  getFirestore: fn(() => ({})),
  persistentLocalCache: fn((options) => ({ kind: 'persistent', ...options })),
  persistentMultipleTabManager: fn(() => ({ kind: 'multi-tab' })),
  collection: fn((db, ...segments) => ({ type: 'collection', path: segments.join('/') })),
  doc: fn((db, ...segments) => ({ type: 'doc', path: segments.join('/') })),
  serverTimestamp: fn(() => SERVER_TIMESTAMP),
  setDoc: fn(async (ref, data, options) => {
    checkWrite(ref.path, data);
    fake.calls.push(['setDoc', ref.path, data]);
    const base = options && options.merge ? (fake.docs.get(ref.path) || {}) : {};
    fake.docs.set(ref.path, { ...base, ...data });
    fake.flush();
  }),
  getDoc: fn(async (ref) => {
    checkAccess(ref.path);
    return snapshotOf(ref);
  }),
  // Supports dotted field paths ('locks.red') like the real updateDoc.
  updateDoc: fn(async (ref, data) => {
    checkWrite(ref.path, data);
    fake.calls.push(['updateDoc', ref.path, data]);
    applyUpdate(ref.path, data);
    fake.flush();
  }),
  // Runs at once against the in-memory docs (no contention in tests).
  runTransaction: fn(async (db, updateFn) => {
    const writes = [];
    const tx = {
      get: async (ref) => {
        checkAccess(ref.path);
        return snapshotOf(ref);
      },
      update: (ref, data) => {
        writes.push([ref.path, data]);
        return tx;
      },
    };
    const result = await updateFn(tx);
    writes.forEach(([path, data]) => checkWrite(path, data));
    writes.forEach(([path, data]) => {
      fake.calls.push(['transaction.update', path, data]);
      applyUpdate(path, data);
    });
    if (writes.length) fake.flush();
    return result;
  }),
  deleteDoc: fn(async (ref) => {
    fake.calls.push(['deleteDoc', ref.path]);
    fake.docs.delete(ref.path);
    fake.flush();
  }),
  onSnapshot: fn((ref, onNext, onError) => {
    if (fake.deny && fake.deny.test(ref.path)) {
      Promise.resolve().then(() => onError && onError(Object.assign(new Error('denied'), { code: 'permission-denied' })));
      return () => {};
    }
    const listener = { emit: () => onNext(snapshotOf(ref)) };
    listeners.snapshots.add(listener);
    Promise.resolve().then(() => {
      if (listeners.snapshots.has(listener)) listener.emit();
    });
    return () => listeners.snapshots.delete(listener);
  }),
};
