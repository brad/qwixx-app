import { start } from './cloud';
import { fake } from '../testUtils/fakeFirebase';
import { defaultSettings } from '../settings';

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));
const player = { score: 0, strikes: 0, card: { red: 0, yellow: 0, green: 0, blue: 0 }, round: 0 };

const startCloud = () => start({ apiKey: 'k' }, {
  getLocalHistory: () => [],
  setLocalHistory: () => {},
  getSettings: () => defaultSettings,
  applySettings: () => {},
  onUser: () => {},
  onError: () => {},
});

const roomPaths = () => [...fake.docs.keys()].filter((p) => p.startsWith('rooms/')).sort();

test('creating a room signs in anonymously and writes the room and its host', async () => {
  const cloud = startCloud();
  const { code, uid } = await cloud.rooms.create({ name: '  Brad ', settings: { is67RuleEnabled: false }, player });
  expect(code).toMatch(/^[A-HJKMNP-Z]{4}$/);
  expect(uid).toBe('anon-1');
  expect(fake.calls.map(([name]) => name)).toContain('signInAnonymously');
  expect(fake.docs.get(`rooms/${code}`)).toEqual({
    hostUid: 'anon-1',
    createdAt: { __serverTimestamp: true },
    status: 'playing',
    settings: { is67RuleEnabled: false },
    locks: { red: false, yellow: false, green: false, blue: false },
    round: 0,
    turnUid: 'anon-1',
  });
  expect(fake.docs.get(`rooms/${code}/players/anon-1`)).toMatchObject({
    name: 'Brad', score: 0, strikes: 0, round: 0, joinedAt: { __serverTimestamp: true },
  });
  cloud.stop();
});

test('a signed-in Google user keeps their account (no anonymous sign-in)', async () => {
  fake.currentUser = { uid: 'g1', isAnonymous: false, displayName: 'Brad' };
  const cloud = startCloud();
  const { uid } = await cloud.rooms.create({ name: 'Brad', settings: defaultSettings, player });
  expect(uid).toBe('g1');
  expect(fake.calls.map(([name]) => name)).not.toContain('signInAnonymously');
  cloud.stop();
});

test('joining a missing room fails with room/not-found', async () => {
  const cloud = startCloud();
  await expect(cloud.rooms.join('KQWX', { name: 'Amy', player })).rejects.toMatchObject({ code: 'room/not-found' });
  expect(roomPaths()).toEqual([]);
  cloud.stop();
});

test('joining takes the room\'s round; rejoining keeps joinedAt', async () => {
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 3, locks: {}, settings: { is67RuleEnabled: true } });
  const cloud = startCloud();
  const { room } = await cloud.rooms.join('KQWX', { name: 'Amy', player });
  expect(room.round).toBe(3);
  expect(fake.docs.get('rooms/KQWX/players/anon-1')).toMatchObject({ name: 'Amy', round: 3, joinedAt: { __serverTimestamp: true } });

  fake.docs.set('rooms/KQWX/players/anon-1', { ...fake.docs.get('rooms/KQWX/players/anon-1'), joinedAt: 'first' });
  await cloud.rooms.join('KQWX', { name: 'Amy B', player });
  expect(fake.docs.get('rooms/KQWX/players/anon-1')).toMatchObject({ name: 'Amy B', joinedAt: 'first' });
  cloud.stop();
});

test('locks write only their own field', async () => {
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0, locks: { red: false, yellow: true, green: false, blue: false } });
  const cloud = startCloud();
  await cloud.rooms.setLock('KQWX', 'red', true);
  expect(fake.calls.find(([name]) => name === 'updateDoc')).toEqual(['updateDoc', 'rooms/KQWX', { 'locks.red': true }]);
  expect(fake.docs.get('rooms/KQWX').locks).toEqual({ red: true, yellow: true, green: false, blue: false });
  cloud.stop();
});

