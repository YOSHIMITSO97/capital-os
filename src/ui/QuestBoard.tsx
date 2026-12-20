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
  const [error, warn] = useState("");
  let board;
  try { board = questBoard(journal.questRevisions); }
  catch { return <article role="alert">Не удалось проверить историю квестов. Проверьте дату устройства и резервную копию. Данные сохранены без изменений.</article>; }
  const {rows, goals, byId, versions} = board;
  function close() { setEdit(undefined); warn(""); }
  function submit(goal: Quest) {
    if (!edit) return;
    try {
      const questRevisions = reviseQuest("personal", journal.questRevisions ?? [], {
        command:edit.command, goal, base:versions.get(goal.id)?.length ?? 0
      }, new Date());
      save({...journal, questRevisions}, close);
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
      {error && <p role="alert">{error}</p>}
    </> : <>
      <button className="primary" onClick={()=>setEdit({command:crypto.randomUUID()})}>Добавить квест</button>
      {rows.map(r=>{
        const g = byId.get(r.id)!;
        const past = versions.get(r.id)!;
        return <section className="record" key={r.id}>
          <div className="row"><b>{g.kpi}</b><span>{Math.floor(r.progress*100)}%</span></div>
          <progress aria-label={g.kpi} value={r.progress} max={1}/>
          <div className="row"><span>{g.actual} из {g.target} {g.unit}</span><small>До {dateLabel(g.deadline)}</small></div>
          <p>{r.completed ? "Выполнено" : r.overdue ? "Срок прошёл" : r.blockedBy.length ? "Заблокировано" : "В работе"} · Приоритет {g.priority}</p>
          {r.blockedBy.length > 0 && <p>Сначала завершите {r.blockedBy.map(id => byId.get(id)!.kpi).join(", ")}</p>}
          {r.nextMilestone !== undefined && <p>Следующий этап · {r.nextMilestone} {g.unit}</p>}
          {g.parent && <small>Часть цели «{byId.get(g.parent)!.kpi}»</small>}
          <button className="link" onClick={()=>setEdit({id:r.id,command:crypto.randomUUID()})}>Изменить квест</button>
          <details><summary>История · {past.length}</summary>
            {past.slice().reverse().map((v,i)=><p key={i}>{dateLabel(v.measuredOn)} · {v.kpi} · {v.actual} из {v.target} {v.unit} · приоритет {v.priority}</p>)}
          </details>
        </section>;
      })}
    </>}
  </article>;
}
