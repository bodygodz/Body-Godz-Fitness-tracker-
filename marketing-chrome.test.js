const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

function read(name) {
  return fs.readFileSync(path.join(__dirname, name), "utf8");
}

test("the logged-out nav uses the reference labels in order", function () {
  const html = read("index.html");
  const nav = html.slice(html.indexOf('id="mktNav"'), html.indexOf('id="mktFoot"'));
  const labels = ["Business Types", "Pricing", "Features", "Resources", "Academy", "SIGN IN", "Get started"];
  let at = -1;
  labels.forEach(function (label) {
    const i = nav.indexOf(label);
    assert.equal(i > at, true, label);
    at = i;
  });
  [
    "Personal Trainer", "Nutrition Coach", "Lifestyle Coach", "Health &amp; Wellness Coach", "Content Creator/Influencer",
    "Gym/Studio", "Health &amp; Wellness Center", "Education",
    "Health/Fitness Club", "Community Recreation Center", "Corporate Wellness",
    "AI Workout Builder", "Video Coaching", "Custom Branded Apps", "FitMetrics", "SEE ALL",
    "Resource Hub", "Education Partners", "Customer Stories", "Help Center", "What is Curly Gurl Fitness?",
    "View the Academy", "Business Courses", "Product Training", "Live Feature Masterclasses"
  ].forEach(function (label) {
    assert.equal(nav.indexOf(label) >= 0, true, label);
  });
  assert.equal(nav.indexOf("Trainerize"), -1);
  assert.equal(nav.indexOf("As seen in"), -1);
  assert.equal(html.indexOf('id="mktSignIn"') >= 0, true);
  assert.equal(html.indexOf('id="mktStart"') >= 0, true);
  assert.equal(html.indexOf('href="marketing-chrome.css?v=3"') >= 0, true);
  assert.equal(html.indexOf('src="marketing-chrome.js?v=1"') >= 0, true);
});

test("the logged-out footer keeps the five columns and the signature", function () {
  const html = read("index.html");
  const foot = html.slice(html.indexOf('id="mktFoot"'), html.indexOf("<main>"));
  ["Community", "Get listed", "Become an affiliate", "Product", "Company", "About", "Careers", "Contact us", "Privacy and legal", "Cookie settings", "Resources", "Blog", "Getting started", "Help center", "Product updates", "Status", "Find us on", "Find a trainer"].forEach(function (label) {
    assert.equal(foot.indexOf(label) >= 0, true, label);
  });
  assert.equal(foot.indexOf("Trainerize"), -1);
  assert.equal(foot.indexOf("As seen in"), -1);
  const company = foot.slice(foot.indexOf("<h2>Company</h2>"), foot.indexOf("<h2>Resources</h2>"));
  assert.equal(company.indexOf("Careers") < company.indexOf("Contact us"), true);
  assert.equal(company.indexOf("Contact us") < company.indexOf("mailto:CurlyGurlFitness@gmail.com"), true);
  assert.equal(company.indexOf("mailto:CurlyGurlFitness@gmail.com") < company.indexOf("Privacy and legal"), true);
  assert.equal(foot.split("CurlyGurlFitness@gmail.com").length - 1, 2);
  assert.equal(foot.indexOf("mkt-foot-mail"), -1);
  assert.equal(foot.indexOf("icloud"), -1);
  assert.equal(html.indexOf('id="frontCreator"') >= 0, true);
  assert.equal(html.indexOf("class=\"welcome-script\"") >= 0, true);
  assert.equal(html.indexOf("images/welcome-script.png") >= 0, false);
  assert.equal(html.indexOf("Welcome home. That is Curly Gurl Fitness.") >= 0, true);
  assert.equal(html.indexOf("images/marquita-foster.png") >= 0, true);
  const css = read("marketing-chrome.css");
  assert.equal(css.indexOf("#8A7BB0") >= 0, true);
  assert.equal(css.indexOf("#796C9B") >= 0, true);
  assert.equal(css.indexOf("#6E5F96") >= 0, true);
  assert.equal(css.indexOf("Trainerize"), -1);
});

test("the service worker version is bumped and still stays on the network", function () {
  const html = read("index.html");
  const sw = read("sw.js");
  assert.equal(html.indexOf('sw.js?v=17') >= 0, true);
  assert.equal(html.indexOf('href="trainerize.css?v=8"') >= 0, true);
  assert.equal(sw.indexOf('CGF_SHELL = "cgf-shell-v17"') >= 0, true);
  const tz = read("trainerize.css");
  assert.equal(tz.indexOf('font-family:"Alex Brush"') >= 0, true);
  assert.equal(tz.indexOf("fonts/AlexBrush-Regular.woff2") >= 0, true);
  assert.equal(html.indexOf('class="brand-s"') >= 0, true);
  assert.equal(html.indexOf("images/brand-flex-woman.webp") >= 0, true);
  assert.equal(html.indexOf("images/brand-flex-woman.png") >= 0, true);
  assert.equal(sw.indexOf("skipWaiting") >= 0, true);
  assert.equal(sw.indexOf("clients.claim") >= 0, true);
  assert.equal(sw.indexOf('addEventListener("fetch"') >= 0, true);
  assert.equal(/respondWith/.test(sw), false);
});
