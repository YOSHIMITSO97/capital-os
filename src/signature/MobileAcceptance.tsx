import { useState, useEffect, useSyncExternalStore } from "react";
import { observeTrace, snapshotTrace, startTrace, stopTrace } from "../ui/lifecycleTrace";
import { openDB } from "idb";
import { type Keys, type Box } from "../storage/cipher";
import { imageData } from "./Feedback";
import { photoURL } from "./preferences";
import { ClipboardCheck, Download } from "lucide-react";
declare const __BUILD__: { version: string; sha: string };
const cases = [
  [
    "Открытие приложения",
    "Откройте адрес Personal Beta в Safari. Проверьте сборку в меню.",
    `Адрес содержит capital-os-personal-beta, версия ${__BUILD__.version}. Нет примеров в личном профиле.`,
  ],
  [
    "Авторизация",
    "Заблокируйте приложение. Введите неверный пароль, затем верный.",
    "Ошибка не открывает данные. Правильный пароль возвращает прежний профиль.",
  ],
  [
    "Установка на домашний экран",
    "Из Safari через «Поделиться» добавьте приложение на экран «Домой». Откройте его и получите журнал с сервера.",
    "Отдельное окно, свой значок. После входа виден тот же журнал.",
  ],
  [
    "Голосовой ввод",
    "В Capture коснитесь поля, нажмите микрофон клавиатуры. Скажите «Обед восемьсот пятьдесят рублей». Исправьте текст и повторите разбор.",
    "Один черновик расхода на указанную сумму. До подтверждения баланс прежний.",
  ],
  [
    "Документы",
    "Дважды добавьте одинаковый учебный CSV. Вставьте текст учебного снимка из «Фото».",
    "Источник виден. Дубликат не проводится. Спорные значения требуют проверки.",
  ],
  [
    "Счета",
    "Создайте два учебных счёта с остатками 10 000 и 0 ₽. Переведите 2 000 ₽ между ними без комиссии.",
    "Остатки 8 000 и 2 000 ₽. Капитал прежний.",
  ],
  [
    "Кредиты",
    "Укажите на карте лимит 50 000 и долг 0. Добавьте кредит с долгом 3 000. Проверьте платёж и условия по выписке.",
    "Лимит не влияет на капитал. В обязательствах 3 000 ₽. Без условий банка нет вымышленного конца льготы.",
  ],
  [
    "Доходы и расходы",
    "Добавьте 500 ₽ дохода и 120 ₽ расхода на один счёт.",
    "Остаток и капитал выросли на 380 ₽. Обе записи в истории.",
  ],
  [
    "Графики",
    "Коснитесь точки, отпустите палец. Переключите вкладки и вернитесь к текущему значению.",
    "Точка фиксируется. Шапка стабильна, вертикальное движение прокручивает страницу.",
  ],
  [
    "Цели",
    "Задайте цель 10 000 ₽ с прогрессом 2 000 ₽ и учебным фото.",
    "Показано 20%. Фото осталось после перезапуска, капитал не удвоился.",
  ],
  [
    "Инвестиции",
    "Создайте позицию и обновите её оценку на 300 ₽ выше.",
    "В портфеле одна позиция. Прирост капитала 300 ₽, поступления на счёт нет.",
  ],
  [
    "Персонализация",
    "Измените тему, фон и порядок блоков. Скройте суммы.",
    "Вкладки на месте. После повторного входа оформление сохранено.",
  ],
  [
    "Офлайн",
    "После полной синхронизации включите авиарежим. Откройте с экрана «Домой», внесите учебный расход.",
    "Видна локальная запись и ожидание синхронизации.",
  ],
  [
    "Перезапуск",
    "В авиарежиме закройте и снова откройте приложение, разблокируйте.",
    "Остаток и офлайн-расход на месте.",
  ],
  [
    "Синхронизация",
    "Выключите авиарежим. Выполните синхронизацию, проверьте вторую установку.",
    "После подтверждения сервера расход виден на обоих устройствах ровно один раз.",
  ],
  [
    "Резервная копия",
    "В «Меню → Копии» скачайте файл в «Файлы» и сразу выберите для проверки.",
    "Появилось подтверждение целостности, дата проверки обновлена.",
  ],
  [
    "Обновление",
    "После выхода новой беты сохраните копию, обновите PWA, сверьте номер сборки и журнал.",
    "Версия обновлена. История, суммы, цели и оформление сохранились.",
  ],
  [
    "Восстановление",
    "На чистом тестовом устройстве откройте «Из файла». Сравните с исходной версией. Не заменяйте рабочий журнал.",
    "Совпадают счета, операции, долги, капитал, цели, фотографии и настройки.",
  ],
] as const;
const states = ["PASS", "PARTIAL", "FAIL", "NOT TESTED"] as const;
type Check = {
  kind: "acceptance-v1";
  n: number;
  status: (typeof states)[number];
  actual: string;
  issue: string;
  shot?: string;
  build: string;
  time: string;
};
type Props = { keys: Keys; device: string; hidden: boolean };
const connect = () =>
  openDB("capital-beta-acceptance-v1", 1, {
    upgrade(db) {
      db.createObjectStore("tests");
    },
  });
