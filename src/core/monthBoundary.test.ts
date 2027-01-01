import { expect, it, vi } from "vitest";
import { blank, defaults, project, type Journal } from "./journal";
import { monthAt, today } from "./time";

it("EF-03: default month flips at Moscow midnight, balances survive New Year", () => {
  const j: Journal = {
    ...blank(),
    items: [
      {
        key: "a",
        kind: "account",
        type: "Банковский счёт",
        opening: 500,
        name: "Тест",
        date: "2026-12-01",
        rate: 0,
        due: "",
        payment: 0,
        term: 0,
        archived: false,
      },
    ],
    ops: [
      {
        ...defaults,
        id: "dec",
        date: "2026-12-31",
        kind: "income",
        from: "a",
        to: "",
        amount: 110,
      },
      {
        ...defaults,
        id: "jan",
        date: "2027-01-01",
        kind: "expense",
        from: "a",
        to: "",
        amount: 10,
      },
    ],
  };
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-31T20:59:59.999Z"));
    expect(today()).toBe("2026-12-31");
    expect(project(j, undefined, today())).toMatchObject({
      income: 110,
      expenses: 0,
      wealth: 610,
    });
    vi.advanceTimersByTime(1);
    expect(today()).toBe("2027-01-01");
    expect(project(j, undefined, today())).toMatchObject({
      income: 0,
      expenses: 10,
      wealth: 600,
    });
    expect(monthAt("2027-01", -1)).toBe("2026-12");
  } finally {
    vi.useRealTimers();
  }
});
