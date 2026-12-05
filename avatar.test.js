const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Avatar = require("./avatar.js");

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

test("initials use the first and last name, or nothing when there is no name", function () {
  assert.equal(Avatar.initials("Kita Jones"), "KJ");
  assert.equal(Avatar.initials("  ada  "), "A");
  assert.equal(Avatar.initials("Mary Ann Evans"), "ME");
  assert.equal(Avatar.initials(""), "");
  assert.equal(Avatar.initials("…"), "");
});

test("photos are checked for type and size before upload", function () {
  assert.equal(Avatar.fileProblem(null), "Choose a photo");
  assert.equal(Avatar.fileProblem({ size: 0, type: "image/jpeg" }), "Choose a photo");
  assert.equal(Avatar.fileProblem({ size: 20, type: "image/jpeg", name: "a.jpg" }), "");
  assert.equal(Avatar.fileProblem({ size: 20, type: "image/png", name: "a.png" }), "");
  assert.equal(Avatar.fileProblem({ size: 20, type: "image/webp", name: "a.webp" }), "");
  assert.equal(Avatar.fileProblem({ size: 20, type: "image/heic", name: "a.heic" }), "");
  assert.equal(Avatar.fileProblem({ size: 20, type: "", name: "phone.JPG" }), "");
  assert.equal(Avatar.fileProblem({ size: 20, type: "image/svg+xml", name: "x.svg" }), "Choose a JPEG, PNG, or WebP photo");
  assert.equal(Avatar.fileProblem({ size: 20, type: "application/pdf", name: "x.pdf" }), "Choose a JPEG, PNG, or WebP photo");
  assert.equal(Avatar.fileProblem({ size: 20, type: "", name: "notes.txt" }), "Choose a JPEG, PNG, or WebP photo");
  assert.match(Avatar.fileProblem({ size: Avatar.MAX_BYTES + 1, type: "image/jpeg", name: "big.jpg" }), /8 MB/);
});

test("the crop is a centered square capped around 512 pixels", function () {
  const wide = Avatar.squareCropBox(1000, 400);
  assert.equal(wide.side, 400);
  assert.equal(wide.sx, 300);
  assert.equal(wide.sy, 0);
  assert.equal(wide.edge, 400);
  const tall = Avatar.squareCropBox(4000, 3000);
  assert.equal(tall.side, 3000);
  assert.equal(tall.sx, 500);
  assert.equal(tall.sy, 0);
  assert.equal(tall.edge, 512);
  assert.equal(Avatar.TARGET, 512);
  assert.equal(Avatar.outputType("image/webp"), "image/webp");
  assert.equal(Avatar.outputType("image/jpeg"), "image/jpeg");
  assert.equal(Avatar.outputType(""), "image/jpeg");
});

test("storage paths stay inside the signed-in user's folder", function () {
  assert.equal(Avatar.storagePath(USER, "image/jpeg"), USER + "/avatar.jpg");
  assert.equal(Avatar.storagePath(USER.toUpperCase(), "image/webp"), USER + "/avatar.webp");
  assert.equal(Avatar.ownsPath(USER, USER + "/avatar.jpg"), true);
  assert.equal(Avatar.ownsPath(USER, USER + "/avatar.webp"), true);
  assert.equal(Avatar.ownsPath(USER, OTHER + "/avatar.jpg"), false);
  assert.equal(Avatar.ownsPath(USER, USER + "/other.png"), false);
  assert.equal(Avatar.ownsPath("not-a-user", USER + "/avatar.jpg"), false);
  assert.throws(function () { Avatar.storagePath("../" + OTHER, "image/jpeg"); }, /Sign in/);
});

test("public urls are cache-busted without keeping an old version", function () {
  const url = Avatar.publicUrl("https://igqxmqirscpurssbuacu.supabase.co/", USER + "/avatar.jpg");
  assert.equal(url, "https://igqxmqirscpurssbuacu.supabase.co/storage/v1/object/public/avatars/" + USER + "/avatar.jpg");
  const once = Avatar.cacheBust(url, 10);
  const twice = Avatar.cacheBust(once, 11);
  assert.equal(once, url + "?v=10");
  assert.equal(twice, url + "?v=11");
  assert.equal(Avatar.cacheBust(url + "?x=1", 4), url + "?x=1&v=4");
  assert.equal(Avatar.isPhoto(twice), true);
  assert.equal(Avatar.isPhoto("images/default-avatar.png"), false);
  assert.equal(Avatar.isPhoto("data:image/svg+xml;base64,aaa"), false);
  assert.equal(Avatar.isPhoto("javascript:alert(1)"), false);
});

