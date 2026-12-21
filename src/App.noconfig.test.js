import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';
import { ThemeProvider } from '@mui/material/styles';
import Theme from './Theme';
import { fake } from './testUtils/fakeFirebase';

// No Firebase config (e.g. REACT_APP_FIREBASE_DISABLED=true).
jest.mock('./firebaseConfig', () => ({
  __esModule: true,
  default: null,
  isFirebaseConfigured: () => false,
}));

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 600 });
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 800 });
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query) => ({
      matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }),
  });
  localStorage.clear();
});

test('without a Firebase config the app works locally and hides sign-in', async () => {
  const { container } = render(<ThemeProvider theme={Theme}><App /></ThemeProvider>);

  fireEvent.click(screen.getByTestId('SettingsIcon'));
  expect(await screen.findByText('Settings')).toBeInTheDocument();
  expect(screen.queryByText('Sign in with Google')).not.toBeInTheDocument();
  expect(screen.queryByTestId('account-section')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Cancel'));

  [0, 1, 2, 3].forEach((i) => fireEvent.click(screen.getByTestId(`strike-${i}`)));
  fireEvent.click(await screen.findByText('No'));
  await waitFor(() => expect(JSON.parse(localStorage.getItem('QuixxHistory') || '[]')).toHaveLength(1));

  fireEvent.click(container.querySelector('.fa-trophy'));
  expect(await screen.findByText(/1 games/)).toBeInTheDocument();
  // the Firebase SDK was never used
  expect(fake.calls).toEqual([]);
});
