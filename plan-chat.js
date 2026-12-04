/* Plan chat parser.
   A signed-in person pastes a workout and meal plan from any chat.
   This file only reads text. It does not touch logs, weight, or the starter week. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PlanChat = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var DAY_INDEX = {
    sun: 0, sunday: 0,
    mon: 1, monday: 1,
    tue: 2, tues: 2, tuesday: 2,
    wed: 3, weds: 3, wednesday: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5,
    sat: 6, saturday: 6
  };
  var MEAL_TYPES = { breakfast: 1, lunch: 1, snack: 1, dinner: 1 };
  var SHORT_WORDS = ["push", "pull", "legs", "cardio", "rest", "upper", "lower", "full"];

  function cleanText(value, max) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
  }
  function capWord(value) {
    var text = cleanText(value, 80).replace(/[.]+$/g, "");
    if (!text) return "";
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  function shortLabel(title, note) {
    var blob = (title + " " + note).toLowerCase();
    var i;
    for (i = 0; i < SHORT_WORDS.length; i++) {
      if (blob.indexOf(SHORT_WORDS[i]) >= 0) {
        return SHORT_WORDS[i].charAt(0).toUpperCase() + SHORT_WORDS[i].slice(1);
      }
    }
    var first = String(title || "").replace(/^day\s*\d+\s*/i, "").trim().split(/\s+/)[0] || "Day";
    return first.slice(0, 8);
  }
  function weekdayIndex(word) {
    var key = String(word || "").toLowerCase();
    return Object.prototype.hasOwnProperty.call(DAY_INDEX, key) ? DAY_INDEX[key] : null;
  }
  function exerciseFrom(line) {
    var text = cleanText(line, 180).replace(/^\d+[\).\]]\s*/, "");
    if (!text || /^meals?\b/i.test(text) || /^(breakfast|lunch|snack|dinner)\b/i.test(text)) return null;
    var sets = text.match(/^(.+?)\s+(\d+\s*[x×]\s*\d+(?:\s*[-–to]+\s*\d+)?(?:\s+(?:sec|secs|seconds|min|mins|minutes|s)\b)?(?:\s+per\s+[a-z]+)?)(.*)$/i);
    if (sets) {
      var name = capWord(sets[1].replace(/[,:\-–]+$/g, ""));
      if (!name) return null;
      var tail = String(sets[3] || "").trim().replace(/^[.\s]+/, "");
      var target = cleanText(sets[2] + (tail ? (/^[,.]/.test(tail) ? "" : " ") + tail : ""), 80).replace(/[.\s]+$/g, "");
      return { name: name, target: target };
    }
    var mins = text.match(/^(\d+\s*min(?:ute)?s?)\b\s*(.*)$/i);
    if (mins) {
      var activity = capWord(mins[2].replace(/^[\s,:\-–]+/, "")) || "Cardio";
      return { name: activity, target: cleanText(mins[1], 80) };
    }
    var colon = text.indexOf(":");
    if (colon > 0 && colon < 40) {
      var left = capWord(text.slice(0, colon));
      var right = cleanText(text.slice(colon + 1), 80);
      if (left && right) return { name: left, target: right.replace(/[.\s]+$/g, "") };
    }
    if (text.length <= 80) return { name: capWord(text.replace(/[,:\-–]+$/g, "")), target: "" };
    return null;
  }
  function cardioNote(note) {
    var match = String(note || "").match(/(\d+)\s*min(?:ute)?s?\b\s*(.*)$/i);
    if (!match) return null;
    var name = capWord(match[2].replace(/^[\s,:\-–]+/, "")) || "Cardio";
    return { name: name, target: match[1] + " min" };
  }
  function headerParts(rest) {
    var text = cleanText(rest, 180);
    var extra = "";
    var colon = text.lastIndexOf(":");
    if (colon >= 0) {
      var after = text.slice(colon + 1).trim();
      if (after && (/\d+\s*[x×]\s*\d+/i.test(after) || /\d+\s*min/i.test(after))) {
        extra = after;
        text = text.slice(0, colon).trim();
      } else {
        text = text.replace(/:\s*$/, "");
      }
    }
    var note = "";
    var then = text.split(/\s*,\s*then\s+/i);
    if (then.length > 1) {
      text = then[0].trim();
      note = then.slice(1).join(", then ").trim();
    }
    var quiet = text.match(/^(.*?),?\s*no extra cardio\b(.*)$/i);
    if (quiet) {
      text = quiet[1].trim();
      note = cleanText("No extra cardio " + quiet[2], 120);
    }
    var title = cleanText(text, 40) || "Workout";
    return { title: title, note: cleanText(note, 120), extra: extra };
  }
  function readTargets(line) {
    var out = {};
    var kcal = String(line || "").match(/(\d{1,2}(?:,\d{3})+|\d{3,5})\s*k(?:ilo)?cal/i);
    if (kcal) {
      var calories = Math.round(Number(String(kcal[1]).replace(/,/g, "")));
      if (calories >= 800 && calories <= 8000) out.calories = calories;
    }
    var range = String(line || "").match(/(\d{2,3})\s*[-–]\s*(\d{2,3})\s*g\s*protein/i);
    if (range) {
      out.proteinLow = Number(range[1]);
      out.proteinHigh = Number(range[2]);
    } else {
      var one = String(line || "").match(/(\d{2,3}(?:\.\d+)?)\s*g\s*protein/i);
      if (one) {
        var protein = Math.round(Number(one[1]) * 10) / 10;
        if (protein > 0 && protein <= 400) out.protein = protein;
      }
    }
    return out;
  }
  function hasTargets(targets) {
    return !!(targets && (targets.calories || targets.protein || targets.proteinLow));
  }
  function mealFrom(line, index) {
    var match = String(line || "").match(/^(breakfast|lunch|snack|dinner)\b\s*[:\-–]?\s*(.+)$/i);
    if (!match) return null;
    var type = match[1].toLowerCase();
    var body = match[2].trim();
    var calMatch = body.match(/(\d{2,5})\s*k(?:ilo)?cal/i);
    var proMatch = body.match(/(\d{1,3}(?:\.\d+)?)\s*g\s*protein/i);
    var name = body
      .replace(/\([^)]*(?:kcal|protein)[^)]*\)/ig, "")
      .replace(/,?\s*\d{2,5}\s*k(?:ilo)?cal\b/ig, "")
      .replace(/,?\s*\d{1,3}(?:\.\d+)?\s*g\s*protein\b/ig, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[,:\-–]+$/g, "");
    name = cleanText(name, 120).replace(/[.]+$/g, "");
    if (!name) return null;
    var cal = null;
    var protein = null;
    if (calMatch) {
      var n = Math.round(Number(calMatch[1]));
      if (n >= 0 && n <= 5000) cal = n;
    }
    if (proMatch) {
      var p = Math.round(Number(proMatch[1]) * 10) / 10;
      if (p >= 0 && p <= 400) protein = p;
    }
    return { id: "acct-meal-" + type + "-" + index, name: name, cal: cal, protein: protein, type: type };
  }
  function pushExercise(day, line) {
    if (!day || day.exercises.length >= 12) return;
    var exercise = exerciseFrom(line);
    if (!exercise || !exercise.name) return;
    var key = exercise.name.toLowerCase();
    var i;
    for (i = 0; i < day.exercises.length; i++) {
      if (day.exercises[i].name.toLowerCase() === key) return;
    }
    day.exercises.push({
      id: "acct-" + day.dow + "-" + day.exercises.length,
      name: exercise.name,
      target: exercise.target || ""
    });
  }
  function finishDay(day) {
    if (!day) return;
    if (day.later) pushExercise(day, day.later.target + " " + day.later.name);
    delete day.later;
    if (!day.exercises.length && /rest/i.test(day.title + " " + day.note)) day.rest = true;
    else day.rest = false;
    day.short = shortLabel(day.title, day.note + " " + day.exercises.map(function (ex) { return ex.name + " " + ex.target; }).join(" ")).slice(0, 8);
  }
  function parseProse(text) {
    var lines = String(text || "").split(/\r?\n/);
    var week = {};
    var meals = [];
    var targets = {};
    var mode = "seek";
    var current = null;
    var skippedBareDay = false;
    var i;
    function takeMeals(text) {
      String(text || "").split(/\s*(?=(?:breakfast|lunch|snack|dinner)\b)/i).forEach(function (piece) {
        var meal = mealFrom(piece.trim(), meals.length);
        if (meal && meals.length < 8) meals.push(meal);
      });
    }
    function begin(dow, rest) {
      var header = headerParts(rest);
      current = {
        dow: dow,
        title: header.title,
        short: "",
        note: header.note,
        rest: false,
        exercises: [],
        later: cardioNote(header.note)
      };
      if (header.extra) pushExercise(current, header.extra);
      week[dow] = current;
      mode = "day";
    }
    for (i = 0; i < lines.length; i++) {
      var raw = lines[i].trim();
      if (!raw) continue;
      var found = readTargets(raw);
      if (found.calories) targets.calories = Number(String(found.calories).replace(/,/g, ""));
      if (found.proteinLow) {
        targets.proteinLow = found.proteinLow;
        targets.proteinHigh = found.proteinHigh;
      } else if (found.protein) targets.protein = found.protein;
      if (/^(meals?|meal plan|daily meals?)\b/i.test(raw)) {
        if (current) finishDay(current);
        current = null;
        mode = "meals";
        takeMeals(raw.replace(/^(meals?|meal plan|daily meals?)\b/i, ""));
        continue;
      }
      var pieces = mode === "meals" ? [raw] : raw.split(";").map(function (part) { return part.trim(); }).filter(Boolean);
      var p;
      for (p = 0; p < pieces.length; p++) {
        var piece = pieces[p];
        var dayMatch = piece.match(/^(sunday|sun|monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)\b[:\s,\-–]*(.*)$/i);
        if (dayMatch && p === 0) {
          if (current) finishDay(current);
          begin(weekdayIndex(dayMatch[1]), dayMatch[2] || "");
          continue;
        }
        if (/^day\s+[1-7]\b/i.test(piece) && !dayMatch) {
          skippedBareDay = true;
          continue;
        }
        if (mode === "meals") {
          takeMeals(piece);
          continue;
        }
        if (current) pushExercise(current, piece);
      }
    }
    if (current) finishDay(current);
    var dayKeys = Object.keys(week);
    if (!dayKeys.length && !meals.length) {
      if (skippedBareDay) {
        return { ok: false, error: "Name each day with a weekday, such as Monday. Day 1 by itself is not assigned to a weekday. Nothing was saved." };
      }
      return { ok: false, error: "No workout day or meal was found. Start a day with Monday, Tuesday, and so on, or paste a cgf-plan block. Nothing was saved." };
    }
    return {
      ok: true,
      week: dayKeys.length ? week : null,
      meals: meals.length ? { mode: "daily", daily: meals } : null,
      targets: hasTargets(targets) ? targets : null,
      warning: skippedBareDay ? "A line that only said Day 1 through Day 7 was skipped. Weekdays in the message were used." : ""
    };
  }
  function copyExercises(list, dow) {
    if (!Array.isArray(list)) return [];
    var out = [];
    var i;
    for (i = 0; i < list.length && out.length < 12; i++) {
      var row = list[i];
      if (!row || typeof row !== "object") continue;
      var name = capWord(row.name);
      if (!name) continue;
      out.push({
        id: cleanText(row.id, 40) || ("acct-" + dow + "-" + out.length),
        name: name,
        target: cleanText(row.target, 80)
      });
    }
    return out;
  }
  function dayFromJson(value, dow) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    var title = cleanText(value.title, 40) || "Workout";
    var note = cleanText(value.note, 120);
    var exercises = copyExercises(value.exercises, dow);
    var rest = !!value.rest && !exercises.length;
    return {
      dow: dow,
      title: title,
      short: (cleanText(value.short, 8) || shortLabel(title, note)).slice(0, 8),
      note: note,
      rest: rest,
      exercises: exercises
    };
  }
  function mealRows(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    var i;
    for (i = 0; i < list.length && out.length < 8; i++) {
      var row = list[i];
      if (!row || typeof row !== "object") continue;
      var type = String(row.type || row.slot || "snack").toLowerCase();
      if (!MEAL_TYPES[type]) type = "snack";
      var name = cleanText(row.name, 120);
      if (!name) continue;
      var cal = row.cal == null || row.cal === "" ? null : Math.round(Number(row.cal));
      var protein = row.protein == null || row.protein === "" ? null : Math.round(Number(row.protein) * 10) / 10;
      if (!isFinite(cal) || cal < 0 || cal > 5000) cal = null;
      if (!isFinite(protein) || protein < 0 || protein > 400) protein = null;
      out.push({
        id: cleanText(row.id, 40) || ("acct-meal-" + type + "-" + out.length),
        name: name,
        cal: cal,
        protein: protein,
        type: type
      });
    }
    return out;
  }
  function assignWeekDay(week, key, value) {
    var dow = null;
    if (/^[0-6]$/.test(String(key))) dow = Number(key);
    else dow = weekdayIndex(key);
    if (dow == null) return;
    var day = dayFromJson(value, dow);
    if (day) week[dow] = day;
  }
  function normalizeJson(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, error: "The plan block has to be an object with week, meals, or both. Nothing was saved." };
    }
    var week = {};
    if (Array.isArray(data.week)) {
      data.week.forEach(function (row) {
        if (!row || typeof row !== "object") return;
        assignWeekDay(week, row.weekday || row.day || row.dow, row);
      });
    } else if (data.week && typeof data.week === "object") {
      Object.keys(data.week).forEach(function (key) {
        if (key === "__proto__" || key === "constructor" || key === "prototype") return;
        assignWeekDay(week, key, data.week[key]);
      });
    }
    var meals = null;
    if (Array.isArray(data.meals)) {
      var daily = mealRows(data.meals);
      if (daily.length) meals = { mode: "daily", daily: daily };
    } else if (data.meals && typeof data.meals === "object") {
      var days = {};
      var source = data.meals.days && typeof data.meals.days === "object" ? data.meals.days : null;
      if (source) {
        Object.keys(source).forEach(function (key) {
          if (key === "__proto__" || key === "constructor" || key === "prototype") return;
          var dow = /^[0-6]$/.test(String(key)) ? Number(key) : weekdayIndex(key);
          if (dow == null) return;
          var rows = mealRows(source[key]);
          if (rows.length) days[dow] = rows;
        });
      }
      var shared = mealRows(data.meals.daily || data.meals.items);
      if (Object.keys(days).length) meals = { mode: "days", days: days, daily: shared };
      else if (shared.length) meals = { mode: "daily", daily: shared };
    }
    var targets = null;
    if (data.targets && typeof data.targets === "object") {
      var calories = Number(data.targets.calories != null ? data.targets.calories : data.targets.kcal);
      var protein = Number(data.targets.protein);
      var next = {};
      if (isFinite(calories) && calories >= 800 && calories <= 8000) next.calories = Math.round(calories);
      if (isFinite(protein) && protein > 0 && protein <= 400) next.protein = Math.round(protein * 10) / 10;
      if (data.targets.proteinLow != null && data.targets.proteinHigh != null) {
        next.proteinLow = Number(data.targets.proteinLow);
        next.proteinHigh = Number(data.targets.proteinHigh);
      }
      if (hasTargets(next)) targets = next;
    }
    if (!Object.keys(week).length && !meals) {
      return { ok: false, error: "The plan block needs at least one weekday or one meal. Nothing was saved." };
    }
    return {
      ok: true,
      week: Object.keys(week).length ? week : null,
      meals: meals,
      targets: targets,
      warning: ""
    };
  }
  function parsePlanMessage(text) {
    var raw = String(text || "").replace(/^\uFEFF/, "").trim();
    if (!raw) return { ok: false, error: "Paste a workout plan or a meal plan. Nothing was saved." };
    if (raw.length > 20000) return { ok: false, error: "That plan is too long. Keep it under 20,000 characters. Nothing was saved." };
    var fence = raw.match(/```([a-z-]*)\s*([\s\S]*?)```/i);
    if (fence) {
      var tag = String(fence[1] || "").toLowerCase();
      if (tag === "cgf-plan" || tag === "json" || /^\s*\{/.test(fence[2])) {
        try { return normalizeJson(JSON.parse(fence[2])); }
        catch (e) { return { ok: false, error: "That plan block is not valid JSON, so nothing was saved." }; }
      }
    }
    if (/^\s*\{[\s\S]*\}\s*$/.test(raw)) {
      try { return normalizeJson(JSON.parse(raw)); }
      catch (e) { return { ok: false, error: "That plan block is not valid JSON, so nothing was saved." }; }
    }
    return parseProse(raw);
  }
  function mergeAccountPlan(existing, parsed) {
    var rec = existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {};
    var week = rec.week && typeof rec.week === "object" && !Array.isArray(rec.week) ? Object.assign({}, rec.week) : null;
    var next = {
      week: week,
      meals: rec.meals || null,
      targets: rec.targets || null
    };
    if (parsed && parsed.week) {
      next.week = next.week || {};
      Object.keys(parsed.week).forEach(function (key) {
        next.week[String(key)] = parsed.week[key];
      });
    }
    if (parsed && parsed.meals) next.meals = parsed.meals;
    if (parsed && hasTargets(parsed.targets)) next.targets = parsed.targets;
    return next;
  }

  return {
    parsePlanMessage: parsePlanMessage,
    mergeAccountPlan: mergeAccountPlan
  };
});
