/* Lets Android Chrome offer Install. Requests stay on the network.
   Shell v4. A new worker takes over so an older worker cannot keep serving a cached copy.
   Activating drops older caches so a refresh picks up the latest profile bubble plus the logged-out nav and footer. */
var CGF_SHELL = "cgf-shell-v4";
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
