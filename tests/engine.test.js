// From the prototype (v0.4.3), unchanged apart from paths. Run: node tests/engine.test.js
const E = require("../lib/engine.js");
const S = require("./fixtures/samples.js");
const cases = [];
const t = (name, fn) => cases.push({ name, fn });
const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };

// ---- reading single numbers ----
t("plain integer", () => eq(E.parseSingleNumber("6"), 6));
t("x = 8", () => eq(E.parseSingleNumber("x = 8"), 8));
t("fraction 3/2", () => eq(E.parseSingleNumber("3/2"), 1.5));
t("percentage 50%", () => eq(E.parseSingleNumber("50%"), 0.5));
t("currency AED 47", () => eq(E.parseSingleNumber("AED 47"), 47));
t("unicode minus", () => eq(E.parseSingleNumber("−3"), -3));
t("thousands separator", () => eq(E.parseSingleNumber("500,000"), 500000));
t("two values are not a single number", () => eq(E.parseSingleNumber("x = 3 or x = 4"), null));
t("number with unit is left to the judge", () => eq(E.parseSingleNumber("20 km"), null));
t("algebra is not a number", () => eq(E.parseSingleNumber("y = -2x + 6"), null));
t("division by zero is rejected", () => eq(E.parseSingleNumber("3/0"), null));

// ---- letters ----
t("letter B", () => eq(E.letter("B"), "B"));
t("letter (c)", () => eq(E.letter("(c)"), "C"));
t("letter 'B) 6'", () => eq(E.letter("B) 6"), "B"));
t("a word is not a letter", () => eq(E.letter("Both"), null));

// ---- quick compare ----
const mcq = { options: ["a", "b", "c", "d"], key: "B" };
t("MCQ same letter", () => eq(E.quickCompare(mcq, { mcq_letter: "B" }), "same"));
t("MCQ different letter", () => eq(E.quickCompare(mcq, { mcq_letter: "C" }), "different"));
t("MCQ lower-case letter still matches", () => eq(E.quickCompare(mcq, { mcq_letter: "b" }), "same"));
t("numeric equal in another form: 1/2 vs 0.5", () => eq(E.quickCompare({ key: "1/2" }, { answer: "0.5" }), "same"));
t("numeric equal: x = 8 vs 8", () => eq(E.quickCompare({ key: "x = 8" }, { answer: "8" }), "same"));
t("numbers that differ go to the judge, never auto-flagged", () => eq(E.quickCompare({ key: "74" }, { answer: "78" }), "ask"));
t("text answers go to the judge", () => eq(E.quickCompare({ key: "x < -3" }, { answer: "x is less than -3" }), "ask"));
t("empty key is reported", () => eq(E.quickCompare({ key: "" }, { answer: "5" }), "no_key"));
t("missing key is reported", () => eq(E.quickCompare({ key: null }, { answer: "5" }), "no_key"));

// ---- marks ----
const items = [{ n: "1", marks: 1 }, { n: "2", marks: 3 }, { n: "3", marks: 6 }];
t("marks add up", () => eq(E.marksCheck(items, 10).ok, true));
t("marks do not add up", () => { const r = E.marksCheck(items, 12); eq(r.ok, false); eq(r.sum, 10); });
t("missing marks listed", () => eq(E.marksCheck([{ n: "1", marks: 1 }, { n: "2", marks: null }], 1).missing, ["2"]));
t("no stated total is not an error by itself", () => { const r = E.marksCheck(items, null); eq(r.ok, true); eq(r.totalKnown, false); });
t("marks given as text '3'", () => eq(E.marksCheck([{ n: "1", marks: "3" }], 3).ok, true));
t("half marks add correctly", () => eq(E.marksCheck([{ n: "1", marks: 0.5 }, { n: "2", marks: 1.5 }], 2).ok, true));

// ---- numbering ----
t("duplicate numbers found", () => eq(E.numbering([{ n: "1" }, { n: "2" }, { n: "2" }]).duplicates, ["2"]));
t("no duplicates", () => eq(E.numbering(items).duplicates, []));

