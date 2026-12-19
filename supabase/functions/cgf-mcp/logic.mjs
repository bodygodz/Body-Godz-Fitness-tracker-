// MCP protocol, token auth, role isolation, and plan merge for cgf-mcp.
// No Deno or network here. `node --test` covers this file.

export const MCP_PROTOCOL = "2025-03-26";
export const SERVER_NAME = "curly-gurl-fitness";
export const SERVER_VERSION = "17";
export const MCP_URL = "https://igqxmqirscpurssbuacu.supabase.co/functions/v1/cgf-mcp";

export const PERSONAL_TOOLS = ["get_my_plan", "save_my_plan"];
export const TRAINER_TOOLS = ["list_my_clients", "get_client_plan", "assign_client_plan"];

const DAY_INDEX = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6
};
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MEAL_TYPES = { breakfast: 1, lunch: 1, snack: 1, dinner: 1 };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^cgf_[0-9a-f]{64}$/i;

export function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, accept, x-cgf-token, x-client-info, mcp-session-id, mcp-protocol-version, last-event-id",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS, DELETE",
    "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version"
  };
}

export function jsonRpcError(id, code, message, data) {
  const err = { jsonrpc: "2.0", id: id == null ? null : id, error: { code, message } };
  if (data !== undefined) err.error.data = data;
  return err;
}

export function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id: id == null ? null : id, result };
}

export function isNotification(msg) {
  return !!(msg && typeof msg === "object" && msg.method && msg.id === undefined);
}

export function parseJsonRpc(body) {
  if (body == null) return { ok: false, error: jsonRpcError(null, -32700, "Parse error") };
  if (Array.isArray(body)) {
    if (!body.length) return { ok: false, error: jsonRpcError(null, -32600, "Invalid Request") };
    return { ok: true, batch: true, messages: body };
  }
  if (typeof body !== "object") return { ok: false, error: jsonRpcError(null, -32600, "Invalid Request") };
  return { ok: true, batch: false, messages: [body] };
}

export function extractToken(headers, url) {
  const get = (name) => {
    if (!headers) return "";
    if (typeof headers.get === "function") return String(headers.get(name) || "");
    const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? String(headers[key] || "") : "";
  };
  const custom = get("x-cgf-token").trim();
  if (TOKEN_RE.test(custom)) return custom;
  const auth = get("authorization").trim();
  const bearer = auth.match(/^Bearer\s+(\S+)/i);
  if (bearer && TOKEN_RE.test(bearer[1])) return bearer[1];
  try {
    const parsed = url instanceof URL ? url : new URL(String(url || "https://local/"));
    const query = String(parsed.searchParams.get("token") || "").trim();
    if (TOKEN_RE.test(query)) return query;
  } catch (_e) {}
  return "";
}

