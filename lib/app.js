"use strict";
/* HTTP app: router, sessions, CSRF guard, security headers, static files and
   a small in-process job queue for paper reading/marking. createApp() is
   used by server.js and by the tests (with a temp database and the demo AI). */
const fs = require("fs");
const path = require("path");
const A = require("./auth.js");
const C = require("./core.js");
const { makeStore } = require("./files.js");

const PUBLIC = path.join(__dirname, "..", "public");
const STATIC_TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png" };
const SESSION_DAYS = 7;

function createApp(opts) {
  const db = opts.db;
  const ai = opts.ai;
  const secret = opts.secret;
  if (!secret || secret.length < 16) throw new Error("TADQEEQ_SECRET must be set (16+ characters).");
  const nowFn = opts.now || (() => new Date());
  const store = makeStore(path.join(opts.dataDir, "papers"), secret);
  const routes = [];
  const app = { db, ai, secret, store, opts, baseUrl: opts.baseUrl || "", secure: !!opts.secure, jobs: [], running: null, routes };

  app.route = (method, pattern, handler, o) => {
    const keys = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$");
    routes.push({ method, re, keys, handler, auth: (o && o.auth) || "user", limit: (o && o.limit) || 1024 * 1024 });
  };

  /* ---- job queue (one at a time; AI calls are the slow part) ---- */
  app.enqueue = (name, fn) => {
    app.jobs.push({ name, fn });
    if (!app.running) app.running = (async () => {
      while (app.jobs.length) {
        const j = app.jobs.shift();
        try { await j.fn(); } catch (e) { console.error("job failed", j.name, e && e.message); }
      }
      app.running = null;
    })();
  };
  app.idle = async () => { while (app.running) await app.running; };

  function securityHeaders(res) {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader("permissions-policy", "camera=(self), microphone=(), geolocation=()");
  }
  function sendJson(res, code, obj) {
    securityHeaders(res);
    res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(obj));
  }
  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on("data", (c) => { size += c.length; if (size > limit) { reject(new C.HttpError(413, "The upload is too large.")); req.destroy(); } else chunks.push(c); });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  }
  function cookies(req) {
    const out = {};
    String(req.headers.cookie || "").split(";").forEach((p) => { const i = p.indexOf("="); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
    return out;
  }
  app.setSession = (res, userId, totpPending) => {
    const token = A.newToken();
    const exp = new Date(nowFn().getTime() + SESSION_DAYS * 86400e3).toISOString();
    db.run("INSERT INTO sessions (token_hash, user_id, expires_at, totp_pending) VALUES (?,?,?,?)", A.hashToken(token), userId, exp, totpPending ? 1 : 0);
    res.setHeader("set-cookie", "tq_session=" + token + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + SESSION_DAYS * 86400 + (app.secure ? "; Secure" : ""));
    return token;
  };
  app.clearSession = (req, res) => {
    const t = cookies(req).tq_session;
    if (t) db.run("DELETE FROM sessions WHERE token_hash = ?", A.hashToken(t));
    res.setHeader("set-cookie", "tq_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0" + (app.secure ? "; Secure" : ""));
  };
  function sessionUser(req, allowPending) {
    const t = cookies(req).tq_session;
    if (!t) return null;
    const s = db.get("SELECT * FROM sessions WHERE token_hash = ?", A.hashToken(t));
    if (!s || s.expires_at < nowFn().toISOString()) return null;
    if (s.totp_pending && !allowPending) return null;
    const u = db.get("SELECT * FROM users WHERE id = ? AND active = 1", s.user_id);
    if (!u) return null;
    u._session = s; u._token = t;
    return u;
  }

  function serveStatic(req, res, url) {
    let rel = url === "/" ? "/app.html" : url;
    if (rel.startsWith("/scan/")) rel = "/scan.html";
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
    securityHeaders(res);
    res.writeHead(200, { "content-type": STATIC_TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    fs.createReadStream(file).pipe(res);
    return true;
  }

  app.handle = async (req, res) => {
    const [rawUrl, qs] = req.url.split("?");
    const url = decodeURIComponent(rawUrl);
    const query = Object.fromEntries(new URLSearchParams(qs || ""));
    try {
      if (!url.startsWith("/api/")) {
        if (req.method === "GET" && serveStatic(req, res, url)) return;
        securityHeaders(res); res.writeHead(404, { "content-type": "text/plain" }); return res.end("Not found");
      }
      const r = routes.find((x) => x.method === req.method && x.re.test(url));
      if (!r) C.fail(404, "Not found.");
      if (req.method !== "GET" && req.headers["x-tadqeeq"] !== "1") C.fail(403, "Missing request header."); // CSRF guard: cross-site forms cannot set it
      const m = r.re.exec(url); const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      const now = nowFn();
      const ctx = { req, res, params, query, db, ai, app, now, nowIso: now.toISOString() };
      if (r.auth === "user" || r.auth === "pending") {
        const u = sessionUser(req, r.auth === "pending");
        if (!u) C.fail(401, "Please sign in.");
        ctx.user = u; ctx.userId = u.id; ctx.schoolId = u.school_id; ctx.rc = C.roleContext(db, u, now);
      }
      if (req.method !== "GET") {
        const buf = await readBody(req, r.limit);
        if (buf.length) { try { ctx.body = JSON.parse(buf.toString("utf8")); } catch (e) { C.fail(400, "Bad request."); } }
        else ctx.body = {};
        if (ctx.body === null || typeof ctx.body !== "object" || Array.isArray(ctx.body)) C.fail(400, "Bad request.");
      } else ctx.body = {};
      const out = await r.handler(ctx);
      if (out && out.__file) {
        securityHeaders(res);
        res.writeHead(200, { "content-type": out.__file.type, "cache-control": "no-store", ...(out.__file.name ? { "content-disposition": 'attachment; filename="' + out.__file.name.replace(/[^\w.-]/g, "_") + '"' } : {}) });
        return res.end(out.__file.buf);
      }
      if (out && out.__html) {
        securityHeaders(res);
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        return res.end(out.__html);
      }
      sendJson(res, 200, out === undefined ? { ok: true } : out);
    } catch (e) {
      if (e instanceof C.HttpError) return sendJson(res, e.status, Object.assign({ error: e.message }, e.extra || {}));
      if (e && e.code === "not_paper") return sendJson(res, 422, { error: e.message });
      if (e && ["refused", "too_long", "tool_loop", "bad_ai_json"].includes(e.message)) return sendJson(res, 502, { error: "The AI step did not finish. Try again." });
      console.error(e);
      sendJson(res, 500, { error: "Something went wrong. Try again." });
    }
  };

  require("./routes/auth.js")(app);
  require("./routes/admin.js")(app);
  require("./routes/courses.js")(app);
  require("./routes/assessments.js")(app);
  require("./routes/papers.js")(app);
  require("./routes/approval.js")(app);
  require("./routes/export.js")(app);
  require("./routes/misc.js")(app);
  return app;
}

module.exports = { createApp };
