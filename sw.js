/* Lets Android Chrome offer Install. Requests stay on the network.
   A new worker takes over so an older worker cannot keep serving a cached copy. */
self.addEventListener("install", function () {
  self.skipWaiting();
});
self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", function () {});
