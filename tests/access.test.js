"use strict";
/* Accounts, roles and the rules around them (B3/B4, F1, H3, C1, C5). */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, SECRET } = require("./helpers.js");
const { buildDemo, client, page, demoAnswers, PASSWORD } = require("../lib/demo.js");
const A = require("../lib/auth.js");
const K = require("../lib/marking.js");

test("sign-in: setup once, CSRF header, wrong password, throttle, 2FA, reset", async (t) => {
  const env = await startApp(); t.after(() => env.close());
  const d = await buildDemo(env.base, { perSection: 3, stopAfter: "moderate" });
  const anon = client(env.base);
  assert.equal((await anon.req("POST", "/api/setup", { schoolName: "X", adminName: "Y", adminEmail: "y@x.com", password: PASSWORD })).status, 409);
  assert.equal((await anon.req("GET", "/api/me")).status, 401);
  // a cross-site form cannot set the custom header
  const r = await fetch(env.base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "admin@demo.school", password: PASSWORD }) });
  assert.equal(r.status, 403);
  assert.equal((await anon.req("POST", "/api/login", { email: "admin@demo.school", password: "nope-nope-nope" })).status, 401);
  // session cookie is HttpOnly and SameSite=Strict
  const c = client(env.base);
  const lr = await c.req("POST", "/api/login", { email: "huda.teacher@demo.school", password: PASSWORD });
  assert.match(lr.headers.get("set-cookie"), /HttpOnly/); assert.match(lr.headers.get("set-cookie"), /SameSite=Strict/);
  // 2FA on: login is pending until the code
  const s = await c.post("/api/me/2fa/setup");
  await c.post("/api/me/2fa/enable", { code: A.totpCode(s.secret, Date.now()) });
  const c2 = client(env.base);
  const l2 = await c2.post("/api/login", { email: "huda.teacher@demo.school", password: PASSWORD });
  assert.equal(l2.totp, true);
  assert.equal((await c2.req("GET", "/api/assessments")).status, 401, "pending session can't use the app");
  assert.equal((await c2.req("POST", "/api/login/totp", { code: "000000" })).status, 401);
  await c2.post("/api/login/totp", { code: A.totpCode(s.secret, Date.now()) });
  assert.ok((await c2.get("/api/assessments")).assessments.length >= 1);
  // reset gives the same answer for unknown emails
  const a1 = await anon.post("/api/password/reset", { email: "admin@demo.school" });
  const a2 = await anon.post("/api/password/reset", { email: "nobody@demo.school" });
  assert.deepEqual(a1, a2);
  // throttle after repeated failures
  let last;
  for (let i = 0; i < 10; i++) last = await anon.req("POST", "/api/login", { email: "reem.teacher@demo.school", password: "wrong-wrong-wrong" });
  assert.equal(last.status, 429);
  // deactivated users lose access at once
  await d.admin.post("/api/admin/users/" + d.people.engTeacher.id + "/active", { active: false });
  assert.equal((await d.people.engTeacher.c.req("GET", "/api/me")).status, 401);
});

test("roles: teachers see their sections only; leads approve their branch", async (t) => {
  const env = await startApp(); t.after(() => env.close());
  const d = await buildDemo(env.base, { perSection: 3, stopAfter: "moderate" });
  const qid = d.ids.quiz;
  const eng = d.people.engTeacher.c, sci = d.people.sciLead.c, L = d.people.mathLead.c, T = d.people.mathTeacher.c;
  assert.equal((await eng.req("GET", "/api/assessments/" + qid)).status, 403);
  assert.equal((await sci.req("GET", "/api/assessments/" + qid)).status, 403);
  assert.equal((await sci.req("POST", "/api/assessments/" + qid + "/moderation/sign", {})).status, 403);
  assert.equal((await T.req("POST", "/api/assessments", { course_id: d.ids.course, section_id: d.ids.sections.C, type: "quiz", title: "Not mine" })).status, 403, "9C is not hers");
  assert.equal((await T.req("POST", "/api/assessments", { course_id: d.ids.course, section_id: d.ids.sections.A, type: "worksheet", title: "x" })).status, 400, "only quiz and end-of-term");
  assert.equal((await T.req("POST", "/api/courses/" + d.ids.course + "/units", { title: "x" })).status, 403, "only the lead edits the course");
  assert.equal((await T.req("PUT", "/api/admin/settings", { quiz_count: 3 })).status, 403);
  // English teacher can't see the maths course; the admin can see it
  assert.equal((await eng.get("/api/courses")).courses.filter((c) => c.id === d.ids.course).length, 0);
  assert.equal((await d.admin.get("/api/courses")).courses.filter((c) => c.id === d.ids.course).length, 1);
  // lead dashboard is for leads only
  assert.equal((await T.req("GET", "/api/lead/dashboard")).status, 403);
  assert.ok((await L.get("/api/lead/dashboard")).moderationQueue);
});

