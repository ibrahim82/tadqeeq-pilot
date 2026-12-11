"use strict";
/* Passwords (scrypt), opaque tokens stored only as hashes, and optional TOTP
   2FA (RFC 6238) for leads/admins: I2 default "optional in pilot". */
const crypto = require("crypto");

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 });
  return "scrypt$" + salt.toString("base64") + "$" + key.toString("base64");
}
function verifyPassword(pw, stored) {
  if (!stored || !stored.startsWith("scrypt$")) return false;
  const [, s, k] = stored.split("$");
  const key = crypto.scryptSync(String(pw), Buffer.from(s, "base64"), 64, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(k, "base64");
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}
function passwordProblem(pw) {
  if (typeof pw !== "string" || pw.length < 10) return "Use at least 10 characters.";
  if (pw.length > 200) return "That password is too long.";
  return null;
}
function newToken() { return crypto.randomBytes(32).toString("base64url"); }
function hashToken(t) { return crypto.createHash("sha256").update(String(t)).digest("hex"); }

/* ---- TOTP ---- */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0; const out = [];
  for (const c of clean) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function newTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
function totpCode(secret, time) {
  const counter = Math.floor((time === undefined ? Date.now() : time) / 30000);
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1000000).toString();
  return code.padStart(6, "0");
}
function verifyTotp(secret, code, time) {
  const t = time === undefined ? Date.now() : time;
  const c = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return false;
  return [-1, 0, 1].some((w) => totpCode(secret, t + w * 30000) === c);
}
function totpUri(secret, email) {
  return "otpauth://totp/Tadqeeq:" + encodeURIComponent(email) + "?secret=" + secret + "&issuer=Tadqeeq";
}

module.exports = { hashPassword, verifyPassword, passwordProblem, newToken, hashToken, newTotpSecret, totpCode, verifyTotp, totpUri, base32Encode, base32Decode };