test("a bubble is a photo or escaped initials", function () {
  const photo = Avatar.bubbleHtml({ name: "Kita Jones", url: "https://cdn.example/a.jpg?v=1", size: 36 });
  assert.match(photo, /class="pbubble"/);
  assert.match(photo, /src="https:\/\/cdn\.example\/a\.jpg\?v=1"/);
  assert.doesNotMatch(photo, />KJ</);
  const blank = Avatar.bubbleHtml({ name: "A & B", url: "", size: 72 });
  assert.match(blank, /pbubble-initials/);
  assert.match(blank, />AB</);
  assert.match(blank, /width:72px/);
  const nasty = Avatar.bubbleHtml({ name: "<img src=x onerror=alert(1)>", url: '"><script>', size: 32 });
  assert.doesNotMatch(nasty, /<script>|onerror=/);
  const quoted = Avatar.bubbleHtml({ name: "Kita", url: 'https://cdn.example/a.jpg?q="x"', size: 32 });
  assert.match(quoted, /&quot;/);
  assert.doesNotMatch(quoted, /q=""x"/);
});

test("the page shows a profile bubble and saves it through storage", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "trainerize.css"), "utf8");
  assert.equal(/src="avatar\.js(?:\?v=\d+)?"/.test(html), true);
  assert.equal(html.indexOf('id="profileInitials"') >= 0, true);
  assert.equal(html.indexOf('id="avatarCam"') >= 0, true);
  assert.equal(html.indexOf('id="avatarCamFile"') >= 0, true);
  assert.match(html, /capture="user"/);
  assert.equal(html.indexOf('id="avatarChange"') >= 0, true);
  assert.equal(html.indexOf(">Choose photo<") >= 0, true);
  assert.equal(html.indexOf('id="avatarRemove"') >= 0, true);
  assert.equal(html.indexOf(">Remove photo<") >= 0, true);
  assert.equal(html.indexOf('id="setAvatarBtn"') >= 0, true);
  assert.equal(html.indexOf('id="myTrainerFace"') >= 0, true);
  assert.equal(html.indexOf("Avatar.prepare") >= 0, true);
  assert.equal(html.indexOf("Avatar.storagePath") >= 0, true);
  assert.equal(html.indexOf("/storage/v1/object/avatars/") >= 0, true);
  assert.equal(html.indexOf("avatar_url") >= 0, true);
  assert.equal(html.indexOf("body:{avatar_url: dataUrl") >= 0, false);
  assert.equal(html.indexOf("openAvatarSheet()") >= 0, true);
  assert.match(css, /body\.app-on\.trainer-bar #profileBtn\{[^}]*display:inline-grid !important/);
  assert.equal(/body\.app-on\.trainer-bar #profileBtn,\s*body\.app-on\.trainer-bar #noteBell/.test(css), false);
  assert.match(html, /class="pbubble/);
});

test("the avatars migration is present and is not applied from the app", function () {
  const sql = fs.readFileSync(path.join(__dirname, "supabase/avatar-storage.sql"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(sql, /has not been applied/i);
  assert.match(sql, /add column if not exists avatar_url text/);
  assert.match(sql, /grant update \(avatar_url\)/);
  assert.match(sql, /'avatars',\s*'avatars',\s*true/);
  assert.match(sql, /cgf avatar read/);
  assert.match(sql, /cgf avatar insert/);
  assert.match(sql, /cgf avatar update/);
  assert.match(sql, /cgf avatar delete/);
  assert.match(sql, /\(storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)\)::text/);
  assert.match(sql, /avatar\.jpg/);
  assert.match(sql, /avatar\.webp/);
  assert.equal(html.indexOf("avatar-storage.sql") >= 0, false);
  assert.equal(html.indexOf("cgf avatar insert") >= 0, false);
});
