"use strict";
/* School admin: structure (B2), people and assignments (B3), defaults (C5/H2),
   student and teacher import with preview (H3). Admins never edit marks. */
const C = require("../core.js");
const E = require("../engine.js");
const { readTable } = require("../csv.js");

module.exports = function (app) {
  const { db } = app;
  const admin = (ctx) => { if (!ctx.rc.isAdmin) C.fail(403, "Only the school admin can do this."); };
  const txt = (v, max, label) => { const s = String(v === undefined || v === null ? "" : v).trim(); if (!s || s.length > (max || 200)) C.fail(400, "Enter " + (label || "a name") + "."); return s; };
  const own = (table, id, schoolCol, ctx) => {
    const sql = {
      academic_years: "SELECT id FROM academic_years WHERE id = ? AND school_id = ?",
      grades: "SELECT id FROM grades WHERE id = ? AND school_id = ?",
      departments: "SELECT id FROM departments WHERE id = ? AND school_id = ?",
      users: "SELECT id FROM users WHERE id = ? AND school_id = ?",
      branches: "SELECT b.id FROM branches b JOIN departments d ON d.id = b.department_id WHERE b.id = ? AND d.school_id = ?",
      sections: "SELECT s.id FROM sections s JOIN grades g ON g.id = s.grade_id WHERE s.id = ? AND g.school_id = ?",
      terms: "SELECT t.id FROM terms t JOIN academic_years y ON y.id = t.year_id WHERE t.id = ? AND y.school_id = ?",
    }[table];
    if (!db.get(sql, Number(id), ctx.schoolId)) C.fail(404, "Not found.");
    return Number(id);
  };
  app.ownedBy = own;

  function sectionLabelMap(schoolId, yearId) {
    const rows = db.all(`SELECT s.id, g.name AS grade, s.name FROM sections s JOIN grades g ON g.id = s.grade_id WHERE g.school_id = ? AND s.year_id = ?`, schoolId, yearId);
    const m = new Map();
    rows.forEach((r) => { m.set((r.grade + r.name).toUpperCase().replace(/[\s\-_/]/g, ""), r); });
    return m;
  }
  const labelKey = (g, s) => (String(g || "") + String(s || "")).toUpperCase().replace(/[\s\-_/]/g, "");
  function activeYear(schoolId) {
    const y = db.get("SELECT * FROM academic_years WHERE school_id = ? AND active = 1 ORDER BY id DESC LIMIT 1", schoolId);
    if (!y) C.fail(400, "Add the academic year first.");
    return y;
  }
  app.activeYear = activeYear;

  app.route("GET", "/api/admin/structure", (ctx) => {
    if (!ctx.rc.isAdmin && !ctx.rc.leadBranches.size && !ctx.rc.teaches.length) C.fail(403, "No access.");
    const s = ctx.schoolId;
    return {
      years: db.all("SELECT * FROM academic_years WHERE school_id = ? ORDER BY id", s),
      terms: db.all("SELECT t.* FROM terms t JOIN academic_years y ON y.id = t.year_id WHERE y.school_id = ? ORDER BY t.year_id, t.number", s),
      grades: db.all("SELECT * FROM grades WHERE school_id = ? ORDER BY name", s),
      sections: db.all(`SELECT s.*, g.name AS grade_name, (SELECT COUNT(*) FROM enrolments e WHERE e.section_id = s.id AND e.active = 1) AS students
        FROM sections s JOIN grades g ON g.id = s.grade_id WHERE g.school_id = ? ORDER BY g.name, s.name`, s),
      departments: db.all("SELECT * FROM departments WHERE school_id = ? ORDER BY name", s),
      branches: db.all(`SELECT b.*, d.name AS department, u.name AS lead_name FROM branches b JOIN departments d ON d.id = b.department_id
        LEFT JOIN users u ON u.id = b.lead_user_id WHERE d.school_id = ? ORDER BY d.name, b.name`, s),
      users: ctx.rc.isAdmin ? db.all("SELECT id, name, email, is_admin, active, password_hash IS NOT NULL AS joined, totp_secret IS NOT NULL AS totp FROM users WHERE school_id = ? ORDER BY name", s).map((u) => Object.assign(u, { joined: !!u.joined, totp: !!u.totp })) : [],
      assignments: db.all(`SELECT t.*, u.name AS teacher, b.name AS branch, g.name || s.name AS section FROM teaching_assignments t
        JOIN users u ON u.id = t.user_id JOIN branches b ON b.id = t.branch_id JOIN sections s ON s.id = t.section_id JOIN grades g ON g.id = s.grade_id
        WHERE u.school_id = ? ORDER BY b.name, section`, s),
      settings: C.settingsOf(db, s),
      subjects: Object.keys(E.SUBJECTS).map((k) => ({ key: k, label: E.subjectLabel(k) })),
    };
  });

  app.route("POST", "/api/admin/years", (ctx) => {
    admin(ctx);
    const name = txt(ctx.body.name, 40, "the year, for example 2026-2027");
    db.run("UPDATE academic_years SET active = 0 WHERE school_id = ?", ctx.schoolId);
    const id = db.insert("INSERT INTO academic_years (school_id, name, active) VALUES (?,?,1)", ctx.schoolId, name);
    C.audit(db, ctx, "year.create", "academic_year", id, { name });
    return { id };
  });
  app.route("POST", "/api/admin/terms", (ctx) => {
    admin(ctx);
    const yearId = own("academic_years", ctx.body.year_id, null, ctx);
    const number = Number(ctx.body.number);
    if (![1, 2, 3].includes(number)) C.fail(400, "A term is 1, 2 or 3.");
    if (ctx.body.active) db.run("UPDATE terms SET active = 0 WHERE year_id IN (SELECT id FROM academic_years WHERE school_id = ?)", ctx.schoolId);
    const id = db.insert("INSERT INTO terms (year_id, number, name, active, reporting_date) VALUES (?,?,?,?,?)", yearId, number, String(ctx.body.name || "Term " + number).slice(0, 40), ctx.body.active ? 1 : 0, ctx.body.reporting_date || null);
    C.audit(db, ctx, "term.create", "term", id, { number });
    return { id };
  });
  app.route("POST", "/api/admin/terms/:id/activate", (ctx) => {
    admin(ctx); const id = own("terms", ctx.params.id, null, ctx);
    db.run("UPDATE terms SET active = 0 WHERE year_id IN (SELECT id FROM academic_years WHERE school_id = ?)", ctx.schoolId);
    db.run("UPDATE terms SET active = 1 WHERE id = ?", id);
    C.audit(db, ctx, "term.activate", "term", id, null);
  });
  app.route("POST", "/api/admin/grades", (ctx) => {
    admin(ctx); const name = txt(ctx.body.name, 20, "the grade, for example 9");
    const id = db.insert("INSERT INTO grades (school_id, name) VALUES (?,?)", ctx.schoolId, name);
    C.audit(db, ctx, "grade.create", "grade", id, { name });
    return { id };
  });
  app.route("POST", "/api/admin/sections", (ctx) => {
    admin(ctx);
    const gradeId = own("grades", ctx.body.grade_id, null, ctx);
    const year = activeYear(ctx.schoolId);
    const name = txt(ctx.body.name, 20, "the section, for example A");
    if (db.get("SELECT id FROM sections WHERE grade_id = ? AND year_id = ? AND name = ?", gradeId, year.id, name)) C.fail(409, "That section already exists.");
    const id = db.insert("INSERT INTO sections (grade_id, year_id, name) VALUES (?,?,?)", gradeId, year.id, name);
    C.audit(db, ctx, "section.create", "section", id, { name });
    return { id };
  });
  app.route("POST", "/api/admin/departments", (ctx) => {
    admin(ctx); const name = txt(ctx.body.name, 60, "the department name");
    const id = db.insert("INSERT INTO departments (school_id, name) VALUES (?,?)", ctx.schoolId, name);
    C.audit(db, ctx, "department.create", "department", id, { name });
    return { id };
  });
  app.route("POST", "/api/admin/branches", (ctx) => {
    admin(ctx);
    const depId = own("departments", ctx.body.department_id, null, ctx);
    const name = txt(ctx.body.name, 60, "the subject branch name");
    const subject = Object.prototype.hasOwnProperty.call(E.SUBJECTS, ctx.body.subject) ? ctx.body.subject : "other";
    const id = db.insert("INSERT INTO branches (department_id, name, subject) VALUES (?,?,?)", depId, name, subject);
    C.audit(db, ctx, "branch.create", "branch", id, { name, subject });
    return { id };
  });
  app.route("POST", "/api/admin/branches/:id/lead", (ctx) => {
    admin(ctx);
    const id = own("branches", ctx.params.id, null, ctx);
    const userId = ctx.body.user_id ? own("users", ctx.body.user_id, null, ctx) : null;
    db.run("UPDATE branches SET lead_user_id = ? WHERE id = ?", userId, id);
    C.audit(db, ctx, "branch.lead", "branch", id, { user_id: userId });
  });

  function createUser(ctx, name, email, isAdmin) {
    const e = String(email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) C.fail(400, "Enter a valid school email address.");
    if (db.get("SELECT id FROM users WHERE email = ?", e)) C.fail(409, "Someone already has an account with " + e + ".");
    const id = db.insert("INSERT INTO users (school_id, email, name, is_admin) VALUES (?,?,?,?)", ctx.schoolId, e, name, isAdmin ? 1 : 0);
    const link = app.inviteLink(id, "invite", 24 * 7, ctx.nowIso);
    const school = db.get("SELECT name FROM schools WHERE id = ?", ctx.schoolId);
    db.run("INSERT INTO outbox (to_email, subject, body, send_after, created_at) VALUES (?,?,?,?,?)", e, "Your Tadqeeq account at " + school.name,
      "Hello " + name + ",\n\nYour school has set up a Tadqeeq account for you. Open this link within 7 days to choose your password:\n" + link, ctx.nowIso, ctx.nowIso);
    C.audit(db, ctx, "user.invite", "user", id, { email: e, is_admin: !!isAdmin });
    return { id, link };
  }
  app.route("POST", "/api/admin/users", (ctx) => {
    admin(ctx);
    return createUser(ctx, txt(ctx.body.name, 120, "the person's name"), ctx.body.email, !!ctx.body.is_admin);
  });
  app.route("POST", "/api/admin/users/:id/reinvite", (ctx) => {
    admin(ctx); const id = own("users", ctx.params.id, null, ctx);
    const link = app.inviteLink(id, "invite", 24 * 7, ctx.nowIso);
    C.audit(db, ctx, "user.reinvite", "user", id, null);
    return { link };
  });
  app.route("POST", "/api/admin/users/:id/active", (ctx) => {
    admin(ctx); const id = own("users", ctx.params.id, null, ctx);
    if (id === ctx.userId) C.fail(400, "You can't deactivate your own account.");
    db.run("UPDATE users SET active = ? WHERE id = ?", ctx.body.active ? 1 : 0, id);
    if (!ctx.body.active) db.run("DELETE FROM sessions WHERE user_id = ?", id);
    C.audit(db, ctx, ctx.body.active ? "user.activate" : "user.deactivate", "user", id, null); // audit history is kept
  });
  app.route("POST", "/api/admin/assignments", (ctx) => {
    admin(ctx);
    const u = own("users", ctx.body.user_id, null, ctx), b = own("branches", ctx.body.branch_id, null, ctx), s = own("sections", ctx.body.section_id, null, ctx);
    db.run("INSERT OR IGNORE INTO teaching_assignments (user_id, branch_id, section_id) VALUES (?,?,?)", u, b, s);
    C.audit(db, ctx, "assignment.create", "teaching_assignment", null, { user_id: u, branch_id: b, section_id: s });
  });
  app.route("DELETE", "/api/admin/assignments/:id", (ctx) => {
    admin(ctx);
    const row = db.get("SELECT t.* FROM teaching_assignments t JOIN users u ON u.id = t.user_id WHERE t.id = ? AND u.school_id = ?", Number(ctx.params.id), ctx.schoolId);
    if (!row) C.fail(404, "Not found.");
    db.run("DELETE FROM teaching_assignments WHERE id = ?", row.id);
    C.audit(db, ctx, "assignment.delete", "teaching_assignment", row.id, row);
  });
  app.route("PUT", "/api/admin/settings", (ctx) => {
    admin(ctx);
    const cur = C.settingsOf(db, ctx.schoolId), b = ctx.body, next = Object.assign({}, cur);
    if (b.weighting) {
      const q = Number(b.weighting.quiz), e = Number(b.weighting.end_of_term);
      if (!(q >= 0 && e >= 0 && q + e === 100)) C.fail(400, "Quiz and end-of-term weights must add up to 100.");
      next.weighting = { quiz: q, end_of_term: e };
    }
    if (b.boundaries) {
      if (!Array.isArray(b.boundaries) || !b.boundaries.length || b.boundaries.length > 12) C.fail(400, "Check the grade boundaries.");
      next.boundaries = b.boundaries.map((x) => ({ grade: String(x.grade).slice(0, 8), min: Math.max(0, Math.min(100, Number(x.min) || 0)) }));
    }
    if (b.deadlines) for (const k of Object.keys(C.DEFAULT_SETTINGS.deadlines)) if (b.deadlines[k] !== undefined) next.deadlines[k] = Math.max(0, Math.min(30, Number(b.deadlines[k]) || 0));
    if (b.quiz_count !== undefined) next.quiz_count = b.quiz_count === null ? null : Math.max(0, Math.min(20, Number(b.quiz_count) || 0));
    if (b.digest !== undefined) next.digest = !!b.digest;
    if (Array.isArray(b.export_columns)) next.export_columns = b.export_columns.filter((c) => C.DEFAULT_SETTINGS.export_columns.includes(c));
    db.run("UPDATE schools SET settings = ? WHERE id = ?", JSON.stringify(next), ctx.schoolId);
    C.audit(db, ctx, "settings.update", "school", ctx.schoolId, b);
    return next;
  });

  /* ---- H3 student import: preview first, re-import updates, never duplicates ---- */
  app.route("POST", "/api/admin/import/students", async (ctx) => {
    admin(ctx);
    const year = activeYear(ctx.schoolId);
    const rows = await readTable(ctx.body);
    const sections = sectionLabelMap(ctx.schoolId, year.id);
    const seen = new Set(), errors = [], ok = [];
    for (const r of rows) {
      const code = r.student_id || r.id || r.student_code;
      const name = r.name_en || r.name || r.student_name;
      const sec = sections.get(labelKey(r.grade, r.section)) || sections.get(labelKey("", r.section));
      if (!code) { errors.push({ line: r._line, problem: "Student ID is missing." }); continue; }
      if (seen.has(code.toUpperCase())) { errors.push({ line: r._line, problem: "Student ID " + code + " appears twice in the file." }); continue; }
      seen.add(code.toUpperCase());
      if (!name) { errors.push({ line: r._line, problem: "Name is missing for " + code + "." }); continue; }
      if (!sec) { errors.push({ line: r._line, problem: "Section " + (r.grade || "") + (r.section || "") + " does not exist. Add it in setup first." }); continue; }
      const existing = db.get("SELECT * FROM students WHERE school_id = ? AND student_code = ?", ctx.schoolId, code);
      const enrol = existing && db.get("SELECT * FROM enrolments WHERE student_id = ? AND year_id = ? AND active = 1", existing.id, year.id);
      ok.push({ line: r._line, code, name_en: name, name_ar: r.name_ar || null, section_id: sec.id, section: sec.grade + sec.name,
        action: !existing ? "create" : (existing.name_en !== name || (existing.name_ar || null) !== (r.name_ar || null) || !enrol || enrol.section_id !== sec.id) ? "update" : "unchanged",
        existing_id: existing ? existing.id : null, enrol });
    }
    const summary = { create: ok.filter((x) => x.action === "create").length, update: ok.filter((x) => x.action === "update").length, unchanged: ok.filter((x) => x.action === "unchanged").length, errors: errors.length };
    if (!ctx.body.commit) return { preview: ok.map(({ enrol, existing_id, ...x }) => x), errors, summary };
    if (errors.length) C.fail(400, "Fix the errors in the file first.", { errors });
    db.tx(() => {
      for (const x of ok) {
        let id = x.existing_id;
        if (!id) id = db.insert("INSERT INTO students (school_id, student_code, name_en, name_ar) VALUES (?,?,?,?)", ctx.schoolId, x.code, x.name_en, x.name_ar);
        else db.run("UPDATE students SET name_en = ?, name_ar = ?, archived_at = NULL WHERE id = ?", x.name_en, x.name_ar, id);
        if (!x.enrol || x.enrol.section_id !== x.section_id) {
          if (x.enrol) db.run("UPDATE enrolments SET active = 0 WHERE id = ?", x.enrol.id); // history kept
          db.insert("INSERT INTO enrolments (student_id, section_id, year_id) VALUES (?,?,?)", id, x.section_id, year.id);
        }
      }
    });
    C.audit(db, ctx, "students.import", "school", ctx.schoolId, summary);
    return { summary };
  }, { limit: 10 * 1024 * 1024 });

  app.route("POST", "/api/admin/import/teachers", async (ctx) => {
    admin(ctx);
    const year = activeYear(ctx.schoolId);
    const rows = await readTable(ctx.body);
    const sections = sectionLabelMap(ctx.schoolId, year.id);
    const branches = db.all("SELECT b.id, b.name FROM branches b JOIN departments d ON d.id = b.department_id WHERE d.school_id = ?", ctx.schoolId);
    const errors = [], ok = [];
    for (const r of rows) {
      const email = String(r.email || r.school_email || "").toLowerCase();
      if (!r.name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { errors.push({ line: r._line, problem: "Name or school email is missing." }); continue; }
      const br = branches.find((b) => b.name.toLowerCase() === String(r.branch || r.subject || "").toLowerCase());
      if (!br) { errors.push({ line: r._line, problem: "Subject branch " + (r.branch || "(blank)") + " does not exist." }); continue; }
      const secs = String(r.sections || r.section || "").split(/[;|]/).map((x) => x.trim()).filter(Boolean);
      const found = secs.map((x) => sections.get(labelKey("", x)));
      if (found.some((x) => !x)) { errors.push({ line: r._line, problem: "Unknown section in: " + secs.join(", ") }); continue; }
      const existing = db.get("SELECT id FROM users WHERE email = ?", email);
      ok.push({ line: r._line, name: r.name, email, branch_id: br.id, branch: br.name, section_ids: found.map((x) => x.id), sections: secs, action: existing ? "update" : "create", existing_id: existing ? existing.id : null });
    }
    const summary = { create: ok.filter((x) => x.action === "create").length, update: ok.filter((x) => x.action === "update").length, errors: errors.length };
    if (!ctx.body.commit) return { preview: ok.map(({ existing_id, section_ids, ...x }) => x), errors, summary };
    if (errors.length) C.fail(400, "Fix the errors in the file first.", { errors });
    const links = [];
    for (const x of ok) {
      let id = x.existing_id;
      if (!id) { const u = createUser(ctx, x.name, x.email, false); id = u.id; links.push({ email: x.email, link: u.link }); }
      for (const s of x.section_ids) db.run("INSERT OR IGNORE INTO teaching_assignments (user_id, branch_id, section_id) VALUES (?,?,?)", id, x.branch_id, s);
    }
    C.audit(db, ctx, "teachers.import", "school", ctx.schoolId, summary);
    return { summary, links };
  }, { limit: 10 * 1024 * 1024 });

  app.route("GET", "/api/sections/:id/students", (ctx) => {
    const sid = own("sections", ctx.params.id, null, ctx);
    const can = ctx.rc.isAdmin || ctx.rc.teaches.some((t) => t.section_id === sid) || [...ctx.rc.leadBranches, ...ctx.rc.delegatedBranches.keys()].length > 0;
    if (!can) C.fail(403, "No access.");
    return { students: db.all(`SELECT st.id, st.student_code, st.name_en, st.name_ar FROM enrolments e JOIN students st ON st.id = e.student_id
      WHERE e.section_id = ? AND e.active = 1 AND st.archived_at IS NULL ORDER BY st.name_en`, sid) };
  });
};
