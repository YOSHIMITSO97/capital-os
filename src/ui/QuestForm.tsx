import { ranges } from "../core/questRewards";
import { useState, type FormEvent } from "react";
import { evaluateQuests, type Quest } from "../core/quests";
import { today } from "../core/time";

const periods = {
  strategy: "Стратегия", year: "Год", quarter: "Квартал",
  month: "Месяц", week: "Неделя", day: "День",
};
const areas = {
  capital: "Капитал и финансы", investments: "Инвестиции", career: "Карьера",
  business: "Бизнес", health: "Здоровье", income: "Доход",
};
const choices = (values: Record<string, string>) =>
  Object.entries(values).map(([v, title]) => <option key={v} value={v}>{title}</option>);

export function QuestForm({goal, goals, onSave, onCancel}: {
  goal?: Quest;
  goals: Quest[];
  onSave: (q: Quest) => void;
  onCancel: () => void;
}) {
  const [id] = useState(() => goal?.id ?? crypto.randomUUID());
  const [error, warn] = useState("");
  const [period, choose] = useState<Quest["period"]>(goal?.period ?? "year");
  const [tier, setTier] = useState<keyof typeof ranges>(goal?.rewardTier ?? "Side");
  const [minXP, maxXP] = ranges[tier];
  const levels = Object.keys(periods);
  const others = goals.filter(q => q.id !== id && q.owner === "personal");
  const parents = others.filter(q => q.period === levels[levels.indexOf(period) - 1]);
  const day = today();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const parent = get("parent");
    const steps = get("milestones");
    if (steps && !/^-?\d+(?:\s*[,;]\s*-?\d+)*$/.test(steps)) {
      warn("Введите целые значения этапов через запятую.");
      return;
    }
    const q: Quest = {
      rewardTier:tier, rewardXP:Number(get("xp")),
      ...(get("startOn") ? {startOn:get("startOn")} : {}),
      ...(get("reviewDays") ? {reviewDays:Number(get("reviewDays"))} : {}),
      id, owner: "personal", zone: "Europe/Moscow", period,
      ...(parent ? {parent} : {}),
      kpi: get("kpi"), kind: get("kind"), unit: get("unit"),
      area: get("area") as Quest["area"],
      direction: get("direction") as Quest["direction"],
      baseline: Number(get("baseline")), actual: Number(get("actual")),
      target: Number(get("target")), priority: Number(get("priority")),
      deadline: get("deadline"), measuredOn: get("measuredOn"),
      milestones: steps ? steps.split(/[,;]/).map(Number) : [],
      dependencies: data.getAll("dependencies").map(String),
    };
    try {
      evaluateQuests("personal", [...others, q], new Date());
    } catch (reason) {
      const messages: Record<string, string> = {
        "Invalid identity": "Заполните название, тип и единицу измерения.",
        "Invalid target": "Проверьте направление. Этапы должны идти по порядку от старта к цели без повторов.",
        "Invalid start": "Старт должен быть не позже замера и срока.",
        "Invalid date": "Проверьте даты. Факт можно указать только по сегодняшний день.",
        "Invalid parent": "Проверьте период родительского и дочерних квестов.",
        "Missing or cyclic link": "Проверьте связи. Квест не может зависеть от самого себя через другие квесты.",
      };
      warn((reason instanceof Error && messages[reason.message]) || "Проверьте значения. Используйте целые числа меньшего размера.");
      return;
    }
    warn("");
    onSave(q);
  }
  return (
    <article className="narrow">
      <div className="row">
        <h2>{goal ? "Изменить квест" : "Новый квест"}</h2>
        <button type="button" onClick={onCancel}>Отмена</button>
      </div>
      <form onSubmit={submit} autoComplete="off">
        <label>Название квеста<input name="kpi" required maxLength={100} defaultValue={goal?.kpi} /></label>
        <label>Направление<select name="area" defaultValue={goal?.area ?? "capital"}>{choices(areas)}</select></label>
        <label>Период<select name="period" value={period} onChange={e => choose(e.target.value as Quest["period"])}>
          {choices(periods)}
        </select></label>
        {parents.length > 0 && (
          <label>Родительский квест<select key={period} name="parent" defaultValue={period === goal?.period ? goal?.parent ?? "" : ""}>
            <option value="">Без родителя</option>
            {parents.map(q => <option value={q.id} key={q.id}>{q.kpi}</option>)}
          </select></label>
        )}
        <label>Дата старта<input type="date" name="startOn" max={day} defaultValue={goal?.startOn}/></label>
        <small>Если оставить пустой, отсчёт пойдёт с первого замера.</small>
        <label>Проверять факт каждые N дней<input name="reviewDays" type="number" step="1" min="1" max="365" placeholder={period==="day"?"1":"7"} defaultValue={goal?.reviewDays}/></label>
        <label>Срок<input type="date" name="deadline" required defaultValue={goal?.deadline} /></label>
        <label>Единица измерения<input name="unit" required maxLength={24} defaultValue={goal?.unit ?? "шт."} /></label>
        <label>Как меняется показатель<select name="direction" defaultValue={goal?.direction ?? "up"}>
          <option value="up">Увеличить</option><option value="down">Уменьшить</option>
        </select></label>
        <small>Указывайте целые числа в одной единице измерения.</small>
        <label>Старт<input type="number" step="1" name="baseline" required defaultValue={goal?.baseline ?? 0} /></label>
        <label>Цель<input type="number" step="1" name="target" required defaultValue={goal?.target} /></label>
        <label>Факт<input type="number" step="1" name="actual" required defaultValue={goal?.actual ?? 0} /></label>
        <label>Дата замера · МСК<input name="measuredOn" type="date" required max={day} defaultValue={goal?.measuredOn ?? day} /></label>
        <label>Приоритет<input name="priority" type="number" step="1" required defaultValue={goal?.priority ?? goals.length + 1} /></label>
        <small>Чем меньше число, тем выше квест в списке.</small>
        <label>Тип квеста<input name="kind" required maxLength={48} defaultValue={goal?.kind ?? "Результат"} /></label>
        <details>
          <summary>Награда за выполнение</summary>
          <label>Сложность<select value={tier} onChange={e=>setTier(e.target.value as keyof typeof ranges)}>
            {choices({Daily:"Ежедневный",Weekly:"Еженедельный",Side:"Дополнительный",Main:"Основной",Boss:"Большая цель"})}
          </select></label>
          <label>Опыт, XP<input key={tier} name="xp" type="number" step="1" min={minXP} max={maxXP} required
            defaultValue={tier === goal?.rewardTier ? goal.rewardXP ?? minXP : minXP}/></label>
          <small>От {minXP} до {maxXP} XP. После первого выполнения награда фиксируется.</small>
        </details>
        <label>Этапы через запятую<input name="milestones" placeholder="25, 50, 75" defaultValue={goal?.milestones.join(", ")} /></label>
        {others.length > 0 && <fieldset>
          <legend>Сначала завершить</legend>
          {others.map(q => <label key={q.id}>
            <input type="checkbox" name="dependencies" value={q.id} defaultChecked={goal?.dependencies.includes(q.id)} /> {q.kpi}
          </label>)}
        </fieldset>}
        {error && <p role="alert">{error}</p>}
        <button className="primary" type="submit">Сохранить квест</button>
      </form>
    </article>
  );
}