export async function hashToken(token) {
  const bytes = new TextEncoder().encode(String(token || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function tokenLooksValid(token) {
  return TOKEN_RE.test(String(token || ""));
}

export function isTrainerRole(role) {
  return String(role || "") === "trainer";
}

export function toolsForRole(role) {
  const personal = [
    {
      name: "get_my_plan",
      description: "Read this account's current workout week, meal plan, and daily targets from Curly Gurl Fitness.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }
    },
    {
      name: "save_my_plan",
      description:
        "Save a workout week, meal plan, and/or daily targets onto this account. Days and meals already saved that this payload does not name are kept. Uses the same week/meals/targets JSON as Plan chat.",
      inputSchema: {
        type: "object",
        properties: {
          week: { description: "Workout days keyed by weekday name or 0-6, or an array of day objects." },
          meals: { description: "Meal plan as a list, or an object with daily and/or days." },
          targets: { description: "Daily calories and protein targets." }
        }
      }
    }
  ];
  if (!isTrainerRole(role)) return personal;
  return personal.concat([
    {
      name: "list_my_clients",
      description: "List clients actively linked to this trainer account.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }
    },
    {
      name: "get_client_plan",
      description: "Read the workouts and meal plan assigned to one linked client.",
      inputSchema: {
        type: "object",
        properties: { client_id: { type: "string", description: "Linked client profile id." } },
        required: ["client_id"]
      }
    },
    {
      name: "assign_client_plan",
      description:
        "Assign workouts and/or a meal plan to a linked client. Existing workouts and meal days that this payload does not name are kept. The client is notified the same way as an in-app assignment.",
      inputSchema: {
        type: "object",
        properties: {
          client_id: { type: "string" },
          workouts: { description: "Assigned workout list, or a Plan chat week object." },
          week: { description: "Alias for a Plan chat workout week." },
          meals: { description: "Meal plan keyed by YYYY-MM-DD, or a Plan chat meals object." }
        },
        required: ["client_id"]
      }
    }
  ]);
}

export function initializeResult(protocolVersion) {
  const requested = String(protocolVersion || MCP_PROTOCOL);
  const version = requested === "2024-11-05" || requested === "2025-03-26" || requested === "2025-06-18"
    ? requested
    : MCP_PROTOCOL;
  return {
    protocolVersion: version,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
    instructions:
      "Curly Gurl Fitness plan connector. Personal tools read and merge this account's workout and meal plan. Trainer tools appear only for a trainer account."
  };
}

function cleanText(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}
function capWord(value) {
  const text = cleanText(value, 80).replace(/[.]+$/g, "");
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}
function weekdayIndex(word) {
  const key = String(word || "").toLowerCase();
  return Object.prototype.hasOwnProperty.call(DAY_INDEX, key) ? DAY_INDEX[key] : null;
}
function hasTargets(targets) {
  return !!(targets && (targets.calories || targets.protein || targets.proteinLow));
}
function copyExercises(list, dow) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length && out.length < 12; i++) {
    const row = list[i];
    if (!row || typeof row !== "object") continue;
    const name = capWord(row.name);
    if (!name) continue;
    out.push({
      id: cleanText(row.id, 40) || ("acct-" + dow + "-" + out.length),
      name,
      target: cleanText(row.target, 80)
    });
  }
  return out;
}
function dayFromJson(value, dow) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const title = cleanText(value.title, 40) || "Workout";
  const note = cleanText(value.note, 120);
  const exercises = copyExercises(value.exercises, dow);
  const rest = !!value.rest && !exercises.length;
  return {
    dow,
    title,
    short: (cleanText(value.short, 8) || title).slice(0, 8),
    note,
    rest,
    exercises
  };
}
function mealRows(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length && out.length < 8; i++) {
    const row = list[i];
    if (!row || typeof row !== "object") continue;
    let type = String(row.type || row.slot || "snack").toLowerCase();
    if (!MEAL_TYPES[type]) type = "snack";
    const name = cleanText(row.name, 120);
    if (!name) continue;
    let cal = row.cal == null || row.cal === "" ? null : Math.round(Number(row.cal));
    let protein = row.protein == null || row.protein === "" ? null : Math.round(Number(row.protein) * 10) / 10;
    if (!isFinite(cal) || cal < 0 || cal > 5000) cal = null;
    if (!isFinite(protein) || protein < 0 || protein > 400) protein = null;
    out.push({
      id: cleanText(row.id, 40) || ("acct-meal-" + type + "-" + out.length),
      name,
      cal,
      protein,
      type
    });
  }
  return out;
}
function assignWeekDay(week, key, value) {
  let dow = null;
  if (/^[0-6]$/.test(String(key))) dow = Number(key);
  else dow = weekdayIndex(key);
  if (dow == null) return;
  const day = dayFromJson(value, dow);
  if (day) week[dow] = day;
}

