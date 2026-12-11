"use strict";
/* AI provider. "anthropic" runs the same structured calls as the prototype
   (server-built prompts, calc tool loop, no open proxy). "fake" answers from
   simple rules so the whole pilot can be tried and tested with no API key:
   it is labelled DEMO in the app and must never be used for real marks. */
const E = require("./engine.js");
const P = require("./prompts.js");

const CALC_TOOL = {
  name: "calc",
  description: "Evaluate one arithmetic expression exactly. Supports + - * / ^ ( ) sqrt() abs() pi. Use it for every calculation instead of mental arithmetic.",
  input_schema: { type: "object", properties: { expression: { type: "string" } }, required: ["expression"], additionalProperties: false },
  strict: true,
};
const MAX_TOOL_ROUNDS = 12;

function parseJSON(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("bad_ai_json");
  return JSON.parse(t.slice(a, b + 1));
}

function anthropicProvider(opts) {
  const Anthropic = require("@anthropic-ai/sdk");
  const client = new Anthropic();
  const model = opts.model || process.env.TADQEEQ_MODEL || "claude-opus-5-5";
  const effort = opts.effort || process.env.TADQEEQ_EFFORT || "medium";
  async function ask({ prompt, files, calc }) {
    const content = [];
    for (const f of files || []) {
      const data = Buffer.isBuffer(f.data) ? f.data.toString("base64") : f.data;
      if (f.media_type === "application/pdf") content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });
      else content.push({ type: "image", source: { type: "base64", media_type: f.media_type, data } });
    }
    content.push({ type: "text", text: prompt });
    const messages = [{ role: "user", content }];
    const toolCalls = [];
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const response = await client.beta.messages.create({
        model, max_tokens: 16000, output_config: { effort },
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        ...(calc ? { tools: [CALC_TOOL] } : {}), messages,
      });
      if (response.stop_reason === "refusal") throw new Error("refused");
      if (response.stop_reason === "max_tokens") throw new Error("too_long");
      const uses = response.content.filter((b) => b.type === "tool_use");
      if (response.stop_reason !== "tool_use" || !uses.length) {
        return { json: parseJSON(response.content.filter((b) => b.type === "text").map((b) => b.text).join("")), toolCalls };
      }
      messages.push({ role: "assistant", content: response.content });
      messages.push({ role: "user", content: uses.map((u) => {
        if (u.name !== "calc" || typeof (u.input && u.input.expression) !== "string" || u.input.expression.length > 500) return { type: "tool_result", tool_use_id: u.id, content: "Unknown tool or bad input.", is_error: true };
        try { const r = E.calc(u.input.expression); toolCalls.push({ expression: u.input.expression, result: r }); return { type: "tool_result", tool_use_id: u.id, content: String(r) }; }
        catch (e) { return { type: "tool_result", tool_use_id: u.id, content: "Error: " + e.message, is_error: true }; }
      }) });
    }
    throw new Error("tool_loop");
  }
  return {
    name: "anthropic", demo: false, model,
    async call(kind, payload, files) {
      const built = build(kind, payload, files);
      return (await ask({ prompt: built.prompt, files, calc: built.calc })).json;
    },
  };
}

function build(kind, p, files) {
  const has = !!(files && files.length);
  switch (kind) {
    case "extract": return { prompt: P.pExtract(p, has), calc: false };
    case "solve": return { prompt: P.pSolve(p), calc: true };
    case "judge": return { prompt: P.pJudge(p), calc: false };
    case "adjudicate": return { prompt: P.pAdjudicate(p), calc: true };
    case "generate": return { prompt: P.pGenerate(p), calc: true };
    case "read_paper": return { prompt: P.pReadPaper(p), calc: false };
    case "mark": return { prompt: P.pMark(p), calc: false };
    case "course_spec": return { prompt: P.pCourseSpec(p, has), calc: false };
    default: throw new Error("bad_request");
  }
}

