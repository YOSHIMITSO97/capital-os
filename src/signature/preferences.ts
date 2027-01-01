import type { Cover, Look } from "./appearance";
export const widgets = [
  "Средства и резерв",
  "Предстоящие платежи",
  "Портфель",
  "Финансовые цели",
  "Баланс",
  "Денежный поток",
];
export const frame = {
  zoom: 1,
  x: 50,
  y: 50,
  brightness: 100,
  saturation: 100,
  blur: 0,
  dim: 0,
  color: "#1a4dbe",
  tint: 0,
};
export type Photo = typeof frame & { src: string };
export type Preferences = {
  enabled?: boolean;
  skipIntro?: boolean;
  theme?: "light" | "dark" | "system";
  backgrounds?: Record<string, string>;
  photos?: Record<string, Photo>;
  goals?: Record<string, string>;
  // Optional display-only metadata. Existing photo payloads keep their v2 lane.
  covers?: Record<string, Cover>;
  look?: Look;
  lite?: boolean;
  motion?: number;
  illustrations?: boolean;
  order?: string[];
  off?: string[];
  reserve?: string;
};
export const art = (name: string) =>
  new URL(`./media/${name}.webp`, import.meta.url).href;
export const photoURL = (s?: string) =>
  /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s || "") ? s : undefined;
export async function picture(file: File, max = 420) {
  if (!file.type.startsWith("image/") || file.size > 16000000)
    throw Error("Выберите изображение до 16 МБ");
  const img = new Image();
  const rd = new FileReader();
  img.src = await new Promise<string>((ok, no) => {
    rd.onload = () => ok(String(rd.result));
    rd.onerror = no;
    rd.readAsDataURL(file);
  });
  await img.decode();
  const canvas = document.createElement("canvas");
  const k = Math.min(1, max / Math.max(img.naturalHeight, img.naturalWidth));
  canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const q of [0.81, 0.67, 0.48, 0.32]) {
    const data = canvas.toDataURL("image/jpeg", q);
    if (data.length < 48000) return data;
  }
  throw Error("Слишком большой файл после сжатия");
}
