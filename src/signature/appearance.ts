import type { Preferences } from "./preferences";

export const looks = {
  classic: "Classic",
  refined: "Signature Refined",
  depth: "Signature Depth",
  immersive: "Signature Immersive",
} as const;
export type Look = keyof typeof looks;
export const styles = Object.keys(looks) as Look[];

export const scenes = {
  apartment: "Квартира",
  house: "Дом",
  car: "Автомобиль",
  travel: "Путешествие",
  freedom: "Независимость",
  reserve: "Резерв",
  capital: "Инвестиции",
  business: "Бизнес",
  education: "Образование",
  personal: "Своя цель",
} as const;
export type Scene = keyof typeof scenes;
export type Cover = {
  scene: Scene;
  zoom: number;
  x: number;
  y: number;
  dim: number;
  usePhoto: boolean;
};

export function motionSettings(p: Preferences) {
  const level = [0, 1, 2, 3].find((n) => n === p.motion) ?? 1;
  return { level, seconds: 45 - level * 10, animate: level !== 0 && !p.lite };
}

export function lookOf(value: unknown): Look {
  return styles.find((key) => key === value) ?? "depth";
}

// Only a visual suggestion. A user's explicit choice always takes priority.
// Never infer financial classification or change the journal from a title.
export function suggestScene(name: string): Scene {
  const s = name.toLocaleLowerCase("ru");
  if (/квартир|ипотек|жиль[её]/.test(s)) return "apartment";
  if (/дом|дач[ауи]|коттедж/.test(s)) return "house";
  if (/авто|машин|тесл/.test(s)) return "car";
  if (/поездк|море|путешеств|туризм|отпуск|отдых/.test(s)) return "travel";
  if (/независим|свобод|пенси/.test(s)) return "freedom";
  if (/резерв|подушк|запас/.test(s)) return "reserve";
  if (/инвест|капитал|портфел/.test(s)) return "capital";
  if (/бизнес|офис|дело|стартап/.test(s)) return "business";
  if (/образован|уч[её]б|университет|курс[ыа]/.test(s)) return "education";
  return "personal";
}

export function coverFor(name: string, cover?: Cover): Cover {
  const number = (
    value: unknown,
    fallback: number,
    min: number,
    max: number,
  ) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.min(max, Math.max(min, value))
      : fallback;
  return {
    scene:
      cover && Object.hasOwn(scenes, cover.scene)
        ? cover.scene
        : suggestScene(name),
    x: number(cover?.x, 50, 0, 100),
    y: number(cover?.y, 50, 0, 100),
    zoom: number(cover?.zoom, 1, 1, 3),
    dim: number(cover?.dim, 15, 0, 100),
    usePhoto: cover?.usePhoto !== false,
  };
}
