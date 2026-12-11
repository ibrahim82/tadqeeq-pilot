"use strict";
/* Demo school, built through the real API so every rule is exercised: used
   by `npm run demo` and by the end-to-end tests. Names and IDs are invented;
   no real student data. */
const zlib = require("zlib");

const PASSWORD = "demo-pass-2026";

/* A tiny HTTP client with its own cookie jar (one per signed-in person). */
function client(base) {
  let cookie = null;
  async function req(method, url, body) {
    const r = await fetch(base + url, { method, redirect: "manual", headers: { "content-type": "application/json", "x-tadqeeq": "1", ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0].endsWith("=") ? null : sc.split(";")[0];
    const ct = r.headers.get("content-type") || "";
    const data = ct.includes("json") ? await r.json() : ct.startsWith("text/") ? await r.text() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, data, headers: r.headers };
  }
  async function ok(method, url, body) {
    const r = await req(method, url, body);
    if (r.status >= 400) { const e = new Error(method + " " + url + " -> " + r.status + ": " + JSON.stringify(r.data)); e.status = r.status; e.data = r.data; throw e; }
    return r.data;
  }
  return { req, ok, get: (u) => ok("GET", u), post: (u, b) => ok("POST", u, b || {}), put: (u, b) => ok("PUT", u, b || {}), del: (u) => ok("DELETE", u), get cookie() { return cookie; } };
}

/* A plain white PNG page (stand-in for a phone photo). */
function blankPng(w, h) {
  w = w || 40; h = h || 50;
  const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const b of buf) x = t[(x ^ b) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h, 255); for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const page = () => ({ media_type: "image/png", data: blankPng().toString("base64") });

const QUIZ_PAPER = `Grade 9 Mathematics Quiz 1: Linear relationships
Total: 10 marks
1. Calculate 3 * 5 + 5 [2 marks]
2. Which value is the gradient of the line y = 4x - 1? [1 mark]
A) 1
B) 4
C) -1
D) 4x
3. Calculate 12 * 7 [1 mark]
4. Explain why the lines y = 2x + 1 and y = 2x - 3 never meet. [3 marks]
5. Calculate 45 / 9 [1 mark]
6. Calculate 15 + 27 [2 marks]`;
const QUIZ_KEY = `1. 20
2. B
3. 84
4. Both lines have the same gradient so they are parallel and never intersect
5. 5
6. 43`;

const FIRST = ["Omar", "Layla", "Yousef", "Mariam", "Khalid", "Noura", "Hamad", "Aisha", "Saeed", "Fatima", "Rashid", "Huda", "Zayed", "Salma", "Ahmed", "Reem", "Majid", "Hessa", "Faisal", "Shamma", "Ali", "Latifa", "Sultan", "Dana", "Hamdan"];
const FIRST_AR = ["عمر", "ليلى", "يوسف", "مريم", "خالد", "نورة", "حمد", "عائشة", "سعيد", "فاطمة", "راشد", "هدى", "زايد", "سلمى", "أحمد", "ريم", "ماجد", "حصة", "فيصل", "شمة", "علي", "لطيفة", "سلطان", "دانة", "حمدان"];
const LAST = ["Al Mansoori", "Al Hashimi", "Al Suwaidi"];
const LAST_AR = ["المنصوري", "الهاشمي", "السويدي"];

function studentsCsv(perSection) {
  const lines = ["student_id,name_en,name_ar,grade,section"];
  ["A", "B", "C"].forEach((sec, si) => {
    for (let i = 0; i < perSection; i++) {
      const code = "S9" + sec + String(i + 1).padStart(2, "0");
      lines.push([code, FIRST[i % 25] + " " + LAST[si], FIRST_AR[i % 25] + " " + LAST_AR[si], "9", sec].join(","));
    }
  });
  return lines.join("\n");
}

/* Answers a student "wrote", varied so the grid shows a spread, an unclear
   answer for the review queue and a partly right explanation. */
function demoAnswers(i, st) {
  const pick = (arr) => arr[i % arr.length];
  return {
    header: { student_name: st.name_en, student_id: st.student_code, section: "9A", legible: true },
    answers: {
      1: pick(["20", "20", "20", "18", "20"]),
      2: pick(["B", "B", "D", "B", "A", "B"]),
      3: pick(["84", "84", "74", "84"]),
      4: pick(["They have the same gradient so they are parallel", "Both lines are parallel and never intersect because the gradient is the same", "they go different ways", "??", "same gradient"]),
      5: pick(["5", "5", "5", "4"]),
      6: pick(["42", "42", "43", "42", "41"]),
    },
  };
}

/* Build the whole demo. Returns people and ids for the tests and the server log. */
async function buildDemo(base, opts) {
  opts = opts || {};
  const perSection = opts.perSection || 25;
  const admin = client(base);
  await admin.post("/api/setup", { schoolName: "Demo Secondary School", adminName: "Sara Admin", adminEmail: "admin@demo.school", password: PASSWORD });
  const year = await admin.post("/api/admin/years", { name: "2026-2027" });
  const term = await admin.post("/api/admin/terms", { year_id: year.id, number: 1, name: "Term 1", active: true, reporting_date: "2026-12-18" });
  const grade = await admin.post("/api/admin/grades", { name: "9" });
  const sections = {};
  for (const s of ["A", "B", "C"]) sections[s] = (await admin.post("/api/admin/sections", { grade_id: grade.id, name: s })).id;
  const depMath = await admin.post("/api/admin/departments", { name: "Mathematics" });
  const depSci = await admin.post("/api/admin/departments", { name: "Science" });
  const depEng = await admin.post("/api/admin/departments", { name: "English" });
  const branches = {
    math: (await admin.post("/api/admin/branches", { department_id: depMath.id, name: "Mathematics", subject: "mathematics" })).id,
    sci: (await admin.post("/api/admin/branches", { department_id: depSci.id, name: "Physics", subject: "science" })).id,
    eng: (await admin.post("/api/admin/branches", { department_id: depEng.id, name: "English", subject: "english" })).id,
  };
  // students via the import (preview, then commit)
  const csv = studentsCsv(perSection);
  const pv = await admin.post("/api/admin/import/students", { csv });
  if (pv.errors.length) throw new Error("demo import errors: " + JSON.stringify(pv.errors));
  await admin.post("/api/admin/import/students", { csv, commit: true });

  // people: invite, then accept the invite as each person
  const people = {};
  async function person(key, name, email) {
    const u = await admin.post("/api/admin/users", { name, email });
    const token = decodeURIComponent(u.link.split("/#/invite/")[1]);
    const c = client(base);
    await c.post("/api/invite/accept", { token, password: PASSWORD });
    people[key] = { id: u.id, name, email, c };
    return people[key];
  }
  await person("mathLead", "Ibrahim Lead", "ibrahim.lead@demo.school");
  await person("mathTeacher", "Huda Teacher", "huda.teacher@demo.school");
  await person("sciLead", "Khalid Science Lead", "khalid.lead@demo.school");
  await person("engTeacher", "Reem English", "reem.teacher@demo.school");
  await admin.post("/api/admin/branches/" + branches.math + "/lead", { user_id: people.mathLead.id });
  await admin.post("/api/admin/branches/" + branches.sci + "/lead", { user_id: people.sciLead.id });
  for (const s of ["A", "B"]) await admin.post("/api/admin/assignments", { user_id: people.mathTeacher.id, branch_id: branches.math, section_id: sections[s] });
  await admin.post("/api/admin/assignments", { user_id: people.mathLead.id, branch_id: branches.math, section_id: sections.C }); // the lead also teaches 9C
  for (const s of ["A", "B", "C"]) await admin.post("/api/admin/assignments", { user_id: people.engTeacher.id, branch_id: branches.eng, section_id: sections[s] });
  await admin.put("/api/admin/settings", { quiz_count: 2 });

  // course (lead): outcomes, units, lessons, publish
  const lead = people.mathLead.c, teacher = people.mathTeacher.c;
  await lead.post("/api/branches/" + branches.math + "/outcomes", { lines: "M9.1 Solve linear equations in one variable\nM9.2 Find the gradient of a straight line\nM9.3 Recognise parallel lines from their equations\nM9.4 Carry out arithmetic with whole numbers accurately" });
  const course = await lead.post("/api/courses", { branch_id: branches.math, grade_id: grade.id, term_id: term.id, title: "Grade 9 Mathematics (Advanced), Term 1" });
  const cd0 = await lead.get("/api/courses/" + course.id);
  const oc = Object.fromEntries(cd0.outcomes.map((o) => [o.code, o.id]));
  const u1 = await lead.post("/api/courses/" + course.id + "/units", { title: "Linear relationships" });
  const l1 = await lead.post("/api/units/" + u1.id + "/lessons", { title: "Solving linear equations", week: 1, outcome_ids: [oc["M9.1"], oc["M9.4"]] });
  const l2 = await lead.post("/api/units/" + u1.id + "/lessons", { title: "Gradient and parallel lines", week: 2, outcome_ids: [oc["M9.2"], oc["M9.3"]] });
  await lead.post("/api/courses/" + course.id + "/publish");
  await teacher.post("/api/lessons/" + l1.id + "/progress", { section_id: sections.A, taught: true });

  // Quiz 1 for 9A: moderated, signed, sat; papers scanned and marked
  const today = new Date().toISOString().slice(0, 10);
  const quiz = await teacher.post("/api/assessments", { course_id: course.id, section_id: sections.A, type: "quiz", title: "Quiz 1: Linear relationships", duration_minutes: 20, sat_on: today, lesson_ids: [l1.id, l2.id] });
  const ex = await teacher.post("/api/assessments/" + quiz.id + "/extract", { paperText: QUIZ_PAPER, keyText: QUIZ_KEY });
  await teacher.put("/api/assessments/" + quiz.id + "/items", { items: ex.items, stated_total: ex.stated_total });
  const mod = await teacher.post("/api/assessments/" + quiz.id + "/moderate");
  const out = { base, password: PASSWORD, admin, people, ids: { year: year.id, term: term.id, grade: grade.id, sections, branches, course: course.id, lessons: [l1.id, l2.id], quiz: quiz.id, outcomes: oc }, moderation: mod };
  if (opts.stopAfter === "moderate") return out;

  for (const f of mod.flags) if (f.severity !== "note") await teacher.post("/api/assessments/" + quiz.id + "/moderation/decide", { flag_id: f.id, decision: f.kind === "key" || f.severity === "fix" ? "accepted" : "dismissed" });
  await teacher.post("/api/assessments/" + quiz.id + "/moderation/apply-key-fixes");
  await teacher.post("/api/assessments/" + quiz.id + "/moderation/submit");
  await lead.post("/api/assessments/" + quiz.id + "/moderation/sign");
  await teacher.post("/api/assessments/" + quiz.id + "/sit");
  if (opts.stopAfter === "sit") return out;

  const roster = (await teacher.get("/api/sections/" + sections.A + "/students")).students;
  const scanCount = opts.scan === undefined ? roster.length - 1 : opts.scan; // one student left for the "missing paper" step
  const qrs = (await teacher.get("/api/assessments/" + quiz.id)).qr_payloads || null;
  for (let i = 0; i < scanCount; i++) {
    const st = roster[i];
    const body = { pages: [page()], demo_answers: demoAnswers(i, st) };
    if (opts.qrFor) body.qr = opts.qrFor(quiz.id, sections.A, st.student_code);
    await teacher.post("/api/assessments/" + quiz.id + "/papers", body);
  }
  out.roster = roster; out.qrs = qrs;
  return out;
}

module.exports = { buildDemo, client, blankPng, page, demoAnswers, QUIZ_PAPER, QUIZ_KEY, PASSWORD, studentsCsv };
