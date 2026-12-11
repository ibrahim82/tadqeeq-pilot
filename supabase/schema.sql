-- Tadqeeq pilot: Postgres / Supabase version of lib/db.js (map v2.1 F1).
-- STATUS: loads cleanly on a local Postgres 16 (34 tables, RLS on); not yet run on Supabase. Run it on a
-- new, empty project only after Mohammad says yes to creating one.
--
-- How access works: the Tadqeeq server does all sign-in and role checks itself
-- (lib/auth.js, lib/core.js) and connects with the server-only key. Row level
-- security is switched ON for every table with NO policies, so the public
-- (anon) key can read or write nothing. Never put the server key in the browser.
-- Dates are kept as ISO text, as in the SQLite version, so the code is unchanged.
-- Before moving: the app uses node:sqlite calls (db.get/all/run/insert/tx);
-- swapping to Postgres needs a small adapter (pg) and "?" -> "$1" parameters.
create table if not exists schools (
  id bigint generated always as identity primary key, name text NOT NULL,
  settings text NOT NULL DEFAULT '{}', created_at text NOT NULL default now()::text);
create table if not exists academic_years (
  id bigint generated always as identity primary key, school_id bigint NOT NULL REFERENCES schools(id), name text NOT NULL, active bigint NOT NULL DEFAULT 1);
create table if not exists terms (
  id bigint generated always as identity primary key, year_id bigint NOT NULL REFERENCES academic_years(id), number bigint NOT NULL,
  name text NOT NULL, active bigint NOT NULL DEFAULT 0, reporting_date text);
create table if not exists grades (
  id bigint generated always as identity primary key, school_id bigint NOT NULL REFERENCES schools(id), name text NOT NULL);
create table if not exists sections (
  id bigint generated always as identity primary key, grade_id bigint NOT NULL REFERENCES grades(id), year_id bigint NOT NULL REFERENCES academic_years(id), name text NOT NULL,
  UNIQUE(grade_id, year_id, name));
create table if not exists students (
  id bigint generated always as identity primary key, school_id bigint NOT NULL REFERENCES schools(id), student_code text NOT NULL,
  name_en text NOT NULL, name_ar text, archived_at text, UNIQUE(school_id, student_code));
create table if not exists enrolments (
  id bigint generated always as identity primary key, student_id bigint NOT NULL REFERENCES students(id), section_id bigint NOT NULL REFERENCES sections(id),
  year_id bigint NOT NULL REFERENCES academic_years(id), active bigint NOT NULL DEFAULT 1, created_at text NOT NULL default now()::text);
create table if not exists users (
  id bigint generated always as identity primary key, school_id bigint NOT NULL REFERENCES schools(id), email text NOT NULL UNIQUE, name text NOT NULL,
  password_hash text, totp_secret text, is_admin bigint NOT NULL DEFAULT 0, active bigint NOT NULL DEFAULT 1,
  created_at text NOT NULL default now()::text);
create table if not exists invites (
  token_hash text PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id), purpose text NOT NULL, expires_at text NOT NULL, used_at text);
create table if not exists sessions (
  token_hash text PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id), expires_at text NOT NULL, totp_pending bigint NOT NULL DEFAULT 0);
create table if not exists departments (
  id bigint generated always as identity primary key, school_id bigint NOT NULL REFERENCES schools(id), name text NOT NULL);
create table if not exists branches (
  id bigint generated always as identity primary key, department_id bigint NOT NULL REFERENCES departments(id), name text NOT NULL,
  subject text NOT NULL DEFAULT 'other', lead_user_id bigint REFERENCES users(id));
create table if not exists teaching_assignments (
  id bigint generated always as identity primary key, user_id bigint NOT NULL REFERENCES users(id), branch_id bigint NOT NULL REFERENCES branches(id),
  section_id bigint NOT NULL REFERENCES sections(id), UNIQUE(user_id, branch_id, section_id));
create table if not exists outcomes (
  id bigint generated always as identity primary key, branch_id bigint NOT NULL REFERENCES branches(id), code text NOT NULL, text text NOT NULL,
  archived_at text, UNIQUE(branch_id, code));
create table if not exists courses (
  id bigint generated always as identity primary key, branch_id bigint NOT NULL REFERENCES branches(id), grade_id bigint NOT NULL REFERENCES grades(id),
  term_id bigint NOT NULL REFERENCES terms(id), title text NOT NULL, status text NOT NULL DEFAULT 'draft',
  published_at text, UNIQUE(branch_id, grade_id, term_id));
