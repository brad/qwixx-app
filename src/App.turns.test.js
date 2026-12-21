import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';
import { ThemeProvider } from '@mui/material/styles';
import Theme from './Theme';
import { fake } from './testUtils/fakeFirebase';

// Dice entry, highlights and turn rules in game rooms.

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
const at = (ms) => ({ toMillis: () => ms });
const ago = (s) => at(Date.now() - s * 1000);
const otherPlayer = (extra = {}) => ({ name: 'Maggie', score: 12, strikes: 0, card: blankCard, round: 0, joinedAt: ago(60), ...extra });
const dice = (o = {}) => ({ w1: 3, w2: 4, red: 2, yellow: 6, green: 1, blue: 5, by: 'maggie', at: 1000, ...o });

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

const checked = (id) => screen.getByTestId(id).getAttribute('aria-checked') === 'true';

/** I (Amy) join Maggie's room KQWX; it is Maggie's roll. */
const joinAsGuest = async () => {
  fake.docs.set('rooms/KQWX', room({ turnUid: 'maggie' }));
  fake.docs.set('rooms/KQWX/players/maggie', otherPlayer());
  renderApp();
  await settle();
  fireEvent.click(screen.getByTestId('RoomIcon'));
  fireEvent.change(await screen.findByTestId('room-name'), { target: { value: 'Amy' } });
  fireEvent.change(screen.getByTestId('room-code-input'), { target: { value: 'kqwx' } });
  fireEvent.click(screen.getByText('Join'));
  await settle();
  fireEvent.click(screen.getByText('Close'));
};

/** I (Brad) create a room and Maggie joins; it is my roll. Returns the code. */
const hostWithMaggie = async () => {
  renderApp();
  await settle();
  fireEvent.click(screen.getByTestId('RoomIcon'));
  fireEvent.change(await screen.findByTestId('room-name'), { target: { value: 'Brad' } });
  fireEvent.click(screen.getByText('Create room'));
  await settle();
  const code = screen.getByTestId('room-code').textContent;
  fireEvent.click(screen.getByText('Close'));
  await remote(`rooms/${code}/players/maggie`, otherPlayer({ joinedAt: ago(5) }));
  return code;
};

const sendMyRoll = async (code, o = {}) => {
  await remote(`rooms/${code}`, { ...fake.docs.get(`rooms/${code}`), roll: dice({ by: 'anon-1', ...o }) });
};