const key = (b: Box) => [b.vault, b.date, b.change].join("|");
const build = __BUILD__.version + " · " + __BUILD__.sha.slice(0, 8);
async function history(keys: Keys, device: string) {
  const marker = await keys.save({ kind: "mobile-context" }, 1, device);
  const db = await connect();
  try {
    const p = marker.vault + "|";
    const ids = (
      await db.getAllKeys("tests", IDBKeyRange.bound(p, p + "\uffff"))
    ).reverse();
    const records: Check[] = [];
    for (const id of ids) {
      const packet = await db.get("tests", id);
      if (!packet || key(packet) !== id || packet.refs || packet.chunks)
        throw Error();
      const c: Check = await keys.open({
        ...packet,
        master: marker.master,
        rescue: marker.rescue,
      });
      if (
        c.kind !== "acceptance-v1" ||
        !Number.isInteger(c.n) ||
        !cases[c.n] ||
        !states.includes(c.status)
      )
        throw Error();
      records.push(c);
    }
    await keys.verify(marker);
    return records;
  } finally {
    db.close();
  }
}
function exportChecks(log: Check[]) {
  const rows = cases.map(([topic], n) => {
    const entry = log.find((r) => r.n === n && r.build === build);
    return { test: n + 1, topic, status: entry?.status || "NOT TESTED" };
  });
  const url = URL.createObjectURL(
    new Blob([JSON.stringify({ build, checks: rows }, null, 2)], {
      type: "application/json",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "PersonalBeta-iPhone.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function PickerCheck() {
  const events = useSyncExternalStore(observeTrace, snapshotTrace);
  return (
    <details open={events !== null || undefined} style={{ marginBlock: 12 }}>
      <summary style={{ minHeight: 44 }}>Диагностика выбора фото и возврата</summary>
      <p>
        Включите проверку, откройте выбор фото в цели, выберите снимок или
        отмените выбор и вернитесь сюда. Видны только последние 20 событий и
        время от начала проверки. Содержимое и имена файлов не записываются.
        Проверка не входит в экспорт и очищается через 5 минут, при блокировке
        или перезапуске.
      </p>
      <button type="button" className="link" onClick={events ? stopTrace : startTrace}>
        {events ? "Выключить и очистить" : "Включить на 5 минут"}
      </button>
      {events && (
        <ol aria-label="События возврата">
          {events.map(({ label, ms }, i) => <li key={i}>{ms} мс · {label}</li>)}
        </ol>
      )}
    </details>
  );
}

export function MobileAcceptance({ keys, device, hidden }: Props) {
  const [log, update] = useState<Check[]>([]),
    [busy, wait] = useState(true),
    [error, alert] = useState(""),
    [version, refresh] = useState<number[]>(cases.map(() => 0));
  useEffect(() => {
    let active = true;
    history(keys, device)
      .then((list) => {
        if (active) {
          update(list);
          wait(false);
        }
      })
      .catch(() => {
        if (active)
          alert(
            "Не удалось открыть журнал испытаний. Заблокируйте приложение и повторите вход.",
          );
      });
    return () => {
      active = false;
    };
  }, [keys, device]);
  const recent = cases.map(
    (_, n) =>
      log.find((c) => c.n === n && c.build === build)?.status || "NOT TESTED",
  );
  return (
    <article>
      <h2>
        <ClipboardCheck size={21} /> Приёмка на iPhone
      </h2>
      <p>
        {build} · Выполнено {recent.filter((t) => t !== "NOT TESTED").length} из{" "}
        {cases.length}
      </p>
      <p>
        Проверяйте на учебных данных. Текст и снимки шифруются на этом
        устройстве. В выгрузку входят только версия, названия проверок и их
        статусы для этой сборки.
      </p>
      {error && <p role="alert">{error}</p>}
      <button
        type="button"
        className="link"
        disabled={busy}
        onClick={() => exportChecks(log)}
      >
        <Download size={18} /> Экспорт статусов
      </button>
      <PickerCheck />
      {hidden ? (
        <p>Для журнала включите показ сумм.</p>
      ) : (
        cases.map(([title, action, expect], n) => (
          <details
            key={n}
            style={{ paddingBlock: 10, borderBottom: "1px solid #8094af45" }}
          >
            <summary style={{ minHeight: 44 }}>
              {n + 1}. {title} <small>{recent[n]}</small>
            </summary>
            <p>{action}</p>
            <strong>Ожидаемый результат</strong>
            <p>{expect}</p>
            <form
              key={version[n] + "-" + n}
              onSubmit={async (e) => {
                e.preventDefault();
                if (busy) return;
                const form = e.currentTarget,
                  data = new FormData(form),
                  file = data.get("shot");
                wait(true);
                alert("");
                try {
                  const status = String(data.get("status")) as Check["status"];
                  if (!states.includes(status)) throw Error();
                  const shot =
                    file instanceof File && file.size
                      ? await imageData(file)
                      : undefined;
                  const result: Check = {
                    kind: "acceptance-v1",
                    n,
                    status,
                    actual: String(data.get("actual")),
                    issue: String(data.get("issue")),
                    shot,
                    build,
                    time: new Date().toISOString(),
                  };
                  const packet = await keys.save(result, 1, device);
                  if (packet.refs || packet.chunks) throw Error();
                  const db = await connect();
                  try {
                    await keys.verify(packet);
                    await db.add(
                      "tests",
                      { ...packet, master: null, rescue: null },
                      key(packet),
                    );
                  } finally {
                    db.close();
                  }
                  update((l) => [result, ...l]);
                  form.reset();
                  refresh((v) => v.map((x, i) => (i === n ? x + 1 : x)));
                } catch {
                  alert(
                    "Запись не сохранена. Проверьте место и размер снимка. Повторите без вложения.",
                  );
                } finally {
                  wait(false);
                }
              }}
            >
              <label>
                Статус
                <select name="status" defaultValue={recent[n]}>
                  {states.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label>
                Фактический результат
                <textarea name="actual" maxLength={1500} />
              </label>
              <label>
                Описание проблемы
                <textarea name="issue" maxLength={1500} />
              </label>
              <label>
                Снимок без личных данных
                <input type="file" name="shot" accept="image/*" />
              </label>
              <button className="primary" disabled={busy}>
                Записать результат
              </button>
            </form>
            <h3>Журнал испытаний</h3>
            {log
              .filter((c) => c.n === n)
              .map((c, i) => (
                <div key={i} style={{ overflowWrap: "anywhere" }}>
                  <strong>
                    {c.status} · {c.build}
                  </strong>
                  <small>{new Date(c.time).toLocaleString("ru-RU")}</small>
                  <p>{c.actual}</p>
                  <p>{c.issue}</p>
                  {photoURL(c.shot) && (
                    <img
                      loading="lazy"
                      src={c.shot}
                      style={{ maxWidth: "100%" }}
                      alt="Снимок проверки"
                    />
                  )}
                </div>
              ))}
          </details>
        ))
      )}
    </article>
  );
}
