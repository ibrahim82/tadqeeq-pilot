/* Sample papers written for testing Tadqeeq. They are not real school papers.
   Each has a correct key. "planted" lists deliberate mistakes used by the test bench. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TadqeeqSamples = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var PAPERS = [
    {
      id: "A", subject: "mathematics", title: "Grade 9 Mathematics: Algebra quiz", total: 25,
      outcomes: [
        "Solve linear equations and inequalities in one variable",
        "Find the slope and the equation of a straight line",
        "Factorise and solve quadratic equations",
        "Apply the laws of exponents",
        "Solve a system of two linear equations",
        "Model a real situation with a linear function"
      ],
      items: [
        { n: "1", marks: 1, text: "Solve 3x - 7 = 11.", options: ["4/3", "6", "18", "-6"], key: "B" },
        { n: "2", marks: 1, text: "What is the slope of the line through (2, 3) and (6, 11)?", options: ["1/2", "2", "4", "8"], key: "B" },
        { n: "3", marks: 1, text: "Which of these is a factor of x^2 - 5x + 6?", options: ["x + 2", "x - 1", "x - 3", "x + 6"], key: "C" },
        { n: "4", marks: 1, text: "Simplify (2x^3)(3x^2).", options: ["5x^5", "6x^6", "6x^5", "5x^6"], key: "C" },
        { n: "5", marks: 3, text: "Solve 2(x + 5) = 4x - 6.", key: "x = 8" },
        { n: "6", marks: 3, text: "Solve the system: x + y = 10 and 2x - y = 5.", key: "x = 5, y = 5" },
        { n: "7", marks: 3, text: "Solve x^2 - 7x + 12 = 0.", key: "x = 3 or x = 4" },
        { n: "8", marks: 3, text: "Find the equation of the line with slope -2 that passes through (1, 4). Give your answer in the form y = mx + c.", key: "y = -2x + 6" },
        { n: "9", marks: 3, text: "Solve the inequality 5 - 2x > 11.", key: "x < -3" },
        { n: "10", marks: 6, text: "A taxi charges AED 12 when the trip starts, plus AED 2.50 for each kilometre. (a) Write an expression for the cost C of a trip of d kilometres. (b) Find the cost of a 14 km trip. (c) A trip costs AED 62. How far was it?", key: "(a) C = 12 + 2.5d  (b) AED 47  (c) 20 km" }
      ],
      planted: {
        keys: { "2": "C", "5": "x = 2", "7": "x = -3 or x = -4" },
        total: 30,
        extraOutcome: "Sketch the graph of a quadratic function"
      }
    },
    {
      id: "B", subject: "mathematics", title: "Grade 9 Mathematics: Geometry and measurement quiz", total: 25,
      outcomes: [
        "Use angle properties of triangles and polygons",
        "Apply Pythagoras' theorem and find the distance between two points",
        "Calculate the perimeter and area of plane shapes",
        "Calculate the volume of prisms and cylinders",
        "Use similarity to find unknown lengths"
      ],
      items: [
        { n: "1", marks: 1, text: "What is the sum of the interior angles of a hexagon?", options: ["540 degrees", "720 degrees", "900 degrees", "1080 degrees"], key: "B" },
        { n: "2", marks: 1, text: "A right-angled triangle has shorter sides of 9 cm and 12 cm. How long is the hypotenuse?", options: ["13 cm", "15 cm", "21 cm", "108 cm"], key: "B" },
        { n: "3", marks: 1, text: "Find the area of a circle of radius 7 cm. Use pi = 22/7.", options: ["44 cm^2", "49 cm^2", "154 cm^2", "308 cm^2"], key: "C" },
        { n: "4", marks: 1, text: "What is the volume of a cube with sides of 4 cm?", options: ["12 cm^3", "16 cm^3", "48 cm^3", "64 cm^3"], key: "D" },
        { n: "5", marks: 3, text: "Two angles of a triangle are 47 degrees and 68 degrees. Find the third angle.", key: "65 degrees" },
        { n: "6", marks: 3, text: "A rectangle has a perimeter of 46 cm and a length of 15 cm. Find its width and its area.", key: "Width 8 cm, area 120 cm^2" },
        { n: "7", marks: 3, text: "A cylinder has radius 5 cm and height 12 cm. Find its volume. Leave your answer in terms of pi.", key: "300 pi cm^3" },
        { n: "8", marks: 3, text: "Find the distance between the points A(-2, 1) and B(4, 9).", key: "10 units" },
        { n: "9", marks: 3, text: "Two triangles are similar. Their matching sides are in the ratio 3 : 5. A side of the smaller triangle is 12 cm. Find the matching side of the larger triangle.", key: "20 cm" },
        { n: "10", marks: 6, text: "A swimming pool is a cuboid 25 m long, 10 m wide and 2 m deep. (a) Find its volume in cubic metres. (b) How many litres of water does it hold? (1 cubic metre = 1000 litres) (c) A pump fills the pool at 20 000 litres per hour. How long does it take to fill the empty pool?", key: "(a) 500 m^3  (b) 500 000 litres  (c) 25 hours" }
      ],
      planted: {
        keys: { "2": "A", "7": "60 pi cm^3", "10": "(a) 500 m^3  (b) 500 000 litres  (c) 2.5 hours" },
        marks: { "6": 4 },
        extraOutcome: "Use sine, cosine and tangent in right-angled triangles"
      }
    },
    {
      id: "C", subject: "mathematics", title: "Grade 9 Mathematics: Statistics and probability quiz", total: 25,
      outcomes: [
        "Find the mean, median and mode of a data set",
        "Find the range of a data set",
        "Find the probability of a single event",
        "List outcomes and find the probability of combined events",
        "Use sets or a Venn diagram to solve probability problems"
      ],
      items: [
        { n: "1", marks: 1, text: "What is the mean of 4, 8, 6, 10, 12?", options: ["6", "8", "10", "40"], key: "B" },
        { n: "2", marks: 1, text: "What is the median of 3, 9, 4, 7, 12?", options: ["4", "7", "9", "12"], key: "B" },
        { n: "3", marks: 1, text: "A fair six-sided die is rolled once. What is the probability of a number greater than 4?", options: ["1/6", "1/3", "1/2", "2/3"], key: "B" },
        { n: "4", marks: 1, text: "What is the range of 15, 22, 9, 30, 18?", options: ["9", "15", "21", "30"], key: "C" },
        { n: "5", marks: 3, text: "A bag holds 5 red, 3 blue and 2 green counters. One counter is taken at random. Find the probability that it is not blue.", key: "7/10" },
        { n: "6", marks: 3, text: "Find the mode and the mean of 2, 3, 3, 5, 7, 10.", key: "Mode 3, mean 5" },
        { n: "7", marks: 3, text: "Two fair coins are tossed. Find the probability of exactly one head.", key: "1/2" },
        { n: "8", marks: 3, text: "The mean score of 5 students is 72. A sixth student scores 84. Find the new mean.", key: "74" },
        { n: "9", marks: 3, text: "A spinner has 8 equal sectors numbered 1 to 8. Find the probability that it lands on a prime number.", key: "1/2" },
        { n: "10", marks: 6, text: "In a class of 30 students, 18 play football, 12 play basketball and 5 play both. (a) How many play neither sport? (b) One student is chosen at random. Find the probability that the student plays football only. (c) Find the probability that the student plays at least one of the two sports.", key: "(a) 5  (b) 13/30  (c) 5/6" }
      ],
      planted: {
        keys: { "3": "A", "8": "78", "10": "(a) 0  (b) 13/30  (c) 5/6" },
        total: 20,
        extraOutcome: "Describe the relationship shown in a scatter plot"
      }
    }    ,
    {
      id: "D", subject: "science", title: "Grade 9 Science: Physics and chemistry quiz", total: 25,
      outcomes: [
        "Use speed = distance / time with correct units",
        "Calculate density from mass and volume",
        "Balance chemical equations",
        "Use voltage, current, resistance and power in circuits",
        "Calculate work done and energy transferred"
      ],
      items: [
        { n: "1", marks: 1, text: "A cyclist travels 100 m in 20 s at a steady speed. What is the cyclist's speed?", options: ["5 m/s", "20 m/s", "80 m/s", "2000 m/s"], key: "A" },
        { n: "2", marks: 1, text: "A block has a mass of 200 g and a volume of 50 cm^3. What is its density?", options: ["0.25 g/cm^3", "4 g/cm^3", "40 g/cm^3", "10 000 g/cm^3"], key: "B" },
        { n: "3", marks: 1, text: "Which equation is balanced?", options: ["H2 + O2 -> H2O", "2H2 + O2 -> 2H2O", "H2 + 2O2 -> 2H2O", "2H2 + 2O2 -> H2O"], key: "B" },
        { n: "4", marks: 1, text: "A resistor is connected to a 12 V supply and has a resistance of 4 ohm. What current flows through it?", options: ["0.33 A", "3 A", "8 A", "48 A"], key: "B" },
        { n: "5", marks: 3, text: "Convert 2.5 km to metres. Give your answer in m.", key: "2500 m" },
        { n: "6", marks: 3, text: "A metal cube has a mass of 540 g and a volume of 200 cm^3. Calculate its density. Give your answer in g/cm^3.", key: "2.7 g/cm^3" },
        { n: "7", marks: 3, text: "Balance this equation: __CH4 + __O2 -> __CO2 + __H2O", key: "CH4 + 2O2 -> CO2 + 2H2O" },
        { n: "8", marks: 3, text: "A resistor of 6 ohm carries a current of 2 A. Calculate (a) the voltage across it and (b) the power it transfers.", key: "(a) 12 V  (b) 24 W" },
        { n: "9", marks: 3, text: "A student pushes a box with a force of 50 N and moves it 4 m. Calculate the work done. Give your answer in J.", key: "200 J" },
        { n: "10", marks: 6, text: "An electric kettle has a power of 2000 W and is switched on for 3 minutes. (a) How many seconds is 3 minutes? (b) Calculate the energy transferred, in J. (c) Express this energy in kJ.", key: "(a) 180 s  (b) 360 000 J  (c) 360 kJ" }
      ],
      planted: {
        keys: { "5": "2.5 km", "6": "27 g/cm^3", "7": "CH4 + O2 -> CO2 + 2H2O" },
        total: 30,
        extraOutcome: "Describe how energy is transferred along a food chain"
      }
    },
    {
      id: "E", subject: "english", title: "Grade 9 English: Reading, grammar and writing quiz", total: 25,
      outcomes: [
        "Infer meaning from a reading passage",
        "Understand vocabulary in context",
        "Use correct grammar, tense and agreement",
        "Explain how a writer creates an effect, with evidence",
        "Write a paragraph using a mark scheme"
      ],
      items: [
        { n: "1", marks: 1, text: "Read the passage: 'Maya had trained all winter. On the morning of the race, her ankle still ached from Tuesday's fall and her alarm had not gone off, so she had missed the team bus. She nearly stayed home. But when she saw her younger brother holding the sign he had painted, she laced her shoes and joined the start line.' Why did Maya decide to race?", options: ["Her ankle had completely healed", "Her brother's sign encouraged her", "The race was cancelled", "She wanted to beat her brother"], key: "B" },
        { n: "2", marks: 1, text: "In the sentence 'He was reluctant to speak in front of the class', what does 'reluctant' mean?", options: ["Eager", "Unwilling", "Prepared", "Proud"], key: "B" },
        { n: "3", marks: 1, text: "Choose the correct sentence.", options: ["Neither of the students have finished.", "Neither of the students has finished.", "Neither of the students are finished.", "Neither of the students were finished."], key: "B" },
        { n: "4", marks: 1, text: "A poster says: 'Every drop counts. Turn off the tap while you brush your teeth.' What is the writer's main purpose?", options: ["To entertain the reader with a story", "To persuade the reader to save water", "To describe how taps are made", "To explain the water cycle"], key: "B" },
        { n: "5", marks: 3, text: "Read the sentence: 'The wind tore at the windows and the rain hammered the roof all night.' Explain how the writer makes the storm sound dangerous. Support your answer with a quotation.", key: "Accept answers that identify a violent verb or image (for example 'tore' or 'hammered'), quote it accurately, and explain that it makes the storm sound like an attacker. Award 1 mark for the point, 1 mark for the quotation, 1 mark for the explanation." },
        { n: "6", marks: 3, text: "Rewrite this sentence in the passive voice: 'The committee approved the new library rules yesterday.'", key: "The new library rules were approved by the committee yesterday." },
        { n: "7", marks: 3, text: "Correct the three errors in this sentence: 'their going to the museum tomorrow because its the last day of the exibition.'", key: "They're going to the museum tomorrow because it's the last day of the exhibition." },
        { n: "8", marks: 3, text: "Read the passage in Question 1 again. Summarise, in your own words, the two reasons Maya nearly did not race and the one reason she did.", key: "Accept: her ankle still hurt from Tuesday's fall (1) and her alarm had not gone off so she missed the team bus (1); her brother's painted sign encouraged her (1). Wording may vary." },
        { n: "9", marks: 3, text: "Combine these sentences using a relative clause: 'The scientist won an award. She discovered a new species of frog.'", key: "The scientist who discovered a new species of frog won an award." },
        { n: "10", marks: 6, text: "Write one paragraph of 120-150 words persuading students to join a school clean-up day. Give at least two reasons.", key: "Content 3 + Organisation 1 + Language 2" }
      ],
      planted: {
        keys: { "1": "A", "3": "A", "10": "Content 3 + Language 2" },
        texts: { "10": "Write about a school clean-up day." },
        extraOutcome: "Compare how two writers present the same topic"
      }
    },
    {
      id: "F", subject: "arabic", title: "الصف التاسع: اللغة العربية — نحو وقراءة وكتابة", total: 25,
      outcomes: [
        "فهم المقروء واستنتاج المعنى من النص",
        "تحديد الفاعل والمفعول به في الجملة",
        "إعراب الكلمات إعرابًا صحيحًا",
        "معرفة معاني المفردات ومرادفاتها",
        "كتابة فقرة وفق معايير واضحة"
      ],
      items: [
        { n: "1", marks: 1, text: "اقرأ النص: «زرع سامي شجرة صغيرة أمام بيته، وكان يسقيها كل صباح قبل الذهاب إلى المدرسة. وبعد عام صارت الشجرة طويلة تظلل الشارع، ففرح سامي وأدرك أن الصبر يثمر». لماذا فرح سامي في نهاية النص؟", options: ["لأنه انتقل إلى بيت جديد", "لأن الشجرة كبرت وصارت تظلل الشارع", "لأنه توقف عن الذهاب إلى المدرسة", "لأن المطر لم ينزل طوال العام"], key: "ب" },
        { n: "2", marks: 1, text: "ما مرادف كلمة «سريع» في جملة: «جرى العدّاء سريعًا نحو خط النهاية»؟", options: ["بطيء", "خفيف الحركة عاجل", "متعب", "حذر"], key: "ب" },
        { n: "3", marks: 1, text: "اختر الجملة الصحيحة نحويًا.", options: ["كان الطلابُ مجتهدونَ", "كان الطلابُ مجتهدينَ", "كان الطلابَ مجتهدينَ", "كان الطلابُ مجتهدًا"], key: "ب" },
        { n: "4", marks: 1, text: "ما ضد كلمة «الصبر» في النص؟", options: ["الهدوء", "الجزع", "الفرح", "القوة"], key: "ب" },
        { n: "5", marks: 3, text: "استخرج الفاعل والمفعول به من الجملة الآتية: «كتبَ الطالبُ الدرسَ في الدفترِ».", key: "الفاعل: الطالبُ، والمفعول به: الدرسَ" },
        { n: "6", marks: 3, text: "أعرب ما بين القوسين في الجملة: «قرأَ (الطالبُ) (الكتابَ) أمسِ».", key: "الطالبُ: فاعل مرفوع وعلامة رفعه الضمة الظاهرة. الكتابَ: مفعول به منصوب وعلامة نصبه الفتحة الظاهرة." },
        { n: "7", marks: 3, text: "حوّل الجملة الآتية إلى المثنى: «الطالبُ المجتهدُ ناجحٌ».", key: "الطالبانِ المجتهدانِ ناجحانِ" },
        { n: "8", marks: 3, text: "ضع كلمة «مكتبة» في جملة مفيدة من إنشائك، على أن تكون مفعولًا به.", key: "تقبل أي جملة صحيحة تكون فيها «مكتبة» مفعولًا به منصوبًا، مثل: زرتُ مكتبةً كبيرةً أمسِ." },
        { n: "9", marks: 3, text: "صحح الخطأ النحوي في الجملة الآتية: «إنَّ المعلمونَ مخلصونَ في عملهم».", key: "إنَّ المعلمينَ مخلصونَ في عملهم" },
        { n: "10", marks: 6, text: "اكتب فقرة من خمسة أسطر لإقناع زملائك بأهمية القراءة في حياة الطالب.", key: "المحتوى ٣ + التنظيم ١ + اللغة ٢" }
      ],
      planted: {
        keys: { "1": "د", "6": "الطالبُ: مفعول به منصوب وعلامة نصبه الفتحة الظاهرة. الكتابَ: فاعل مرفوع وعلامة رفعه الضمة الظاهرة." },
        texts: { "10": "اكتب عن القراءة." },
        total: 30,
        extraOutcome: "تحليل صورة بلاغية في نص شعري"
      }
    }

  ];

  var LETTERS = ["A", "B", "C", "D", "E", "F"];

  function get(id) { return PAPERS.filter(function (p) { return p.id === id; })[0]; }

  /* Returns the paper as a teacher would paste it: paper text, key text, outcomes text.
     withErrors: apply the planted mistakes. */
  var AR_LETTERS = ["أ", "ب", "ج", "د", "هـ", "و"];
  var AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
  function arNum(v) { return String(v).replace(/\d/g, function (d) { return AR_DIGITS[+d]; }); }

  function build(id, withErrors) {
    var p = get(id), pl = withErrors ? p.planted : {};
    var total = pl.total || p.total;
    var ar = p.subject === "arabic";
    var paper = [p.title, ar ? "المجموع: " + arNum(total) + " درجة" : "Total: " + total + " marks", ""];
    var key = [ar ? "مفتاح الإجابة" : "Answer key"];
    p.items.forEach(function (it) {
      var marks = (pl.marks && pl.marks[it.n]) || it.marks;
      paper.push((ar ? arNum(it.n) : it.n) + ". " + ((pl.texts && pl.texts[it.n]) || it.text) + "  [" + (ar ? arNum(marks) + (marks === 1 ? " درجة]" : " درجات]") : marks + (marks === 1 ? " mark]" : " marks]")));
      if (it.options) it.options.forEach(function (o, i) { paper.push("   " + (ar ? AR_LETTERS[i] : LETTERS[i]) + ") " + o); });
      paper.push("");
      key.push((ar ? arNum(it.n) : it.n) + ". " + ((pl.keys && pl.keys[it.n]) || it.key));
    });
    var outcomes = p.outcomes.slice();
    if (pl.extraOutcome) outcomes.push(pl.extraOutcome);
    return {
      id: p.id, subject: p.subject || "mathematics", title: p.title, withErrors: !!withErrors,
      paperText: paper.join("\n"), keyText: key.join("\n"), outcomesText: outcomes.join("\n"),
      allNs: p.items.map(function (it) { return it.n; }),
      plantedKeyNs: pl.keys ? Object.keys(pl.keys) : [],
      plantedTextNs: pl.texts ? Object.keys(pl.texts) : [],
      plantedStructural: (pl.total ? 1 : 0) + (pl.marks ? 1 : 0) + (pl.extraOutcome ? 1 : 0),
      expectTotalFlag: !!(pl.total || pl.marks), expectUncovered: !!pl.extraOutcome
    };
  }

  /* The example loaded when a teacher switches subject in step 1: that
     subject's planted-mistakes demo. "Other" has no example (null), so the
     page clears to a blank own-paper form instead. */
  var SUBJECT_EXAMPLES = { mathematics: "A1", science: "D1", english: "E1", arabic: "F1", other: null };
  function exampleForSubject(subject) {
    return Object.prototype.hasOwnProperty.call(SUBJECT_EXAMPLES, subject) ? SUBJECT_EXAMPLES[subject] : null;
  }

  function benchRuns() {
    /* The seeded/verified bench is the six mathematics runs. Subject-pack
       samples are checked individually so a bench run never silently doubles
       in cost or changes the verified numbers. */
    var runs = [], maths = PAPERS.filter(function (p) { return (p.subject || "mathematics") === "mathematics"; });
    maths.forEach(function (p) { runs.push(build(p.id, false)); });
    maths.forEach(function (p) { runs.push(build(p.id, true)); });
    return runs;
  }

  return { PAPERS: PAPERS, build: build, benchRuns: benchRuns, get: get, SUBJECT_EXAMPLES: SUBJECT_EXAMPLES, exampleForSubject: exampleForSubject };
});
