"use strict";
/* Tadqeeq pilot data layer. node:sqlite (built into Node 22.5+), one file per
   school deployment. The schema follows map v2.1 section F1; the Postgres /
   Supabase version of the same tables is in supabase/schema.sql. */
const { DatabaseSync } = require("node:sqlite");
const fs = require("fs");
const path = require("path");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS schools (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS academic_years (
  id INTEGER PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS terms (
  id INTEGER PRIMARY KEY, year_id INTEGER NOT NULL REFERENCES academic_years(id), number INTEGER NOT NULL,
  name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0, reporting_date TEXT);
CREATE TABLE IF NOT EXISTS grades (
  id INTEGER PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY, grade_id INTEGER NOT NULL REFERENCES grades(id), year_id INTEGER NOT NULL REFERENCES academic_years(id), name TEXT NOT NULL,
  UNIQUE(grade_id, year_id, name));
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), student_code TEXT NOT NULL,
  name_en TEXT NOT NULL, name_ar TEXT, archived_at TEXT, UNIQUE(school_id, student_code));
CREATE TABLE IF NOT EXISTS enrolments (
  id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id), section_id INTEGER NOT NULL REFERENCES sections(id),
  year_id INTEGER NOT NULL REFERENCES academic_years(id), active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  password_hash TEXT, totp_secret TEXT, is_admin INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), purpose TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL, totp_pending INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY, school_id INTEGER NOT NULL REFERENCES schools(id), name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY, department_id INTEGER NOT NULL REFERENCES departments(id), name TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT 'other', lead_user_id INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS teaching_assignments (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), branch_id INTEGER NOT NULL REFERENCES branches(id),
  section_id INTEGER NOT NULL REFERENCES sections(id), UNIQUE(user_id, branch_id, section_id));
CREATE TABLE IF NOT EXISTS outcomes (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), code TEXT NOT NULL, text TEXT NOT NULL,
  archived_at TEXT, UNIQUE(branch_id, code));
CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), grade_id INTEGER NOT NULL REFERENCES grades(id),
  term_id INTEGER NOT NULL REFERENCES terms(id), title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
  published_at TEXT, UNIQUE(branch_id, grade_id, term_id));
CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id), position INTEGER NOT NULL, title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY, unit_id INTEGER NOT NULL REFERENCES units(id), position INTEGER NOT NULL, title TEXT NOT NULL,
  week TEXT, vocabulary TEXT, resources TEXT, outcome_ids TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS course_spec_uploads (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id), user_id INTEGER NOT NULL REFERENCES users(id),
  draft TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'review', created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS teacher_notes (
  lesson_id INTEGER NOT NULL REFERENCES lessons(id), user_id INTEGER NOT NULL REFERENCES users(id), note TEXT NOT NULL,
  PRIMARY KEY (lesson_id, user_id));
CREATE TABLE IF NOT EXISTS lesson_progress (
  lesson_id INTEGER NOT NULL REFERENCES lessons(id), section_id INTEGER NOT NULL REFERENCES sections(id),
  taught_on TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), PRIMARY KEY (lesson_id, section_id));
