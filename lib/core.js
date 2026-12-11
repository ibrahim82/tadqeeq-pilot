"use strict";
/* Shared rules: permissions (B3/B4), audit (F4), notifications (H2),
   school days and default settings. Every route goes through these. */
const { DEFAULT_BOUNDARIES } = require("./marking.js");

class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };

const DEFAULT_SETTINGS = {
  weighting: { quiz: 40, end_of_term: 60 },          // C5, approved default
  boundaries: DEFAULT_BOUNDARIES,                     // I2 default: A–E + %
  deadlines: { moderation_before_sitting: 3, lead_sign: 2, scan_after_sitting: 2, review_after_scan: 3, approve_after_submit: 2 }, // H2
  quiz_count: null,                                   // I2: set in onboarding wizard
  quiet_hours: { from: 21, to: 7 },
  digest: false,
  delegation_max_days: 30,                            // I2 default
  quiz_sample_pct: 10,                                // C6
  export_columns: ["student_id", "name", "section", "quizzes", "quiz_avg", "end_of_term", "term_pct", "grade"],
  admin_paper_access: "aggregates_only",              // I2 default
};
function settingsOf(db, schoolId) {
  const row = db.get("SELECT settings FROM schools WHERE id = ?", schoolId);
  const s = row ? JSON.parse(row.settings || "{}") : {};
  return Object.assign({}, DEFAULT_SETTINGS, s, { weighting: Object.assign({}, DEFAULT_SETTINGS.weighting, s.weighting), deadlines: Object.assign({}, DEFAULT_SETTINGS.deadlines, s.deadlines) });
}

/* ---- time (Asia/Dubai is UTC+4 all year) ---- */
const DUBAI_OFFSET_H = 4;
function dubaiParts(d) { const x = new Date(d.getTime() + DUBAI_OFFSET_H * 3600e3); return { day: x.getUTCDay(), hour: x.getUTCHours(), date: x.toISOString().slice(0, 10) }; }
function isSchoolDay(dateStr) { const d = new Date(dateStr + "T00:00:00Z").getUTCDay(); return d !== 0 && d !== 6; } // UAE weekend Sat–Sun
function addSchoolDays(dateStr, n) {
  let d = new Date(dateStr + "T00:00:00Z"); let left = Math.abs(n); const step = n < 0 ? -1 : 1;
  while (left > 0) { d = new Date(d.getTime() + step * 86400e3); if (isSchoolDay(d.toISOString().slice(0, 10))) left--; }
  return d.toISOString().slice(0, 10);
}
function inQuietHours(now, qh) {
  const p = dubaiParts(now);
  if (p.day === 0 || p.day === 6) return true;
  const q = qh || DEFAULT_SETTINGS.quiet_hours;
  return p.hour >= q.from || p.hour < q.to;
}
function nextSendTime(now, qh) {
  let t = new Date(now.getTime());
  for (let i = 0; i < 24 * 8 && inQuietHours(t, qh); i++) t = new Date(t.getTime() + 3600e3);
  return new Date(Math.floor(t.getTime() / 3600e3) * 3600e3).toISOString();
}

/* ---- roles ---- */
function roleContext(db, user, now) {
  const iso = (now || new Date()).toISOString();
  const lead = db.all("SELECT id FROM branches WHERE lead_user_id = ?", user.id).map((r) => r.id);
  const delegated = db.all("SELECT branch_id, from_user FROM delegations WHERE to_user = ? AND revoked_at IS NULL AND starts_at <= ? AND ends_at > ?", user.id, iso, iso);
  const teach = db.all("SELECT branch_id, section_id FROM teaching_assignments WHERE user_id = ?", user.id);
  return {
    isAdmin: !!user.is_admin,
    leadBranches: new Set(lead),
    delegatedBranches: new Map(delegated.map((d) => [d.branch_id, d.from_user])),
    teaches: teach,
  };
}
function isLead(rc, branchId) { return rc.leadBranches.has(branchId) || rc.delegatedBranches.has(branchId); }
function teachesSection(rc, branchId, sectionId) { return rc.teaches.some((t) => t.branch_id === branchId && t.section_id === sectionId); }
function canViewBranch(rc, branchId) { return rc.isAdmin || isLead(rc, branchId) || rc.teaches.some((t) => t.branch_id === branchId); }

function assessmentCtx(db, id) {
  const a = db.get(`SELECT a.*, c.branch_id, c.grade_id, c.term_id, c.title AS course_title, b.subject, b.name AS branch_name, b.lead_user_id,
      s.name AS section_name, g.name AS grade_name
    FROM assessments a JOIN courses c ON c.id = a.course_id JOIN branches b ON b.id = c.branch_id
    JOIN sections s ON s.id = a.section_id JOIN grades g ON g.id = s.grade_id WHERE a.id = ?`, id);
  if (!a) fail(404, "That assessment does not exist.");
  return a;
}
/* access: "meta" (title/state/aggregates), "papers" (open student papers and marks), "teach" (edit), "approve" */
function requireAssessment(db, rc, a, access) {
  const teacher = teachesSection(rc, a.branch_id, a.section_id);
  const lead = isLead(rc, a.branch_id);
  const ok = {
    meta: teacher || lead || rc.isAdmin,
    papers: teacher || lead,            // I2 default: admin sees aggregates only
    teach: teacher,
    approve: lead,
  }[access];
  if (!ok) fail(403, access === "papers" && rc.isAdmin ? "School admins see results only. Student papers are open to the section teacher and branch lead." : "You don't have access to this.");
  return { teacher, lead };
}

/* ---- audit and notifications ---- */
function audit(db, ctx, action, entity, entityId, detail) {
  db.run("INSERT INTO audit_log (school_id, user_id, action, entity, entity_id, detail, created_at) VALUES (?,?,?,?,?,?,?)",
    ctx.schoolId || null, ctx.userId || null, action, entity || null, entityId || null, detail === undefined ? null : JSON.stringify(detail), ctx.nowIso || new Date().toISOString());
}
function notify(db, ctx, userIds, kind, text, link, urgent) {
  const now = ctx.now || new Date();
  const ids = [...new Set((userIds || []).filter(Boolean))];
  const settings = settingsOf(db, ctx.schoolId);
  for (const uid of ids) {
    if (uid === ctx.userId) continue;
    db.run("INSERT INTO notifications (user_id, kind, text, link, urgent, created_at) VALUES (?,?,?,?,?,?)", uid, kind, text, link || null, urgent ? 1 : 0, now.toISOString());
    const u = db.get("SELECT email, active FROM users WHERE id = ?", uid);
    if (!u || !u.active || settings.digest) continue;
    const sendAfter = urgent ? now.toISOString() : nextSendTime(now, settings.quiet_hours);
    db.run("INSERT INTO outbox (to_email, subject, body, send_after, created_at) VALUES (?,?,?,?,?)", u.email, "Tadqeeq: " + text.slice(0, 80), text + (link ? "\n\nOpen: " + link : ""), sendAfter, now.toISOString());
  }
}

function json(v, fallback) { try { return v === null || v === undefined ? fallback : JSON.parse(v); } catch (e) { return fallback; } }

module.exports = { HttpError, fail, DEFAULT_SETTINGS, settingsOf, addSchoolDays, isSchoolDay, inQuietHours, nextSendTime, dubaiParts,
  roleContext, isLead, teachesSection, canViewBranch, assessmentCtx, requireAssessment, audit, notify, json };
