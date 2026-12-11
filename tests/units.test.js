"use strict";
/* Unit tests: auth helpers, QR signing, mapping, marking, sampling, files. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), os = require("os"), path = require("path");
const A = require("../lib/auth.js");
const K = require("../lib/marking.js");
const C = require("../lib/core.js");
const { makeStore, decodePages, readQr } = require("../lib/files.js");
const { fakeProvider } = require("../lib/ai.js");
const { parseCsv, toObjects } = require("../lib/csv.js");

test("passwords hash and verify; weak ones are refused", () => {
  const h = A.hashPassword("correct horse battery");
  assert.ok(A.verifyPassword("correct horse battery", h));
  assert.ok(!A.verifyPassword("wrong", h));
  assert.ok(A.passwordProblem("short"));
  assert.equal(A.passwordProblem("long-enough-pass"), null);
});

test("TOTP codes verify within one step and not beyond", () => {
  const s = A.newTotpSecret();
  const t0 = Date.UTC(2026, 11, 11, 8, 0, 0);
  const code = A.totpCode(s, t0);
  assert.ok(A.verifyTotp(s, code, t0 + 25e3));
  assert.ok(!A.verifyTotp(s, code, t0 + 120e3));
  assert.ok(!A.verifyTotp(s, "000000x", t0));
});

test("QR payload is signed: tampering is detected", () => {
  const q = K.qrPayload("secret-123456789012", 7, 3, "S9A01");
  assert.deepEqual(K.qrParse("secret-123456789012", q), { assessmentId: 7, sectionId: 3, studentCode: "S9A01" });
  assert.equal(K.qrParse("secret-123456789012", q.replace("S9A01", "S9A02")), null);
  assert.equal(K.qrParse("another-secret-12345", q), null);
  assert.equal(K.qrParse("secret-123456789012", "garbage"), null);
});

const students = [
  { id: 1, student_code: "S9A01", name_en: "Omar Al Mansoori", name_ar: "عمر المنصوري" },
  { id: 2, student_code: "S9A02", name_en: "Layla Al Mansoori", name_ar: "ليلى المنصوري" },
  { id: 3, student_code: "S9A03", name_en: "Yousef Al Hashimi", name_ar: null },
];
test("mapping: QR first, then printed ID, then name; never guesses", () => {
  const S = "secret-123456789012";
  const qr = K.qrParse(S, K.qrPayload(S, 5, 1, "S9A02"));
  assert.equal(K.mapPaper({ qr, assessmentId: 5, header: {}, students, alreadyMapped: new Set() }).student_id, 2);
  assert.equal(K.mapPaper({ qr, assessmentId: 6, header: {}, students, alreadyMapped: new Set() }).exception, "wrong_assessment");
  const byId = K.mapPaper({ qr: null, assessmentId: 5, header: { student_id: "s9a03", student_name: "Yousef Al Hashimi" }, students, alreadyMapped: new Set() });
  assert.equal(byId.student_id, 3); assert.equal(byId.method, "id");
  const mismatch = K.mapPaper({ qr: null, assessmentId: 5, header: { student_id: "S9A03", student_name: "Omar Al Mansoori" }, students, alreadyMapped: new Set() });
  assert.ok(mismatch.exception, "ID and name disagree -> teacher decides");
  const arabic = K.mapPaper({ qr: null, assessmentId: 5, header: { student_name: "عمر المنصورى" }, students, alreadyMapped: new Set() });
  assert.ok(arabic.student_id === 1 || arabic.exception === "confirm_match");
  const dup = K.mapPaper({ qr, assessmentId: 5, header: {}, students, alreadyMapped: new Set([2]) });
  assert.equal(dup.exception, "duplicate");
  const none = K.mapPaper({ qr: null, assessmentId: 5, header: {}, students, alreadyMapped: new Set() });
  assert.ok(["illegible", "unknown"].includes(none.exception));
});

test("marking: MCQ and numeric in code, open answers by the agent, review rules", async () => {
  const ai = fakeProvider({});
  const items = [
    { id: 1, n: "1", kind: "mcq", options: ["1", "4", "-1"], key: "B", marks: 1 },
    { id: 2, n: "2", kind: "numeric", key: "42", marks: 2 },
    { id: 3, n: "3", kind: "open", key: "parallel lines have the same gradient", marks: 2 },
    { id: 4, n: "4", kind: "writing", key: "Rubric: ideas 2, organisation 2", rubric: "ideas 2 organisation 2", marks: 4 },
    { id: 5, n: "5", kind: "numeric", key: "5", marks: 1 },
  ];
  const read = { answers: [
    { n: "1", answer: "B", legible: true, confidence: "high" },
    { n: "2", answer: "42.0", legible: true, confidence: "high" },
    { n: "3", answer: "they are parallel with the same gradient", legible: true, confidence: "high" },
    { n: "4", answer: "My essay about ideas and organisation", legible: true, confidence: "high" },
    { n: "5", answer: null, legible: false, confidence: "low" },
  ] };
  const rows = await K.markPaper(ai, { subject: "mathematics", items, read });
  const by = Object.fromEntries(rows.map((r) => [r.item_id, r]));
  assert.equal(by[1].agent_mark, 1);
  assert.equal(by[2].agent_mark, 2);
  assert.ok(by[3].agent_mark > 0 && by[3].agent_mark <= 2);
  assert.equal(by[3].agent_mark * 2 % 1, 0, "half-mark steps");
  assert.equal(by[4].needs_review, true, "writing is always checked by the teacher");
  assert.equal(by[5].needs_review, true, "illegible goes to review");
  assert.equal(by[5].agent_mark, 0);
});

test("grades, borderline and the quiz sample", () => {
  assert.equal(K.gradeFor(91, K.DEFAULT_BOUNDARIES), "A");
  assert.equal(K.gradeFor(79.9, K.DEFAULT_BOUNDARIES), "C");
  assert.ok(K.isBorderline(8.5, 10, K.DEFAULT_BOUNDARIES));   // 85%? within 1 mark of 80%/90%
  const ids = Array.from({ length: 25 }, (_, i) => i + 1);
  const s1 = K.chooseSample(ids, 7, 0.1), s2 = K.chooseSample(ids, 7, 0.1);
  assert.deepEqual(s1, s2, "deterministic");
  assert.equal(s1.length, 3);
  assert.equal(K.chooseSample([9], 7, 0.1).length, 1, "at least one");
});

test("school days skip the UAE weekend; quiet hours hold email", () => {
  assert.equal(C.addSchoolDays("2026-12-11", 1), "2026-12-14"); // Fri -> Mon
  assert.equal(C.addSchoolDays("2026-12-14", -1), "2026-12-11");
  assert.ok(C.inQuietHours(new Date("2026-12-14T18:30:00Z"), { from: 21, to: 7 })); // 22:30 Dubai
  assert.ok(!C.inQuietHours(new Date("2026-12-14T06:00:00Z"), { from: 21, to: 7 })); // 10:00 Dubai Mon
  assert.equal(C.nextSendTime(new Date("2026-12-14T18:30:00Z"), { from: 21, to: 7 }), "2026-12-15T03:00:00.000Z"); // 07:00 Dubai
});

test("paper files are encrypted at rest and checked by content", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tq-files-"));
  const st = makeStore(dir, "secret-123456789012");
  const png = require("../lib/demo.js").blankPng();
  const name = st.save([{ media_type: "image/png", data: png }]);
  const raw = fs.readFileSync(path.join(dir, name));
  assert.ok(!raw.includes(png.subarray(0, 8)), "no PNG signature in the stored file");
  assert.deepEqual(st.load(name)[0].data, png);
  assert.throws(() => makeStore(dir, "other-secret-1234567").load(name));
  assert.equal(decodePages([{ media_type: "image/png", data: Buffer.from("not an image").toString("base64") }]), null);
  // QR printed on a page is read on the server
  const QR = require("qrcode");
  const qrPng = await QR.toBuffer("TQ1|1|2|S9A01|abcdefghij", { type: "png", margin: 2, scale: 6 });
  assert.equal(readQr({ media_type: "image/png", data: qrPng }), "TQ1|1|2|S9A01|abcdefghij");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("CSV reader handles quotes, commas and Arabic", () => {
  const rows = toObjects(parseCsv('Student ID,Name EN,Name AR,Grade,Section\nS1,"Omar, Jr",عمر,9,A\n'));
  assert.equal(rows[0].student_id, "S1"); assert.equal(rows[0].name_en, "Omar, Jr"); assert.equal(rows[0].name_ar, "عمر");
});