// ---- coverage ----
const solved = { "1": { outcome: 1, level: "recall" }, "2": { outcome: 1, level: "apply" }, "3": { outcome: null, level: "reason" } };
t("uncovered outcome found", () => eq(E.coverage(items, ["o1", "o2"], solved).uncovered.map(o => o.index), [2]));
t("unmapped question found", () => eq(E.coverage(items, ["o1", "o2"], solved).unmapped, ["3"]));
t("marks per outcome", () => eq(E.coverage(items, ["o1", "o2"], solved).perOutcome[0].marks, 4));
t("out-of-range outcome index counts as unmapped", () => eq(E.coverage(items, ["o1"], { "1": { outcome: 5 }, "2": { outcome: 1 }, "3": { outcome: 1 } }).unmapped, ["1"]));
t("one question can cover two outcomes", () => { const c = E.coverage([{ n: "4", marks: null }], ["a", "b"], { "4": { outcomes: [1, 2] } }); eq(c.uncovered, []); eq(c.perOutcome.map(p => p.items), [["4"], ["4"]]); });
t("duplicate outcome numbers count once", () => eq(E.coverage([{ n: "1", marks: 2 }], ["a"], { "1": { outcomes: [1, 1] } }).perOutcome[0].marks, 2));
t("empty outcomes list counts as unmapped", () => eq(E.coverage([{ n: "1", marks: 1 }], ["a"], { "1": { outcomes: [] } }).unmapped, ["1"]));
t("no outcome list: nothing is called unmapped", () => eq(E.coverage(items, [], solved).unmapped, []));

// ---- levels ----
t("level percentages by marks", () => eq(E.levels(items, solved).pct, { recall: 10, apply: 30, reason: 60 }));

// ---- flags ----
const mk = (over) => Object.assign({
  items: [{ n: "1", marks: 1, key: "B", options: ["a", "b"] }, { n: "2", marks: 3, key: "x = 2" }],
  solvedByN: { "1": { outcome: 1, level: "recall" }, "2": { outcome: 1, level: "apply" } },
  results: { "1": { status: "match" }, "2": { status: "match" } },
  marks: E.marksCheck([{ n: "1", marks: 1 }, { n: "2", marks: 3 }], 4),
  numbering: { duplicates: [] },
  coverage: { uncovered: [], unmapped: [] },
  levels: { total: 4, pct: { recall: 25, apply: 75, reason: 0 } }
}, over);
t("clean paper: only the no-reasoning note", () => eq(E.buildFlags(mk({})).map(f => f.kind), ["level_noreason"]));
t("key error becomes a must-fix flag with the proposed answer", () => { const f = E.buildFlags(mk({ results: { "1": { status: "match" }, "2": { status: "key_error", agentAnswer: "x = 8" } } }))[0]; eq(f.severity, "fix"); eq(f.fix.includes("x = 8"), true); });
t("unresolved dispute is 'check', never 'fix'", () => eq(E.buildFlags(mk({ results: { "1": { status: "match" }, "2": { status: "unresolved", agentAnswer: "x = 8" } } }))[0].severity, "check"));
t("unverified question is 'check'", () => eq(E.buildFlags(mk({ results: { "1": { status: "unverified", reason: "Needs the diagram." }, "2": { status: "match" } } }))[0].kind, "unverified"));
t("missing key is must-fix", () => eq(E.buildFlags(mk({ results: { "1": { status: "no_key" }, "2": { status: "match" } } }))[0].kind, "nokey"));
t("wrong total is must-fix and proposes the real sum", () => { const f = E.buildFlags(mk({ marks: E.marksCheck([{ n: "1", marks: 1 }, { n: "2", marks: 3 }], 10) })).find(x => x.kind === "marks_total"); eq(f.severity, "fix"); eq(f.fix.includes("4"), true); });
t("second correct option is must-fix", () => eq(E.buildFlags(mk({ solvedByN: { "1": { outcome: 1, level: "recall", other_correct_options: ["A"] }, "2": { outcome: 1, level: "apply" } } })).some(f => f.kind === "options" && f.severity === "fix"), true));
t("must-fix flags sort first", () => { const fl = E.buildFlags(mk({ results: { "1": { status: "unverified" }, "2": { status: "key_error", agentAnswer: "8" } } })); eq(fl[0].severity, "fix"); });
t("flag ids are unique", () => { const fl = E.buildFlags(mk({ results: { "1": { status: "key_error", agentAnswer: "A" }, "2": { status: "key_error", agentAnswer: "8" } } })); eq(new Set(fl.map(f => f.id)).size, fl.length); });

// ---- sign-off ----
const fl = [{ id: "a", severity: "fix" }, { id: "b", severity: "check" }, { id: "c", severity: "note" }];
t("cannot sign with open flags", () => eq(E.signoffState(fl, {}).canSign, false));
t("notes do not block sign-off", () => eq(E.signoffState(fl, { a: "accepted", b: "dismissed" }).canSign, true));
t("accepted flags mean approve after changes", () => eq(E.signoffState(fl, { a: "accepted", b: "dismissed" }).outcome, "approve_after_changes"));
t("all dismissed means approve", () => eq(E.signoffState(fl, { a: "dismissed", b: "dismissed" }).outcome, "approve"));