test("self-approval is allowed but flagged; delegation is time-bound", async (t) => {
  const env = await startApp(); t.after(() => env.close());
  const d = await buildDemo(env.base, { perSection: 3, stopAfter: "moderate" });
  const L = d.people.mathLead.c;
  // the lead teaches 9C: run a short quiz end to end in 9C
  const q = await L.post("/api/assessments", { course_id: d.ids.course, section_id: d.ids.sections.C, type: "quiz", title: "9C quick quiz", lesson_ids: d.ids.lessons });
  await L.put("/api/assessments/" + q.id + "/items", { items: [{ n: "1", text: "Calculate 2 + 2", marks: 1, key: "4", kind: "numeric" }] });
  await L.post("/api/assessments/" + q.id + "/sit", { override_reason: "Test quiz, moderation skipped" });
  const roster = (await L.get("/api/sections/" + d.ids.sections.C + "/students")).students;
  for (const st of roster) await L.post("/api/assessments/" + q.id + "/papers", { pages: [page()], qr: K.qrPayload(SECRET, q.id, d.ids.sections.C, st.student_code), demo_answers: { header: {}, answers: { 1: "4" } } });
  await env.app.idle();
  await L.post("/api/assessments/" + q.id + "/finish-scanning");
  let a = await L.get("/api/assessments/" + q.id);
  for (const s of a.grid.students) if (s.sampled || s.borderline) await L.post("/api/papers/" + s.paper_id + "/verify");
  await L.post("/api/assessments/" + q.id + "/submit");
  await L.put("/api/assessments/" + q.id + "/boundaries", { boundaries: [{ grade: "A", min: 90 }, { grade: "E", min: 0 }] });
  const ap = await L.post("/api/assessments/" + q.id + "/approve", {});
  assert.equal(ap.self_approved, true);
  const dash = await L.get("/api/lead/dashboard");
  assert.ok(dash.selfApproved.some((x) => x.id === q.id));
  assert.ok(dash.overrides.some((x) => x.id === q.id), "sitting override is visible to the lead");

  // delegation: only to another lead or the admin, at most 30 days
  assert.equal((await L.req("POST", "/api/delegations", { branch_id: d.ids.branches.math, to_user: d.people.mathTeacher.id, ends_at: new Date(Date.now() + 5 * 86400e3).toISOString() })).status, 400);
  assert.equal((await L.req("POST", "/api/delegations", { branch_id: d.ids.branches.math, to_user: d.people.sciLead.id, ends_at: new Date(Date.now() + 40 * 86400e3).toISOString() })).status, 400);
  const del = await L.post("/api/delegations", { branch_id: d.ids.branches.math, to_user: d.people.sciLead.id, ends_at: new Date(Date.now() + 5 * 86400e3).toISOString() });
  assert.equal((await d.people.sciLead.c.req("GET", "/api/assessments/" + d.ids.quiz)).status, 200, "cover lead can open the branch");
  env.setNow(new Date(Date.now() + 6 * 86400e3));
  assert.equal((await d.people.sciLead.c.req("GET", "/api/assessments/" + d.ids.quiz)).status, 403, "expired on its own");
  env.setNow(new Date());
  await L.del("/api/delegations/" + del.id);
  assert.equal((await d.people.sciLead.c.req("GET", "/api/assessments/" + d.ids.quiz)).status, 403);
});

test("student import: preview, errors, re-import updates without duplicates and keeps history", async (t) => {
  const env = await startApp(); t.after(() => env.close());
  const d = await buildDemo(env.base, { perSection: 2, stopAfter: "moderate" });
  const csv = "student_id,name_en,grade,section\nS9A01,Omar Al Mansoori,9,B\nS9X99,New Student,9,A\n,No ID,9,A\nS9A02,Dup,9,Z";
  const pv = await d.admin.post("/api/admin/import/students", { csv });
  assert.equal(pv.summary.errors, 2);
  assert.equal((await d.admin.req("POST", "/api/admin/import/students", { csv, commit: true })).status, 400, "errors block the commit");
  const good = "student_id,name_en,grade,section\nS9A01,Omar Al Mansoori,9,B\nS9X99,New Student,9,A";
  const pv2 = await d.admin.post("/api/admin/import/students", { csv: good });
  assert.deepEqual([pv2.summary.create, pv2.summary.update], [1, 1]);
  await d.admin.post("/api/admin/import/students", { csv: good, commit: true });
  const a = (await d.admin.get("/api/sections/" + d.ids.sections.A + "/students")).students.map((s) => s.student_code);
  const b = (await d.admin.get("/api/sections/" + d.ids.sections.B + "/students")).students.map((s) => s.student_code);
  assert.ok(!a.includes("S9A01") && b.includes("S9A01"), "moved to 9B");
  assert.equal(env.db.get("SELECT COUNT(*) AS n FROM students WHERE student_code = 'S9A01'").n, 1);
  assert.equal(env.db.get("SELECT COUNT(*) AS n FROM enrolments e JOIN students s ON s.id = e.student_id WHERE s.student_code = 'S9A01'").n, 2, "old enrolment kept");
  // teacher import creates accounts with invite links
  const tcsv = "name,email,branch,sections\nNew Teacher,new.t@demo.school,Physics,9A;9B";
  const tp = await d.admin.post("/api/admin/import/teachers", { csv: tcsv });
  assert.equal(tp.summary.create, 1);
  const tc = await d.admin.post("/api/admin/import/teachers", { csv: tcsv, commit: true });
  assert.equal(tc.links.length, 1);
});

