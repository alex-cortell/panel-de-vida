/* Funciona sin conexión. Primero intenta la red para recibir las mejoras. */
const CACHE = "mi-panel-4";
const FILES = ["./", "index.html", "styles.css", "app.js", "icons.js", "font.woff2", "manifest.webmanifest", "icon-192.png", "apple-touch-icon.png", "mark.svg"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
