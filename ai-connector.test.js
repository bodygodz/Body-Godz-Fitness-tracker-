const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const AiConnector = require("./ai-connector.js");

function read(name) {
  return fs.readFileSync(path.join(__dirname, name), "utf8");
}

test("Connect AI app buttons sit next to Plan chat and in Profile and Settings", () => {
  const html = read("index.html");
  assert.ok(html.includes('id="planChatWorkoutToggle">Plan chat</button>'));
  assert.ok(html.includes('id="connectAiWorkoutBtn">Connect AI app</button>'));
  assert.ok(html.indexOf('id="connectAiWorkoutBtn"') > html.indexOf('id="planChatWorkoutToggle"'));
  assert.ok(html.includes('id="planChatMealsToggle">Plan chat</button>'));
  assert.ok(html.includes('id="connectAiMealsBtn">Connect AI app</button>'));
  assert.ok(html.indexOf('id="connectAiMealsBtn"') > html.indexOf('id="planChatMealsToggle"'));
  assert.ok(html.includes('data-openplan="1"><b>Plan chat</b>'));
  assert.ok(html.includes('data-openaiconnect="1"><b>Connect AI app</b>'));
  assert.ok(html.indexOf('data-openaiconnect="1"') > html.indexOf('data-openplan="1"'));
  assert.ok(html.includes('id="aiConnectorCard"'));
  assert.ok(html.includes("Connected AI apps"));
  assert.ok(html.includes('id="aiConnectorSheet"'));
  assert.ok(html.includes('src="ai-connector.js"'));
  assert.ok(html.includes("openAiConnector"));
  assert.ok(html.includes("cgf_create_ai_connector_token"));
  assert.ok(html.includes("cgf_list_ai_connector_tokens"));
  assert.ok(html.includes("cgf_revoke_ai_connector_token"));
});

test("the connector URL is the live MCP endpoint", () => {
  assert.equal(AiConnector.MCP_URL, "https://igqxmqirscpurssbuacu.supabase.co/functions/v1/cgf-mcp");
  assert.equal(
    AiConnector.tokenUrl("cgf_abc"),
    "https://igqxmqirscpurssbuacu.supabase.co/functions/v1/cgf-mcp?token=cgf_abc"
  );
});

test("signed-out manager asks the person to sign in", () => {
  const html = AiConnector.managerHtml({ signedIn: false });
  assert.match(html, /Sign in to create a personal connection/);
  assert.equal(html.includes("Generate connection"), false);
});

test("signed-in manager can generate, copy, list, and revoke", () => {
  const html = AiConnector.managerHtml({
    signedIn: true,
    created: { id: "1", token: "cgf_" + "cd".repeat(32), label: "Grok Bot" },
    connections: [{
      id: "1",
      label: "Grok Bot",
      token_prefix: "cgf_cdcdcdcd",
      created_at: "2026-12-19T01:00:00Z",
      last_used_at: "2026-12-19T02:00:00Z"
    }]
  });
  assert.match(html, /Generate connection/);
  assert.match(html, /Copy URL/);
  assert.match(html, /Copy token/);
  assert.match(html, /Grok Bot/);
  assert.match(html, /data-ai-revoke="1"/);
  assert.match(html, /Created /);
  assert.match(html, /Last used /);
  assert.match(html, /Authorization: Bearer/);
  assert.match(html, /Grok Bot, Claude, or ChatGPT/);
});

test("labels are trimmed and empty last-used stays readable", () => {
  assert.equal(AiConnector.cleanLabel("  Claude   desktop  "), "Claude desktop");
  assert.equal(AiConnector.formatWhen(""), "Not used yet");
  const rows = AiConnector.connectionRows([{ id: "abc", label: "ChatGPT", created_at: "2026-12-19T00:00:00Z" }]);
  assert.equal(rows[0].label, "ChatGPT");
  assert.equal(rows[0].lastUsed, "Not used yet");
});

test("Plan chat, footer, and existing tabs stay in the page", () => {
  const html = read("index.html");
  assert.ok(html.includes('id="planChatWorkoutToggle"'));
  assert.ok(html.includes('id="planChatMealsToggle"'));
  assert.ok(html.includes("MY ACCOUNT"));
  assert.ok(html.includes('data-tab="settings"'));
  assert.ok(html.includes('data-tab="workout"') || html.includes('data-tabgo="workout"') || html.includes('id="page-workout"'));
});
