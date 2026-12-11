"use strict";
/* C3/C4: map a scanned paper to a student and propose marks.
   MCQ and numeric answers are marked in code. Open and writing answers get
   an AI mark with reason and confidence. Anything uncertain goes to the
   teacher's review queue; the agent never guesses a student or a mark. */
const crypto = require("crypto");
const E = require("./engine.js");

/* ---- QR header payload: TQ1|assessmentId|sectionId|studentCode|sig ---- */
function qrSign(secret, parts) { return crypto.createHmac("sha256", secret).update(parts.join("|")).digest("base64url").slice(0, 10); }
function qrPayload(secret, assessmentId, sectionId, studentCode) {
  const parts = ["TQ1", String(assessmentId), String(sectionId), studentCode ? String(studentCode) : ""];
  return parts.concat(qrSign(secret, parts)).join("|");
}
function qrParse(secret, text) {
  if (typeof text !== "string") return null;
  const p = text.split("|");
  if (p.length !== 5 || p[0] !== "TQ1") return null;
  const sig = qrSign(secret, p.slice(0, 4));
  if (sig.length !== p[4].length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(p[4]))) return null;
  return { assessmentId: Number(p[1]), sectionId: Number(p[2]), studentCode: p[3] || null };
}

function normName(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[ً-ْـ]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
function nameScore(a, b) {
  const PARTICLES = ["al", "el", "bin", "bint", "ibn", "abu", "بن", "بنت", "ابن", "ابو"];
  const words = (x) => normName(x).split(" ").filter((w) => w && !PARTICLES.includes(w));
  const A = words(a), B = words(b);
  if (!A.length || !B.length) return 0;
  const hit = A.filter((w) => B.includes(w)).length;
  return hit / Math.max(A.length, B.length);
}
function normCode(s) { return String(s || "").toUpperCase().replace(/[\s٠-٩]/g, (c) => (/\s/.test(c) ? "" : String(c.charCodeAt(0) - 0x0660))); }

/* Decide which enrolled student a paper belongs to.
   students: [{id, student_code, name_en, name_ar}] of the assessment's section.
   alreadyMapped: Set of student ids with a paper already. */
function mapPaper({ qr, assessmentId, header, students, alreadyMapped }) {
  const byCode = new Map(students.map((s) => [normCode(s.student_code), s]));
  const readCode = header && header.student_id ? normCode(header.student_id) : null;
  const readName = header && header.student_name ? header.student_name : null;
  const nameOf = (s) => Math.max(nameScore(readName, s.name_en), nameScore(readName, s.name_ar));
  let out;
  if (qr && qr.assessmentId !== assessmentId) {
    return { student_id: null, method: "qr", confidence: "none", exception: "wrong_assessment", detail: "The QR code on this paper belongs to another quiz or exam." };
  }
  if (qr && qr.studentCode) {
    const s = byCode.get(normCode(qr.studentCode));
    if (!s) out = { student_id: null, method: "qr", confidence: "none", exception: "unknown", detail: "The QR code names a student who is not enrolled in this section." };
    else if (readCode && readCode !== normCode(s.student_code)) out = { student_id: s.id, method: "qr", confidence: "medium", exception: "mismatch", detail: "The QR code says " + s.student_code + " but the student wrote " + header.student_id + "." };
    else out = { student_id: s.id, method: "qr", confidence: "high", exception: null };
  } else if (readCode && byCode.get(readCode)) {
    const s = byCode.get(readCode);
    if (readName && nameOf(s) < 0.5) out = { student_id: s.id, method: "id", confidence: "medium", exception: "mismatch", detail: "Student ID " + header.student_id + " belongs to " + s.name_en + ", but the name written is " + readName + "." };
    else out = { student_id: s.id, method: "id", confidence: readName ? "high" : "medium", exception: null };
  } else if (readName) {
    const scored = students.map((s) => ({ s, score: nameOf(s) })).filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score);
    if (scored.length === 1 || (scored.length > 1 && scored[0].score > scored[1].score)) out = { student_id: scored[0].s.id, method: "name", confidence: "low", exception: "confirm_match", detail: "Matched by the written name only (" + readName + "). Confirm it is " + scored[0].s.name_en + "." };
    else out = { student_id: null, method: "name", confidence: "none", exception: header && header.legible === false ? "illegible" : "unknown", detail: readCode ? "No student with ID " + header.student_id + " in this section." : "The name " + readName + " does not match one student in this section." };
  } else {
    out = { student_id: null, method: null, confidence: "none", exception: header && header.legible === false ? "illegible" : "unknown", detail: "No QR code, student ID or name could be read on this paper." };
  }
  if (out.student_id && alreadyMapped && alreadyMapped.has(out.student_id) && !out.exception) {
    out = Object.assign({}, out, { exception: "duplicate", detail: "This student already has a paper for this assessment." });
  }
  return out;
}

function clampMark(m, max) {
  const n = Number(m);
  if (!isFinite(n)) return 0;
  return Math.max(0, Math.min(Number(max) || 0, Math.round(n * 2) / 2));
}

/* Mark one paper. items: corrected-key items with {id, n, text, options, marks, key, rubric, kind}.
   read: AI read_paper result. Returns rows for answer_marks. */
