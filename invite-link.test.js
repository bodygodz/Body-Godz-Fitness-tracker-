const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const InviteLink = require("./invite-link.js");

const HOME = "https://curlygurlfitness.app/";

test("share and copy carry exactly one invite link", function () {
  const code = "TBMQ2XA8";
  const link = InviteLink.inviteJoinUrl(code, HOME);
  assert.equal(link, HOME + "?join=TBMQ2XA8&v=5");
  const message = "Join your trainer on Curly Gurl Fitness\n" + link;
  assert.equal(InviteLink.inviteShareText(), "Join your trainer on Curly Gurl Fitness");
  assert.equal(InviteLink.inviteShareMessage(code, HOME), message);
  const payload = InviteLink.sharePayload(code, HOME);
  assert.equal(payload.title, "Curly Gurl Fitness");
  assert.equal(payload.text, message);
  assert.equal(payload.url, undefined);
  const links = payload.text.match(/https?:\/\/\S+/g) || [];
  assert.deepEqual(links, [link]);
});

test("join query keeps a real code and ignores the bare client flag", function () {
  assert.equal(InviteLink.inviteCodeFromSearch("?join=p2625a"), "P2625A");
  assert.equal(InviteLink.inviteCodeFromSearch("?join=TBMQ2XA8&v=2"), "TBMQ2XA8");
  assert.equal(InviteLink.inviteCodeFromSearch("?join=ab-12"), "AB12");
  assert.equal(InviteLink.inviteCodeFromSearch("?join"), "");
  assert.equal(InviteLink.inviteCodeFromSearch("?join="), "");
  assert.equal(InviteLink.inviteCodeFromSearch("?entry=client"), "");
  assert.equal(InviteLink.normalizeInviteCode(" p26-25a "), "P2625A");
});

test("app root is the custom domain with no repo path", function () {
  assert.equal(InviteLink.APP_HOME, HOME);
  assert.equal(InviteLink.appRootUrl(), HOME);
  assert.equal(
    InviteLink.appRootUrl("https://curlygurlfitness.app/index.html?x=1#today"),
    HOME
  );
  assert.equal(
    InviteLink.appRootUrl("https://curlygurlfitness.app"),
    HOME
  );
});

test("new codes are 8 characters and skip codes already used", function () {
  const fixed = new Uint8Array(8);
  fixed[0] = 0;
  assert.equal(InviteLink.makeInviteCode(fixed), "AAAAAAAA");
  assert.equal(InviteLink.makeInviteCode(fixed).length, InviteLink.CODE_LENGTH);
  const seen = new Set(["AAAAAAAA"]);
  const next = InviteLink.freshInviteCode(seen);
  assert.equal(seen.has(next), false);
  assert.equal(next.length, 8);
  const batch = new Set();
  for (let i = 0; i < 200; i++) batch.add(InviteLink.makeInviteCode());
  assert.equal(batch.size, 200);
});

test("pending invite survives signup and ignores a different email", function () {
  const now = Date.now();
  assert.equal(InviteLink.pendingFor({ code: "p2625a", at: now }, "", now), "P2625A");
  assert.equal(InviteLink.pendingFor({ code: "p2625a", email: "a@b.co", at: now }, "a@b.co", now), "P2625A");
  assert.equal(InviteLink.pendingFor({ code: "p2625a", email: "a@b.co", at: now }, "other@b.co", now), "");
  assert.equal(InviteLink.pendingFor({ code: "p2625a", at: now - InviteLink.PENDING_MS - 1000 }, "", now), "");
  assert.equal(InviteLink.pendingFor({ code: "no" }, "", now), "");
});

