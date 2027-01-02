#!/usr/bin/env node
// Source-only check. No app startup, credentials, data, network or build output.
import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const src = join(root, "src");
const docs = join(root, "docs/signature058/MONEY.md");
const files = readdirSync(src, { recursive: true })
  .map((f) => f.split(sep).join("/"))
  .filter((f) => /\.tsx$/.test(f) && !/\.(?:test|spec)\.tsx$/.test(f))
  .sort();
const items = [];
const controls = new Map();
const wrappers = new Set();
const raw = [];
const exceptions = [];
let keys;
const compact = (node) => node?.getText().replace(/\s+/g, "") ?? "";
function visit(node, each) {
  each(node);
  ts.forEachChild(node, (child) => visit(child, each));
}
function ancestor(node, match) {
  for (let n = node.parent; n; n = n.parent) if (match(n)) return n;
}
function literal(n) {
  assert(
    n && ts.isStringLiteralLike(n),
    "Unrecognised dynamic key: " + compact(n),
  );
  return n.text;
}
function labels(n) {
  if (ts.isConditionalExpression(n))
    return [...labels(n.whenTrue), ...labels(n.whenFalse)];
  return [literal(n)];
}
function array(n) {
  while (ts.isAsExpression(n) || ts.isParenthesizedExpression(n))
    n = n.expression;
  assert(ts.isArrayLiteralExpression(n), "Expected field array: " + compact(n));
  return n.elements;
}
function attr(n, key) {
  const prop = n.attributes.properties.find(
    (p) => ts.isJsxAttribute(p) && p.name.text === key,
  );
  const x = prop?.initializer;
  return x && ts.isJsxExpression(x) ? x.expression : x;
}
function text(n) {
  return n && ts.isStringLiteralLike(n) ? n.text : compact(n);
}
function row(f, node, owner, tag, key) {
  assert(key, "Missing binding: " + f + " " + owner + " " + tag);
  return {
    file: f,
    line:
      node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line +
      1,
    owner,
    tag,
    key,
  };
}

