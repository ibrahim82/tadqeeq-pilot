"use strict";
/* Student paper storage. Pages are encrypted at rest with AES-256-GCM (F3);
   the key is derived from TADQEEQ_SECRET and never stored with the files. */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ALLOWED = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_PAGE_BYTES = 12 * 1024 * 1024;

function makeStore(dir, secret) {
  fs.mkdirSync(dir, { recursive: true });
  const key = crypto.createHash("sha256").update("tadqeeq-files:" + secret).digest();
  return {
    save(pages) {
      const name = crypto.randomBytes(16).toString("hex") + ".bin";
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([c.update(JSON.stringify(pages.map((p) => ({ media_type: p.media_type, data: Buffer.from(p.data).toString("base64") })))), c.final()]);
      fs.writeFileSync(path.join(dir, name), Buffer.concat([iv, c.getAuthTag(), body]));
      return name;
    },
    load(name) {
      if (!/^[a-f0-9]{32}\.bin$/.test(name)) throw new Error("bad_file");
      const buf = fs.readFileSync(path.join(dir, name));
      const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(12, 28));
      const json = Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
      return JSON.parse(json).map((p) => ({ media_type: p.media_type, data: Buffer.from(p.data, "base64") }));
    },
    remove(name) { if (/^[a-f0-9]{32}\.bin$/.test(name)) fs.rmSync(path.join(dir, name), { force: true }); },
  };
}

/* Accept base64 pages from the browser; check type by magic bytes, not by label. */
function decodePages(pages) {
  if (!Array.isArray(pages) || !pages.length || pages.length > 12) return null;
  const out = [];
  for (const p of pages) {
    if (!p || typeof p.data !== "string" || !ALLOWED.includes(p.media_type)) return null;
    const buf = Buffer.from(p.data, "base64");
    if (!buf.length || buf.length > MAX_PAGE_BYTES) return null;
    const sniff = buf[0] === 0xff && buf[1] === 0xd8 ? "image/jpeg" : buf.subarray(0, 4).toString("hex") === "89504e47" ? "image/png"
      : buf.subarray(0, 4).toString() === "%PDF" ? "application/pdf" : buf.subarray(8, 12).toString() === "WEBP" ? "image/webp" : null;
    if (sniff !== p.media_type) return null;
    out.push({ media_type: p.media_type, data: buf });
  }
  return out;
}

/* Server-side QR read for PNG/JPEG pages (the phone also reads it before upload). */
function readQr(page) {
  try {
    const jsQR = require("jsqr");
    let img;
    if (page.media_type === "image/png") { const { PNG } = require("pngjs"); const p = PNG.sync.read(page.data); img = { data: new Uint8ClampedArray(p.data), width: p.width, height: p.height }; }
    else if (page.media_type === "image/jpeg") { const j = require("jpeg-js").decode(page.data, { useTArray: true, maxMemoryUsageInMB: 256 }); img = { data: new Uint8ClampedArray(j.data), width: j.width, height: j.height }; }
    else return null;
    const r = jsQR(img.data, img.width, img.height);
    return r ? r.data : null;
  } catch (e) { return null; }
}

module.exports = { makeStore, decodePages, readQr, ALLOWED };
