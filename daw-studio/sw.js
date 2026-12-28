// 織音AI線上編曲製作 PWA Service Worker
// 目標：安靜更新（network-first）＋離線時仍能開啟已快取過的介面與程式模組。
// 所有同站資源都先試網路，拿到新檔就順手更新快取；只有離線或網路失敗時才退回快取，
// 避免像以前 cache-first 那樣：HTML 已更新、JS 還是舊版，按鈕看起來沒有反應。
const CACHE = 'zhiyin-daw-v3';
const CORE = ['./', './index.html', './daw.css', './js/main.js', './js/virtual-piano.js', './js/mobile-ui.js', './manifest.webmanifest'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(new URL('./', self.location.href).pathname)) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html').then(r => r || Response.error()))
    );
    return;
  }

  event.respondWith(
    fetch(req).then(res => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req).then(r => r || Response.error()))
  );
});