/* ---------- demo provider ---------- */
function fakeExtract(p) {
  const items = [], keyByN = {};
  String(p.keyText || "").split(/\n/).forEach((l) => { const m = /^\s*(?:Q\s*)?(\d+[a-z]?)[.):\s-]+(.+)$/i.exec(l); if (m) keyByN[m[1]] = m[2].trim(); });
  let cur = null;
  String(p.paperText || "").split(/\n/).forEach((l) => {
    const q = /^\s*(?:Q\s*)?(\d+[a-z]?)[.)]\s+(.+?)(?:\s*\[(\d+(?:\.\d+)?)\s*marks?\])?\s*$/i.exec(l);
    const o = /^\s*([A-H])[).]\s+(.+)$/.exec(l);
    if (q) { cur = { n: q[1], text: q[2], options: null, marks: q[3] ? Number(q[3]) : null, key: keyByN[q[1]] || null, has_diagram: false }; items.push(cur); }
    else if (o && cur) { (cur.options = cur.options || []).push(o[2].trim()); }
  });
  const tot = /total[^\d]*(\d+)/i.exec(p.paperText || "");
  return { is_exam_paper: items.length > 0, title: null, stated_total: tot ? Number(tot[1]) : null, items,
    outcomes: String(p.outcomesText || "").split(/\n/).map((s) => s.trim()).filter(Boolean), problems: [] };
}
function fakeSolve(p, oracle) {
  return { solutions: p.items.map((it) => {
    const known = oracle && oracle(it);
    let answer = known;
    if (answer === undefined || answer === null) {
      const m = /([\d.]+\s*[-+*/x×]\s*[\d.]+(?:\s*[-+*/x×]\s*[\d.]+)*)/.exec(it.text);
      try { answer = m ? String(E.calc(m[1].replace(/[x×]/g, "*"))) : null; } catch (e) { answer = null; }
    }
    const isMcq = it.options && it.options.length;
    return { n: it.n, answer: answer || "(demo: cannot solve)", mcq_letter: isMcq ? E.letter(answer) : null, other_correct_options: [], working: "Demo solver.",
      confidence: answer ? "high" : "low", cannot_solve: answer ? null : "Demo mode solves only simple arithmetic.", ambiguity: null, outcomes: [1], level: "apply", estimated_minutes: 2 };
  }) };
}
function fakeProvider(opts) {
  const oracle = opts && opts.oracle;
  const handlers = Object.assign({
    extract: (p) => fakeExtract(p),
    solve: (p) => fakeSolve(p, oracle),
    judge: (p) => ({ verdicts: p.pairs.map((x) => ({ n: x.n, verdict: String(x.A).trim().toLowerCase() === String(x.B).trim().toLowerCase() ? "same" : "different", differs_on: null })) }),
    adjudicate: (p) => ({ rulings: p.cases.map((c) => {
      const own = fakeSolve({ items: [{ n: c.n, text: c.question, options: c.options }] }, oracle).solutions[0].answer;
      const same = (x) => String(x).trim().toLowerCase() === String(own).trim().toLowerCase();
      return { n: c.n, own_answer: own, working: "Demo adjudicator (simple arithmetic only).", correct: same(c.A) && same(c.B) ? "both" : same(c.A) ? "A" : same(c.B) ? "B" : "neither" };
    }) }),
    generate: (p) => ({ question: "Demo replacement question for: " + p.outcome, options: null, answer: "—", marks: 2, estimated_minutes: 3, rationale: "Demo draft." }),
    read_paper: (p, files, ctx) => {
      const demo = (ctx && ctx.demoAnswers) || null;
      if (!demo) return { header: { student_name: null, student_id: null, section: null, legible: false }, answers: p.items.map((it) => ({ n: it.n, answer: null, working: null, legible: false, confidence: "low" })), problems: ["Demo mode cannot read a real photo. Connect an AI key to read real papers."] };
      return { header: demo.header, answers: p.items.map((it) => { const a = demo.answers[it.n]; return { n: it.n, answer: a === undefined ? null : a, working: null, legible: a !== "??", confidence: a === "??" ? "low" : "high" }; }), problems: [] };
    },
    mark: (p) => ({ marks: p.cases.map((c) => {
      const ans = String(c.student_answer || "").toLowerCase(), key = String(c.key || "").toLowerCase();
      const words = key.split(/\W+/).filter((w) => w.length > 3);
      const hit = words.length ? words.filter((w) => ans.includes(w)).length / words.length : 0;
      const mark = c.student_answer ? Math.round(hit * c.marks * 2) / 2 : 0;
      return { n: c.n, mark, reason: "Demo marker: " + Math.round(hit * 100) + "% of the key words appear in the answer.", confidence: hit > 0.8 || hit === 0 ? "high" : "medium", criteria: null };
    }) }),
    course_spec: (p) => {
      const units = []; const outcomes = []; let u = null;
      String(p.text || "").split(/\n/).forEach((l) => {
        let m;
        if ((m = /^\s*unit\s*\d*[:.-]?\s*(.+)$/i.exec(l))) { u = { title: m[1].trim(), lessons: [] }; units.push(u); }
        else if ((m = /^\s*lesson\s*\d*[:.-]?\s*(.+?)(?:\s*\((?:week|wk)\s*([\d-]+)\))?\s*$/i.exec(l)) && u) u.lessons.push({ title: m[1].trim(), week: m[2] || null, vocabulary: null, outcome_codes: [] });
        else if ((m = /^\s*([A-Z]{1,5}\d[\w.]*)\s+(.+)$/.exec(l))) { outcomes.push({ code: m[1], text: m[2].trim() }); if (u && u.lessons.length) u.lessons[u.lessons.length - 1].outcome_codes.push(m[1]); }
      });
      return { title: null, code: null, grade: null, term: null, total_hours: null, units, outcomes, assessment_plan: { quiz_count: null, end_of_term_weight: null }, references: [], prerequisites: [], uncertain: [], missing: ["title", "total hours", "assessment plan"] };
    },
  }, (opts && opts.handlers) || {});
  return {
    name: "fake", demo: true, model: "demo",
    calls: [],
    async call(kind, payload, files, ctx) {
      build(kind, payload, files); // same validation path: unknown kind throws
      this.calls.push(kind);
      if (!handlers[kind]) throw new Error("bad_request");
      return JSON.parse(JSON.stringify(await handlers[kind](payload, files, ctx)));
    },
  };
}

function createProvider(opts) {
  const kind = (opts && opts.provider) || process.env.AI_PROVIDER || (process.env.ANTHROPIC_API_KEY ? "anthropic" : "fake");
  return kind === "anthropic" ? anthropicProvider(opts || {}) : fakeProvider(opts || {});
}

module.exports = { createProvider, fakeProvider, parseJSON, build };
