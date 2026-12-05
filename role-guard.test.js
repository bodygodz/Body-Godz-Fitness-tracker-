const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const RoleGuard = require("./role-guard.js");

test("a client cannot open the trainer side", function () {
  assert.equal(RoleGuard.sideAllowed("client", "trainer"), false);
  assert.equal(RoleGuard.sideAllowed("client", "solo"), false);
  assert.equal(RoleGuard.sideAllowed("client", "client"), true);
  assert.deepEqual(RoleGuard.menuChoices("client"), []);
  assert.equal(RoleGuard.viewAsAllowed("client", true), false);
});

test("a trainer can preview their own client side and view a linked client", function () {
  assert.equal(RoleGuard.sideAllowed("trainer", "trainer"), true);
  assert.equal(RoleGuard.sideAllowed("trainer", "client"), true);
  assert.equal(RoleGuard.sideAllowed("trainer", "solo"), false);
  assert.deepEqual(RoleGuard.menuChoices("trainer").map(function (row) { return row.id; }), ["trainer", "client"]);
  assert.equal(RoleGuard.viewAsAllowed("trainer", true), true);
  assert.equal(RoleGuard.viewAsAllowed("trainer", false), false);
  assert.equal(RoleGuard.viewAsAllowed("", true), false);
});

test("view-as keeps trainer edits and blocks the client's own log", function () {
  assert.equal(RoleGuard.writeMode("assignment", true), "edit");
  assert.equal(RoleGuard.writeMode("message", true), "edit");
  assert.equal(RoleGuard.writeMode("weight", true), "readonly");
  assert.equal(RoleGuard.writeMode("meal-log", true), "readonly");
  assert.equal(RoleGuard.writeMode("checkin", true), "readonly");
  assert.equal(RoleGuard.writeMode("workout-log", true), "readonly");
  assert.equal(RoleGuard.writeMode("weight", false), "edit");
  assert.equal(RoleGuard.bannerText("  Ada\nLovelace "), "Viewing as Ada Lovelace");
  assert.equal(RoleGuard.bannerText(""), "Viewing as client");
});

test("the page hides the trainer switch from clients and adds view-as", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.equal(html.indexOf('src="role-guard.js"') >= 0, true);
  assert.equal(html.indexOf('id="viewAsBanner"') >= 0, true);
  assert.equal(html.indexOf('id="viewAsExit"') >= 0, true);
  assert.equal(html.indexOf('id="cfViewAs"') >= 0, true);
  assert.equal(html.indexOf('data-cgact="view"') >= 0, true);
  assert.equal(html.indexOf("RoleGuard.sideAllowed") >= 0, true);
  assert.equal(html.indexOf("RoleGuard.bannerText") >= 0, true);
  assert.equal(html.indexOf("RoleGuard.viewAsAllowed") >= 0, true);
  assert.equal(html.indexOf("Only a linked client can be viewed.") >= 0, true);
  const side = html.slice(html.indexOf("function switchSignedInSide"), html.indexOf("function chooseMenuRole"));
  assert.equal(side.indexOf("AUTH_KEY") >= 0, false);
  assert.equal(side.indexOf("rememberAccount") >= 0, false);
  const login = html.slice(html.indexOf("async function logInAccount"), html.indexOf("let signupRole"));
  assert.equal(login.indexOf("resolveProfileRole") >= 0, true);
  assert.equal(login.indexOf("role: side") >= 0, false);
});

test("the role migration blocks self-promotion and does not trust user metadata", function () {
  const sql = fs.readFileSync(path.join(__dirname, "supabase/lock-profile-role.sql"), "utf8");
  assert.equal(sql.indexOf("cgf_lock_profile_role") >= 0, true);
  assert.equal(sql.indexOf("revoke update on table public.profiles") >= 0, true);
  assert.equal(sql.indexOf("grant update (email, name)") >= 0, true);
  assert.equal(sql.indexOf("You cannot change your own role.") >= 0, true);
  assert.equal(/has not been applied/i.test(sql), true);
  const ensure = sql.slice(sql.indexOf("function public.cgf_ensure_profile"), sql.indexOf("function public.cgf_lock_profile_role"));
  assert.equal(ensure.indexOf("set role = 'trainer'") >= 0, false);
  assert.equal(ensure.indexOf("raw_user_meta_data->>'role'") >= 0, false);
  const signup = sql.slice(sql.indexOf("function public.cgf_handle_new_user"), sql.indexOf("function public.cgf_ensure_profile"));
  assert.equal(signup.indexOf("on conflict (id) do update set") >= 0, true);
  assert.equal(signup.indexOf("role = excluded.role") >= 0, false);
});
