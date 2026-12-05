/* Which local tracker blob belongs to which sign-in.
   Meals and workouts used to share one localStorage key across accounts. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AccountSync = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var OWNER_KEY = "nicFitnessTracker.owner.v1";

  function storageKey(base, accountId) {
    var id = String(accountId || "");
    return id ? String(base) + ":" + id : String(base);
  }

  function stampKey(accountId) {
    var id = String(accountId || "");
    return id ? "curlyGirlFitness.lastSave.v1:" + id : "curlyGirlFitness.lastSave.v1";
  }

  /* The unsigned blob can be claimed by the first account that has no copy of its own.
     A later account must not inherit it. */
  function legacyFor(owner, legacyRaw, accountId) {
    var id = String(accountId || "");
    if (!id) return { takeOwnership: false, raw: null };
    if (owner && owner !== id) return { takeOwnership: false, raw: null };
    return { takeOwnership: !owner, raw: legacyRaw || null };
  }

  /* remote missing + no scoped copy: do not upload whatever is in memory.
     remote missing + scoped copy: this account's phone data may be pushed.
     remote newer: pull. Otherwise keep the phone copy. */
  function syncChoice(hasScoped, remoteExists, remoteAt, localAt) {
    var remote = Number(remoteAt) || 0;
    var local = Number(localAt) || 0;
    if (!remoteExists) return hasScoped ? "push" : "skip";
    if (remote > local) return "pull";
    return "keep";
  }

  return {
    OWNER_KEY: OWNER_KEY,
    storageKey: storageKey,
    stampKey: stampKey,
    legacyFor: legacyFor,
    syncChoice: syncChoice
  };
});
