import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as M from "./supabase/functions/cgf-mcp/logic.mjs";

const CLIENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TRAINER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TOKEN = "cgf_" + "ab".repeat(32);

function memoryStore(role, seed) {
  const state = {
    role,
    plan: seed && seed.plan ? JSON.parse(JSON.stringify(seed.plan)) : { week: null, meals: null, targets: null },
    clients: seed && seed.clients ? seed.clients.slice() : [],
    assignments: seed && seed.assignments ? JSON.parse(JSON.stringify(seed.assignments)) : {},
    writes: []
  };
  return {
    state,
    async readRole() { return state.role; },
    async getPersonalPlan() { return JSON.parse(JSON.stringify(state.plan)); },
    async savePersonalPlan(plan) {
      state.plan = JSON.parse(JSON.stringify(plan));
      state.writes.push({ kind: "personal", plan: state.plan });
    },
    async listClients() { return state.clients.slice(); },
    async isLinkedClient(id) { return state.clients.some((row) => row.client_id === id); },
    async getClientPlan(id) {
      return JSON.parse(JSON.stringify(state.assignments[id] || { workouts: [], meals: {} }));
    },
    async saveClientPlan(id, plan) {
      if (state.role !== "trainer") throw new Error("Only a trainer can assign a plan.");
      if (!state.clients.some((row) => row.client_id === id)) throw new Error("That person is not a client on your account.");
      state.assignments[id] = JSON.parse(JSON.stringify(plan));
      state.writes.push({ kind: "assignment", id, plan: state.assignments[id] });
    }
  };
}

test("extractToken prefers a personal cgf token from bearer, header, or query", () => {
  assert.equal(M.extractToken({ authorization: "Bearer " + TOKEN }, "https://example.test/mcp"), TOKEN);
  assert.equal(M.extractToken({ "x-cgf-token": TOKEN }, "https://example.test/mcp"), TOKEN);
  assert.equal(M.extractToken({}, "https://example.test/mcp?token=" + TOKEN), TOKEN);
  assert.equal(M.extractToken({ authorization: "Bearer not-a-token" }, "https://example.test/mcp"), "");
  assert.equal(M.extractToken({ authorization: "Bearer aaa.bbb.ccc" }, "https://example.test/mcp"), "");
});

test("hashToken is sha-256 hex and never returns the plaintext", async () => {
  const hashed = await M.hashToken(TOKEN);
  assert.equal(hashed.length, 64);
  assert.match(hashed, /^[0-9a-f]{64}$/);
  assert.notEqual(hashed, TOKEN);
  assert.equal(await M.hashToken(TOKEN), hashed);
});

test("initialize, ping, and initialized notification follow MCP JSON-RPC", async () => {
  const store = memoryStore("client");
  const init = await M.handleRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, store);
  assert.equal(init.result.serverInfo.name, "curly-gurl-fitness");
  assert.equal(init.result.protocolVersion, "2025-03-26");
  assert.ok(init.result.capabilities.tools);
  const ping = await M.handleRpc({ jsonrpc: "2.0", id: 2, method: "ping" }, store);
  assert.deepEqual(ping.result, {});
  const note = await M.handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, store);
  assert.equal(note, null);
  const batch = await M.handleMcpBody([{ jsonrpc: "2.0", method: "notifications/initialized" }], store);
  assert.equal(batch.status, 202);
  assert.equal(batch.notificationsOnly, true);
});

test("tools/list hides trainer tools from a client or personal account", async () => {
  const client = memoryStore("client");
  const listed = await M.handleRpc({ jsonrpc: "2.0", id: 3, method: "tools/list" }, client);
  const names = listed.result.tools.map((tool) => tool.name);
  assert.deepEqual(names, ["get_my_plan", "save_my_plan"]);
  assert.equal(names.includes("list_my_clients"), false);
  assert.equal(names.includes("assign_client_plan"), false);
});

