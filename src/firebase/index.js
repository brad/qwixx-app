// Entry point for sign-in and sync. The Firebase SDK lives in a separate
// chunk (./cloud) that is only loaded when Firebase is configured, so the
// score card itself loads and works offline exactly as before.
import firebaseConfig, { isFirebaseConfigured } from '../firebaseConfig';

export const cloudAvailable = () => isFirebaseConfigured(firebaseConfig);

/**
 * Starts sign-in and sync.
 * @param {Object} handlers see ./cloud start()
 * @returns {Promise<Object|null>} the cloud controller, or null when unavailable
 */
export const startCloud = (handlers) => {
  if (!cloudAvailable()) {
    return Promise.resolve(null);
  }
  return import(/* webpackChunkName: "cloud" */ './cloud')
    .then((cloud) => cloud.start(firebaseConfig, handlers))
    .catch((error) => {
      console.error('Sign-in and sync are unavailable:', error);
      return null;
    });
};
