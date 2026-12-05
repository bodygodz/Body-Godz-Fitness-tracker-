const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const RoleNav = require("./role-nav.js");

test("a trainer's main nav includes Clients and not My Trainer", function () {
  const ids = RoleNav.mainTabs("trainer").map(function (tab) { return tab.id; });
  assert.deepEqual(ids, ["overview", "clients", "calendar", "coach"]);
  assert.equal(RoleNav.tabShown("trainer", "clients"), true);
  assert.equal(RoleNav.tabShown("trainer", "mytrainer"), false);
  assert.equal(RoleNav.tabShown("trainer", "today"), false);
  assert.equal(RoleNav.roleLabel("trainer"), "Trainer");
});

test("a client sees My Trainer and does not see the trainer roster tab", function () {
  const ids = RoleNav.mainTabs("client").map(function (tab) { return tab.id; });
  assert.equal(ids.indexOf("mytrainer") >= 0, true);
  assert.equal(ids.indexOf("clients") >= 0, false);
  assert.equal(ids.indexOf("today") >= 0, true);
  assert.equal(RoleNav.tabShown("client", "mytrainer"), true);
  assert.equal(RoleNav.tabShown("client", "clients"), false);
  assert.equal(RoleNav.roleLabel("client"), "Client");
});

test("personal mode keeps the member tabs and hides both relationship tabs", function () {
  assert.equal(RoleNav.tabShown("solo", "today"), true);
  assert.equal(RoleNav.tabShown("solo", "clients"), false);
  assert.equal(RoleNav.tabShown("solo", "mytrainer"), false);
  assert.equal(RoleNav.tabShown("", "clients"), false);
  assert.equal(RoleNav.roleLabel("solo"), "Personal");
  assert.equal(RoleNav.roleLabel(""), "");
});

test("the page shows Clients and My Trainer in the main nav and names the role", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "trainerize.css"), "utf8");
  assert.equal(html.indexOf('src="role-nav.js"') >= 0, true);
  assert.equal(html.indexOf('data-tabgo="clients"') >= 0, true);
  assert.equal(html.indexOf(">Clients</span>") >= 0, true);
  assert.equal(html.indexOf('data-tabgo="mytrainer"') >= 0, true);
  assert.equal(html.indexOf(">My Trainer</span>") >= 0, true);
  assert.equal(html.indexOf('id="page-mytrainer"') >= 0, true);
  assert.equal(html.indexOf('id="roleChip"') >= 0, true);
  assert.equal(html.indexOf("RoleNav.tabShown") >= 0, true);
  assert.equal(html.indexOf('b.dataset.audience==="trainer"') >= 0, true);
  assert.equal(html.indexOf("RoleNav.roleLabel") >= 0, true);
  assert.equal(html.indexOf("trainer_clients?client_id=eq.") >= 0, true);
  assert.equal(/body\.app-on\.trainer-bar #tabbar[^{]*\{[^}]*display:\s*none/.test(css), false);
  assert.equal(html.indexOf('Remove "+who+" from your clients?') >= 0, true);
});
