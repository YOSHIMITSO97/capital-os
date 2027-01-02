import { createContext } from "react";
import { runway } from "../core/allocation";
import { project, type Journal } from "../core/journal";

// The cache belongs to one installed, immutable view. A save, restore,
// remote revision or lock discards it. Standalone forms and validation
// always read the input directly. One bounded slot per projection mode.
export const ViewContext = createContext({
  viewProjection: project,
  viewRunway: runway,
});
export function createViews(snapshot?: Journal) {
  function latest<T>(make: (j: Journal, key: string) => T) {
    let prior: { key: string; value: T } | undefined;
    return (j: Journal, key: string) => {
      if (j !== snapshot) return make(j, key);
      if (prior?.key === key) return prior.value;
      const value = make(j, key);
      prior = { key, value };
      return value;
    };
  }
  const all = latest((j, month) => project(j, month));
  const dated = latest((j, date) => project(j, date.slice(0, 7), date));
  const reserve = latest((j, key) =>
    runway(j, Number(key.slice(10)), key.slice(0, 10)),
  );
  return {
    viewProjection: ((j, month, cutoff, timeline) =>
      !month || timeline
        ? project(j, month, cutoff, timeline)
        : cutoff && month === cutoff.slice(0, 7)
          ? dated(j, cutoff)
          : cutoff
            ? project(j, month, cutoff)
            : all(j, month)) as typeof project,
    viewRunway: ((j, months, day) =>
      day ? reserve(j, day + months) : runway(j, months)) as typeof runway,
  };
}
