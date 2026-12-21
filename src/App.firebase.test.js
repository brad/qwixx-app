import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

/** Ends the game with four strikes and records a win. */
const finishGame = async () => {
  [0, 1, 2, 3].forEach((i) => fireEvent.click(screen.getByTestId(`strike-${i}`)));
  fireEvent.click(await screen.findByText('Yes!'));
};

const brad = { uid: 'u1', displayName: 'Brad Pitcher', photoURL: null, email: 'b@example.com', isAnonymous: false };

beforeEach(() => {
  landscape();
  localStorage.clear();
});

test('signed in: a finished game is saved on the device and in Firestore', async () => {
  fake.currentUser = brad;
  renderApp();
  fireEvent.click(screen.getByTestId('SettingsIcon'));
  expect(await screen.findByText('Brad Pitcher')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Cancel'));

  await finishGame();

  const local = JSON.parse(localStorage.getItem('QuixxHistory'));
  expect(local).toHaveLength(1);
  expect(local[0].id).toEqual(expect.any(String));
  expect(local[0].score).toBe(-20);
  expect(local[0].state.account).toBeUndefined();
  await waitFor(() => expect(fake.docs.get(`users/u1/games/${local[0].id}`)).toMatchObject({ score: -20, won: true }));
});

test('signed out: Settings offers Google sign-in, and signing in shows the account', async () => {
  fake.nextUser = brad;
  renderApp();
  fireEvent.click(screen.getByTestId('SettingsIcon'));
  fireEvent.click(await screen.findByText('Sign in with Google'));
  expect(await screen.findByText('Brad Pitcher')).toBeInTheDocument();

  fireEvent.click(screen.getByText('Sign out'));
  expect(await screen.findByText('Sign in with Google')).toBeInTheDocument();
});

test('signed out: games are only saved on the device', async () => {
  renderApp();
  await finishGame();
  expect(JSON.parse(localStorage.getItem('QuixxHistory'))).toHaveLength(1);
  await new Promise((r) => setTimeout(r, 0));
  expect(fake.calls.filter(([name]) => name === 'setDoc')).toEqual([]);
});

test('History shows games synced from another device', async () => {
  fake.currentUser = brad;
  fake.docs.set('users/u1/games/from-tablet', {
    date: '2026-12-18T12:00:00.000Z', score: 77, won: true, state: 'null',
  });
  const { container } = renderApp();
  fireEvent.click(container.querySelector('.fa-trophy'));
  expect(await screen.findByText('77')).toBeInTheDocument();
});
