import { start } from './cloud';
import { fake } from '../testUtils/fakeFirebase';
import { loadHistory, saveHistory, legacyGameId } from '../history';
import { olderGame, newerGame } from '../testUtils/historyFixtures';
import { defaultSettings } from '../settings';

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));
const brad = { uid: 'u1', displayName: 'Brad', photoURL: null, email: 'b@example.com', isAnonymous: false };
const gamePaths = () => [...fake.docs.keys()].filter((p) => p.startsWith('users/u1/games/')).sort();

const startCloud = (overrides = {}) => {
  let settings = { ...defaultSettings, rowColors: { ...defaultSettings.rowColors } };
  const handlers = {
    getLocalHistory: loadHistory,
    setLocalHistory: saveHistory,
    getSettings: () => settings,
    applySettings: jest.fn((s) => { settings = s; }),
    onUser: jest.fn(),
    onError: jest.fn(),
    ...overrides,
  };
  const cloud = start({ apiKey: 'k' }, handlers);
  return { cloud, handlers, getSettings: () => settings };
};

beforeEach(() => localStorage.clear());

test('signing in merges this device\'s history into Firestore without duplicates', async () => {
  saveHistory([olderGame, newerGame]);
  // olderGame is already in the account (uploaded from another device)
  fake.docs.set(`users/u1/games/${legacyGameId(olderGame)}`, {
    date: olderGame.date, score: olderGame.score, won: true, state: JSON.stringify(olderGame.state),
  });
  fake.docs.set('users/u1/games/other-device', {
    date: '2026-12-18T12:00:00.000Z', score: 33, won: false, state: 'null',
  });
  fake.currentUser = brad;
  const { cloud, handlers } = startCloud();
  await flushPromises();
  await flushPromises();

  expect(handlers.onUser).toHaveBeenCalledWith(expect.objectContaining({ uid: 'u1', displayName: 'Brad' }));
  // only the missing game was uploaded
  const uploads = fake.calls.filter(([name, path]) => name === 'setDoc' && path.includes('/games/'));
  expect(uploads.map(([, path]) => path)).toEqual([`users/u1/games/${legacyGameId(newerGame)}`]);
  expect(gamePaths()).toHaveLength(3);
  // the device shows the merged list, each game once
  const ids = loadHistory().map((r) => r.id);
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(3);
  expect(ids).toContain('other-device');
  cloud.stop();
});

test('a finished game is written to Firestore when signed in', async () => {
  fake.currentUser = brad;
  const { cloud } = startCloud();
  await flushPromises();
  const record = { id: 'new-game', date: '2026-12-20T20:00:00.000Z', score: 51, won: true, state: { red: [[true], [false]] } };
  saveHistory([record]);
  cloud.recordGame(record);
  await flushPromises();
  const data = fake.docs.get('users/u1/games/new-game');
  expect(data).toMatchObject({ date: record.date, score: 51, won: true });
  expect(JSON.parse(data.state)).toEqual(record.state);
  expect(data.updatedAt).toEqual({ __serverTimestamp: true });
  cloud.stop();
});

test('nothing is written while signed out', async () => {
  const { cloud, handlers } = startCloud();
  await flushPromises();
  expect(handlers.onUser).toHaveBeenCalledWith(null);
  cloud.recordGame({ id: 'x', date: 'd', score: 1, won: false });
  cloud.saveSettings({ is67RuleEnabled: false });
  await flushPromises();
  expect(fake.calls.filter(([name]) => name === 'setDoc')).toEqual([]);
  cloud.stop();
});

test('deletes propagate both ways', async () => {
  fake.currentUser = brad;
  const a = { id: 'a', date: '2026-12-01T10:00:00.000Z', score: 10, won: false };
  const b = { id: 'b', date: '2026-12-02T10:00:00.000Z', score: 20, won: true };
  saveHistory([a, b]);
  const { cloud } = startCloud();
  await flushPromises();
  await flushPromises();
  expect(gamePaths()).toEqual(['users/u1/games/a', 'users/u1/games/b']);

  // deleted here
  saveHistory([b]);
  cloud.deleteGame('a');
  await flushPromises();
  expect(gamePaths()).toEqual(['users/u1/games/b']);

  // deleted on another device
  fake.docs.delete('users/u1/games/b');
  fake.flush();
  await flushPromises();
  expect(loadHistory()).toEqual([]);
  cloud.stop();
});

test('a game deleted while signed out is deleted from Firestore at the next sign-in', async () => {
  fake.currentUser = brad;
  const a = { id: 'a', date: '2026-12-01T10:00:00.000Z', score: 10, won: false };
  saveHistory([a]);
  const { cloud } = startCloud();
  await flushPromises();
  await flushPromises();
  await cloud.signOut();
  await flushPromises();

  saveHistory([]);
  cloud.deleteGame('a');
  expect(gamePaths()).toEqual(['users/u1/games/a']);

  fake.nextUser = brad;
  await cloud.signInWithGoogle();
  await flushPromises();
  await flushPromises();
  expect(gamePaths()).toEqual([]);
  expect(loadHistory()).toEqual([]);
  cloud.stop();
});

test('settings: the account\'s settings are applied; a new account gets this device\'s', async () => {
  fake.currentUser = brad;
  const first = startCloud();
  await flushPromises();
  await flushPromises();
  expect(fake.docs.get('users/u1').settings).toEqual({
    is67RuleEnabled: true, rowColors: { red: null, yellow: null, green: null, blue: null },
  });
  first.cloud.stop();

  fake.docs.set('users/u1', { settings: { is67RuleEnabled: false, rowColors: { red: '#112233' } } });
  const second = startCloud();
  await flushPromises();
  expect(second.handlers.applySettings).toHaveBeenCalledWith(expect.objectContaining({
    is67RuleEnabled: false,
    rowColors: { red: '#112233', yellow: null, green: null, blue: null },
  }));
  second.cloud.stop();
});

test('anonymous users (for game rooms) do not sync history', async () => {
  saveHistory([olderGame]);
  const { cloud } = startCloud();
  await flushPromises();
  const user = await cloud.ensureSignedIn();
  expect(user.isAnonymous).toBe(true);
  await flushPromises();
  expect(gamePaths()).toEqual([]);
  cloud.stop();
});

describe('Google sign-in', () => {
  test('falls back to a redirect when the popup is blocked', async () => {
    const { cloud } = startCloud();
    fake.popupError = { code: 'auth/popup-blocked' };
    await cloud.signInWithGoogle();
    expect(fake.calls.map(([name]) => name)).toEqual(['signInWithPopup', 'signInWithRedirect']);
    cloud.stop();
  });

  test('closing the popup is not an error', async () => {
    const { cloud } = startCloud();
    fake.popupError = { code: 'auth/popup-closed-by-user' };
    await expect(cloud.signInWithGoogle()).resolves.toBeUndefined();
    expect(fake.calls.map(([name]) => name)).toEqual(['signInWithPopup']);
    cloud.stop();
  });

  test('other errors are reported to the caller', async () => {
    const { cloud } = startCloud();
    fake.popupError = { code: 'auth/unauthorized-domain' };
    await expect(cloud.signInWithGoogle()).rejects.toEqual({ code: 'auth/unauthorized-domain' });
    cloud.stop();
  });
});
