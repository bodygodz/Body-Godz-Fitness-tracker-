const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const U = require("./app-update.js");

function read(name) {
  return fs.readFileSync(path.join(__dirname, name), "utf8");
}

function element(opts) {
  const el = {
    id: opts.id || "",
    hidden: !!opts.hidden,
    className: opts.className || "",
    textContent: opts.textContent || "",
    listeners: {},
    attrs: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    click() { (this.listeners.click || []).forEach((fn) => fn()); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
    setAttribute(name, value) { this.attrs[name] = String(value); }
  };
  return el;
}

function fakeDocument(elements) {
  const map = {};
  elements.forEach((el) => { map[el.id] = el; });
  const listeners = {};
  return {
    elements: map,
    visibilityState: "visible",
    body: { appendChild() {} },
    documentElement: { appendChild() {} },
    getElementById(id) { return map[id] || null },
    createElement(tag) {
      const el = element({ id: "" });
      el.tag = tag;
      return el;
    },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    dispatchEvent(type) { (listeners[type] || []).forEach((fn) => fn()); },
    listeners
  };
}

test("refreshUrl sets ?v= and keeps the hash and other params", () => {
  assert.equal(U.refreshUrl({ pathname: "/", search: "", hash: "" }, "13"), "/?v=13");
  assert.equal(U.refreshUrl({ pathname: "/", search: "", hash: "#coach" }, "13"), "/?v=13#coach");
  assert.equal(U.refreshUrl({ pathname: "/", search: "?v=12", hash: "#coach" }, "13"), "/?v=13#coach");
  assert.equal(U.refreshUrl({ pathname: "/", search: "?call=abc", hash: "#coach" }, "13"), "/?call=abc&v=13#coach");
});

test("isCallActive is true when a call overlay or ring is showing", () => {
  const rtc = element({ id: "rtcLayer", hidden: true });
  const layer = element({ id: "callLayer", hidden: true });
  const ring = element({ id: "callRing", hidden: true });
  const doc = fakeDocument([rtc, layer, ring]);
  assert.equal(U.isCallActive(doc), false);
  rtc.hidden = false;
  assert.equal(U.isCallActive(doc), true);
  rtc.hidden = true;
  ring.hidden = false;
  assert.equal(U.isCallActive(doc), true);
  ring.hidden = true;
  layer.hidden = false;
  assert.equal(U.isCallActive(doc), true);
});

test("shouldOfferUpdate: service worker only when a controller already exists", () => {
  assert.equal(U.shouldOfferUpdate({ source: "sw", hasController: false, localVersion: "13" }), "no");
  assert.equal(U.shouldOfferUpdate({ source: "sw", hasController: true, localVersion: "13" }), "show");
});

test("shouldOfferUpdate: version.json mismatch is the iOS fallback, even without a controller", () => {
  assert.equal(U.shouldOfferUpdate({ source: "version", hasController: false, localVersion: "13", remoteVersion: "13" }), "no");
  assert.equal(U.shouldOfferUpdate({ source: "version", hasController: false, localVersion: "13", remoteVersion: "14" }), "show");
});

test("shouldOfferUpdate defers during a call and skips a repeat after the sessionStorage guard", () => {
  assert.equal(U.shouldOfferUpdate({ source: "version", localVersion: "13", remoteVersion: "14", inCall: true }), "defer");
  assert.equal(U.shouldOfferUpdate({ source: "sw", hasController: true, inCall: true }), "defer");
  assert.equal(U.shouldOfferUpdate({ source: "version", localVersion: "12", remoteVersion: "13", reloadedFor: "13" }), "no");
  assert.equal(U.shouldOfferUpdate({ source: "sw", hasController: true, localVersion: "12", reloadedFor: "13" }), "no");
  assert.equal(U.shouldOfferUpdate({ source: "version", localVersion: "13", remoteVersion: "14", reloadedFor: "13" }), "show");
});

test("alreadyReloaded reads the sessionStorage guard", () => {
  const store = { cgf: null, getItem(k) { return k === U.STORAGE_KEY ? this.cgf : null; }, setItem(k, v) { if (k === U.STORAGE_KEY) this.cgf = v; } };
  assert.equal(U.alreadyReloaded(store, "13"), false);
  store.setItem(U.STORAGE_KEY, "13");
  assert.equal(U.alreadyReloaded(store, "13"), true);
  assert.equal(U.alreadyReloaded(store, "14"), false);
});

test("start registers the worker, shows the bar on a waiting update, and reloads on tap", async () => {
  const bar = element({ id: "updateBar", hidden: true, className: "updatebar", textContent: "New version available, tap to refresh" });
  const doc = fakeDocument([bar]);
  const replaced = [];
  const win = {
    location: {
      pathname: "/",
      search: "",
      hash: "#coach",
      replace(url) { replaced.push(url); }
    },
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    dispatchEvent(type) { (this.listeners[type] || []).forEach((fn) => fn()); }
  };
  const store = { data: {}, getItem(k) { return this.data[k] || null; }, setItem(k, v) { this.data[k] = String(v); } };
  const workerListeners = {};
  const worker = { state: "installing", addEventListener(type, fn) { (workerListeners[type] ||= []).push(fn); } };
  const regListeners = {};
  const reg = {
    waiting: { state: "installed" },
    installing: worker,
    updateCalls: 0,
    async update() { this.updateCalls += 1; },
    addEventListener(type, fn) { (regListeners[type] ||= []).push(fn); }
  };
  const nav = { serviceWorker: { controller: {}, register: async (url) => { nav.registered = url; return reg; } } };
  const fetches = [];
  const fetchFn = async (url, init) => {
    fetches.push({ url, init });
    return { ok: true, json: async () => ({ v: "13" }) };
  };
  const intervals = [];
  const handle = U.start({
    version: "13",
    swUrl: "sw.js?v=14",
    navigator: nav,
    document: doc,
    window: win,
    sessionStorage: store,
    fetch: fetchFn,
    setInterval(fn, ms) { intervals.push({ fn, ms }); return 1; },
    clearInterval() {}
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(nav.registered, "sw.js?v=14");
  assert.equal(bar.hidden, false, "waiting worker with a controller shows the bar");
  assert.equal(bar.textContent, "New version available, tap to refresh");

  bar.hidden = true;
  (regListeners.updatefound || []).forEach((fn) => fn());
  worker.state = "installed";
  (workerListeners.statechange || []).forEach((fn) => fn());
  assert.equal(bar.hidden, false);

  bar.click();
  assert.equal(store.getItem(U.STORAGE_KEY), "13");
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0], "/?v=13#coach");

  assert.equal(intervals.length, 1);
  assert.equal(intervals[0].ms, U.CHECK_MS);
  assert.ok(U.CHECK_MS >= 5 * 60 * 1000 && U.CHECK_MS <= 10 * 60 * 1000);
  await intervals[0].fn();
  assert.ok(reg.updateCalls >= 1);
  assert.ok(fetches.some((f) => /\?t=\d+/.test(f.url) && f.url.includes("version.json") && f.init && f.init.cache === "no-store"));

  doc.visibilityState = "visible";
  doc.dispatchEvent("visibilitychange");
  win.dispatchEvent("focus");
  handle.stop();
});

test("start does not auto-reload on controllerchange and defers during a call", async () => {
  const bar = element({ id: "updateBar", hidden: true, className: "updatebar" });
  const doc = fakeDocument([bar]);
  const replaced = [];
  const swListeners = {};
  const nav = {
    serviceWorker: {
      controller: {},
      addEventListener(type, fn) { (swListeners[type] ||= []).push(fn); },
      register: async () => ({ addEventListener() {}, update: async () => {} })
    }
  };
  const win = {
    location: { pathname: "/", search: "", hash: "", replace(url) { replaced.push(url); } },
    addEventListener() {}
  };
  let inCall = true;
  const handle = U.start({
    version: "13",
    navigator: nav,
    document: doc,
    window: win,
    sessionStorage: { getItem() { return null; }, setItem() {} },
    fetch: async () => ({ ok: true, json: async () => ({ v: "14" }) }),
    isInCall: () => inCall,
    setInterval() { return 1; },
    clearInterval() {}
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(bar.hidden, true, "banner stays hidden during a call");
  assert.equal(replaced.length, 0);
  bar.click();
  assert.equal(replaced.length, 0, "tap during a call does nothing");
  assert.equal(swListeners.controllerchange, undefined, "no controllerchange listener");

  inCall = false;
  handle.offer("version", "14");
  assert.equal(bar.hidden, false, "banner appears after the call ends");
  bar.click();
  assert.equal(replaced[0], "/?v=14");
  handle.stop();
});

test("page wiring, version 17 is aligned, and the service worker still claims without caching", () => {
  const html = read("index.html");
  const sw = read("sw.js");
  const version = JSON.parse(read("version.json"));
  assert.equal(version.v, "17");
  assert.equal(U.VERSION, "17");
  assert.match(html, /var CGF_VERSION = "17"/);
  assert.ok(html.includes('swUrl: "sw.js?v=17"'));
  assert.ok(html.includes('register("sw.js?v=17")'));
  assert.ok(!html.includes("sw.js?v=16"));
  assert.ok(sw.includes('CGF_SHELL = "cgf-shell-v17"'));
  assert.ok(!sw.includes("cgf-shell-v16"));
  assert.ok(html.includes('id="updateBar"'));
  assert.ok(html.includes("New version available, tap to refresh"));
  assert.ok(html.includes('src="app-update.js?v=2"'));
  assert.ok(html.includes("AppUpdate.start"));
  assert.ok(html.includes("Each deploy must bump version.json"));
  assert.match(sw, /skipWaiting/);
  assert.match(sw, /clients\.claim/);
  assert.match(sw, /addEventListener\("fetch"/);
  assert.equal(/respondWith/.test(sw), false);
  assert.match(sw, /addEventListener\("push"/);
  assert.match(sw, /notificationclick/);
  assert.match(html, /cgf-open/);
  const readme = read("README.md");
  assert.match(readme, /version\.json/);
  assert.match(readme, /CGF_VERSION/);
  assert.match(readme, /CGF_SHELL/);
});

test("first visit: the first service worker install does not show the banner, a later update does", async () => {
  const bar = element({ id: "updateBar", hidden: true, className: "updatebar" });
  const doc = fakeDocument([bar]);
  const regListeners = {};
  const reg = {
    waiting: null,
    installing: null,
    active: null,
    async update() {},
    addEventListener(type, fn) { (regListeners[type] ||= []).push(fn); }
  };
  const sw = { controller: null, register: async () => reg };
  const handle = U.start({
    version: "15",
    navigator: { serviceWorker: sw },
    document: doc,
    window: { location: { pathname: "/", search: "", hash: "", replace() {} }, addEventListener() {} },
    sessionStorage: { getItem() { return null; }, setItem() {} },
    fetch: async () => ({ ok: true, json: async () => ({ v: "15" }) }),
    setInterval() { return 1; },
    clearInterval() {}
  });
  await new Promise((r) => setImmediate(r));
  function install(worker) {
    const listeners = {};
    worker.addEventListener = (type, fn) => { (listeners[type] ||= []).push(fn); };
    reg.installing = worker;
    (regListeners.updatefound || []).forEach((fn) => fn());
    worker.state = "installed";
    (listeners.statechange || []).forEach((fn) => fn());
    worker.state = "activated";
    sw.controller = worker;
    reg.active = worker;
    (listeners.statechange || []).forEach((fn) => fn());
  }
  install({ state: "installing" });
  assert.equal(bar.hidden, true, "first install on a first visit is not an update");
  install({ state: "installing" });
  assert.equal(bar.hidden, false, "a newer worker arriving later is an update");
  handle.stop();
});
