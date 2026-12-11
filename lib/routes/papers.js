"use strict";
/* C3/C4 + E3: scanning (desktop batch and phone link), mapping, agent
   marking in the background, review queue, overrides and verification. */
const C = require("../core.js");
const K = require("../marking.js");
const A = require("../auth.js");
const { decodePages, readQr } = require("../files.js");

module.exports = function (app) {
  const { db } = app;
  const SCAN_STATES = ["sat", "scanning", "review", "returned"];
  const MARK_STATES = ["scanning", "review", "returned"];

  function enrolled(sectionId) {
    return db.all(`SELECT st.id, st.student_code, st.name_en, st.name_ar FROM enrolments e JOIN students st ON st.id = e.student_id
      WHERE e.section_id = ? AND e.active = 1 AND st.archived_at IS NULL ORDER BY st.name_en`, sectionId);
  }

  /* ---- grid: one row per enrolled student ---- */
  app.grid = (a, its) => {
    its = its || app.items(a.id);
    const students = enrolled(a.section_id);
    const papers = db.all("SELECT * FROM student_papers WHERE assessment_id = ? AND deleted_at IS NULL ORDER BY id", a.id);
    const marks = papers.length ? db.all(`SELECT m.* FROM answer_marks m JOIN student_papers p ON p.id = m.paper_id WHERE p.assessment_id = ? AND p.deleted_at IS NULL`, a.id) : [];
    const results = new Map(db.all("SELECT * FROM results WHERE assessment_id = ?", a.id).map((r) => [r.student_id, r]));
    const byPaper = new Map(); marks.forEach((m) => { if (!byPaper.has(m.paper_id)) byPaper.set(m.paper_id, []); byPaper.get(m.paper_id).push(m); });
    const maxTotal = its.reduce((s, it) => s + (Number(it.marks) || 0), 0);
    const boundaries = app.boundariesOf(a);
    const mappedBy = new Map(); papers.filter((p) => p.status === "mapped" && p.student_id).forEach((p) => mappedBy.set(p.student_id, p));
    const rows = students.map((st) => {
      const p = mappedBy.get(st.id), r = results.get(st.id);
      const status = r && r.status === "absent" ? "absent" : "present";
      const row = { student_id: st.id, student_code: st.student_code, name_en: st.name_en, name_ar: st.name_ar, status, resit: !!(r && r.resit), paper_id: p ? p.id : null };
      if (p) {
        const ms = byPaper.get(p.id) || [];
        row.marks = Object.fromEntries(its.map((it) => { const m = ms.find((x) => x.item_id === it.id); return [it.id, m ? { id: m.id, mark: m.mark, agent_mark: m.agent_mark, confidence: m.confidence, needs_review: !!m.needs_review && !m.verified_at, review_reason: m.review_reason, source: m.source, verified: !!m.verified_at } : null]; }));
        row.total = ms.reduce((s, m) => s + (Number(m.mark) || 0), 0);
        row.pct = maxTotal ? Math.round((row.total / maxTotal) * 1000) / 10 : null;
        row.grade = row.pct === null ? null : K.gradeFor(row.pct, boundaries);
        row.borderline = K.isBorderline(row.total, maxTotal, boundaries);
        row.open_reviews = ms.filter((m) => m.needs_review && !m.verified_at).length;
        row.verified = !!p.verified_at; row.sampled = !!p.sampled; row.match_method = p.match_method;
      }
      return row;
    });
    const exceptions = papers.filter((p) => p.status === "exception").map((p) => ({ id: p.id, kind: p.exception_kind, detail: p.exception_detail, read_name: p.read_name, read_code: p.read_code, student_id: p.student_id, pages: p.pages, created_at: p.created_at }));
    const done = rows.filter((r) => r.total !== undefined);
    return { items: its.map((it) => ({ id: it.id, n: it.n, marks: it.marks, kind: it.kind })), students: rows, exceptions, maxTotal,
      processing: papers.filter((p) => ["uploaded", "processing"].includes(p.status)).length,
      failed: papers.filter((p) => p.status === "failed").length,
      average: done.length ? Math.round((done.reduce((s, r) => s + r.pct, 0) / done.length) * 10) / 10 : null };
  };

  /* ---- what still stops submission (C4/C6) ---- */
  app.readiness = (a, its, g) => {
    g = g || app.grid(a, its);
    const blockers = [];
    if (!MARK_STATES.includes(a.state)) return { ready: false, blockers: [a.state === "submitted" ? "Waiting for the lead's approval." : ["locked", "exported"].includes(a.state) ? "Marks are approved and locked." : "Scanning has not started."] };
    if (g.processing) blockers.push(g.processing + " paper(s) are still being read and marked.");
    if (g.failed) blockers.push(g.failed + " paper(s) could not be processed. Retry or remove them.");
    if (g.exceptions.length) blockers.push(g.exceptions.length + " paper(s) in the review queue need a student match.");
    const missing = g.students.filter((s) => s.status === "present" && !s.paper_id);
    if (missing.length) blockers.push(missing.length + " present student(s) have no paper: " + missing.slice(0, 5).map((s) => s.name_en).join(", ") + (missing.length > 5 ? "…" : "") + ". Scan the paper or mark them absent.");
    const reviews = g.students.reduce((s, r) => s + (r.open_reviews || 0), 0);
    if (reviews) blockers.push(reviews + " answer mark(s) need your check (unclear, low confidence or writing).");
    const withPaper = g.students.filter((s) => s.paper_id);
    const needVerify = a.type === "end_of_term" ? withPaper.filter((s) => !s.verified) : withPaper.filter((s) => (s.sampled || s.borderline) && !s.verified);
    if (a.type === "end_of_term" && needVerify.length) blockers.push(needVerify.length + " paper(s) still need verifying: every end-of-term paper is checked by the teacher.");
    else if (needVerify.length) blockers.push(needVerify.length + " sampled or borderline paper(s) still need verifying.");
    else if (a.type === "end_of_term") { const bl = withPaper.filter((s) => s.borderline && !s.verified); if (bl.length) blockers.push(bl.length + " borderline paper(s) need a re-check."); }
    return { ready: blockers.length === 0, blockers };
  };

  /* ---- upload + background processing ---- */
  function storePaper(ctx, a, body, uploadedBy) {
    if (!SCAN_STATES.includes(a.state)) C.fail(409, a.state === "submitted" || a.state === "locked" || a.state === "exported" ? "Marks are already submitted." : "Mark the assessment as sat before scanning.");
    const pages = decodePages(body.pages);
    if (!pages) C.fail(400, "Each page must be a JPEG, PNG or PDF under 12 MB.");
    let qr = typeof body.qr === "string" ? body.qr.slice(0, 300) : null;
    if (qr && !K.qrParse(app.secret, qr)) qr = null; // a forged or damaged QR is ignored, never trusted
    const name = app.store.save(pages);
    const demo = app.ai.demo && body.demo_answers ? JSON.stringify(body.demo_answers).slice(0, 20000) : null;
    const id = db.insert("INSERT INTO student_papers (assessment_id, file_path, media_type, pages, qr_payload, uploaded_by, demo_answers, created_at) VALUES (?,?,?,?,?,?,?,?)",
      a.id, name, pages[0].media_type, pages.length, qr, uploadedBy, demo, ctx.nowIso);
    if (a.state === "sat") app.setState(ctx, a, "scanning");
    C.audit(db, ctx, "paper.upload", "student_paper", id, { assessment_id: a.id, pages: pages.length, qr: !!qr });
    app.enqueue("paper:" + id, () => processPaper(id, { schoolId: ctx.schoolId, userId: uploadedBy }));
    return { id, qrRead: !!qr };
  }

  async function processPaper(paperId, actor) {
    const p = db.get("SELECT * FROM student_papers WHERE id = ?", paperId);
    if (!p || p.deleted_at) return;
    const a = C.assessmentCtx(db, p.assessment_id);
    const its = app.items(a.id);
    const nowIso = new Date().toISOString();
    db.run("UPDATE student_papers SET status = 'processing' WHERE id = ?", p.id);
    try {
      const pages = app.store.load(p.file_path);
      let qrText = p.qr_payload;
      if (!qrText) for (const pg of pages) { const t = readQr(pg); if (t && K.qrParse(app.secret, t)) { qrText = t; break; } }
      const qr = qrText ? K.qrParse(app.secret, qrText) : null;
      const read = await app.ai.call("read_paper", { subject: a.subject, items: its.map((it) => ({ n: it.n, text: it.text, options: it.options, marks: it.marks })) }, pages,
        { demoAnswers: C.json(p.demo_answers, null) });
      const header = read.header || {};
      const alreadyMapped = new Set(db.all("SELECT student_id FROM student_papers WHERE assessment_id = ? AND status = 'mapped' AND deleted_at IS NULL AND id != ?", a.id, p.id).map((r) => r.student_id));
      const map = K.mapPaper({ qr, assessmentId: a.id, header, students: enrolled(a.section_id), alreadyMapped });
      const rows = await K.markPaper(app.ai, { subject: a.subject, items: its, read });
      db.tx(() => {
        db.run("DELETE FROM answer_marks WHERE paper_id = ?", p.id);
        rows.forEach((r) => db.run("INSERT INTO answer_marks (paper_id, item_id, answer_text, legible, agent_mark, mark, reason, confidence, needs_review, review_reason) VALUES (?,?,?,?,?,?,?,?,?,?)",
          p.id, r.item_id, r.answer_text, r.legible ? 1 : 0, r.agent_mark, r.agent_mark, r.reason, r.confidence, r.needs_review ? 1 : 0, r.review_reason));
        db.run("UPDATE student_papers SET qr_payload = ?, student_id = ?, match_method = ?, match_confidence = ?, read_name = ?, read_code = ?, status = ?, exception_kind = ?, exception_detail = ? WHERE id = ?",
          qrText, map.student_id, map.method, map.confidence, header.student_name || null, header.student_id || null, map.exception ? "exception" : "mapped", map.exception, map.detail || null, p.id);
      });
      C.audit(db, { schoolId: actor.schoolId, userId: null, nowIso }, "paper.processed", "student_paper", p.id, { method: map.method, exception: map.exception, reviews: rows.filter((r) => r.needs_review).length, demo: !!app.ai.demo });
      const left = db.get("SELECT COUNT(*) AS n FROM student_papers WHERE assessment_id = ? AND status IN ('uploaded','processing') AND deleted_at IS NULL", a.id).n;
      // one "all marked" note per batch: skip it while an earlier one is still unread
      const unread = db.get("SELECT id FROM notifications WHERE user_id = ? AND kind = 'scan_done' AND link = ? AND read_at IS NULL", a.created_by, "/#/assessments/" + a.id);
      if (!left && !unread) C.notify(db, { schoolId: actor.schoolId, userId: null, now: new Date() }, [a.created_by], "scan_done", "All scanned papers for " + a.title + " are marked. Check the review queue.", "/#/assessments/" + a.id);
    } catch (e) {
      db.run("UPDATE student_papers SET status = 'failed', exception_detail = ? WHERE id = ?", String(e && e.message || e).slice(0, 300), p.id);
      C.audit(db, { schoolId: actor.schoolId, nowIso }, "paper.failed", "student_paper", p.id, { error: String(e && e.message || e).slice(0, 200) });
    }
  }
  app.processPaper = processPaper;

  app.route("POST", "/api/assessments/:id/papers", (ctx) => {
    const a = app.loadAssessment(ctx, "teach");
    return storePaper(ctx, a, ctx.body, ctx.userId);
  }, { limit: 40 * 1024 * 1024 });

  app.route("POST", "/api/papers/:id/retry", (ctx) => {
    const { p, a } = paperCtx(ctx, "teach");
    if (p.status !== "failed") C.fail(409, "Only a failed paper can be retried.");
    db.run("UPDATE student_papers SET status = 'uploaded', exception_detail = NULL WHERE id = ?", p.id);
    app.enqueue("paper:" + p.id, () => processPaper(p.id, { schoolId: ctx.schoolId, userId: ctx.userId }));
    C.audit(db, ctx, "paper.retry", "student_paper", p.id, { assessment_id: a.id });
  });

  /* ---- phone capture link (E3): short-lived, scoped to one assessment ---- */
  app.route("POST", "/api/assessments/:id/scan-link", async (ctx) => {
    const a = app.loadAssessment(ctx, "teach");
    if (!SCAN_STATES.includes(a.state)) C.fail(409, "Mark the assessment as sat before scanning.");
    const token = A.newToken();
    const expires = new Date(ctx.now.getTime() + 2 * 3600e3).toISOString();
    db.run("INSERT INTO scan_links (token_hash, assessment_id, user_id, expires_at) VALUES (?,?,?,?)", A.hashToken(token), a.id, ctx.userId, expires);
    const host = app.baseUrl || ("http" + (app.secure ? "s" : "") + "://" + (ctx.req.headers.host || "localhost"));
    const url = host + "/scan/" + token;
    const svg = await require("qrcode").toString(url, { type: "svg", margin: 1 });
    C.audit(db, ctx, "scan_link.create", "assessment", a.id, { expires });
    return { url, svg, expires };
  });
  function scanCtx(ctx) {
    const link = db.get("SELECT * FROM scan_links WHERE token_hash = ?", A.hashToken(ctx.params.token));
    if (!link || link.expires_at < ctx.nowIso) C.fail(401, "This scan link has expired. Open the assessment on your computer and show a new QR code.");
    const u = db.get("SELECT * FROM users WHERE id = ? AND active = 1", link.user_id);
    if (!u) C.fail(401, "This scan link is no longer valid.");
    const a = C.assessmentCtx(db, link.assessment_id);
    const rc = C.roleContext(db, u, ctx.now);
    if (!C.teachesSection(rc, a.branch_id, a.section_id)) C.fail(403, "This scan link is no longer valid.");
    Object.assign(ctx, { user: u, userId: u.id, schoolId: u.school_id, rc });
    return a;
  }
  app.route("GET", "/api/scan/:token", (ctx) => {
    const a = scanCtx(ctx);
    const g = app.grid(a);
    return { title: a.title, section: a.grade_name + a.section_name, state: a.state, demo: !!app.ai.demo, items: app.items(a.id).map((it) => ({ n: it.n, kind: it.kind, options: it.options ? it.options.length : 0 })),
      students: g.students.map((s) => ({ id: s.student_id, code: s.student_code, name: s.name_en, scanned: !!s.paper_id, absent: s.status === "absent" })),
      processing: g.processing, exceptions: g.exceptions.length };
  }, { auth: "none" });
  app.route("POST", "/api/scan/:token/papers", (ctx) => {
    const a = scanCtx(ctx);
    return storePaper(ctx, a, ctx.body, ctx.userId);
  }, { auth: "none", limit: 40 * 1024 * 1024 });

  /* ---- papers, review queue and marks ---- */
  function paperCtx(ctx, access) {
    const p = db.get("SELECT * FROM student_papers WHERE id = ? AND deleted_at IS NULL", Number(ctx.params.id));
    if (!p) C.fail(404, "That paper does not exist.");
    ctx.params.id = String(p.assessment_id);
    const a = app.loadAssessment(ctx, access);
    return { p, a };
  }
  app.route("GET", "/api/papers/:id", (ctx) => {
    const { p, a } = paperCtx(ctx, "papers");
    const its = app.items(a.id);
    const marks = db.all("SELECT * FROM answer_marks WHERE paper_id = ?", p.id);
    const st = p.student_id ? db.get("SELECT id, student_code, name_en, name_ar FROM students WHERE id = ?", p.student_id) : null;
    C.audit(db, ctx, "paper.view", "student_paper", p.id, null);
    return { paper: { id: p.id, status: p.status, pages: p.pages, media_type: p.media_type, match_method: p.match_method, match_confidence: p.match_confidence, exception_kind: p.exception_kind, exception_detail: p.exception_detail,
      read_name: p.read_name, read_code: p.read_code, verified: !!p.verified_at, sampled: !!p.sampled }, student: st,
      rows: its.map((it) => { const m = marks.find((x) => x.item_id === it.id) || {}; return { item: { id: it.id, n: it.n, text: it.text, options: it.options, marks: it.marks, key: it.key, rubric: it.rubric, kind: it.kind }, mark: m.id ? m : null }; }),
      total: marks.reduce((s, m) => s + (Number(m.mark) || 0), 0), maxTotal: its.reduce((s, it) => s + (Number(it.marks) || 0), 0), locked: ["submitted", "locked", "exported"].includes(a.state), canEdit: a._who.teacher && MARK_STATES.includes(a.state) };
  });
  app.route("GET", "/api/papers/:id/pages/:n", (ctx) => {
    const n = Number(ctx.params.n);
    const { p } = paperCtx(ctx, "papers");
    const pages = app.store.load(p.file_path);
    if (!(n >= 1 && n <= pages.length)) C.fail(404, "No such page.");
    C.audit(db, ctx, "paper.page_view", "student_paper", p.id, { page: n });
    return { __file: { type: pages[n - 1].media_type, buf: pages[n - 1].data } };
  });
  app.route("POST", "/api/papers/:id/resolve", (ctx) => {
    const { p, a } = paperCtx(ctx, "teach");
    if (!MARK_STATES.includes(a.state)) C.fail(409, "Marks are already submitted.");
    if (ctx.body.discard) {
      db.run("UPDATE student_papers SET deleted_at = ?, status = 'discarded' WHERE id = ?", ctx.nowIso, p.id);
      C.audit(db, ctx, "paper.discard", "student_paper", p.id, { reason: ctx.body.reason || null });
      return { ok: true };
    }
    const sid = Number(ctx.body.student_id);
    if (!enrolled(a.section_id).some((s) => s.id === sid)) C.fail(400, "Choose a student from this section.");
    const other = db.get("SELECT id FROM student_papers WHERE assessment_id = ? AND student_id = ? AND status = 'mapped' AND deleted_at IS NULL AND id != ?", a.id, sid, p.id);
    if (other && !ctx.body.replace) C.fail(409, "That student already has a paper. Choose replace to keep this one and remove the other.", { conflict: other.id });
    db.tx(() => {
      if (other) db.run("UPDATE student_papers SET deleted_at = ?, status = 'discarded' WHERE id = ?", ctx.nowIso, other.id);
      db.run("UPDATE student_papers SET student_id = ?, status = 'mapped', match_method = 'teacher', match_confidence = 'high', exception_kind = NULL WHERE id = ?", sid, p.id);
    });
    C.audit(db, ctx, "paper.match", "student_paper", p.id, { student_id: sid, was: p.exception_kind, replaced: other ? other.id : null });
  });

  function markCtx(ctx) {
    const m = db.get("SELECT * FROM answer_marks WHERE id = ?", Number(ctx.params.id));
    if (!m) C.fail(404, "Not found.");
    ctx.params.id = String(m.paper_id);
    const x = paperCtx(ctx, "teach");
    if (!MARK_STATES.includes(x.a.state)) C.fail(409, x.a.state === "submitted" ? "Marks are with the lead for approval." : "Marks are locked. Ask the lead to unlock them.");
    const it = db.get("SELECT * FROM assessment_items WHERE id = ?", m.item_id);
    return Object.assign(x, { m, it });
  }
  /* Override (C6): any mark, reason required when it differs from the agent; the agent's mark is kept. */
  app.route("PUT", "/api/marks/:id", (ctx) => {
    const { m, it } = markCtx(ctx);
    const mark = Number(ctx.body.mark);
    if (!(mark >= 0 && mark <= (Number(it.marks) || 0))) C.fail(400, "Enter a mark from 0 to " + (Number(it.marks) || 0) + ".");
    const reason = String(ctx.body.reason || "").trim().slice(0, 1000);
    const changed = mark !== Number(m.agent_mark);
    if (changed && !reason) C.fail(400, "Give a reason for changing the agent's mark.");
    db.run("UPDATE answer_marks SET mark = ?, source = ?, override_reason = ?, verified_by = ?, verified_at = ? WHERE id = ?", mark, changed ? "teacher" : "agent", changed ? reason : null, ctx.userId, ctx.nowIso, m.id);
    C.audit(db, ctx, "mark.override", "answer_mark", m.id, { from: m.mark, to: mark, agent_mark: m.agent_mark, reason: changed ? reason : null });
  });
  app.route("POST", "/api/marks/:id/verify", (ctx) => {
    const { m } = markCtx(ctx);
    db.run("UPDATE answer_marks SET verified_by = ?, verified_at = ? WHERE id = ?", ctx.userId, ctx.nowIso, m.id);
    C.audit(db, ctx, "mark.verify", "answer_mark", m.id, { mark: m.mark });
  });
  app.route("POST", "/api/papers/:id/verify", (ctx) => {
    const { p, a } = paperCtx(ctx, "teach");
    if (!MARK_STATES.includes(a.state)) C.fail(409, "Marks are already submitted.");
    if (p.status !== "mapped") C.fail(409, "Match this paper to a student first.");
    const open = db.get("SELECT COUNT(*) AS n FROM answer_marks WHERE paper_id = ? AND needs_review = 1 AND verified_at IS NULL", p.id).n;
    if (open) C.fail(409, "Check the " + open + " flagged answer(s) on this paper first.");
    db.run("UPDATE student_papers SET verified_by = ?, verified_at = ? WHERE id = ?", ctx.userId, ctx.nowIso, p.id);
    C.audit(db, ctx, "paper.verify", "student_paper", p.id, null);
  });

  app.route("POST", "/api/assessments/:id/finish-scanning", (ctx) => {
    const a = app.loadAssessment(ctx, "teach");
    if (a.state !== "scanning") C.fail(409, "Scanning is not in progress.");
    if (a.type === "quiz") {
      const ids = db.all("SELECT id FROM student_papers WHERE assessment_id = ? AND status = 'mapped' AND deleted_at IS NULL", a.id).map((r) => r.id);
      const pct = C.settingsOf(db, ctx.schoolId).quiz_sample_pct / 100;
      const sample = K.chooseSample(ids, a.id, pct);
      db.run("UPDATE student_papers SET sampled = 0 WHERE assessment_id = ?", a.id);
      sample.forEach((id) => db.run("UPDATE student_papers SET sampled = 1 WHERE id = ?", id));
      C.audit(db, ctx, "quiz.sample", "assessment", a.id, { sampled: sample });
    }
    app.setState(ctx, a, "review");
  });
};
