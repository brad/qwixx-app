// Firebase web config for the Qwixx app (project qwixx-app-1d335).
//
// A Firebase web config is not a secret: it only names the project. Access is
// controlled by the Firestore security rules (firestore.rules) and by the
// authorized domains in the Firebase console.
//
// Any field can be overridden at build time with a REACT_APP_FIREBASE_* env
// var (e.g. in .env.local). REACT_APP_FIREBASE_DISABLED=true turns sign-in and
// sync off; the app then works fully offline from localStorage, as before.

const defaultConfig = {
  apiKey: 'AIzaSyBLM3UV1CrRmk4MIZiJLNLCJy6R5XxeKmY',
  authDomain: 'qwixx.happylittlecodes.com', // custom auth domain (Firebase Hosting); was qwixx-app-1d335.firebaseapp.com
  projectId: 'qwixx-app-1d335',
  storageBucket: 'qwixx-app-1d335.firebasestorage.app',
  messagingSenderId: '766804627771',
  appId: '1:766804627771:web:f2716e1772f0bce040a71e',
};

const env = process.env;
const fromEnv = {
  apiKey: env.REACT_APP_FIREBASE_API_KEY,
  authDomain: env.REACT_APP_FIREBASE_AUTH_DOMAIN,
  projectId: env.REACT_APP_FIREBASE_PROJECT_ID,
  storageBucket: env.REACT_APP_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.REACT_APP_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.REACT_APP_FIREBASE_APP_ID,
};

const buildConfig = () => {
  if (env.REACT_APP_FIREBASE_DISABLED === 'true') {
    return null;
  }
  const config = { ...defaultConfig };
  Object.keys(fromEnv).forEach((key) => {
    if (fromEnv[key]) {
      config[key] = fromEnv[key];
    }
  });
  return config;
};

/** The Firebase web config, or null when Firebase is turned off. */
const firebaseConfig = buildConfig();

/** True when the config has every field sign-in and Firestore need. */
export const isFirebaseConfigured = (config = firebaseConfig) => Boolean(
  config && config.apiKey && config.authDomain && config.projectId && config.appId
);

export default firebaseConfig;
