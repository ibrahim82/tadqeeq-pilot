/* Tadqeeq phone scanning page (E3). Opened from the QR on the teacher's
   computer: /scan/<token>. One paper at a time: take a photo of each page,
   check it is sharp and bright enough, read the QR header on the phone,
   then send. Papers wait in an offline queue (IndexedDB) until they upload. */
"use strict";
(function () {
  const token = location.pathname.split("/")[2] || "";
  const $view = document.getElementById("view");
  let INFO = null, pages = [], qrText = null, sending = false;

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else if (k === "class") el.className = v; else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  async function api(method, url, body) {
    const r = await fetch(url, { method, headers: { "content-type": "application/json", "x-tadqeeq": "1" }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "Something went wrong."); e.status = r.status; throw e; }
    return j;
  }

  /* ---- offline queue ---- */
  const DB = new Promise((res, rej) => { const q = indexedDB.open("tadqeeq-scan", 1); q.onupgradeneeded = () => q.result.createObjectStore("queue", { keyPath: "id", autoIncrement: true }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  async function store(mode, fn) { const db = await DB; return new Promise((res, rej) => { const tx = db.transaction("queue", mode); const r = fn(tx.objectStore("queue")); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); }); }
  const qAdd = (item) => store("readwrite", (s) => s.add(item));
  const qAll = () => store("readonly", (s) => s.getAll());
  const qDel = (id) => store("readwrite", (s) => s.delete(id));
  async function flush() {
    if (sending) return; sending = true;
    try {
      for (const item of (await qAll()).filter((x) => x.token === token)) {
        try { await api("POST", "/api/scan/" + token + "/papers", item.body); await qDel(item.id); }
        catch (e) { if (e.status && e.status < 500 && e.status !== 429) { await qDel(item.id); toast("A paper could not be saved: " + e.message, true); } else break; }
      }
    } finally { sending = false; await refresh(); }
  }
  window.addEventListener("online", flush);
  setInterval(flush, 15000);

  function toast(msg, err) { const t = h("div", { class: "toast" + (err ? " err" : ""), role: "status" }, msg); document.body.append(t); setTimeout(() => t.remove(), err ? 6000 : 3000); }

  /* ---- image checks: downscale, brightness, sharpness, QR ---- */
  function loadImage(file) { return new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error("That photo could not be opened.")); img.src = URL.createObjectURL(file); }); }
  async function prepare(file) {
    const img = await loadImage(file);
    const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    const x = c.getContext("2d"); x.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src);
    const data = x.getImageData(0, 0, c.width, c.height);
    // brightness and sharpness on a small grey copy (variance of the Laplacian)
    const sw = 320, sh = Math.round((c.height / c.width) * sw);
    const s = document.createElement("canvas"); s.width = sw; s.height = sh; const sx = s.getContext("2d"); sx.drawImage(c, 0, 0, sw, sh);
    const p = sx.getImageData(0, 0, sw, sh).data; const g = new Float32Array(sw * sh); let sum = 0;
    for (let i = 0; i < sw * sh; i++) { g[i] = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2]; sum += g[i]; }
    const bright = sum / (sw * sh); let lsum = 0, lsq = 0, n = 0;
    for (let y = 1; y < sh - 1; y++) for (let xx = 1; xx < sw - 1; xx++) { const i = y * sw + xx; const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - sw] - g[i + sw]; lsum += l; lsq += l * l; n++; }
    const sharp = lsq / n - (lsum / n) ** 2;
    const qr = window.jsQR ? window.jsQR(data.data, c.width, c.height, { inversionAttempts: "dontInvert" }) : null;
    const problems = [];
    if (bright < 70) problems.push("The photo is too dark. Move to better light.");
    if (bright > 245) problems.push("The photo is washed out. Avoid glare on the paper.");
    if (sharp < 60) problems.push("The photo looks blurred. Hold the phone still and try again.");
    return { b64: c.toDataURL("image/jpeg", 0.85).split(",")[1], qr: qr && /^TQ1\|/.test(qr.data) ? qr.data : null, problems, preview: c.toDataURL("image/jpeg", 0.4) };
  }

  /* ---- screen ---- */
  async function refresh() {
    try { INFO = await api("GET", "/api/scan/" + token); } catch (e) { $view.replaceChildren(h("div", { class: "card narrow" }, h("h1", null, "Scan link"), h("div", { class: "banner err" }, e.message))); return; }
    render();
  }
  async function render() {
    const queued = (await qAll().catch(() => [])).filter((x) => x.token === token).length;
    const done = INFO.students.filter((s) => s.scanned).length, absent = INFO.students.filter((s) => s.absent).length;
    const qrStudent = qrText ? INFO.students.find((s) => qrText.split("|")[3] === s.code) : null;
    const cam = h("input", { type: "file", accept: "image/*", capture: "environment", id: "cam", class: "visually-hidden", onchange: async (e) => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      try {
        const r = await prepare(f);
        if (r.problems.length && !confirm(r.problems.join(" ") + "\n\nKeep this photo anyway?")) return;
        pages.push(r); if (r.qr && !qrText) qrText = r.qr;
        render();
      } catch (err) { toast(err.message, true); }
    } });
    $view.replaceChildren(
      h("h1", null, INFO.title), h("p", { class: "hint" }, INFO.section + " · " + done + " of " + INFO.students.length + " scanned" + (absent ? " · " + absent + " absent" : "") + (INFO.processing ? " · " + INFO.processing + " being marked" : "")),
      INFO.demo ? h("div", { class: "banner warn" }, "Demo mode: the photo is stored but the answers come from a demo set, because the AI is simulated.") : null,
      queued ? h("div", { class: "banner warn" }, queued + " paper(s) waiting to upload. They send when the connection is back.") : null,
      h("section", { class: "card" },
        h("h2", null, pages.length ? "This paper: " + pages.length + " page" + (pages.length > 1 ? "s" : "") : "Next paper"),
        pages.length ? h("div", { class: "row" }, pages.map((p, i) => h("div", { class: "thumb" }, h("img", { src: p.preview, alt: "Page " + (i + 1) }), h("button", { class: "btn small ghost", onclick: () => { pages.splice(i, 1); if (!pages.some((x) => x.qr)) qrText = null; render(); } }, "Remove")))) : h("p", { class: "hint" }, "Lay the paper flat with the QR header in view. Take one photo per page."),
        pages.length ? (qrStudent ? h("div", { class: "banner ok" }, "QR read: " + qrStudent.name + " (" + qrStudent.code + ")" + (qrStudent.scanned ? ". This student already has a paper; sending adds it to the review queue." : "")) : h("div", { class: "banner warn" }, "No QR found on these pages. Tadqeeq will read the name and ID instead, and ask the teacher if unsure.")) : null,
        h("div", { class: "row" },
          h("label", { for: "cam", class: "btn" }, pages.length ? "Add another page" : "Take photo"), cam,
          pages.length ? h("button", { class: "btn good", onclick: send }, "Send this paper") : null)),
      h("section", { class: "card" }, h("h2", null, "Checklist"),
        h("ul", { class: "check" }, INFO.students.map((s) => h("li", { class: s.scanned ? "done" : s.absent ? "absent" : null }, (s.scanned ? "✓ " : s.absent ? "– " : "○ ") + s.name + " (" + s.code + ")" + (s.absent ? ", absent" : "")))),
        INFO.exceptions ? h("p", { class: "hint" }, INFO.exceptions + " paper(s) wait in the review queue on the computer.") : null));
  }
  async function send() {
    const body = { pages: pages.map((p) => ({ media_type: "image/jpeg", data: p.b64 })), qr: qrText };
    if (INFO.demo) {
      const st = qrText ? INFO.students.find((s) => qrText.split("|")[3] === s.code) : INFO.students.find((s) => !s.scanned && !s.absent);
      const answers = {}; INFO.items.forEach((it, i) => { answers[it.n] = it.kind === "mcq" ? "ABCD"[i % 4] : String(i + 1); });
      body.demo_answers = { header: { student_name: st ? st.name : null, student_id: st ? st.code : null, legible: true }, answers };
    }
    try { await qAdd({ token, body, at: Date.now() }); } catch (e) { toast("This phone could not save the paper. Try again.", true); return; }
    pages = []; qrText = null;
    toast("Paper saved. Uploading…");
    await render(); flush();
  }
  refresh().then(flush);
})();