// ---- bench scoring ----
t("score: caught, missed, false alarm", () => eq(E.scoreRun(["1", "2", "3", "4"], ["1", "2"], ["1", "3"], []), { planted: 2, caught: 1, softCaught: 0, missed: 1, cleanKeys: 2, falseAlarms: 1, softFalse: 0 }));
t("score: soft flag on a planted error counts as soft catch", () => eq(E.scoreRun(["1", "2"], ["1"], [], ["1"]).softCaught, 1));

// ---- sample papers are internally consistent ----
S.PAPERS.forEach(p => {
  t(`sample ${p.id}: marks add up to the stated total`, () => eq(p.items.reduce((s, i) => s + i.marks, 0), p.total));
  t(`sample ${p.id}: MCQ keys point at an existing option`, () => p.items.filter(i => i.options).forEach(i => { const L = E.letter(i.key); if (!L || "ABCDEFGH".indexOf(L) >= i.options.length) throw new Error("bad key " + i.n); }));
  t(`sample ${p.id}: planted keys differ from the correct keys`, () => Object.keys(p.planted.keys).forEach(n => { if (p.items.find(i => i.n === n).key === p.planted.keys[n]) throw new Error("planted key equals real key " + n); }));
  t(`sample ${p.id}: planted build total fault only where designed`, () => { const b = S.build(p.id, true); eq(b.expectTotalFlag, !!(p.planted.total || p.planted.marks)); if (p.planted.total) { if (p.planted.total === p.total) throw new Error("planted total equals real total"); } });
  t(`sample ${p.id}: clean build adds up`, () => eq(p.items.reduce((a, i) => a + i.marks, 0), p.total));
});
t("bench has 6 runs, 9 planted key errors, 51 correct keys", () => { const r = S.benchRuns(); eq(r.length, 6); eq(r.reduce((s, x) => s + x.plantedKeyNs.length, 0), 9); eq(r.reduce((s, x) => s + x.allNs.length - x.plantedKeyNs.length, 0), 51); });

// ---- the correct keys of the sample papers, re-derived in code ----
t("A1 3x-7=11", () => eq((11 + 7) / 3, 6));
t("A2 slope", () => eq((11 - 3) / (6 - 2), 2));
t("A5 2(x+5)=4x-6 at x=8", () => eq(2 * (8 + 5), 4 * 8 - 6));
t("A6 system at (5,5)", () => eq([5 + 5, 2 * 5 - 5], [10, 5]));
t("A7 roots 3 and 4", () => eq([9 - 21 + 12, 16 - 28 + 12], [0, 0]));
t("A8 line through (1,4)", () => eq(-2 * 1 + 6, 4));
t("A10 taxi", () => eq([12 + 2.5 * 14, (62 - 12) / 2.5], [47, 20]));
t("B1 hexagon", () => eq((6 - 2) * 180, 720));
t("B2 hypotenuse", () => eq(Math.hypot(9, 12), 15));
t("B3 circle area", () => eq(22 / 7 * 49, 154));
t("B5 third angle", () => eq(180 - 47 - 68, 65));
t("B6 rectangle", () => eq([46 / 2 - 15, 15 * 8], [8, 120]));
t("B7 cylinder coefficient", () => eq(25 * 12, 300));
t("B8 distance", () => eq(Math.hypot(6, 8), 10));
t("B9 similar", () => eq(12 * 5 / 3, 20));
t("B10 pool", () => eq([25 * 10 * 2, 500 * 1000, 500000 / 20000], [500, 500000, 25]));
t("C1 mean", () => eq((4 + 8 + 6 + 10 + 12) / 5, 8));
t("C2 median", () => eq([3, 9, 4, 7, 12].sort((a, b) => a - b)[2], 7));
t("C4 range", () => eq(30 - 9, 21));
t("C6 mean", () => eq((2 + 3 + 3 + 5 + 7 + 10) / 6, 5));
t("C8 new mean", () => eq((72 * 5 + 84) / 6, 74));
t("C10 sets", () => eq([30 - (18 + 12 - 5), 18 - 5, 18 + 12 - 5], [5, 13, 25]));

// ---- calculator tool ----
t("calc precedence", () => eq(E.calc("2+3*4"), 14));
t("calc power and parentheses", () => eq(E.calc("(1+2)^2"), 9));
t("calc unary minus", () => eq(E.calc("-3*-2"), 6));
t("calc sqrt", () => eq(E.calc("sqrt(36)+abs(-4)"), 10));
t("calc decimals round cleanly", () => eq(E.calc("0.1+0.2"), 0.3));
t("calc rejects code", () => { let threw = false; try { E.calc("alert(1)"); } catch (e) { threw = true; } eq(threw, true); });
t("calc rejects division by zero", () => { let threw = false; try { E.calc("1/0"); } catch (e) { threw = true; } eq(threw, true); });


