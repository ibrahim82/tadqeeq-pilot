"use strict";
/* Tadqeeq pilot server. Run: npm start (needs TADQEEQ_SECRET), or npm run
   demo for a seeded demo school with the built-in demo AI and no key. */
const http = require("http");
const path = require("path");
const fs = require("fs");
const { open } = require("./lib/db.js");
const { createApp } = require("./lib/app.js");
const { createProvider } = require("./lib/ai.js");

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
fs.mkdirSync(DATA_DIR, { recursive: true });

let secret = process.env.TADQEEQ_SECRET;
if (!secret) {
  const f = path.join(DATA_DIR, ".secret");
  if (process.env.NODE_ENV === "production") { console.error("Set TADQEEQ_SECRET (32+ random characters) before running in production."); process.exit(1); }
  if (!fs.existsSync(f)) fs.writeFileSync(f, require("crypto").randomBytes(32).toString("hex"), { mode: 0o600 });
  secret = fs.readFileSync(f, "utf8").trim();
  console.log("No TADQEEQ_SECRET set: using a local one in " + f + " (fine for trying it out, not for a real school).");
}

const db = open(path.join(DATA_DIR, "tadqeeq.db"));
const ai = createProvider({ provider: process.env.AI_PROVIDER, apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.TADQEEQ_MODEL, effort: process.env.TADQEEQ_EFFORT });
const baseUrl = (process.env.BASE_URL || "http://localhost:" + PORT).replace(/\/$/, "");
const app = createApp({ db, ai, secret, dataDir: DATA_DIR, baseUrl, secure: baseUrl.startsWith("https://") });

const server = http.createServer((req, res) => app.handle(req, res));
server.listen(PORT, () => {
  console.log("Tadqeeq pilot on " + baseUrl + "  (AI: " + ai.name + (ai.demo ? ", demo mode: answers come from the demo papers, no real AI" : "") + ")");
});
const timer = setInterval(() => app.flushOutbox().catch((e) => console.error(e)), 60e3);
timer.unref();
process.on("SIGTERM", () => { server.close(); db.close(); process.exit(0); });