test('player updates are debounced into one write', async () => {
  jest.useFakeTimers();
  try {
    fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0 });
    const cloud = startCloud();
    cloud.rooms.updatePlayer('KQWX', 'u1', 'Brad', { ...player, score: 1 });
    cloud.rooms.updatePlayer('KQWX', 'u1', 'Brad', { ...player, score: 2 });
    cloud.rooms.updatePlayer('KQWX', 'u1', 'Brad', { ...player, score: 3 });
    expect(fake.calls.filter(([name]) => name === 'setDoc')).toHaveLength(0);
    jest.advanceTimersByTime(1000);
    const writes = fake.calls.filter(([name]) => name === 'setDoc');
    expect(writes).toHaveLength(1);
    expect(writes[0][2]).toMatchObject({ name: 'Brad', score: 3 });
    cloud.stop();
  } finally {
    jest.useRealTimers();
  }
});

test('flush writes a pending update at once', async () => {
  const cloud = startCloud();
  cloud.rooms.updatePlayer('KQWX', 'u1', 'Brad', { ...player, strikes: 2 });
  await cloud.rooms.flush();
  expect(fake.docs.get('rooms/KQWX/players/u1')).toMatchObject({ strikes: 2 });
  cloud.stop();
});

test('host actions: settings, end and rematch', async () => {
  fake.docs.set('rooms/KQWX', {
    hostUid: 'h', round: 2, status: 'playing', settings: { is67RuleEnabled: true },
    locks: { red: true, yellow: true, green: false, blue: false },
  });
  const cloud = startCloud();
  await cloud.rooms.setSettings('KQWX', { is67RuleEnabled: false, rowColors: {} });
  await cloud.rooms.end('KQWX');
  expect(fake.docs.get('rooms/KQWX')).toMatchObject({ status: 'ended', settings: { is67RuleEnabled: false } });
  await cloud.rooms.rematch('KQWX', 2);
  expect(fake.docs.get('rooms/KQWX')).toMatchObject({
    status: 'playing', round: 3, locks: { red: false, yellow: false, green: false, blue: false },
  });
  cloud.stop();
});

test('watch reports the room and its players; leave removes this player', async () => {
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0 });
  fake.docs.set('rooms/KQWX/players/a', { name: 'Amy', score: 4 });
  fake.docs.set('rooms/KQWX/players/b', { name: 'Bob', score: 7 });
  const cloud = startCloud();
  const onRoom = jest.fn();
  const onPlayers = jest.fn();
  const stop = cloud.rooms.watch('KQWX', { onRoom, onPlayers, onError: jest.fn() });
  await flushPromises();
  expect(onRoom).toHaveBeenLastCalledWith({ hostUid: 'h', round: 0 });
  expect(onPlayers).toHaveBeenLastCalledWith([{ uid: 'a', name: 'Amy', score: 4 }, { uid: 'b', name: 'Bob', score: 7 }]);
  await cloud.rooms.leave('KQWX', 'a');
  expect(onPlayers).toHaveBeenLastCalledWith([{ uid: 'b', name: 'Bob', score: 7 }]);
  stop();
  cloud.stop();
});

test('permission-denied (rules not published) is passed to the caller', async () => {
  fake.deny = /^rooms\//;
  const cloud = startCloud();
  await expect(cloud.rooms.create({ name: 'Brad', settings: defaultSettings, player })).rejects.toMatchObject({ code: 'permission-denied' });
  cloud.stop();
});

const hostDenied = (path, data) => path === 'rooms/KQWX' && 'hostUid' in data;

test('makeHost writes only hostUid', async () => {
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 2, status: 'playing' });
  const cloud = startCloud();
  await cloud.rooms.makeHost('KQWX', 'b');
  expect(fake.calls.filter(([name]) => name === 'updateDoc')).toEqual([['updateDoc', 'rooms/KQWX', { hostUid: 'b' }]]);
  expect(fake.docs.get('rooms/KQWX')).toEqual({ hostUid: 'b', round: 2, status: 'playing' });
  cloud.stop();
});

