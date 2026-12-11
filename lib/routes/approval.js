"use strict";
/* C5: submit -> lead approves (quiz and end-of-term) or returns with comment.
   Approved marks lock; corrections go through an unlock request and a new
   version. Delegation (B3) is time-bound; self-approval is flagged (B4). */
const C = require("../core.js");

module.exports = function (app) {
  const { db } = app;

  function snapshot(a) {
    const g = app.grid(a);
    return g.students.map((s) => ({ student_id: s.student_id, code: s.student_code, status: s.status, total: s.total === undefined ? null : s.total, grade: s.grade || null }));
  }

  app.route("POST", "/api/assessments/:id/submit", (ctx) => {
    const a = app.loadAssessment(ctx, "teach");
    const r = app.readiness(a);
    if (!r.ready) C.fail(409, "Not ready to submit yet.", { blockers: r.blockers });
    db.tx(() => {
      db.insert("INSERT INTO approvals (assessment_id, version, action, user_id, comment, snapshot, created_at) VALUES (?,?,?,?,?,?,?)", a.id, a.version, "submit", ctx.userId, null, JSON.stringify(snapshot(a)), ctx.nowIso);
      app.setState(ctx, a, "submitted");
    });
    C.notify(db, ctx, app.leadsOf(a, ctx.now), "approval_request", "Marks for " + a.title + " (" + a.grade_name + a.section_name + ") are ready for your approval.", "/#/assessments/" + a.id);
  });

  app.route("POST", "/api/assessments/:id/approve", (ctx) => {
    const a = app.loadAssessment(ctx, "approve");
    if (a.state !== "submitted") C.fail(409, "There are no submitted marks to approve.");
    if (!a.boundaries) C.fail(409, "Set the grade boundaries for this assessment before approving.", { needs: "boundaries" });
    const g = app.grid(a);
    const unchecked = g.students.filter((s) => s.borderline && !s.verified);
    if (unchecked.length) C.fail(409, unchecked.length + " borderline paper(s) were not re-checked by the teacher. Return the marks for a re-check.");
    const editedByApprover = db.get(`SELECT COUNT(*) AS n FROM answer_marks m JOIN student_papers p ON p.id = m.paper_id WHERE p.assessment_id = ? AND m.source = 'teacher' AND m.verified_by = ?`, a.id, ctx.userId).n;
    if (ctx.rc.isAdmin && !ctx.rc.leadBranches.has(a.branch_id) && editedByApprover) C.fail(409, "An admin can't be the only approver of marks they changed. Ask the branch lead to approve.");
    const self = a._who.teacher || editedByApprover > 0;
    const delegatedFrom = ctx.rc.leadBranches.has(a.branch_id) ? null : ctx.rc.delegatedBranches.get(a.branch_id) || null;
    db.tx(() => {
      db.insert("INSERT INTO approvals (assessment_id, version, action, user_id, comment, self_approved, delegated_from, snapshot, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        a.id, a.version, "approve", ctx.userId, ctx.body.comment ? String(ctx.body.comment).slice(0, 2000) : null, self ? 1 : 0, delegatedFrom, JSON.stringify(snapshot(a)), ctx.nowIso);
      app.setState(ctx, a, "locked", { approved: true, self_approved: self, delegated_from: delegatedFrom });
    });
    if (self) C.audit(db, ctx, "approval.self_approved", "assessment", a.id, { version: a.version });
    C.notify(db, ctx, [a.created_by], "approved", "Marks for " + a.title + " were approved and locked.", "/#/assessments/" + a.id);
    return { self_approved: self };
  });

  app.route("POST", "/api/assessments/:id/return", (ctx) => {
    const a = app.loadAssessment(ctx, "approve");
    if (a.state !== "submitted") C.fail(409, "There are no submitted marks to return.");
    const comment = String(ctx.body.comment || "").trim();
    if (!comment) C.fail(400, "Write a comment for the teacher.");
    db.tx(() => {
      db.insert("INSERT INTO approvals (assessment_id, version, action, user_id, comment, created_at) VALUES (?,?,?,?,?,?)", a.id, a.version, "return", ctx.userId, comment.slice(0, 2000), ctx.nowIso);
      app.setState(ctx, a, "returned");
    });
    C.notify(db, ctx, [a.created_by], "returned", "Marks for " + a.title + " were returned: " + comment.slice(0, 200), "/#/assessments/" + a.id);
  });

  app.route("POST", "/api/assessments/:id/unlock-request", (ctx) => {
    const a = app.loadAssessment(ctx, "teach");
    if (!["locked", "exported"].includes(a.state)) C.fail(409, "These marks are not locked.");
    if (db.get("SELECT id FROM unlock_requests WHERE assessment_id = ? AND status = 'pending'", a.id)) C.fail(409, "An unlock request is already waiting.");
    const reason = String(ctx.body.reason || "").trim(); if (!reason) C.fail(400, "Say what needs correcting.");
    const id = db.insert("INSERT INTO unlock_requests (assessment_id, requested_by, reason, created_at) VALUES (?,?,?,?)", a.id, ctx.userId, reason.slice(0, 2000), ctx.nowIso);
    C.audit(db, ctx, "unlock.request", "assessment", a.id, { reason });
    C.notify(db, ctx, app.leadsOf(a, ctx.now), "unlock_request", "Unlock requested for " + a.title + ": " + reason.slice(0, 200), "/#/assessments/" + a.id);
    return { id };
  });
  app.route("POST", "/api/unlock/:rid/decide", (ctx) => {
    const r = db.get("SELECT * FROM unlock_requests WHERE id = ?", Number(ctx.params.rid));
    if (!r || r.status !== "pending") C.fail(404, "No pending request.");
    ctx.params.id = String(r.assessment_id);
    const a = app.loadAssessment(ctx, "approve");
    const approve = !!ctx.body.approve;
    db.tx(() => {
      db.run("UPDATE unlock_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?", approve ? "approved" : "rejected", ctx.userId, ctx.nowIso, r.id);
      if (approve) {
        db.run("UPDATE assessments SET version = version + 1, exported_at = NULL WHERE id = ?", a.id);
        db.insert("INSERT INTO approvals (assessment_id, version, action, user_id, comment, created_at) VALUES (?,?,?,?,?,?)", a.id, a.version + 1, "unlock", ctx.userId, r.reason, ctx.nowIso);
        app.setState(ctx, a, "review", { version: a.version + 1 });
      }
    });
    C.audit(db, ctx, approve ? "unlock.approved" : "unlock.rejected", "assessment", a.id, { request: r.id });
    C.notify(db, ctx, [r.requested_by], "unlock_decided", "Your unlock request for " + a.title + " was " + (approve ? "approved. Correct the marks and submit again." : "declined."), "/#/assessments/" + a.id);
  });

  /* ---- delegation: leave cover, max 30 days (I2 default), auto-expires ---- */
  app.route("GET", "/api/delegations", (ctx) => ({ delegations: db.all(`SELECT d.*, b.name AS branch, fu.name AS from_name, tu.name AS to_name FROM delegations d JOIN branches b ON b.id = d.branch_id
    JOIN users fu ON fu.id = d.from_user JOIN users tu ON tu.id = d.to_user WHERE (d.from_user = ? OR d.to_user = ?) ORDER BY d.id DESC`, ctx.userId, ctx.userId) }));
  app.route("POST", "/api/delegations", (ctx) => {
    const b = app.ownedBy("branches", ctx.body.branch_id, null, ctx);
    if (!ctx.rc.leadBranches.has(b)) C.fail(403, "Only the branch lead can delegate approval.");
    const to = app.ownedBy("users", ctx.body.to_user, null, ctx);
    if (to === ctx.userId) C.fail(400, "Choose someone else.");
    const target = db.get("SELECT is_admin FROM users WHERE id = ?", to);
    const isLeadElsewhere = db.get("SELECT id FROM branches WHERE lead_user_id = ?", to);
    if (!target.is_admin && !isLeadElsewhere) C.fail(400, "Approval can be delegated to another lead teacher or the school admin.");
    const start = new Date(ctx.body.starts_at || ctx.nowIso), end = new Date(ctx.body.ends_at);
    const max = C.settingsOf(db, ctx.schoolId).delegation_max_days;
    if (!(end > start)) C.fail(400, "The end date must be after the start date.");
    if (end - start > max * 86400e3) C.fail(400, "Delegation can last at most " + max + " days.");
    const id = db.insert("INSERT INTO delegations (branch_id, from_user, to_user, starts_at, ends_at, created_at) VALUES (?,?,?,?,?,?)", b, ctx.userId, to, start.toISOString(), end.toISOString(), ctx.nowIso);
    C.audit(db, ctx, "delegation.create", "delegation", id, { branch_id: b, to_user: to, starts_at: start.toISOString(), ends_at: end.toISOString() });
    C.notify(db, ctx, [to], "delegation", "You can approve marks for a branch until " + end.toISOString().slice(0, 10) + " (leave cover).", "/#/lead");
    return { id };
  });
  app.route("DELETE", "/api/delegations/:id", (ctx) => {
    const d = db.get("SELECT * FROM delegations WHERE id = ? AND from_user = ?", Number(ctx.params.id), ctx.userId);
    if (!d) C.fail(404, "Not found.");
    db.run("UPDATE delegations SET revoked_at = ? WHERE id = ?", ctx.nowIso, d.id);
    C.audit(db, ctx, "delegation.revoke", "delegation", d.id, null);
  });

  /* ---- lead dashboard (E2) ---- */
  app.route("GET", "/api/lead/dashboard", (ctx) => {
    const branchIds = [...new Set([...ctx.rc.leadBranches, ...ctx.rc.delegatedBranches.keys()])];
    if (!branchIds.length) C.fail(403, "You are not a lead teacher.");
    const q = branchIds.map(() => "?").join(",");
    const assessments = db.all(`SELECT a.id, a.title, a.type, a.state, a.version, c.branch_id, b.name AS branch, g.name || s.name AS section, u.name AS teacher,
        (SELECT status FROM moderation_runs m WHERE m.assessment_id = a.id ORDER BY m.id DESC LIMIT 1) AS moderation,
        (SELECT self_approved FROM approvals ap WHERE ap.assessment_id = a.id AND ap.action = 'approve' ORDER BY ap.id DESC LIMIT 1) AS self_approved,
        a.sitting_override_reason
      FROM assessments a JOIN courses c ON c.id = a.course_id JOIN branches b ON b.id = c.branch_id JOIN sections s ON s.id = a.section_id
      JOIN grades g ON g.id = s.grade_id JOIN users u ON u.id = a.created_by WHERE c.branch_id IN (${q}) ORDER BY a.id DESC`, ...branchIds);
    const withAvg = assessments.map((x) => {
      const full = C.assessmentCtx(db, x.id);
      const g = app.grid(full);
      return Object.assign(x, { average: g.average, scanned: g.students.filter((s) => s.paper_id).length, students: g.students.length });
    });
    const teachers = db.all(`SELECT DISTINCT u.id, u.name, b.name AS branch, g.name || s.name AS section FROM teaching_assignments t JOIN users u ON u.id = t.user_id
      JOIN branches b ON b.id = t.branch_id JOIN sections s ON s.id = t.section_id JOIN grades g ON g.id = s.grade_id WHERE t.branch_id IN (${q}) ORDER BY u.name`, ...branchIds);
    const pacing = db.all(`SELECT c.id AS course_id, c.title, g2.name || s.name AS section, s.id AS section_id,
        (SELECT COUNT(*) FROM lessons l JOIN units u ON u.id = l.unit_id WHERE u.course_id = c.id) AS lessons,
        (SELECT COUNT(*) FROM lesson_progress lp JOIN lessons l ON l.id = lp.lesson_id JOIN units u ON u.id = l.unit_id WHERE u.course_id = c.id AND lp.section_id = s.id) AS taught
      FROM courses c JOIN sections s ON s.grade_id = c.grade_id JOIN grades g2 ON g2.id = s.grade_id JOIN terms t ON t.id = c.term_id
      WHERE c.branch_id IN (${q}) AND t.active = 1 ORDER BY c.title, section`, ...branchIds);
    const unlocks = db.all(`SELECT r.*, a.title, u.name AS requested_by_name FROM unlock_requests r JOIN assessments a ON a.id = r.assessment_id JOIN courses c ON c.id = a.course_id
      JOIN users u ON u.id = r.requested_by WHERE r.status = 'pending' AND c.branch_id IN (${q})`, ...branchIds);
    return {
      branches: branchIds.map((id) => Object.assign(db.get("SELECT id, name, subject FROM branches WHERE id = ?", id), { delegated: !ctx.rc.leadBranches.has(id) })),
      pendingApprovals: withAvg.filter((x) => x.state === "submitted"),
      moderationQueue: withAvg.filter((x) => x.moderation === "awaiting_sign"),
      unlocks, teachers, pacing,
      assessments: withAvg,
      selfApproved: withAvg.filter((x) => x.self_approved),
      overrides: withAvg.filter((x) => x.sitting_override_reason),
    };
  });
};
