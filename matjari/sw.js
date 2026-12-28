const CACHE = "matjari-v1.0.10";
const SHELL = ["./", "index.html", "app.css?v=1.0.10", "app.js?v=1.0.10", "bg-remove.js?v=1.0.10", "manifest.webmanifest", "icon.svg"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(m => m || caches.match("index.html")))
  );
});

/* Push notifications (v1.0.10): orders, admin messages, subscription
   decisions for sellers; seller messages, subscription requests and
   store reports for إدارة المتجر. Tap opens the relevant screen. */
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "متجري 🧺", {
    body: d.body || "عندك تحديث جديد في متجري",
    icon: "icon.svg",
    badge: "icon.svg",
    dir: "rtl",
    lang: "ar",
    tag: d.tag || "matjari",
    renotify: true,
    data: { url: d.url || "./#/dashboard" }
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || "./#/dashboard", self.location.href).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        w.postMessage({ type: "matjari-open", url: target });
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
