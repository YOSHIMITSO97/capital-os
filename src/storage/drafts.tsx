import { groupRubles } from "../ui/MoneyInput";
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { openDB } from "idb";
import { type Keys, type Box, id } from "./cipher";
import { sanitizeCapture } from "../capture/parseCapture";
import "./drafts.css";

// Local work in progress belongs to the current vault. It is never a journal,
// a financial operation or a sync job. No independent password wrappers.
type Record55 = {
  kind: "local-edit-v1";
  section: string;
  parent: string;
  base: string;
  time: number;
  y: number;
  parts: Record<string, unknown>;
};
type Packet = { nonce: string; pages: Omit<Box, "master" | "rescue">[] };
type Work = { key: string; nonce?: string; data: Record55 };
const prefix = (b: Box) => "local-edit-v1/" + b.vault + "/";
const db = () => openDB("capital-personal", 4);
const readAll = async (keys: Keys, b: Box) => {
  const conn = await db();
  try {
    const tx = conn.transaction("sealed"),
      s = tx.objectStore("sealed"),
      p = prefix(b);
    const ids = await s.getAllKeys(IDBKeyRange.bound(p, p + "\uffff"));
    const list = await Promise.all(
      ids.map(async (key) => ({
        key: String(key),
        packet: (await s.get(key)) as Packet,
      })),
    );
    const works: Work[] = [];
    let damaged = false;
    for (const { key, packet } of list) {
      try {
        if (!packet || !packet.pages?.length || packet.pages.length > 96)
          throw Error();
        let text = "";
        for (const [i, page] of packet.pages.entries()) {
          if (page.refs || page.chunks || page.vault !== b.vault) throw Error();
          const part = await keys.open({
            ...page,
            master: b.master,
            rescue: b.rescue,
          });
          if (
            part.kind !== "edit-part" ||
            part.key !== key ||
            part.nonce !== packet.nonce ||
            part.i !== i ||
            part.n !== packet.pages.length ||
            typeof part.text !== "string"
          )
            throw Error();
          text += part.text;
        }
        const data: Record55 = JSON.parse(text);
        if (
          data.kind !== "local-edit-v1" ||
          typeof data.section !== "string" ||
          !data.parts ||
          !Number.isFinite(data.time)
        )
          throw Error();
        works.push({ key, nonce: packet.nonce, data });
      } catch {
        damaged = true;
      }
    }
    return { works: works.sort((a, b) => b.data.time - a.data.time), damaged };
  } finally {
    conn.close();
  }
};
async function encode(
  keys: Keys,
  device: string,
  key: string,
  data: Record55,
): Promise<Packet> {
  const text = JSON.stringify(data),
    nonce = id(),
    n = Math.ceil(text.length / 64000);
  if (n > 96) throw Error();
  const pages = [];
  for (let i = 0; i < n; i++) {
    // Keep the original order of authenticated header properties. Never
    // persist a second copy of either password or recovery wrapper.
    const box = await keys.save(
      {
        kind: "edit-part",
        key,
        nonce,
        n,
        i,
        text: text.slice(i * 64000, (i + 1) * 64000),
      },
      1,
      device,
      "local-edit",
    );
    pages.push({ ...box, master: null, rescue: null });
  }
  return { nonce, pages };
}
// Local compare-and-swap prevents a second tab or late callback from
// replacing a newer edit. All pages are published as a single transaction.
async function replace(work: Work, packet?: Packet) {
  const conn = await db();
  try {
    const tx = conn.transaction("sealed", "readwrite");
    const old: Packet | undefined = await tx.store.get(work.key);
    if (old?.nonce !== work.nonce) throw Error();
    if (packet) await tx.store.put(packet, work.key);
    else await tx.store.delete(work.key);
    await tx.done;
    work.nonce = packet?.nonce;
  } finally {
    conn.close();
  }
}
type Manager = {
  initial: Record<string, unknown>;
  put: (part: string, value: unknown) => void;
  clear: (part: string) => void;
};
const context = createContext<Manager | null>(null);
export function useDraft<T>(part: string) {
  const m = useContext(context);
  const updateDraft = useCallback((value: T) => m?.put(part, value), [part, m]);
  const clearDraft = useCallback(() => m?.clear(part), [part, m]);
  return {
    initial: m?.initial[part] as T | undefined,
    updateDraft,
    clearDraft,
  };
}
type Props = {
  children: ReactNode;
  keys: Keys;
  box: Box;
  device: string;
  section: string;
  parent: string;
  hidden: boolean;
  resume: (section: string, parent: string) => void;
};
export function DraftProvider({
  children,
  keys,
  box,
  device,
  section,
  parent,
  hidden,
  resume,
}: Props) {
  const [available, set] = useState<Work[]>([]);
  const [selected, select] = useState<Work>();
  const [dismissed, hide] = useState(false);
  const [error, warn] = useState(false);
  const alive = useRef(false);
  const current = useRef(box);
  current.current = box;
  useEffect(() => {
    let stop = false;
    alive.current = true;
    readAll(keys, current.current)
      .then((list) => {
        if (!stop) {
          set(list.works);
          if (list.damaged) warn(true);
        }
      })
      .catch(() => {
        if (!stop) warn(true);
      });
    return () => {
      stop = true;
      alive.current = false;
    };
  }, [keys]);
  const manager = useMemo<Manager>(() => {
    const restored = selected?.data.section === section ? selected : undefined;
    const initial = { ...restored?.data.parts } as Record<string, unknown>;
    const work: Work = restored
      ? { ...restored, data: { ...restored.data, parts: { ...initial } } }
      : {
          key: prefix(current.current) + id(),
          data: {
            kind: "local-edit-v1",
            section,
            parent,
            parts: {},
            time: 0,
            y: 0,
            base: current.current.change,
          },
        };
    let counter = 0,
      tail = Promise.resolve();
    function store() {
      const generation = ++counter;
      const packet = Object.keys(work.data.parts).length
        ? encode(keys, device, work.key, work.data)
        : Promise.resolve(undefined);
      // Begin sealing immediately, even when another device write is pending.
      packet.catch(() => {});
      tail = tail
        .then(async () => {
          const result = await packet;
          if (generation !== counter) return;
          await replace(work, result);
          if (alive.current) warn(false);
        })
        .catch(() => {
          if (alive.current) warn(true);
        });
    }
    return {
      initial,
      put(part, value) {
        if (!value) return;
        work.data = {
          ...work.data,
          base: current.current.change,
          time: Date.now(),
          y: window.scrollY,
          parts: { ...work.data.parts, [part]: value },
        };
        store();
      },
      clear(part) {
        if (!(part in work.data.parts)) return;
        delete work.data.parts[part];
        delete initial[part];
        store();
      },
    };
  }, [section, selected, keys, device]);
  useLayoutEffect(() => {
    if (selected && section !== selected.data.section) select(undefined);
  }, [section, selected]);
  const pick = available[0];
  const show = pick && !hidden && section === "Главная";
  const restore = () => {
    set(available.slice(1));
    select(pick);
    resume(pick.data.section, pick.data.parent);
    requestAnimationFrame(() => window.scrollTo(0, pick.data.y));
  };
  return (
    <context.Provider value={manager}>
      <Fragment key={selected?.key || "current"}>{children}</Fragment>
      {error && (
        <div role="alert" className="draft55">
          Не удалось сохранить или прочитать черновик. Не закрывайте форму.
          Проверьте свободное место и другие вкладки.{" "}
          <button onClick={() => warn(false)}>Понятно</button>
        </div>
      )}
      {!error && show && (
        <aside
          aria-label="Незавершённый ввод"
          className={"draft55" + (dismissed ? " mini55" : "")}
        >
          {dismissed ? (
            <button onClick={() => hide(false)}>
              Черновики · {available.length}
            </button>
          ) : (
            <>
              <b>Продолжить ввод?</b>
              <p>
                {pick.data.section === "Capture"
                  ? "CAPITAL Capture"
                  : pick.data.section}{" "}
                ·{" "}
                {new Date(pick.data.time).toLocaleString("ru-RU", {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </p>
              {pick.data.base !== box.change && (
                <p>Журнал изменился. Перед сохранением сверьте данные.</p>
              )}
              <div>
                <button onClick={restore}>Продолжить</button>
                <button onClick={() => hide(true)}>Позже</button>
                <button
                  onClick={() => {
                    if (
                      confirm(
                        "Удалить этот черновик с устройства? Записи журнала сохранятся.",
                      )
                    )
                      void replace(pick)
                        .then(() => set(available.slice(1)))
                        .catch(() => warn(true));
                  }}
                >
                  Удалить
                </button>
              </div>
            </>
          )}
        </aside>
      )}
    </context.Provider>
  );
}

type Fields = Record<string, string | boolean>;
export type FormDraft<T> = {
  meta: T;
  fields: Fields;
  open: number[];
  invalidRubles?: string[];
};
function controls(form: HTMLFormElement) {
  return Array.from(
    form.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >("input[name],select[name],textarea[name]"),
  ).filter(
    (n) =>
      !["file", "password", "hidden"].includes(n.type) &&
      !/(password|secret|cvv|pin|token|key|seed|phrase|otp)/i.test(n.name),
  );
}
export function useFormDraft<T>(part: string) {
  const { initial, updateDraft, clearDraft } = useDraft<FormDraft<T>>(part);
  const restored = useRef(false);
  const attach = useCallback(
    (form: HTMLFormElement | null) => {
      if (!form || !initial || restored.current) return;
      restored.current = true;
      for (const node of controls(form)) {
        const v = initial.fields[node.name];
        if (node instanceof HTMLInputElement && node.type === "checkbox")
          node.checked = v === true;
        else if (typeof v === "string") {
          // Drafts store plain decimals, including legacy ones with a point.
          if (node.hasAttribute("data-rubles")) {
            if (
              !initial.invalidRubles?.includes(node.name) &&
              /^\d{0,14}([,.]\d{0,2})?$/.test(v)
            ) {
              node.value = groupRubles(v.replace(".", ","));
            } else {
              node.value = v;
              node.setCustomValidity("Проверьте сумму в черновике");
              node.setAttribute("aria-invalid", "true");
            }
          } else node.value = v;
        }
      }
      form
        .querySelectorAll("details")
        .forEach((el, i) => (el.open = initial.open.includes(i)));
    },
    [initial],
  );
  const record = (form: HTMLFormElement, meta: T) => {
    const fields: Fields = Object.create(null);
    // An ambiguous grouped edit such as "1.20" must never be treated as
    // a valid legacy decimal merely because the user reopened the draft.
    const invalidRubles: string[] = [];
    for (const node of controls(form)) {
      const rubles = node.hasAttribute("data-rubles");
      if (rubles && node.validity.customError) invalidRubles.push(node.name);
      fields[node.name] =
        node instanceof HTMLInputElement && node.type === "checkbox"
          ? node.checked
          : sanitizeCapture(
              rubles && !node.validity.customError
                ? node.value.replaceAll(".", "")
                : node.value,
            );
    }
    const open = Array.from(form.querySelectorAll("details")).flatMap(
      (el, i) => (el.open ? [i] : []),
    );
    updateDraft({ fields, meta, open, invalidRubles });
  };
  return { initial, attach, record, clearDraft };
}
