/* Lets Android Chrome offer Install. Requests stay on the network.
   Shell v13. A new worker takes over so an older worker cannot keep serving a cached copy.
   Activating drops older caches so a refresh picks up the in-app update prompt.
   Each deploy must bump version.json, CGF_VERSION in index.html, sw.js?v, and CGF_SHELL together. */
var CGF_SHELL = "cgf-shell-v13";
self.addEventListener("install", function () {
  self.skipWaiting();
});
self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key === CGF_SHELL) return Promise.resolve();
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});
self.addEventListener("fetch", function () {});

/* Message and call alerts. The edge function notify-new-message sends
   { title, body, tag, url } (calls add kind: "call", requireInteraction).
   One tag per conversation, so a newer alert replaces the older one
   instead of stacking. */
self.addEventListener("push", function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : "" }; }
  var title = data.title || "Curly Gurl Fitness";
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || "You have a new message.",
    tag: data.tag || "cgf-chat",
    renotify: true,
    requireInteraction: !!data.requireInteraction,
    vibrate: data.kind === "call" ? [400, 200, 400, 200, 400] : undefined,
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    data: { url: data.url || "./#coach" }
  }));
});
self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var target = new URL((event.notification.data && event.notification.data.url) || "./#coach", self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(self.registration.scope) === 0 && "focus" in c) {
          c.postMessage({ type: "cgf-open", url: target });
          return c.focus();
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : null;
    })
  );
});
