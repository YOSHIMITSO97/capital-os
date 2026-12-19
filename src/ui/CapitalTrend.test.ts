import { test, expect } from "vitest";
import { baseline, difference } from "./CapitalTrend";
test("calendar dates at leap year boundaries", () => {
  expect(baseline("2024-02-29", 3)).toBe("2023-02-28");
  expect(baseline("2026-01-01", 0)).toBe("2025-12-31");
  expect(baseline("2026-01-01", 1)).toBe("2025-12-25");
  expect(baseline("2026-01-01", 2)).toBe("2025-12-02");
});
test("no invented return for missing or nonpositive wealth", () => {
  expect(difference(null, 10)).toBe("Нет данных");
  expect(difference(0, 10)).not.toContain("%");
  expect(difference(-10, 10)).not.toContain("%");
  expect(difference(10000, 11000)).toContain("+10%");
  expect(difference(10000, 9000)).toContain("-10%");
});