CREATE TABLE IF NOT EXISTS assessments (
  id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id), section_id INTEGER NOT NULL REFERENCES sections(id),
  type TEXT NOT NULL CHECK (type IN ('quiz','end_of_term')), title TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'draft',
  version INTEGER NOT NULL DEFAULT 1, duration_minutes INTEGER, sat_on TEXT, stated_total REAL,
  outcome_ids TEXT NOT NULL DEFAULT '[]', lesson_ids TEXT NOT NULL DEFAULT '[]',
  boundaries TEXT, sitting_override_reason TEXT, exported_at TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS assessment_items (
  id INTEGER PRIMARY KEY, assessment_id INTEGER NOT NULL REFERENCES assessments(id), position INTEGER NOT NULL,
  n TEXT NOT NULL, text TEXT NOT NULL, options TEXT, marks REAL, key TEXT, rubric TEXT,
  kind TEXT NOT NULL DEFAULT 'open' CHECK (kind IN ('mcq','numeric','open','writing')), has_diagram INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS moderation_runs (
  id INTEGER PRIMARY KEY, assessment_id INTEGER NOT NULL REFERENCES assessments(id), result TEXT NOT NULL,
  flags TEXT NOT NULL, decisions TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'flags_ready',
  signed_by INTEGER REFERENCES users(id), signed_at TEXT, created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS student_papers (
  id INTEGER PRIMARY KEY, assessment_id INTEGER NOT NULL REFERENCES assessments(id), student_id INTEGER REFERENCES students(id),
  file_path TEXT NOT NULL, media_type TEXT NOT NULL, pages INTEGER NOT NULL DEFAULT 1, qr_payload TEXT,
  match_method TEXT, match_confidence TEXT, read_name TEXT, read_code TEXT,
  status TEXT NOT NULL DEFAULT 'uploaded', exception_kind TEXT, exception_detail TEXT,
  verified_by INTEGER REFERENCES users(id), verified_at TEXT, sampled INTEGER NOT NULL DEFAULT 0,
  uploaded_by INTEGER REFERENCES users(id), demo_answers TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), deleted_at TEXT);
CREATE TABLE IF NOT EXISTS answer_marks (
  id INTEGER PRIMARY KEY, paper_id INTEGER NOT NULL REFERENCES student_papers(id), item_id INTEGER NOT NULL REFERENCES assessment_items(id),
  answer_text TEXT, legible INTEGER NOT NULL DEFAULT 1, agent_mark REAL, mark REAL, reason TEXT, confidence TEXT,
  source TEXT NOT NULL DEFAULT 'agent', override_reason TEXT, needs_review INTEGER NOT NULL DEFAULT 0, review_reason TEXT,
  verified_by INTEGER REFERENCES users(id), verified_at TEXT, UNIQUE(paper_id, item_id));
CREATE TABLE IF NOT EXISTS results (
  assessment_id INTEGER NOT NULL REFERENCES assessments(id), student_id INTEGER NOT NULL REFERENCES students(id),
  status TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present','absent')), resit INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (assessment_id, student_id));
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY, assessment_id INTEGER NOT NULL REFERENCES assessments(id), version INTEGER NOT NULL,
  action TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), comment TEXT, self_approved INTEGER NOT NULL DEFAULT 0,
  delegated_from INTEGER REFERENCES users(id), snapshot TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS unlock_requests (
  id INTEGER PRIMARY KEY, assessment_id INTEGER NOT NULL REFERENCES assessments(id), requested_by INTEGER NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_by INTEGER REFERENCES users(id), decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS delegations (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), from_user INTEGER NOT NULL REFERENCES users(id),
  to_user INTEGER NOT NULL REFERENCES users(id), starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, text TEXT NOT NULL, link TEXT,
  urgent INTEGER NOT NULL DEFAULT 0, emailed_at TEXT, read_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY, to_email TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, send_after TEXT,
  sent_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS exports (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), grade_id INTEGER NOT NULL REFERENCES grades(id),
  term_id INTEGER NOT NULL REFERENCES terms(id), user_id INTEGER NOT NULL REFERENCES users(id), draft INTEGER NOT NULL,
  file_path TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS scan_links (
  token_hash TEXT PRIMARY KEY, assessment_id INTEGER NOT NULL REFERENCES assessments(id), user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, school_id INTEGER, user_id INTEGER, action TEXT NOT NULL, entity TEXT, entity_id INTEGER,
  detail TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS ix_papers_assessment ON student_papers(assessment_id);
CREATE INDEX IF NOT EXISTS ix_marks_paper ON answer_marks(paper_id);
CREATE INDEX IF NOT EXISTS ix_audit_school ON audit_log(school_id, created_at);
CREATE INDEX IF NOT EXISTS ix_enrol_section ON enrolments(section_id, active);
`;

function open(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  const cache = new Map();
  const prep = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  const clean = (args) => args.map((a) => (a === undefined ? null : typeof a === "boolean" ? (a ? 1 : 0) : a));
  return {
    raw: db,
    get: (sql, ...a) => prep(sql).get(...clean(a)),
    all: (sql, ...a) => prep(sql).all(...clean(a)),
    run: (sql, ...a) => prep(sql).run(...clean(a)),
    insert: (sql, ...a) => Number(prep(sql).run(...clean(a)).lastInsertRowid),
    tx(fn) {
      db.exec("BEGIN");
      try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    close: () => db.close(),
  };
}

module.exports = { open, SCHEMA };
