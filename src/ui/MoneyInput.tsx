import {
  useLayoutEffect,
  useRef,
  type InputHTMLAttributes,
  type FormEvent,
} from "react";
import { decimal, parseMoney } from "../core/ledger";

// This adapter is for editable rouble amounts only. Quantities, rates, input
// documents and the journal parser use their original precision and grammar.
const grouped = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d{0,2})?$/;
const spaced = /^[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:[,.]\d{0,2})?$/;
const digits = /^\d{0,14}(?:,\d{0,2})?$/;
function read(text: string, signed = false): string {
  const clean = text.trim().replace(/(\d)\s*₽$/, "$1");
  if (signed && /^[-−]/.test(clean)) return "-" + read(clean.slice(1));
  if (grouped.test(clean)) return clean.replaceAll(".", "");
  return (spaced.test(clean) ? clean.replace(/\s/g, "") : clean).replace(
    ".",
    ",",
  );
}
export function readRubleInput(text: string, signed = false) {
  const raw = read(text, signed);
  return signed && raw.startsWith("-")
    ? -parseMoney(raw.slice(1))
    : parseMoney(raw);
}
export function groupRubles(value: string) {
  const [whole, fraction] = value.split(",");
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") +
    (fraction === undefined ? "" : "," + fraction)
  );
}

export function editRubles(
  before: string,
  start: number,
  end: number,
  data: string,
  kind: string,
  signed = false,
) {
  const pos = (i: number) => before.slice(0, i).replaceAll(".", "").length;
  let left = pos(start),
    right = pos(end);
  const old = before.replaceAll(".", "");
  if (start === end && kind === "deleteContentBackward")
    left = Math.max(0, left - 1);
  if (start === end && kind === "deleteContentForward") right++;
  const inserted = read(data, signed);
  // Deleting a decimal mark alone must never turn kopecks into roubles.
  const keepComma =
    old.slice(left, right).includes(",") &&
    right < old.length &&
    !inserted.includes(",");
  const part = old.slice(0, left) + inserted;
  const draft = part + (keepComma ? "," : "") + old.slice(right);
  const raw = draft.replace(/^(-?)0+(?=\d)/, "$1");
  if (!digits.test(signed ? raw.replace(/^-/, "") : raw)) return;
  const value = groupRubles(raw);
  let caret = 0,
    count = 0;
  while (
    count < part.length - (draft.length - raw.length) &&
    caret < value.length
  ) {
    if (value[caret++] !== ".") count++;
  }
  return { value, caret };
}

