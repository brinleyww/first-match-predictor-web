// Keeps the app's own files on the phone so it opens with no signal. Matches are kept by store.js.
const FILES = ["./", "index.html", "style.css", "app.js", "model.js", "draft.js", "data.js", "store.js", "regions.js", "search.js", "icon.png", "manifest.webmanifest"];
const NAME = "app-1";

self.addEventListener("install", (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));

self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

// the newest files when there's a connection, the saved ones when there isn't
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(NAME).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
