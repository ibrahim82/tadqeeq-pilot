"use strict";
/* Health, notifications (H2), deadlines on school days, audit log viewer (F4)
   and the email outbox. Email delivery is a log-only stub until an email
   service is chosen: messages wait in the outbox with their send time. */
const C = require("../core.js");

module.exports = function (app) {
  const { db } = app;

  app.route("GET", "/api/health", () => ({ ok: true, version: require("../../package.json").version, ai: app.ai.name, demo: !!app.ai.demo }), { auth: "none" });

  app.route("GET", "/api/notifications", (ctx) => ({
    notifications: db.all("SELECT id, kind, text, link, urgent, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100", ctx.userId),
  }));
  app.route("POST", "/api/notifications/read", (ctx) => {
    if (Array.isArray(ctx.body.ids) && ctx.body.ids.length) {
      const ids = ctx.body.ids.map(Number).filter(Number.isFinite).slice(0, 500);
      db.run(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${ids.map(() => "?").join(",")})`, ctx.nowIso, ctx.userId, ...ids);
    } else db.run("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL", ctx.nowIso, ctx.userId);
  });

  /* Deadlines (H2): counted in school days from the sitting date. */
  app.route("GET", "/api/deadlines", (ctx) => {
    const s = C.settingsOf(db, ctx.schoolId);
    const dl = s.deadlines;
    const today = C.dubaiParts(ctx.now).date;
    const rows = db.all(`SELECT a.id, a.title, a.type, a.state, a.sat_on, a.section_id, c.branch_id, b.name AS branch, g.name || s.name AS section
      FROM assessments a JOIN courses c ON c.id = a.course_id JOIN branches b ON b.id = c.branch_id JOIN departments d ON d.id = b.department_id
      JOIN sections s ON s.id = a.section_id JOIN grades g ON g.id = s.grade_id WHERE d.school_id = ? AND a.sat_on IS NOT NULL AND a.state NOT IN ('locked','exported')`, ctx.schoolId)
      .filter((r) => ctx.rc.isAdmin || C.isLead(ctx.rc, r.branch_id) || C.teachesSection(ctx.rc, r.branch_id, r.section_id));
    const out = rows.map((r) => {
      let step, due;
      if (["draft", "moderating"].includes(r.state)) { step = "Finish moderation"; due = C.addSchoolDays(r.sat_on, -dl.moderation_before_sitting); }
      else if (r.state === "moderated" || r.state === "sat") { step = r.state === "sat" ? "Scan the papers" : "Sit the assessment"; due = r.state === "sat" ? C.addSchoolDays(r.sat_on, dl.scan_after_sitting) : r.sat_on; }
      else if (r.state === "scanning") { step = "Finish scanning"; due = C.addSchoolDays(r.sat_on, dl.scan_after_sitting); }
      else if (["review", "returned"].includes(r.state)) { step = "Review and submit marks"; due = C.addSchoolDays(r.sat_on, dl.scan_after_sitting + dl.review_after_scan); }
      else if (r.state === "submitted") { step = "Lead approval"; due = C.addSchoolDays(r.sat_on, dl.scan_after_sitting + dl.review_after_scan + dl.approve_after_submit); }
      return Object.assign(r, { step, due, overdue: !!due && due < today });
    }).sort((x, y) => (x.due || "").localeCompare(y.due || ""));
    return { today, deadlines: out };
  });

  /* Audit log (F4): admin sees the school; leads see their branches' assessments. */
  app.route("GET", "/api/audit", (ctx) => {
    const limit = Math.min(500, Number(ctx.query.limit) || 200);
    let rows = db.all(`SELECT l.id, l.action, l.entity, l.entity_id, l.detail, l.created_at, u.name AS user_name FROM audit_log l LEFT JOIN users u ON u.id = l.user_id
      WHERE l.school_id = ? ORDER BY l.id DESC LIMIT ?`, ctx.schoolId, ctx.rc.isAdmin ? limit : 2000);
    if (!ctx.rc.isAdmin) {
      const branches = new Set([...ctx.rc.leadBranches, ...ctx.rc.delegatedBranches.keys()]);
      if (!branches.size) C.fail(403, "The audit log is open to the school admin and lead teachers.");
      const aBranch = new Map();
      const branchOf = (aid) => { if (!aBranch.has(aid)) { const r = db.get("SELECT c.branch_id FROM assessments a JOIN courses c ON c.id = a.course_id WHERE a.id = ?", aid); aBranch.set(aid, r ? r.branch_id : null); } return aBranch.get(aid); };
      rows = rows.filter((r) => r.entity === "assessment" && branches.has(branchOf(r.entity_id))).slice(0, limit);
    }
    return { audit: rows.map((r) => Object.assign(r, { detail: C.json(r.detail, null) })) };
  });

  /* Outbox: the admin can see what would have been emailed. */
  app.route("GET", "/api/admin/outbox", (ctx) => {
    if (!ctx.rc.isAdmin) C.fail(403, "Admins only.");
    const emails = db.all(`SELECT o.id, o.to_email, o.subject, o.send_after, o.sent_at, o.created_at FROM outbox o JOIN users u ON u.email = o.to_email WHERE u.school_id = ? ORDER BY o.id DESC LIMIT 200`, ctx.schoolId);
    return { emails, delivery: app.mailer ? app.mailer.name : "log" };
  });

  /* Send due emails. The default mailer only logs; a real one plugs in here. */
  app.flushOutbox = async (now) => {
    const iso = (now || new Date()).toISOString();
    const due = db.all("SELECT * FROM outbox WHERE sent_at IS NULL AND (send_after IS NULL OR send_after <= ?) ORDER BY id LIMIT 50", iso);
    const mailer = app.mailer || { name: "log", send: async (m) => { if (process.env.TADQEEQ_LOG_EMAIL === "1") console.log("[email]", m.to_email, "|", m.subject, "\n" + m.body + "\n"); } };
    for (const m of due) {
      try { await mailer.send(m); db.run("UPDATE outbox SET sent_at = ? WHERE id = ?", iso, m.id); } catch (e) { console.error("email failed", m.id, e && e.message); }
    }
    return due.length;
  };
};
