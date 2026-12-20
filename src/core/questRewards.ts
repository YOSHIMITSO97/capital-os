import type { Quest } from "./quests";

export type Reward = {
  id: string;
  owner: string;
  xp: number;
  version: number;
  day: string;
};

export const ranges = {
  Daily: [10, 30],
  Weekly: [50, 100],
  Side: [100, 250],
  Main: [300, 500],
  Boss: [1000, 3000],
} as const;

const version = 1;
const millis = 86400000;

function ordinal(day: string) {
  const ms = Date.parse(day + "T00:00:00Z");
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)
      || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day)
    throw Error("Invalid reward day");
  return ms / millis;
}

function identity({ owner, id }: Pick<Reward, "owner" | "id">) {
  if (owner !== "personal" || typeof id !== "string" || !id.trim())
    throw Error("Invalid reward identity");
}

function validate(rewards: readonly Reward[]) {
  if (!Array.isArray(rewards)) throw Error("Invalid rewards");
  const ids = new Set<string>();
  const days = new Set<number>();
  let xp = 0;
  for (const r of rewards as readonly Reward[]) {
    identity(r);
    if (r.version !== version || ids.has(r.id) || !Number.isSafeInteger(r.xp)
        || !Object.values(ranges).some(([lo, hi]) => r.xp >= lo && r.xp <= hi))
      throw Error("Invalid reward");
    ids.add(r.id);
    days.add(ordinal(r.day));
    xp += r.xp;
  }
  return { ids, days, xp };
}

// Pass only completed rows from evaluateQuests, including newly unblocked goals.
// Save this result and the quest revision in the same journal write.
export function award(previous: readonly Reward[], completed: Quest[], day: string): Reward[] {
  ordinal(day);
  const { ids } = validate(previous);
  const result = [...previous];
  for (const goal of completed) {
    identity(goal);
    if (ids.has(goal.id)) continue;
    const tier = goal.rewardTier ?? "Side";
    if (!Object.hasOwn(ranges, tier)) throw Error("Invalid reward tier");
    const [min, max] = ranges[tier];
    const xp = goal.rewardXP ?? min;
    if (!Number.isSafeInteger(xp) || xp < min || xp > max) throw Error("Invalid XP");
    ids.add(goal.id);
    result.push({ id: goal.id, owner: goal.owner, day, version, xp });
  }
  return result;
}

export function stats(rewards: readonly Reward[], today: string) {
  const { ids, days, xp } = validate(rewards);
  const now = ordinal(today);
  let cursor = days.has(now) ? now : now - 1;
  let streak = 0;
  while (days.has(cursor--)) streak++;
  // Achievements persist even after a streak ends.
  const achievements: string[] = [];
  if (ids.size) achievements.push("Первый квест");
  if (ids.size >= 10) achievements.push("10 квестов");
  if ([...days].some(d => days.has(d - 1) && days.has(d - 2)))
    achievements.push("Три дня подряд");
  if (xp >= 1000) achievements.push("Первая тысяча XP");
  return { level: 1 + Math.floor(xp / 1000), xp, streak, achievements };
}
