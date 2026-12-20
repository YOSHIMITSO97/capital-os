import { evaluateQuests, type Quest, type Revision } from "./quests";
export function questBoard(history: readonly Revision[] = [], now = new Date()) {
  const commands = new Set<string>();
  const byId = new Map<string, Quest>();
  const versions = new Map<string, Quest[]>();
  if (!Array.isArray(history)) throw Error("Invalid history");
  for (const r of history) {
    const g: Quest = r.goal;
    const list = versions.get(g.id) ?? [];
    if (!r.command.trim() || commands.has(r.command) || r.base !== list.length ||
        g.owner !== "personal" || !Array.isArray(g.dependencies) || !Array.isArray(g.milestones))
      throw Error("Invalid revision");
    commands.add(r.command);
    list.push(g);
    versions.set(g.id, list);
    byId.set(g.id, g);
  }
  const goals = [...byId.values()];
  const rows = evaluateQuests("personal", goals, now);
  return { rows, goals, byId, versions };
}