create table if not exists units (
  id bigint generated always as identity primary key, course_id bigint NOT NULL REFERENCES courses(id), position bigint NOT NULL, title text NOT NULL);
create table if not exists lessons (
  id bigint generated always as identity primary key, unit_id bigint NOT NULL REFERENCES units(id), position bigint NOT NULL, title text NOT NULL,
  week text, vocabulary text, resources text, outcome_ids text NOT NULL DEFAULT '[]');
create table if not exists course_spec_uploads (
  id bigint generated always as identity primary key, course_id bigint NOT NULL REFERENCES courses(id), user_id bigint NOT NULL REFERENCES users(id),
  draft text NOT NULL, status text NOT NULL DEFAULT 'review', created_at text NOT NULL default now()::text);
create table if not exists teacher_notes (
  lesson_id bigint NOT NULL REFERENCES lessons(id), user_id bigint NOT NULL REFERENCES users(id), note text NOT NULL,
  PRIMARY KEY (lesson_id, user_id));
create table if not exists lesson_progress (
  lesson_id bigint NOT NULL REFERENCES lessons(id), section_id bigint NOT NULL REFERENCES sections(id),
  taught_on text NOT NULL, user_id bigint NOT NULL REFERENCES users(id), PRIMARY KEY (lesson_id, section_id));
create table if not exists assessments (
  id bigint generated always as identity primary key, course_id bigint NOT NULL REFERENCES courses(id), section_id bigint NOT NULL REFERENCES sections(id),
  type text NOT NULL CHECK (type IN ('quiz','end_of_term')), title text NOT NULL, state text NOT NULL DEFAULT 'draft',
  version bigint NOT NULL DEFAULT 1, duration_minutes bigint, sat_on text, stated_total numeric,
  outcome_ids text NOT NULL DEFAULT '[]', lesson_ids text NOT NULL DEFAULT '[]',
  boundaries text, sitting_override_reason text, exported_at text,
  created_by bigint NOT NULL REFERENCES users(id), created_at text NOT NULL default now()::text);
create table if not exists assessment_items (
  id bigint generated always as identity primary key, assessment_id bigint NOT NULL REFERENCES assessments(id), position bigint NOT NULL,
  n text NOT NULL, text text NOT NULL, options text, marks numeric, key text, rubric text,
  kind text NOT NULL DEFAULT 'open' CHECK (kind IN ('mcq','numeric','open','writing')), has_diagram bigint NOT NULL DEFAULT 0);
create table if not exists moderation_runs (
  id bigint generated always as identity primary key, assessment_id bigint NOT NULL REFERENCES assessments(id), result text NOT NULL,
  flags text NOT NULL, decisions text NOT NULL DEFAULT '{}', status text NOT NULL DEFAULT 'flags_ready',
  signed_by bigint REFERENCES users(id), signed_at text, created_by bigint REFERENCES users(id),
  created_at text NOT NULL default now()::text);
create table if not exists student_papers (
  id bigint generated always as identity primary key, assessment_id bigint NOT NULL REFERENCES assessments(id), student_id bigint REFERENCES students(id),
  file_path text NOT NULL, media_type text NOT NULL, pages bigint NOT NULL DEFAULT 1, qr_payload text,
  match_method text, match_confidence text, read_name text, read_code text,
  status text NOT NULL DEFAULT 'uploaded', exception_kind text, exception_detail text,
  verified_by bigint REFERENCES users(id), verified_at text, sampled bigint NOT NULL DEFAULT 0,
  uploaded_by bigint REFERENCES users(id), demo_answers text, created_at text NOT NULL default now()::text, deleted_at text);
create table if not exists answer_marks (
  id bigint generated always as identity primary key, paper_id bigint NOT NULL REFERENCES student_papers(id), item_id bigint NOT NULL REFERENCES assessment_items(id),
  answer_text text, legible bigint NOT NULL DEFAULT 1, agent_mark numeric, mark numeric, reason text, confidence text,
  source text NOT NULL DEFAULT 'agent', override_reason text, needs_review bigint NOT NULL DEFAULT 0, review_reason text,
  verified_by bigint REFERENCES users(id), verified_at text, UNIQUE(paper_id, item_id));