test("duplicate and missing-rpc errors are recognized", function () {
  assert.equal(InviteLink.isDuplicateError({ code: "23505", message: "x" }), true);
  assert.equal(InviteLink.isDuplicateError({ message: "duplicate key value violates unique constraint" }), true);
  assert.equal(InviteLink.isDuplicateError({ message: "Sign in as a trainer" }), false);
  assert.equal(InviteLink.isMissingRpc({ code: "missing" }), true);
  assert.equal(InviteLink.isMissingRpc({ message: "Could not find the function public.cgf_create_invite" }), true);
  assert.equal(InviteLink.isMissingRpc({ code: "23505" }), false);
});

test("the page wires share, copy, and the join landing to these helpers", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.equal(html.indexOf('src="invite-link.js?v=5"') >= 0, true);
  assert.equal(html.indexOf("InviteLink.sharePayload") >= 0, true);
  assert.equal(html.indexOf("mintInviteCode") >= 0, true);
  assert.equal(html.indexOf("applyPendingInvite") >= 0, true);
  assert.equal(html.indexOf("captureInviteFromUrl") >= 0, true);
  const sql = fs.readFileSync(path.join(__dirname, "supabase/invite-codes.sql"), "utf8");
  assert.equal(sql.indexOf("issued_invite_codes") >= 0, true);
  assert.equal(sql.indexOf("cgf_create_invite") >= 0, true);
  assert.equal(sql.indexOf("cgf_join_trainer") < 0, true);
});

test("static preview tags name Curly Gurl Fitness and point at the wide card", function () {
  const png = fs.readFileSync(path.join(__dirname, "images/og-card.png"));
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  const image = "https://curlygurlfitness.app/images/og-card.png?v=2";
  const pages = ["index.html", "beta/index.html"].map(function (name) {
    return fs.readFileSync(path.join(__dirname, name), "utf8");
  });
  pages.forEach(function (src) {
    const head = src.slice(0, src.indexOf("<body"));
    assert.equal(head.indexOf('property="og:site_name" content="Curly Gurl Fitness"') >= 0, true);
    assert.equal(head.indexOf('property="og:image" content="' + image + '"') >= 0, true);
    assert.equal(head.indexOf('name="twitter:image" content="' + image + '"') >= 0, true);
    assert.equal(head.indexOf('property="og:image:width" content="1200"') >= 0, true);
    assert.equal(head.indexOf('property="og:image:height" content="630"') >= 0, true);
    assert.equal(head.indexOf('property="og:type" content="website"') >= 0, true);
    assert.equal(head.indexOf('name="twitter:card" content="summary_large_image"') >= 0, true);
    assert.equal(head.indexOf("<title>") >= 0, true);
  });
  const home = pages[0].slice(0, pages[0].indexOf("<body"));
  assert.equal(home.indexOf("<title>Curly Gurl Fitness</title>") >= 0, true);
  assert.equal(home.indexOf('property="og:title" content="Curly Gurl Fitness"') >= 0, true);
  assert.equal(home.indexOf('property="og:description" content="Train with your coach. Workouts, meals, and check-ins in one place."') >= 0, true);
  assert.equal(home.indexOf('property="og:url" content="https://curlygurlfitness.app/"') >= 0, true);
  const page = pages[0];
  assert.equal(page.indexOf('Remove "+who+" from your clients?') >= 0, true);
  assert.equal(page.indexOf('id="cfRemove"') >= 0, true);
  assert.equal(page.indexOf("data-cgremove=") >= 0, true);
  assert.equal(page.indexOf('class="tz-cremove"') >= 0, true);
  const removeSql = fs.readFileSync(path.join(__dirname, "supabase/remove-client.sql"), "utf8");
  assert.equal(removeSql.indexOf("cgf_remove_client") >= 0, true);
  assert.equal(removeSql.indexOf("auth.uid()") >= 0, true);
  assert.equal(/delete\s+from\s+public\.private_logs/i.test(removeSql), false);
  assert.equal(/delete\s+from\s+auth\.users/i.test(removeSql), false);
  assert.equal(removeSql.indexOf("set trainer_id = null") >= 0, true);
});
