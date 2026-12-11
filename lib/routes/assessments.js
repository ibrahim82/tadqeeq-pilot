"use strict";
/* Assessment page (E2) and lifecycle C1: draft -> moderating -> moderated ->
   sat -> scanning -> review -> submitted -> locked (approved) -> exported,
   with returned and unlock as the way back. */
const C = require("../core.js");
const E = require("../engine.js");
const M = require("../moderation.js");
const K = require("../marking.js");

module.exports = function (app) {
  const { db } = app;
  const EDITABLE = ["draft", "moderating"];

  function load(ctx, access) {
    const a = C.assessmentCtx(db, Number(ctx.params.id));
    const school = db.get("SELECT d.school_id FROM branches b JOIN departments d ON d.id = b.department_id WHERE b.id = ?", a.branch_id).school_id;
    if (school !== ctx.schoolId) C.fail(404, "That assessment does not exist.");
    const who = C.requireAssessment(db, ctx.rc, a, access);
    return Object.assign(a, { _who: who });
  }
  app.loadAssessment = load;
  const items = (aid) => db.all("SELECT * FROM assessment_items WHERE assessment_id = ? ORDER BY position", aid)
    .map((it) => Object.assign(it, { options: C.json(it.options, null), has_diagram: !!it.has_diagram }));
  app.items = items;
  const latestRun = (aid) => { const r = db.get("SELECT * FROM moderation_runs WHERE assessment_id = ? ORDER BY id DESC LIMIT 1", aid); if (r) { r.result = C.json(r.result, {}); r.flags = C.json(r.flags, []); r.decisions = C.json(r.decisions, {}); } return r; };
  app.latestRun = latestRun;
  const setState = (ctx, a, state, detail) => { db.run("UPDATE assessments SET state = ? WHERE id = ?", state, a.id); C.audit(db, ctx, "assessment.state", "assessment", a.id, Object.assign({ from: a.state, to: state }, detail || {})); a.state = state; };
  app.setState = setState;
  const outcomeTexts = (a) => { const ids = C.json(a.outcome_ids, []); return ids.length ? db.all(`SELECT * FROM outcomes WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids) : []; };
  const boundariesOf = (a) => C.json(a.boundaries, null) || C.settingsOf(db, db.get("SELECT d.school_id FROM branches b JOIN departments d ON d.id = b.department_id WHERE b.id = ?", a.branch_id).school_id).boundaries;
  app.boundariesOf = boundariesOf;

  app.route("GET", "/api/assessments", (ctx) => {
    const rows = db.all(`SELECT a.id, a.title, a.type, a.state, a.version, a.sat_on, a.section_id, c.branch_id, b.name AS branch_name, g.name || s.name AS section,
        (SELECT COUNT(*) FROM student_papers p WHERE p.assessment_id = a.id AND p.deleted_at IS NULL) AS papers
      FROM assessments a JOIN courses c ON c.id = a.course_id JOIN branches b ON b.id = c.branch_id JOIN departments d ON d.id = b.department_id
      JOIN sections s ON s.id = a.section_id JOIN grades g ON g.id = s.grade_id WHERE d.school_id = ? ORDER BY a.id DESC`, ctx.schoolId);
    return { assessments: rows.filter((r) => ctx.rc.isAdmin || C.isLead(ctx.rc, r.branch_id) || C.teachesSection(ctx.rc, r.branch_id, r.section_id)) };
  });

  app.route("POST", "/api/assessments", (ctx) => {
    const b = ctx.body;
    const c = app.loadCourse(ctx, b.course_id);
    const sid = Number(b.section_id);
    if (!C.teachesSection(ctx.rc, c.branch_id, sid)) C.fail(403, "You can create assessments for your own sections only.");
    if (!["quiz", "end_of_term"].includes(b.type)) C.fail(400, "Choose Quiz or End-of-term exam."); // C6: nothing else
    const title = String(b.title || "").trim().slice(0, 200); if (!title) C.fail(400, "Give the assessment a title.");
    let outcomeIds = [], lessonIds = [];
    if (b.type === "end_of_term") {
      outcomeIds = [...new Set(db.all("SELECT l.outcome_ids FROM lessons l JOIN units u ON u.id = l.unit_id WHERE u.course_id = ?", c.id).flatMap((l) => C.json(l.outcome_ids, [])))];
    } else if (Array.isArray(b.lesson_ids) && b.lesson_ids.length) {
      const ls = db.all(`SELECT l.id, l.outcome_ids FROM lessons l JOIN units u ON u.id = l.unit_id WHERE u.course_id = ? AND l.id IN (${b.lesson_ids.map(() => "?").join(",")})`, c.id, ...b.lesson_ids.map(Number));
      lessonIds = ls.map((l) => l.id); outcomeIds = [...new Set(ls.flatMap((l) => C.json(l.outcome_ids, [])))];
    }
    const id = db.insert("INSERT INTO assessments (course_id, section_id, type, title, duration_minutes, sat_on, outcome_ids, lesson_ids, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      c.id, sid, b.type, title, Number(b.duration_minutes) > 0 ? Math.min(600, Number(b.duration_minutes)) : null, /^\d{4}-\d{2}-\d{2}$/.test(b.sat_on || "") ? b.sat_on : null,
      JSON.stringify(outcomeIds), JSON.stringify(lessonIds), ctx.userId, ctx.nowIso);
    C.audit(db, ctx, "assessment.create", "assessment", id, { type: b.type, title });
    return { id };
  });

  /* Everything the assessment page needs, cut to what this person may see. */
  app.route("GET", "/api/assessments/:id", (ctx) => {
    const a = load(ctx, "meta");
    const run = latestRun(a.id);
    const its = items(a.id);
    const out = {
      assessment: Object.assign({}, a, { outcome_ids: C.json(a.outcome_ids, []), lesson_ids: C.json(a.lesson_ids, []), boundaries: boundariesOf(a), _who: undefined }),
      role: { teacher: a._who.teacher, lead: a._who.lead, admin: ctx.rc.isAdmin },
      items: its, outcomes: outcomeTexts(a), demo: !!app.ai.demo,
      blueprint: a.type === "end_of_term" ? blueprint(a) : null,
      moderation: run ? { id: run.id, status: run.status, flags: run.flags, decisions: run.decisions, signed_at: run.signed_at,
        signed_by: run.signed_by && db.get("SELECT name FROM users WHERE id = ?", run.signed_by).name, signoff: E.signoffState(run.flags, run.decisions), log: run.result.log || [],
        stats: run.result.stats, marks: run.result.marks, time: run.result.time, coverage: run.result.coverage } : null,
      approvals: db.all("SELECT ap.id, ap.version, ap.action, ap.comment, ap.self_approved, ap.created_at, u.name AS user, du.name AS delegated_from FROM approvals ap JOIN users u ON u.id = ap.user_id LEFT JOIN users du ON du.id = ap.delegated_from WHERE ap.assessment_id = ? ORDER BY ap.id", a.id),
      unlock: db.all("SELECT r.*, u.name AS requested_by_name FROM unlock_requests r JOIN users u ON u.id = r.requested_by WHERE assessment_id = ? ORDER BY id DESC", a.id),
    };
    const canPapers = a._who.teacher || a._who.lead;
    const g = app.grid(a, its);
    out.summary = { students: g.students.length, scanned: g.students.filter((s) => s.paper_id).length, absent: g.students.filter((s) => s.status === "absent").length,
      average: g.average, maxTotal: g.maxTotal, processing: g.processing };
    if (canPapers) { out.grid = g; out.readiness = app.readiness(a, its, g); }
    if (ctx.rc.isAdmin && !canPapers) C.audit(db, ctx, "assessment.view_aggregate", "assessment", a.id, null);
    return out;
  });

  function blueprint(a) {
    const its = items(a.id), run = latestRun(a.id), outs = outcomeTexts(a);
    if (!outs.length) return { outcomes: 0, covered: 0, pct: null };
    const covered = run && run.result.coverage ? outs.length - (run.result.coverage.uncovered || []).length : null;
    return { outcomes: outs.length, covered, pct: covered === null ? null : Math.round((covered / outs.length) * 100), questions: its.length };
  }

  /* ---- C2 moderation ---- */
  function cleanItems(list) {
    if (!Array.isArray(list) || !list.length || list.length > 60) C.fail(400, "Add between 1 and 60 questions.");
    const seen = new Set();
    return list.map((it, i) => {
      const n = String(it.n === undefined || it.n === null || it.n === "" ? i + 1 : it.n).slice(0, 20);
      const text = String(it.text || "").trim(); if (!text) C.fail(400, "Question " + n + " has no text.");
      const options = Array.isArray(it.options) && it.options.filter((o) => String(o).trim()).length ? it.options.map((o) => String(o).slice(0, 2000)).slice(0, 8) : null;
      const marks = it.marks === null || it.marks === undefined || it.marks === "" ? null : Number(it.marks);
      if (marks !== null && !(marks >= 0 && marks <= 1000)) C.fail(400, "Question " + n + " has bad marks.");
      const out = { n, text: text.slice(0, 8000), options, marks, key: it.key === null || it.key === undefined ? null : String(it.key).slice(0, 4000), rubric: it.rubric ? String(it.rubric).slice(0, 4000) : null, has_diagram: !!it.has_diagram };
      out.kind = ["mcq", "numeric", "open", "writing"].includes(it.kind) ? it.kind : M.inferKind(out);
      if (out.kind === "mcq" && !options) out.kind = M.inferKind(Object.assign({}, out, { kind: null }));
      seen.add(n);
      return out;
    });
  }
  function writeItems(aid, list) {
    db.run("DELETE FROM assessment_items WHERE assessment_id = ?", aid);
    list.forEach((it, i) => db.insert("INSERT INTO assessment_items (assessment_id, position, n, text, options, marks, key, rubric, kind, has_diagram) VALUES (?,?,?,?,?,?,?,?,?,?)",
      aid, i + 1, it.n, it.text, it.options ? JSON.stringify(it.options) : null, it.marks, it.key, it.rubric, it.kind, it.has_diagram ? 1 : 0));
  }

  app.route("POST", "/api/assessments/:id/extract", async (ctx) => {
    const a = load(ctx, "teach");
    if (!EDITABLE.includes(a.state)) C.fail(409, "The paper can't change after moderation is signed.");
    const files = [];
    if (Array.isArray(ctx.body.files) && ctx.body.files.length) {
      const pages = require("../files.js").decodePages(ctx.body.files);
      if (!pages) C.fail(400, "Use a PDF, or PNG or JPEG photos.");
      files.push(...pages);
    }
    const outs = outcomeTexts(a);
    const ex = await M.extract(app.ai, { subject: a.subject, paperText: String(ctx.body.paperText || "").slice(0, 80000), keyText: String(ctx.body.keyText || "").slice(0, 40000),
      outcomesText: String(ctx.body.outcomesText || outs.map((o) => o.code + " " + o.text).join("\n")).slice(0, 20000), files });
    C.audit(db, ctx, "moderation.extract", "assessment", a.id, { items: ex.items.length });
    return { items: ex.items.map((it) => Object.assign(it, { kind: M.inferKind(it) })), stated_total: ex.stated_total, problems: ex.problems || [], outcomes: ex.outcomes };
  }, { limit: 30 * 1024 * 1024 });

  /* Teacher confirms the reading (or types the paper in): saves the items. */
  app.route("PUT", "/api/assessments/:id/items", (ctx) => {
    const a = load(ctx, "teach");
    if (!EDITABLE.includes(a.state)) C.fail(409, "The paper can't change after moderation is signed.");
    const list = cleanItems(ctx.body.items);
    db.tx(() => {
      writeItems(a.id, list);
      db.run("UPDATE assessments SET stated_total = ?, state = 'draft' WHERE id = ?", ctx.body.stated_total === null || ctx.body.stated_total === undefined || ctx.body.stated_total === "" ? null : Number(ctx.body.stated_total), a.id);
      db.run("UPDATE moderation_runs SET status = 'superseded' WHERE assessment_id = ? AND status != 'signed'", a.id);
    });
    C.audit(db, ctx, "assessment.items_saved", "assessment", a.id, { items: list.length });
    return { items: items(a.id) };
  });

  app.route("POST", "/api/assessments/:id/moderate", async (ctx) => {
    const a = load(ctx, "teach");
    if (!EDITABLE.includes(a.state)) C.fail(409, "Moderation is already signed.");
    const its = items(a.id);
    if (!its.length) C.fail(400, "Add the questions and answer key first.");
    const outs = outcomeTexts(a);
    const ex = { items: its.map((it) => ({ n: it.n, text: it.text, options: it.options, marks: it.marks, key: it.key, has_diagram: it.has_diagram })), outcomes: outs.map((o) => o.code + " " + o.text), stated_total: a.stated_total };
    const result = await M.check(app.ai, ex, { subject: a.subject, durationMinutes: a.duration_minutes });
    const { flags } = result;
    const id = db.tx(() => {
      db.run("UPDATE moderation_runs SET status = 'superseded' WHERE assessment_id = ? AND status != 'signed'", a.id);
      const rid = db.insert("INSERT INTO moderation_runs (assessment_id, result, flags, created_by, created_at) VALUES (?,?,?,?,?)", a.id, JSON.stringify(result), JSON.stringify(flags), ctx.userId, ctx.nowIso);
      setState(ctx, a, "moderating");
      return rid;
    });
    C.audit(db, ctx, "moderation.run", "moderation_run", id, { flags: flags.length, demo: !!app.ai.demo });
    C.notify(db, ctx, [a.created_by], "moderation_flags", "Moderation flags are ready for " + a.title + ".", "/#/assessments/" + a.id);
    return { id, flags, signoff: E.signoffState(flags, {}) };
  });

  app.route("POST", "/api/assessments/:id/moderation/decide", (ctx) => {
    const a = load(ctx, "teach");
    const run = latestRun(a.id);
    if (!run || !["flags_ready", "awaiting_sign"].includes(run.status)) C.fail(409, "There is no open moderation to decide on.");
    const f = run.flags.find((x) => x.id === ctx.body.flag_id); if (!f) C.fail(404, "That flag does not exist.");
    const d = ctx.body.decision;
    if (d === null) delete run.decisions[f.id];
    else if (["accepted", "dismissed"].includes(d)) run.decisions[f.id] = d;
    else C.fail(400, "Accept or dismiss the flag.");
    db.run("UPDATE moderation_runs SET decisions = ?, status = 'flags_ready' WHERE id = ?", JSON.stringify(run.decisions), run.id);
    C.audit(db, ctx, "moderation.decide", "moderation_run", run.id, { flag: f.id, decision: d });
    return { decisions: run.decisions, signoff: E.signoffState(run.flags, run.decisions) };
  });

  /* Accepted flag fixes are edits the teacher makes; the key fix can be applied in one click. */
  app.route("POST", "/api/assessments/:id/moderation/apply-key-fixes", (ctx) => {
    const a = load(ctx, "teach");
    const run = latestRun(a.id);
    if (!run || run.status === "signed") C.fail(409, "Nothing to apply.");
    const fixed = M.correctedKey(items(a.id), run.flags, run.decisions);
    let changed = 0;
    fixed.forEach((it) => { if (it.key_changed_from !== undefined) { db.run("UPDATE assessment_items SET key = ? WHERE id = ?", it.key, it.id); changed++; } });
    C.audit(db, ctx, "moderation.key_fixes_applied", "assessment", a.id, { changed });
    return { changed, items: items(a.id) };
  });

  app.route("POST", "/api/assessments/:id/moderation/submit", (ctx) => {
    const a = load(ctx, "teach");
    const run = latestRun(a.id);
    if (!run || run.status !== "flags_ready") C.fail(409, "Run moderation first.");
    const so = E.signoffState(run.flags, run.decisions);
    if (!so.canSign) C.fail(409, "Decide every flag first (" + so.openCount + " open).");
    db.run("UPDATE moderation_runs SET status = 'awaiting_sign' WHERE id = ?", run.id);
    C.audit(db, ctx, "moderation.submitted", "moderation_run", run.id, null);
    C.notify(db, ctx, leadsOf(a, ctx.now), "moderation_sign", "Moderation for " + a.title + " (" + a.grade_name + a.section_name + ") is ready for your signature.", "/#/assessments/" + a.id);
  });

  function leadsOf(a, now) {
    const iso = (now || new Date()).toISOString();
    return [a.lead_user_id, ...db.all("SELECT to_user FROM delegations WHERE branch_id = ? AND revoked_at IS NULL AND starts_at <= ? AND ends_at > ?", a.branch_id, iso, iso).map((d) => d.to_user)].filter(Boolean);
  }
  app.leadsOf = leadsOf;

  app.route("POST", "/api/assessments/:id/moderation/sign", (ctx) => {
    const a = load(ctx, "approve");
    const run = latestRun(a.id);
    if (!run || !["awaiting_sign", "flags_ready"].includes(run.status)) C.fail(409, "There is no moderation report waiting for a signature.");
    const so = E.signoffState(run.flags, run.decisions);
    const reason = String(ctx.body.override_reason || "").trim();
    if ((!so.canSign || run.status !== "awaiting_sign") && !reason) C.fail(409, "Some flags are still open. Sign with a reason to override.");
    db.tx(() => {
      db.run("UPDATE moderation_runs SET status = 'signed', signed_by = ?, signed_at = ? WHERE id = ?", ctx.userId, ctx.nowIso, run.id);
      setState(ctx, a, "moderated", { signed: true });
    });
    C.audit(db, ctx, reason ? "moderation.signed_override" : "moderation.signed", "moderation_run", run.id, reason ? { reason, open: so.openCount } : null);
    C.notify(db, ctx, [a.created_by], "moderation_signed", "Moderation for " + a.title + " was signed" + (reason ? " with an override" : "") + ".", "/#/assessments/" + a.id);
    if (reason) C.notify(db, ctx, leadsOf(a, ctx.now), "moderation_override", "Moderation for " + a.title + " was signed with an override: " + reason, "/#/assessments/" + a.id);
  });

  /* Sitting gate (C1): moderation signed first; teacher override with reason, visible to the lead. */
  app.route("POST", "/api/assessments/:id/sit", (ctx) => {
    const a = load(ctx, "teach");
    if (!["draft", "moderating", "moderated"].includes(a.state)) C.fail(409, "This assessment has already been sat.");
    if (!items(a.id).length) C.fail(400, "Add the questions and answer key first: marking needs them.");
    const reason = String(ctx.body.override_reason || "").trim();
    if (a.state !== "moderated" && !reason) C.fail(409, "Moderation is not signed yet. Give a reason to go ahead without it.");
    db.run("UPDATE assessments SET sitting_override_reason = ?, sat_on = COALESCE(sat_on, ?) WHERE id = ?", a.state === "moderated" ? null : reason, ctx.nowIso.slice(0, 10), a.id);
    setState(ctx, a, "sat", a.state === "moderated" ? null : { override_reason: reason });
    if (reason) C.notify(db, ctx, leadsOf(a, ctx.now), "sitting_override", a.title + " was sat before moderation was signed. Reason: " + reason, "/#/assessments/" + a.id);
  });

  app.route("PUT", "/api/assessments/:id/boundaries", (ctx) => {
    const a = load(ctx, "approve");
    if (["locked", "exported"].includes(a.state)) C.fail(409, "Marks are locked.");
    const b = ctx.body.boundaries;
    if (!Array.isArray(b) || !b.length || b.length > 12) C.fail(400, "Check the grade boundaries.");
    const clean = b.map((x) => ({ grade: String(x.grade).slice(0, 8), min: Math.max(0, Math.min(100, Number(x.min) || 0)) }));
    db.run("UPDATE assessments SET boundaries = ? WHERE id = ?", JSON.stringify(clean), a.id);
    C.audit(db, ctx, "assessment.boundaries", "assessment", a.id, clean);
    return { boundaries: clean };
  });

  /* Printed header (E3 step 8): one per student with name, ID, section and a signed QR, plus a blank version. */
  app.route("GET", "/api/assessments/:id/headers", async (ctx) => {
    const a = load(ctx, "teach");
    const QR = require("qrcode");
    const school = db.get("SELECT name FROM schools WHERE id = ?", ctx.schoolId).name;
    const students = db.all(`SELECT st.* FROM enrolments e JOIN students st ON st.id = e.student_id WHERE e.section_id = ? AND e.active = 1 AND st.archived_at IS NULL ORDER BY st.name_en`, a.section_id);
    const esc = (s) => String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const block = async (st) => {
      const svg = await QR.toString(K.qrPayload(app.secret, a.id, a.section_id, st ? st.student_code : null), { type: "svg", errorCorrectionLevel: "M", margin: 1 });
      return `<section class="hdr"><div class="qr">${svg}</div><div class="f"><div class="t">${esc(school)} · ${esc(a.title)} · ${a.type === "quiz" ? "Quiz" : "End-of-term exam"}</div>
        <div class="row"><b>Student name</b> <span class="v" dir="auto">${st ? esc(st.name_en) + (st.name_ar ? " / " + esc(st.name_ar) : "") : ""}</span></div>
        <div class="row"><b>Student ID</b> <span class="v">${st ? esc(st.student_code) : ""}</span> <b>Section</b> <span class="v s">${esc(a.grade_name + a.section_name)}</span></div></div></section>`;
    };
    const blocks = [];
    for (const st of students) blocks.push(await block(st));
    const blank = await block(null);
    C.audit(db, ctx, "assessment.headers_printed", "assessment", a.id, { students: students.length });
    return { __html: `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Paper headers · ${esc(a.title)}</title><style>
      body{font-family:Arial,sans-serif;margin:0;padding:12mm} .note{font-size:12px;color:#555;margin-bottom:8mm} .hdr{display:flex;gap:6mm;align-items:center;border:1.5px solid #000;border-radius:2mm;padding:3mm;margin-bottom:5mm;page-break-inside:avoid;height:30mm}
      .qr svg{width:26mm;height:26mm} .f{flex:1} .t{font-size:11px;margin-bottom:2mm} .row{font-size:14px;margin:2mm 0} .v{display:inline-block;min-width:60mm;border-bottom:1px solid #000;padding:0 2mm} .v.s{min-width:15mm}
      @media print{.note{display:none} body{padding:8mm}}</style></head><body>
      <p class="note">Print and attach one header to the top of each student's paper, or print them straight onto the first page. The QR code links the paper to this assessment and student. Do a test scan with 3 papers before the first real quiz. The last header is blank, for spare papers.</p>
      ${blocks.join("\n")}${blank}</body></html>` };
  });

  app.route("PUT", "/api/assessments/:id/results/:studentId", (ctx) => {
    const a = load(ctx, "teach");
    if (!["sat", "scanning", "review", "returned"].includes(a.state)) C.fail(409, "Attendance can change only before marks are submitted.");
    const sid = Number(ctx.params.studentId);
    if (!db.get("SELECT 1 FROM enrolments WHERE student_id = ? AND section_id = ? AND active = 1", sid, a.section_id)) C.fail(404, "That student is not in this section.");
    const status = ctx.body.status === "absent" ? "absent" : "present";
    db.run("INSERT INTO results (assessment_id, student_id, status, resit) VALUES (?,?,?,?) ON CONFLICT(assessment_id, student_id) DO UPDATE SET status = excluded.status, resit = excluded.resit",
      a.id, sid, status, ctx.body.resit ? 1 : 0);
    C.audit(db, ctx, "result.attendance", "assessment", a.id, { student_id: sid, status, resit: !!ctx.body.resit });
  });
};
