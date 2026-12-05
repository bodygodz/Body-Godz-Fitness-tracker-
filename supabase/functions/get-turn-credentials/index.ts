// get-turn-credentials: short-lived ICE servers for a trainer-client
// video call. JWT required. Only the two people on that call can mint
// credentials, and only while the call is ringing or active.
//
// Cloudflare TURN key lives in Vault (turn_key_id, turn_key_secret),
// read through the service-role-only RPC public.cgf_turn_config().
// If either secret is missing, this returns public STUN servers only.
// The front end always gets an iceServers array it can pass to
// RTCPeerConnection.

import { cleanIceServers, canMintFor, hasTurnSecrets, iceFromCloudflare, iceUrlFor, isUuid, stunFallback, TURN_TTL_SECONDS } from "./logic.mjs";

type Json = Record<string, unknown>;

function json(status: number, body: Json) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

const base = String(Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
const serviceKey = String(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();

function svcHeaders(extra?: Record<string, string>) {
  return Object.assign({
    apikey: serviceKey,
    Authorization: "Bearer " + serviceKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  }, extra || {});
}

async function rest(path: string, init?: RequestInit) {
  const res = await fetch(base + "/rest/v1/" + path, Object.assign({ headers: svcHeaders() }, init || {}));
  if (!res.ok) throw new Error("rest " + path.split("?")[0] + " " + res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function userFrom(req: Request) {
  const auth = String(req.headers.get("Authorization") || "");
  if (!/^Bearer\s+\S/.test(auth)) return null;
  const res = await fetch(base + "/auth/v1/user", {
    headers: { apikey: serviceKey, Authorization: auth, Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return null;
  const body = await res.json() as Json;
  const id = String(body.id || "");
  return id ? id : null;
}

async function turnConfig(): Promise<Json> {
  const res = await fetch(base + "/rest/v1/rpc/cgf_turn_config", { method: "POST", headers: svcHeaders(), body: "{}" });
  if (!res.ok) return {};
  const text = await res.text();
  return text ? JSON.parse(text) as Json : {};
}

async function mintCloudflare(cfg: Json) {
  const url = iceUrlFor(cfg.turn_key_id);
  const secret = String(cfg.turn_key_secret || "").trim();
  if (!url || !secret) return null;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    console.error("turn mint failed", res.status);
    return null;
  }
  try { return iceFromCloudflare(await res.json()); } catch (_e) { return null; }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  const userId = await userFrom(req);
  if (!userId) return json(401, { error: "Sign in to continue." });
  let body: Json = {};
  try { body = await req.json(); } catch (_e) { body = {}; }
  const callId = String(body.call_id || "");
  if (!isUuid(callId)) return json(400, { error: "Missing call." });
  let rows: Json[] = [];
  try {
    rows = await rest("video_calls?select=id,caller_id,callee_id,status,created_at&id=eq." + callId) as Json[];
  } catch (_e) {
    return json(500, { error: "Could not look up the call." });
  }
  const call = rows && rows[0];
  if (!canMintFor(call, userId, Date.now())) return json(403, { error: "You can't join that call." });

  const cfg = await turnConfig();
  let iceServers = stunFallback();
  let source = "stun";
  if (hasTurnSecrets(cfg)) {
    const minted = await mintCloudflare(cfg);
    if (minted && minted.length) {
      iceServers = cleanIceServers(minted);
      source = "turn";
    }
  }
  return json(200, { iceServers, source, ttl: source === "turn" ? TURN_TTL_SECONDS : 0 });
});
