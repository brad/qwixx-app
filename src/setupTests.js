import '@testing-library/jest-dom';
import 'mutationobserver-shim';

// Never load the real Firebase SDK in tests: use the in-memory fake.
jest.mock('firebase/app', () => require('./testUtils/fakeFirebase').app);
jest.mock('firebase/auth', () => require('./testUtils/fakeFirebase').auth);
jest.mock('firebase/firestore', () => require('./testUtils/fakeFirebase').firestore);

beforeEach(() => {
  require('./testUtils/fakeFirebase').fake.reset();
});
