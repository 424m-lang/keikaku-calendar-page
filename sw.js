// 電波がなくても開けるように、ページのファイルだけを端末に置く。通信できるときは必ず新しいものを使う。
// 予定の中身はここには入れない（app.js が端末の localStorage に置く）。
// ページを直したら、下の V と index.html の ?v= を同じ数字に上げる（新しいページと古いスクリプトが混ざらないように）
const V = 3;
const NAME = `keikaku-v${V}`;
const FILES = ['./', 'index.html', `style.css?v=${V}`, `cal.js?v=${V}`, `app.js?v=${V}`];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(NAME).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
