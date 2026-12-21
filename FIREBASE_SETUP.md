# Firebase setup (sign-in and sync)

Google sign-in syncs finished games (History) and settings across devices.
Without Firebase the app works exactly as before, from localStorage only.

## Config

`src/firebaseConfig.js` holds the web config for project `qwixx-app-1d335`.
It is committed on purpose: a Firebase web config only names the project and
is public in every deployed bundle. Access is controlled by the security
rules below and by the authorized domains.

To point a build at another project, or turn sync off, use env vars at build
time (e.g. in `.env.local`, which is git-ignored):

| Field               | Env var                                  |
|---------------------|------------------------------------------|
| `apiKey`            | `REACT_APP_FIREBASE_API_KEY`             |
| `authDomain`        | `REACT_APP_FIREBASE_AUTH_DOMAIN`         |
| `projectId`         | `REACT_APP_FIREBASE_PROJECT_ID`          |
| `storageBucket`     | `REACT_APP_FIREBASE_STORAGE_BUCKET`      |
| `messagingSenderId` | `REACT_APP_FIREBASE_MESSAGING_SENDER_ID` |
| `appId`             | `REACT_APP_FIREBASE_APP_ID`              |
| (turn sync off)     | `REACT_APP_FIREBASE_DISABLED=true`       |

Sign-in needs `apiKey`, `authDomain`, `projectId` and `appId`.

## Console checklist

1. **Authentication → Sign-in method:** enable Google (and Anonymous, used
   later for game rooms).
2. **Authentication → Settings → Authorized domains:** add every host the app
   is served from (`localhost` is there by default), e.g.
   `wanderlandtravelers.github.io`, `brad.github.io`.
3. **Firestore Database:** create it (production mode).
4. **Firestore → Rules:** paste the whole of [`firestore.rules`](firestore.rules)
   over the default rules and click **Publish**. Until then the default
   production rules deny everything: sign-in works, but sync fails with
   `permission-denied` (games still save on the device).

With the Firebase CLI instead: `firebase deploy --only firestore:rules`
(uses `firebase.json`). On Brad's fork the "Deploy to Firebase Hosting"
workflow publishes the rules after every hosting deploy.

## Data

```
users/{uid}                 { settings: { is67RuleEnabled, rowColors }, updatedAt }
users/{uid}/games/{gameId}  { date, score, won, state, updatedAt }
```

`state` is the finished score card as a JSON string (Firestore cannot store
the board's nested arrays). Games saved before ids existed get a
deterministic id from their date and score, so merging never duplicates them.

## Game rooms

Players at the same table join one room; every phone shows each player's
name and total, rows locked on any phone are locked on all of them, and the
game ends for everyone when two rows are locked or anyone has 4 strikes.

- **Create:** room icon (👥, bottom row) → enter a name → **Create room**. The
  dialog shows a 4-letter code (no I, L or O) and a QR code of
  `<this app's URL>?room=CODE`.
- **Join:** scan the QR / open the link, or room icon → type the code →
  **Join**. No Google account needed: guests are signed in anonymously.
- The room is remembered on the device (`QwixxRoom` in localStorage), so a
  reload or a phone waking up drops back into it. **Leave room** goes back
  to solo play. The host sets the 6-7 rule for the room and starts a
  **Rematch** (same room, fresh cards).
- Without a room the app works exactly as before, offline included.

```
rooms/{code}               { hostUid, createdAt, status, settings: { is67RuleEnabled },
                             locks: { red, yellow, green, blue }, round }
rooms/{code}/players/{uid} { name, score, strikes, card: { red, yellow, green, blue },
                             round, joinedAt, updatedAt }
```

`card` holds each row's 12 squares as a bit field (0-4095). Rooms need
**Anonymous** sign-in enabled and the rooms section of `firestore.rules`
published; until then the room dialog says rooms aren't available and solo
play is unaffected. Rooms are never deleted by the app; a Firestore TTL
policy can clean up old ones if they pile up.