// Discover the dynamic Capture set first. No execution of the parsed files.
for (const f of [
  "capture/CaptureAmount.tsx",
  ...files.filter((x) => x !== "capture/CaptureAmount.tsx"),
]) {
  const body = readFileSync(join(src, f), "utf8");
  if (
    !/<(?:input|textarea|MoneyInput|RubleField|CaptureAmount|Field)\b|\bcash\s*\(/.test(
      body,
    )
  )
    continue;
  const tree = ts.createSourceFile(
    f,
    body,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  assert(!tree.parseDiagnostics.length, "Invalid TSX: " + f);
  const variables = new Map();
  visit(tree, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name))
      variables.set(n.name.text, n.initializer);
  });
  const values = (name) => array(variables.get(name)).map(literal);
  const stripped = compact(tree);
  const guard = (fragment) =>
    assert(
      stripped.includes(fragment),
      "Recheck " + f + " branch: " + fragment,
    );
  if (f === "capture/CaptureAmount.tsx") {
    keys = array(variables.get("moneyKeys").arguments[0]).map(literal);
    guard("moneyKeys.has(key)");
    guard("allowNegative={negative}");
    guard('["price","averageCost"].includes(key)');
  }
  if (f === "capture/Capture.tsx") {
    guard("isCashField(key,r.fields[key])");
    // All dynamic field names, including non-cash and read-only ones, need
    // review. A new amount must not silently enter the default text branch.
    const all = variables.get("labels").properties.map((p) => p.name.text);
    for (const key of keys)
      assert(all.includes(key), "Unknown Capture key " + key);
    exceptions.push(["Capture.labels", all.filter((k) => !keys.includes(k))]);
  }
  if (f === "ui/Finance.tsx") {
    guard('if(name!=="rate")');
    exceptions.push([
      "Finance.entryFields",
      variables.get("entryFields").properties.map((p) => p.name.text),
    ]);
  }
  if (f === "ui/Contract.tsx") guard('if(type==="money")');
  if (f === "signature/Decisions.tsx") guard('if(label.includes("₽"))');
  if (f === "ui/MoneyInput.tsx") {
    guard("data-rubles");
    guard('inputMode="decimal"');
  }
  visit(tree, (n) => {
    const jsx = ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n);
    const call = ts.isCallExpression(n) && ts.isIdentifier(n.expression);
    if (!jsx && !call) return;
    const tag = jsx ? n.tagName.getText() : n.expression.text;
    const owner = ancestor(n, ts.isFunctionDeclaration)?.name?.text ?? "module";
    const source = (name, kind = tag) => row(f, n, owner, kind, name);
    const add = (name, kind) => items.push(source(name, kind));
    if (call) {
      if (f === "ui/Finance.tsx" && tag === "field")
        raw.push(source(literal(n.arguments[1]), "field()"));
      if (f === "ui/Calculators.tsx" && tag === "rate")
        raw.push(source(compact(n.arguments[1]), "rate()"));
      if (f === "ui/Finance.tsx" && tag === "cash") {
        const name = literal(n.arguments[1]);
        if (name === "rate") raw.push(source(name, "cash(%)"));
        else add(name, "cash→MoneyInput");
      }
      if (f === "ui/Calculators.tsx" && tag === "cash")
        add(compact(n.arguments[1]), "cash→RubleField");
      return;
    }
    const binding = text(attr(n, "name")) || text(attr(n, "value"));
    if (tag === "input" || tag === "textarea") {
      const type = text(attr(n, "type")) || "text";
      const token =
        binding ||
        text(attr(n, "aria-label")) ||
        text(attr(n, "defaultValue")) ||
        "-";
      const kind =
        tag === "textarea" ? "textarea" : type.length > 18 ? "dynamic" : type;
      const mode = text(attr(n, "inputMode"));
      raw.push(
        source(
          token +
            (mode ? " [" + (mode.length > 15 ? "dynamic" : mode) + "]" : ""),
          kind,
        ),
      );
      return;
    }
    if (tag === "Field" && f === "signature/Decisions.tsx") {
      const arg = attr(n, "label");
      const choices =
        ts.isIdentifier(arg) && arg.text === "label"
          ? values("labels")
          : labels(arg);
      for (const label of choices) {
        if (label.includes("₽")) add(label, "Field→RubleField");
        else raw.push(source(label, "Field(other)"));
      }
      return;
    }
    if (tag === "CaptureAmount") {
      add(text(attr(n, "initial")), "CaptureAmount→RubleField");
      return;
    }
    if (!["MoneyInput", "RubleField"].includes(tag)) return;
    controls.set(tag, (controls.get(tag) ?? 0) + 1);
    const point = f + "/" + owner + "/" + tag;
    if (
      [
        "ui/Finance.tsx/cash/MoneyInput",
        "ui/Calculators.tsx/cash/RubleField",
        "signature/Decisions.tsx/Field/RubleField",
        "capture/CaptureAmount.tsx/CaptureAmount/RubleField",
      ].includes(point)
    ) {
      wrappers.add(point);
      return;
    }
    if (f === "ui/Contract.tsx" && binding === "key") {
      for (const field of array(variables.get("fields"))) {
        const [key, , type] = array(field).map(literal);
        if (type === "money") add(key);
        else raw.push(source(key, "contract(" + type + ")"));
      }
    } else if (f === "ui/EventCalendar.tsx" && binding === "key") {
      for (const key of values("charges")) add(key);
    } else if (
      f === "capture/Capture.tsx" &&
      binding.startsWith("r.fields[key]")
    ) {
      for (const key of keys) add(key);
    } else if (f === "ui/Plan.tsx" && binding === "values[i]") {
      const conditional = ancestor(n, ts.isConditionalExpression);
      const mapped = ancestor(n, ts.isCallExpression);
      const options = array(mapped.expression.expression).map(literal);
      const indexes = options.flatMap((name, i) =>
        name.includes("₽") ? [i] : [],
      );
      assert.equal(
        compact(conditional.condition),
        indexes.map((i) => "i===" + i).join("||"),
        "Review Plan amount branches",
      );
      for (const i of indexes) add("values[" + i + "]");
    } else add(binding);
  });
}
assert.equal(wrappers.size, 4, "Missing shared money editor call");
const native = raw.filter((x) => !x.tag.includes("("));
const checked = new Set();
for (const entry of items) {
  const token = JSON.stringify([entry.file, entry.owner, entry.tag, entry.key]);
  assert(!checked.has(token), "Duplicate binding " + token);
  checked.add(token);
}

