/* eslint-disable no-restricted-globals */

// Service worker for the PWA (react-scripts 5 builds it with Workbox
// InjectManifest). It precaches the app shell so the score card works offline,
// as the react-scripts 3 generated worker did.

import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { precacheAndRoute, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { StaleWhileRevalidate } from 'workbox-strategies';

clientsClaim();

// Every asset the build produced. The build fills in self.__WB_MANIFEST.
precacheAndRoute(self.__WB_MANIFEST);

// Navigations are answered with the cached index.html (single-page app shell).
const fileExtensionRegexp = new RegExp('/[^/?]+\\.[^/]+$');
registerRoute(
  ({ request, url }) => {
    if (request.mode !== 'navigate') {
      return false;
    }
    // Leave /__/auth and other reserved paths to the network.
    if (url.pathname.startsWith('/_') || url.pathname.includes('/__/')) {
      return false;
    }
    // A URL with a file extension is a resource, not a page.
    if (url.pathname.match(fileExtensionRegexp)) {
      return false;
    }
    return true;
  },
  createHandlerBoundToURL(process.env.PUBLIC_URL + '/index.html')
);

// Same-origin images not in the precache, cached as they are used.
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname.endsWith('.png'),
  new StaleWhileRevalidate({
    cacheName: 'images',
    plugins: [new ExpirationPlugin({ maxEntries: 50 })],
  })
);

// Lets the page activate a waiting update (registration posts SKIP_WAITING).
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
