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
  assert.equal(html.indexOf('src="invite-link.js?v=6"') >= 0, true);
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
  assert.equal(removeSql.indexOf("delete from public.client_assignments") >= 0, true);
});

test("invite join refuses self, a second trainer, a used code, and a trainer account", function () {
  const me = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const trainer = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const other = "cccccccc-cccc-cccc-cccc-cccccccccccc";
  assert.equal(InviteLink.joinDecision({ role: "trainer", code: "ABCD2345", callerId: me }).code, "trainer");
  assert.equal(InviteLink.joinDecision({ role: "client", code: "ab" }).code, "invalid");
  assert.equal(InviteLink.joinDecision({
    role: "client", code: "ABCD2345", callerId: me, trainerId: me, trainerRole: "trainer"
  }).code, "self");
  assert.equal(InviteLink.joinDecision({
    role: "client", code: "ABCD2345", callerId: me, trainerId: trainer, trainerRole: "client"
  }).code, "invalid");
  assert.equal(InviteLink.joinDecision({
    role: "client", code: "ABCD2345", callerId: me, trainerId: trainer, trainerRole: "trainer", linkedTrainerId: other
  }).code, "already");
  assert.equal(InviteLink.joinDecision({
    role: "client", code: "ABCD2345", callerId: me, trainerId: trainer, trainerRole: "trainer", claimedBy: other
  }).code, "used");
  assert.equal(InviteLink.joinDecision({
    role: "client", code: "ABCD2345", callerId: me, trainerId: trainer, trainerRole: "trainer", linkedTrainerId: trainer, claimedBy: me
  }).ok, true);
});

test("text invite uses a US number and the cross-platform sms body", function () {
  const code = "TBMQ2XA8";
  const message = InviteLink.inviteShareMessage(code, HOME);
  assert.equal(InviteLink.formatUsPhone("4155552671"), "(415) 555-2671");
  assert.equal(InviteLink.formatUsPhone("+1 (415) 555-2671"), "(415) 555-2671");
  assert.equal(InviteLink.formatUsPhone("14155552671"), "(415) 555-2671");
  assert.equal(InviteLink.formatUsPhone("415555"), "(415) 555");
  assert.equal(InviteLink.formatUsPhone("415"), "(415");
  assert.equal(InviteLink.formatUsPhone("1"), "+1 ");
  assert.equal(InviteLink.formatUsPhone(""), "");
  assert.equal(InviteLink.usPhoneE164("(415) 555-2671"), "+14155552671");
  assert.equal(InviteLink.usPhoneE164("415555267"), "");
  assert.equal(InviteLink.usPhoneError(""), "Enter a US phone number.");
  assert.equal(InviteLink.usPhoneError("415"), "Enter a 10-digit US phone number.");
  assert.equal(InviteLink.usPhoneError("(015) 555-2671"), "Enter a valid US phone number.");
  assert.equal(InviteLink.usPhoneError("(115) 555-2671"), "Enter a valid US phone number.");
  assert.equal(InviteLink.usPhoneError("(415) 911-2671"), "Enter a valid US phone number.");
  assert.equal(InviteLink.usPhoneError("(211) 555-2671"), "Enter a valid US phone number.");
  assert.equal(InviteLink.usPhoneError("(415) 555-2671"), "");
  const href = InviteLink.smsInviteHref("(415) 555-2671", code, HOME);
  assert.equal(href.indexOf("sms:+14155552671?&body="), 0);
  assert.equal(InviteLink.SMS_BODY_JOIN, "?&body=");
  assert.equal(href.indexOf("%2B"), -1);
  const body = decodeURIComponent(href.slice(href.indexOf("?&body=") + "?&body=".length));
  assert.equal(body, message);
  const links = body.match(/https?:\/\/\S+/g) || [];
  assert.deepEqual(links, [InviteLink.inviteJoinUrl(code, HOME)]);
  assert.equal(InviteLink.smsInviteHref("nope", code, HOME), "");
});

