import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';
import { ThemeProvider } from '@mui/material/styles';
import Theme from './Theme';
import { fake } from './testUtils/fakeFirebase';

const renderApp = () => render(<ThemeProvider theme={Theme}><App /></ThemeProvider>);

const landscape = () => {
  Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 600 });
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 800 });
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query) => ({
      matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }),
  });
};

const blankCard = { red: 0, yellow: 0, green: 0, blue: 0 };
const room = (extra = {}) => ({
  hostUid: 'maggie', createdAt: 't', status: 'playing', settings: { is67RuleEnabled: true },
  locks: { red: false, yellow: false, green: false, blue: false }, round: 0, ...extra,
});
const otherPlayer = (extra = {}) => ({ name: 'Maggie', score: 12, strikes: 0, card: blankCard, round: 0, ...extra });

/** Lets the fake Firestore deliver snapshots and the lazy dialog load. */
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 0));
    }
  });
};

const remote = async (path, data) => {
  await act(async () => {
    fake.docs.set(path, data);
    fake.flush();
  });
  await settle();
};

const joinKQWX = async (name = 'Amy') => {
  fake.docs.set('rooms/KQWX', room());
  fake.docs.set('rooms/KQWX/players/maggie', otherPlayer());
  renderApp();
  await settle();
  fireEvent.click(screen.getByTestId('RoomIcon'));
  fireEvent.change(await screen.findByTestId('room-name'), { target: { value: name } });
  fireEvent.change(screen.getByTestId('room-code-input'), { target: { value: 'kqwx' } });
  fireEvent.click(screen.getByText('Join'));
  await settle();
};

