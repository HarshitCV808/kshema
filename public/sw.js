// Offline support: the app shell is cached, so medicines and readings work without internet.
// Health data already lives in the browser; only the AI (/api/*) needs a connection.
const CACHE = "kshema-v10";
const SHELL = [
  "./", "index.html", "styles.css", "fonts.css", "app.js", "ui.js", "logic.js", "i18n.js", "strings-extra.js", "cloud.js",
  "icon.svg", "manifest.webmanifest",
  // the fonts every screen needs, so headings and Kannada/Hindi text look right offline
  "fonts/bricolage-grotesque-latin.woff2", "fonts/Hind-400-latin.woff2", "fonts/Hind-600-latin.woff2",
  "fonts/HindMysuru-400-kannada.woff2", "fonts/HindMysuru-600-kannada.woff2", "fonts/BalooTamma2-700-kannada.woff2",
  "fonts/Hind-400-devanagari.woff2", "fonts/Hind-600-devanagari.woff2", "fonts/Baloo2-700-devanagari.woff2",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Network first so updates show at once; the cache answers when offline, and also when the network
// is too slow (weak mobile data that neither loads nor fails), so the app never hangs on opening.
// Fonts are cached on first use.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  const net = fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  });
  const cached = () => caches.match(e.request).then((hit) => hit || caches.match("index.html"));
  const slow = new Promise((ok) => setTimeout(ok, 2500)).then(() => caches.match(e.request)).then((hit) => hit || net);
  e.respondWith(Promise.race([net, slow]).catch(cached));
});
