"use strict";
/* D1–D3: shared course per branch+grade+term, owned by the lead. Teachers see
   it, tick lessons taught for their sections and keep private notes. Course
   specification extraction never publishes without the lead. */
const C = require("../core.js");

module.exports = function (app) {
  const { db } = app;
  function course(ctx, id) {
    const c = db.get(`SELECT c.*, b.name AS branch_name, b.subject, g.name AS grade_name, t.name AS term_name, d.school_id
      FROM courses c JOIN branches b ON b.id = c.branch_id JOIN departments d ON d.id = b.department_id JOIN grades g ON g.id = c.grade_id
      JOIN terms t ON t.id = c.term_id WHERE c.id = ?`, Number(id));
    if (!c || c.school_id !== ctx.schoolId) C.fail(404, "That course does not exist.");
    if (!C.canViewBranch(ctx.rc, c.branch_id)) C.fail(403, "You don't have access to this course.");
    return c;
  }
  const requireLead = (ctx, c) => { if (!C.isLead(ctx.rc, c.branch_id)) C.fail(403, "Only the branch lead can change the shared course."); };
  app.loadCourse = course;
  const txt = (v, max) => { const s = String(v || "").trim(); if (!s) C.fail(400, "Enter a title."); return s.slice(0, max || 200); };

  app.route("GET", "/api/courses", (ctx) => {
    const rows = db.all(`SELECT c.*, b.name AS branch_name, g.name AS grade_name, t.name AS term_name FROM courses c
      JOIN branches b ON b.id = c.branch_id JOIN departments d ON d.id = b.department_id JOIN grades g ON g.id = c.grade_id JOIN terms t ON t.id = c.term_id
      WHERE d.school_id = ? ORDER BY t.id DESC, b.name`, ctx.schoolId);
    return { courses: rows.filter((c) => C.canViewBranch(ctx.rc, c.branch_id)) };
  });
  app.route("POST", "/api/courses", (ctx) => {
    const b = app.ownedBy("branches", ctx.body.branch_id, null, ctx);
    if (!C.isLead(ctx.rc, b)) C.fail(403, "Only the branch lead can create the course.");
    const g = app.ownedBy("grades", ctx.body.grade_id, null, ctx), t = app.ownedBy("terms", ctx.body.term_id, null, ctx);
    if (db.get("SELECT id FROM courses WHERE branch_id = ? AND grade_id = ? AND term_id = ?", b, g, t)) C.fail(409, "This course already exists for that grade and term.");
    const id = db.insert("INSERT INTO courses (branch_id, grade_id, term_id, title) VALUES (?,?,?,?)", b, g, t, txt(ctx.body.title));
    C.audit(db, ctx, "course.create", "course", id, null);
    return { id };
  });
  app.route("GET", "/api/courses/:id", (ctx) => {
    const c = course(ctx, ctx.params.id);
    const units = db.all("SELECT * FROM units WHERE course_id = ? ORDER BY position", c.id);
    const lessons = db.all("SELECT l.* FROM lessons l JOIN units u ON u.id = l.unit_id WHERE u.course_id = ? ORDER BY u.position, l.position", c.id)
      .map((l) => Object.assign(l, { outcome_ids: C.json(l.outcome_ids, []) }));
    const outcomes = db.all("SELECT * FROM outcomes WHERE branch_id = ? AND archived_at IS NULL ORDER BY code", c.branch_id);
    const lead = C.isLead(ctx.rc, c.branch_id);
    const sectionIds = lead || ctx.rc.isAdmin
      ? db.all("SELECT s.id FROM sections s WHERE s.grade_id = ?", c.grade_id).map((x) => x.id)
      : ctx.rc.teaches.filter((t) => t.branch_id === c.branch_id).map((t) => t.section_id);
    const sections = sectionIds.map((id) => db.get("SELECT s.id, g.name || s.name AS label FROM sections s JOIN grades g ON g.id = s.grade_id WHERE s.id = ?", id));
    const progress = sectionIds.length ? db.all(`SELECT lp.* FROM lesson_progress lp JOIN lessons l ON l.id = lp.lesson_id JOIN units u ON u.id = l.unit_id
      WHERE u.course_id = ? AND lp.section_id IN (${sectionIds.map(() => "?").join(",")})`, c.id, ...sectionIds) : [];
    const notes = db.all("SELECT n.lesson_id, n.note FROM teacher_notes n JOIN lessons l ON l.id = n.lesson_id JOIN units u ON u.id = l.unit_id WHERE u.course_id = ? AND n.user_id = ?", c.id, ctx.userId);
    const spec = db.get("SELECT id, draft, status, created_at FROM course_spec_uploads WHERE course_id = ? AND status = 'review' ORDER BY id DESC LIMIT 1", c.id);
    return { course: c, units, lessons, outcomes, sections, progress, notes, canEdit: lead, spec: spec && lead ? Object.assign(spec, { draft: C.json(spec.draft, {}) }) : null };
  });
  app.route("POST", "/api/courses/:id/units", (ctx) => {
    const c = course(ctx, ctx.params.id); requireLead(ctx, c);
    const pos = (db.get("SELECT MAX(position) AS m FROM units WHERE course_id = ?", c.id).m || 0) + 1;
    const id = db.insert("INSERT INTO units (course_id, position, title) VALUES (?,?,?)", c.id, pos, txt(ctx.body.title));
    C.audit(db, ctx, "unit.create", "unit", id, null);
    return { id };
  });
  function unitCourse(ctx, unitId) { const u = db.get("SELECT * FROM units WHERE id = ?", Number(unitId)); if (!u) C.fail(404, "Not found."); return { u, c: course(ctx, u.course_id) }; }
  function lessonCourse(ctx, lessonId) { const l = db.get("SELECT * FROM lessons WHERE id = ?", Number(lessonId)); if (!l) C.fail(404, "Not found."); const x = unitCourse(ctx, l.unit_id); return Object.assign(x, { l }); }
  function cleanOutcomeIds(c, ids) {
    if (!Array.isArray(ids)) return [];
    const valid = new Set(db.all("SELECT id FROM outcomes WHERE branch_id = ?", c.branch_id).map((o) => o.id));
    return ids.map(Number).filter((x) => valid.has(x)).slice(0, 10);
  }
  app.route("POST", "/api/units/:id/lessons", (ctx) => {
    const { u, c } = unitCourse(ctx, ctx.params.id); requireLead(ctx, c);
    const pos = (db.get("SELECT MAX(position) AS m FROM lessons WHERE unit_id = ?", u.id).m || 0) + 1;
    const b = ctx.body;
    const id = db.insert("INSERT INTO lessons (unit_id, position, title, week, vocabulary, resources, outcome_ids) VALUES (?,?,?,?,?,?,?)",
      u.id, pos, txt(b.title), b.week ? String(b.week).slice(0, 40) : null, b.vocabulary ? String(b.vocabulary).slice(0, 1000) : null, b.resources ? String(b.resources).slice(0, 2000) : null, JSON.stringify(cleanOutcomeIds(c, b.outcome_ids)));
    C.audit(db, ctx, "lesson.create", "lesson", id, null);
    return { id };
  });
  app.route("PUT", "/api/lessons/:id", (ctx) => {
    const { l, c } = lessonCourse(ctx, ctx.params.id); requireLead(ctx, c);
    const b = ctx.body;
    db.run("UPDATE lessons SET title = ?, week = ?, vocabulary = ?, resources = ?, outcome_ids = ? WHERE id = ?",
      txt(b.title || l.title), b.week === undefined ? l.week : b.week, b.vocabulary === undefined ? l.vocabulary : b.vocabulary, b.resources === undefined ? l.resources : b.resources,
      JSON.stringify(b.outcome_ids === undefined ? C.json(l.outcome_ids, []) : cleanOutcomeIds(c, b.outcome_ids)), l.id);
    C.audit(db, ctx, "lesson.update", "lesson", l.id, null);
  });
  app.route("POST", "/api/courses/:id/publish", (ctx) => {
    const c = course(ctx, ctx.params.id); requireLead(ctx, c);
    db.run("UPDATE courses SET status = 'published', published_at = ? WHERE id = ?", ctx.nowIso, c.id);
    C.audit(db, ctx, "course.publish", "course", c.id, null);
  });
  app.route("POST", "/api/lessons/:id/progress", (ctx) => {
    const { l, c } = lessonCourse(ctx, ctx.params.id);
    const sid = Number(ctx.body.section_id);
    if (!C.teachesSection(ctx.rc, c.branch_id, sid)) C.fail(403, "You can tick lessons for your own sections only.");
    if (ctx.body.taught === false) db.run("DELETE FROM lesson_progress WHERE lesson_id = ? AND section_id = ?", l.id, sid);
    else db.run("INSERT OR REPLACE INTO lesson_progress (lesson_id, section_id, taught_on, user_id) VALUES (?,?,?,?)", l.id, sid, String(ctx.body.taught_on || ctx.nowIso.slice(0, 10)).slice(0, 10), ctx.userId);
    C.audit(db, ctx, "lesson.progress", "lesson", l.id, { section_id: sid, taught: ctx.body.taught !== false });
  });
  app.route("PUT", "/api/lessons/:id/note", (ctx) => {
    const { l } = lessonCourse(ctx, ctx.params.id);
    const note = String(ctx.body.note || "").slice(0, 4000);
    if (!note) db.run("DELETE FROM teacher_notes WHERE lesson_id = ? AND user_id = ?", l.id, ctx.userId);
    else db.run("INSERT OR REPLACE INTO teacher_notes (lesson_id, user_id, note) VALUES (?,?,?)", l.id, ctx.userId, note);
  });

  /* Outcome library (per branch): add one, or paste "CODE text" lines. */
  app.route("POST", "/api/branches/:id/outcomes", (ctx) => {
    const b = app.ownedBy("branches", ctx.params.id, null, ctx);
    if (!C.isLead(ctx.rc, b)) C.fail(403, "Only the branch lead can edit the outcome library.");
    const lines = ctx.body.lines ? String(ctx.body.lines).split(/\n/) : [String(ctx.body.code || "") + " " + String(ctx.body.text || "")];
    let added = 0, updated = 0; const errors = [];
    lines.forEach((line, i) => {
      const m = /^\s*([^\s:]+)[\s:]+(.+)$/.exec(line);
      if (!line.trim()) return;
      if (!m) { errors.push({ line: i + 1, problem: "Write the code, a space, then the outcome text." }); return; }
      const ex = db.get("SELECT id FROM outcomes WHERE branch_id = ? AND code = ?", b, m[1]);
      if (ex) { db.run("UPDATE outcomes SET text = ?, archived_at = NULL WHERE id = ?", m[2].trim(), ex.id); updated++; }
      else { db.insert("INSERT INTO outcomes (branch_id, code, text) VALUES (?,?,?)", b, m[1], m[2].trim()); added++; }
    });
    C.audit(db, ctx, "outcomes.import", "branch", b, { added, updated });
    return { added, updated, errors };
  });

  /* D3 course specification: AI draft -> lead edits -> publish. */
  app.route("POST", "/api/courses/:id/spec", async (ctx) => {
    const c = course(ctx, ctx.params.id); requireLead(ctx, c);
    const files = [];
    if (ctx.body.file) {
      const { decodePages } = require("../files.js");
      const pages = decodePages([ctx.body.file]);
      if (!pages) C.fail(400, "Upload the specification as a PDF, or paste its text.");
      files.push(...pages);
    }
    if (!files.length && !String(ctx.body.text || "").trim()) C.fail(400, "Paste the specification text or upload the PDF.");
    const draft = await app.ai.call("course_spec", { text: String(ctx.body.text || "").slice(0, 100000) }, files);
    const id = db.insert("INSERT INTO course_spec_uploads (course_id, user_id, draft, created_at) VALUES (?,?,?,?)", c.id, ctx.userId, JSON.stringify(draft), ctx.nowIso);
    C.audit(db, ctx, "course.spec_extract", "course", c.id, { units: (draft.units || []).length, outcomes: (draft.outcomes || []).length });
    return { id, draft };
  }, { limit: 30 * 1024 * 1024 });
  app.route("POST", "/api/spec/:id/publish", (ctx) => {
    const sp = db.get("SELECT * FROM course_spec_uploads WHERE id = ? AND status = 'review'", Number(ctx.params.id));
    if (!sp) C.fail(404, "Not found.");
    const c = course(ctx, sp.course_id); requireLead(ctx, c);
    const d = ctx.body.draft || C.json(sp.draft, {});
    if (!Array.isArray(d.units) || !d.units.length) C.fail(400, "The draft has no units yet. Add at least one unit before publishing.");
    db.tx(() => {
      const codeToId = {};
      (d.outcomes || []).forEach((o) => {
        if (!o || !o.code || !o.text) return;
        const ex = db.get("SELECT id FROM outcomes WHERE branch_id = ? AND code = ?", c.branch_id, String(o.code).slice(0, 40));
        codeToId[o.code] = ex ? ex.id : db.insert("INSERT INTO outcomes (branch_id, code, text) VALUES (?,?,?)", c.branch_id, String(o.code).slice(0, 40), String(o.text).slice(0, 1000));
      });
      let up = db.get("SELECT MAX(position) AS m FROM units WHERE course_id = ?", c.id).m || 0;
      d.units.forEach((u) => {
        const uid = db.insert("INSERT INTO units (course_id, position, title) VALUES (?,?,?)", c.id, ++up, String(u.title || "Unit").slice(0, 200));
        (u.lessons || []).forEach((l, i) => db.insert("INSERT INTO lessons (unit_id, position, title, week, vocabulary, outcome_ids) VALUES (?,?,?,?,?,?)",
          uid, i + 1, String(l.title || "Lesson").slice(0, 200), l.week ? String(l.week).slice(0, 40) : null, l.vocabulary ? String(l.vocabulary).slice(0, 1000) : null,
          JSON.stringify((l.outcome_codes || []).map((code) => codeToId[code]).filter(Boolean))));
      });
      db.run("UPDATE course_spec_uploads SET status = 'published', draft = ? WHERE id = ?", JSON.stringify(d), sp.id);
      db.run("UPDATE courses SET status = 'published', published_at = ? WHERE id = ?", ctx.nowIso, c.id);
    });
    C.audit(db, ctx, "course.spec_publish", "course", c.id, null);
  });
  app.route("POST", "/api/spec/:id/discard", (ctx) => {
    const sp = db.get("SELECT * FROM course_spec_uploads WHERE id = ?", Number(ctx.params.id));
    if (!sp) C.fail(404, "Not found.");
    const c = course(ctx, sp.course_id); requireLead(ctx, c);
    db.run("UPDATE course_spec_uploads SET status = 'discarded' WHERE id = ?", sp.id);
  });

  /* D4 copy forward to another term (outcomes are per branch, so history is kept). */
  app.route("POST", "/api/courses/:id/copy", (ctx) => {
    const c = course(ctx, ctx.params.id); requireLead(ctx, c);
    const t = app.ownedBy("terms", ctx.body.term_id, null, ctx);
    if (db.get("SELECT id FROM courses WHERE branch_id = ? AND grade_id = ? AND term_id = ?", c.branch_id, c.grade_id, t)) C.fail(409, "A course already exists for that term.");
    const id = db.tx(() => {
      const nid = db.insert("INSERT INTO courses (branch_id, grade_id, term_id, title) VALUES (?,?,?,?)", c.branch_id, c.grade_id, t, c.title);
      db.all("SELECT * FROM units WHERE course_id = ? ORDER BY position", c.id).forEach((u) => {
        const uid = db.insert("INSERT INTO units (course_id, position, title) VALUES (?,?,?)", nid, u.position, u.title);
        db.all("SELECT * FROM lessons WHERE unit_id = ? ORDER BY position", u.id).forEach((l) => db.insert("INSERT INTO lessons (unit_id, position, title, week, vocabulary, resources, outcome_ids) VALUES (?,?,?,?,?,?,?)", uid, l.position, l.title, l.week, l.vocabulary, l.resources, l.outcome_ids));
      });
      return nid;
    });
    C.audit(db, ctx, "course.copy", "course", id, { from: c.id });
    return { id };
  });
};
