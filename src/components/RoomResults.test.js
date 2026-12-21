import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import RoomResults from './RoomResults';

const players = [
  { uid: 'h', name: 'Hana', score: 9 },
  { uid: 'me', name: 'Brad', score: 4 },
  { uid: 'b', name: 'Bob', score: 1 },
];

test('without host props it is the plain ranked list (end-of-game results)', () => {
  render(<RoomResults players={players} myUid="me" />);
  expect(screen.getByTestId('room-results')).toHaveTextContent('1.Hana92.Brad43.Bob1');
  expect(screen.queryByTestId('host-label')).not.toBeInTheDocument();
  expect(screen.queryByText('Make host')).not.toBeInTheDocument();
});

test('marks the host and offers "Make host" for every other player', () => {
  const onMakeHost = jest.fn();
  render(<RoomResults players={players} myUid="h" hostUid="h" onMakeHost={onMakeHost} />);
  expect(screen.getByTestId('host-label').closest('td')).toHaveTextContent('Hana👑 host');
  expect(screen.queryByTestId('make-host-h')).not.toBeInTheDocument();
  expect(screen.getAllByText('Make host')).toHaveLength(2);
  fireEvent.click(screen.getByTestId('make-host-b'));
  expect(onMakeHost).toHaveBeenCalledWith('b');
});