function groups(records, select) {
  const map = new Map();
  for (const entry of records) {
    const key = select(entry);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  }
  return [...map.entries()];
}
function codes(list) {
  return list.map((x) => "`" + x.replaceAll("|", "\\|") + "`").join(", ");
}
const counts = [...controls.entries()]
  .map(([key, n]) => n + " " + key)
  .join(", ");
const summary =
  items.length +
  " денежных параметров в " +
  new Set(items.map((x) => x.file)).size +
  " файлах форм. В JSX найдено " +
  counts +
  " и " +
  native.length +
  " нативных полей ввода.";
const lines = [
  summary,
  "",
  "| Файл в src | Форма | Через какой компонент | Полей | Имена и привязки |",
  "|---|---|---|---:|---|",
];
for (const [, group] of groups(items, (x) =>
  [x.file, x.owner, x.tag].join("/"),
)) {
  const { file, owner, tag } = group[0];
  lines.push(
    "| " +
      file +
      " | " +
      owner +
      " | " +
      tag +
      " | " +
      group.length +
      " | " +
      codes(group.map((x) => x.key)) +
      " |",
  );
}
lines.push(
  "",
  "### Проверенные ветви выбора полей",
  "",
  "| Источник | Варианты |",
  "|---|---|",
);
for (const [kind, values] of exceptions)
  lines.push("| " + kind + " | " + codes(values) + " |");
lines.push(
  "",
  "### Нативные элементы и дополнительные вызовы",
  "",
  "| Файл в src | input и textarea | Текст, числа и динамические поля для проверки |",
  "|---|---:|---|",
);
for (const [file, group] of groups(raw, (x) => x.file)) {
  const review = group.filter(
    (x) =>
      ![
        "date",
        "month",
        "checkbox",
        "file",
        "password",
        "hidden",
        "range",
        "search",
        "color",
      ].includes(x.tag),
  );
  lines.push(
    "| " +
      file +
      " | " +
      group.filter((x) => !x.tag.includes("(")).length +
      " | " +
      (codes(review.map((x) => x.tag + "." + x.key)) || "—") +
      " |",
  );
}
const table = lines.join("\n");
const mode = process.argv[2] ?? "--check";
if (mode === "--table") console.log(table);
else if (mode === "--list") {
  console.log("class\tfile\tline\tform\tcomponent\tkey");
  for (const [kind, list] of [
    ["money", items],
    ["review", raw],
  ])
    for (const x of list)
      console.log([kind, x.file, x.line, x.owner, x.tag, x.key].join("\t"));
} else {
  assert.equal(
    mode,
    "--check",
    "Usage: node scripts/money-inventory.mjs [--check|--list|--table]",
  );
  const snapshot = /<!-- money:start -->([\s\S]*?)<!-- money:end -->/
    .exec(readFileSync(docs, "utf8").replaceAll("\r\n", "\n"))?.[1]
    .trim();
  if (snapshot !== table) {
    const prior = (snapshot ?? "").split("\n");
    console.error(
      "Список полей изменился. Проверьте формы и сверьте вывод --table с MONEY.md.",
    );
    for (const x of prior.filter((line) => !lines.includes(line)))
      console.error("- " + x);
    for (const x of lines.filter((line) => !prior.includes(line)))
      console.error("+ " + x);
    process.exitCode = 1;
  } else console.log("OK. " + summary);
}
