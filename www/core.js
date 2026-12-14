/* Shared, testable time-tracking calculations and import validation. */
(function (root) {
  "use strict";
  const HOUR = 60 * 60 * 1000;
  const TYPES = new Set(["work", "off", "sick", "holiday"]);

  function validateRecords(input) {
    const valid = [], errors = [];
    if (!Array.isArray(input)) return { valid, errors: ["Список записей должен быть массивом"] };
    const ids = new Set();
    input.forEach((item, index) => {
      const fail = reason => errors.push("Запись " + (index + 1) + ": " + reason);
      if (!item || typeof item !== "object") return fail("неверный формат");
      if (item.start === null || item.start === undefined || item.end === null || item.end === undefined) return fail("не указаны начало или конец");
      const start = Number(item.start), end = Number(item.end);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return fail("дата или время не являются числом");
      if (start < 0 || end < start) return fail("неверный диапазон времени");
      const type = TYPES.has(item.type) ? item.type : "work";
      if (type === "work" && end === start) return fail("у рабочей смены нулевая длительность");
      if (end - start > 36 * HOUR) return fail("смена длиннее 36 часов");
      const idCandidate = Number(item.id);
      let id = Number.isSafeInteger(idCandidate) && idCandidate > 0 ? idCandidate : Math.floor(start);
      while (ids.has(id)) id += 1;
      ids.add(id);
      valid.push({ id, start, end, type });
    });
    valid.sort((a, b) => a.start - b.start);
    return { valid, errors };
  }

  function buildYearStats(records, year, dailyNormHours, monthlyNormHours) {
    const months = Array.from({ length: 12 }, (_, month) => ({
      month, hours: 0, norm: (Number(year) === new Date().getFullYear() && month > new Date().getMonth()) ? 0 : (Number(monthlyNormHours) || 0),
      overtime: 0, deficit: 0, daysWorked: 0, entries: 0
    }));
    const perDay = new Map();
    (records || []).forEach(record => {
      const date = new Date(Number(record.start));
      if (!Number.isFinite(date.getTime()) || date.getFullYear() !== Number(year)) return;
      const month = months[date.getMonth()];
      month.entries += 1;
      if (record.type === "off" || record.type === "sick") return;
      const duration = Math.max(0, Number(record.end) - Number(record.start));
      month.hours += duration;
      const key = date.getFullYear() + "-" + date.getMonth() + "-" + date.getDate();
      perDay.set(key, (perDay.get(key) || 0) + duration);
    });
    const dailyNorm = Math.max(0, Number(dailyNormHours) || 0) * HOUR;
    perDay.forEach((duration, key) => {
      const monthIndex = Number(key.split("-")[1]);
      const month = months[monthIndex];
      month.daysWorked += 1;
      month.overtime += Math.max(0, duration - dailyNorm);
    });
    months.forEach(month => {
      month.deficit = Math.max(0, month.norm * HOUR - month.hours);
      month.hours = Math.round(month.hours);
      month.normMs = month.norm * HOUR;
      month.difference = month.hours - month.normMs;
      month.overtime = Math.round(month.overtime);
      month.deficit = Math.round(month.deficit);
    });
    const totalHours = months.reduce((sum, month) => sum + month.hours, 0);
    const totalNorm = months.reduce((sum, month) => sum + month.normMs, 0);
    return {
      year: Number(year), months, totalHours,
      totalNorm, difference: totalHours - totalNorm,
      overtime: months.reduce((sum, month) => sum + month.overtime, 0),
      deficit: Math.max(0, totalNorm - totalHours)
    };
  }

  const api = { validateRecords, buildYearStats };
  root.TimeTrackerCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