test('a leaving host hands the room on, then removes their entry', async () => {
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0 });
  fake.docs.set('rooms/KQWX/players/h', { name: 'Host' });
  fake.docs.set('rooms/KQWX/players/b', { name: 'Bob' });
  const cloud = startCloud();
  await cloud.rooms.leave('KQWX', 'h', 'b');
  expect(fake.docs.get('rooms/KQWX').hostUid).toBe('b');
  expect(fake.docs.has('rooms/KQWX/players/h')).toBe(false);
  cloud.stop();
});

test('leaving still works when the handoff is refused (rules not published)', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0 });
  fake.docs.set('rooms/KQWX/players/h', { name: 'Host' });
  fake.denyWrite = hostDenied;
  const cloud = startCloud();
  await cloud.rooms.leave('KQWX', 'h', 'b');
  expect(fake.docs.get('rooms/KQWX').hostUid).toBe('h');
  expect(fake.docs.has('rooms/KQWX/players/h')).toBe(false);
  warn.mockRestore();
  cloud.stop();
});

test('rematch hands the first roll to the given player; setTurn writes turnUid and clears the roll', async () => {
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0, status: 'ended', turnUid: 'b' });
  const cloud = startCloud();
  await cloud.rooms.rematch('KQWX', 0, 'h');
  expect(fake.docs.get('rooms/KQWX')).toMatchObject({ round: 1, status: 'playing', turnUid: 'h', roll: null });
  await cloud.rooms.setTurn('KQWX', 'b');
  await cloud.rooms.setTurn('KQWX', null);
  expect(fake.calls.filter(([name]) => name === 'updateDoc').slice(-2)).toEqual([
    ['updateDoc', 'rooms/KQWX', { turnUid: 'b', roll: null }],
    ['updateDoc', 'rooms/KQWX', { turnUid: null, roll: null }],
  ]);
  cloud.stop();
});

test('setRoll writes only the roll, marked with the roller and a time', async () => {
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0, status: 'playing', turnUid: 'b' });
  const cloud = startCloud();
  const dice = { w1: 1, w2: 2, red: 3, yellow: null, green: 5, blue: 6 };
  await cloud.rooms.setRoll('KQWX', 'b', dice);
  const [, path, data] = fake.calls.filter(([name]) => name === 'updateDoc').pop();
  expect(path).toBe('rooms/KQWX');
  expect(Object.keys(data)).toEqual(['roll']);
  expect(data.roll).toEqual({ ...dice, by: 'b', at: expect.any(Number) });
  expect(Number.isInteger(data.roll.at)).toBe(true);
  cloud.stop();
});

test('leaving with the dice passes them on first; removePlayer does the same for the host', async () => {
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0, turnUid: 'a' });
  fake.docs.set('rooms/KQWX/players/a', { name: 'Amy' });
  fake.docs.set('rooms/KQWX/players/b', { name: 'Bob' });
  fake.docs.set('rooms/KQWX/players/h', { name: 'Host' });
  const cloud = startCloud();
  await cloud.rooms.leave('KQWX', 'a', null, { turnUid: 'b' });
  expect(fake.docs.get('rooms/KQWX').turnUid).toBe('b');
  expect(fake.docs.has('rooms/KQWX/players/a')).toBe(false);
  await cloud.rooms.removePlayer('KQWX', 'b', { turnUid: 'h' });
  expect(fake.docs.get('rooms/KQWX').turnUid).toBe('h');
  expect(fake.docs.has('rooms/KQWX/players/b')).toBe(false);
  await cloud.rooms.removePlayer('KQWX', 'h');
  expect(fake.docs.get('rooms/KQWX').turnUid).toBe('h');
  cloud.stop();
});

test('a refused turn write never stops a leave', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  fake.docs.set('rooms/KQWX', { hostUid: 'h', round: 0, turnUid: 'a' });
  fake.docs.set('rooms/KQWX/players/a', { name: 'Amy' });
  fake.denyWrite = (path, data) => path === 'rooms/KQWX' && 'turnUid' in data;
  const cloud = startCloud();
  await cloud.rooms.leave('KQWX', 'a', null, { turnUid: 'h' });
  expect(fake.docs.has('rooms/KQWX/players/a')).toBe(false);
  warn.mockRestore();
  cloud.stop();
});