test("tools/list exposes trainer tools only when profiles.role is trainer", async () => {
  const trainer = memoryStore("trainer");
  const listed = await M.handleRpc({ jsonrpc: "2.0", id: 4, method: "tools/list" }, trainer);
  const names = listed.result.tools.map((tool) => tool.name);
  assert.deepEqual(names, ["get_my_plan", "save_my_plan", "list_my_clients", "get_client_plan", "assign_client_plan"]);
});

test("tools/call re-checks role and blocks a client from trainer tools", async () => {
  const client = memoryStore("client", { clients: [{ client_id: CLIENT, name: "Alex" }] });
  for (const name of ["list_my_clients", "get_client_plan", "assign_client_plan"]) {
    const reply = await M.handleRpc({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name, arguments: { client_id: CLIENT, workouts: [{ name: "Push", exercises: [{ name: "Press" }] }] } }
    }, client);
    assert.equal(reply.result.isError, true);
    assert.match(reply.result.content[0].text, /not available/i);
  }
  assert.equal(client.state.writes.length, 0);
});

test("a client cannot write client_assignments even if the store is asked", async () => {
  const client = memoryStore("client");
  await assert.rejects(() => client.saveClientPlan(CLIENT, { workouts: [], meals: {} }), /trainer/i);
});

test("save_my_plan merges named days and keeps the rest", async () => {
  const store = memoryStore("client", {
    plan: {
      week: {
        1: { dow: 1, title: "Push", exercises: [{ name: "Press", target: "3x8" }] },
        2: { dow: 2, title: "Pull", exercises: [{ name: "Row", target: "3x8" }] }
      },
      meals: { mode: "daily", daily: [{ name: "Eggs", type: "breakfast" }] },
      targets: { calories: 2200, protein: 140 }
    }
  });
  const reply = await M.handleRpc({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: {
      name: "save_my_plan",
      arguments: {
        week: { friday: { title: "Legs", exercises: [{ name: "Squat", target: "4x6" }] } }
      }
    }
  }, store);
  assert.equal(reply.result.isError, undefined);
  assert.equal(store.state.plan.week[1].title, "Push");
  assert.equal(store.state.plan.week[2].title, "Pull");
  assert.equal(store.state.plan.week[5].title, "Legs");
  assert.equal(store.state.plan.meals.daily[0].name, "Eggs");
  assert.equal(store.state.plan.targets.calories, 2200);
});

test("get_my_plan returns the stored week, meals, and targets", async () => {
  const store = memoryStore("solo", {
    plan: { week: { 1: { title: "Push" } }, meals: { mode: "daily", daily: [] }, targets: { protein: 130 } }
  });
  const reply = await M.handleRpc({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name: "get_my_plan", arguments: {} }
  }, store);
  const body = reply.result.structuredContent;
  assert.equal(body.week[1].title, "Push");
  assert.equal(body.targets.protein, 130);
});

test("trainer assign_client_plan merges workouts and meal days", async () => {
  const store = memoryStore("trainer", {
    clients: [{ client_id: CLIENT, name: "Alex" }],
    assignments: {
      [CLIENT]: {
        workouts: [
          { id: "w1", name: "Monday: Push", exercises: [{ name: "Press", target: "3x8" }], type: "regular", assignedAt: 1 }
        ],
        meals: {
          "2026-12-19": [{ id: "m1", name: "Eggs", cal: 400, protein: 30, type: "breakfast" }],
          "2026-12-20": [{ id: "m2", name: "Oats", cal: 350, protein: 20, type: "breakfast" }]
        }
      }
    }
  });
  const reply = await M.handleRpc({
    jsonrpc: "2.0",
    id: 8,
    method: "tools/call",
    params: {
      name: "assign_client_plan",
      arguments: {
        client_id: CLIENT,
        workouts: [{ id: "w2", name: "Friday: Legs", exercises: [{ name: "Squat", target: "4x6" }] }],
        meals: { "2026-12-21": [{ name: "Salmon", cal: 500, protein: 40, type: "dinner" }] }
      }
    }
  }, store);
  assert.equal(reply.result.isError, undefined);
  const saved = store.state.assignments[CLIENT];
  assert.equal(saved.workouts.length, 2);
  assert.equal(saved.workouts[0].name, "Monday: Push");
  assert.equal(saved.workouts[1].name, "Friday: Legs");
  assert.equal(saved.meals["2026-12-19"][0].name, "Eggs");
  assert.equal(saved.meals["2026-12-20"][0].name, "Oats");
  assert.equal(saved.meals["2026-12-21"][0].name, "Salmon");
});

