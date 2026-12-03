// Emails Nic when someone joins the free beta.
// The signup itself is saved by public.beta_signup before this runs.
// This function never writes the database, so a mail failure cannot
// undo a signup. Return 200 even when Resend fails so the webhook
// does not keep retrying a bad key.
//
// The repo does not already send mail. Supabase Auth confirmation
// mail is separate and is not reused here.
//
// Do not deploy from the app. The project owner deploys this function.
//   supabase functions deploy beta-signup-email
//
// Secrets to set (values stay in Supabase, never in this file):
//   RESEND_API_KEY       Resend API key
//   RESEND_FROM_EMAIL    Verified sender, for example "Curly Gurl Fitness <beta@yourdomain>"
//   BETA_OWNER_EMAIL     Inbox that receives each signup
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are already injected.
//
// Database webhook (Dashboard → Database → Webhooks → Create):
//   Name: beta-signup-email
//   Table: public.beta_signups
//   Events: INSERT
//   Method: POST
//   URL: https://igqxmqirscpurssbuacu.supabase.co/functions/v1/beta-signup-email
//   Header Authorization: Bearer <service_role key from Project Settings → API>
//   Header apikey: <the same service_role key>
// Use the service_role key, not the anon or publishable key.
// The webhook runs after the row is committed. If it never fires,
// the signup still stands and the row is in public.beta_signups.

export function oneLine(value, max) {
  const text = String(value == null ? "" : value).replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return text.slice(0, max);
}

export function emailOk(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ""));
}

export function formatWhen(iso) {
  const d = new Date(iso);
  if (!isFinite(d.getTime())) return oneLine(iso, 80);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n) => String(n).padStart(2, "0");
  return months[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear()
    + " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + " UTC";
}

export function sameSecret(got, want) {
  const a = String(got || "");
  const b = String(want || "");
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function authorized(req, env) {
  const service = String(env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const header = req.headers.get("Authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  return sameSecret(token, service);
}

export function buildNotice(row, filled, cap) {
  const kind = row && row.kind === "waitlist" ? "waitlist" : "beta";
  const name = oneLine(row && row.name, 80);
  const email = oneLine(row && row.email, 254);
  const when = formatWhen(row && row.created_at);
  const haveCount = typeof filled === "number" && filled >= 0;
  const haveCap = typeof cap === "number" && cap >= 0;
  const full = kind === "beta" && haveCount && haveCap && filled >= cap;
  const countLine = !haveCount
    ? "Spots filled: unavailable"
    : (haveCap ? "Spots filled: " + filled + " of " + cap : "Spots filled: " + filled);
  let subject;
  const who = name || "New signup";
  if (full) subject = "Beta is full (" + filled + "/" + cap + ") — " + who;
  else if (kind === "waitlist") subject = "Beta waitlist — " + who;
  else subject = "Beta signup (" + (haveCount ? filled : "?") + "/" + (haveCap ? cap : "?") + ") — " + who;

  const lines = [];
  if (full) {
    lines.push("Beta is full. Signup is now closed.");
    lines.push("");
  }
  lines.push(kind === "waitlist"
    ? "Someone joined the Curly Gurl Fitness beta waitlist."
    : "Someone joined the Curly Gurl Fitness free beta.");
  lines.push("");
  lines.push("Name: " + (name || "(none)"));
  lines.push("Email: " + (email || "(none)"));
  lines.push("Signed up: " + (when || "(unknown)"));
  lines.push(countLine);
  if (kind === "waitlist") {
    lines.push("");
    lines.push("This person did not take a beta spot.");
  }
  return { subject: subject, text: lines.join("\n"), full: full, kind: kind };
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: { "Content-Type": "application/json" }
  });
}

function countHeader(res) {
  const range = res.headers.get("content-range") || "";
  const match = /\/(\d+)$/.exec(range);
  return match ? Number(match[1]) : null;
}

async function loadStats(env, send) {
  const base = String(env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  const key = String(env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!base || !key) return { filled: null, cap: null };
  const headers = {
    apikey: key,
    Authorization: "Bearer " + key,
    Accept: "application/json",
    Prefer: "count=exact"
  };
  const countRes = await send(base + "/rest/v1/beta_signups?kind=eq.beta&select=id", {
    headers: Object.assign({ Range: "0-0" }, headers)
  });
  const filled = countHeader(countRes);
  const capRes = await send(base + "/rest/v1/beta_settings?id=eq.1&select=cap", { headers: headers });
  if (!capRes.ok) return { filled: filled, cap: null };
  const settings = await capRes.json();
  const raw = settings && settings[0] ? Number(settings[0].cap) : NaN;
  return { filled: filled, cap: Number.isFinite(raw) ? raw : null };
}

export async function handleRequest(req, env, fetchImpl) {
  const send = fetchImpl || fetch;
  if (req.method !== "POST") return json(405, { emailed: false, error: "POST only" });
  if (!authorized(req, env)) return json(401, { emailed: false, error: "Unauthorized" });

  let payload = {};
  try { payload = await req.json(); } catch (_e) { payload = {}; }
  if (payload.type && payload.type !== "INSERT") {
    return json(200, { emailed: false, skipped: "not-insert" });
  }
  if (payload.table && payload.table !== "beta_signups") {
    return json(200, { emailed: false, skipped: "other-table" });
  }
  const record = payload.record && typeof payload.record === "object" ? payload.record : payload;
  const email = oneLine(record.email, 254);
  if (!emailOk(email)) return json(200, { emailed: false, skipped: "missing-email" });

  const apiKey = String(env.get("RESEND_API_KEY") || "").trim();
  const from = oneLine(env.get("RESEND_FROM_EMAIL"), 320);
  const owner = oneLine(env.get("BETA_OWNER_EMAIL"), 320);
  // From may be "Curly Gurl Fitness <beta@domain>". Only the inbox must be a plain email.
  if (!apiKey || from.indexOf("@") < 0 || !emailOk(owner)) {
    return json(200, { emailed: false, reason: "missing-secret" });
  }

  let filled = null;
  let cap = null;
  try {
    const stats = await loadStats(env, send);
    filled = stats.filled;
    cap = stats.cap;
  } catch (_e) {
    filled = null;
    cap = null;
  }

  const notice = buildNotice({
    name: record.name,
    email: email,
    kind: record.kind,
    created_at: record.created_at
  }, filled, cap);

  try {
    const res = await send("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: from,
        to: [owner],
        subject: notice.subject,
        text: notice.text
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) {
      console.error("beta signup email failed", res.status);
      return json(200, { emailed: false, reason: "provider" });
    }
    return json(200, { emailed: true, full: notice.full });
  } catch (_e) {
    console.error("beta signup email failed");
    return json(200, { emailed: false, reason: "provider" });
  }
}

if (typeof Deno !== "undefined" && Deno.serve) {
  Deno.serve((req) => handleRequest(req, Deno.env, fetch));
}
