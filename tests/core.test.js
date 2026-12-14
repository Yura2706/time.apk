const test = require("node:test");
const assert = require("node:assert/strict");
const { validateRecords, buildYearStats } = require("../www/core.js");

test("validateRecords rejects invalid timestamps and zero-length work shifts", () => {
  const result = validateRecords([
    { id: 1, start: 1000, end: 1000, type: "work" },
    { id: 2, start: "bad", end: 2000, type: "work" },
    { id: 3, start: 3000, end: 4000, type: "work" }
  ]);
  assert.equal(result.valid.length, 1);
  assert.equal(result.errors.length, 2);
});

test("validateRecords normalizes unknown types and makes IDs unique", () => {
  const result = validateRecords([
    { id: 5, start: 1000, end: 2000, type: "unknown" },
    { id: 5, start: 3000, end: 4000, type: "work" }
  ]);
  assert.equal(result.valid.length, 2);
  assert.equal(result.valid[0].type, "work");
  assert.notEqual(result.valid[0].id, result.valid[1].id);
});

test("buildYearStats calculates month totals, norm difference and daily overtime", () => {
  const start = new Date(2026, 0, 5, 8).getTime();
  const records = [
    { id: 1, start, end: start + 10 * 3600000, type: "work" },
    { id: 2, start: new Date(2026, 0, 6, 8).getTime(), end: new Date(2026, 0, 6, 16, 30).getTime(), type: "work" },
    { id: 3, start: new Date(2025, 11, 31, 8).getTime(), end: new Date(2025, 11, 31, 17).getTime(), type: "work" }
  ];
  const stats = buildYearStats(records, 2026, 8.5, 182);
  assert.equal(stats.months[0].hours, 18.5 * 3600000);
  assert.equal(stats.months[0].overtime, 1.5 * 3600000);
  assert.equal(stats.months[0].difference, (18.5 - 182) * 3600000);
  assert.equal(stats.months[11].hours, 0);
});

test("buildYearStats excludes off and sick days from worked time", () => {
  const start = new Date(2026, 2, 1, 8).getTime();
  const stats = buildYearStats([
    { id: 1, start, end: start, type: "off" },
    { id: 2, start: start + 86400000, end: start + 86400000, type: "sick" }
  ], 2026, 8.5, 182);
  assert.equal(stats.totalHours, 0);
  assert.equal(stats.months[2].entries, 2);
});
