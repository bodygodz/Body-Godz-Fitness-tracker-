const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const PlanChat = require("./plan-chat.js");

test("plain weekdays and meals become a plan", function () {
  const parsed = PlanChat.parsePlanMessage([
    "Friday Harbor push, then 20 min easy spin",
    "Bench press 4x6-8",
    "Plank 2x30-45 sec",
    "Sunday Rest",
    "Meals every day, about 2400 kcal and 140-160g protein",
    "Breakfast: eggs and fruit",
    "Lunch: chicken, rice, vegetables",
    "Snack: yogurt",
    "Dinner: fish and vegetables"
  ].join("\n"));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.week[5].title, "Harbor push");
  assert.equal(parsed.week[5].short, "Push");
  assert.equal(parsed.week[5].exercises[0].name, "Bench press");
  assert.equal(parsed.week[5].exercises[0].target, "4x6-8");
  assert.equal(parsed.week[5].exercises[1].target, "2x30-45 sec");
  assert.equal(parsed.week[5].exercises.some(function (ex) { return ex.target === "20 min"; }), true);
  assert.equal(parsed.week[0].rest, true);
  assert.equal(parsed.meals.mode, "daily");
  assert.deepEqual(parsed.meals.daily.map(function (m) { return m.type; }), ["breakfast", "lunch", "snack", "dinner"]);
  assert.equal(parsed.targets.calories, 2400);
  assert.equal(parsed.targets.proteinLow, 140);
  assert.equal(parsed.targets.proteinHigh, 160);
});

test("words after the sets stay on that exercise", function () {
  const parsed = PlanChat.parsePlanMessage("Monday Pull\nLat pulldown 4x6-8 slow lower");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.week[1].exercises[0].name, "Lat pulldown");
  assert.equal(parsed.week[1].exercises[0].target, "4x6-8 slow lower");
});

test("Day 1 without a weekday is not mapped", function () {
  const parsed = PlanChat.parsePlanMessage("Day 1 Push\nBench press 3x8");
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /weekday/i);
});

test("a weekday on the same line wins over a bare day number", function () {
  const parsed = PlanChat.parsePlanMessage("Monday Day 1 Push\nRow 4x8\nDay 2 Pull\nCurl 3x10");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.week[1].title, "Day 1 Push");
  assert.equal(parsed.week[2], undefined);
  assert.match(parsed.warning, /skipped/i);
});

test("cgf-plan json is stored by weekday and does not invent the other days", function () {
  const parsed = PlanChat.parsePlanMessage([
    "Here is the plan.",
    "```cgf-plan",
    JSON.stringify({
      week: { friday: { title: "Day 5 Push", exercises: [{ name: "Dip", target: "3x8-12" }] } },
      meals: [{ type: "breakfast", name: "Oatmeal", cal: 400, protein: 20 }]
    }),
    "```"
  ].join("\n"));
  assert.equal(parsed.ok, true);
  assert.deepEqual(Object.keys(parsed.week), ["5"]);
  assert.equal(parsed.week[5].exercises[0].name, "Dip");
  assert.equal(parsed.meals.daily[0].name, "Oatmeal");
  assert.equal(parsed.meals.daily[0].cal, 400);
});

test("invalid json is refused", function () {
  const parsed = PlanChat.parsePlanMessage("```cgf-plan\n{not json}\n```");
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /nothing was saved/i);
});

test("merge keeps days the new message did not name", function () {
  const first = PlanChat.parsePlanMessage("Monday Push\nPress 3x8\nTuesday Pull\nRow 3x8");
  const second = PlanChat.parsePlanMessage("Friday Legs\nSquat 4x6");
  const merged = PlanChat.mergeAccountPlan({ week: first.week, meals: { mode: "daily", daily: [] } }, second);
  assert.equal(merged.week[1].title, "Push");
  assert.equal(merged.week[2].title, "Pull");
  assert.equal(merged.week[5].title, "Legs");
  assert.equal(merged.meals.mode, "daily");
});

test("the built-in starter week is unchanged", function () {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const plan = html.slice(html.indexOf("const PLAN = {"), html.indexOf("const DAYS"));
  assert.match(plan, /Upper Body/);
  assert.match(plan, /Full-Body Circuit/);
  assert.match(plan, /Long Walk/);
  assert.doesNotMatch(plan, /Harbor push/);
  assert.doesNotMatch(html, /nicholasgarrett/);
});
