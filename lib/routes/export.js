"use strict";
/* G1 Excel export (C5): one workbook per course (branch + grade + term),
   five sheets. Only approved (locked/exported) marks are final. A draft
   export is watermarked DRAFT and highlights rows that are not approved.
   The school's own template and the MOE format are I2 items still open, so
   this uses a default layout until the school's sample file arrives. */
const path = require("path");
const ExcelJS = require("exceljs");
const C = require("../core.js");
const K = require("../marking.js");
const { makeStore } = require("../files.js");

const FINAL = ["locked", "exported"];

module.exports = function (app) {
  const { db } = app;
  const exportStore = makeStore(path.join(app.opts.dataDir, "exports"), app.secret);

  function courseFor(ctx, id) {
    const c = db.get(`SELECT c.*, b.name AS branch_name, b.subject, g.name AS grade_name, t.name AS term_name, d.school_id
      FROM courses c JOIN branches b ON b.id = c.branch_id JOIN departments d ON d.id = b.department_id JOIN grades g ON g.id = c.grade_id
      JOIN terms t ON t.id = c.term_id WHERE c.id = ?`, Number(id));
    if (!c || c.school_id !== ctx.schoolId) C.fail(404, "That course does not exist.");
    const lead = C.isLead(ctx.rc, c.branch_id);
    const teacherSections = ctx.rc.teaches.filter((t) => t.branch_id === c.branch_id).map((t) => t.section_id);
    if (!ctx.rc.isAdmin && !lead && !teacherSections.length) C.fail(403, "You don't have access to this.");
    return Object.assign(c, { _lead: lead, _sections: ctx.rc.isAdmin || lead ? null : teacherSections });
  }

  /* Gather everything the workbook needs. */
  function collect(c, sectionFilter) {
    const settings = C.settingsOf(db, c.school_id);
    let assessments = db.all("SELECT id FROM assessments WHERE course_id = ? ORDER BY sat_on, id", c.id).map((r) => C.assessmentCtx(db, r.id));
    if (sectionFilter) assessments = assessments.filter((a) => sectionFilter.includes(a.section_id));
    const per = assessments.map((a) => {
      const its = app.items(a.id);
      const g = app.grid(a, its);
      const appr = db.get("SELECT ap.*, u.name AS by_name FROM approvals ap JOIN users u ON u.id = ap.user_id WHERE ap.assessment_id = ? AND ap.action = 'approve' AND ap.version = ? ORDER BY ap.id DESC LIMIT 1", a.id, a.version);
      return { a, its, g, final: FINAL.includes(a.state), approval: appr, outcomes: C.json(a.outcome_ids, []) };
    });
    const sections = new Map();
    per.forEach((p) => p.g.students.forEach((s) => {
      const key = s.student_id;
      if (!sections.has(key)) sections.set(key, { student_id: s.student_id, code: s.student_code, name_en: s.name_en, name_ar: s.name_ar, section: p.a.grade_name + p.a.section_name, by: {} });
      sections.get(key).by[p.a.id] = s;
    }));
    const students = [...sections.values()].sort((x, y) => x.section.localeCompare(y.section) || x.name_en.localeCompare(y.name_en));
    const outcomeIds = [...new Set(per.flatMap((p) => p.outcomes))];
    const outcomes = outcomeIds.length ? db.all(`SELECT id, code, text FROM outcomes WHERE id IN (${outcomeIds.map(() => "?").join(",")}) ORDER BY code`, ...outcomeIds) : [];
    return { settings, per, students, outcomes };
  }

  /* Weighted term % (C5: quizzes 40 / end-of-term 60 by default). With only
     one component present the term % uses that component alone, flagged. */
  function termRow(st, per, settings, draft) {
    const use = (p) => draft || p.final;
    const quizzes = per.filter((p) => p.a.type === "quiz" && use(p));
    const eots = per.filter((p) => p.a.type === "end_of_term" && use(p));
    const pctOf = (p) => { const s = st.by[p.a.id]; if (!s || s.status === "absent" || s.pct === undefined || s.pct === null) return null; return s.pct; };
    const qv = quizzes.map(pctOf).filter((v) => v !== null);
    const ev = eots.map(pctOf).filter((v) => v !== null);
    const quizAvg = qv.length ? qv.reduce((a, b) => a + b, 0) / qv.length : null;
    const eot = ev.length ? ev.reduce((a, b) => a + b, 0) / ev.length : null;
    const w = settings.weighting;
    let term = null, note = "";
    if (quizAvg !== null && eot !== null) term = (quizAvg * w.quiz + eot * w.end_of_term) / (w.quiz + w.end_of_term);
    else if (quizAvg !== null) { term = quizAvg; note = "No end-of-term mark yet"; }
    else if (eot !== null) { term = eot; note = "No quiz marks"; }
    const r1 = (v) => (v === null ? null : Math.round(v * 10) / 10);
    return { quizzes: quizzes.map((p) => r1(pctOf(p))), quizAvg: r1(quizAvg), eot: r1(eot), term: r1(term), grade: term === null ? null : K.gradeFor(term, settings.boundaries), note };
  }

  function preview(c, sectionFilter, draft) {
    const d = collect(c, sectionFilter);
    const notFinal = d.per.filter((p) => !p.final).map((p) => ({ id: p.a.id, title: p.a.title, section: p.a.grade_name + p.a.section_name, state: p.a.state }));
    const rows = d.students.map((st) => Object.assign({ code: st.code, name: st.name_en, section: st.section }, termRow(st, d.per, d.settings, draft)));
    return { course: { id: c.id, title: c.title, branch: c.branch_name, grade: c.grade_name, term: c.term_name }, weighting: d.settings.weighting,
      assessments: d.per.map((p) => ({ id: p.a.id, title: p.a.title, type: p.a.type, section: p.a.grade_name + p.a.section_name, state: p.a.state, final: p.final })),
      notFinal, rows, data: d };
  }

  async function workbook(c, pv, draft, user) {
    const { per, students, outcomes, settings } = pv.data;
    const wb = new ExcelJS.Workbook();
    wb.creator = "Tadqeeq"; wb.created = new Date();
    const head = (ws, cols) => { ws.columns = cols; ws.getRow(1).font = { bold: true }; ws.views = [{ state: "frozen", ySplit: draft ? 2 : 1 }]; };
    const amber = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE8A3" } };
    const mark = (ws) => { if (!draft) return; ws.spliceRows(1, 0, ["DRAFT: includes marks that are not approved. Highlighted rows are not final. Do not upload."]); ws.getRow(1).font = { bold: true, color: { argb: "FFB00020" } }; ws.getRow(2).font = { bold: true }; };

    // 1. Term marks
    const quizCols = per.filter((p) => p.a.type === "quiz" && (draft || p.final));
    const s1 = wb.addWorksheet("Term marks");
    head(s1, [{ header: "Student ID", key: "code", width: 14 }, { header: "Name", key: "name", width: 26 }, { header: "Name (Arabic)", key: "ar", width: 22 }, { header: "Section", key: "section", width: 9 },
      ...[...new Set(quizCols.map((p) => p.a.title))].map((t, i) => ({ header: t + " %", key: "q" + i, width: 12 })),
      { header: "Quiz average %", key: "qa", width: 14 }, { header: "End-of-term %", key: "eot", width: 14 },
      { header: "Term % (" + settings.weighting.quiz + "/" + settings.weighting.end_of_term + ")", key: "term", width: 15 }, { header: "Grade", key: "grade", width: 8 }, { header: "Note", key: "note", width: 24 }]);
    const quizTitles = [...new Set(quizCols.map((p) => p.a.title))];
    students.forEach((st) => {
      const t = termRow(st, per, settings, draft);
      const row = { code: st.code, name: st.name_en, ar: st.name_ar, section: st.section, qa: t.quizAvg, eot: t.eot, term: t.term, grade: t.grade, note: t.note };
      quizTitles.forEach((title, i) => {
        const p = quizCols.find((x) => x.a.title === title && st.by[x.a.id]);
        const s = p && st.by[p.a.id];
        row["q" + i] = !s ? null : s.status === "absent" ? "Absent" : s.pct === undefined ? null : s.pct;
      });
      const r = s1.addRow(row);
      if (draft && per.some((p) => st.by[p.a.id] && !p.final)) r.eachCell((cell) => { cell.fill = amber; });
    });
    mark(s1);

    // 2. Per assessment
    const s2 = wb.addWorksheet("Per assessment");
    head(s2, [{ header: "Assessment", key: "t", width: 26 }, { header: "Type", key: "type", width: 12 }, { header: "Section", key: "sec", width: 9 }, { header: "Student ID", key: "code", width: 14 },
      { header: "Name", key: "name", width: 26 }, { header: "Status", key: "st", width: 10 }, { header: "Resit", key: "resit", width: 7 }, { header: "Mark", key: "mark", width: 8 },
      { header: "Out of", key: "max", width: 8 }, { header: "%", key: "pct", width: 8 }, { header: "Grade", key: "grade", width: 8 }, { header: "Approved", key: "ok", width: 10 },
      { header: "Approved by", key: "by", width: 18 }, { header: "Version", key: "v", width: 8 }]);
    per.forEach((p) => p.g.students.forEach((s) => {
      if (!draft && !p.final) return;
      const r = s2.addRow({ t: p.a.title, type: p.a.type === "quiz" ? "Quiz" : "End-of-term", sec: p.a.grade_name + p.a.section_name, code: s.student_code, name: s.name_en,
        st: s.status === "absent" ? "Absent" : s.paper_id ? "Present" : "No paper", resit: s.resit ? "Yes" : "", mark: s.total === undefined ? null : s.total, max: p.g.maxTotal,
        pct: s.pct === undefined ? null : s.pct, grade: s.grade || null, ok: p.final ? "Yes" : "No", by: p.approval ? p.approval.by_name + (p.approval.self_approved ? " (self-approved)" : "") : "", v: p.a.version });
      if (!p.final) r.eachCell((cell) => { cell.fill = amber; });
    }));
    mark(s2);

    // 3. Per question
    const s3 = wb.addWorksheet("Per question");
    head(s3, [{ header: "Assessment", key: "t", width: 26 }, { header: "Section", key: "sec", width: 9 }, { header: "Student ID", key: "code", width: 14 }, { header: "Question", key: "n", width: 10 },
      { header: "Mark", key: "mark", width: 8 }, { header: "Out of", key: "max", width: 8 }, { header: "Agent mark", key: "agent", width: 11 }, { header: "Changed by teacher", key: "src", width: 18 }]);
    per.forEach((p) => p.g.students.forEach((s) => {
      if ((!draft && !p.final) || !s.marks) return;
      p.its.forEach((it) => { const m = s.marks[it.id]; if (!m) return;
        const r = s3.addRow({ t: p.a.title, sec: p.a.grade_name + p.a.section_name, code: s.student_code, n: it.n, mark: m.mark, max: it.marks, agent: m.agent_mark, src: m.source === "teacher" ? "Yes" : "" });
        if (!p.final) r.eachCell((cell) => { cell.fill = amber; }); });
    }));
    mark(s3);

    // 4. Outcome mastery (estimated from the assessments that cover each outcome)
    const s4 = wb.addWorksheet("Outcome mastery");
    head(s4, [{ header: "Student ID", key: "code", width: 14 }, { header: "Name", key: "name", width: 26 }, { header: "Section", key: "section", width: 9 },
      ...outcomes.map((o) => ({ header: o.code, key: "o" + o.id, width: 10 }))]);
    students.forEach((st) => {
      const row = { code: st.code, name: st.name_en, section: st.section };
      outcomes.forEach((o) => {
        const vals = per.filter((p) => (draft || p.final) && p.outcomes.includes(o.id)).map((p) => st.by[p.a.id]).filter((s) => s && s.status !== "absent" && typeof s.pct === "number").map((s) => s.pct);
        row["o" + o.id] = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
      });
      s4.addRow(row);
    });
    s4.addRow([]);
    s4.addRow(["Mastery is the average % on the approved assessments that cover each outcome. Outcomes:"]).font = { italic: true };
    outcomes.forEach((o) => s4.addRow([o.code, o.text]));
    mark(s4);

    // 5. Audit
    const s5 = wb.addWorksheet("Audit");
    head(s5, [{ header: "When", key: "at", width: 22 }, { header: "Assessment", key: "t", width: 26 }, { header: "What", key: "what", width: 22 }, { header: "Who", key: "who", width: 20 }, { header: "Detail", key: "d", width: 50 }]);
    per.forEach((p) => {
      db.all("SELECT ap.*, u.name FROM approvals ap JOIN users u ON u.id = ap.user_id WHERE ap.assessment_id = ? ORDER BY ap.id", p.a.id).forEach((r) =>
        s5.addRow({ at: r.created_at, t: p.a.title + " (" + p.a.grade_name + p.a.section_name + ")", what: r.action + " v" + r.version + (r.self_approved ? " (self-approved)" : "") + (r.delegated_from ? " (delegated)" : ""), who: r.name, d: r.comment || "" }));
      db.all(`SELECT m.*, it.n, u.name FROM answer_marks m JOIN student_papers sp ON sp.id = m.paper_id JOIN assessment_items it ON it.id = m.item_id LEFT JOIN users u ON u.id = m.verified_by
        WHERE sp.assessment_id = ? AND m.source = 'teacher' AND sp.deleted_at IS NULL`, p.a.id).forEach((m) =>
        s5.addRow({ at: m.verified_at, t: p.a.title + " (" + p.a.grade_name + p.a.section_name + ")", what: "Mark changed Q" + m.n, who: m.name || "", d: "Agent " + m.agent_mark + " → " + m.mark + (m.override_reason ? ": " + m.override_reason : "") }));
    });
    s5.addRow({ at: new Date().toISOString(), what: draft ? "Draft export" : "Export", who: user.name, d: c.title });
    mark(s5);

    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  app.route("GET", "/api/courses/:id/export/preview", (ctx) => {
    const c = courseFor(ctx, ctx.params.id);
    const draft = ctx.query.draft === "1";
    const pv = preview(c, c._sections, draft);
    delete pv.data;
    return Object.assign(pv, { canFinal: !!(ctx.rc.isAdmin || c._lead) });
  });

  app.route("POST", "/api/courses/:id/export", async (ctx) => {
    const c = courseFor(ctx, ctx.params.id);
    const draft = !!ctx.body.draft;
    if (!draft && !(ctx.rc.isAdmin || c._lead)) C.fail(403, "Final exports are made by the branch lead or the school admin. You can download a draft.");
    const pv = preview(c, c._sections, draft);
    if (!draft && !pv.data.per.some((p) => p.final)) C.fail(409, "There are no approved marks to export yet.");
    const buf = await workbook(c, pv, draft, ctx.user);
    const name = exportStore.save([{ media_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data: buf }]);
    const id = db.insert("INSERT INTO exports (branch_id, grade_id, term_id, user_id, draft, file_path, created_at) VALUES (?,?,?,?,?,?,?)", c.branch_id, c.grade_id, c.term_id, ctx.userId, draft ? 1 : 0, name, ctx.nowIso);
    if (!draft) pv.data.per.filter((p) => p.a.state === "locked").forEach((p) => { db.run("UPDATE assessments SET state = 'exported', exported_at = ? WHERE id = ?", ctx.nowIso, p.a.id); });
    C.audit(db, ctx, draft ? "export.draft" : "export.final", "course", c.id, { export_id: id, assessments: pv.data.per.filter((p) => draft || p.final).map((p) => p.a.id) });
    const fname = ("Tadqeeq " + c.grade_name + " " + c.branch_name + " " + c.term_name + (draft ? " DRAFT" : "") + ".xlsx");
    return { __file: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name: fname, buf } };
  }, { limit: 4096 });

  app.route("GET", "/api/courses/:id/exports", (ctx) => {
    const c = courseFor(ctx, ctx.params.id);
    return { exports: db.all("SELECT e.id, e.draft, e.created_at, u.name AS by_name FROM exports e JOIN users u ON u.id = e.user_id WHERE e.branch_id = ? AND e.grade_id = ? AND e.term_id = ? ORDER BY e.id DESC", c.branch_id, c.grade_id, c.term_id)
      .filter((e) => ctx.rc.isAdmin || c._lead || e.draft) };
  });
  app.route("GET", "/api/exports/:id/download", (ctx) => {
    const e = db.get("SELECT * FROM exports WHERE id = ?", Number(ctx.params.id));
    if (!e) C.fail(404, "Not found.");
    const c = db.get("SELECT id FROM courses WHERE branch_id = ? AND grade_id = ? AND term_id = ?", e.branch_id, e.grade_id, e.term_id);
    const course = courseFor(ctx, c.id);
    if (!e.draft && !(ctx.rc.isAdmin || course._lead)) C.fail(403, "You don't have access to this.");
    const [f] = exportStore.load(e.file_path);
    C.audit(db, ctx, "export.download", "export", e.id, null);
    return { __file: { type: f.media_type, name: "Tadqeeq export " + e.id + (e.draft ? " DRAFT" : "") + ".xlsx", buf: f.data } };
  });
};
