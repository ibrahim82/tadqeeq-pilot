"use strict";
/* Sign-in (school email + password, optional TOTP), invites, password reset,
   first-run school setup. Accounts are created by the school admin (H2). */
const A = require("../auth.js");
const C = require("../core.js");

module.exports = function (app) {
  const { db } = app;
  const attempts = new Map();
  function throttle(key, now) {
    const list = (attempts.get(key) || []).filter((t) => now - t < 15 * 60e3);
    if (list.length >= 8) C.fail(429, "Too many sign-in attempts. Wait 15 minutes and try again.");
    list.push(now); attempts.set(key, list);
  }
  const email = (v) => { const e = String(v || "").trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || e.length > 200) C.fail(400, "Enter a valid email address."); return e; };

  function inviteLink(userId, purpose, hours, nowIso) {
    const token = A.newToken();
    db.run("INSERT INTO invites (token_hash, user_id, purpose, expires_at) VALUES (?,?,?,?)", A.hashToken(token), userId, purpose, new Date(Date.parse(nowIso) + hours * 3600e3).toISOString());
    return app.baseUrl + "/#/invite/" + token;
  }
  app.inviteLink = inviteLink;

  app.route("GET", "/api/setup", () => ({ needsSetup: !db.get("SELECT id FROM schools LIMIT 1"), demo: !!app.ai.demo }), { auth: "none" });
  app.route("POST", "/api/setup", (ctx) => {
    if (db.get("SELECT id FROM schools LIMIT 1")) C.fail(409, "This server is already set up.");
    const b = ctx.body;
    const name = String(b.schoolName || "").trim(); const adminName = String(b.adminName || "").trim();
    if (!name || !adminName) C.fail(400, "Enter the school name and your name.");
    const pwErr = A.passwordProblem(b.password); if (pwErr) C.fail(400, pwErr);
    const e = email(b.adminEmail);
    const ids = db.tx(() => {
      const schoolId = db.insert("INSERT INTO schools (name) VALUES (?)", name);
      const userId = db.insert("INSERT INTO users (school_id, email, name, password_hash, is_admin) VALUES (?,?,?,?,1)", schoolId, e, adminName, A.hashPassword(b.password));
      return { schoolId, userId };
    });
    C.audit(db, { schoolId: ids.schoolId, userId: ids.userId, nowIso: ctx.nowIso }, "school.setup", "school", ids.schoolId, { name });
    app.setSession(ctx.res, ids.userId, false);
    return { ok: true };
  }, { auth: "none" });

  app.route("POST", "/api/login", (ctx) => {
    const e = email(ctx.body.email);
    throttle(e + "|" + (ctx.req.socket.remoteAddress || ""), ctx.now.getTime());
    const u = db.get("SELECT * FROM users WHERE email = ? AND active = 1", e);
    if (!u || !A.verifyPassword(ctx.body.password, u.password_hash)) {
      C.audit(db, { schoolId: u && u.school_id, userId: u && u.id, nowIso: ctx.nowIso }, "login.failed", "user", u && u.id, null);
      C.fail(401, "That email and password don't match.");
    }
    app.setSession(ctx.res, u.id, !!u.totp_secret);
    if (!u.totp_secret) C.audit(db, { schoolId: u.school_id, userId: u.id, nowIso: ctx.nowIso }, "login", "user", u.id, null);
    return { ok: true, totp: !!u.totp_secret };
  }, { auth: "none" });

  app.route("POST", "/api/login/totp", (ctx) => {
    const u = ctx.user;
    if (!u._session.totp_pending) return { ok: true };
    throttle("totp|" + u.id, ctx.now.getTime());
    if (!A.verifyTotp(u.totp_secret, ctx.body.code, ctx.now.getTime())) C.fail(401, "That code is not right. Use the current code from your authenticator app.");
    db.run("UPDATE sessions SET totp_pending = 0 WHERE token_hash = ?", A.hashToken(u._token));
    C.audit(db, ctx, "login", "user", u.id, { totp: true });
    return { ok: true };
  }, { auth: "pending" });

  app.route("POST", "/api/logout", (ctx) => { app.clearSession(ctx.req, ctx.res); return { ok: true }; }, { auth: "none" });

  app.route("GET", "/api/me", (ctx) => {
    const u = ctx.user, rc = ctx.rc;
    const school = db.get("SELECT id, name FROM schools WHERE id = ?", u.school_id);
    const leadOf = db.all("SELECT id, name FROM branches WHERE lead_user_id = ?", u.id);
    const delegated = [...rc.delegatedBranches.keys()].map((id) => db.get("SELECT id, name FROM branches WHERE id = ?", id));
    const teaches = db.all(`SELECT t.id, t.branch_id, b.name AS branch, t.section_id, g.name || ' ' || s.name AS section
      FROM teaching_assignments t JOIN branches b ON b.id = t.branch_id JOIN sections s ON s.id = t.section_id JOIN grades g ON g.id = s.grade_id WHERE t.user_id = ?`, u.id);
    const unread = db.get("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL", u.id).n;
    return { user: { id: u.id, name: u.name, email: u.email, isAdmin: !!u.is_admin, totp: !!u.totp_secret }, school, leadOf, delegated, teaches, unread, demo: !!app.ai.demo, settings: C.settingsOf(db, u.school_id) };
  });

  app.route("POST", "/api/invite/accept", (ctx) => {
    const row = db.get("SELECT * FROM invites WHERE token_hash = ?", A.hashToken(String(ctx.body.token || "")));
    if (!row || row.used_at || row.expires_at < ctx.nowIso) C.fail(400, "This link has expired. Ask your school admin for a new one.");
    const pwErr = A.passwordProblem(ctx.body.password); if (pwErr) C.fail(400, pwErr);
    db.run("UPDATE users SET password_hash = ? WHERE id = ?", A.hashPassword(ctx.body.password), row.user_id);
    db.run("UPDATE invites SET used_at = ? WHERE token_hash = ?", ctx.nowIso, row.token_hash);
    db.run("DELETE FROM sessions WHERE user_id = ?", row.user_id);
    const u = db.get("SELECT * FROM users WHERE id = ?", row.user_id);
    C.audit(db, { schoolId: u.school_id, userId: u.id, nowIso: ctx.nowIso }, row.purpose === "reset" ? "password.reset" : "invite.accepted", "user", u.id, null);
    app.setSession(ctx.res, u.id, !!u.totp_secret);
    return { ok: true, totp: !!u.totp_secret };
  }, { auth: "none" });

  app.route("POST", "/api/password/reset", (ctx) => {
    const e = email(ctx.body.email);
    throttle("reset|" + e, ctx.now.getTime());
    const u = db.get("SELECT * FROM users WHERE email = ? AND active = 1", e);
    if (u) {
      const link = inviteLink(u.id, "reset", 2, ctx.nowIso);
      db.run("INSERT INTO outbox (to_email, subject, body, send_after, created_at) VALUES (?,?,?,?,?)", u.email, "Reset your Tadqeeq password", "Open this link within 2 hours to set a new password:\n" + link, ctx.nowIso, ctx.nowIso);
      C.audit(db, { schoolId: u.school_id, userId: u.id, nowIso: ctx.nowIso }, "password.reset_requested", "user", u.id, null);
    }
    return { ok: true }; // same answer either way, so emails can't be probed
  }, { auth: "none" });

  app.route("POST", "/api/me/password", (ctx) => {
    if (!A.verifyPassword(ctx.body.current, ctx.user.password_hash)) C.fail(400, "Your current password is not right.");
    const pwErr = A.passwordProblem(ctx.body.password); if (pwErr) C.fail(400, pwErr);
    db.run("UPDATE users SET password_hash = ? WHERE id = ?", A.hashPassword(ctx.body.password), ctx.userId);
    C.audit(db, ctx, "password.changed", "user", ctx.userId, null);
  });

  app.route("POST", "/api/me/2fa/setup", (ctx) => {
    if (ctx.user.totp_secret) C.fail(409, "Two-step sign-in is already on.");
    const secret = A.newTotpSecret();
    db.run("INSERT OR REPLACE INTO invites (token_hash, user_id, purpose, expires_at) VALUES (?,?,?,?)", "totp:" + ctx.userId, ctx.userId, "totp:" + secret, new Date(ctx.now.getTime() + 15 * 60e3).toISOString());
    const uri = A.totpUri(secret, ctx.user.email);
    return require("qrcode").toString(uri, { type: "svg", margin: 1 }).then((svg) => ({ secret, uri, svg }));
  });
  app.route("POST", "/api/me/2fa/enable", (ctx) => {
    const row = db.get("SELECT * FROM invites WHERE token_hash = ?", "totp:" + ctx.userId);
    if (!row || row.expires_at < ctx.nowIso) C.fail(400, "Start again: the setup code expired.");
    const secret = row.purpose.slice(5);
    if (!A.verifyTotp(secret, ctx.body.code, ctx.now.getTime())) C.fail(400, "That code is not right.");
    db.run("UPDATE users SET totp_secret = ? WHERE id = ?", secret, ctx.userId);
    db.run("DELETE FROM invites WHERE token_hash = ?", row.token_hash);
    C.audit(db, ctx, "2fa.enabled", "user", ctx.userId, null);
  });
  app.route("POST", "/api/me/2fa/disable", (ctx) => {
    if (!A.verifyPassword(ctx.body.password, ctx.user.password_hash)) C.fail(400, "Your password is not right.");
    db.run("UPDATE users SET totp_secret = NULL WHERE id = ?", ctx.userId);
    C.audit(db, ctx, "2fa.disabled", "user", ctx.userId, null);
  });
};
