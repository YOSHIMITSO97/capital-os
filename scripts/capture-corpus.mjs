// Synthetic, deterministic device fixture. Nothing is imported by the application.
// node scripts/capture-corpus.mjs /tmp/capture-30.zip
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { strToU8, zipSync } from "fflate";

// Day of November 2025, description, signed kopecks. Only #01 is an opening
// balance. Other documents represent distinct posted transactions.
const records = [
  ["Счёт Пример", 5000000],
  ["Овощи", -23672],
  ["Премия", 1234567],
  ["Кофе; выпечка", -19800],
  ['Фестиваль "Парус"', -127050],
  ["Тренажёрный зал", -175000],
  ["Обувь", -421092],
  ["Гонорар", 615020],
  ["Вода", -15714],
  ["Билеты в музей", -76000],
  ["Подарок", 321000],
  ["Ремонт велосипеда", -189900],
  ["Связь", -52038],
  ["Доставка", -34701],
  ["Гостиница", -670040],
  ["Пособие", 810022],
  ["Проезд", -85000],
  ["Дивиденды", 127035],
  ["Бензин", -126410],
  ["Обед", -72400],
  ["Купон", 49905],
  ["Такси", -41970],
  ["Канцелярия", -75250],
  ["Мебель", -1212046],
  ["Лекция", 846250],
  ["Бассейн", -135030],
  ["Rail ticket", -238037],
  ["Design fee", 987012],
  ["Gym training", -175401],
  ["Fruit market", -106379],
];
const zip = (files) =>
  zipSync(files, { mtime: new Date(2025, 10, 30, 12), level: 6 });
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Single sheet, inline strings and no formulas, external links or macros.
function workbook(rows) {
  const ns = "http://schemas.openxmlformats.org/";
  const rel = ns + "officeDocument/2006/relationships";
  const sheet = ns + "spreadsheetml/2006/main";
  const rels = (type, target) =>
    strToU8(
      `<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`,
    );
  const data = rows
    .map(
      (row, i) =>
        `<row r="${i + 1}">${row.map((v, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${v.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</t></is></c>`).join("")}</row>`,
    )
    .join("");
  return zip({
    "[Content_Types].xml": strToU8(
      `<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    ),
    "_rels/.rels": rels("officeDocument", "xl/workbook.xml"),
    "xl/workbook.xml": strToU8(
      `<workbook xmlns="${sheet}" xmlns:r="${rel}"><sheets><sheet name="Capture" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": rels("worksheet", "worksheets/sheet1.xml"),
    "xl/worksheets/sheet1.xml": strToU8(
      `<worksheet xmlns="${sheet}"><sheetData>${data}</sheetData></worksheet>`,
    ),
  });
}

// Fixed ASCII table, standard PDF font, no attachments or active content.
function statement(rows) {
  const content = rows
    .flatMap((row, i) =>
      row.map((v, j) => {
        if (!/^[A-Za-z0-9+ .-]+$/.test(v)) throw Error("Invalid PDF field");
        return `BT /F1 12 Tf ${44 + 135 * j} ${730 - 26 * i} Td (${v}) Tj ET\n`;
      }),
    )
    .join("");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];
  let text = "%PDF-1.4\n",
    xref = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((v, i) => {
    xref += String(text.length).padStart(10, "0") + " 00000 n \n";
    text += `${i + 1} 0 obj\n${v}\nendobj\n`;
  });
  return strToU8(
    text +
      xref +
      `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`,
  );
}

export function documents() {
  return records.map(([title, cents], i) => {
    const day = String(i + 1).padStart(2, "0"),
      date = `2025-11-${day}`,
      ru = `${day}.11.2025`;
    const kind = i === 0 ? "account" : cents < 0 ? "expense" : "income";
    const abs = (Math.abs(cents) / 100).toFixed(2),
      amount = abs.replace(".", ",");
    const sign = cents < 0 ? "-" : "+";
    const ext =
      i < 8 ? "csv" : i < 16 ? "tsv" : i < 22 ? "txt" : i < 26 ? "xlsx" : "pdf";
    const name = `documents/${day}.${ext}`;
    let bytes;
    if (ext === "csv") {
      const row = [ru, title, i ? sign + amount : amount, "RUB"]
        .map((x) => '"' + x.replaceAll('"', '""') + '"')
        .join(";");
      bytes = strToU8(
        `\uFEFFДата;Описание;${i ? "Сумма" : "Остаток на счёте"};Валюта\r\n${row}\r\n`,
      );
    } else if (ext === "tsv") {
      const data = `Дата\tНазначение\tДебет\tКредит\tВалюта\n${date}\t${title}\t${cents < 0 ? amount : ""}\t${cents > 0 ? amount : ""}\tRUB\n`;
      bytes = i % 2 ? Buffer.from("\uFEFF" + data, "utf16le") : strToU8(data);
    } else if (ext === "txt") {
      const line =
        cents < 0
          ? `Потратил ${amount} ₽ на ${title.toLowerCase()} ${ru}`
          : `Получил ${title.toLowerCase()} ${amount} ₽ ${ru}`;
      bytes = strToU8(line);
    } else if (ext === "xlsx") {
      bytes = workbook([
        ["Дата операции", "Описание", "Сумма со знаком", "Валюта"],
        [ru, title, sign + amount, "RUB"],
      ]);
    } else {
      bytes = statement([
        ["Date", "Description", "Amount", "Currency"],
        [date, title, sign + abs, "RUB"],
      ]);
    }
    return { name, date, title, kind, cents, bytes };
  });
}
export function archive() {
  const files = {};
  const rows = [
    "Файл\tДата\tВид\tМетка\tРубли со знаком\tКопейки со знаком\tОстаток по дате, ₽\tСтатус\tДата фактически\tКопейки фактически\tИсточник и правки",
  ];
  let balance = 0;
  for (const { name, date, kind, title, cents, bytes } of documents()) {
    files[name] = bytes;
    balance += cents;
    const label = {
      account: "Начальный остаток",
      expense: "Расход",
      income: "Доход",
    }[kind];
    const rubles = (n) => (n / 100).toFixed(2).replace(".", ",");
    rows.push(
      [
        name,
        date,
        label,
        title,
        rubles(cents),
        cents,
        rubles(balance),
        "NOT TESTED",
        "",
        "",
        "",
      ].join("\t"),
    );
  }
  files["expected.tsv"] = strToU8("\uFEFF" + rows.join("\n") + "\n");
  files["DEVICE.md"] = readFileSync(
    new URL("../docs/signature058/DEVICE.md", import.meta.url),
  );
  files["SHA256SUMS"] = strToU8(
    Object.entries(files)
      .map(([name, value]) => hash(value) + "  " + name + "\n")
      .join(""),
  );
  return zip(files);
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const dest = process.argv[2];
  if (!dest?.endsWith(".zip") || process.argv.length !== 3)
    throw Error("Use node scripts/capture-corpus.mjs /new/path/capture-30.zip");
  const bytes = archive();
  writeFileSync(dest, bytes, { flag: "wx", mode: 0o600 });
  console.log(hash(bytes) + "  " + dest);
}