test("the invite card keeps copy and share and adds text plus a QR", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.equal(html.indexOf(">Create and copy invite<") >= 0, true);
  assert.equal(html.indexOf('id="inviteCopy"') >= 0, true);
  assert.equal(html.indexOf(">Copy code<") >= 0, true);
  assert.equal(html.indexOf('id="inviteShare"') >= 0, true);
  assert.equal(html.indexOf(">Share<") >= 0, true);
  assert.equal(html.indexOf('id="invitePhone"') >= 0, true);
  assert.equal(html.indexOf('type="tel"') >= 0, true);
  assert.equal(html.indexOf('id="inviteText"') >= 0, true);
  assert.equal(html.indexOf(">Text invite<") >= 0, true);
  assert.equal(html.indexOf("InviteLink.smsInviteHref") >= 0, true);
  assert.equal(html.indexOf("Scan with your phone") >= 0, true);
  assert.equal(html.indexOf('id="inviteQr"') >= 0, true);
  assert.equal(html.indexOf("InviteQr.draw") >= 0, true);
  assert.equal(html.indexOf('src="qrcode.js?v=1"') >= 0, true);
  assert.equal(html.indexOf('src="invite-qr.js?v=2"') >= 0, true);
  const help = "Text invite opens this computer's texting app (Phone Link on Windows). The QR code is the backup.";
  assert.equal(html.indexOf(help) >= 0, true);
  assert.equal(html.indexOf("invite-deskhelp") >= 0, true);
  assert.equal(/\.invite-deskhelp\{display:none/.test(html), true);
  assert.equal(/@media \(min-width:1024px\)\{\s*\.invite-deskhelp\{display:block/.test(html), true);
  const qr = fs.readFileSync(path.join(__dirname, "qrcode.js"), "utf8");
  assert.equal(qr.indexOf("Copyright (c) 2009 Kazuhiko Arase") >= 0, true);
  assert.equal(qr.indexOf("MIT") >= 0, true);
});

test("quick invite is trainer-only and names the trainer on a scannable code", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const menu = html.slice(html.indexOf('id="trainerMenu"'), html.indexOf('id="menuFind"'));
  assert.equal(menu.indexOf('id="menuQuickInvite"') >= 0, true);
  assert.equal(menu.indexOf(">Quick invite<") >= 0, true);
  assert.equal(html.indexOf('id="trainerMenu" hidden') >= 0, true);
  assert.equal(/body:not\(\.trainer-bar\) #menuQuickInvite\{display:none !important\}/.test(html), true);
  const open = html.slice(html.indexOf("async function openQuickInvite"), html.indexOf("function closeQuickInvite"));
  assert.equal(open.indexOf("if(!signedInTrainer()) return;") >= 0, true);
  assert.equal(open.indexOf('"Join your trainer " + name') >= 0, true);
  const ensure = html.slice(html.indexOf("async function ensureQuickInviteCode"), html.indexOf("async function openQuickInvite"));
  assert.equal(ensure.indexOf("mintInviteCode") >= 0, true);
  assert.equal(html.indexOf('id="quickInviteName"') >= 0, true);
  assert.equal(html.indexOf("Scan to join my training on Curly Gurl Fitness") >= 0, true);
  assert.equal(html.indexOf('id="quickInviteCopy"') >= 0, true);
  assert.equal(html.indexOf(">Copy link<") >= 0, true);
  assert.equal(html.indexOf('id="quickInviteClose"') >= 0, true);
  assert.equal(html.indexOf(">Close<") >= 0, true);
  assert.equal(html.indexOf('level: "H"') >= 0, true);
  assert.equal(html.indexOf('light: "#FFFFFF"') >= 0, true);
  assert.equal(html.indexOf('dark: "#000000"') >= 0, true);
  assert.equal(html.indexOf("drawCenterMark") >= 0, true);
  assert.equal(html.indexOf("currentAvatar()") >= 0, true);
  assert.equal(html.indexOf('color: "#8A7BB0"') >= 0, true);
  const qr = fs.readFileSync(path.join(__dirname, "invite-qr.js"), "utf8");
  assert.equal(qr.indexOf("drawCenterMark") >= 0, true);
  assert.equal(qr.indexOf('level === "H"') >= 0, true);
});
