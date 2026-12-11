/* Tadqeeq checking engine. Pure functions: no AI, no network.
   The AI reads and solves; this code decides what counts as a flag. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TadqeeqEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* Arabic-Indic (٠١٢٣٤٥٦٧٨٩) and Eastern Arabic (۰۱۲۳۴۵۶۷۸۹) digits to Latin. */
  function latinDigits(s) {
    return String(s)
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); })
      .replace(/[\u06f0-\u06f9]/g, function (c) { return String(c.charCodeAt(0) - 0x06f0); });
  }

  function num(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    var n = parseFloat(latinDigits(v).replace(/\u066b/g, ".").replace(/[, \u066c]/g, ""));
    return isFinite(n) ? n : null;
  }

  /* Reads an answer that is one plain number: "6", "x = 8", "3/2", "50%", "AED 47", "−3".
     Returns null for anything else (two values, units that matter, algebra, words). */
  function parseSingleNumber(s) {
    if (s === null || s === undefined) return null;
    var t = String(s).trim().replace(/[−–]/g, "-").replace(/ /g, " ");
    t = latinDigits(t).replace(/\u066a/g, "%").replace(/\u066b/g, ".").replace(/\u066c/g, ","); // Arabic percent, decimal, thousands
    t = t.replace(/^[a-zA-Z]\s*=\s*/, "");            // "x = 8"
    t = t.replace(/^(aed|dhs?|usd|\$)\s*/i, "");       // leading currency
    t = t.replace(/(\d),(?=\d{3}\b)/g, "$1");          // 500,000
    var m;
    if ((m = /^(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)$/.exec(t))) {
      var d = parseFloat(m[2]);
      return d === 0 ? null : parseFloat(m[1]) / d;
    }
    if ((m = /^(-?\d+(?:\.\d+)?)\s*%$/.exec(t))) return parseFloat(m[1]) / 100;
    if ((m = /^(-?\d+(?:\.\d+)?)$/.exec(t))) return parseFloat(m[1]);
    return null;
  }

  /* Multiple-choice option letter, Latin or Arabic. Arabic papers label
     options أ ب ج د هـ و ز ح for A B C D E F G H; a key copied exactly from
     an Arabic paper (e.g. "ج") must compare equal to the solver's "C". */
  var ARABIC_OPTION_LETTERS = { "أ": "A", "ا": "A", "إ": "A", "آ": "A", "ب": "B", "ج": "C", "د": "D", "ه": "E", "و": "F", "ز": "G", "ح": "H" };
  function letter(s) {
    if (s === null || s === undefined) return null;
    var t = String(s).replace(/[\u064b-\u0652\u0640]/g, ""); // strip diacritics and tatweel (هـ -> ه)
    var m = /^\s*\(?([A-Ha-hأإآابجدهوزح])\)?[\s.):،\-]*$/.exec(t) || /^\s*\(?([A-Ha-hأإآابجدهوزح])[).:\s،\-]/.exec(t);
    if (!m) return null;
    return ARABIC_OPTION_LETTERS[m[1]] || m[1].toUpperCase();
  }

  /* Quick comparison done in code. Returns "same", "different" or "ask" (needs the AI judge).
     Code only says "different" for multiple-choice letters; numbers that differ may still be
     the same answer in another unit or form, so they go to the judge. */
  function quickCompare(item, solved) {
    var key = item.key;
    if (key === null || key === undefined || String(key).trim() === "") return "no_key";
    if (item.options && item.options.length) {
      var k = letter(key), a = letter(solved.mcq_letter || solved.answer);
      if (k && a) return k === a ? "same" : "different";
      return "ask";
    }
    var kn = parseSingleNumber(key), an = parseSingleNumber(solved.answer);
    if (kn !== null && an !== null && Math.abs(kn - an) <= 1e-6 * Math.max(1, Math.abs(kn))) return "same";
    return "ask";
  }

  function marksCheck(items, statedTotal) {
    var sum = 0, missing = [];
    items.forEach(function (it) {
      var m = num(it.marks);
      if (m === null || m <= 0) missing.push(it.n); else sum += m;
    });
    var st = num(statedTotal);
    return { sum: sum, statedTotal: st, missing: missing, ok: missing.length === 0 && (st === null || st === sum), totalKnown: st !== null };
  }

  function numbering(items) {
    var seen = {}, dup = [];
    items.forEach(function (it) { var k = String(it.n); if (seen[k]) dup.push(k); seen[k] = true; });
    return { duplicates: dup };
  }

  /* outcomes: array of strings. solvedByN: { n: {outcomes: [index, ...]} } or legacy {outcome: index|null} (1-based). A question can assess several outcomes. */
  function coverage(items, outcomes, solvedByN) {
    var per = outcomes.map(function (t, i) { return { index: i + 1, text: t, items: [], marks: 0 }; });
    var unmapped = [];
    items.forEach(function (it) {
      var s = solvedByN[it.n] || {};
      var list = [].concat(Array.isArray(s.outcomes) ? s.outcomes : [], s.outcome === undefined ? [] : s.outcome), hit = false;
      list.map(num).forEach(function (o, i, all) {
        if (o === null || o < 1 || o > per.length || all.indexOf(o) !== i) return;
        per[o - 1].items.push(it.n); per[o - 1].marks += num(it.marks) || 0; hit = true;
      });
      if (!hit) unmapped.push(it.n);
    });
    return { perOutcome: per, uncovered: per.filter(function (p) { return p.items.length === 0; }), unmapped: outcomes.length ? unmapped : [] };
  }

  function levels(items, solvedByN) {
    var by = { recall: 0, apply: 0, reason: 0 }, total = 0;
    items.forEach(function (it) {
      var m = num(it.marks) || 0, l = (solvedByN[it.n] || {}).level;
      if (by[l] === undefined) return;
      by[l] += m; total += m;
    });
    var pct = {};
    Object.keys(by).forEach(function (k) { pct[k] = total ? Math.round(by[k] / total * 100) : 0; });
    return { marks: by, pct: pct, total: total };
  }

  /* Duplicate-question detection. Exact = same normalized text (and options).
     Near = very high token overlap AND the same numbers, so "Solve 3x-7=11"
     vs "Solve 4x-7=11" (different questions) is never called a duplicate. */
  function normalizeQuestionText(text) {
    return String(text === null || text === undefined ? "" : text)
      .toLowerCase().replace(/[\u064b-\u0652\u0640]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
  }
  function questionTokens(text) {
    var t = normalizeQuestionText(text);
    return t ? t.split(" ") : [];
  }
  function duplicateQuestions(items) {
    var out = [], prepared = (items || []).map(function (it) {
      var full = String(it.text || "") + " " + ((it.options || []).join(" "));
      var toks = questionTokens(full);
      return { n: it.n, norm: normalizeQuestionText(full), toks: toks,
        set: new Set(toks), nums: toks.filter(function (t) { return /\d/.test(t); }).sort().join(",") };
    });
    for (var i = 0; i < prepared.length; i++) for (var j = i + 1; j < prepared.length; j++) {
      var a = prepared[i], b = prepared[j];
      if (!a.norm || !b.norm) continue;
      if (a.norm === b.norm) { out.push({ a: a.n, b: b.n, kind: "exact", similarity: 1 }); continue; }
      if (a.nums !== b.nums) continue;
      var inter = 0; a.set.forEach(function (t) { if (b.set.has(t)) inter++; });
      var union = a.set.size + b.set.size - inter;
      var sim = union ? inter / union : 0;
      if (sim >= 0.8 && Math.min(a.set.size, b.set.size) >= 4)
        out.push({ a: a.n, b: b.n, kind: "near", similarity: Math.round(sim * 100) / 100 });
    }
    return out;
  }

  /* Estimated completion time vs the printed exam duration (minutes).
     solvedByN[n].estimated_minutes comes from the solving step. */
  function timeCheck(items, solvedByN, durationMinutes) {
    var duration = num(durationMinutes), total = 0, missing = [];
    (items || []).forEach(function (it) {
      var m = num(((solvedByN || {})[it.n] || {}).estimated_minutes);
      if (m === null || m < 0) missing.push(it.n); else total += m;
    });
    total = Math.round(total * 10) / 10;
    var known = duration !== null && duration > 0;
    return { duration: known ? duration : null, estimated: total, missing: missing,
      overBy: known ? Math.round((total - duration) * 10) / 10 : null,
      pctOfDuration: known ? Math.round(total / duration * 100) : null,
      tooLong: !!(known && missing.length === 0 && total > duration * 1.1) };
  }


  /* ---------- subject packs (v0.4.0) ----------
     One shared definition used by the page (selector + helper text), the
     client-side prompts and the hosted server (allowlist + prompt guidance),
     so the three can never drift apart. */
  var SUBJECTS = {
    mathematics: { label: "Mathematics",
      helper: "Blind solving, calculator-checked arithmetic, marks, coverage and timing.",
      guidance: "Subject: Mathematics. Check arithmetic exactly with the calculator tool, equivalent forms, and whether every part of a multi-part answer is present." },
    science: { label: "Science",
      helper: "Units and conversions, significant figures, balanced equations, and command words matched to marks.",
      guidance: "Subject: Science. Check units and unit conversions (the key must use the unit the question asks for, or show the conversion), significant figures and sensible rounding, balanced chemical equations (atoms and charge on both sides), and command words against marks (state = recall a fact, describe = say what happens, explain = give reasons; a 1-mark 'explain' or a 4-mark 'state' is a wording concern). If a question depends on a diagram, graph or table that is not in the text, say it cannot be solved rather than guessing: diagram-dependent questions are reported as not checked." },
    english: { label: "English",
      helper: "Comprehension answer ranges, ambiguous options, grammar keys, and writing-section checks (length, genre/audience, rubric criteria).",
      guidance: "Subject: English. For comprehension, judge against the passage: accept any answer the passage supports, including acceptable paraphrases and a range of valid wordings; only disagree when the key contradicts the passage or asserts something it does not say. For multiple choice, check whether more than one option is defensible from the text or grammar. Check grammar keys for tense, agreement and punctuation correctness. For writing tasks, check the rubric/mark-per-point alignment: rubric points should sum to the question marks and reward what the task asks for. Also judge the writing prompt itself: is the genre, purpose and audience clear, is there length guidance (words, lines or paragraphs) that fits the marks and the time available, does the rubric name criteria with level descriptors a teacher can mark against, and does the topic avoid cultural or background assumptions some students may not share? Never grade imaginary student work: there is no student answer to mark, only a prompt and rubric to check, and a range of acceptable responses should be allowed for. Do not flag acceptable paraphrases, alternative valid interpretations supported by the text, or a correct-but-less-complete key. A writing-task key that is a rubric/mark scheme with named criteria whose points sum to the question marks is CONFIRMED as a valid key, not 'could not confirm', even though it is not a single answer; only flag it if criteria are missing/thin or the points do not sum to the marks." },
    arabic: { label: "Arabic",
      helper: "Arabic grammar and diacritics in the key, أ ب ج د options, Arabic-Indic digits, reading ranges, and writing-section checks.",
      guidance: "Subject: Arabic. Preserve Arabic text, answers and numerals exactly as printed, including Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) and right-to-left order. Multiple-choice options are labelled أ ب ج د هـ و ز ح for A B C D E F G H; copy key letters exactly and never transliterate them in extraction. Check Arabic grammar (النحو) and diacritics (التشكيل) in the key: case endings, agreement, and verb forms must be correct for the sentence as written. For reading comprehension, accept any answer the text supports, including acceptable paraphrases; only disagree when the key contradicts the text. For writing tasks (الكتابة/التعبير), check rubric points sum to the question marks, and judge the prompt itself: is the genre, purpose and audience clear (for example إقناع, وصف, قصة, رسالة, مقال), is there length guidance (كلمات, أسطر or فقرات) that fits the marks and time, does the rubric name criteria with level descriptors (مستويات) a teacher can mark against, and does the topic avoid cultural assumptions some students may not share? Never grade imaginary student work: only the prompt and rubric are being checked, and a range of acceptable responses should be allowed for. Answers stay in Arabic. A writing-task key that is a rubric/mark scheme with named criteria whose points sum to the question marks is CONFIRMED as a valid key, not 'could not confirm', even though it is not a single answer; only flag it if criteria are missing/thin or the points do not sum to the marks." },
    other: { label: "Other",
      helper: "The standard checks, plus writing-section checks for extended-writing tasks.",
      guidance: "Subject: Other. Apply the standard checks: solve blind, compare with the key, and accept equivalent forms and correct-but-less-complete answers. For extended-writing tasks, also check the prompt and rubric: clear genre, purpose and audience, length guidance that fits the marks and time, rubric criteria with level descriptors, and no cultural assumptions some students may not share. Never grade imaginary student work. A writing-task key that is a rubric/mark scheme with named criteria whose points sum to the question marks is CONFIRMED as a valid key, not 'could not confirm', even though it is not a single answer; only flag it if criteria are missing/thin or the points do not sum to the marks." }
  };
  function subjectGuidance(subject) {
    var s = SUBJECTS[subject] || SUBJECTS.mathematics;
    return s.guidance + "\n";
  }
  function subjectLabel(subject) { return (SUBJECTS[subject] || SUBJECTS.mathematics).label; }

  /* --- Science: required unit vs key unit (deterministic, low false-alarm) ---
     Only fires when the question explicitly asks for a unit ("in cm",
     "to metres", "how many cm") AND the key is one plain number with one
     explicit unit, and that unit is not the required one. A key that shows
     the conversion ("50 cm = 0.5 m") contains the required unit, so it is
     never flagged. Multi-part keys are skipped. */
  var UNITS = [
    ["m/s", ["m/s", "m s-1", "metres per second", "meters per second"]],
    ["cm", ["cm", "centimetres", "centimeters", "centimetre", "centimeter"]],
    ["mm", ["mm", "millimetres", "millimeters", "millimetre", "millimeter"]],
    ["km", ["km", "kilometres", "kilometers", "kilometre", "kilometer"]],
    ["kg", ["kg", "kilograms", "kilogram"]],
    ["kJ", ["kJ", "kilojoules", "kilojoule"]],
    ["ml", ["ml", "mL", "millilitres", "milliliters", "millilitre", "milliliter"]],
    ["mol", ["mol", "moles", "mole"]],
    ["min", ["min", "minutes", "minute"]],
    ["ohm", ["ohm", "ohms", "Ω"]],
    ["°C", ["°C", "degrees celsius", "degrees C"]],
    ["Pa", ["Pa", "pascals", "pascal"]],
    ["m", ["m", "metres", "meters", "metre", "meter"]],
    ["g", ["g", "grams", "gram"]],
    ["s", ["s", "seconds", "second"]],
    ["J", ["J", "joules", "joule"]],
    ["W", ["W", "watts", "watt"]],
    ["V", ["V", "volts", "volt"]],
    ["A", ["A", "amps", "amperes", "ampere", "amp"]],
    ["N", ["N", "newtons", "newton"]],
    ["L", ["L", "litres", "liters", "litre", "liter"]]
  ];
  function unitAlternation() {
    var all = [];
    UNITS.forEach(function (u) { u[1].forEach(function (a) { all.push(a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")); }); });
    return all.sort(function (a, b) { return b.length - a.length; }).join("|");
  }
  function canonicalUnit(text) {
    if (!text) return null;
    var t = String(text).trim();
    for (var i = 0; i < UNITS.length; i++)
      for (var j = 0; j < UNITS[i][1].length; j++)
        if (UNITS[i][1][j] === t) return UNITS[i][0];
    return null;
  }
  function requiredUnit(questionText) {
    var t = latinDigits(String(questionText || ""));
    var re = new RegExp("(?:\\banswer\\s+in|\\bgive[^.]{0,40}?\\bin|\\bexpress[^.]{0,40}?\\bin|\\bconvert[^.]{0,60}?\\bto|\\bhow many|\\bin)\\s+(" + unitAlternation() + ")(?![\\p{L}/])", "gu");
    var m, found = null;
    while ((m = re.exec(t))) found = m[1]; // last explicit instruction wins
    return found ? canonicalUnit(found) : null;
  }
  function keyUnit(key) {
    if (key === null || key === undefined) return null;
    var t = latinDigits(String(key)).trim();
    if (/\(a\)|\(b\)|;/.test(t)) return null; // multi-part: skip
    var m = new RegExp("^(-?\\d+(?:\\.\\d+)?)\\s*(" + unitAlternation() + ")(?![\\p{L}/])\\.?$", "u").exec(t);
    return m ? canonicalUnit(m[2]) : null;
  }
  function keyContainsUnit(key, unit) {
    var aliases = (UNITS.filter(function (u) { return u[0] === unit; })[0] || [])[1] || [];
    var t = latinDigits(String(key || ""));
    return aliases.some(function (a) {
      return new RegExp("(?:^|[^\\p{L}])" + a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}/])", "u").test(t);
    });
  }

  /* --- English/Arabic: rubric points vs question marks ---
     Only fires when the key lists at least two labelled point values
     ("Content 3 + Language 2", "المحتوى ٣ + اللغة ٢") whose sum is not the
     question's marks. A trailing "= 6" total is ignored. */
  function rubricTerms(key) {
    if (key === null || key === undefined) return [];
    var t = latinDigits(String(key)).replace(/=\s*\d+(?:\.\d+)?\s*$/, "");
    if (!/\+/.test(t) && !/[,،;]/.test(t)) return [];
    var terms = [], re = /([\p{L}][\p{L} ]{1,30}?)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:marks?|درجات|درجة|نقاط|نقطة)?(?=\s*(?:\+|[,،;]|$))/gu, m;
    while ((m = re.exec(t))) {
      var label = m[1].trim().replace(/^(?:and|و)\s+/i, "");
      if (label.length < 3) continue;
      if (/^(?:mark|marks|total|درجة|درجات)$/i.test(label)) continue;
      terms.push({ label: label, points: parseFloat(m[2]) });
    }
    return terms;
  }
  function rubricSum(key) {
    var terms = rubricTerms(key);
    if (terms.length < 2) return null;
    return { terms: terms, sum: terms.reduce(function (s, x) { return s + x.points; }, 0) };
  }

  /* --- Writing-section checks (English, Arabic, Other) ---
     A writing task worth real marks should tell students how much to write,
     what kind of text for whom, and give the teacher rubric criteria or
     level descriptors to mark against. Deterministic and explicit-parse
     only: small sentence tasks (marks < 4, e.g. Arabic "ضع كلمة في جملة")
     never trigger, reading questions about a story are not writing tasks,
     and all missing elements combine into ONE review flag per question.
     The agent never grades student writing; the teacher decides. */
  function normalizeAr(s) {
    return latinDigits(String(s === null || s === undefined ? "" : s))
      .replace(/[\u064b-\u0652\u0640]/g, "")
      .replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
  }
  var EN_NUMWORDS = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred";
  var AR_NUMWORDS = "واحد|واحده|اثنين|اثنان|اثنتين|ثلاث|ثلاثه|اربع|اربعه|خمس|خمسه|ست|سته|سبع|سبعه|ثمان|ثمانيه|تسع|تسعه|عشر|عشره|عشرين|ثلاثين|اربعين|خمسين|ستين|سبعين|ثمانين|تسعين|مئه|مائه|مئة|مائة";
  function isWritingTask(item) {
    var marks = num(item && item.marks);
    if (marks === null || marks < 4) return false;
    var en = String((item && item.text) || "").toLowerCase();
    var ar = normalizeAr((item && item.text) || "");
    var enVerb = /\b(writ(?:e|es|ing|ten)|compose|composition)\b/.test(en);
    var enGenre = /\b(essay|paragraph|letter|story|article|speech|report|review|diary|blog)\b/.test(en);
    var arVerb = /(اكتب|كتابه|تعبير)/.test(ar);
    var arGenre = /(فقره|موضوع|رساله|قصه|مقال)/.test(ar);
    if (!(enVerb || enGenre || arVerb || arGenre)) return false;
    // "Read the story/passage..." with no writing verb is a reading task.
    if (!enVerb && !arVerb && (/\bread\b/.test(en) || /اقرا/.test(ar))) return false;
    return true;
  }
  function hasLengthGuidance(text) {
    var en = latinDigits(String(text || "")).toLowerCase();
    var enUnit = "(?:words?|lines?|paragraphs?|sentences?|pages?)";
    if (new RegExp("\\d+\\s*(?:[-–—]|\\bto\\b)\\s*\\d+\\s*" + enUnit + "\\b").test(en)) return true;
    if (new RegExp("\\b\\d+\\s*" + enUnit + "\\b").test(en)) return true;
    if (new RegExp("\\b(?:" + EN_NUMWORDS + ")(?:\\s+hundred)?\\s+" + enUnit + "\\b").test(en)) return true;
    if (/\bword (?:limit|count)\b/.test(en)) return true;
    var ar = normalizeAr(text || "");
    var arUnit = "(?:كلمه|كلمات|اسطر|سطور|سطر|فقره|فقرات|جمله|جمل|صفحه|صفحات)";
    if (new RegExp("\\d+\\s*(?:[-–—]|الي)\\s*\\d+\\s*" + arUnit).test(ar)) return true;
    if (new RegExp("\\d+\\s*" + arUnit).test(ar)) return true;
    if (new RegExp("(?:" + AR_NUMWORDS + ")\\s+" + arUnit).test(ar)) return true;
    if (new RegExp(arUnit + "\\s+(?:واحده|واحد)").test(ar)) return true; // فقرة واحدة
    return false;
  }
  function hasGenreCue(text) {
    var en = String(text || "").toLowerCase();
    if (/\b(persuad\w*|describ\w*|narrat\w*|story|letter|article|report|review|speech|audience|reader|purpose|magazine|newspaper|blog|website)\b/.test(en)) return true;
    var ar = normalizeAr(text || "");
    return /(اقنع|اقناع|صف|وصف|قصه|رساله|مقال|تقرير|خطاب|قارئ|غرض|سرد|حوار)/.test(ar);
  }
  var RUBRIC_CRITERIA_EN = ["content", "organisation", "organization", "language", "vocabulary", "grammar", "spelling", "punctuation", "structure", "ideas", "style", "accuracy", "fluency", "presentation", "coherence", "register"];
  var RUBRIC_CRITERIA_AR = ["المحتوى", "التنظيم", "اللغة", "الأفكار", "الأسلوب", "النحو", "الإملاء", "الترقيم", "المفردات", "الترابط", "المضمون", "العرض"];
  function rubricCriteriaCount(key) {
    var labelled = rubricTerms(key).length;
    var en = String(key || "").toLowerCase(), ar = normalizeAr(key || ""), named = 0;
    RUBRIC_CRITERIA_EN.forEach(function (c) { if (new RegExp("\\b" + c + "\\b").test(en)) named++; });
    RUBRIC_CRITERIA_AR.forEach(function (c) { if (ar.indexOf(normalizeAr(c)) !== -1) named++; });
    return Math.max(labelled, named);
  }
  function hasLevelDescriptors(key) {
    var en = String(key || "").toLowerCase();
    if (/\b(band|level|descriptor|excellent|good|satisfactory|limited|weak)\b/.test(en)) return true;
    return /(مستوي|ممتاز|جيد|ضعيف|مقبول|متوسط)/.test(normalizeAr(key || ""));
  }
  function writingChecks(items, subject) {
    if (["english", "arabic", "other"].indexOf(subject) === -1) return [];
    var out = [];
    (items || []).forEach(function (it) {
      if (!isWritingTask(it)) return;
      var marks = num(it.marks), missing = [];
      var noLength = !hasLengthGuidance(it.text);
      if (noLength) missing.push("no length guidance (words, lines or paragraphs)");
      if (!hasGenreCue(it.text)) missing.push("no genre, purpose or audience cue");
      if (rubricCriteriaCount(it.key) < 2 && !hasLevelDescriptors(it.key))
        missing.push("the writing rubric has no criteria or level descriptors for the teacher to mark against");
      if (!missing.length) return;
      var detail = "This " + marks + "-mark writing task has " + missing.join("; ") + ".";
      if (noLength && marks >= 10)
        detail += " At " + marks + " marks this is a long task, so students especially need a length guide to judge time against marks.";
      detail += " Teacher: decide whether to add guidance before the exam.";
      out.push({ kind: "writing_prompt", severity: "check", item: it.n,
        title: "Question " + it.n + ": writing task needs clearer guidance",
        detail: detail, working: "",
        fix: "Add the missing guidance to question " + it.n + " (length, genre/audience, rubric criteria or levels), or confirm the openness is deliberate. Teacher: decide whether to add guidance before the exam." });
    });
    return out;
  }

  /* Subject-specific deterministic checks. Returns flag objects in the same
     shape buildFlags produces. Severity "check" (review): these are explicit
     parses, but a teacher may have a deliberate reason, so never must-fix. */
  function subjectChecks(items, subject) {
    var out = [];
    (items || []).forEach(function (it) {
      if (subject === "science") {
        var req = requiredUnit(it.text), ku = keyUnit(it.key);
        if (req && ku && ku !== req && !keyContainsUnit(it.key, req))
          out.push({ kind: "unit_mismatch", severity: "check", item: it.n,
            title: "Question " + it.n + ": key unit does not match the question",
            detail: "The question asks for the answer in " + req + ", but the key gives it in " + ku + " (" + it.key + ") with no conversion shown.",
            working: "", fix: "Convert the key answer for question " + it.n + " to " + req + ", or show the conversion in the key." });
      }
      if (subject === "english" || subject === "arabic") {
        var r = rubricSum(it.key), marks = num(it.marks);
        if (r && marks !== null && Math.abs(r.sum - marks) > 1e-9)
          out.push({ kind: "rubric_sum", severity: "check", item: it.n,
            title: "Question " + it.n + ": rubric points do not add up to the marks",
            detail: "The key rubric (" + r.terms.map(function (x) { return x.label + " " + x.points; }).join(" + ") + ") adds up to " + r.sum + ", but the question is worth " + marks + " marks.",
            working: "", fix: "Adjust the rubric points for question " + it.n + " so they add up to " + marks + ", or change the question marks." });
      }
    });
    return out.concat(writingChecks(items, subject));
  }

  /* results: { n: {status, agentAnswer, working, reason} }
     status: match | key_error | unresolved | unverified | no_key */
  function buildFlags(input) {
    var items = input.items, flags = [];
    var subjFlags = input.subjectChecks || (input.subject ? subjectChecks(items, input.subject) : []);
    var writingFlagged = {};
    subjFlags.forEach(function (f) { if (f.kind === "writing_prompt") writingFlagged[f.item] = true; });
    var add = function (f) { f.id = f.kind + ":" + (f.item || f.ref || flags.length); flags.push(f); };

    items.forEach(function (it) {
      var r = input.results[it.n] || { status: "unverified" };
      var s = input.solvedByN[it.n] || {};
      if (r.status === "key_error") add({ kind: "key", severity: "fix", item: it.n, title: "Question " + it.n + ": the answer key looks wrong", detail: "Key says: " + it.key + ". Two separate solutions both give: " + r.agentAnswer + ".", working: r.working || "", fix: "Change the key for question " + it.n + " to: " + r.agentAnswer });
      else if (r.status === "no_key") add({ kind: "nokey", severity: "fix", item: it.n, title: "Question " + it.n + ": no answer in the key", detail: "The answer key has no entry for this question.", working: "", fix: "Add an answer for question " + it.n + (s.answer ? ". The agent's solution: " + s.answer : "") });
      else if (r.status === "unresolved") add({ kind: "dispute", severity: "check", item: it.n, title: "Question " + it.n + ": the agent could not confirm the key", detail: "Key says: " + it.key + ". The agent's solution: " + r.agentAnswer + ". A second check did not settle it." + (r.reason ? " " + r.reason : ""), working: r.working || "", fix: "Solve question " + it.n + " by hand and confirm the key." });
      else if (r.status === "unverified") add({ kind: "unverified", severity: "check", item: it.n, title: "Question " + it.n + ": not checked", detail: r.reason || "The agent could not solve this question reliably.", working: "", fix: "Check the key for question " + it.n + " by hand." });
      var hasOptionsFlag = !!(s.other_correct_options && s.other_correct_options.length);
      // One defect, one flag: "more than one option is correct" already covers
      // the wording problem, and a deterministic writing_prompt flag already
      // covers a vague writing prompt, so do not also raise a wording flag.
      if (s.ambiguity && !hasOptionsFlag && !writingFlagged[it.n]) add({ kind: "wording", severity: "check", item: it.n, title: "Question " + it.n + ": wording may confuse students", detail: s.ambiguity, working: "", fix: "Reword question " + it.n + "." });
      if (hasOptionsFlag) add({ kind: "options", severity: "fix", item: it.n, title: "Question " + it.n + ": more than one option may be correct", detail: "The agent also accepts option(s): " + s.other_correct_options.join(", ") + "." + (s.ambiguity ? " " + s.ambiguity : ""), working: s.working || "", fix: "Change the options so only one is correct." });
    });

    var mk = input.marks;
    if (mk.missing.length) add({ kind: "marks_missing", severity: "fix", ref: "missing", title: "Marks missing", detail: "No marks shown for question(s): " + mk.missing.join(", ") + ".", working: "", fix: "Add marks to these questions." });
    if (mk.totalKnown && mk.statedTotal !== mk.sum) add({ kind: "marks_total", severity: "fix", ref: "total", title: "Marks do not add up", detail: "The paper says " + mk.statedTotal + " marks. The questions add up to " + mk.sum + ".", working: "", fix: "Change the stated total to " + mk.sum + ", or adjust the question marks." });
    if (!mk.totalKnown && mk.sum > 0) add({ kind: "marks_nototal", severity: "note", ref: "nototal", title: "No total shown on the paper", detail: "The questions add up to " + mk.sum + " marks.", working: "", fix: "Print the total (" + mk.sum + ") on the paper." });

    if (input.numbering.duplicates.length) add({ kind: "numbering", severity: "fix", ref: "dup", title: "Question numbers repeat", detail: "Repeated number(s): " + input.numbering.duplicates.join(", ") + ".", working: "", fix: "Renumber the questions." });

    input.coverage.uncovered.forEach(function (o) { add({ kind: "uncovered", severity: "check", ref: "o" + o.index, outcome: o.text, outcomeIndex: o.index, title: "Outcome " + o.index + " is not assessed", detail: "No question tests: " + o.text, working: "", fix: "Add a question for this outcome, or remove it from the list for this paper." }); });
    if (input.coverage.unmapped.length) add({ kind: "unmapped", severity: "check", ref: "unmapped", title: "Questions outside the listed outcomes", detail: "Question(s) " + input.coverage.unmapped.join(", ") + " do not match any listed outcome.", working: "", fix: "Confirm these questions were taught, or replace them." });

    var lv = input.levels;
    if (lv.total > 0 && lv.pct.recall > 70) add({ kind: "level_recall", severity: "note", ref: "recall", title: "Mostly recall", detail: lv.pct.recall + "% of the marks only ask students to recall or carry out one routine step.", working: "", fix: "Replace one or two recall questions with questions that need reasoning." });
    if (lv.total > 0 && lv.pct.reason === 0) add({ kind: "level_noreason", severity: "note", ref: "noreason", title: "No reasoning questions", detail: "No marks go to questions that need students to reason, explain or solve an unfamiliar problem.", working: "", fix: "Add at least one reasoning question." });

    (input.duplicates || []).forEach(function (d) {
      add({ kind: "duplicate_question", severity: d.kind === "exact" ? "fix" : "check",
        item: d.a, ref: d.a + "-" + d.b,
        title: "Questions " + d.a + " and " + d.b + (d.kind === "exact" ? " are identical" : " look like duplicates"),
        detail: d.kind === "exact" ? "The two questions (including options) have exactly the same text."
          : "The two questions are " + Math.round((d.similarity || 0) * 100) + "% alike and use the same numbers.",
        working: "", fix: "Replace one of questions " + d.a + " and " + d.b + " with a question on another outcome, or confirm the repetition is deliberate." });
    });

    var tm = input.time;
    if (tm && tm.tooLong) add({ kind: "time_over", severity: "check", ref: "duration",
      title: "Paper may be too long for the time allowed",
      detail: "Estimated completion time is about " + tm.estimated + " minutes, but the exam duration is " + tm.duration + " minutes (" + tm.pctOfDuration + "% of the time allowed). Estimates assume a typical student working steadily.",
      working: "", fix: "Shorten the paper, reduce marks on the longest questions, or extend the duration." });

    subjFlags.forEach(function (f) { add(f); });

    // Messy input can generate the same flag twice (e.g. a repeated question
    // number); keep only the first of each kind+item+title.
    var seenFlags = {};
    flags = flags.filter(function (f) {
      var k = f.kind + "|" + (f.item || "") + "|" + f.title;
      if (seenFlags[k]) return false;
      seenFlags[k] = true; return true;
    });
    var order = { fix: 0, check: 1, note: 2 };
    flags.sort(function (a, b) { return order[a.severity] - order[b.severity]; });
    return flags;
  }

  /* decisions: { flagId: "accepted" | "dismissed" } */
  function signoffState(flags, decisions) {
    var open = flags.filter(function (f) { return f.severity !== "note" && !decisions[f.id]; });
    var accepted = flags.filter(function (f) { return decisions[f.id] === "accepted"; });
    return { openCount: open.length, acceptedCount: accepted.length, canSign: open.length === 0, outcome: open.length ? "pending" : (accepted.length ? "approve_after_changes" : "approve") };
  }

  /* Test bench scoring. planted: array of question numbers with a planted wrong key.
     flaggedKey: numbers the agent flagged as key errors (severity fix).
     softFlagged: numbers flagged as "could not confirm" or "not checked". */
  function scoreRun(allNs, planted, flaggedKey, softFlagged) {
    var P = {}, F = {}, S = {};
    planted.forEach(function (n) { P[n] = 1; }); flaggedKey.forEach(function (n) { F[n] = 1; }); softFlagged.forEach(function (n) { S[n] = 1; });
    var caught = 0, softCaught = 0, missed = 0, falseAlarm = 0, softFalse = 0, clean = 0;
    allNs.forEach(function (n) {
      if (P[n]) { if (F[n]) caught++; else if (S[n]) softCaught++; else missed++; }
      else { clean++; if (F[n]) falseAlarm++; else if (S[n]) softFalse++; }
    });
    return { planted: planted.length, caught: caught, softCaught: softCaught, missed: missed, cleanKeys: clean, falseAlarms: falseAlarm, softFalse: softFalse };
  }

  /* Arithmetic for the agent's calc tool. A small parser, never eval. */
function calc(expr) {
  var s = String(expr).replace(/\s+/g, "").replace(/[−–]/g, "-").replace(/×/g, "*").replace(/÷/g, "/"), i = 0;
  function peek() { return s[i]; }
  function number() {
    var m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i)); if (!m) throw new Error("number expected at " + i);
    i += m[0].length; return parseFloat(m[0]);
  }
  function atom() {
    if (peek() === "(") { i++; var v = sum(); if (peek() !== ")") throw new Error(") expected"); i++; return v; }
    if (peek() === "-") { i++; return -power(); }
    if (peek() === "+") { i++; return power(); }
    var f = /^(sqrt|abs|pi)/i.exec(s.slice(i));
    if (f) { i += f[0].length; var name = f[0].toLowerCase(); if (name === "pi") return Math.PI; if (peek() !== "(") throw new Error("( expected"); i++; var a = sum(); if (peek() !== ")") throw new Error(") expected"); i++; return name === "sqrt" ? Math.sqrt(a) : Math.abs(a); }
    return number();
  }
  function power() { var b = atom(); if (peek() === "^") { i++; return Math.pow(b, power()); } return b; }
  function product() { var v = power(); while (peek() === "*" || peek() === "/") { var op = s[i++]; var r = power(); v = op === "*" ? v * r : v / r; } return v; }
  function sum() { var v = product(); while (peek() === "+" || peek() === "-") { var op = s[i++]; var r = product(); v = op === "+" ? v + r : v - r; } return v; }
  var out = sum(); if (i !== s.length) throw new Error("unexpected '" + s[i] + "'");
  if (!isFinite(out)) throw new Error("not a finite number");
  return Math.round(out * 1e10) / 1e10;
}

  return { SUBJECTS: SUBJECTS, subjectGuidance: subjectGuidance, subjectLabel: subjectLabel, requiredUnit: requiredUnit, keyUnit: keyUnit, rubricSum: rubricSum, rubricTerms: rubricTerms, isWritingTask: isWritingTask, hasLengthGuidance: hasLengthGuidance, hasGenreCue: hasGenreCue, writingChecks: writingChecks, subjectChecks: subjectChecks, calc: calc, num: num, parseSingleNumber: parseSingleNumber, letter: letter, quickCompare: quickCompare, marksCheck: marksCheck, numbering: numbering, coverage: coverage, levels: levels, duplicateQuestions: duplicateQuestions, normalizeQuestionText: normalizeQuestionText, timeCheck: timeCheck, buildFlags: buildFlags, signoffState: signoffState, scoreRun: scoreRun };
});
