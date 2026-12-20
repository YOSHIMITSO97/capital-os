import { QuestPace } from "./QuestPace";
import { award, stats } from "../core/questRewards";
import { today } from "../core/time";
import { useState } from "react";
import { reviseQuest, type Quest } from "../core/quests";
import { questBoard } from "../core/questBoard";
import type { Journal } from "../core/journal";
import { dateLabel } from "../core/time";
import { QuestForm } from "./QuestForm";
import "./QuestBoard.css";

export function QuestBoard({journal, save}: {
  journal: Journal;
  save: (journal: Journal, done: () => void) => void;
}) {
  const [edit, setEdit] = useState<{id?:string; command:string}>();
  const [filter, select] = useState("all");
  const [quick, update] = useState("");
  const [error, warn] = useState("");
  let board, score;
  const day = today();
  const previous = journal.questRewards ?? [];
  try {
    board = questBoard(journal.questRevisions);
    score = stats(previous, day);
  }
  catch { return <article role="alert">Не удалось проверить историю квестов. Проверьте дату устройства и резервную копию. Данные сохранены без изменений.</article>; }
  const {rows, goals, byId, versions} = board;
  const due = rows.filter(r=>byId.get(r.id)!.deadline.startsWith(day.slice(0,7)));
  const visible = rows.filter(r=>filter === "all" || (filter === "done" ? r.completed :
    filter === "late" ? r.overdue : filter === "blocked" ? r.blockedBy.length > 0 : !r.completed));
  function close() { setEdit(undefined); warn(""); }
  function submit(goal: Quest, command = edit?.command) {
    if (!command) return;
    try {
      const questRevisions = reviseQuest("personal", journal.questRevisions ?? [], {
        command, goal, base:versions.get(goal.id)?.length ?? 0
      }, new Date());
      const next = questBoard(questRevisions);
      const newlyDone = next.rows.filter(r=>r.completed && !rows.some(old=>old.id===r.id && old.completed));
      const questRewards = award(previous,newlyDone.map(r=>next.byId.get(r.id)!),day);
      save({...journal, questRevisions, questRewards}, close);
    } catch {
      warn("Проверьте даты, порядок этапов и связи. Квесты не могут зависеть друг от друга по кругу.");
    }
  }
  return <article className="questBoard" aria-label="Квесты">
    <div className="row"><h2>Квесты</h2>
      {rows.length > 0 && <small>Выполнено {rows.filter(r=>r.completed).length} из {rows.length}</small>}
    </div>
    {!rows.length && <p>Выберите измеримую цель и срок. Например, пройти 12 тренировок за месяц.</p>}
    {edit ? <>
      <QuestForm goals={goals} goal={edit.id ? byId.get(edit.id) : undefined} onSave={submit} onCancel={close}/>

    </> : <>
      <button className="primary" onClick={()=>setEdit({command:crypto.randomUUID()})}>Добавить квест</button>
      {rows.length > 0 && <div className="chips" role="group" aria-label="Статус квеста">
        {Object.entries({all:"Все", active:"Активные",late:"Просрочены",blocked:"Зависимые",done:"Готово"}).map(([key,title])=>
          <button key={key} aria-pressed={key===filter} onClick={()=>{select(key);update("");}}>{title}</button>)}
      </div>}
      {rows.length > 0 && !visible.length && <p>Нет квестов с таким статусом.</p>}
      {visible.map(r=>{
        const g = byId.get(r.id)!;
        const reward = previous.find(x=>x.id===r.id);
        const past = versions.get(r.id)!;
        return <section className="record" data-status={r.completed?"done":r.overdue?"late":"active"} key={r.id}>
          <div className="row"><b>{g.kpi}</b><span>{Math.floor(r.progress*100)}%</span></div>
          <progress aria-label={g.kpi} value={r.progress} max={1}/>
          <div className="row"><span>{g.actual} из {g.target} {g.unit}</span><small>До {dateLabel(g.deadline)}</small></div>
          <p>{r.completed ? "Выполнено" : r.overdue ? "Срок прошёл" : r.blockedBy.length ? "Заблокировано" : "В работе"} · Приоритет {g.priority}</p>
          {r.blockedBy.length > 0 && <p>Сначала завершите {r.blockedBy.map(id => byId.get(id)!.kpi).join(", ")}</p>}
          {!r.completed && !r.blockedBy.length && <QuestPace past={past} day={day}/>}
          {r.nextMilestone !== undefined && <p>Следующий этап · {r.nextMilestone} {g.unit}</p>}
          {g.parent && <small>Часть цели «{byId.get(g.parent)!.kpi}»</small>}
          {reward && <small className="earned">Получено {reward.xp} XP · {dateLabel(reward.day)}</small>}
          {quick===r.id ? <form onSubmit={e=>{
            e.preventDefault();
            const actual = Number(new FormData(e.currentTarget).get("value"));
            if(Number.isSafeInteger(actual)) submit({...g,actual,measuredOn:day},crypto.randomUUID());
            else warn("Введите целое число.");
          }}>
            <label>Новый факт, {g.unit}<input name="value" type="number" step="1" defaultValue={g.actual} required/></label>
            <small>Дата замера · {dateLabel(day)} МСК</small>
            <button type="submit" className="primary">Записать результат</button>
            <button type="button" onClick={()=>update("")}>Отмена</button>
          </form> : <button className="link" onClick={()=>update(r.id)}>Обновить факт</button>}
          <button className="link" onClick={()=>setEdit({id:r.id,command:crypto.randomUUID()})}>Изменить квест</button>
          <details><summary>История · {past.length}</summary>
            {past.slice().reverse().map((v,i)=><p key={i}>{dateLabel(v.measuredOn)} · {v.kpi} · {v.actual} из {v.target} {v.unit} · приоритет {v.priority}</p>)}
          </details>
        </section>;
      })}
      {rows.length>0 && <div className="questScore">
        {due.length>0 && <p>Со сроком в этом месяце выполнено {due.filter(r=>r.completed).length} из {due.length}</p>}
        <div className="row"><b>Уровень {score.level}</b><span>{score.xp} XP</span></div>
        <progress value={score.xp % 1000} max={1000} aria-label="Опыт до следующего уровня"/>
        <small>До следующего уровня · {1000-score.xp%1000} XP</small>
        <p>Дней подряд · {score.streak}</p>
        {score.achievements.length>0 && <p>{score.achievements.join(" · ")}</p>}
      </div>}
    </>}
    {error && <p role="alert">{error}</p>}
  </article>;
}
