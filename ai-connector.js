/* Connect AI app: named personal tokens and copy helpers.
   The page talks to Supabase. This file only formats the connector UI. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AiConnector = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MCP_URL = "https://igqxmqirscpurssbuacu.supabase.co/functions/v1/cgf-mcp";
  var LABEL_MAX = 40;

  function cleanLabel(value) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);
  }

  function formatWhen(value) {
    if (!value) return "Not used yet";
    var at = Date.parse(value);
    if (!isFinite(at)) return "Not used yet";
    try {
      return new Date(at).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit"
      });
    } catch (_e) {
      return new Date(at).toISOString();
    }
  }

  function instructions() {
    return [
      "Copy the connector URL and the token. The token is shown once.",
      "In Grok Bot, Claude, or ChatGPT, add a custom MCP connector or tool server.",
      "Paste the URL. If the app asks for a header, use Authorization: Bearer and paste the token.",
      "If the app only has a URL box, paste the URL with ?token= and then the token.",
      "Keep the token private. Revoke the connection here if you no longer use that app."
    ].join(" ");
  }

  function tokenUrl(token) {
    var raw = String(token || "").trim();
    if (!raw) return MCP_URL;
    return MCP_URL + "?token=" + encodeURIComponent(raw);
  }

  function connectionRows(list) {
    return (Array.isArray(list) ? list : []).map(function (row) {
      return {
        id: String(row && row.id || ""),
        label: cleanLabel(row && row.label) || "AI app",
        token_prefix: String(row && row.token_prefix || ""),
        created: formatWhen(row && row.created_at),
        lastUsed: formatWhen(row && row.last_used_at)
      };
    }).filter(function (row) { return row.id; });
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function managerHtml(state) {
    var signedIn = !!(state && state.signedIn);
    var created = state && state.created;
    var rows = connectionRows(state && state.connections);
    var html = "";
    html += '<p class="note">Connect Grok Bot, Claude, ChatGPT, or another AI app. It can send a workout and meal plan straight into Curly Gurl.</p>';
    if (!signedIn) {
      html += '<p class="note">Sign in to create a personal connection.</p>';
      return html;
    }
    html += '<div class="field"><label class="f">Name this connection</label>';
    html += '<input data-ai-label="1" maxlength="40" placeholder="Grok Bot, Claude, or ChatGPT" autocomplete="off"></div>';
    html += '<button type="button" class="primary full" data-ai-create="1">Generate connection</button>';
    html += '<p class="note" data-ai-msg hidden></p>';
    if (created && created.token) {
      html += '<div class="aicreated" data-ai-created="1">';
      html += "<h3>Copy these now</h3>";
      html += '<p class="note">' + escapeHtml(instructions()) + "</p>";
      html += '<p class="f">Connector URL</p><div class="aicopyrow"><code data-ai-url="1">' + escapeHtml(MCP_URL) + '</code>';
      html += '<button type="button" class="sm" data-ai-copy="url">Copy URL</button></div>';
      html += '<p class="f">Personal token</p><div class="aicopyrow"><code data-ai-token="1">' + escapeHtml(created.token) + "</code>";
      html += '<button type="button" class="sm" data-ai-copy="token">Copy token</button></div>';
      html += '<p class="f">URL with token, if the app only has a URL box</p><div class="aicopyrow"><code data-ai-token-url="1">' + escapeHtml(tokenUrl(created.token)) + "</code>";
      html += '<button type="button" class="sm" data-ai-copy="token-url">Copy URL with token</button></div>';
      html += "</div>";
    }
    html += "<h3>Active connections</h3>";
    if (!rows.length) html += '<p class="note">No AI app is connected yet.</p>';
    else {
      html += '<ul class="ailist">';
      rows.forEach(function (row) {
        html += '<li><div class="grow"><b>' + escapeHtml(row.label) + "</b>";
        html += '<div class="meta">Created ' + escapeHtml(row.created) + " · Last used " + escapeHtml(row.lastUsed) + "</div>";
        if (row.token_prefix) html += '<div class="meta">Token starts with ' + escapeHtml(row.token_prefix) + "</div>";
        html += '</div><button type="button" class="sm danger" data-ai-revoke="' + escapeHtml(row.id) + '">Revoke</button></li>';
      });
      html += "</ul>";
    }
    return html;
  }

  return {
    MCP_URL: MCP_URL,
    LABEL_MAX: LABEL_MAX,
    cleanLabel: cleanLabel,
    formatWhen: formatWhen,
    instructions: instructions,
    tokenUrl: tokenUrl,
    connectionRows: connectionRows,
    managerHtml: managerHtml
  };
});