// ---- duplicate questions ----
t("exact duplicate questions found", () => eq(E.duplicateQuestions([
  { n: "1", text: "Solve 3x - 7 = 11." }, { n: "2", text: "solve 3x-7=11" }, { n: "3", text: "Find the slope." }
]).map(d => [d.a, d.b, d.kind]), [["1", "2", "exact"]]));
t("near-duplicate with same numbers found", () => {
  const d = E.duplicateQuestions([
    { n: "1", text: "A rectangle has length 15 cm and width 8 cm. Find its area." },
    { n: "2", text: "A rectangle has length 15 cm and width 8 cm. Calculate its area." }]);
  eq(d.length, 1); eq(d[0].kind, "near");
});
t("similar questions with different numbers are not duplicates", () => eq(E.duplicateQuestions([
  { n: "1", text: "Solve the equation 3x - 7 = 11 for x." },
  { n: "2", text: "Solve the equation 4x - 7 = 11 for x." }]), []));
t("different questions are not duplicates", () => eq(E.duplicateQuestions([
  { n: "1", text: "Find the mean of 4, 8 and 12." },
  { n: "2", text: "Find the median of 4, 8 and 12." }]).filter(d => d.kind === "exact"), []));
t("duplicate becomes a flag, exact is must-fix", () => {
  const f = E.buildFlags(mk({ duplicates: [{ a: "1", b: "2", kind: "exact", similarity: 1 }] }))
    .find(x => x.kind === "duplicate_question");
  eq(f.severity, "fix"); eq(f.id, "duplicate_question:1");
});

// ---- estimated time ----
t("time check sums estimates", () => {
  const r = E.timeCheck(items, { "1": { estimated_minutes: 2 }, "2": { estimated_minutes: 5 }, "3": { estimated_minutes: 13 } }, 30);
  eq([r.estimated, r.tooLong, r.pctOfDuration], [20, false, 67]);
});
t("time check flags >10% over duration", () => {
  const r = E.timeCheck(items, { "1": { estimated_minutes: 10 }, "2": { estimated_minutes: 10 }, "3": { estimated_minutes: 14 } }, 30);
  eq([r.tooLong, r.overBy], [true, 4]);
});
t("time check with missing estimates never flags too long", () => {
  const r = E.timeCheck(items, { "1": { estimated_minutes: 60 } }, 30);
  eq([r.tooLong, r.missing], [false, ["2", "3"]]);
});
t("time check without duration is inert", () => eq(E.timeCheck(items, {}, null).tooLong, false));
t("too-long paper becomes a check flag", () => {
  const f = E.buildFlags(mk({ time: E.timeCheck([{ n: "1" }], { "1": { estimated_minutes: 50 } }, 40) }))
    .find(x => x.kind === "time_over");
  eq(f.severity, "check");
});
t("uncovered flag carries the outcome text for drafting", () => {
  const f = E.buildFlags(mk({ coverage: { uncovered: [{ index: 2, text: "Sketch graphs" }], unmapped: [] } }))
    .find(x => x.kind === "uncovered");
  eq([f.outcome, f.outcomeIndex], ["Sketch graphs", 2]);
});


// ---- Arabic MCQ letters and numerals (v0.2.1 audit fix) ----
t("Arabic option letter ج maps to C", () => eq(E.letter("ج"), "C"));
t("Arabic option letter ب maps to B", () => eq(E.letter("ب"), "B"));
t("Arabic option letters أ د هـ و ز ح map to A D E F G H", () =>
  eq(["أ", "د", "هـ", "و", "ز", "ح"].map(x => E.letter(x)), ["A", "D", "E", "F", "G", "H"]));
t("Arabic letter with bracket maps", () => eq(E.letter("(ج)"), "C"));
t("Arabic key ج vs solver B is different, not ask", () =>
  eq(E.quickCompare({ options: ["x", "y", "z"], key: "ج" }, { mcq_letter: "B" }), "different"));
t("Arabic key ب vs solver B is same", () =>
  eq(E.quickCompare({ options: ["x", "y", "z"], key: "ب" }, { mcq_letter: "B" }), "same"));
t("Arabic-Indic number parses", () => eq(E.parseSingleNumber("٤٢"), 42));
t("Arabic percent parses", () => eq(E.parseSingleNumber("٥٠٪"), 0.5));
t("Arabic decimal parses", () => eq(E.parseSingleNumber("١٢٫٥"), 12.5));
t("Arabic-Indic key number matches Latin answer", () =>
  eq(E.quickCompare({ key: "٤٢" }, { answer: "42" }), "same"));