export function normalizePersonalPlan(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "The plan has to be an object with week, meals, or targets. Nothing was saved." };
  }
  const week = {};
  if (Array.isArray(data.week)) {
    data.week.forEach((row) => {
      if (!row || typeof row !== "object") return;
      assignWeekDay(week, row.weekday || row.day || row.dow, row);
    });
  } else if (data.week && typeof data.week === "object") {
    Object.keys(data.week).forEach((key) => {
      if (key === "__proto__" || key === "constructor" || key === "prototype") return;
      assignWeekDay(week, key, data.week[key]);
    });
  }
  let meals = null;
  if (Array.isArray(data.meals)) {
    const daily = mealRows(data.meals);
    if (daily.length) meals = { mode: "daily", daily };
  } else if (data.meals && typeof data.meals === "object") {
    const days = {};
    const source = data.meals.days && typeof data.meals.days === "object" ? data.meals.days : null;
    if (source) {
      Object.keys(source).forEach((key) => {
        if (key === "__proto__" || key === "constructor" || key === "prototype") return;
        const dow = /^[0-6]$/.test(String(key)) ? Number(key) : weekdayIndex(key);
        if (dow == null) return;
        const rows = mealRows(source[key]);
        if (rows.length) days[dow] = rows;
      });
    }
    const shared = mealRows(data.meals.daily || data.meals.items);
    if (Object.keys(days).length) meals = { mode: "days", days, daily: shared };
    else if (shared.length) meals = { mode: "daily", daily: shared };
  }
  let targets = null;
  if (data.targets && typeof data.targets === "object") {
    const calories = Number(data.targets.calories != null ? data.targets.calories : data.targets.kcal);
    const protein = Number(data.targets.protein);
    const next = {};
    if (isFinite(calories) && calories >= 800 && calories <= 8000) next.calories = Math.round(calories);
    if (isFinite(protein) && protein > 0 && protein <= 400) next.protein = Math.round(protein * 10) / 10;
    if (data.targets.proteinLow != null && data.targets.proteinHigh != null) {
      next.proteinLow = Number(data.targets.proteinLow);
      next.proteinHigh = Number(data.targets.proteinHigh);
    }
    if (hasTargets(next)) targets = next;
  }
  if (!Object.keys(week).length && !meals && !targets) {
    return { ok: false, error: "Send at least one weekday, one meal, or daily targets. Nothing was saved." };
  }
  return {
    ok: true,
    week: Object.keys(week).length ? week : null,
    meals,
    targets
  };
}

export function mergeAccountPlan(existing, parsed) {
  const rec = existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {};
  const week = rec.week && typeof rec.week === "object" && !Array.isArray(rec.week) ? Object.assign({}, rec.week) : null;
  const next = {
    week,
    meals: rec.meals || null,
    targets: rec.targets || null
  };
  if (parsed && parsed.week) {
    next.week = next.week || {};
    Object.keys(parsed.week).forEach((key) => {
      next.week[String(key)] = parsed.week[key];
    });
  }
  if (parsed && parsed.meals) next.meals = parsed.meals;
  if (parsed && hasTargets(parsed.targets)) next.targets = parsed.targets;
  return next;
}

export function cleanAssignedWorkouts(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    if (!row || !String(row.name || "").trim()) return null;
    const exercises = Array.isArray(row.exercises) ? row.exercises.map((ex) => {
      const name = String(ex && ex.name || "").trim();
      if (!name) return null;
      return {
        id: String(ex.id || ""),
        name: name.slice(0, 80),
        target: String(ex.target || "").slice(0, 80),
        kind: ex.kind === "time" ? "time" : "reps"
      };
    }).filter(Boolean) : [];
    return {
      id: String(row.id || ""),
      name: String(row.name).trim().slice(0, 80),
      exercises,
      type: String(row.type || "regular").slice(0, 20),
      assignedAt: Number(row.assignedAt) || Date.now()
    };
  }).filter(Boolean);
}

export function weekToAssignedWorkouts(week) {
  if (!week || typeof week !== "object") return [];
  const out = [];
  Object.keys(week).forEach((key) => {
    const day = week[key];
    if (!day || typeof day !== "object") return;
    const dow = /^[0-6]$/.test(String(key)) ? Number(key) : weekdayIndex(key);
    const label = dow != null && DAY_NAMES[dow] ? DAY_NAMES[dow] : String(key);
    const title = cleanText(day.title, 40) || "Workout";
    out.push({
      id: cleanText(day.id, 40) || ("acct-" + (dow == null ? key : dow)),
      name: (label + ": " + title).slice(0, 80),
      exercises: copyExercises(day.exercises, dow == null ? 0 : dow).map((ex) => ({
        id: ex.id,
        name: ex.name,
        target: ex.target,
        kind: "reps"
      })),
      type: day.rest ? "rest" : "regular",
      assignedAt: Date.now()
    });
  });
  return cleanAssignedWorkouts(out);
}

