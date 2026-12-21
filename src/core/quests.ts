const periods = ["strategy", "year", "quarter", "month", "week", "day"] as const;

const areas = ["capital", "investments", "career", "business", "health", "income"] as const;

export interface Quest {
  readonly id: string;
  readonly owner: string;
  readonly parent?: string;
  readonly period: typeof periods[number];
  readonly kind: string;
  readonly area: typeof areas[number];
  readonly kpi: string;
  readonly unit: string;
  readonly rewardTier?: "Daily" | "Weekly" | "Side" | "Main" | "Boss";
  readonly rewardXP?: number;
  readonly direction: "up" | "down";
  readonly baseline: number;
  readonly target: number;
  readonly actual: number;
  readonly startOn?: string;
  readonly reviewDays?: number;
  readonly measuredOn: string;
  readonly deadline: string;
  readonly zone: string;
  readonly milestones: readonly number[];
  readonly priority: number;
  readonly dependencies: readonly string[];
}

function check(ok: boolean, reason: string) {
  if (!ok) throw new Error(reason);
}

function validDay(day: string) {
  const date = new Date(day + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(+date)
    && date.toISOString().slice(0, 10) === day;
}

function localDay(zone: string, now: Date) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(now);
}

export function evaluateQuests(owner: string, goals: readonly Quest[], now: Date) {
  const index = new Map(goals.map(g => [g.id, g]));
  check(goals.length === index.size, "Duplicate goal");
  for (const g of goals) {
    check(g.owner === owner && [owner, g.id, g.kind, g.unit, g.kpi, g.zone]
      .every(x => x.trim().length > 0), "Invalid identity");
    check(areas.includes(g.area), "Invalid area");
    check(periods.includes(g.period) && Number.isSafeInteger(g.priority), "Invalid order");
    check(validDay(g.deadline) && validDay(g.measuredOn)
      && g.measuredOn <= localDay(g.zone, now), "Invalid date");
    if(g.startOn !== undefined) check(validDay(g.startOn) && g.startOn <= g.measuredOn && g.startOn <= g.deadline, "Invalid start");
    if(g.reviewDays !== undefined) check(Number.isSafeInteger(g.reviewDays) && g.reviewDays>0 && g.reviewDays<=365, "Invalid interval");
    const sign = g.direction === "up" ? 1 : g.direction === "down" ? -1 : 0;
    let previous = g.baseline;
    for (const value of [...g.milestones, g.target]) {
      check(Number.isSafeInteger(value) && sign * (value - previous) > 0, "Invalid target");
      previous = value;
    }
    check([g.baseline, g.actual, g.target - g.baseline, g.actual - g.baseline]
      .every(Number.isSafeInteger), "Invalid value");
    check(new Set(g.dependencies).size === g.dependencies.length, "Duplicate dependency");
    if (g.parent !== undefined) {
      const parent = index.get(g.parent);
      check(!!parent && periods.indexOf(parent.period) + 1 === periods.indexOf(g.period),
        "Invalid parent");
    }
  }

  const visiting = new Set<string>();
  const complete = new Map<string, boolean>();
  function done(id: string): boolean {
    if (complete.has(id)) return complete.get(id)!;
    const g = index.get(id);
    if (!g || visiting.has(id)) throw new Error("Missing or cyclic link");
    visiting.add(id);
    if (g.parent !== undefined) done(g.parent); // Validate ancestry, not a prerequisite.
    const ready = g.dependencies.map(done).every(Boolean);
    const reached = g.direction === "up" ? g.actual >= g.target : g.actual <= g.target;
    visiting.delete(id);
    complete.set(id, ready && reached);
    return ready && reached;
  }
  for (const g of goals) done(g.id);
  return goals.map(g => ({
    id: g.id,
    priority: g.priority,
    progress: Math.max(0, Math.min(1, (g.actual - g.baseline) / (g.target - g.baseline))),
    blockedBy: g.dependencies.filter(id => !done(id)),
    completed: done(g.id),
    overdue: !done(g.id) && localDay(g.zone, now) > g.deadline,
    nextMilestone: g.milestones.find(x => g.direction === "up" ? x > g.actual : x < g.actual),
  })).sort((a, b) => a.priority - b.priority);
}

export type Revision = Readonly<{ command: string; goal: Quest; base: number }>;

export function reviseQuest(owner: string, history: readonly Revision[], edit: Revision, now: Date) {
  const { command, goal, base } = edit;
  check(command.trim().length > 0 && goal.owner === owner
    && history.every(r => r.goal.owner === owner), "Invalid command");
  const prior = history.find(r => r.command === command);
  if (prior) {
    const canonical = (q: Quest) => JSON.stringify(
      Object.entries(q)
        .filter(([key, value]) => key !== "parent" || value !== undefined)
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
    );
    check(prior.base === base && canonical(prior.goal) === canonical(goal), "Command conflict");
    return history;
  }
  const current = new Map(history.map(r => [r.goal.id, r.goal]));
  check(history.filter(r => r.goal.id === goal.id).length === base, "Revision conflict");
  current.set(goal.id, goal);
  evaluateQuests(owner, [...current.values()], now);
  return [...history, structuredClone(edit)];
}