type Props = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "type" | "onInput" | "onChange" | "defaultValue"
> & { allowNegative?: boolean };
type Controlled = {
  value: string;
  onValue: (raw: string, valid: boolean) => void;
};
export function MoneyInput({ value, ...props }: Props & { value?: number }) {
  return <Editor {...props} initial={value == null ? "" : decimal(value)} />;
}
// Controlled calculators receive an ungrouped decimal string. Never send
// stale or numerically valid data when the visible draft is ambiguous.
export function RubleField({ value, onValue, ...props }: Props & Controlled) {
  return <Editor {...props} initial={value} controlled={{ value, onValue }} />;
}
const invalidPrefix = "invalid:";
function display(raw: string) {
  if (raw.startsWith(invalidPrefix)) return raw.slice(invalidPrefix.length);
  const normalized = raw.replace(".", ",");
  return digits.test(normalized.replace(/^-/, ""))
    ? groupRubles(normalized)
    : raw;
}
function Editor({
  initial,
  controlled,
  allowNegative = false,
  ...props
}: Props & { initial: string; controlled?: Controlled }) {
  const emitted = useRef(initial);
  const field = useRef<HTMLInputElement>(null);
  const last = useRef("");
  const before = useRef<{ value: string; start: number; end: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const input = field.current!;
    last.current = input.value;
    const record = () => {
      before.current = {
        value: input.value,
        start: input.selectionStart ?? 0,
        end: input.selectionEnd ?? 0,
      };
    };
    // React's synthetic beforeInput may omit delete and paste on touch keyboards.
    input.addEventListener("beforeinput", record);
    return () => input.removeEventListener("beforeinput", record);
  }, []);
  useLayoutEffect(() => {
    if (!controlled || controlled.value === emitted.current) return;
    const input = field.current!;
    emitted.current = controlled.value;
    input.value = last.current = display(controlled.value);
    const bad = controlled.value.startsWith(invalidPrefix);
    input.setCustomValidity(bad ? "Проверьте сумму" : "");
    if (bad) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
    before.current = null;
  }, [controlled?.value]);
  const emit = (value: string, valid: boolean) => {
    if (!controlled) return;
    emitted.current = valid ? value.replaceAll(".", "") : invalidPrefix + value;
    controlled.onValue(emitted.current, valid);
  };
  const formatted = (value: string) => {
    const unsigned = allowNegative ? value.replace(/^-/, "") : value;
    return grouped.test(unsigned) || digits.test(unsigned);
  };
  const change = (event: FormEvent<HTMLInputElement>) => {
    const input = event.currentTarget,
      native = event.nativeEvent as InputEvent;
    let prev = before.current;
    before.current = null;
    if (native.isComposing) return;
    // Some replacement commands (including insertText) skip beforeinput.
    // Infer the replaced span from the caret and unchanged suffix. A grouping
    // point left in the prefix must not become a decimal separator.
    if (!prev && last.current && input.selectionStart != null) {
      const old = last.current,
        cursor = input.selectionStart;
      const end = old.length - (input.value.length - cursor);
      const start = cursor - (native.data?.length ?? 0);
      if (
        start >= 0 &&
        end >= start &&
        old.slice(0, start) === input.value.slice(0, start) &&
        old.slice(end) === input.value.slice(cursor)
      ) {
        prev = { value: old, start, end };
      } else if (
        old.includes(".") &&
        input.value.includes(".") &&
        !formatted(input.value)
      ) {
        // An unknown edit with an ambiguous point requires explicit correction.
        input.setCustomValidity("Проверьте разделители суммы");
        input.setAttribute("aria-invalid", "true");
        last.current = input.value;
        emit(input.value, false);
        return;
      }
    }
    // Drag, cut and platform-specific range deletions need the same
    // decimal protection as the Backspace and Delete keys.
    const remove =
      native.inputType?.startsWith("delete") ||
      (prev &&
        prev.start !== prev.end &&
        input.value ===
          prev.value.slice(0, prev.start) + prev.value.slice(prev.end));
    const insert = native.inputType?.startsWith("insert");
    const ambiguousRemoval =
      !input.value.includes(",") &&
      /,\d/.test(last.current) &&
      (!prev || prev.end !== prev.value.length) &&
      !(prev && (insert || remove) && formatted(prev.value));
    // Preserve native insertion even for browsers which omit InputEvent.data.
    const add =
      prev && insert
        ? input.value.slice(
            prev.start,
            input.value.length - (prev.value.length - prev.end),
          )
        : "";
    const result = ambiguousRemoval
      ? undefined
      : !prev || (prev.start === 0 && prev.end === prev.value.length)
        ? editRubles("", 0, 0, input.value, "insertText", allowNegative)
        : (remove || insert) && formatted(prev.value)
          ? editRubles(
              prev.value,
              prev.start,
              prev.end,
              add,
              native.inputType,
              allowNegative,
            )
          : !input.value.includes(".") &&
            editRubles("", 0, 0, input.value, "insertText", allowNegative);
    if (!result) {
      last.current = input.value;
      input.setAttribute("aria-invalid", "true");
      input.setCustomValidity(
        "Проверьте разряды и дробную часть суммы. Пример — 1.234,56",
      );
      emit(input.value, false);
      return;
    }
    input.removeAttribute("aria-invalid");
    input.setCustomValidity("");
    last.current = result.value;
    input.value = result.value;
    input.setSelectionRange(result.caret, result.caret);
    emit(result.value, true);
  };
  return (
    <input
      ref={field}
      data-rubles=""
      inputMode="decimal"
      autoComplete="off"
      placeholder="0,00"
      {...props}
      defaultValue={display(initial)}
      onInvalid={(event) =>
        event.currentTarget.closest("details")?.setAttribute("open", "")
      }
      onFocus={(event) => {
        props.onFocus?.(event);
        last.current = event.currentTarget.value;
        if (/^0(?:,00)?$/.test(event.currentTarget.value))
          event.currentTarget.select();
      }}
      onInput={change}
    />
  );
}
