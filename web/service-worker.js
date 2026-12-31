// Makes the app work offline. build.mjs fills in the version and the files with their hashes.

const VERSION = '__VERSION__';
const FILES = __FILES__;

const PREFIX = 'timekeeper-blood-';
const CACHE = PREFIX + VERSION;
const addresses = new Set(FILES.map(([path]) => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(FILES.map(([path, integrity]) => new Request(path, { integrity, cache: 'no-cache' }))))));

self.addEventListener('activate', event => event.waitUntil(caches.keys().then(names =>
    Promise.all(names.filter(name => name.startsWith(PREFIX) && name !== CACHE).map(name => caches.delete(name))))));

self.addEventListener('message', event => {
    if (event.data === 'skipWaiting') {
        self.skipWaiting();
    }
});

self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET') {
        return;
    }
    const isPage = request.mode === 'navigate' && request.url.split(/[?#]/)[0] === self.registration.scope;
    if (isPage || addresses.has(request.url)) {
        event.respondWith(caches.open(CACHE)
            .then(cache => cache.match(isPage ? 'index.html' : request))
            .then(cached => cached ?? fetch(request)));
    }
});