test("trainer cannot read or assign a client who is not linked", async () => {
  const store = memoryStore("trainer", { clients: [{ client_id: CLIENT, name: "Alex" }] });
  const read = await M.handleRpc({
    jsonrpc: "2.0",
    id: 9,
    method: "tools/call",
    params: { name: "get_client_plan", arguments: { client_id: OTHER } }
  }, store);
  assert.equal(read.result.isError, true);
  const write = await M.handleRpc({
    jsonrpc: "2.0",
    id: 10,
    method: "tools/call",
    params: { name: "assign_client_plan", arguments: { client_id: OTHER, workouts: [{ name: "Push", exercises: [{ name: "Press" }] }] } }
  }, store);
  assert.equal(write.result.isError, true);
  assert.equal(store.state.writes.length, 0);
});

test("role is read on every tools/list and tools/call", async () => {
  const store = memoryStore("trainer");
  let reads = 0;
  const wrapped = Object.assign({}, store, {
    async readRole() {
      reads += 1;
      return store.state.role;
    }
  });
  await M.handleRpc({ jsonrpc: "2.0", id: 11, method: "tools/list" }, wrapped);
  store.state.role = "client";
  const listed = await M.handleRpc({ jsonrpc: "2.0", id: 12, method: "tools/list" }, wrapped);
  assert.equal(listed.result.tools.some((tool) => tool.name === "list_my_clients"), false);
  const call = await M.handleRpc({
    jsonrpc: "2.0",
    id: 13,
    method: "tools/call",
    params: { name: "list_my_clients", arguments: {} }
  }, wrapped);
  assert.equal(call.result.isError, true);
  assert.ok(reads >= 3);
});

test("merge helpers keep unnamed assignment days and replace a matching workout name", () => {
  const workouts = M.mergeAssignedWorkouts(
    [{ id: "a", name: "Push", exercises: [{ name: "Press" }] }, { id: "b", name: "Pull", exercises: [{ name: "Row" }] }],
    [{ id: "c", name: "Push", exercises: [{ name: "Dip" }] }]
  );
  assert.equal(workouts.length, 2);
  assert.equal(workouts[0].exercises[0].name, "Dip");
  assert.equal(workouts[1].name, "Pull");
  const meals = M.mergeAssignedMeals(
    { "2026-12-19": [{ name: "Eggs" }], "2026-12-20": [{ name: "Oats" }] },
    { "2026-12-20": [{ name: "Toast", cal: 200, protein: 8, type: "breakfast" }] }
  );
  assert.equal(meals["2026-12-19"][0].name, "Eggs");
  assert.equal(meals["2026-12-20"][0].name, "Toast");
});

test("edge function source authenticates hashed tokens and re-reads profiles.role", () => {
  const src = fs.readFileSync(new URL("./supabase/functions/cgf-mcp/index.ts", import.meta.url), "utf8");
  assert.match(src, /extractToken/);
  assert.match(src, /hashToken/);
  assert.match(src, /ai_connector_tokens/);
  assert.match(src, /revoked_at=is\.null/);
  assert.match(src, /profiles\?id=eq/);
  assert.match(src, /last_used_at/);
  assert.match(src, /verify_jwt = false/);
  const sql = fs.readFileSync(new URL("./supabase/ai-connector.sql", import.meta.url), "utf8");
  assert.match(sql, /token_hash/);
  assert.equal(/^\s*token text/m.test(sql), false);
  assert.match(sql, /sha256/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.ai_connector_tokens from public, anon/);
  assert.match(sql, /cgf_create_ai_connector_token/);
  assert.match(sql, /cgf_list_ai_connector_tokens/);
  assert.match(sql, /cgf_revoke_ai_connector_token/);
});