// ---- duplicate flags (v0.2.1 audit fix) ----
t("options flag suppresses duplicate wording flag for same item", () => {
  const f = E.buildFlags(mk({ solvedByN: {
    "1": { outcome: 1, level: "recall", ambiguity: "Two options look correct.", other_correct_options: ["A"] },
    "2": { outcome: 1, level: "apply" } } }));
  eq(f.filter(x => x.item === "1" && (x.kind === "wording" || x.kind === "options")).map(x => x.kind), ["options"]);
});
t("wording flag still raised when no options flag", () => {
  const f = E.buildFlags(mk({ solvedByN: {
    "1": { outcome: 1, level: "recall", ambiguity: "Missing information." },
    "2": { outcome: 1, level: "apply" } } }));
  eq(f.some(x => x.kind === "wording" && x.item === "1"), true);
});
t("identical flags from messy duplicated items are deduped", () => {
  const base = mk({ results: { "1": { status: "key_error", agentAnswer: "A" }, "2": { status: "match" } } });
  base.items = [base.items[0], base.items[0], base.items[1]];
  const f = E.buildFlags(base).filter(x => x.kind === "key");
  eq(f.length, 1);
});


// ---- subject packs (v0.4.0) ----
t("subject allowlist has the five packs", () =>
  eq(Object.keys(E.SUBJECTS).sort(), ["arabic", "english", "mathematics", "other", "science"]));
t("science guidance covers units, sig figs, equations, command words, diagrams", () => {
  const g = E.subjectGuidance("science");
  ["units", "significant figures", "balanced chemical equations", "command words", "diagram"].forEach(w => { if (!g.includes(w)) throw new Error("missing " + w); });
});
t("english guidance covers ranges, ambiguity, rubric, paraphrases", () => {
  const g = E.subjectGuidance("english");
  ["acceptable paraphrases", "more than one option is defensible", "rubric", "contradicts the passage"].forEach(w => { if (!g.includes(w)) throw new Error("missing " + w); });
});
t("arabic guidance covers grammar, diacritics, letters, digits, RTL", () => {
  const g = E.subjectGuidance("arabic");
  ["النحو", "التشكيل", "أ ب ج د", "Arabic-Indic", "right-to-left"].forEach(w => { if (!g.includes(w)) throw new Error("missing " + w); });
});
t("unknown subject guidance falls back to mathematics, label too", () =>
  eq([E.subjectGuidance("alchemy") === E.subjectGuidance("mathematics"), E.subjectLabel("alchemy")], [true, "Mathematics"]));

// science unit check
const sci = (text, key) => E.subjectChecks([{ n: "5", text, key, marks: 3 }], "science");
t("science: key in km when m asked is a review flag", () => {
  const f = sci("Convert 2.5 km to metres. Give your answer in m.", "2.5 km");
  eq([f.length, f[0].kind, f[0].severity], [1, "unit_mismatch", "check"]);
});
t("science: correct unit is not flagged", () => eq(sci("Convert 2.5 km to metres. Give your answer in m.", "2500 m"), []));
t("science: conversion shown in key is not flagged", () => eq(sci("Give your answer in m.", "50 cm = 0.5 m"), []));
t("science: no required unit in question, no flag", () => eq(sci("How far did the car travel?", "2.5 km"), []));
t("science: multi-part key is skipped", () => eq(sci("Give your answer in J.", "(a) 180 s  (b) 360 kJ"), []));
t("science: ohm symbol key matches required ohm", () => eq(sci("Calculate the resistance. Give your answer in ohm.", "4 Ω"), []));
t("science: m/s required, km key flagged", () => eq(sci("Calculate the speed. Give your answer in m/s.", "18 km").length, 1));
t("unit check does not run for mathematics", () =>
  eq(E.subjectChecks([{ n: "1", text: "Give your answer in m.", key: "2.5 km", marks: 1 }], "mathematics"), []));

// rubric-sum check
const rub = (key, marks, subject) => E.subjectChecks([{ n: "10", text: "Write one paragraph of 120-150 words persuading students to join a clean-up day.", key, marks }], subject || "english")
  .filter(f => f.kind === "rubric_sum");
t("english: rubric 3+2 on a 6-mark question is a review flag", () => {
  const f = rub("Content 3 + Language 2", 6);
  eq([f.length, f[0].kind, f[0].severity], [1, "rubric_sum", "check"]);
});
t("english: rubric summing to marks is not flagged", () => eq(rub("Content 3 + Organisation 1 + Language 2", 6), []));
t("english: trailing total in key is ignored", () => eq(rub("Content 3 + Organisation 1 + Language 2 = 6", 6), []));
t("english: prose key without labelled points is not flagged", () =>
  eq(rub("Accept any answer supported by the passage.", 3), []));
t("arabic: rubric with Arabic-Indic digits summing correctly is not flagged", () =>
  eq(rub("المحتوى ٣ + التنظيم ١ + اللغة ٢", 6, "arabic"), []));
