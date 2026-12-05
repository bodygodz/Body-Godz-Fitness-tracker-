/* Header notification list. The database inserts the rows.
   This file only counts them and picks the screen a tap should open.
   Trainer action items and per-type toggles also live here. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.NotifyFeed = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var COPY = {
    notReady: "Notifications are not ready on the server yet. The notifications setup still needs to be run in Supabase.",
    empty: "No notifications yet. Messages, videos, and assigned workouts show up here.",
    title: "Notifications",
    settings: "Notification settings"
  };

  var DAY = 24 * 60 * 60 * 1000;
  var STALE_CHAT_MS = 7 * DAY;
  var STALE_PLAN_MS = 14 * DAY;

  var TYPE_ORDER = ["checkin_add", "stale_chat", "stale_meals", "stale_workout", "checkin_due"];

  var TYPES = {
    checkin_add: {
      id: "checkin_add",
      label: "Add clients to weekly check-ins",
      reason: "Not on weekly check-ins yet",
      tab: "checkin"
    },
    stale_chat: {
      id: "stale_chat",
      label: "Haven't talked in a while",
      reason: "No message in 7 days",
      tab: "coach"
    },
    stale_meals: {
      id: "stale_meals",
      label: "Meal plan needs updating",
      reason: "Meal plan not updated in 14 days",
      tab: "meals"
    },
    stale_workout: {
      id: "stale_workout",
      label: "Workout plan needs updating",
      reason: "Workout plan not updated in 14 days",
      tab: "workout"
    },
    checkin_due: {
      id: "checkin_due",
      label: "Check in with a client",
      reason: "Check-in is due",
      overdue: "Check-in is overdue",
      tab: "checkin"
    }
  };

  function defaultPrefs() {
    var prefs = {};
    TYPE_ORDER.forEach(function (id) { prefs[id] = true; });
    return prefs;
  }

  function normalizePrefs(raw) {
    var prefs = defaultPrefs();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return prefs;
    TYPE_ORDER.forEach(function (id) {
      if (raw[id] === false) prefs[id] = false;
      else if (raw[id] === true) prefs[id] = true;
    });
    return prefs;
  }

  function isTypeOn(prefs, type) {
    var row = normalizePrefs(prefs);
    return row[type] !== false;
  }

  function screenFor(kind) {
    if (kind === "message") return "coach";
    if (kind === "video") return "videos";
    if (kind === "workout") return "workout";
    if (kind === "meal") return "meals";
    return "today";
  }

  function unreadCount(rows) {
    return (rows || []).filter(function (row) { return row && !row.read_at; }).length;
  }

  function actionUnreadCount(items) {
    return (items || []).filter(function (item) { return item && item.unread; }).length;
  }

  function badgeText(count) {
    var n = Number(count) || 0;
    if (n <= 0) return "";
    return n > 9 ? "9+" : String(n);
  }

  function combinedUnread(serverRows, actionItems) {
    return unreadCount(serverRows) + actionUnreadCount(actionItems);
  }

  function itemId(type, pairId) {
    return "tn:" + type + ":" + String(pairId || "");
  }

  function weekStartMs(now) {
    var d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - d.getDay());
    return d.getTime();
  }

  function relativeTime(at, now) {
    var ts = Number(at) || 0;
    var then = Number(now) || Date.now();
    if (!ts) return "Not yet";
    var diff = then - ts;
    if (diff < 0) diff = 0;
    if (diff < 60 * 1000) return "Just now";
    if (diff < 60 * 60 * 1000) {
      var mins = Math.round(diff / 60000);
      return mins === 1 ? "1 minute ago" : mins + " minutes ago";
    }
    if (diff < DAY) {
      var hours = Math.round(diff / (60 * 60 * 1000));
      return hours === 1 ? "1 hour ago" : hours + " hours ago";
    }
    if (diff < 2 * DAY) return "Yesterday";
    var days = Math.round(diff / DAY);
    if (days < 14) return days + " days ago";
    var weeks = Math.round(days / 7);
    if (weeks < 8) return weeks === 1 ? "1 week ago" : weeks + " weeks ago";
    var months = Math.round(days / 30);
    return months === 1 ? "1 month ago" : months + " months ago";
  }

  function filterItems(items, prefs) {
    return (items || []).filter(function (item) {
      return item && isTypeOn(prefs, item.type);
    });
  }

  function buildClientItems(client, now) {
    var items = [];
    if (!client || !client.pairId) return items;
    var name = String(client.name || "Client").trim() || "Client";
    var pairId = client.pairId;
    var lastTalkAt = Number(client.lastTalkAt) || 0;
    var mealUpdatedAt = Number(client.mealUpdatedAt) || 0;
    var workoutUpdatedAt = Number(client.workoutUpdatedAt) || 0;
    var lastCheckinAt = Number(client.lastCheckinAt) || 0;
    var hasCheckinHistory = !!client.hasCheckinHistory;
    var weekStart = weekStartMs(now);
    var staleChat = !lastTalkAt || (now - lastTalkAt >= STALE_CHAT_MS);
    var staleMeals = !mealUpdatedAt || (now - mealUpdatedAt >= STALE_PLAN_MS);
    var staleWorkout = !workoutUpdatedAt || (now - workoutUpdatedAt >= STALE_PLAN_MS);
    var checkinThisWeek = lastCheckinAt >= weekStart;
    var overdue = hasCheckinHistory && !checkinThisWeek && lastCheckinAt > 0 && (now - lastCheckinAt >= STALE_CHAT_MS);

    if (!hasCheckinHistory) {
      items.push({
        id: itemId("checkin_add", pairId),
        type: "checkin_add",
        pairId: pairId,
        name: name,
        reason: TYPES.checkin_add.reason,
        at: lastCheckinAt || Number(client.createdAt) || 0
      });
    }
    if (staleChat) {
      items.push({
        id: itemId("stale_chat", pairId),
        type: "stale_chat",
        pairId: pairId,
        name: name,
        reason: lastTalkAt ? TYPES.stale_chat.reason : "No messages yet",
        at: lastTalkAt || Number(client.createdAt) || 0
      });
    }
    if (staleMeals) {
      items.push({
        id: itemId("stale_meals", pairId),
        type: "stale_meals",
        pairId: pairId,
        name: name,
        reason: mealUpdatedAt ? TYPES.stale_meals.reason : "No meal plan yet",
        at: mealUpdatedAt || Number(client.createdAt) || 0
      });
    }
    if (staleWorkout) {
      items.push({
        id: itemId("stale_workout", pairId),
        type: "stale_workout",
        pairId: pairId,
        name: name,
        reason: workoutUpdatedAt ? TYPES.stale_workout.reason : "No workout plan yet",
        at: workoutUpdatedAt || Number(client.createdAt) || 0
      });
    }
    if (hasCheckinHistory && !checkinThisWeek) {
      items.push({
        id: itemId("checkin_due", pairId),
        type: "checkin_due",
        pairId: pairId,
        name: name,
        reason: overdue ? TYPES.checkin_due.overdue : TYPES.checkin_due.reason,
        at: lastCheckinAt
      });
    }
    return items;
  }

  function buildItems(clients, now, prefs) {
    var when = Number(now) || Date.now();
    var list = [];
    (clients || []).forEach(function (client) {
      list = list.concat(buildClientItems(client, when));
    });
    list = filterItems(list, prefs);
    list.sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    return list;
  }

  function openPlan(item) {
    if (!item || !TYPES[item.type]) return null;
    var type = TYPES[item.type];
    var plan = { tab: type.tab, pairId: item.pairId, type: item.type };
    if (item.type === "stale_workout") plan.woView = "build";
    if (item.type === "stale_meals") plan.mealMode = "plan";
    if (item.type === "stale_chat") plan.messages = true;
    if (item.type === "checkin_add" || item.type === "checkin_due") plan.preselectCheckin = true;
    return plan;
  }

  function assignmentTimes(row) {
    var updated = row && row.updated_at ? (Date.parse(row.updated_at) || 0) : 0;
    var meals = row && row.meals && typeof row.meals === "object" && !Array.isArray(row.meals) ? row.meals : {};
    var workouts = row && Array.isArray(row.workouts) ? row.workouts : [];
    var mealUpdatedAt = Object.keys(meals).length ? updated : 0;
    var workoutUpdatedAt = 0;
    if (workouts.length) {
      workouts.forEach(function (wo) {
        var at = Number(wo && wo.assignedAt) || 0;
        if (at > workoutUpdatedAt) workoutUpdatedAt = at;
      });
      if (!workoutUpdatedAt) workoutUpdatedAt = updated;
    }
    return { mealUpdatedAt: mealUpdatedAt, workoutUpdatedAt: workoutUpdatedAt };
  }

  return {
    copy: COPY,
    TYPES: TYPES,
    TYPE_ORDER: TYPE_ORDER,
    STALE_CHAT_MS: STALE_CHAT_MS,
    STALE_PLAN_MS: STALE_PLAN_MS,
    screenFor: screenFor,
    unreadCount: unreadCount,
    actionUnreadCount: actionUnreadCount,
    badgeText: badgeText,
    combinedUnread: combinedUnread,
    defaultPrefs: defaultPrefs,
    normalizePrefs: normalizePrefs,
    isTypeOn: isTypeOn,
    filterItems: filterItems,
    itemId: itemId,
    weekStartMs: weekStartMs,
    relativeTime: relativeTime,
    buildItems: buildItems,
    openPlan: openPlan,
    assignmentTimes: assignmentTimes
  };
});
