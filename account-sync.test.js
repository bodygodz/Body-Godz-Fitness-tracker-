const test = require("node:test");
const assert = require("node:assert/strict");
const AccountSync = require("./account-sync.js");

test("tracker storage is separate for each account", function () {
  assert.equal(AccountSync.storageKey("nicFitnessTracker.v1", ""), "nicFitnessTracker.v1");
  assert.equal(AccountSync.storageKey("nicFitnessTracker.v1", "user-a"), "nicFitnessTracker.v1:user-a");
  assert.notEqual(
    AccountSync.storageKey("nicFitnessTracker.v1", "user-a"),
    AccountSync.storageKey("nicFitnessTracker.v1", "user-b")
  );
  assert.equal(AccountSync.stampKey("user-a"), "curlyGirlFitness.lastSave.v1:user-a");
});

test("only the first account can claim the old shared tracker", function () {
  const legacy = '{"meals":[{"name":"eggs"}]}';
  const first = AccountSync.legacyFor("", legacy, "user-a");
  assert.equal(first.takeOwnership, true);
  assert.equal(first.raw, legacy);
  const second = AccountSync.legacyFor("user-a", legacy, "user-b");
  assert.equal(second.takeOwnership, false);
  assert.equal(second.raw, null);
  const same = AccountSync.legacyFor("user-a", legacy, "user-a");
  assert.equal(same.takeOwnership, false);
  assert.equal(same.raw, legacy);
});

test("a new account does not upload another account's meals", function () {
  assert.equal(AccountSync.syncChoice(false, false, 0, 0), "skip");
  assert.equal(AccountSync.syncChoice(true, false, 0, 50), "push");
  assert.equal(AccountSync.syncChoice(true, true, 100, 50), "pull");
  assert.equal(AccountSync.syncChoice(true, true, 40, 50), "keep");
  assert.equal(AccountSync.syncChoice(false, true, 100, 0), "pull");
});