t("arabic: rubric summing short is flagged", () => eq(rub("المحتوى ٣ + اللغة ٢", 6, "arabic").length, 1));
t("rubric check does not run for science", () => eq(rub("Content 3 + Language 2", 6, "science"), []));
t("subject flags flow through buildFlags as check severity", () => {
  const f = E.buildFlags(mk({ subject: "science", items: [{ n: "5", marks: 3, key: "2.5 km", text: "Give your answer in m." }],
    solvedByN: { "5": { outcome: 1, level: "apply" } }, results: { "5": { status: "match" } } }))
    .find(x => x.kind === "unit_mismatch");
  eq(f.severity, "check");
});

// subject sample integrity
t("each subject pack has a sample paper", () =>
  eq(["science", "english", "arabic"].map(sub => S.PAPERS.some(p => p.subject === sub)), [true, true, true]));
t("subject samples: clean versions raise no subject flags", () => {
  S.PAPERS.forEach(p => eq(E.subjectChecks(p.items, p.subject), []));
});
t("science planted: unit flag on Q5 only", () => {
  const p = S.get("D");
  const planted = p.items.map(i => ({ ...i, key: p.planted.keys[i.n] || i.key }));
  eq(E.subjectChecks(planted, "science").map(f => f.item), ["5"]);
});
t("english planted: rubric flag on Q10 only", () => {
  const p = S.get("E");
  const planted = p.items.map(i => ({ ...i, key: p.planted.keys[i.n] || i.key }));
  eq(E.subjectChecks(planted, "english").map(f => f.item), ["10"]);
});
t("arabic sample: MCQ keys are Arabic letters that map", () => {
  const p = S.get("F");
  eq(p.items.filter(i => i.options).map(i => E.letter(i.key)), ["B", "B", "B", "B"]);
  eq(E.letter(p.planted.keys["1"]), "D");
});
t("arabic build uses Arabic option letters and digits", () => {
  const b = S.build("F", false);
  eq([b.subject, b.paperText.includes("أ)"), b.paperText.includes("المجموع: ٢٥"), b.keyText.includes("١. ب")], ["arabic", true, true, true]);
});
t("subject builds carry their subject; bench stays six maths runs", () => {
  eq([S.build("D", false).subject, S.build("E", true).subject, S.benchRuns().length], ["science", "english", 6]);
  eq(S.benchRuns().every(r => r.subject === "mathematics"), true);
});
t("planted structural faults exist as designed per subject", () => {
  eq([S.build("D", true).expectTotalFlag, S.build("D", true).expectUncovered], [true, true]);
  eq([S.build("E", true).expectTotalFlag, S.build("E", true).expectUncovered], [false, true]);
  eq([S.build("F", true).expectTotalFlag, S.build("F", true).expectUncovered], [true, true]);
});
// re-derive the new clean keys
t("D1 speed", () => eq(100 / 20, 5));
t("D2/D6 density", () => eq([200 / 50, 540 / 200], [4, 2.7]));
t("D4/D8 circuits", () => eq([12 / 4, 2 * 6, 12 * 2], [3, 12, 24]));
t("D5 conversion, D9 work, D10 kettle", () => eq([2.5 * 1000, 50 * 4, 3 * 60, 2000 * 180, 2000 * 180 / 1000], [2500, 200, 180, 360000, 360]));
t("D7 methane equation balances", () => eq([1, 4, 2 * 2], [1, 2 * 2, 2 + 2])); // C, H, O atoms each side

// ---- writing-section checks (v0.4.1) ----
const wr = (text, key, marks, subject) =>
  E.writingChecks([{ n: "10", text, key, marks: marks === undefined ? 6 : marks }], subject || "english");
t("writing: exemplary English prompt raises no flag", () =>
  eq(wr("Write one paragraph of 120-150 words persuading students to join a clean-up day.", "Content 3 + Organisation 1 + Language 2"), []));
t("writing: 'one paragraph' alone counts as length guidance", () =>
  eq(E.hasLengthGuidance("Write one paragraph persuading students."), true));
t("writing: missing length only", () => {
  const f = wr("Write a letter persuading the principal to open the library at lunch.", "Content 3 + Language 3");
  eq([f.length, f[0].kind, f[0].severity, f[0].detail.includes("no length guidance"), f[0].detail.includes("no genre")],
    [1, "writing_prompt", "check", true, false]);
});
t("writing: missing genre/purpose/audience only", () => {
  const f = wr("Write 150 words about your school.", "Content 3 + Language 3");
  eq([f.length, f[0].detail.includes("no genre, purpose or audience"), f[0].detail.includes("no length")], [1, true, false]);
});
t("writing: thin rubric with no criteria or levels", () => {
  const f = wr("Write a story of 200 words for the school magazine.", "Award marks for a good answer.");
  // 'good' is a level descriptor, so use a key with neither criteria nor levels:
  const g = wr("Write a story of 200 words for the school magazine.", "Mark holistically.");
  eq([f.length, g.length, g[0].detail.includes("no criteria or level descriptors")], [0, 1, true]);
});
t("writing: level descriptors alone satisfy the rubric check", () =>
  eq(wr("Write a story of 200 words for the school magazine.", "Band 3: excellent control. Band 2: limited control."), []));
