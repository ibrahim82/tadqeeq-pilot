# Tadqeeq pilot

The pilot version of Tadqeeq, built from the Whole Structure map v2.1 (Part I decisions win where sections differ). It runs one school, Grade 9 first, with the full quiz and end-of-term loop:

1. School setup: year, terms, grades, sections, departments, subject branches, lead teachers, people, who teaches what, and CSV or Excel imports with a preview (H3, E5).
2. Courses: outcome library, units and lessons, publish to teachers, lesson progress per section, private notes, and an AI draft from the course specification (D1 to D3).
3. Moderation before the sitting: paste or upload the paper and key, check the questions, run the agent (the v0.4.3 prototype engine), accept or dismiss flags, apply key fixes, and the lead signs off.
4. Scanning after the sitting: printable QR headers per student, phone scanning from a QR on the teacher's screen (sharpness and light check, offline queue), or scanner upload. Papers are matched by the signed QR first, then ID, then name; anything unsure goes to the review queue. Tadqeeq never guesses.
5. Agent marking with a review queue: low-confidence, unclear or writing answers are marked amber. Quizzes need a 10% sample and borderline papers verified; end-of-term papers are all verified.
6. Lead approval: grade boundaries, approve and lock, return with a comment, self-approval flagged, leave cover (delegation), unlock as a new version.
7. Excel export: term marks (quizzes 40%, end of term 60%), per assessment, per question, outcome mastery and an audit sheet. Teachers can download a draft; final exports are lead or admin only.

Accounts and roles (B3): school admin, lead teacher, teacher. Optional two-factor sign-in, invite links, password reset, sign-in throttling, deactivation that keeps history, and an audit log of every change.

## Try it on your computer

You need Node 22.5 or newer.

```
npm install
npm run demo
```

Then open http://localhost:8787. The demo builds an invented school (every name is made up) and runs with a simulated AI, so no API key and no real student data are needed. The demo stops in the middle of Quiz 1 for 9A: moderation is signed (it caught a wrong key on question 6), the quiz is sat, and 24 of 25 papers are scanned and marked.

Sign in with any of these, password `demo-pass-2026`:

| Account | Role |
| --- | --- |
| admin@demo.school | School admin |
| huda.teacher@demo.school | Mathematics teacher, 9A and 9B |
| ibrahim.lead@demo.school | Mathematics lead (also teaches 9C) |
| khalid.lead@demo.school | Physics lead |
| reem.teacher@demo.school | English teacher |

A short walk-through:

1. As Huda, open Quiz 1. Use "Demo: scan the remaining papers", check the amber cells and the 10% sample, finish scanning, then submit to the lead.
2. As Ibrahim, open Lead, approve the quiz, then open the course and download the final Excel.
3. As the admin, look at School setup, the imports preview and the Emails tab (the emails Tadqeeq would send).

To start again, delete the `data` folder and run `npm run demo`.

To try the real AI instead of the demo, set `ANTHROPIC_API_KEY` and run `npm start` on a fresh `data` folder; the first visit asks you to create the school and the admin account. Only use invented papers until the school agreement is signed.

## Online demo (Render, free plan)

The free Render service runs `npm run start:demo`: it builds the invented demo school when it starts and uses the simulated AI. The free plan sleeps when nobody uses it and loses its files when it restarts, so the demo school is rebuilt each time and nothing is kept. Use it to show the flow, never for real papers or student data.

For the real pilot, the service needs a paid instance with a persistent disk (set `DATA_DIR` to the disk's path), plus `TADQEEQ_SECRET`, `BASE_URL`, `ANTHROPIC_API_KEY` and `NODE_ENV=production`.

## Tests

```
npm test
```

17 tests pass, covering the prototype engine's 207 checks, the full quiz loop from setup to export and unlock, the end-of-term loop with phone scanning and the server-side QR read, sign-in, 2FA, CSRF, throttling, roles, self-approval, delegation expiry, imports, and the course specification draft.

## Settings

| Variable | What it does |
| --- | --- |
| `PORT` | Port to listen on (default 8787) |
| `DATA_DIR` | Where the database and encrypted files go (default `./data`) |
| `TADQEEQ_SECRET` | 32+ character secret for encryption and QR signing. Required when `NODE_ENV=production`; otherwise one is made in `data/.secret` |
| `BASE_URL` | Public address, used in emails and the phone scan link |
| `AI_PROVIDER` | `anthropic` or `fake`. With no key it falls back to `fake` (demo) |
| `ANTHROPIC_API_KEY`, `TADQEEQ_MODEL`, `TADQEEQ_EFFORT` | AI settings, same as the prototype |
| `TADQEEQ_LOG_EMAIL=1` | Print outgoing emails to the console (email sending is not connected yet) |

## How it is built

Node with no web framework: `server.js` and `lib/` on the server, a single page in `public/` (no inline scripts, strict content security policy). Data is in SQLite (built into Node), one file per school. Scanned papers and exports are stored encrypted (AES-256-GCM). The prototype's moderation engine (`lib/engine.js`, `lib/prompts.js`) is reused unchanged apart from paths.

`supabase/schema.sql` is the same schema for Postgres or Supabase, with row level security on and no public access. It loads on a local Postgres 16; it has not been run on Supabase.

## Open decisions (I2) and the defaults used

| Decision | Default in this build |
| --- | --- |
| What the admin can see | Aggregates only, not individual papers |
| Two-factor sign-in | Optional for each person |
| Leave cover | To another lead or the admin, 30 days at most, ends by itself |
| Grades | A to E with percentages; the lead sets boundaries per assessment |
| Quizzes per term | Set by the admin in Settings |
| AI provider and data retention | Decided later; the demo AI is used until then |
| UAE data residency | Decided later, with hosting |
| Excel layout | Tadqeeq's own layout until the school sends its template |
| Ministry (MOE) format | Later |

## Not in the pilot yet

- Hosting and a real database (waits for Mohammad's yes).
- Real email sending (emails are queued and shown to the admin).
- A native scanner app and automatic page straightening (deskew); the phone page checks sharpness and light only.
- Splitting one big scanned PDF into students by QR (today it is one file per student).
- Arabic screens (Arabic names are supported).
- The school's own Excel template and the MOE format.
- Admin access to individual papers on request, QA double-marking reports and in-app PDF reports.
