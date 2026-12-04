/* Per-person cut check, cardio totals, and grocery list.
   These read a plan and logs the caller already has. They do not set defaults. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PersonTools = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function blob(ex) {
    return (String(ex && ex.name || "") + " " + String(ex && ex.target || "") + " " + String(ex && ex.note || "")).toLowerCase();
  }
  function exerciseTrack(ex) {
    var named = String(ex && ex.track || "").toLowerCase();
    if (named === "interval" || named === "moderate" || named === "lift") return named;
    var text = blob(ex);
    if (/interval/.test(text)) return "interval";
    if (/\d+\s*[x×]/.test(text) && !/\b(jog|walk|bike|spin|run|cardio)\b/.test(text)) return "lift";
    if (/\b(jog|walk|bike|spin|run|cardio|cycle|rowing)\b/.test(text)) return "moderate";
    if (/\d+\s*min/.test(text) && /\b(jog|walk|bike|spin|run|cardio|moderate|cycle|rowing)\b/.test(text)) return "moderate";
    if (/moderate/.test(text) && /\d+\s*min/.test(text)) return "moderate";
    if (/\d+\s*min/.test(text) && !/\d+\s*[x×]/.test(text)) return "moderate";
    return "lift";
  }
  function plannedMinutes(text) {
    var range = String(text || "").match(/(\d+)\s*[-–]\s*(\d+)\s*min/i);
    if (range) return Number(range[1]);
    var one = String(text || "").match(/(\d+)\s*min/i);
    return one ? Number(one[1]) : 0;
  }
  function loggedMinutes(planned, logText, checked) {
    var fromLog = plannedMinutes(logText);
    if (fromLog) return fromLog;
    if (checked) return planned;
    return 0;
  }
  function cardioWeek(days) {
    var moderatePlanned = 0;
    var moderateLogged = 0;
    var moderateSessions = 0;
    var moderateDone = 0;
    var intervalSessions = 0;
    var intervalDone = 0;
    var intervalNotes = [];
    (days || []).forEach(function (day) {
      (day.exercises || []).forEach(function (ex) {
        var track = exerciseTrack(ex);
        var checked = !!(ex.checked || (ex.log && String(ex.log).trim()));
        if (track === "moderate") {
          var mins = plannedMinutes(ex.target) || plannedMinutes(ex.name);
          moderateSessions += 1;
          moderatePlanned += mins;
          var got = loggedMinutes(mins, ex.log, checked);
          if (got) {
            moderateLogged += got;
            moderateDone += 1;
          }
        } else if (track === "interval") {
          intervalSessions += 1;
          if (checked) intervalDone += 1;
          var note = String(ex.target || ex.name || "").trim();
          if (note && intervalNotes.indexOf(note) < 0) intervalNotes.push(note);
        }
      });
    });
    return {
      moderatePlanned: moderatePlanned,
      moderateLogged: moderateLogged,
      moderateSessions: moderateSessions,
      moderateDone: moderateDone,
      intervalSessions: intervalSessions,
      intervalDone: intervalDone,
      intervalNote: intervalNotes.join(" ").slice(0, 180)
    };
  }
  function cardioLines(summary) {
    var mod = "Moderate: ";
    if (!summary.moderateSessions) mod += "none on this week.";
    else mod += summary.moderateLogged + " of " + summary.moderatePlanned + " min logged (" + summary.moderateDone + " of " + summary.moderateSessions + " sessions).";
    var gap = "Intervals: ";
    if (!summary.intervalSessions) gap += "none on this week.";
    else gap += summary.intervalDone + " of " + summary.intervalSessions + " sessions." + (summary.intervalNote ? " " + summary.intervalNote : "");
    return { moderate: mod, intervals: gap };
  }
  function parseLoad(text) {
    var s = String(text || "").toLowerCase().trim();
    if (!s) return null;
    var lb = s.match(/(\d+(?:\.\d+)?)\s*(?:lb|lbs|kg)\b(?:\s*[x×]\s*(\d+))?/);
    if (lb) return { weight: Number(lb[1]), reps: lb[2] ? Number(lb[2]) : null };
    var cross = s.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+)/);
    if (cross && Number(cross[1]) >= 45) return { weight: Number(cross[1]), reps: Number(cross[2]) };
    var word = s.match(/(\d+(?:\.\d+)?)\s+for\s+(\d+)/);
    if (word && Number(word[1]) >= 45) return { weight: Number(word[1]), reps: Number(word[2]) };
    return null;
  }
  function loadText(load) {
    if (!load) return "";
    if (load.weight != null && load.reps != null) return load.weight + "×" + load.reps;
    if (load.weight != null) return load.weight + " lb";
    return "";
  }
  function compareLoad(now, before) {
    if (now.weight != null && before.weight != null) {
      if (now.weight > before.weight) return "held";
      if (now.weight < before.weight) return "down";
      if (now.reps != null && before.reps != null) return now.reps >= before.reps ? "held" : "down";
      return "held";
    }
    return "held";
  }
  function liftReport(current, earlier) {
    var prev = {};
    (earlier || []).forEach(function (row) {
      var key = String(row.name || "").trim().toLowerCase();
      var load = parseLoad(row.log);
      if (!key || !load) return;
      if (!prev[key] || String(row.date) > String(prev[key].date)) prev[key] = { date: row.date, load: load, name: row.name };
    });
    var lines = [];
    var seen = {};
    (current || []).forEach(function (row) {
      var key = String(row.name || "").trim().toLowerCase();
      var load = parseLoad(row.log);
      if (!key || !load || seen[key]) return;
      seen[key] = 1;
      var name = String(row.name).trim();
      if (!prev[key]) {
        lines.push({ name: name, status: "first", text: name + " logged at " + loadText(load) + ". No earlier log." });
        return;
      }
      var status = compareLoad(load, prev[key].load);
      var word = status === "down" ? "down" : "held";
      lines.push({ name: name, status: status, text: name + " " + word + " at " + loadText(load) + " (was " + loadText(prev[key].load) + ")." });
    });
    return {
      lines: lines,
      held: lines.filter(function (row) { return row.status === "held"; }).length,
      down: lines.filter(function (row) { return row.status === "down"; }).length,
      first: lines.filter(function (row) { return row.status === "first"; }).length
    };
  }
  function proteinStatus(eaten, target) {
    var grams = eaten == null || eaten === "" || !isFinite(Number(eaten)) ? null : Math.round(Number(eaten) * 10) / 10;
    var low = target && target.proteinLow != null ? Number(target.proteinLow) : null;
    var high = target && target.proteinHigh != null ? Number(target.proteinHigh) : null;
    var single = target && target.protein != null ? Number(target.protein) : null;
    if (low != null && high != null) {
      var goal = low + "–" + high + " g";
      if (grams == null) return "Protein target " + goal + ". Nothing logged today.";
      var place = grams < low ? "under the low end" : grams > high ? "over the high end" : "inside the range";
      return "Protein " + grams + " g of " + goal + ". " + place + ".";
    }
    if (single != null && isFinite(single)) {
      if (grams == null) return "Protein target " + single + " g. Nothing logged today.";
      return "Protein " + grams + " g of " + single + " g. " + (grams >= single ? "At or above the target." : "Under the target.");
    }
    if (grams == null) return "Protein target is not set, and nothing is logged today.";
    return "Protein target is not set. Today is " + grams + " g.";
  }
  function foodParts(name) {
    return String(name || "")
      .split(/\s*,\s*|\s+plus\s+|\s+with\s+/i)
      .map(function (part) { return part.replace(/^(or|and)\s+/i, "").trim(); })
      .filter(Boolean);
  }
  function amountOf(part) {
    var match = String(part).match(/^(\d+(?:\s*[-–]\s*\d+)?(?:\s*(?:oz|g|lb|lbs|cup|cups|fist|scoops?))?)\s+(.+)$/i);
    function labelFor(text) {
      var clean = String(text || "").trim();
      if (!clean) return "";
      return clean.charAt(0).toUpperCase() + clean.slice(1);
    }
    if (!match) return { key: part.toLowerCase(), label: labelFor(part), amount: "" };
    return { key: match[2].trim().toLowerCase(), label: labelFor(match[2]), amount: match[1].replace(/\s+/g, " ") };
  }
  function groceryList(days) {
    var map = {};
    (days || []).forEach(function (meals) {
      var seen = {};
      (meals || []).forEach(function (meal) {
        foodParts(meal && meal.name).forEach(function (part) {
          var item = amountOf(part);
          if (!item.key || seen[item.key]) return;
          seen[item.key] = 1;
          if (!map[item.key]) map[item.key] = { label: item.label, amount: item.amount, days: 0, mixed: false };
          var row = map[item.key];
          row.days += 1;
          if (item.amount && row.amount && item.amount !== row.amount) row.mixed = true;
          if (!row.amount && item.amount) row.amount = item.amount;
        });
      });
    });
    return Object.keys(map).map(function (key) { return map[key]; }).sort(function (a, b) {
      return a.label.localeCompare(b.label);
    });
  }
  function groceryLines(items) {
    return (items || []).map(function (item) {
      var amount = item.mixed ? "amount varies" : item.amount;
      return item.label + (amount ? " (" + amount + ")" : "") + " × " + item.days + (item.days === 1 ? " day" : " days");
    });
  }

  return {
    exerciseTrack: exerciseTrack,
    plannedMinutes: plannedMinutes,
    cardioWeek: cardioWeek,
    cardioLines: cardioLines,
    parseLoad: parseLoad,
    liftReport: liftReport,
    proteinStatus: proteinStatus,
    groceryList: groceryList,
    groceryLines: groceryLines
  };
});
