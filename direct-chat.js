/* Shared rules for trainer-client chat, video files, and assigned workouts.
   The page still talks to Supabase. This file only decides who can chat
   and how a payload is cleaned before it is saved. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.DirectChat = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var COPY = {
    connectFirst: "Connect with your trainer first. Enter the invite code they sent you. Messages, videos, and assigned workouts stay closed until you join.",
    trainerNone: "You are signed in as a trainer, and no client is connected. Add a client to start a chat. Trainers message their own clients, not other trainers.",
    trainerScope: "You message clients who joined your invite. Another trainer account cannot join this chat.",
    trainerToTrainer: "This account is a trainer, so it cannot join a chat as a client. Trainers message their own clients, not other trainers.",
    notReady: "Chat is not ready on the server yet. The messages setup still needs to be run in Supabase.",
    videoNotReady: "Video sending is not ready on the server yet. The storage setup still needs to be run in Supabase.",
    emptyMessage: "Write a message",
    videoTooBig: "That video is over 50 MB. Paste a link instead.",
    videoType: "Choose a video file",
    videoClient: "Only your trainer can send a video.",
    addClientVideo: "Add a client first. A video goes to one connected client, not to another trainer.",
    assignedTitle: "From your trainer"
  };

  var VIDEO_EXT = { mp4: 1, mov: 1, m4v: 1, webm: 1, ogg: 1, mpeg: 1, mpg: 1, "3gp": 1, "3gpp": 1 };
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function clientIdFromPair(id) {
    var raw = String(id || "");
    if (raw.indexOf("acct:") !== 0) return "";
    var rest = raw.slice(5);
    return UUID_RE.test(rest) ? rest : "";
  }

  function chatState(input) {
    var role = input && input.role;
    var linked = !!(input && input.linked);
    var partnerRole = input && input.partnerRole || "";
    if (role === "trainer" && partnerRole === "trainer") {
      return { ok: false, code: "trainer-trainer", message: COPY.trainerToTrainer };
    }
    if (role === "client" && !linked) {
      return { ok: false, code: "client-unlinked", message: COPY.connectFirst };
    }
    if (role === "trainer" && !linked) {
      return { ok: false, code: "trainer-none", message: COPY.trainerNone };
    }
    if (role === "trainer" && linked && partnerRole === "client") {
      return { ok: true, code: "ready", message: "" };
    }
    if (role === "client" && linked && (partnerRole === "trainer" || !partnerRole)) {
      return { ok: true, code: "ready", message: "" };
    }
    if (role === "client") return { ok: false, code: "client-unlinked", message: COPY.connectFirst };
    return { ok: false, code: "trainer-none", message: COPY.trainerNone };
  }

  function cleanMessage(text) {
    var body = String(text || "").replace(/\s+/g, " ").trim().slice(0, 2000);
    if (!body) return { ok: false, error: COPY.emptyMessage, body: "" };
    return { ok: true, error: "", body: body };
  }

  function fileExt(fileName) {
    return String(fileName || "").split(".").pop().toLowerCase();
  }

  function videoProblem(file) {
    if (!file) return COPY.videoType;
    if (Number(file.size) > 50 * 1024 * 1024) return COPY.videoTooBig;
    var type = String(file.type || "").toLowerCase();
    if (type.indexOf("video/") === 0) return "";
    /* Phones often label an mp4 as empty or application/octet-stream.
       That label is not enough on its own: the name has to be a video too. */
    if (!type || type === "application/octet-stream") {
      if (!VIDEO_EXT[fileExt(file.name)]) return COPY.videoType;
      return "";
    }
    return COPY.videoType;
  }

  function uploadContentType(file) {
    var type = String(file && file.type || "").toLowerCase();
    if (type.indexOf("video/") === 0) return type;
    var map = {
      mp4: "video/mp4",
      mov: "video/quicktime",
      m4v: "video/x-m4v",
      webm: "video/webm",
      ogg: "video/ogg",
      mpeg: "video/mpeg",
      mpg: "video/mpeg",
      "3gp": "video/3gpp",
      "3gpp": "video/3gpp"
    };
    return map[fileExt(file && file.name)] || "video/mp4";
  }

  function storagePath(conversationId, fileId, fileName) {
    var ext = String(fileName || "mp4").split(".").pop().replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toLowerCase() || "mp4";
    if (!VIDEO_EXT[ext]) ext = "mp4";
    return String(conversationId) + "/" + String(fileId) + "." + ext;
  }

  function cleanWorkouts(rows) {
    if (!Array.isArray(rows)) return [];
    return rows.map(function (row) {
      if (!row || !String(row.name || "").trim()) return null;
      var exercises = Array.isArray(row.exercises) ? row.exercises.map(function (ex) {
        var name = String(ex && ex.name || "").trim();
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
        exercises: exercises,
        type: String(row.type || "regular").slice(0, 20),
        assignedAt: Number(row.assignedAt) || 0
      };
    }).filter(Boolean);
  }

  function workoutsToAdd(have, incoming) {
    var existing = have || [];
    return cleanWorkouts(incoming).filter(function (row) {
      return !existing.some(function (item) {
        return item && (String(item.id) === row.id || String(item.name || "").toLowerCase() === row.name.toLowerCase());
      });
    });
  }

  function mealDays(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    var out = {};
    Object.keys(raw).forEach(function (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(raw[date])) return;
      out[date] = raw[date].map(function (item) {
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

  return {
    copy: COPY,
    clientIdFromPair: clientIdFromPair,
    chatState: chatState,
    cleanMessage: cleanMessage,
    videoProblem: videoProblem,
    uploadContentType: uploadContentType,
    storagePath: storagePath,
    cleanWorkouts: cleanWorkouts,
    workoutsToAdd: workoutsToAdd,
    mealDays: mealDays
  };
});