export function mergeAssignedWorkouts(existing, incoming) {
  const have = cleanAssignedWorkouts(existing);
  const next = cleanAssignedWorkouts(incoming);
  next.forEach((row) => {
    const i = have.findIndex((item) =>
      (row.id && String(item.id) === String(row.id))
      || String(item.name || "").toLowerCase() === String(row.name || "").toLowerCase()
    );
    if (i >= 0) have[i] = row;
    else have.push(row);
  });
  return have;
}

export function cleanMealDays(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  Object.keys(raw).forEach((date) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(raw[date])) return;
    out[date] = raw[date].map((item) => {
      if (!item || !String(item.name || "").trim()) return null;
      return {
        id: String(item.id || ""),
        name: String(item.name).trim().slice(0, 80),
        cal: Math.round(Number(item.cal) || 0),
        protein: Math.round((Number(item.protein) || 0) * 10) / 10,
        type: String(item.type || "snack").slice(0, 20)
      };
    }).filter(Boolean);
  });
  return out;
}

function ymd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + d;
}

export function planMealsToDateMap(meals, now) {
  const today = now instanceof Date ? now : new Date();
  if (!meals) return {};
  if (typeof meals === "object" && !Array.isArray(meals) && !meals.mode && !meals.daily && !meals.days && !meals.items) {
    return cleanMealDays(meals);
  }
  const parsed = normalizePersonalPlan({ meals, week: { monday: { title: "Keep", exercises: [{ name: "Keep" }] } } });
  const plan = parsed.ok ? parsed.meals : null;
  if (!plan) {
    if (Array.isArray(meals)) {
      const rows = mealRows(meals);
      const out = {};
      for (let i = 0; i < 7; i++) {
        const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
        out[ymd(day)] = rows.map((row, idx) => Object.assign({}, row, { id: row.id || ("meal-" + idx) }));
      }
      return out;
    }
    return {};
  }
  const out = {};
  if (plan.mode === "days" && plan.days) {
    for (let i = 0; i < 7; i++) {
      const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay() + i);
      const rows = plan.days[day.getDay()] || plan.days[String(day.getDay())];
      if (rows && rows.length) out[ymd(day)] = rows;
    }
  }
  const daily = Array.isArray(plan.daily) ? plan.daily : [];
  if (daily.length) {
    for (let i = 0; i < 7; i++) {
      const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      const key = ymd(day);
      if (!out[key]) out[key] = daily;
    }
  }
  return out;
}

export function mergeAssignedMeals(existing, incoming) {
  const have = cleanMealDays(existing);
  const next = incoming && typeof incoming === "object" ? incoming : {};
  Object.keys(next).forEach((date) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    have[date] = next[date];
  });
  return have;
}

export function isUuid(value) {
  return UUID_RE.test(String(value || ""));
}

function textResult(payload) {
  return {
    content: [{ type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2) }],
    structuredContent: typeof payload === "string" ? { text: payload } : payload
  };
}

function toolError(message) {
  return {
    isError: true,
    content: [{ type: "text", text: String(message || "That request could not be completed.") }]
  };
}

export async function handleRpc(message, ctx) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return jsonRpcError(null, -32600, "Invalid Request");
  }
  if (message.jsonrpc && message.jsonrpc !== "2.0") {
    return jsonRpcError(message.id, -32600, "Invalid Request");
  }
  const method = String(message.method || "");
  if (!method) return jsonRpcError(message.id, -32600, "Invalid Request");

  if (method === "notifications/initialized" || method === "initialized") {
    return null;
  }
  if (method === "ping") {
    return jsonRpcResult(message.id, {});
  }
  if (method === "initialize") {
    const params = message.params && typeof message.params === "object" ? message.params : {};
    return jsonRpcResult(message.id, initializeResult(params.protocolVersion));
  }
  if (method === "tools/list") {
    const role = await ctx.readRole();
    return jsonRpcResult(message.id, { tools: toolsForRole(role) });
  }
  if (method === "tools/call") {
    const params = message.params && typeof message.params === "object" ? message.params : {};
    const name = String(params.name || "");
    const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
    const role = await ctx.readRole();
    const allowed = toolsForRole(role).some((tool) => tool.name === name);
    if (!allowed) {
      return jsonRpcResult(message.id, toolError("That tool is not available on this account."));
    }
    try {
      const result = await callTool(name, args, ctx, role);
      return jsonRpcResult(message.id, result);
    } catch (err) {
      return jsonRpcResult(message.id, toolError(err && err.message ? err.message : "That request could not be completed."));
    }
  }
  if (isNotification(message)) return null;
  return jsonRpcError(message.id, -32601, "Method not found");
}

