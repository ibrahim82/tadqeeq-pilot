"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { open } = require("../lib/db.js");
const { createApp } = require("../lib/app.js");
const { fakeProvider } = require("../lib/ai.js");

const SECRET = "test-secret-0123456789abcdef";

async function startApp(opts) {
  opts = opts || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tadqeeq-test-"));
  const db = open(path.join(dir, "t.db"));
  const ai = opts.ai || fakeProvider({});
  let nowMs = opts.now ? opts.now.getTime() : null;
  const app = createApp({ db, ai, secret: SECRET, dataDir: dir, baseUrl: "http://test.local", now: () => (nowMs === null ? new Date() : new Date(nowMs)) });
  const server = http.createServer((q, s) => app.handle(q, s));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  return {
    app, db, ai, dir, base,
    setNow(d) { nowMs = d.getTime(); },
    async close() { await app.idle(); await new Promise((r) => server.close(r)); db.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

module.exports = { startApp, SECRET };