beforeEach(() => {
  landscape();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

test('solo: no tray, no glow, no limits, strikes as before', async () => {
  renderApp();
  await settle();
  expect(screen.queryByTestId('dice-tray')).not.toBeInTheDocument();
  expect(screen.queryByTestId('dice-open')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('red-0'));
  fireEvent.click(screen.getByTestId('red-3'));
  fireEvent.click(screen.getByTestId('yellow-1'));
  fireEvent.click(screen.getByTestId('strike-0'));
  fireEvent.click(screen.getByTestId('strike-1'));
  expect(checked('red-0') && checked('red-3') && checked('yellow-1')).toBe(true);
  expect(checked('strike-0') && checked('strike-1')).toBe(true);
  expect(document.querySelectorAll('[data-highlight]')).toHaveLength(0);
  expect(screen.queryByTestId('turn-toast')).not.toBeInTheDocument();
  fireEvent.click(screen.getByTestId('strike-1'));
  expect(checked('strike-1')).toBe(false);
  expect(fake.calls.filter(([name]) => ['setDoc', 'updateDoc'].includes(name))).toEqual([]);
});

test('the tray opens for the roller only; dice entered by tapping numbers and sent to the room', async () => {
  const code = await hostWithMaggie();
  expect(screen.getByTestId('dice-tray')).toBeInTheDocument();
  ['3', '4', '2', '6', '1', '5'].forEach((v) => fireEvent.click(screen.getByTestId(`dice-key-${v}`)));
  expect(screen.getByTestId('die-w1')).toHaveTextContent('3');
  expect(screen.getByTestId('die-blue')).toHaveTextContent('5');
  fireEvent.click(screen.getByTestId('dice-send'));
  await act(async () => { fake.flush(); });
  await settle();
  expect(fake.docs.get(`rooms/${code}`).roll).toMatchObject({ w1: 3, w2: 4, red: 2, yellow: 6, green: 1, blue: 5, by: 'anon-1' });
  expect(fake.calls.find(([name, , data]) => name === 'updateDoc' && data && data.roll)[2]).toEqual({ roll: expect.any(Object) });
  expect(screen.queryByTestId('dice-tray')).not.toBeInTheDocument();
  expect(screen.getByTestId('room-roll')).toHaveTextContent('⚪3 ⚪4 🔴2 🟡6 🟢1 🔵5');
  expect(screen.getByTestId('dice-open')).toHaveTextContent('Edit');
});

test('"Roll for me" fills every die; a locked row has no die', async () => {
  const code = await hostWithMaggie();
  await remote(`rooms/${code}`, { ...fake.docs.get(`rooms/${code}`), locks: { red: true, yellow: false, green: false, blue: false } });
  fireEvent.click(screen.getByTestId('dice-random'));
  expect(screen.queryByTestId('die-red')).not.toBeInTheDocument();
  ['w1', 'w2', 'yellow', 'green', 'blue'].forEach((k) => expect(screen.getByTestId(`die-${k}`).textContent).toMatch(/^[1-6]$/));
  fireEvent.click(screen.getByTestId('dice-send'));
  await settle();
  expect(fake.docs.get(`rooms/${code}`).roll.red).toBeNull();
  expect(screen.getByTestId('room-roll')).not.toHaveTextContent('🔴');
});

test('a non-roller gets no tray but sees the roll', async () => {
  await joinAsGuest();
  expect(screen.queryByTestId('dice-tray')).not.toBeInTheDocument();
  expect(screen.queryByTestId('dice-open')).not.toBeInTheDocument();
  await remote('rooms/KQWX', room({ turnUid: 'maggie', roll: dice() }));
  expect(screen.getByTestId('room-roll')).toHaveTextContent('⚪3 ⚪4 🔴2 🟡6 🟢1 🔵5');
  // a roll left from an earlier turn (not the roller's) is ignored
  await remote('rooms/KQWX', room({ turnUid: 'maggie', roll: dice({ by: 'zed' }) }));
  expect(screen.queryByTestId('room-roll')).not.toBeInTheDocument();
});

test('non-roller: the white sum glows; one mark, only there; undo frees it', async () => {
  await joinAsGuest();
  await remote('rooms/KQWX', room({ turnUid: 'maggie', roll: dice() }));
  // 3 + 4 = 7 glows in every row
  ['red-5', 'yellow-5', 'green-5', 'blue-5'].forEach((id) => expect(screen.getByTestId(id)).toHaveAttribute('data-highlight', 'white'));
  expect(document.querySelectorAll('[data-highlight="color"]')).toHaveLength(0);

  fireEvent.click(screen.getByTestId('red-6'));
  expect(checked('red-6')).toBe(false);
  expect(screen.getByTestId('turn-toast')).toHaveTextContent('Only the white dice sum');
  expect(screen.getByTestId('red-6').className).toMatch(/qwixx-shake/);

  fireEvent.click(screen.getByTestId('red-5'));
  expect(checked('red-5')).toBe(true);
  expect(document.querySelectorAll('[data-highlight]')).toHaveLength(0);
  fireEvent.click(screen.getByTestId('yellow-5'));
  expect(checked('yellow-5')).toBe(false);
  expect(screen.getByTestId('turn-toast')).toHaveTextContent('One mark per turn');

  fireEvent.click(screen.getByTestId('undo'));
  expect(checked('red-5')).toBe(false);
  expect(screen.getByTestId('yellow-5')).toHaveAttribute('data-highlight', 'white');
  fireEvent.click(screen.getByTestId('yellow-5'));
  expect(checked('yellow-5')).toBe(true);
});

test('before the dice are sent, number marks are free; strikes still roller-only', async () => {
  await joinAsGuest();
  fireEvent.click(screen.getByTestId('red-0'));
  fireEvent.click(screen.getByTestId('red-2'));
  expect(checked('red-0') && checked('red-2')).toBe(true);
  expect(document.querySelectorAll('[data-highlight]')).toHaveLength(0);
  fireEvent.click(screen.getByTestId('strike-0'));
  expect(checked('strike-0')).toBe(false);
  expect(screen.getByTestId('turn-toast')).toHaveTextContent('Only the roller takes strikes');
});

test('a new turn clears my marks count', async () => {
  await joinAsGuest();
  await remote('rooms/KQWX', room({ turnUid: 'maggie', roll: dice() }));
  fireEvent.click(screen.getByTestId('red-5'));
  await remote('rooms/KQWX', room({ turnUid: 'maggie', roll: dice({ at: 2000, w1: 6, w2: 6 }) }));
  // 12 needs 5 X's on red; yellow is open
  expect(screen.getByTestId('yellow-10')).not.toHaveAttribute('data-highlight');
  await remote('rooms/KQWX', room({ turnUid: 'maggie', roll: dice({ at: 3000, w1: 4, w2: 4 }) }));
  expect(screen.getByTestId('red-6')).toHaveAttribute('data-highlight', 'white');
  fireEvent.click(screen.getByTestId('red-6'));
  expect(checked('red-6')).toBe(true);
});

test('roller: white step, then one color combo (dashed glow), then nothing', async () => {
  const code = await hostWithMaggie();
  fireEvent.click(screen.getByTestId('dice-close'));
  await sendMyRoll(code);
  // white 7 glows white; red combos 5 and 6 (3+2, 4+2) glow as color
  expect(screen.getByTestId('red-5')).toHaveAttribute('data-highlight', 'white');
  expect(screen.getByTestId('red-3')).toHaveAttribute('data-highlight', 'color');
  expect(screen.getByTestId('red-4')).toHaveAttribute('data-highlight', 'color');
  expect(screen.getByTestId('red-4').className).toMatch(/qwixx-glow-color/);
  expect(screen.getByTestId('red-5').className).toMatch(/qwixx-glow-white/);

  fireEvent.click(screen.getByTestId('yellow-5')); // white 7
  expect(checked('yellow-5')).toBe(true);
  expect(document.querySelectorAll('[data-highlight="white"]')).toHaveLength(0);
  // yellow combos: 3+6=9, 4+6=10 (right of the 7)
  expect(screen.getByTestId('yellow-8')).toHaveAttribute('data-highlight', 'color');
  fireEvent.click(screen.getByTestId('yellow-8'));
  expect(checked('yellow-8')).toBe(true);
  expect(document.querySelectorAll('[data-highlight]')).toHaveLength(0);
  fireEvent.click(screen.getByTestId('blue-3'));
  expect(checked('blue-3')).toBe(false);
  expect(screen.getByTestId('turn-toast')).toHaveTextContent('Two marks per turn');
  // no strike after a mark
  fireEvent.click(screen.getByTestId('strike-0'));
  expect(checked('strike-0')).toBe(false);
  expect(screen.getByTestId('turn-toast')).toHaveTextContent('No strike after a mark');
});

test('roller skipping the white step: a combo first ends the marks', async () => {
  const code = await hostWithMaggie();
  fireEvent.click(screen.getByTestId('dice-close'));
  await sendMyRoll(code);
  fireEvent.click(screen.getByTestId('red-3')); // 3+2 combo
  expect(checked('red-3')).toBe(true);
  expect(document.querySelectorAll('[data-highlight]')).toHaveLength(0);
  fireEvent.click(screen.getByTestId('yellow-5'));
  expect(checked('yellow-5')).toBe(false);
});

test('the 6-7 rule still marks the 8 and it doesn\'t count against the roller', async () => {
  const code = await hostWithMaggie();
  fireEvent.click(screen.getByTestId('dice-close'));
  // white 3+3 = 6; red die 1: 3+1 = 4 ... use red 4: 3+4 = 7
  await sendMyRoll(code, { w1: 3, w2: 3, red: 4 });
  fireEvent.click(screen.getByTestId('red-4')); // 6 (white)
  fireEvent.click(screen.getByTestId('red-5')); // 7 (color)
  await settle();
  expect(checked('red-6')).toBe(true); // automatic 8
  // undo the 8 and the 7: the color slot is free again
  fireEvent.click(screen.getByTestId('undo'));
  expect(checked('red-6')).toBe(false);
  fireEvent.click(screen.getByTestId('undo'));
  expect(checked('red-5')).toBe(false);
  expect(screen.getByTestId('red-5')).toHaveAttribute('data-highlight', 'color');
});

test('roller pressing Done with nothing crossed: "Take a strike?" (Cancel stays, Yes strikes and passes)', async () => {
  const code = await hostWithMaggie();
  fireEvent.click(screen.getByTestId('dice-close'));
  await sendMyRoll(code);
  fireEvent.click(screen.getByTestId('turn-pass'));
  expect(await screen.findByTestId('strike-prompt')).toHaveTextContent('Take a strike?');
  fireEvent.click(screen.getByText('Cancel'));
  await settle();
  expect(fake.docs.get(`rooms/${code}`).turnUid).toBe('anon-1');
  expect(checked('strike-0')).toBe(false);

  fireEvent.click(screen.getByTestId('turn-pass'));
  fireEvent.click(await screen.findByTestId('strike-prompt-yes'));
  await act(async () => { fake.flush(); });
  await settle();
  expect(checked('strike-0')).toBe(true);
  expect(fake.docs.get(`rooms/${code}`)).toMatchObject({ turnUid: 'maggie', roll: null });
});

test('roller who crossed something passes without a prompt; a roller may take a strike by tapping', async () => {
  const code = await hostWithMaggie();
  fireEvent.click(screen.getByTestId('dice-close'));
  await sendMyRoll(code);
  fireEvent.click(screen.getByTestId('strike-0'));
  expect(checked('strike-0')).toBe(true);
  // after a strike: no marks, no second strike
  fireEvent.click(screen.getByTestId('red-5'));
  expect(checked('red-5')).toBe(false);
  fireEvent.click(screen.getByTestId('strike-1'));
  expect(checked('strike-1')).toBe(false);
  fireEvent.click(screen.getByTestId('turn-pass'));
  await act(async () => { fake.flush(); });
  await settle();
  expect(screen.queryByTestId('strike-prompt')).not.toBeInTheDocument();
  expect(fake.docs.get(`rooms/${code}`).turnUid).toBe('maggie');
  // older strikes can't be taken back
  fireEvent.click(screen.getByTestId('strike-0'));
  expect(checked('strike-0')).toBe(true);
});

test('the dice button reopens the tray with the sent roll', async () => {
  const code = await hostWithMaggie();
  fireEvent.click(screen.getByTestId('dice-close'));
  expect(screen.queryByTestId('dice-tray')).not.toBeInTheDocument();
  expect(screen.getByTestId('dice-open')).toHaveTextContent('Enter');
  await sendMyRoll(code);
  fireEvent.click(screen.getByTestId('dice-open'));
  expect(screen.getByTestId('die-w1')).toHaveTextContent('3');
  expect(screen.getByTestId('dice-send')).not.toBeDisabled();
});