async function markPaper(ai, { subject, items, read }) {
  const ansByN = {}; (read.answers || []).forEach((a) => { ansByN[String(a.n)] = a; });
  const rows = [], toAi = [];
  for (const it of items) {
    const a = ansByN[it.n] || { answer: null, legible: false, confidence: "low" };
    const row = { item_id: it.id, n: it.n, answer_text: a.answer === undefined ? null : a.answer, legible: a.legible !== false, agent_mark: 0, reason: "", confidence: "high", needs_review: false, review_reason: null };
    const blank = a.answer === null || a.answer === undefined || String(a.answer).trim() === "";
    if (a.legible === false) { row.confidence = "low"; row.needs_review = true; row.review_reason = "illegible"; row.reason = "The agent could not read this answer. Read it on the paper image and enter the mark."; rows.push(row); continue; }
    if (blank) { row.reason = "No answer written."; row.confidence = a.confidence === "high" ? "high" : "medium"; if (row.confidence !== "high") { row.needs_review = true; row.review_reason = "low_confidence"; } rows.push(row); continue; }
    if (it.kind === "mcq") {
      const k = E.letter(it.key), s = E.letter(a.answer);
      if (k && s) { row.agent_mark = k === s ? Number(it.marks) || 0 : 0; row.reason = "Chose " + s + "; key is " + k + "."; row.confidence = a.confidence === "low" ? "medium" : "high"; }
      else { row.confidence = "low"; row.reason = "Could not read one option letter in: " + a.answer; }
    } else if (it.kind === "numeric" && E.parseSingleNumber(a.answer) !== null) {
      const k = E.parseSingleNumber(it.key), s = E.parseSingleNumber(a.answer);
      const ok = k !== null && Math.abs(k - s) <= 1e-6 * Math.max(1, Math.abs(k));
      row.agent_mark = ok ? Number(it.marks) || 0 : 0;
      row.reason = ok ? "Answer " + a.answer + " matches the key." : "Answer " + a.answer + " does not match the key " + it.key + "." + (Number(it.marks) > 1 ? " Check the working for method marks." : "");
      row.confidence = a.confidence === "low" ? "medium" : (!ok && Number(it.marks) > 1 ? "medium" : "high");
    } else {
      toAi.push({ row, it, a });
      rows.push(row);
      continue;
    }
    if (row.confidence !== "high") { row.needs_review = true; row.review_reason = "low_confidence"; }
    rows.push(row);
  }
  if (toAi.length) {
    const res = await ai.call("mark", { subject, cases: toAi.map(({ it, a }) => ({ n: it.n, question: it.text, marks: Number(it.marks) || 0, key: it.key || "", rubric: it.rubric || null, kind: it.kind, student_answer: a.answer, working: a.working || null })) });
    const byN = {}; (res.marks || []).forEach((m) => { byN[String(m.n)] = m; });
    toAi.forEach(({ row, it, a }) => {
      const m = byN[it.n];
      if (!m) { row.confidence = "low"; row.reason = "The marker returned nothing for this answer."; }
      else {
        row.agent_mark = clampMark(m.mark, it.marks);
        row.reason = String(m.reason || "").slice(0, 1000) + (m.criteria && m.criteria.length ? " Criteria: " + m.criteria.map((c) => c.criterion + " " + c.mark).join(", ") + "." : "");
        row.confidence = ["high", "medium", "low"].includes(m.confidence) ? m.confidence : "low";
        if (a.confidence === "low" && row.confidence === "high") row.confidence = "medium";
      }
      if (it.kind === "writing") { row.needs_review = true; row.review_reason = "writing"; }
      else if (row.confidence !== "high") { row.needs_review = true; row.review_reason = "low_confidence"; }
    });
  }
  return rows;
}

/* Quiz verification: 10% random sample of papers (C6). Deterministic per
   assessment so a reload never changes which papers are sampled. */
function chooseSample(paperIds, assessmentId, pct) {
  if (!paperIds.length) return [];
  const want = Math.max(1, Math.ceil(paperIds.length * (pct === undefined ? 0.1 : pct)));
  return paperIds.map((id) => ({ id, h: crypto.createHash("sha256").update(assessmentId + ":" + id).digest("hex") }))
    .sort((a, b) => (a.h < b.h ? -1 : 1)).slice(0, want).map((x) => x.id);
}

const DEFAULT_BOUNDARIES = [{ grade: "A", min: 90 }, { grade: "B", min: 80 }, { grade: "C", min: 70 }, { grade: "D", min: 60 }, { grade: "E", min: 0 }];
function gradeFor(pct, boundaries) {
  const b = (boundaries && boundaries.length ? boundaries : DEFAULT_BOUNDARIES).slice().sort((x, y) => y.min - x.min);
  for (const x of b) if (pct >= x.min) return x.grade;
  return b[b.length - 1].grade;
}
/* Borderline = total within 1 mark of a boundary (C5). */
function isBorderline(total, maxTotal, boundaries) {
  if (!maxTotal) return false;
  return (boundaries && boundaries.length ? boundaries : DEFAULT_BOUNDARIES).some((b) => b.min > 0 && Math.abs(total - (b.min / 100) * maxTotal) <= 1);
}

module.exports = { qrPayload, qrParse, mapPaper, markPaper, chooseSample, gradeFor, isBorderline, clampMark, nameScore, normCode, DEFAULT_BOUNDARIES };