test("end-of-term needs every paper verified; absent students don't block; scan link works", async (t) => {
  const env = await startApp(); t.after(() => env.close());
  const d = await buildDemo(env.base, { perSection: 4, stopAfter: "moderate" });
  const T = d.people.mathTeacher.c;
  const e = await T.post("/api/assessments", { course_id: d.ids.course, section_id: d.ids.sections.B, type: "end_of_term", title: "End of Term 1", duration_minutes: 60 });
  await T.put("/api/assessments/" + e.id + "/items", { items: [{ n: "1", text: "Calculate 6 * 7", marks: 2, key: "42", kind: "numeric" }, { n: "2", text: "Explain what a gradient tells you", marks: 2, key: "how steep the line is", kind: "open" }] });
  assert.equal((await T.req("POST", "/api/assessments/" + e.id + "/sit", {})).status, 409, "moderation first, or a reason");
  await T.post("/api/assessments/" + e.id + "/moderate");
  await T.post("/api/assessments/" + e.id + "/sit", { override_reason: "Exam date moved earlier" });
  const roster = (await T.get("/api/sections/" + d.ids.sections.B + "/students")).students;
  // phone scan link: no session cookie, a scoped token
  const link = await T.post("/api/assessments/" + e.id + "/scan-link");
  const token = link.url.split("/scan/")[1];
  const phone = client(env.base);
  const info = await phone.get("/api/scan/" + token);
  assert.equal(info.students.length, 4);
  // QR printed on the page, read on the server (no qr field sent)
  const QR = require("qrcode");
  for (const st of roster.slice(0, 3)) {
    const png = await QR.toBuffer(K.qrPayload(SECRET, e.id, d.ids.sections.B, st.student_code), { type: "png", margin: 4, scale: 8 });
    await phone.post("/api/scan/" + token + "/papers", { pages: [{ media_type: "image/png", data: png.toString("base64") }], demo_answers: { header: {}, answers: { 1: "42", 2: "it shows how steep the line is" } } });
  }
  await env.app.idle();
  let a = await T.get("/api/assessments/" + e.id);
  assert.equal(a.grid.students.filter((s) => s.paper_id && s.match_method === "qr").length, 3, "QR read from the photo");
  assert.equal((await phone.req("GET", "/api/scan/not-a-token")).status, 401);
  await T.put("/api/assessments/" + e.id + "/results/" + roster[3].id, { status: "absent" });
  await T.post("/api/assessments/" + e.id + "/finish-scanning");
  a = await T.get("/api/assessments/" + e.id);
  assert.ok(a.readiness.blockers.some((b) => /every end-of-term paper/.test(b)));
  for (const s of a.grid.students.filter((x) => x.paper_id)) {
    for (const m of Object.values(s.marks)) if (m && m.needs_review) await T.post("/api/marks/" + m.id + "/verify");
    await T.post("/api/papers/" + s.paper_id + "/verify");
  }
  a = await T.get("/api/assessments/" + e.id);
  assert.deepEqual(a.readiness.blockers, []);
  await T.post("/api/assessments/" + e.id + "/submit");
  // the lead was told about the sitting override
  const notes = (await d.people.mathLead.c.get("/api/notifications")).notifications;
  assert.ok(notes.some((n) => n.kind === "sitting_override"));
  // an expired scan link stops working
  env.setNow(new Date(Date.now() + 3 * 3600e3));
  assert.equal((await phone.req("GET", "/api/scan/" + token)).status, 401);
});

test("course outline draft from a pasted specification", async (t) => {
  const env = await startApp(); t.after(() => env.close());
  const d = await buildDemo(env.base, { perSection: 2, stopAfter: "moderate" });
  const L = d.people.mathLead.c;
  assert.equal((await L.req("POST", "/api/courses/" + d.ids.course + "/copy", { term_id: d.ids.term })).status, 409, "one course per term");
  const spec = await L.post("/api/courses/" + d.ids.course + "/spec", { text: "Unit 2: Quadratics\nLesson 1: Factorising (week 5)\nM9.5 Factorise quadratic expressions\nLesson 2: Solving quadratics (week 6)" });
  assert.ok(spec.id);
  const cd = await L.get("/api/courses/" + d.ids.course);
  assert.ok(cd.spec, JSON.stringify(Object.keys(cd)));
  assert.equal(cd.spec.draft.units.length, 1);
  await L.post("/api/spec/" + spec.id + "/publish", { draft: cd.spec.draft });
  const cd2 = await L.get("/api/courses/" + d.ids.course);
  assert.ok(cd2.units.some((u) => u.title === "Quadratics"));
  assert.ok(cd2.outcomes.some((o) => o.code === "M9.5"));
});