create table if not exists results (
  assessment_id bigint NOT NULL REFERENCES assessments(id), student_id bigint NOT NULL REFERENCES students(id),
  status text NOT NULL DEFAULT 'present' CHECK (status IN ('present','absent')), resit bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (assessment_id, student_id));
create table if not exists approvals (
  id bigint generated always as identity primary key, assessment_id bigint NOT NULL REFERENCES assessments(id), version bigint NOT NULL,
  action text NOT NULL, user_id bigint NOT NULL REFERENCES users(id), comment text, self_approved bigint NOT NULL DEFAULT 0,
  delegated_from bigint REFERENCES users(id), snapshot text, created_at text NOT NULL default now()::text);
create table if not exists unlock_requests (
  id bigint generated always as identity primary key, assessment_id bigint NOT NULL REFERENCES assessments(id), requested_by bigint NOT NULL REFERENCES users(id),
  reason text NOT NULL, status text NOT NULL DEFAULT 'pending', decided_by bigint REFERENCES users(id), decided_at text,
  created_at text NOT NULL default now()::text);
create table if not exists delegations (
  id bigint generated always as identity primary key, branch_id bigint NOT NULL REFERENCES branches(id), from_user bigint NOT NULL REFERENCES users(id),
  to_user bigint NOT NULL REFERENCES users(id), starts_at text NOT NULL, ends_at text NOT NULL, revoked_at text,
  created_at text NOT NULL default now()::text);
create table if not exists notifications (
  id bigint generated always as identity primary key, user_id bigint NOT NULL REFERENCES users(id), kind text NOT NULL, text text NOT NULL, link text,
  urgent bigint NOT NULL DEFAULT 0, emailed_at text, read_at text, created_at text NOT NULL default now()::text);
create table if not exists outbox (
  id bigint generated always as identity primary key, to_email text NOT NULL, subject text NOT NULL, body text NOT NULL, send_after text,
  sent_at text, created_at text NOT NULL default now()::text);
create table if not exists exports (
  id bigint generated always as identity primary key, branch_id bigint NOT NULL REFERENCES branches(id), grade_id bigint NOT NULL REFERENCES grades(id),
  term_id bigint NOT NULL REFERENCES terms(id), user_id bigint NOT NULL REFERENCES users(id), draft bigint NOT NULL,
  file_path text NOT NULL, created_at text NOT NULL default now()::text);
create table if not exists scan_links (
  token_hash text PRIMARY KEY, assessment_id bigint NOT NULL REFERENCES assessments(id), user_id bigint NOT NULL REFERENCES users(id),
  expires_at text NOT NULL);
create table if not exists audit_log (
  id bigint generated always as identity primary key, school_id bigint, user_id bigint, action text NOT NULL, entity text, entity_id bigint,
  detail text, created_at text NOT NULL default now()::text);
create index if not exists ix_papers_assessment ON student_papers(assessment_id);
create index if not exists ix_marks_paper ON answer_marks(paper_id);
create index if not exists ix_audit_school ON audit_log(school_id, created_at);
create index if not exists ix_enrol_section ON enrolments(section_id, active);

-- Row level security: on, no policies (server key only).
alter table schools enable row level security;
alter table academic_years enable row level security;
alter table terms enable row level security;
alter table grades enable row level security;
alter table sections enable row level security;
alter table students enable row level security;
alter table enrolments enable row level security;
alter table users enable row level security;
alter table invites enable row level security;
alter table sessions enable row level security;
alter table departments enable row level security;
alter table branches enable row level security;
alter table teaching_assignments enable row level security;
alter table outcomes enable row level security;
alter table courses enable row level security;
alter table units enable row level security;
alter table lessons enable row level security;
alter table course_spec_uploads enable row level security;
alter table teacher_notes enable row level security;
alter table lesson_progress enable row level security;
alter table assessments enable row level security;
alter table assessment_items enable row level security;
alter table moderation_runs enable row level security;
alter table student_papers enable row level security;
alter table answer_marks enable row level security;
alter table results enable row level security;
alter table approvals enable row level security;
alter table unlock_requests enable row level security;
alter table delegations enable row level security;
alter table notifications enable row level security;
alter table outbox enable row level security;
alter table exports enable row level security;
alter table scan_links enable row level security;
alter table audit_log enable row level security;
