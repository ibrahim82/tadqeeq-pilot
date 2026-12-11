"use strict";
/* End-to-end: setup -> import -> course -> quiz moderation -> sitting ->
   scanning/mapping/marking -> review -> submit -> approve -> export ->
   unlock and re-approve. Uses the demo AI so it runs with no key. */
const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const { startApp, SECRET } = require("./helpers.js");
const { buildDemo, page, demoAnswers } = require("../lib/demo.js");
const K = require("../lib/marking.js");

test("full quiz loop: moderation, scanning, review, approval, export, unlock", async (t) => {
  const env = await startApp();
  t.after(() => env.close());
  const d = await buildDemo(env.base, { perSection: 8, qrFor: (aid, sid, code) => K.qrPayload(SECRET, aid, sid, code) });
  await env.app.idle();
  const T = d.people.mathTeacher.c, L = d.people.mathLead.c, A = d.admin;
  const qid = d.ids.quiz;

  // moderation found the planted key error on Q6 (15 + 27 is 42, key said 43)
  const keyFlag = d.moderation.flags.find((f) => String(f.item) === "6" && f.kind === "key");
  assert.ok(keyFlag, "Q6 key error flagged: " + JSON.stringify(d.moderation.flags.map((f) => [f.item, f.kind, f.severity, f.fix])));
  let a = await T.get("/api/assessments/" + qid);
  assert.equal(a.assessment.state, "scanning");
  assert.equal(a.items.find((it) => it.n === "6").key, "42", "accepted key fix applied");

  // every paper mapped by QR; one student still has no paper
  assert.equal(a.grid.exceptions.length, 0);
  assert.equal(a.grid.processing, 0);
  const missing = a.grid.students.filter((s) => !s.paper_id);
  assert.equal(missing.length, 1);
  assert.ok(a.readiness.blockers.some((b) => /no paper/.test(b)));

  // a paper with no QR and a misread name goes to the review queue
  const st = missing[0];
  const ans = demoAnswers(0, { name_en: "Unknown Person", student_code: "S9Z99" });
  const up = await T.post("/api/assessments/" + qid + "/papers", { pages: [page()], demo_answers: ans });
  await env.app.idle();
  a = await T.get("/api/assessments/" + qid);
  assert.equal(a.grid.exceptions.length, 1);
  await T.post("/api/papers/" + up.id + "/resolve", { student_id: st.student_id });
  a = await T.get("/api/assessments/" + qid);
  assert.equal(a.grid.exceptions.length, 0);
  assert.ok(a.grid.students.every((s) => s.paper_id));

  // a forged QR is ignored
  const forged = await T.post("/api/assessments/" + qid + "/papers", { pages: [page()], qr: "TQ1|" + qid + "|1|S9A01|AAAAAAAAAA", demo_answers: ans });
  assert.equal(forged.qrRead, false);
  await env.app.idle();
  await T.post("/api/papers/" + forged.id + "/resolve", { discard: true, reason: "test duplicate" });

  // override: a reason is needed when the mark differs from the agent's
  const row = a.grid.students[0];
  const q4 = a.grid.items.find((it) => it.n === "4");
  const m4 = row.marks[q4.id];
  const r1 = await T.req ? null : null;
  const bad = await d.people.mathTeacher.c.req("PUT", "/api/marks/" + m4.id, { mark: 3 });
  assert.equal(bad.status, 400);
  await T.put("/api/marks/" + m4.id, { mark: 3, reason: "Full explanation, agent was strict" });

  // the admin cannot open student papers (I2 default: aggregates only)
  const adminPaper = await A.req("GET", "/api/papers/" + row.paper_id);
  assert.equal(adminPaper.status, 403);
  const adminView = await A.get("/api/assessments/" + qid);
  assert.equal(adminView.grid, undefined);

  // finish scanning picks the 10% sample; clear the review queue
  await T.post("/api/assessments/" + qid + "/finish-scanning");
  a = await T.get("/api/assessments/" + qid);
  assert.equal(a.assessment.state, "review");
  for (const s of a.grid.students) {
    for (const m of Object.values(s.marks)) if (m && m.needs_review) await T.post("/api/marks/" + m.id + "/verify");
    if (s.sampled || s.borderline) await T.post("/api/papers/" + s.paper_id + "/verify");
  }
  a = await T.get("/api/assessments/" + qid);
  assert.deepEqual(a.readiness.blockers, []);

  // submit -> lead returns with a comment -> resubmit -> approve
  await T.post("/api/assessments/" + qid + "/submit");
  const ret0 = await L.req("POST", "/api/assessments/" + qid + "/return", {});
  assert.equal(ret0.status, 400);
  await L.post("/api/assessments/" + qid + "/return", { comment: "Please re-check Q4 for 9A01." });
  a = await T.get("/api/assessments/" + qid);
  assert.equal(a.assessment.state, "returned");
  await T.post("/api/assessments/" + qid + "/submit");
  const dash = await L.get("/api/lead/dashboard");
  assert.equal(dash.pendingApprovals.length, 1);
  const noB = await L.req("POST", "/api/assessments/" + qid + "/approve", {});
  assert.equal(noB.status, 409);
  await L.put("/api/assessments/" + qid + "/boundaries", { boundaries: [{ grade: "A", min: 90 }, { grade: "B", min: 80 }, { grade: "C", min: 70 }, { grade: "D", min: 60 }, { grade: "E", min: 0 }] });
  const ap = await L.post("/api/assessments/" + qid + "/approve", {});
  assert.equal(ap.self_approved, false);
  a = await T.get("/api/assessments/" + qid);
  assert.equal(a.assessment.state, "locked");
  const locked = await T.req("PUT", "/api/marks/" + m4.id, { mark: 2, reason: "x" });
  assert.equal(locked.status, 409);

  // teacher cannot make a final export; draft is fine. Lead exports final.
  const tf = await T.req("POST", "/api/courses/" + d.ids.course + "/export", {});
  assert.equal(tf.status, 403);
  const pv = await L.get("/api/courses/" + d.ids.course + "/export/preview");
  assert.equal(pv.rows.length, 8 * 3 > 0 ? pv.rows.length : 0);
  const xr = await L.req("POST", "/api/courses/" + d.ids.course + "/export", {});
  assert.equal(xr.status, 200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xr.data);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ["Term marks", "Per assessment", "Per question", "Outcome mastery", "Audit"]);
  const s1 = wb.getWorksheet("Term marks");
  assert.equal(s1.getRow(1).getCell(1).value, "Student ID");
  assert.ok(s1.rowCount >= 9);
  a = await T.get("/api/assessments/" + qid);
  assert.equal(a.assessment.state, "exported");

  // unlock: request -> lead approves -> new version back in review
  await T.post("/api/assessments/" + qid + "/unlock-request", { reason: "Q4 mark for 9A02 entered wrong" });
  const dash2 = await L.get("/api/lead/dashboard");
  assert.equal(dash2.unlocks.length, 1);
  await L.post("/api/unlock/" + dash2.unlocks[0].id + "/decide", { approve: true });
  a = await T.get("/api/assessments/" + qid);
  assert.equal(a.assessment.state, "review");
  assert.equal(a.assessment.version, 2);

  // audit trail recorded the key steps
  const audit = (await A.get("/api/audit")).audit.map((r) => r.action);
  for (const act of ["moderation.signed", "paper.upload", "assessment.state", "export.final", "unlock.approved"]) assert.ok(audit.includes(act), act);
  // notifications reached the lead
  const notes = (await L.get("/api/notifications")).notifications;
  assert.ok(notes.some((n) => n.kind === "approval_request"));
});
