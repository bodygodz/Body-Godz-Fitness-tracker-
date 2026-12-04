const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Tools = require("./person-tools.js");

test("cardio is separate from lifts and is not a fixed prescription", function () {
  const summary = Tools.cardioWeek([
    { exercises: [
      { name: "Bench press", target: "4x6-8", checked: true, log: "135 x 6" },
      { name: "Plank", target: "2x30-45 sec", checked: true },
      { name: "Jog, bike, or incline walk", target: "30 min", checked: true }
    ]},
    { exercises: [
      { name: "Intervals", target: "5 min easy, 8 rounds of 30-45 sec hard and 90 sec easy", checked: false }
    ]},
    { exercises: [
      { name: "Moderate cardio", target: "30 min", log: "20 min" }
    ]}
  ]);
  assert.equal(Tools.exerciseTrack({ name: "Bench press", target: "4x6-8" }), "lift");
  assert.equal(Tools.exerciseTrack({ name: "Plank", target: "2x30-45 sec" }), "lift");
  assert.equal(Tools.exerciseTrack({ name: "Long walk", target: "Go long & easy" }), "moderate");
  assert.equal(Tools.exerciseTrack({ name: "Incline dumbbell press", target: "3x10-12" }), "lift");
  assert.equal(summary.moderateSessions, 2);
  assert.equal(summary.moderatePlanned, 60);
  assert.equal(summary.moderateLogged, 50);
  assert.equal(summary.intervalSessions, 1);
  assert.equal(summary.intervalDone, 0);
  assert.match(summary.intervalNote, /8 rounds/);
  const lines = Tools.cardioLines(summary);
  assert.match(lines.moderate, /50 of 60 min/);
  assert.match(lines.intervals, /0 of 1/);
  assert.doesNotMatch(lines.moderate + lines.intervals, /3 times a week/);
});

test("protein uses the target it is given and lifts use logged loads", function () {
  assert.match(Tools.proteinStatus(100, { proteinLow: 185, proteinHigh: 200 }), /100 g of 185–200 g/);
  assert.match(Tools.proteinStatus(100, { proteinLow: 185, proteinHigh: 200 }), /under the low end/);
  assert.match(Tools.proteinStatus(190, { proteinLow: 185, proteinHigh: 200 }), /inside the range/);
  assert.match(Tools.proteinStatus(40, { protein: 160 }), /40 g of 160 g/);
  assert.match(Tools.proteinStatus(40, null), /Protein target is not set/);
  const report = Tools.liftReport(
    [
      { name: "Bench press", date: "2026-12-04", log: "135 x 6" },
      { name: "Row", date: "2026-12-04", log: "checked" },
      { name: "Squat", date: "2026-12-05", log: "185 x 5" }
    ],
    [
      { name: "Bench press", date: "2026-11-27", log: "135 x 6" },
      { name: "Squat", date: "2026-11-20", log: "205 x 5" }
    ]
  );
  assert.equal(report.held, 1);
  assert.equal(report.down, 1);
  assert.equal(report.first, 0);
  assert.match(report.lines.find(function (row) { return row.name === "Bench press"; }).text, /held/);
  assert.match(report.lines.find(function (row) { return row.name === "Squat"; }).text, /down/);
  assert.equal(report.lines.some(function (row) { return row.name === "Row"; }), false);
});

test("grocery list comes from meal names and is not an order", function () {
  const items = Tools.groceryList([
    [{ name: "3-4 eggs plus Greek yogurt" }, { name: "8 oz chicken, rice" }],
    [{ name: "3-4 eggs plus Greek yogurt" }]
  ]);
  const eggs = items.find(function (item) { return item.label.toLowerCase() === "eggs"; });
  const chicken = items.find(function (item) { return /chicken/i.test(item.label); });
  assert.equal(eggs.days, 2);
  assert.equal(eggs.amount, "3-4");
  assert.equal(chicken.days, 1);
  assert.equal(chicken.amount, "8 oz");
  const text = Tools.groceryLines(items).join("\n");
  assert.match(text, /Eggs \(3-4\) × 2 days/);
  assert.doesNotMatch(text, /order/i);
});

test("these tools do not bake one person's numbers into the source", function () {
  const tool = fs.readFileSync(path.join(__dirname, "person-tools.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const plan = html.slice(html.indexOf("const PLAN = {"), html.indexOf("const DAYS"));
  assert.doesNotMatch(tool, /2700|2,700|185–200|230 lb/);
  assert.match(plan, /Upper Body/);
  assert.match(plan, /Full-Body Circuit/);
  assert.doesNotMatch(plan, /Harbor/);
});