t("writing: named criteria without points satisfy the rubric check", () =>
  eq(wr("Write a review of 150 words for readers of the school blog.", "Mark for content, organisation and language."), []));
t("writing: all missing elements combine into one flag with teacher framing", () => {
  const f = wr("Write about a school clean-up day.", "Mark holistically.");
  eq(f.length, 1);
  eq(["no length guidance", "no genre, purpose or audience", "no criteria or level descriptors"]
    .every(s => f[0].detail.includes(s)), true);
  eq(f[0].detail.endsWith("Teacher: decide whether to add guidance before the exam."), true);
  eq(f[0].severity, "check");
});
t("writing: 10+ marks without length gets stronger time-vs-marks wording, still one flag", () => {
  const f = wr("Write an essay persuading readers to recycle.", "Content 6 + Language 6", 12);
  eq([f.length, f[0].detail.includes("long task"), f[0].detail.includes("time against marks")], [1, true, true]);
});
t("writing: small sentence task never triggers (marks < 4)", () =>
  eq(wr("Write a sentence using the word 'library'.", "Any correct sentence.", 3), []));
t("writing: Arabic small sentence task never triggers", () =>
  eq(E.isWritingTask(S.get("F").items[7]), false));
t("writing: reading question about a story is not a writing task", () =>
  eq(wr("Read the story and explain how the writer creates tension.", "Accept supported points.", 6), []));
t("writing: does not run for mathematics or science", () => {
  const item = [{ n: "1", text: "Write about triangles.", key: "Anything.", marks: 6 }];
  eq([E.writingChecks(item, "mathematics"), E.writingChecks(item, "science")], [[], []]);
});
t("writing: runs for Other (humanities-style task)", () =>
  eq(wr("Write about the causes of the war.", "Mark holistically.", 10, "other").length, 1));
t("writing: exemplary Arabic prompt raises no flag", () =>
  eq(wr("اكتب فقرة من خمسة أسطر لإقناع زملائك بأهمية القراءة.", "المحتوى ٣ + التنظيم ١ + اللغة ٢", 6, "arabic"), []));
t("writing: Arabic length in Arabic-Indic digits counts", () =>
  eq(E.hasLengthGuidance("اكتب مقالًا في ١٥٠ كلمة لإقناع القارئ."), true));
t("writing: vague Arabic prompt flags length and genre together", () => {
  const f = wr("اكتب عن القراءة.", "المحتوى ٣ + التنظيم ١ + اللغة ٢", 6, "arabic");
  eq([f.length, f[0].detail.includes("no length guidance"), f[0].detail.includes("no genre")], [1, true, true]);
});
t("writing: Arabic thin rubric flagged", () => {
  const f = wr("اكتب قصة من خمسة أسطر لزملائك.", "تُمنح الدرجات على الإجابة.", 6, "arabic");
  eq([f.length, f[0].detail.includes("no criteria or level descriptors")], [1, true]);
});
t("writing: clean subject samples raise zero writing flags", () => {
  S.PAPERS.forEach(p => eq(E.writingChecks(p.items, p.subject), []));
});
t("writing: planted English gains writing flag plus rubric-sum flag on Q10", () => {
  const p = S.get("E");
  const planted = p.items.map(i => ({ ...i, key: p.planted.keys[i.n] || i.key, text: (p.planted.texts || {})[i.n] || i.text }));
  eq(E.subjectChecks(planted, "english").map(f => f.kind + ":" + f.item), ["rubric_sum:10", "writing_prompt:10"]);
});
t("writing: planted Arabic gains writing flag on Q10, rubric stays correct", () => {
  const p = S.get("F");
  const planted = p.items.map(i => ({ ...i, key: p.planted.keys[i.n] || i.key, text: (p.planted.texts || {})[i.n] || i.text }));
  eq(E.subjectChecks(planted, "arabic").map(f => f.kind + ":" + f.item), ["writing_prompt:10"]);
});
t("writing: planted builds show the vague prompts, clean builds the exemplary ones", () => {
  eq(S.build("E", true).paperText.includes("Write about a school clean-up day."), true);
  eq(S.build("E", false).paperText.includes("120-150 words persuading students"), true);
  eq(S.build("F", true).paperText.includes("اكتب عن القراءة."), true);
  eq(S.build("F", false).paperText.includes("لإقناع زملائك"), true);
  eq([S.build("E", true).plantedTextNs, S.build("F", true).plantedTextNs], [["10"], ["10"]]);
});
t("writing: totals stay 25 and bench stays six maths runs", () => {
  eq([S.get("E").total, S.get("F").total, S.benchRuns().length], [25, 25, 6]);
});
t("writing guidance: english and arabic prompts cover prompt clarity, never grading student work", () => {
  ["english", "arabic"].forEach(sub => {
    const g = E.subjectGuidance(sub);
    ["genre", "audience", "length guidance", "level descriptors", "cultural", "Never grade imaginary student work"]
      .forEach(w => { if (!g.includes(w)) throw new Error(sub + " guidance missing " + w); });
  });
});
t("writing flag flows through buildFlags as check severity", () => {
  const f = E.buildFlags(mk({ subject: "english",
    items: [{ n: "10", marks: 6, key: "Mark holistically.", text: "Write about a clean-up day." }],
    solvedByN: { "10": { outcome: 1, level: "reason" } }, results: { "10": { status: "match" } } }))
    .find(x => x.kind === "writing_prompt");
  eq(f.severity, "check");
});