async function callTool(name, args, ctx, role) {
  if (name === "get_my_plan") {
    const plan = await ctx.getPersonalPlan();
    return textResult({
      week: plan && plan.week ? plan.week : null,
      meals: plan && plan.meals ? plan.meals : null,
      targets: plan && plan.targets ? plan.targets : null
    });
  }
  if (name === "save_my_plan") {
    const parsed = normalizePersonalPlan(args);
    if (!parsed.ok) return toolError(parsed.error);
    const existing = await ctx.getPersonalPlan();
    const merged = mergeAccountPlan(existing || {}, parsed);
    await ctx.savePersonalPlan(merged);
    return textResult({
      saved: true,
      week: merged.week,
      meals: merged.meals,
      targets: merged.targets,
      note: "Saved on this account. Days this payload did not name were kept."
    });
  }
  if (!isTrainerRole(role)) {
    return toolError("That tool is not available on this account.");
  }
  if (name === "list_my_clients") {
    const clients = await ctx.listClients();
    return textResult({ clients });
  }
  if (name === "get_client_plan") {
    const clientId = String(args.client_id || "");
    if (!isUuid(clientId)) return toolError("Name a linked client.");
    const linked = await ctx.isLinkedClient(clientId);
    if (!linked) return toolError("That person is not a client on your account.");
    const plan = await ctx.getClientPlan(clientId);
    return textResult({
      client_id: clientId,
      workouts: plan && plan.workouts ? plan.workouts : [],
      meals: plan && plan.meals ? plan.meals : {}
    });
  }
  if (name === "assign_client_plan") {
    const clientId = String(args.client_id || "");
    if (!isUuid(clientId)) return toolError("Name a linked client.");
    const linked = await ctx.isLinkedClient(clientId);
    if (!linked) return toolError("That person is not a client on your account.");
    const existing = await ctx.getClientPlan(clientId) || { workouts: [], meals: {} };
    let workouts = null;
    if (args.workouts != null || args.week != null) {
      const source = args.workouts != null ? args.workouts : args.week;
      const incoming = Array.isArray(source) ? cleanAssignedWorkouts(source) : weekToAssignedWorkouts(source);
      if (!incoming.length) return toolError("No workout was found to assign. Nothing was saved.");
      workouts = mergeAssignedWorkouts(existing.workouts, incoming);
    }
    let meals = null;
    if (args.meals != null) {
      const incomingMeals = planMealsToDateMap(args.meals);
      if (!Object.keys(incomingMeals).length) return toolError("No meal day was found to assign. Nothing was saved.");
      meals = mergeAssignedMeals(existing.meals, incomingMeals);
    }
    if (workouts == null && meals == null) {
      return toolError("Send workouts, a meal plan, or both. Nothing was saved.");
    }
    await ctx.saveClientPlan(clientId, {
      workouts: workouts == null ? existing.workouts : workouts,
      meals: meals == null ? existing.meals : meals
    });
    return textResult({
      saved: true,
      client_id: clientId,
      workouts: workouts == null ? existing.workouts : workouts,
      meals: meals == null ? existing.meals : meals,
      note: "Assigned to the linked client. Workouts and meal days this payload did not name were kept."
    });
  }
  return toolError("That tool is not available on this account.");
}

export async function handleMcpBody(body, ctx) {
  const parsed = parseJsonRpc(body);
  if (!parsed.ok) return { status: 400, payload: parsed.error, notificationsOnly: false };
  const replies = [];
  let sawRequest = false;
  for (const message of parsed.messages) {
    if (!isNotification(message) && message && message.method) sawRequest = true;
    const reply = await handleRpc(message, ctx);
    if (reply) replies.push(reply);
  }
  if (!sawRequest) return { status: 202, payload: null, notificationsOnly: true };
  if (!parsed.batch) return { status: 200, payload: replies[0] || null, notificationsOnly: false };
  return { status: 200, payload: replies, notificationsOnly: false };
}
