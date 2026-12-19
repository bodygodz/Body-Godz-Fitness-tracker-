// MCP server for Curly Gurl Fitness.
// AI apps (Grok Bot, Claude, ChatGPT) send a personal bearer token.
// The token hash is looked up in public.ai_connector_tokens. Role always
// comes from public.profiles, never from the client.
//
// Deploy with verify_jwt = false. Auth is the personal cgf_ token, not a
// Supabase user JWT.
//
//   supabase functions deploy cgf-mcp --no-verify-jwt
//
// Run supabase/ai-connector.sql before the first successful connection.

import {
  corsHeaders,
  extractToken,
  handleMcpBody,
  hashToken,
  jsonRpcError,
} from "./logic.mjs";

type Json = Record<string, unknown>;

const cors = corsHeaders();

function json(status: number, body: unknown, extra?: Record<string, string>) {
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: Object.assign({ "Content-Type": "application/json", "Cache-Control": "no-store" }, cors, extra || {}),
  });
}

function empty(status: number) {
  return new Response(null, { status, headers: Object.assign({ "Cache-Control": "no-store" }, cors) });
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
  const opt = init || {};
  const headers = Object.assign({}, svcHeaders(), (opt.headers || {}) as Record<string, string>);
  const res = await fetch(base + "/rest/v1/" + path, Object.assign({}, opt, { headers }));
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try { data = JSON.parse(text); } catch (_e) { data = { message: text }; }
  }
  if (!res.ok) {
    const err = new Error("Request failed");
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return data;
}

async function lookupToken(raw: string) {
  const hashed = await hashToken(raw);
  const rows = await rest(
    "ai_connector_tokens?token_hash=eq." + encodeURIComponent(hashed)
      + "&revoked_at=is.null&select=id,owner_id,revoked_at",
  ) as Json[];
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || !row.owner_id || row.revoked_at) return null;
  await rest("ai_connector_tokens?id=eq." + encodeURIComponent(String(row.id)), {
    method: "PATCH",
    headers: svcHeaders({ Prefer: "return=minimal" }),
    body: JSON.stringify({ last_used_at: new Date().toISOString() }),
  }).catch(() => {});
  return { id: String(row.id), ownerId: String(row.owner_id) };
}

async function readProfileRole(ownerId: string) {
  const rows = await rest(
    "profiles?id=eq." + encodeURIComponent(ownerId) + "&select=id,role",
  ) as Json[];
  const row = Array.isArray(rows) ? rows[0] : null;
  return row && row.role ? String(row.role) : "";
}

function makeStore(ownerId: string) {
  return {
    async readRole() {
      return await readProfileRole(ownerId);
    },
    async getPersonalPlan() {
      const rows = await rest(
        "personal_plans?owner_id=eq." + encodeURIComponent(ownerId) + "&select=plan",
      ) as Json[];
      const row = Array.isArray(rows) ? rows[0] : null;
      const plan = row && row.plan && typeof row.plan === "object" ? row.plan as Json : {};
      return {
        week: plan.week || null,
        meals: plan.meals || null,
        targets: plan.targets || null,
      };
    },
    async savePersonalPlan(plan: Json) {
      await rest("personal_plans?on_conflict=owner_id", {
        method: "POST",
        headers: svcHeaders({ Prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify({
          owner_id: ownerId,
          plan: { week: plan.week || null, meals: plan.meals || null, targets: plan.targets || null },
          updated_at: new Date().toISOString(),
        }),
      });
    },
    async listClients() {
      const links = await rest(
        "trainer_clients?trainer_id=eq." + encodeURIComponent(ownerId) + "&select=client_id,created_at",
      ) as Json[];
      const ids = (Array.isArray(links) ? links : []).map((row) => String(row.client_id || "")).filter(Boolean);
      if (!ids.length) return [];
      const profiles = await rest(
        "profiles?id=in.(" + ids.map(encodeURIComponent).join(",") + ")&select=id,name,email,role",
      ) as Json[];
      const byId: Record<string, Json> = {};
      (Array.isArray(profiles) ? profiles : []).forEach((row) => {
        byId[String(row.id)] = row;
      });
      return ids.map((id) => {
        const profile = byId[id] || {};
        if (profile.role && profile.role !== "client") return null;
        return {
          client_id: id,
          name: String(profile.name || ""),
          email: String(profile.email || ""),
        };
      }).filter(Boolean);
    },
    async isLinkedClient(clientId: string) {
      const role = await readProfileRole(ownerId);
      if (role !== "trainer") return false;
      const links = await rest(
        "trainer_clients?trainer_id=eq." + encodeURIComponent(ownerId)
          + "&client_id=eq." + encodeURIComponent(clientId)
          + "&select=client_id",
      ) as Json[];
      if (!Array.isArray(links) || !links[0]) return false;
      const clientRole = await readProfileRole(clientId);
      return clientRole === "client";
    },
    async getClientPlan(clientId: string) {
      const rows = await rest(
        "client_assignments?trainer_id=eq." + encodeURIComponent(ownerId)
          + "&client_id=eq." + encodeURIComponent(clientId)
          + "&select=workouts,meals,updated_at",
      ) as Json[];
      const row = Array.isArray(rows) ? rows[0] : null;
      return {
        workouts: row && Array.isArray(row.workouts) ? row.workouts : [],
        meals: row && row.meals && typeof row.meals === "object" ? row.meals : {},
      };
    },
    async saveClientPlan(clientId: string, plan: { workouts: unknown; meals: unknown }) {
      const role = await readProfileRole(ownerId);
      if (role !== "trainer") throw new Error("Only a trainer can assign a plan.");
      const linked = await this.isLinkedClient(clientId);
      if (!linked) throw new Error("That person is not a client on your account.");
      await rest("client_assignments?on_conflict=trainer_id,client_id", {
        method: "POST",
        headers: svcHeaders({ Prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify({
          trainer_id: ownerId,
          client_id: clientId,
          workouts: Array.isArray(plan.workouts) ? plan.workouts : [],
          meals: plan.meals && typeof plan.meals === "object" ? plan.meals : {},
          updated_at: new Date().toISOString(),
        }),
      });
    },
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return empty(204);

  if (req.method === "GET") {
    return json(405, { error: "Use POST with a personal Curly Gurl token." });
  }
  if (req.method === "DELETE") return empty(204);
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  if (!base || !serviceKey) {
    return json(500, jsonRpcError(null, -32603, "The connector is not configured."));
  }

  const token = extractToken(req.headers, new URL(req.url));
  if (!token) {
    return json(401, jsonRpcError(null, -32001, "Send a personal Curly Gurl token as Authorization Bearer, x-cgf-token, or ?token=."));
  }

  let session: { id: string; ownerId: string } | null = null;
  try {
    session = await lookupToken(token);
  } catch (_e) {
    return json(500, jsonRpcError(null, -32603, "The connector could not check that token."));
  }
  if (!session) {
    return json(401, jsonRpcError(null, -32001, "That token is missing, revoked, or not valid."));
  }

  let body: unknown = null;
  try {
    body = await req.json();
  } catch (_e) {
    return json(400, jsonRpcError(null, -32700, "Parse error"));
  }

  const result = await handleMcpBody(body, makeStore(session.ownerId));
  if (result.notificationsOnly) return empty(202);
  return json(result.status, result.payload, {
    "Mcp-Session-Id": session.id,
    "MCP-Protocol-Version": "2025-03-26",
  });
});
