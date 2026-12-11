"use strict";
/* Small CSV reader (quotes, commas, CRLF) and an .xlsx reader for imports. */
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  const s = String(text || "").replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ""));
}
function toObjects(rows) {
  if (!rows.length) return [];
  const head = rows[0].map((h) => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  return rows.slice(1).map((r, i) => { const o = { _line: i + 2 }; head.forEach((h, j) => { o[h] = String(r[j] === undefined ? "" : r[j]).trim(); }); return o; });
}
async function parseXlsx(base64) {
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(base64, "base64"));
  const ws = wb.worksheets[0]; const rows = [];
  if (!ws) return rows;
  ws.eachRow((r) => { rows.push(r.values.slice(1).map((v) => (v && typeof v === "object" ? (v.text || v.result || "") : v === null || v === undefined ? "" : String(v)))); });
  return rows;
}
async function readTable(body) {
  if (body.xlsx) return toObjects(await parseXlsx(body.xlsx));
  return toObjects(parseCsv(body.csv));
}
module.exports = { parseCsv, toObjects, readTable };
