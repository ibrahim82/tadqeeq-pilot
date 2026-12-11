"use strict";
/* npm run demo: builds a fresh demo school in data-demo/ (invented names,
   no real student data), then the server starts with the demo AI. */
const fs = require("fs");
const path = require("path");
const http = require("http");
const { open } = require("../lib/db.js");
const { createApp } = require("../lib/app.js");
const { fakeProvider } = require("../lib/ai.js");
const K = require("../lib/marking.js");
const { buildDemo, PASSWORD } = require("../lib/demo.js");

(async () => {
  const dir = path.resolve(process.env.DATA_DIR || path.join(__dirname, "..", "data"));
  if (fs.existsSync(path.join(dir, "tadqeeq.db"))) { console.log("A database already exists in " + dir + ". Delete that folder to rebuild the demo."); return; }
  fs.mkdirSync(dir, { recursive: true });
  const secretFile = path.join(dir, ".secret");
  if (!process.env.TADQEEQ_SECRET && !fs.existsSync(secretFile)) fs.writeFileSync(secretFile, require("crypto").randomBytes(32).toString("hex"), { mode: 0o600 });
  const secret = process.env.TADQEEQ_SECRET || fs.readFileSync(secretFile, "utf8").trim();
  const db = open(path.join(dir, "tadqeeq.db"));
  const app = createApp({ db, ai: fakeProvider({}), secret, dataDir: dir, baseUrl: process.env.BASE_URL || "http://localhost:" + (process.env.PORT || 3000) });
  const server = http.createServer((q, s) => app.handle(q, s));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const d = await buildDemo(base, { qrFor: (aid, sid, code) => K.qrPayload(secret, aid, sid, code) });
  await app.idle();
  server.close(); db.close();
  console.log("\nDemo school ready. Sign in with any of these (password " + PASSWORD + "):");
  console.log("  admin@demo.school        school admin");
  console.log("  ibrahim.lead@demo.school Mathematics lead (also teaches 9C)");
  console.log("  huda.teacher@demo.school Mathematics teacher, 9A and 9B");
  console.log("  khalid.lead@demo.school  Physics lead");
  console.log("  reem.teacher@demo.school English teacher\n");
})().catch((e) => { console.error(e); process.exit(1); });