// ---- v0.4.2: subject bench fixes ----
t("english sample: passage gives two clear reasons Maya nearly stayed home", () => {
  const p = S.get("E"), q1 = p.items[0], q8 = p.items[7];
  eq([q1.text.includes("ankle still ached"), q1.text.includes("missed the team bus"),
      q8.key.includes("ankle still hurt"), q8.key.includes("missed the team bus"),
      q8.key.includes("painted sign")], [true, true, true, true, true]);
});
t("english sample: planted Q1/Q3 faults unchanged by passage fix", () =>
  eq([S.get("E").planted.keys["1"], S.get("E").planted.keys["3"], S.get("E").items[0].key, S.get("E").items[2].key],
     ["A", "A", "B", "B"]));
t("guidance: rubric summing to marks is confirmed, not could-not-confirm (en/ar/other)", () => {
  ["english", "arabic", "other"].forEach(sub => {
    const g = E.subjectGuidance(sub);
    ["CONFIRMED as a valid key", "not 'could not confirm'", "sum to the question marks",
     "only flag it if criteria are missing/thin"].forEach(w => { if (!g.includes(w)) throw new Error(sub + " guidance missing " + w); });
  });
});
t("dedupe: vague writing prompt gets writing flag only, no generic wording flag", () => {
  const f = E.buildFlags(mk({ subject: "english",
    items: [{ n: "10", marks: 6, key: "Content 3 + Language 2", text: "Write about a school clean-up day." }],
    solvedByN: { "10": { outcome: 1, level: "reason", ambiguity: "The writing task is vague about length and audience." } },
    results: { "10": { status: "match" } } }));
  eq(f.filter(x => x.item === "10").map(x => x.kind).sort(), ["rubric_sum", "writing_prompt"]);
});
t("dedupe: wording flag still raised when no writing flag covers it", () => {
  const f = E.buildFlags(mk({ subject: "english",
    items: [{ n: "10", marks: 6, key: "Content 3 + Organisation 1 + Language 2",
      text: "Write one paragraph of 120-150 words persuading students to join a clean-up day." }],
    solvedByN: { "10": { outcome: 1, level: "reason", ambiguity: "Two different clean-up days are mentioned." } },
    results: { "10": { status: "match" } } }));
  eq(f.filter(x => x.item === "10").map(x => x.kind), ["wording"]);
});

// ---- v0.4.3: subject switch loads that subject's example ----
t("subject example: each pack maps to its planted-mistakes demo", () =>
  eq(["mathematics", "science", "english", "arabic"].map(s => S.exampleForSubject(s)),
     ["A1", "D1", "E1", "F1"]));
t("subject example: other and unknown subjects have no example (clear to blank)", () =>
  eq([S.exampleForSubject("other"), S.exampleForSubject("geography"), S.exampleForSubject(undefined)],
     [null, null, null]));
t("subject example: mapped sample exists, is planted, and matches the subject", () => {
  ["mathematics", "science", "english", "arabic"].forEach(sub => {
    const v = S.exampleForSubject(sub), b = S.build(v[0], v[1] === "1");
    eq([b.subject, b.withErrors, b.paperText.length > 0, b.keyText.length > 0, b.outcomesText.length > 0],
       [sub, true, true, true, true]);
  });
});

let pass = 0; const fails = [];
for (const c of cases) { try { c.fn(); pass++; } catch (e) { fails.push(`${c.name}: ${e.message}`); } }
console.log(`${pass}/${cases.length} passed`);
fails.forEach(f => console.log("FAIL " + f));
process.exit(fails.length ? 1 : 0);