beforeEach(() => {
  landscape();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

test('solo play is unchanged: no room panel, no Firestore writes', async () => {
  renderApp();
  await settle();
  expect(screen.queryByTestId('room-players')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('red-0'));
  await settle();
  expect(fake.calls.filter(([name]) => ['setDoc', 'updateDoc'].includes(name))).toEqual([]);
});

test('creating a room shows its code and QR, and the players panel', async () => {
  renderApp();
  await settle();
  fireEvent.click(screen.getByTestId('RoomIcon'));
  fireEvent.change(await screen.findByTestId('room-name'), { target: { value: 'Brad' } });
  fireEvent.click(screen.getByText('Create room'));
  await settle();
  const code = screen.getByTestId('room-code').textContent;
  expect(code).toMatch(/^[A-Z]{4}$/);
  expect(screen.getByAltText(`QR code to join room ${code}`).getAttribute('src')).toMatch(/^data:image\/gif;base64,/);
  expect(screen.getByTestId('room-players')).toHaveTextContent(`${code}Brad 0`);
  expect(JSON.parse(localStorage.getItem('QwixxRoom'))).toMatchObject({ code, name: 'Brad', round: 0 });
  // the host gets the house-rules switch
  expect(screen.getByText('"6-7" rule for this room')).toBeInTheDocument();
});

test('joining with a code shows everyone\'s scores and shares my score', async () => {
  await joinKQWX();
  expect(screen.getByTestId('room-players')).toHaveTextContent('Maggie 12');
  expect(screen.getByTestId('room-players')).toHaveTextContent('Amy 0');
  expect(screen.getByText('"6-7" rule: on (set by the host)')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Close'));

  fireEvent.click(screen.getByTestId('red-0')); // red 2
  await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
  await settle();
  expect(fake.docs.get('rooms/KQWX/players/anon-1')).toMatchObject({ name: 'Amy', score: 1, card: { red: 1 } });
});

test('a row locked by another player is locked here; unlocking propagates too', async () => {
  await joinKQWX();
  fireEvent.click(screen.getByText('Close'));
  await remote('rooms/KQWX', room({ locks: { red: true, yellow: false, green: false, blue: false } }));
  expect(screen.getByTestId('red-11')).toHaveAttribute('aria-checked', 'true');

  await remote('rooms/KQWX', room());
  expect(screen.getByTestId('red-11')).toHaveAttribute('aria-checked', 'false');
});

test('locking a row here locks it for the room', async () => {
  await joinKQWX();
  fireEvent.click(screen.getByText('Close'));
  fireEvent.click(screen.getByTestId('yellow-11')); // yellow lock tap
  await settle();
  expect(fake.docs.get('rooms/KQWX').locks).toMatchObject({ yellow: true });
  expect(fake.calls).toContainEqual(['updateDoc', 'rooms/KQWX', { 'locks.yellow': true }]);
});

test('4 strikes on another phone ends the game for everyone with ranked results', async () => {
  await joinKQWX();
  fireEvent.click(screen.getByText('Close'));
  await remote('rooms/KQWX/players/maggie', otherPlayer({ strikes: 4, score: -20 }));
  expect(await screen.findByText('Game Over')).toBeInTheDocument();
  const results = screen.getByTestId('room-results');
  expect(results).toHaveTextContent('1.Amy0');
  expect(results).toHaveTextContent('2.Maggie-20');

  fireEvent.click(screen.getByText('Save to history'));
  const history = JSON.parse(localStorage.getItem('QuixxHistory'));
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({ score: 0, won: true });
  expect(history[0].state.room).toBeUndefined();
});

test('two rows locked room-wide end the game', async () => {
  await joinKQWX();
  fireEvent.click(screen.getByText('Close'));
  await remote('rooms/KQWX', room({ locks: { red: true, yellow: false, green: false, blue: true } }));
  expect(await screen.findByText('Game Over')).toBeInTheDocument();
});

test('the host\'s 6-7 setting applies while in the room', async () => {
  localStorage.setItem('QwixxSettings', JSON.stringify({ is67RuleEnabled: true }));
  await joinKQWX();
  fireEvent.click(screen.getByText('Close'));
  await remote('rooms/KQWX', room({ settings: { is67RuleEnabled: false } }));
  fireEvent.click(screen.getByTestId('red-4'));
  fireEvent.click(screen.getByTestId('red-5'));
  await settle();
  // no automatic 8 on red
  expect(screen.getByTestId('room-players')).toHaveTextContent('Amy 3');
});

test('rematch resets the card and keeps the room', async () => {
  await joinKQWX();
  fireEvent.click(screen.getByText('Close'));
  fireEvent.click(screen.getByTestId('red-0'));
  await settle();
  expect(screen.getByTestId('room-players')).toHaveTextContent('Amy 1');
  await remote('rooms/KQWX', room({ round: 1 }));
  expect(screen.getByTestId('room-players')).toHaveTextContent('Amy 0');
  expect(JSON.parse(localStorage.getItem('QwixxRoom'))).toMatchObject({ code: 'KQWX', round: 1 });
});

test('reloading rejoins the same room; leaving goes back to solo', async () => {
  fake.docs.set('rooms/KQWX', room());
  fake.docs.set('rooms/KQWX/players/maggie', otherPlayer());
  localStorage.setItem('QwixxRoom', JSON.stringify({ code: 'KQWX', name: 'Amy', round: 0 }));
  renderApp();
  await settle();
  expect(screen.getByTestId('room-players')).toHaveTextContent('Maggie 12');
  expect(fake.docs.get('rooms/KQWX/players/anon-1')).toMatchObject({ name: 'Amy' });

  fireEvent.click(screen.getByTestId('RoomIcon'));
  fireEvent.click(await screen.findByText('Leave room'));
  await settle();
  expect(screen.queryByTestId('room-players')).not.toBeInTheDocument();
  expect(localStorage.getItem('QwixxRoom')).toBeNull();
  expect(fake.docs.has('rooms/KQWX/players/anon-1')).toBe(false);
});

test('a join link opens the join form with the code filled in', async () => {
  window.history.replaceState(null, '', '/?room=KQWX');
  renderApp();
  await settle();
  expect(await screen.findByTestId('room-code-input')).toHaveValue('KQWX');
  expect(window.location.search).toBe('');
});

test('rooms not allowed yet (rules unpublished): a friendly message, solo play unaffected', async () => {
  fake.deny = /^rooms\//;
  renderApp();
  await settle();
  fireEvent.click(screen.getByTestId('RoomIcon'));
  fireEvent.change(await screen.findByTestId('room-name'), { target: { value: 'Brad' } });
  fireEvent.click(screen.getByText('Create room'));
  await settle();
  expect(screen.getByRole('alert')).toHaveTextContent('Game rooms aren\'t available yet. Your card works as usual.');
  expect(localStorage.getItem('QwixxRoom')).toBeNull();
  fireEvent.click(screen.getByText('Close'));
  fireEvent.click(screen.getByTestId('red-0'));
  await waitFor(() => expect(screen.getByTestId('total-score')).toHaveTextContent('1'));
});

test('a remembered room that is now denied is dropped quietly', async () => {
  fake.deny = /^rooms\//;
  localStorage.setItem('QwixxRoom', JSON.stringify({ code: 'KQWX', name: 'Amy', round: 0 }));
  renderApp();
  await settle();
  expect(screen.queryByTestId('room-players')).not.toBeInTheDocument();
  expect(localStorage.getItem('QwixxRoom')).toBeNull();
});

// ---- Host handoff
const at = (ms) => ({ toMillis: () => ms });
const ago = (s) => at(Date.now() - s * 1000);

/** Brad creates a room; returns its code. */
const createRoom = async () => {
  renderApp();
  await settle();
  fireEvent.click(screen.getByTestId('RoomIcon'));
  fireEvent.change(await screen.findByTestId('room-name'), { target: { value: 'Brad' } });
  fireEvent.click(screen.getByText('Create room'));
  await settle();
  return screen.getByTestId('room-code').textContent;
};

test('the room dialog marks the host; only the host sees "Make host"', async () => {
  await joinKQWX();
  const results = screen.getByTestId('room-results');
  expect(within(results).getByText('Maggie').closest('td')).toHaveTextContent('Maggie👑 host');
  expect(screen.getAllByTestId('host-label')).toHaveLength(1);
  expect(screen.queryByText('Make host')).not.toBeInTheDocument();
});

test('the host makes another player host; the house-rules switch goes with it', async () => {
  const code = await createRoom();
  await remote(`rooms/${code}/players/maggie`, otherPlayer({ joinedAt: ago(5), updatedAt: ago(5) }));
  expect(screen.getByTestId('host-label').closest('td')).toHaveTextContent('Brad');
  fireEvent.click(screen.getByTestId('make-host-maggie'));
  await settle();
  expect(fake.calls).toContainEqual(['updateDoc', `rooms/${code}`, { hostUid: 'maggie' }]);
  expect(fake.docs.get(`rooms/${code}`).hostUid).toBe('maggie');
  expect(screen.getByTestId('host-label').closest('td')).toHaveTextContent('Maggie');
  expect(screen.queryByText('"6-7" rule for this room')).not.toBeInTheDocument();
  expect(screen.getByText('"6-7" rule: on (set by the host)')).toBeInTheDocument();
  expect(screen.queryByText('Make host')).not.toBeInTheDocument();
  expect(screen.queryByText('Rematch')).not.toBeInTheDocument();
});

test('a host leaving passes the room to the earliest-joined player still there', async () => {
  const code = await createRoom();
  await remote(`rooms/${code}/players/late`, otherPlayer({ name: 'Late', joinedAt: ago(10), updatedAt: ago(1) }));
  await remote(`rooms/${code}/players/early`, otherPlayer({ name: 'Early', joinedAt: ago(60), updatedAt: ago(1) }));
  fireEvent.click(screen.getByText('Leave room'));
  await settle();
  expect(fake.docs.get(`rooms/${code}`).hostUid).toBe('early');
  expect(fake.docs.has(`rooms/${code}/players/anon-1`)).toBe(false);
  expect(screen.queryByTestId('room-players')).not.toBeInTheDocument();
});

test('a host leaving an empty room leaves it as it is', async () => {
  const code = await createRoom();
  fireEvent.click(screen.getByText('Leave room'));
  await settle();
  expect(fake.docs.get(`rooms/${code}`).hostUid).toBe('anon-1');
  expect(fake.calls.filter(([name, path, data]) => name === 'updateDoc' && data && 'hostUid' in data)).toEqual([]);
});

test('a host whose app has been away 2+ minutes is replaced by the earliest-joined active player', async () => {
  fake.docs.set('rooms/KQWX/players/maggie', otherPlayer({ joinedAt: ago(600), updatedAt: ago(30) }));
  await joinKQWX();
  expect(fake.docs.get('rooms/KQWX').hostUid).toBe('maggie');
  await remote('rooms/KQWX/players/maggie', otherPlayer({ joinedAt: ago(600), updatedAt: ago(180) }));
  expect(fake.calls).toContainEqual(['transaction.update', 'rooms/KQWX', { hostUid: 'anon-1' }]);
  expect(fake.docs.get('rooms/KQWX').hostUid).toBe('anon-1');
  expect(screen.getByText('"6-7" rule for this room')).toBeInTheDocument();
});

test('an absent host is not claimed by a later joiner while an earlier one is active', async () => {
  fake.docs.set('rooms/KQWX/players/maggie', otherPlayer({ joinedAt: ago(600), updatedAt: ago(30) }));
  fake.docs.set('rooms/KQWX/players/bob', otherPlayer({ name: 'Bob', joinedAt: ago(300), updatedAt: ago(5) }));
  await joinKQWX();
  await remote('rooms/KQWX/players/maggie', otherPlayer({ joinedAt: ago(600), updatedAt: ago(180) }));
  expect(fake.calls.filter(([name]) => name === 'transaction.update')).toEqual([]);
  expect(fake.docs.get('rooms/KQWX').hostUid).toBe('maggie');
});

test('host writes refused (new rules not published): no crash, the host just stays', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  fake.denyWrite = (path, data) => path === 'rooms/KQWX' && 'hostUid' in data;
  fake.docs.set('rooms/KQWX/players/maggie', otherPlayer({ joinedAt: ago(600), updatedAt: ago(30) }));
  await joinKQWX();
  await remote('rooms/KQWX/players/maggie', otherPlayer({ joinedAt: ago(600), updatedAt: ago(180) }));
  expect(fake.docs.get('rooms/KQWX').hostUid).toBe('maggie');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText('"6-7" rule: on (set by the host)')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Close'));
  fireEvent.click(screen.getByTestId('red-0'));
  await settle();
  expect(screen.getByTestId('room-players')).toHaveTextContent('Amy 1');
  warn.mockRestore();
});

test('the app refreshes its entry about every 30 s while visible', async () => {
  const intervals = [];
  const realSetInterval = window.setInterval;
  const spy = jest.spyOn(window, 'setInterval').mockImplementation((cb, ms, ...rest) => {
    intervals.push({ cb, ms });
    return realSetInterval(() => {}, 1e9, ...rest);
  });
  try {
    await joinKQWX();
  } finally {
    spy.mockRestore();
  }
  const beat = intervals.find((t) => t.ms === 30 * 1000);
  expect(beat).toBeDefined();
  const beats = () => fake.calls.filter(([name, path, data]) => name === 'updateDoc'
    && path === 'rooms/KQWX/players/anon-1' && Object.keys(data).join() === 'updatedAt');
  // let the join's own card write go out first (a pending one already counts as a heartbeat)
  await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
  expect(beats()).toHaveLength(0);
  act(() => beat.cb());
  await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
  expect(beats()).toHaveLength(1);
  // hidden: no write
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  try {
    act(() => beat.cb());
    await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
    expect(beats()).toHaveLength(1);
  } finally {
    delete document.visibilityState;
  }
});
