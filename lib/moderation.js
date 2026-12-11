"use strict";
/* C2 moderation, run on the server inside a school account. A port of the
   prototype's stageExtract/stageCheck (index.html v0.4.3): blind solve,
   code compare, AI judge, unlabelled adjudication, then the same
   deterministic flags from engine.js. The agent never edits the paper. */
const E = require("./engine.js");

const LETTERS = "ABCDEFGH";

async function extract(ai, input) {
  const subject = input.subject || "mathematics";
  const ex = await ai.call("extract", { subject, paperText: input.paperText || "", keyText: input.keyText || "", outcomesText: input.outcomesText || "" }, input.files || []);
  if (ex.is_exam_paper === false || !ex.items || !ex.items.length) {
    const err = new Error("This does not look like an exam paper with questions."); err.code = "not_paper"; throw err;
  }
  ex.items.forEach((it) => { it.n = String(it.n); });
  ex.outcomes = (ex.outcomes || []).filter(Boolean);
  return ex;
}

async function check(ai, ex, opts) {
  const subject = (opts && opts.subject) || "mathematics";
  const duration = opts && opts.durationMinutes;
  const rand = (opts && opts.random) || Math.random;
  const log = [];
  const items = ex.items, outcomes = ex.outcomes || [], res = {}, solvedByN = {}, stats = { selfCorrected: 0, adjudicated: 0 };
  log.push("Solving " + items.length + " questions without the answer key.");
  const sol = await ai.call("solve", { subject, items: items.map((it) => ({ n: it.n, text: it.text, options: it.options || null, marks: it.marks === undefined ? null : it.marks, has_diagram: !!it.has_diagram })), outcomes });
  (sol.solutions || []).forEach((s) => { solvedByN[String(s.n)] = s; });

  const toJudge = [], disputes = [];
  items.forEach((it) => {
    const s = solvedByN[it.n];
    if (!s) { res[it.n] = { status: "unverified", reason: "The agent returned no solution for this question." }; return; }
    const q = E.quickCompare(it, s);
    if (q === "no_key") { res[it.n] = { status: "no_key", agentAnswer: s.answer }; return; }
    if (s.cannot_solve) { res[it.n] = { status: "unverified", reason: "The agent could not solve it: " + s.cannot_solve }; return; }
    if (s.confidence === "low") { res[it.n] = { status: "unverified", agentAnswer: s.answer, reason: "The agent was not confident in its own solution (" + s.answer + "), so it did not judge the key." }; return; }
    if (q === "same") res[it.n] = { status: "match", agentAnswer: s.mcq_letter || s.answer };
    else if (q === "different") disputes.push(it.n);
    else toJudge.push(it.n);
  });
  const byN = {}; items.forEach((it) => { byN[it.n] = it; });

  if (toJudge.length) {
    log.push("Asking a judge whether " + toJudge.length + " answers match the key.");
    const jr = await ai.call("judge", { subject, pairs: toJudge.map((n) => ({ n, question: byN[n].text, A: byN[n].key, B: solvedByN[n].answer })) });
    const vb = {}; (jr.verdicts || []).forEach((v) => { vb[String(v.n)] = v; });
    toJudge.forEach((n) => {
      const v = vb[n];
      if (!v || v.verdict === "cannot_tell") res[n] = { status: "unresolved", agentAnswer: solvedByN[n].answer, reason: "The judge could not tell whether the two answers are the same." };
      else if (v.verdict === "same") res[n] = { status: "match", agentAnswer: solvedByN[n].answer };
      else disputes.push(n);
    });
  }

  if (disputes.length) {
    stats.adjudicated = disputes.length;
    log.push("Second check on question(s) " + disputes.join(", ") + " with both answers unlabelled.");
    const flip = {};
    const cases = disputes.map((n) => {
      const it = byN[n], s = solvedByN[n], keyIsA = rand() < 0.5; flip[n] = keyIsA;
      const agAns = it.options ? (s.mcq_letter || s.answer) : s.answer;
      return { n, question: it.text, options: it.options ? it.options.map((o, i) => LETTERS[i] + ") " + o) : null, A: keyIsA ? it.key : agAns, B: keyIsA ? agAns : it.key };
    });
    const ar = await ai.call("adjudicate", { subject, cases });
    const rb = {}; (ar.rulings || []).forEach((r) => { rb[String(r.n)] = r; });
    disputes.forEach((n) => {
      const r = rb[n], s = solvedByN[n], it = byN[n], agAns = it.options ? (s.mcq_letter || s.answer) : s.answer;
      if (!r) { res[n] = { status: "unresolved", agentAnswer: agAns, reason: "The second check returned nothing." }; return; }
      const picksKey = (r.correct === "A" && flip[n]) || (r.correct === "B" && !flip[n]);
      const picksAgent = (r.correct === "A" && !flip[n]) || (r.correct === "B" && flip[n]);
      if (r.correct === "both") res[n] = { status: "match", agentAnswer: agAns };
      else if (picksKey) { stats.selfCorrected++; res[n] = { status: "match", agentAnswer: r.own_answer }; }
      else if (picksAgent) res[n] = { status: "key_error", agentAnswer: agAns, working: r.working || s.working };
      else res[n] = { status: "unresolved", agentAnswer: agAns, working: r.working, reason: "The second check got a third answer: " + r.own_answer + "." };
    });
  }

  log.push("Checking marks, numbering, duplicates, outcome coverage, thinking levels, timing and subject rules in code.");
  const marks = E.marksCheck(items, ex.stated_total), numbering = E.numbering(items), cov = E.coverage(items, outcomes, solvedByN), lv = E.levels(items, solvedByN);
  const duplicates = E.duplicateQuestions(items);
  const time = E.timeCheck(items, solvedByN, duration);
  const flags = E.buildFlags({ items, solvedByN, results: res, marks, numbering, coverage: cov, levels: lv, duplicates, time, subject });
  return { results: res, solvedByN, marks, coverage: cov, levels: lv, duplicates, time, flags, stats, log };
}

/* Corrected key: the key with every accepted key flag applied. The teacher's
   decision is what changes the key, never the agent alone. */
function correctedKey(items, flags, decisions) {
  const fix = {};
  flags.forEach((f) => {
    if (decisions[f.id] !== "accepted" || !f.item) return;
    if (f.kind === "key" || f.kind === "nokey") { const m = /:\s*(.+)$/.exec(f.fix || ""); if (m && f.kind === "key") fix[f.item] = m[1].replace(/^The agent's solution:\s*/, ""); }
  });
  return items.map((it) => (fix[it.n] !== undefined ? Object.assign({}, it, { key: fix[it.n], key_changed_from: it.key }) : it));
}

function inferKind(it) {
  if (it.options && it.options.length) return "mcq";
  if (E.parseSingleNumber(it.key) !== null && !(Number(it.marks) >= 4)) return "numeric";
  if (Number(it.marks) >= 4 && E.isWritingTask(it)) return "writing";
  return "open";
}

module.exports = { extract, check, correctedKey, inferKind, signoffState: E.signoffState };
