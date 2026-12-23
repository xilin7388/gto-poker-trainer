import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

function collectPublicUrls(publicDir: string, base = ''): string[] {
  if (!fs.existsSync(publicDir)) return [];
  const urls: string[] = [];
  for (const entry of fs.readdirSync(publicDir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const full = path.join(publicDir, entry.name);
    if (entry.isDirectory()) {
      urls.push(...collectPublicUrls(full, rel));
    } else if (entry.isFile() && entry.name !== 'sw.js' && !entry.name.endsWith('.map')) {
      urls.push('/' + rel);
    }
  }
  return urls;
}

function offlinePwaPlugin(): Plugin {
  return {
    name: 'gto-offline-pwa-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const precacheUrls = new Set<string>([
        '/',
        '/index.html',
        '/manifest.webmanifest',
        '/icon.svg',
      ]);

      const publicDir = path.resolve(__dirname, 'public');
      for (const pubUrl of collectPublicUrls(publicDir)) {
        precacheUrls.add(pubUrl);
      }

      for (const fileName of Object.keys(bundle)) {
        if (!fileName.endsWith('.map')) {
          precacheUrls.add('/' + fileName);
        }
      }

      const buildVersion = Date.now().toString(36);
      const cacheName = `gto-poker-v-${buildVersion}`;
      const urlsJson = JSON.stringify(Array.from(precacheUrls), null, 2);

      const swCode = `// Auto-generated offline-first Service Worker for GTO Poker Trainer
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${urlsJson};

function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            fetch(new Request(url, { cache: 'reload' })).then((res) => {
              if (!res.ok) {
                throw new Error('Precache failed for ' + url + ': ' + res.status);
              }
              return cache.put(url, res);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('gto-poker-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never intercept service worker update checks
  if (url.origin === self.location.origin && url.pathname === '/sw.js') {
    return;
  }

  // Navigation requests: network-first with 3s timeout & captive-portal HTML guard
  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(
      fetchWithTimeout(req, 3000)
        .then((res) => {
          const sameOriginTarget = !res.redirected || new URL(res.url).origin === self.location.origin;
          const contentType = res.headers.get('content-type') || '';
          if (!res.ok || !sameOriginTarget || !contentType.includes('text/html')) {
            throw new Error('Unexpected navigation response');
          }
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put('/index.html', copy));
          return res;
        })
        .catch(() =>
          caches.open(CACHE_NAME)
            .then((c) => c.match('/index.html', { ignoreVary: true }))
            .then((hit) => hit || caches.match('/index.html', { ignoreVary: true }))
            .then((hit) => hit || new Response('Offline cache missing. Reconnect and reload once.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            }))
        )
    );
    return;
  }

  // Same-origin static assets: cache-first with ignoreSearch + ignoreVary (handles Vary: Origin on crossorigin module/css)
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME)
        .then((c) => c.match(req, { ignoreSearch: true, ignoreVary: true }))
        .then((hit) => hit || caches.match(req, { ignoreSearch: true, ignoreVary: true }))
        .then((cached) => {
          if (cached) return cached;
          return fetch(req)
            .then((res) => {
              if (res && res.ok) {
                const copy = res.clone();
                caches.open(CACHE_NAME).then((c) => c.put(url.pathname, copy));
              }
              return res;
            })
            .catch(() => new Response('', { status: 503 }));
        })
    );
    return;
  }

  // Optional external fonts: cache-first with 2s timeout so offline/plane Wi-Fi never stalls
  if (url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com')) {
    event.respondWith(
      caches.open(CACHE_NAME)
        .then((c) => c.match(req, { ignoreVary: true }))
        .then((cached) => {
          if (cached) return cached;
          return fetchWithTimeout(req, 2000)
            .then((res) => {
              if (res && res.ok) {
                const copy = res.clone();
                caches.open(CACHE_NAME).then((c) => c.put(req, copy));
              }
              return res;
            })
            .catch(() =>
              new Response('', {
                status: 200,
                headers: {
                  'Content-Type': url.hostname.includes('googleapis')
                    ? 'text/css'
                    : 'application/octet-stream',
                },
              })
            );
        })
    );
  }
});
`;

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: swCode,
      });
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), offlinePwaPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
