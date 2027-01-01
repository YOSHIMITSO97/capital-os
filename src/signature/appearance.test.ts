import { describe, expect, it } from "vitest";
import {
  coverFor,
  lookOf,
  motionSettings,
  styles,
  suggestScene,
} from "./appearance";
import { sparkPath } from "./Timeline";
import { displayDate } from "./series21";
import { rubles } from "../core/ledger";
import { editRubles, readRubleInput, groupRubles } from "../ui/MoneyInput";
import { formatMoney } from "../ui/money";

describe("Signature 0.5.8 · presentation-only preferences", () => {
  it("uses Depth and calm motion on older profiles, keeps an explicit zero", () => {
    expect(lookOf("other")).toBe("depth");
    expect(styles.map(lookOf)).toEqual([
      "classic",
      "refined",
      "depth",
      "immersive",
    ]);
    expect(motionSettings({})).toEqual({
      animate: true,
      level: 1,
      seconds: 35,
    });
    expect(
      [0, 1, 2, 3].map((motion) => motionSettings({ motion }).animate),
    ).toEqual([false, true, true, true]);
    expect(motionSettings({ motion: 3, lite: true })).toEqual({
      animate: false,
      level: 3,
      seconds: 15,
    });
  });
  it("honours a manual scene after renaming and clamps unsupported camera bounds", () => {
    expect(suggestScene("Поездка в горы")).toBe("travel");
    const c = coverFor("Моя квартира");
    expect(c.scene).toBe("apartment");
    expect(coverFor("Мой автомобиль", c)).toEqual(c);
    expect(
      coverFor("Путешествие", { ...c, x: -22, y: 125, zoom: 9, dim: NaN }),
    ).toMatchObject({ x: 0, y: 100, zoom: 3, dim: 15 });
  });
  it("keeps labels on the correct UTC day and preserves the sparkline", () => {
    expect(displayDate("2026-12-31")).toContain("2026");
    expect(displayDate("2027-01-01", false)).not.toContain("2027");
    const make = (values: number[]) =>
      values.map((value) => ({ value, date: "2026-01-01" }));
    expect(sparkPath(make([]))).toBe("");
    expect(sparkPath(make([0, 0]))).toBe("M0 44 L120 44");
    expect(sparkPath(make([-23, 0, 23]))).toBe("M0 44 L60 24 L120 4");
  });
});
describe("UI-001 · no conversion of journal units or instrument quantities", () => {
  it.each([
    [100000, "1.000 ₽"],
    [-12547350, "-125.473,50 ₽"],
    [1, "0,01 ₽"],
    [0, "0 ₽"],
  ] as const)("formats %d kopecks", (value, text) => {
    expect(rubles(value)).toBe(text);
    expect(formatMoney(value / 100)).toBe(text);
  });
  it("preserves integer kopecks through grouping, typing, cursor edits and paste", () => {
    expect(groupRubles("1234567,80")).toBe("1.234.567,80");
    expect(editRubles("123", 3, 3, "4", "insertText")).toEqual({
      value: "1.234",
      caret: 5,
    });
    expect(editRubles("12.345,67", 3, 3, "", "deleteContentBackward")).toEqual({
      value: "1.345,67",
      caret: 1,
    });
    expect(editRubles("12.345,67", 2, 2, "", "deleteContentForward")).toEqual({
      value: "1.245,67",
      caret: 3,
    });
    expect(
      editRubles("1.234,56", 6, 6, "", "deleteContentBackward")?.value,
    ).toBe("1.234,56");
    expect(editRubles("1.234", 3, 5, "0", "insertFromPaste")?.value).toBe(
      "120",
    );
    expect(editRubles("0", 1, 1, "7", "insertText")?.value).toBe("7");
    expect(() => readRubleInput("0.123")).toThrow();
    expect(readRubleInput("1.234.567,80")).toBe(123456780);
    expect(readRubleInput("12 345,67")).toBe(1234567);
    expect(readRubleInput("90071992547409,91")).toBe(Number.MAX_SAFE_INTEGER);
    expect(readRubleInput("12.30")).toBe(1230);
    for (const bad of ["1,234", "1.2.34", "12 34", "-100", "90071992547409,92"])
      expect(() => readRubleInput(bad)).toThrow();
  });
});
