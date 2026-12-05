// Pure helpers for get-turn-credentials. No Deno or network here.
// `node --test` covers them (see get-turn-credentials.test.mjs).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STUN_SERVERS = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  { urls: "stun:stun.cloudflare.com:3478" }
];

// Long enough for a coaching session, well under Cloudflare's 48-hour max.
export const TURN_TTL_SECONDS = 3600;

export const CLOUDFLARE_ICE_URL = "https://rtc.live.cloudflare.com/v1/turn/keys/";

export function isUuid(id) {
  return UUID_RE.test(String(id || ""));
}

export function iceUrlFor(keyId) {
  const id = String(keyId || "").trim();
  if (!id || id.length > 80 || /[^A-Za-z0-9_-]/.test(id)) return "";
  return CLOUDFLARE_ICE_URL + id + "/credentials/generate-ice-servers";
}

export function hasTurnSecrets(cfg) {
  const c = cfg || {};
  return !!(String(c.turn_key_id || "").trim() && String(c.turn_key_secret || "").trim());
}

// A call the signed-in user can mint credentials for: they are on it,
// and it is still ringing or live, and not stale.
export function canMintFor(call, userId, now) {
  if (!call || !userId) return false;
  if (call.caller_id !== userId && call.callee_id !== userId) return false;
  if (call.status !== "ringing" && call.status !== "active") return false;
  const at = Date.parse(call.created_at);
  if (!isFinite(at)) return false;
  const t = Number(now) || Date.now();
  return t - at < 6 * 60 * 60 * 1000 && t - at > -60000;
}

function oneUrl(value) {
  const u = String(value || "").trim();
  if (!u || u.length > 200) return "";
  if (!/^(stun|turn|turns):/i.test(u)) return "";
  return u;
}

function cleanUrls(raw) {
  const list = Array.isArray(raw) ? raw : [raw];
  const out = [];
  for (const item of list) {
    const u = oneUrl(item);
    if (u) out.push(u);
  }
  return out;
}

// Only well-formed ICE server entries reach the browser.
export function cleanIceServers(servers) {
  if (!Array.isArray(servers)) return [];
  const out = [];
  for (const s of servers) {
    if (!s || typeof s !== "object") continue;
    const urls = cleanUrls(s.urls);
    if (!urls.length) continue;
    const row = { urls: urls.length === 1 ? urls[0] : urls };
    const user = String(s.username || "");
    const cred = String(s.credential || "");
    if (user && cred && user.length <= 500 && cred.length <= 500) {
      row.username = user;
      row.credential = cred;
    }
    out.push(row);
  }
  return out;
}

export function iceFromCloudflare(body) {
  const cleaned = cleanIceServers(body && body.iceServers);
  return cleaned.length ? cleaned : null;
}

export function stunFallback() {
  return STUN_SERVERS.slice();
}
