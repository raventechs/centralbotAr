/* Service Worker — CentralbotAr v1.1 | RavenTechs | red primero, caché solo como respaldo sin conexión */
var CACHE = 'centralbotar-pwa-v5';
var SHELL = ['/centralbotar.html', '/manifest.json'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).catch(function () {}).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, url = req.url;
  if (req.method !== 'GET') return;
  if (url.indexOf('/.netlify/') !== -1 || /firestore|firebase|googleapis|gstatic|google\.com|anthropic|facebook/.test(url)) return;
  e.respondWith(fetch(req).then(function (res) {
    if (res && res.status === 200 && url.indexOf(self.location.origin) === 0) { var c = res.clone(); caches.open(CACHE).then(function (ca) { ca.put(req, c); }); }
    return res;
  }).catch(function () {
    return caches.match(req).then(function (m) { return m || caches.match('/centralbotar.html'); });
  }));
});

/* ── Avisos push (v1.1): mensaje solo con datos, la notificación la arma este service worker ── */
self.addEventListener('push', function (e) {
  var d = {};
  try { var j = e.data ? e.data.json() : {}; d = j.data || j || {}; } catch (x) { d = {}; }
  var titulo = d.titulo || 'CentralbotAr', urgente = d.urgente === '1';
  e.waitUntil(self.registration.showNotification(titulo, {
    body: d.cuerpo || 'Hay una conversación que necesita a una persona',
    icon: '/icon-192.png', badge: '/icon-192.png', tag: d.tag || 'centralbotar', renotify: true,
    requireInteraction: urgente, vibrate: urgente ? [300, 120, 300, 120, 300] : [200],
    data: { convId: d.convId || '' }
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var conv = (e.notification.data && e.notification.data.convId) || '';
  var url = '/centralbotar.html' + (conv ? '?conv=' + encodeURIComponent(conv) : '');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
    for (var i = 0; i < cs.length; i++) { if (cs[i].url.indexOf('/centralbotar.html') !== -1 && 'focus' in cs[i]) { cs[i].postMessage({ abrirConv: conv }); return cs[i].focus(); } }
    return self.clients.openWindow(url);
  }));
});
