/* オフラインでも開けるように、アプリの部品を端末に保存する。
 * 中身を変えたら VERSION の数字を上げる（古い保存が入れ替わる） */
const VERSION = 'lp-v0.7.0';
const FILES = ['./', 'index.html', 'styles.css', 'db.js', 'domain.js', 'vision.js', 'plan.js', 'learn.js', 'ical.js', 'receipt.js', 'statement.js', 'foodtable.js', 'food.js', 'exercise.js', 'muse.js', 'app.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// まずネットから最新を取り、つながらなければ保存しておいたものを使う
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // GitHub Pagesはファイルを10分ほどブラウザに置いておくので、毎回サーバーに新しい版がないか確かめる
    fetch(e.request, { cache: 'no-cache' })
      .then((r) => { const cp = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, cp)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
