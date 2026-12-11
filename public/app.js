/* Tadqeeq pilot web app: one page, hash routes, no framework. All data comes
   from /api; every write sends the x-tadqeeq header (CSRF guard). Text from
   the server is always set with textContent, never as HTML. */
"use strict";
(function () {
  const $view = document.getElementById("view");
  let ME = null;

  /* ---------- helpers ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (k === "checked" || k === "disabled" || k === "selected" || k === "multiple" || k === "required") el[k] = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const svgNode = (svgText) => { const d = new DOMParser().parseFromString(svgText, "image/svg+xml"); const s = d.documentElement; return s && s.nodeName === "svg" ? document.importNode(s, true) : h("span"); };
  async function api(method, url, body) {
    const r = await fetch(url, { method, headers: { "content-type": "application/json", "x-tadqeeq": "1" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const ct = r.headers.get("content-type") || "";
    if (r.status === 401 && !url.startsWith("/api/login") && !url.startsWith("/api/me") && !url.startsWith("/api/invite")) { ME = null; location.hash = "#/login"; throw new Error("Please sign in."); }
    if (ct.includes("json")) { const j = await r.json(); if (!r.ok) { const e = new Error(j.error || "Something went wrong."); e.data = j; e.status = r.status; throw e; } return j; }
    if (!r.ok) throw new Error("Something went wrong.");
    return { blob: await r.blob(), name: (/filename="([^"]+)"/.exec(r.headers.get("content-disposition") || "") || [])[1] };
  }
  const get = (u) => api("GET", u), post = (u, b) => api("POST", u, b || {}), put = (u, b) => api("PUT", u, b || {}), del = (u) => api("DELETE", u);
  function toast(msg, err) { const t = h("div", { class: "toast" + (err ? " err" : ""), role: "status" }, msg); document.body.append(t); setTimeout(() => t.remove(), err ? 6000 : 3000); }
  /* run an action from a button: disables it, shows errors, re-renders on success */
  function act(fn, after) {
    return async (ev) => {
      const b = ev && ev.currentTarget; if (b && b.tagName === "BUTTON") b.disabled = true;
      try { const out = await fn(ev); if (after !== false) await route(); return out; }
      catch (e) { toast(e.message + (e.data && e.data.blockers ? " " + e.data.blockers.join(" ") : ""), true); }
      finally { if (b && b.isConnected) b.disabled = false; }
    };
  }
  function download(file) { const a = h("a", { href: URL.createObjectURL(file.blob), download: file.name || "download" }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
  const fileToB64 = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(f); });
  const val = (id) => { const el = document.getElementById(id); return el ? (el.type === "checkbox" ? el.checked : el.value.trim()) : ""; };
  const fmtDate = (s) => (s ? new Date(s.length === 10 ? s + "T00:00:00" : s).toLocaleString("en-GB", s.length === 10 ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  const STATE_LABEL = { draft: "Draft", moderating: "Moderation", moderated: "Moderation signed", sat: "Sat", scanning: "Scanning", review: "Review", returned: "Returned to teacher", submitted: "Waiting for approval", locked: "Approved and locked", exported: "Exported" };
  const statePill = (s) => h("span", { class: "pill " + ({ locked: "good", exported: "good", returned: "fix", submitted: "check", moderating: "check" }[s] || "") }, STATE_LABEL[s] || s);
  const typeLabel = (t) => (t === "quiz" ? "Quiz" : "End-of-term exam");
  function page(title, ...kids) { $view.replaceChildren(h("h1", null, title), ...kids); document.title = title + " · Tadqeeq"; }
  function card(title, ...kids) { return h("section", { class: "card" }, title ? h("h2", null, title) : null, ...kids); }
  function table(headers, rows, opts) {
    return h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, headers.map((x) => h("th", { class: opts && opts.num && opts.num.includes(x) ? "num" : null }, x)))), h("tbody", null, rows)));
  }
  const empty = (t) => h("p", { class: "empty" }, t);
  const isLead = () => ME && (ME.leadOf.length || ME.delegated.length);

  /* ---------- shell ---------- */
  function shell() {
    document.getElementById("top").hidden = !ME;
    document.getElementById("demo").hidden = !(ME ? ME.demo : DEMO);
    if (!ME) return;
    document.getElementById("school").textContent = ME.school.name;
    document.getElementById("me").textContent = ME.user.name;
    const bell = document.getElementById("bell"); bell.replaceChildren("Notifications", ME.unread ? h("span", { class: "badge" }, ME.unread) : "");
    const links = [["#/", "Home"]];
    if (ME.teaches.length || isLead() || ME.user.isAdmin) links.push(["#/courses", "Courses"]);
    if (isLead()) links.push(["#/lead", "Lead"]);
    if (ME.user.isAdmin) links.push(["#/admin", "School setup"]);
    if (ME.user.isAdmin || isLead()) links.push(["#/audit", "Audit log"]);
    const cur = location.hash.split("/").slice(0, 2).join("/") || "#/";
    document.getElementById("nav").replaceChildren(...links.map(([href, t]) => h("a", { href, class: (cur === href || (href !== "#/" && cur.startsWith(href))) ? "on" : null }, t)));
  }
  document.getElementById("logout").addEventListener("click", async () => { await post("/api/logout"); ME = null; location.hash = "#/login"; });

  let DEMO = false;
  async function loadMe() { try { ME = await get("/api/me"); } catch (e) { ME = null; } }

  /* ---------- router ---------- */
  const routes = [];
  const on = (re, fn, opts) => routes.push({ re, fn, open: opts && opts.open });
  async function route() {
    const hash = location.hash || "#/";
    const r = routes.find((x) => x.re.test(hash));
    if (!r) { location.hash = "#/"; return; }
    if (!r.open && !ME) { await loadMe(); if (!ME) { location.hash = "#/login"; return; } }
    shell();
    try { await r.fn(...hash.match(r.re).slice(1).map((x) => (x === undefined ? x : decodeURIComponent(x)))); }
    catch (e) { if (e.message !== "Please sign in.") $view.replaceChildren(h("div", { class: "banner err" }, e.message)); }
  }
  window.addEventListener("hashchange", route);

  /* ---------- sign-in, first-run setup, invites ---------- */
  on(/^#\/login$/, async () => {
    const s = await get("/api/setup"); DEMO = s.demo; shell();
    if (s.needsSetup) { location.hash = "#/setup"; return; }
    let pending = false;
    const msg = h("div", { class: "banner err", hidden: true });
    const form = h("form", { class: "card narrow", onsubmit: async (ev) => {
      ev.preventDefault(); msg.hidden = true;
      try {
        if (pending) { await post("/api/login/totp", { code: val("code") }); }
        else { const r = await post("/api/login", { email: val("email"), password: val("pw") }); if (r.totp) { pending = true; form.querySelector("#totp").hidden = false; form.querySelector("#creds").hidden = true; return; } }
        await loadMe(); location.hash = "#/";
      } catch (e) { msg.textContent = e.message; msg.hidden = false; }
    } },
      h("h1", null, "Sign in"),
      h("p", { class: "hint" }, "Use the school email your administrator invited."),
      h("div", { id: "creds", class: "card", style: "border:0;padding:0" },
        h("label", null, "School email", h("input", { id: "email", type: "email", autocomplete: "username", required: true })),
        h("label", null, "Password", h("input", { id: "pw", type: "password", autocomplete: "current-password", required: true }))),
      h("div", { id: "totp", hidden: true }, h("label", null, "Code from your authenticator app", h("input", { id: "code", type: "text", inputmode: "numeric", autocomplete: "one-time-code" }))),
      msg, h("button", { class: "btn", type: "submit" }, "Sign in"),
      h("a", { href: "#/forgot", class: "hint" }, "Forgot your password?"),
      DEMO ? h("div", { class: "banner warn" }, "Demo accounts: admin@demo.school, ibrahim.lead@demo.school, huda.teacher@demo.school. Password: demo-pass-2026 (shown here only in demo mode).") : null);
    $view.replaceChildren(form);
  }, { open: true });

  on(/^#\/forgot$/, async () => {
    const out = h("div");
    $view.replaceChildren(h("form", { class: "card narrow", onsubmit: async (ev) => { ev.preventDefault(); const r = await post("/api/password/reset", { email: val("email") }); out.replaceChildren(h("div", { class: "banner ok" }, r.message || "If that email has an account, a reset link is on its way.")); } },
      h("h1", null, "Reset your password"), h("label", null, "School email", h("input", { id: "email", type: "email", required: true })), h("button", { class: "btn" }, "Send reset link"), out, h("a", { href: "#/login" }, "Back to sign in")));
  }, { open: true });

  on(/^#\/setup$/, async () => {
    const msg = h("div", { class: "banner err", hidden: true });
    $view.replaceChildren(h("form", { class: "card narrow", onsubmit: async (ev) => {
      ev.preventDefault();
      try { await post("/api/setup", { schoolName: val("sn"), adminName: val("an"), adminEmail: val("ae"), password: val("pw") }); await loadMe(); location.hash = "#/admin"; }
      catch (e) { msg.textContent = e.message; msg.hidden = false; }
    } }, h("h1", null, "Set up your school"), h("p", { class: "hint" }, "This runs once. You become the school admin."),
      h("label", null, "School name", h("input", { id: "sn", type: "text", required: true })),
      h("label", null, "Your name", h("input", { id: "an", type: "text", required: true })),
      h("label", null, "Your school email", h("input", { id: "ae", type: "email", required: true })),
      h("label", null, "Password (10 characters or more)", h("input", { id: "pw", type: "password", autocomplete: "new-password", required: true })),
      msg, h("button", { class: "btn" }, "Create the school")));
  }, { open: true });

  on(/^#\/invite\/(.+)$/, async (token) => {
    const msg = h("div", { class: "banner err", hidden: true });
    $view.replaceChildren(h("form", { class: "card narrow", onsubmit: async (ev) => {
      ev.preventDefault();
      if (val("pw") !== val("pw2")) { msg.textContent = "The two passwords are different."; msg.hidden = false; return; }
      try { await post("/api/invite/accept", { token, password: val("pw") }); await loadMe(); location.hash = "#/"; }
      catch (e) { msg.textContent = e.message; msg.hidden = false; }
    } }, h("h1", null, "Choose your password"), h("p", { class: "hint" }, "Welcome to Tadqeeq. Choose a password with 10 characters or more."),
      h("label", null, "Password", h("input", { id: "pw", type: "password", autocomplete: "new-password", required: true })),
      h("label", null, "Same password again", h("input", { id: "pw2", type: "password", autocomplete: "new-password", required: true })),
      msg, h("button", { class: "btn" }, "Save and sign in")));
  }, { open: true });

  /* ---------- home ---------- */
  on(/^#\/?$/, async () => {
    const [list, dl] = await Promise.all([get("/api/assessments"), get("/api/deadlines")]);
    const kids = [];
    if (ME.user.isAdmin && !ME.teaches.length && !isLead()) {
      const st = await get("/api/admin/structure");
      const checks = [
        ["Academic year and an active term", st.terms.some((t) => t.active)],
        ["Grade 9 and its sections", st.sections.length > 0],
        ["Departments and subject branches", st.branches.length > 0],
        ["Students imported", st.sections.some((s) => s.students > 0)],
        ["Teachers invited and assigned", st.assignments.length > 0],
        ["A lead teacher for each branch", st.branches.length > 0 && st.branches.every((b) => b.lead_user_id)],
      ];
      kids.push(card("Getting the school ready", h("ul", { class: "list" }, checks.map(([t, ok]) => h("li", null, t, h("span", { class: "pill " + (ok ? "good" : "check") }, ok ? "Done" : "To do")))), h("a", { class: "btn", href: "#/admin" }, "Open school setup")));
    }
    if (isLead()) kids.push(h("div", { class: "banner" }, "You lead ", [...ME.leadOf, ...ME.delegated].map((b) => b.name).join(", "), ". ", h("a", { href: "#/lead" }, "Open the lead dashboard"), " for approvals and moderation signatures."));
    if (dl.deadlines.length) kids.push(card("Coming up", table(["Assessment", "Section", "Next step", "Due"], dl.deadlines.slice(0, 8).map((d) => h("tr", { class: "click", onclick: () => (location.hash = "#/assessments/" + d.id) },
      h("td", null, d.title), h("td", null, d.section), h("td", null, d.step), h("td", null, d.due ? fmtDate(d.due) : "", d.overdue ? h("span", { class: "pill fix", style: "margin-inline-start:6px" }, "Past due") : ""))))));
    const mine = list.assessments;
    kids.push(card("Assessments", ME.teaches.length ? h("div", { class: "row" }, h("a", { class: "btn", href: "#/new" }, "New quiz or exam")) : null,
      mine.length ? table(["Title", "Type", "Section", "Subject", "Papers", "State"], mine.map((a) => h("tr", { class: "click", onclick: () => (location.hash = "#/assessments/" + a.id) },
        h("td", null, a.title), h("td", null, typeLabel(a.type)), h("td", null, a.section), h("td", null, a.branch_name), h("td", { class: "num" }, a.papers), h("td", null, statePill(a.state))))) : empty("No assessments yet.")));
    page("Hello, " + ME.user.name.split(" ")[0], ...kids);
  });

  /* ---------- new assessment ---------- */
  on(/^#\/new$/, async () => {
    const { courses } = await get("/api/courses");
    const mineCourses = courses.filter((c) => ME.teaches.some((t) => t.branch_id === c.branch_id));
    if (!mineCourses.length) return page("New quiz or exam", h("div", { class: "banner warn" }, "There is no course for your subject yet. Your lead teacher sets up the course first."));
    const lessonsBox = h("div", { class: "card", style: "padding:10px" });
    const secSel = h("select", { id: "sec" }); const courseSel = h("select", { id: "course" }, mineCourses.map((c) => h("option", { value: c.id }, c.title + " (" + c.term_name + ")")));
    async function fill() {
      const c = mineCourses.find((x) => String(x.id) === courseSel.value);
      secSel.replaceChildren(...ME.teaches.filter((t) => t.branch_id === c.branch_id).map((t) => h("option", { value: t.section_id }, t.section)));
      const cd = await get("/api/courses/" + c.id);
      lessonsBox.replaceChildren(h("h3", null, "Lessons this quiz covers"), h("p", { class: "hint" }, "The outcomes of the lessons you tick are used to check coverage. An end-of-term exam covers the whole course."),
        cd.lessons.length ? cd.lessons.map((l) => h("label", { class: "inline" }, h("input", { type: "checkbox", name: "lesson", value: l.id }), l.title + (l.week ? " (week " + l.week + ")" : ""))) : empty("No lessons in this course yet."));
    }
    courseSel.addEventListener("change", fill);
    const typeSel = h("select", { id: "type", onchange: () => { lessonsBox.hidden = typeSel.value !== "quiz"; } }, h("option", { value: "quiz" }, "Quiz"), h("option", { value: "end_of_term" }, "End-of-term exam"));
    page("New quiz or exam", h("form", { class: "card", onsubmit: act(async (ev) => {
      ev.preventDefault();
      const r = await post("/api/assessments", { course_id: Number(courseSel.value), section_id: Number(secSel.value), type: typeSel.value, title: val("title"), duration_minutes: Number(val("dur")) || null, sat_on: val("date") || null,
        lesson_ids: [...document.querySelectorAll("input[name=lesson]:checked")].map((x) => Number(x.value)) });
      location.hash = "#/assessments/" + r.id;
    }, false) },
      h("div", { class: "cols" }, h("label", null, "Course", courseSel), h("label", null, "Section", secSel)),
      h("div", { class: "cols3" }, h("label", null, "Type", typeSel), h("label", null, "Duration (minutes)", h("input", { id: "dur", type: "number", min: 5, max: 600 })), h("label", null, "Date it will be sat", h("input", { id: "date", type: "date" }))),
      h("label", null, "Title", h("input", { id: "title", type: "text", required: true, placeholder: "Quiz 2: Gradient" })),
      lessonsBox, h("div", { class: "row" }, h("button", { class: "btn" }, "Create"))));
    await fill();
  });

  /* ---------- notifications and account ---------- */
  on(/^#\/notifications$/, async () => {
    const { notifications } = await get("/api/notifications");
    page("Notifications", card(null, h("div", { class: "row" }, h("button", { class: "btn ghost small", onclick: act(async () => { await post("/api/notifications/read"); await loadMe(); }) }, "Mark all as read")),
      notifications.length ? h("ul", { class: "list" }, notifications.map((n) => h("li", { class: n.read_at ? null : "unread" },
        h("div", null, h("div", null, n.urgent ? h("span", { class: "pill fix" }, "Urgent") : "", " ", n.text), h("div", { class: "hint" }, fmtDate(n.created_at))),
        n.link ? h("a", { class: "btn small ghost", href: n.link.replace(/^\//, ""), onclick: () => post("/api/notifications/read", { ids: [n.id] }) }, "Open") : ""))) : empty("Nothing yet.")));
  });

  on(/^#\/account$/, async () => {
    const twofa = h("div");
    const { delegations } = await get("/api/delegations");
    function render2fa() {
      if (ME.user.totp) twofa.replaceChildren(h("p", null, "Two-step sign-in is on."), h("label", null, "Your password, to turn it off", h("input", { id: "pw2fa", type: "password" })),
        h("button", { class: "btn ghost small", onclick: act(async () => { await post("/api/me/2fa/disable", { password: val("pw2fa") }); await loadMe(); }) }, "Turn off"));
      else twofa.replaceChildren(h("p", { class: "hint" }, "Optional for the pilot. Adds a code from an authenticator app when you sign in."),
        h("button", { class: "btn ghost small", onclick: act(async () => {
          const s = await post("/api/me/2fa/setup");
          twofa.replaceChildren(h("p", null, "Scan this with your authenticator app, then type the 6-digit code."), h("div", { class: "qrbox" }, svgNode(s.svg)), h("p", { class: "hint mono" }, "Key: " + s.secret),
            h("label", null, "Code", h("input", { id: "c2fa", type: "text", inputmode: "numeric" })), h("button", { class: "btn small", onclick: act(async () => { await post("/api/me/2fa/enable", { code: val("c2fa") }); await loadMe(); toast("Two-step sign-in is on."); }) }, "Turn on"));
        }, false) }, "Set up two-step sign-in"));
    }
    render2fa();
    const kids = [card("Password",
      h("div", { class: "cols3" }, h("label", null, "Current password", h("input", { id: "cur", type: "password", autocomplete: "current-password" })), h("label", null, "New password", h("input", { id: "npw", type: "password", autocomplete: "new-password" })), h("div")),
      h("div", { class: "row" }, h("button", { class: "btn small", onclick: act(async () => { await post("/api/me/password", { current: val("cur"), password: val("npw") }); toast("Password changed."); }) }, "Change password"))),
    card("Two-step sign-in", twofa)];
    if (ME.leadOf.length) {
      const st = await get("/api/admin/structure").catch(() => null);
      kids.push(card("Leave cover",
        h("p", { class: "hint" }, "Let another lead teacher or the school admin approve marks for your branch while you are away. It ends by itself, at most 30 days."),
        h("div", { class: "cols3" }, h("label", null, "Branch", h("select", { id: "dbr" }, ME.leadOf.map((b) => h("option", { value: b.id }, b.name)))),
          h("label", null, "Cover by", h("select", { id: "dto" }, ((st && st.branches) || []).filter((b) => b.lead_user_id && b.lead_user_id !== ME.user.id).map((b) => h("option", { value: b.lead_user_id }, b.lead_name + " (" + b.name + " lead)")))),
          h("label", null, "Until", h("input", { id: "dend", type: "date" }))),
        h("div", { class: "row" }, h("button", { class: "btn small", onclick: act(async () => { await post("/api/delegations", { branch_id: Number(val("dbr")), to_user: Number(val("dto")), ends_at: val("dend") + "T23:59:00+04:00" }); toast("Cover set."); }) }, "Set cover")),
        delegations.length ? table(["Branch", "From", "To", "Until", ""], delegations.map((d) => h("tr", null, h("td", null, d.branch), h("td", null, d.from_name), h("td", null, d.to_name), h("td", null, fmtDate(d.ends_at), d.revoked_at ? " (ended)" : ""),
          h("td", null, !d.revoked_at && d.from_user === ME.user.id ? h("button", { class: "btn ghost small", onclick: act(() => del("/api/delegations/" + d.id)) }, "End now") : "")))) : null));
    }
    page("Your account", ...kids);
  });

  /* ---------- assessment page: the whole loop for one quiz or exam ---------- */
  const ORDER = ["draft", "moderating", "moderated", "sat", "scanning", "review", "submitted", "locked", "exported"];
  function lifecycle(state) {
    const s = state === "returned" ? "review" : state;
    const i = ORDER.indexOf(s);
    return h("div", { class: "steps" }, [["Paper", 0], ["Moderation", 1], ["Signed", 2], ["Sat", 3], ["Scanning", 4], ["Review", 5], ["Approval", 6], ["Locked", 7], ["Exported", 8]]
      .map(([t, k]) => h("span", { class: k < i ? "done" : k === i ? "now" : null }, t)));
  }

  on(/^#\/assessments\/(\d+)$/, async (id) => {
    const d = await get("/api/assessments/" + id);
    const a = d.assessment, role = d.role, st = a.state;
    const base = "/api/assessments/" + id;
    const kids = [h("div", { class: "spread" }, h("div", { class: "row" }, h("span", { class: "pill grey" }, typeLabel(a.type)), h("span", null, a.branch_name + " · " + a.grade_name + a.section_name + (a.sat_on ? " · " + fmtDate(a.sat_on) : "")), statePill(st)), lifecycle(st))];
    if (st === "returned") { const r = [...d.approvals].reverse().find((x) => x.action === "return"); if (r) kids.push(h("div", { class: "banner err" }, "Returned by " + r.user + ": " + r.comment)); }
    if (a.sitting_override_reason) kids.push(h("div", { class: "banner warn" }, "Sat before moderation was signed. Reason given: " + a.sitting_override_reason));

    // tiles
    kids.push(h("div", { class: "tiles" },
      h("div", { class: "tile" }, h("b", null, d.items.length), h("span", null, "questions")),
      h("div", { class: "tile" }, h("b", null, d.summary.maxTotal || "–"), h("span", null, "marks in total")),
      h("div", { class: "tile" }, h("b", null, d.summary.scanned + "/" + (d.summary.students - d.summary.absent)), h("span", null, "papers scanned")),
      h("div", { class: "tile" }, h("b", null, d.summary.average === null ? "–" : d.summary.average + "%"), h("span", null, "class average"))));

    if (!d.grid && role.admin) kids.push(h("div", { class: "banner" }, "School admins see results only. Student papers and marks are open to the section teacher and the branch lead."));

    // 1. questions and key
    const editable = role.teacher && ["draft", "moderating"].includes(st);
    kids.push(questionsCard(d, editable, base));
    // 2. moderation
    if (d.items.length) kids.push(moderationCard(d, base));
    // 3. sitting
    if (role.teacher && ["draft", "moderating", "moderated"].includes(st) && d.items.length) {
      const signed = st === "moderated";
      kids.push(card("Sitting",
        signed ? h("p", null, "Moderation is signed. Print the paper headers, then mark the assessment as sat when students have taken it.") : h("div", { class: "banner warn" }, "Moderation is not signed yet. You can still go ahead, with a reason. Your lead will see it."),
        signed ? null : h("label", null, "Reason for sitting before moderation is signed", h("input", { id: "ovr", type: "text" })),
        h("div", { class: "row" }, h("a", { class: "btn ghost", href: base + "/headers", target: "_blank", rel: "noopener" }, "Print paper headers"),
          h("button", { class: "btn", onclick: act(() => post(base + "/sit", { override_reason: signed ? undefined : val("ovr") })) }, "Mark as sat"))));
    }
    // 4. scanning, review and grid
    if (d.grid && ["sat", "scanning", "review", "returned", "submitted", "locked", "exported"].includes(st)) kids.push(...scanningCards(d, base));
    // 5. approval
    kids.push(approvalCard(d, base));
    page(a.title, ...kids);
    if (d.grid && d.grid.processing) setTimeout(() => { if (location.hash === "#/assessments/" + id) route(); }, 2500);
  });

  function questionsCard(d, editable, base) {
    const its = d.items;
    const body = [];
    if (editable) {
      const paper = h("textarea", { id: "paperText", placeholder: "1. Calculate 12 × 7 [1 mark]\n2. Which is the gradient of y = 4x − 1? [1 mark]\nA) 1\nB) 4\n…" });
      const key = h("textarea", { id: "keyText", placeholder: "1. 84\n2. B\n…", style: "min-height:100px" });
      const files = h("input", { type: "file", id: "pfiles", multiple: true, accept: "application/pdf,image/png,image/jpeg" });
      const draftBox = h("div");
      body.push(h("p", { class: "hint" }, "Paste the paper and the answer key, or upload them. Tadqeeq reads the questions; you check the reading before moderation runs. The agent never edits the paper."),
        h("div", { class: "cols" }, h("label", null, "Paper", paper), h("label", null, "Answer key", key)),
        h("label", null, "Or upload the paper and key (PDF or photos)", files),
        h("div", { class: "row" }, h("button", { class: "btn", onclick: act(async () => {
          const fl = [...files.files]; const pages = [];
          for (const f of fl) pages.push({ media_type: f.type || "application/pdf", data: await fileToB64(f) });
          const ex = await post(base + "/extract", { paperText: paper.value, keyText: key.value, files: pages.length ? pages : undefined });
          draftBox.replaceChildren(itemsEditor(ex.items, ex.stated_total, base, ex.problems));
        }, false) }, "Read the paper")), draftBox);
    }
    if (its.length) body.push(editable ? h("details", null, h("summary", null, "Saved questions (" + its.length + "): edit them"), itemsEditor(its, d.assessment.stated_total, base)) : itemsTable(its));
    else if (!editable) body.push(empty("No questions yet."));
    return card("Questions and answer key", ...body);
  }
  function itemsTable(its) {
    return table(["Q", "Question", "Type", "Marks", "Key"], its.map((it) => h("tr", null, h("td", null, it.n), h("td", null, it.text, it.options ? h("div", { class: "hint" }, it.options.map((o, i) => "ABCDEFGH"[i] + ") " + o).join("   ")) : ""),
      h("td", null, it.kind), h("td", { class: "num" }, it.marks), h("td", { class: "mono" }, it.key || ""))), { num: ["Marks"] });
  }
  function itemsEditor(items, statedTotal, base, problems) {
    const rows = items.map((it) => ({ ...it }));
    const tbody = h("tbody");
    const draw = () => tbody.replaceChildren(...rows.map((it, i) => h("tr", null,
      h("td", null, h("input", { type: "text", value: it.n, style: "width:48px", oninput: (e) => (it.n = e.target.value) })),
      h("td", null, h("textarea", { style: "min-height:56px;font-family:inherit", oninput: (e) => (it.text = e.target.value) }, it.text),
        h("input", { type: "text", placeholder: "Options, separated by |", value: (it.options || []).join(" | "), oninput: (e) => (it.options = e.target.value.trim() ? e.target.value.split("|").map((x) => x.trim()) : null) })),
      h("td", null, h("select", { onchange: (e) => (it.kind = e.target.value) }, ["mcq", "numeric", "open", "writing"].map((k) => h("option", { value: k, selected: it.kind === k }, k)))),
      h("td", null, h("input", { type: "number", step: "0.5", min: 0, value: it.marks, style: "width:70px", oninput: (e) => (it.marks = e.target.value === "" ? null : Number(e.target.value)) })),
      h("td", null, h("textarea", { style: "min-height:56px", oninput: (e) => (it.key = e.target.value) }, it.key || ""),
        it.kind === "writing" ? h("textarea", { placeholder: "Rubric (criteria and marks)", style: "min-height:56px", oninput: (e) => (it.rubric = e.target.value) }, it.rubric || "") : ""),
      h("td", null, h("button", { class: "btn ghost small", type: "button", onclick: () => { rows.splice(i, 1); draw(); } }, "Remove")))));
    draw();
    const total = h("input", { type: "number", value: statedTotal === null || statedTotal === undefined ? "" : statedTotal, style: "width:90px" });
    return h("div", { class: "card", style: "padding:10px" },
      problems && problems.length ? h("div", { class: "banner warn" }, problems.join(" ")) : null,
      h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, ["Q", "Question and options", "Type", "Marks", "Key", ""].map((x) => h("th", null, x)))), tbody)),
      h("div", { class: "row" }, h("button", { class: "btn ghost small", type: "button", onclick: () => { rows.push({ n: String(rows.length + 1), text: "", marks: 1, key: "", kind: "open" }); draw(); } }, "Add a question"),
        h("label", { class: "inline" }, "Total printed on the paper", total)),
      h("div", { class: "row" }, h("button", { class: "btn", onclick: act(() => put(base + "/items", { items: rows, stated_total: total.value === "" ? null : Number(total.value) })) }, "Save questions")));
  }

  function moderationCard(d, base) {
    const m = d.moderation, role = d.role, st = d.assessment.state;
    const kids = [];
    const canRun = role.teacher && ["draft", "moderating"].includes(st);
    if (!m || m.status === "superseded") {
      kids.push(h("p", { class: "hint" }, "The agent solves every question without the key, compares with your key, checks marks, numbering, outcome coverage, thinking levels and timing, then lists what to look at. It never changes the paper."));
      if (canRun) kids.push(h("div", { class: "row" }, h("button", { class: "btn", onclick: act(() => post(base + "/moderate")) }, "Run moderation")));
      return card("Moderation", ...kids);
    }
    const so = m.signoff;
    kids.push(h("div", { class: "row" }, h("span", { class: "pill " + (m.status === "signed" ? "good" : m.status === "awaiting_sign" ? "check" : "") }, { flags_ready: "Flags ready", awaiting_sign: "Waiting for the lead's signature", signed: "Signed" + (m.signed_by ? " by " + m.signed_by : ""), superseded: "Out of date" }[m.status]),
      h("span", { class: "hint" }, m.flags.length + " flag(s), " + so.openCount + " still open"), d.demo ? h("span", { class: "pill check" }, "Demo AI") : ""));
    const decide = (f, dec) => act(() => post(base + "/moderation/decide", { flag_id: f.id, decision: dec }));
    const canDecide = role.teacher && ["flags_ready", "awaiting_sign"].includes(m.status);
    kids.push(m.flags.length ? h("div", { class: "list", style: "display:flex;flex-direction:column;gap:8px" }, m.flags.map((f) => {
      const dec = m.decisions[f.id];
      return h("div", { class: "flag " + f.severity + (dec ? " decided" : "") },
        h("div", { class: "spread" }, h("h3", null, f.title), h("span", { class: "pill " + f.severity }, f.severity === "fix" ? "Fix" : f.severity === "check" ? "Check" : "Note")),
        f.detail ? h("p", null, f.detail) : null, f.fix ? h("p", { class: "hint" }, "Suggested: " + f.fix) : null, f.working ? h("details", null, h("summary", null, "Agent's working"), h("div", { class: "mono" }, f.working)) : null,
        f.severity === "note" ? null : h("div", { class: "row" }, dec ? h("span", { class: "pill " + (dec === "accepted" ? "good" : "grey") }, dec === "accepted" ? "Accepted" : "Dismissed") : null,
          canDecide ? h("button", { class: "btn small" + (dec === "accepted" ? "" : " ghost"), onclick: decide(f, dec === "accepted" ? null : "accepted") }, dec === "accepted" ? "Undo" : "Accept") : null,
          canDecide ? h("button", { class: "btn small ghost", onclick: decide(f, dec === "dismissed" ? null : "dismissed") }, dec === "dismissed" ? "Undo" : "Dismiss") : null));
    })) : h("div", { class: "banner ok" }, "No flags. The key matched on every question the agent could check."));
    if (m.log && m.log.length) kids.push(h("details", null, h("summary", null, "What the agent did"), h("ul", null, m.log.map((l) => h("li", { class: "hint" }, l)))));
    const actions = h("div", { class: "row" });
    if (canDecide && m.flags.some((f) => f.kind === "key" && m.decisions[f.id] === "accepted")) actions.append(h("button", { class: "btn ghost", onclick: act(async () => { const r = await post(base + "/moderation/apply-key-fixes"); toast(r.changed + " key(s) corrected."); }) }, "Apply accepted key fixes"));
    if (role.teacher && m.status === "flags_ready") actions.append(h("button", { class: "btn", disabled: !so.canSign, onclick: act(() => post(base + "/moderation/submit")) }, "Send to the lead to sign"));
    if (canRun) actions.append(h("button", { class: "btn ghost", onclick: act(() => post(base + "/moderate")) }, "Run again"));
    if (role.lead && ["awaiting_sign", "flags_ready"].includes(m.status)) {
      const needReason = !(m.status === "awaiting_sign" && so.canSign);
      if (needReason) actions.append(h("input", { id: "signovr", type: "text", placeholder: "Reason to sign with open flags", style: "max-width:320px" }));
      actions.append(h("button", { class: "btn good", onclick: act(() => post(base + "/moderation/sign", { override_reason: needReason ? val("signovr") : undefined })) }, needReason ? "Sign with override" : "Sign moderation"));
    }
    if (actions.childNodes.length) kids.push(actions);
    return card("Moderation", ...kids);
  }

  /* demo only: the answers a student "wrote", so the loop can be tried without real photos */
  function demoPaper(i, st, items) {
    const answers = {};
    items.forEach((it, k) => {
      const r = (i * 7 + k * 3) % 10;
      if (it.kind === "mcq") answers[it.n] = r < 7 ? (it.key || "A") : "ABCD"[(r + k) % 4];
      else if (it.kind === "numeric") answers[it.n] = r < 7 ? (it.key || "0") : String((Number(it.key) || 0) + 1);
      else answers[it.n] = r === 9 ? "??" : r < 6 ? (it.key || "") : String(it.key || "").split(" ").slice(0, 4).join(" ");
    });
    return { header: { student_name: st.name_en, student_id: st.student_code, legible: true }, answers };
  }
  const BLANK_PAGE = "iVBORw0KGgoAAAANSUhEUgAAADwAAABQCAAAAABgoUmPAAAAKUlEQVR4nO3LMQ0AAAwDoPo33YrYtQR+0oPIsizLsizLsizLsizL8q88y9OuT/aGVqcAAAAASUVORK5CYII="; // a small white PNG, for demo scans only
  function blankPageB64() { return BLANK_PAGE; }

  function scanningCards(d, base) {
    const g = d.grid, a = d.assessment, role = d.role, st = a.state;
    const out = [];
    const scanning = role.teacher && ["sat", "scanning", "review", "returned"].includes(st);
    if (scanning) {
      const files = h("input", { type: "file", id: "sfiles", multiple: true, accept: "image/jpeg,image/png,application/pdf" });
      const linkBox = h("div");
      out.push(card("Scan the papers",
        h("p", { class: "hint" }, "Scan with your phone (one paper at a time, the QR header links it to the student), or upload files from a scanner: one file per student. Papers are read and marked in the background."),
        h("div", { class: "row" },
          h("button", { class: "btn", onclick: act(async () => {
            const r = await post(base + "/scan-link");
            linkBox.replaceChildren(h("div", { class: "row" }, h("div", { class: "qrbox" }, svgNode(r.svg)), h("div", null, h("p", null, "Open your phone camera and point it at this code. The link works for 2 hours, for this assessment only."), h("p", { class: "hint mono" }, r.url))));
          }, false) }, "Scan with my phone"),
          h("label", { class: "inline" }, "Upload files", files),
          h("button", { class: "btn ghost", onclick: act(async () => {
            const fl = [...files.files]; if (!fl.length) throw new Error("Choose the scanned files first.");
            for (const f of fl) await post(base + "/papers", { pages: [{ media_type: f.type || "application/pdf", data: await fileToB64(f) }] });
            toast(fl.length + " paper(s) uploaded. Marking runs in the background.");
          }) }, "Upload"),
          d.demo ? h("button", { class: "btn ghost", onclick: act(async () => {
            const todo = g.students.filter((s) => !s.paper_id && s.status !== "absent");
            for (const [i, s] of todo.entries()) await post(base + "/papers", { pages: [{ media_type: "image/png", data: blankPageB64() }], demo_answers: demoPaper(i, s, d.items) });
          }) }, "Demo: scan the remaining papers") : null),
        linkBox));
    }
    if (g.processing || g.failed) out.push(h("div", { class: "banner" + (g.failed ? " err" : "") }, g.processing ? g.processing + " paper(s) being read and marked… " : "", g.failed ? g.failed + " paper(s) failed. Open the review queue to retry." : ""));
    if (g.exceptions.length) {
      out.push(card("Review queue: papers to match (" + g.exceptions.length + ")", h("p", { class: "hint" }, "Tadqeeq never guesses. Choose the student for each paper, or discard it."),
        table(["Paper", "What was read", "Problem", "Student", ""], g.exceptions.map((x) => {
          const sel = h("select", null, h("option", { value: "" }, "Choose…"), g.students.map((s) => h("option", { value: s.student_id, selected: s.student_id === x.student_id }, s.name_en + " (" + s.student_code + ")" + (s.paper_id ? " – has a paper" : ""))));
          return h("tr", null, h("td", null, h("a", { href: "#/papers/" + x.id }, "Open")), h("td", null, [x.read_name, x.read_code].filter(Boolean).join(" · ") || "Nothing legible"), h("td", null, x.detail || x.kind),
            h("td", null, sel), h("td", null, h("div", { class: "row" },
              h("button", { class: "btn small", onclick: act(async () => { try { await post("/api/papers/" + x.id + "/resolve", { student_id: Number(sel.value) }); } catch (e) { if (e.status === 409 && confirm(e.message)) await post("/api/papers/" + x.id + "/resolve", { student_id: Number(sel.value), replace: true }); else throw e; } }) }, "Match"),
              h("button", { class: "btn small ghost", onclick: act(() => post("/api/papers/" + x.id + "/resolve", { discard: true, reason: "Discarded from review queue" })) }, "Discard"))));
        }))));
    }
    // marks grid
    const its = g.items;
    const rows = g.students.map((s) => h("tr", { class: s.paper_id ? "click" : null, onclick: s.paper_id ? () => (location.hash = "#/papers/" + s.paper_id) : null },
      h("td", null, s.name_en, h("div", { class: "hint" }, s.student_code)),
      ...its.map((it) => { const m = s.marks && s.marks[it.id]; return h("td", { class: "cell" + (m && m.needs_review ? " review" : m && m.source === "teacher" ? " changed" : "") , title: m && m.review_reason ? m.review_reason : null }, m ? m.mark : ""); }),
      h("td", { class: "num" }, s.total === undefined ? "" : s.total + "/" + g.maxTotal),
      h("td", { class: "num" }, s.pct === undefined || s.pct === null ? "" : s.pct + "%"),
      h("td", null, s.grade || ""),
      h("td", null, s.status === "absent" ? h("span", { class: "pill grey" }, "Absent") : !s.paper_id ? h("span", { class: "pill fix" }, "No paper") : [
        s.open_reviews ? h("span", { class: "pill check" }, s.open_reviews + " to check") : null, " ",
        s.verified ? h("span", { class: "pill good" }, "Verified") : s.sampled ? h("span", { class: "pill check" }, "In sample") : null, " ",
        s.borderline ? h("span", { class: "pill check" }, "Borderline") : null, " ", s.match_method && s.match_method !== "qr" ? h("span", { class: "pill grey" }, "matched by " + s.match_method) : null]),
      scanning && !s.paper_id ? h("td", { onclick: (e) => e.stopPropagation() }, h("button", { class: "btn ghost small", onclick: act(() => put(base + "/results/" + s.student_id, { status: s.status === "absent" ? "present" : "absent" })) }, s.status === "absent" ? "Mark present" : "Mark absent")) : h("td")));
    out.push(card("Marks (" + g.students.filter((s) => s.paper_id).length + " of " + g.students.length + " students)",
      h("p", { class: "hint" }, "Amber cells need your check (unclear handwriting, low confidence or writing). Blue cells were changed by a teacher. Click a student to see the paper."),
      table(["Student", ...its.map((it) => "Q" + it.n + " /" + it.marks), "Total", "%", "Grade", "", ""], rows)));
    // readiness and submit
    if (role.teacher && ["scanning", "review", "returned"].includes(st)) {
      const r = d.readiness;
      out.push(card("Submit for approval",
        r.blockers.length ? h("ul", null, r.blockers.map((b) => h("li", null, b))) : h("div", { class: "banner ok" }, "Everything is checked. You can submit the marks to your lead."),
        a.type === "quiz" ? h("p", { class: "hint" }, "For a quiz you check a 10% sample and any borderline paper. Tadqeeq picks the sample when you finish scanning.") : h("p", { class: "hint" }, "For an end-of-term exam you verify every paper."),
        h("div", { class: "row" }, st === "scanning" ? h("button", { class: "btn ghost", onclick: act(() => post(base + "/finish-scanning")) }, "Finish scanning") : null,
          h("button", { class: "btn", disabled: !r.ready, onclick: act(() => post(base + "/submit")) }, "Submit to lead"))));
    }
    return out;
  }

  function approvalCard(d, base) {
    const a = d.assessment, role = d.role, st = a.state;
    const kids = [];
    if (d.approvals.length) kids.push(table(["When", "What", "Who", "Comment"], d.approvals.map((x) => h("tr", null, h("td", null, fmtDate(x.created_at)),
      h("td", null, { submit: "Submitted", approve: "Approved", return: "Returned", unlock: "Unlocked" }[x.action] || x.action, " v" + x.version, x.self_approved ? h("span", { class: "pill check", style: "margin-inline-start:6px" }, "Self-approved") : ""),
      h("td", null, x.user + (x.delegated_from ? " (cover for " + x.delegated_from + ")" : "")), h("td", null, x.comment || "")))));
    if (role.lead && ["sat", "scanning", "review", "returned", "submitted"].includes(st)) {
      const b = a.boundaries || [];
      const inputs = b.map((x) => ({ grade: x.grade, el: h("input", { type: "number", min: 0, max: 100, value: x.min, style: "width:70px" }) }));
      kids.push(h("div", { class: "card", style: "padding:10px" }, h("h3", null, "Grade boundaries for this " + typeLabel(a.type).toLowerCase()), h("p", { class: "hint" }, "The lead sets the boundaries before approving. Minimum % for each grade."),
        h("div", { class: "row" }, inputs.map((x) => h("label", { class: "inline" }, x.grade, x.el)),
          h("button", { class: "btn small ghost", onclick: act(() => put(base + "/boundaries", { boundaries: inputs.map((x) => ({ grade: x.grade, min: Number(x.el.value) })) })) }, "Save boundaries"))));
    }
    if (role.lead && st === "submitted") {
      kids.push(h("label", null, "Comment (needed to return)", h("input", { id: "acomment", type: "text" })),
        h("div", { class: "row" }, h("button", { class: "btn good", onclick: act(async () => { await put(base + "/boundaries", { boundaries: (d.assessment.boundaries || []) }).catch(() => {}); const r = await post(base + "/approve", { comment: val("acomment") }); if (r.self_approved) toast("Approved. It is marked as self-approved because you teach this section."); }) }, "Approve and lock"),
          h("button", { class: "btn danger", onclick: act(() => post(base + "/return", { comment: val("acomment") })) }, "Return to teacher")));
    }
    if (role.teacher && ["locked", "exported"].includes(st)) {
      const pending = d.unlock.find((u) => u.status === "pending");
      kids.push(pending ? h("div", { class: "banner warn" }, "Unlock requested: " + pending.reason) : h("div", { class: "row" }, h("input", { id: "ureason", type: "text", placeholder: "What needs correcting?", style: "max-width:420px" }),
        h("button", { class: "btn ghost", onclick: act(() => post(base + "/unlock-request", { reason: val("ureason") })) }, "Ask the lead to unlock")));
    }
    if (role.lead) d.unlock.filter((u) => u.status === "pending").forEach((u) => kids.push(h("div", { class: "banner warn" }, u.requested_by_name + " asks to unlock: " + u.reason, " ",
      h("button", { class: "btn small good", onclick: act(() => post("/api/unlock/" + u.id + "/decide", { approve: true })) }, "Unlock"), " ",
      h("button", { class: "btn small ghost", onclick: act(() => post("/api/unlock/" + u.id + "/decide", { approve: false })) }, "Decline"))));
    if (["locked", "exported"].includes(st)) kids.unshift(h("div", { class: "banner ok" }, "Approved and locked" + (st === "exported" ? ", and exported" : "") + ". Corrections need an unlock from the lead, which starts a new version."));
    return kids.length ? card("Approval", ...kids) : h("span");
  }

  /* ---------- one student's paper ---------- */
  on(/^#\/papers\/(\d+)$/, async (id) => {
    const d = await get("/api/papers/" + id);
    const p = d.paper;
    const imgs = Array.from({ length: p.pages }, (_, i) => p.media_type === "application/pdf"
      ? h("p", null, h("a", { href: "/api/papers/" + id + "/pages/" + (i + 1), target: "_blank", rel: "noopener" }, "Open the PDF"))
      : h("img", { src: "/api/papers/" + id + "/pages/" + (i + 1), alt: "Page " + (i + 1), loading: "lazy" }));
    const rows = d.rows.map(({ item, mark }) => {
      if (!mark) return h("tr", null, h("td", null, item.n), h("td", { colspan: 5, class: "hint" }, "Not marked"));
      const inp = h("input", { type: "number", min: 0, max: item.marks, step: "0.5", value: mark.mark, style: "width:70px", disabled: !d.canEdit });
      const why = h("input", { type: "text", placeholder: "Reason, if you change the mark", value: mark.override_reason || "", disabled: !d.canEdit });
      return h("tr", null, h("td", null, item.n),
        h("td", null, h("div", null, item.text), h("div", { class: "hint" }, "Key: " + (item.key || "–"))),
        h("td", null, h("div", { class: mark.legible ? "" : "pill check" }, mark.answer_text === null || mark.answer_text === undefined ? (mark.legible ? "(blank)" : "Unclear") : mark.answer_text)),
        h("td", null, h("div", null, "Agent: " + mark.agent_mark + "/" + item.marks), h("div", { class: "hint" }, mark.reason || ""), h("span", { class: "pill " + (mark.confidence === "high" ? "good" : mark.confidence === "low" ? "fix" : "check") }, mark.confidence || ""),
          mark.needs_review && !mark.verified_at ? h("span", { class: "pill check", style: "margin-inline-start:4px" }, mark.review_reason || "check") : ""),
        h("td", null, inp, " /" + item.marks, h("div", null, why)),
        h("td", null, d.canEdit ? h("div", { class: "row" },
          h("button", { class: "btn small", onclick: act(() => put("/api/marks/" + mark.id, { mark: Number(inp.value), reason: why.value })) }, "Save"),
          mark.needs_review && !mark.verified_at ? h("button", { class: "btn small ghost", onclick: act(() => post("/api/marks/" + mark.id + "/verify")) }, "Agent is right") : (mark.verified_at ? h("span", { class: "pill good" }, "Checked") : "")) : ""));
    });
    page(d.student ? d.student.name_en + " (" + d.student.student_code + ")" : "Unmatched paper",
      h("div", { class: "row" }, h("a", { href: "javascript:history.back()" }, "← Back"), h("span", { class: "pill grey" }, "Total " + d.total + "/" + d.maxTotal),
        p.match_method ? h("span", { class: "pill grey" }, "Matched by " + p.match_method) : null, p.sampled ? h("span", { class: "pill check" }, "In the 10% sample") : null, p.verified ? h("span", { class: "pill good" }, "Verified") : null,
        d.canEdit && p.status === "mapped" && !p.verified ? h("button", { class: "btn good small", onclick: act(() => post("/api/papers/" + id + "/verify")) }, "Mark paper as verified") : null,
        p.status === "failed" && d.canEdit ? h("button", { class: "btn small", onclick: act(() => post("/api/papers/" + id + "/retry")) }, "Try again") : null),
      p.exception_detail ? h("div", { class: "banner warn" }, p.exception_detail) : null,
      h("div", { class: "cols" }, card("Answers and marks", table(["Q", "Question", "Answer read", "Agent", "Mark", ""], rows)), card("Scanned pages", h("div", { class: "pages" }, imgs))));
  });

  /* ---------- lead dashboard ---------- */
  on(/^#\/lead$/, async () => {
    const d = await get("/api/lead/dashboard");
    const aRow = (x) => h("tr", { class: "click", onclick: () => (location.hash = "#/assessments/" + x.id) }, h("td", null, x.title, h("div", { class: "hint" }, typeLabel(x.type) + " · " + x.section + " · " + x.teacher)),
      h("td", null, statePill(x.state)), h("td", { class: "num" }, x.scanned + "/" + x.students), h("td", { class: "num" }, x.average === null || x.average === undefined ? "" : x.average + "%"));
    const delegated = d.branches.filter((b) => b.delegated);
    page("Lead teacher",
      delegated.length ? h("div", { class: "banner warn" }, "You are covering for: " + delegated.map((b) => b.name).join(", ") + ". Your approvals there are recorded as cover.") : null,
      d.unlocks.length ? card("Unlock requests", table(["Assessment", "Asked by", "Reason", ""], d.unlocks.map((u) => h("tr", null, h("td", null, h("a", { href: "#/assessments/" + u.assessment_id }, u.title)), h("td", null, u.requested_by_name), h("td", null, u.reason),
        h("td", null, h("div", { class: "row" }, h("button", { class: "btn small good", onclick: act(() => post("/api/unlock/" + u.id + "/decide", { approve: true })) }, "Unlock"), h("button", { class: "btn small ghost", onclick: act(() => post("/api/unlock/" + u.id + "/decide", { approve: false })) }, "Decline"))))))) : null,
      h("div", { class: "cols" },
        card("Waiting for your approval (" + d.pendingApprovals.length + ")", d.pendingApprovals.length ? table(["Assessment", "State", "Scanned", "Average"], d.pendingApprovals.map(aRow)) : empty("Nothing waiting.")),
        card("Moderation to sign (" + d.moderationQueue.length + ")", d.moderationQueue.length ? table(["Assessment", "State", "Scanned", "Average"], d.moderationQueue.map(aRow)) : empty("Nothing waiting."))),
      card("Pacing this term", d.pacing.length ? table(["Course", "Section", "Lessons taught"], d.pacing.map((p) => h("tr", null, h("td", null, h("a", { href: "#/courses/" + p.course_id }, p.title)), h("td", null, p.section),
        h("td", null, h("div", { class: "bar" }, h("span", { style: "width:" + (p.lessons ? Math.round((100 * p.taught) / p.lessons) : 0) + "%" })), p.taught + " of " + p.lessons)))) : empty("No course for the active term yet.")),
      card("All assessments in your branches", d.assessments.length ? table(["Assessment", "State", "Scanned", "Average"], d.assessments.map(aRow)) : empty("None yet.")),
      d.selfApproved.length || d.overrides.length ? card("For the record",
        d.selfApproved.length ? h("p", null, "Self-approved (you teach the section or edited marks): ", d.selfApproved.map((x) => h("a", { href: "#/assessments/" + x.id, style: "margin-inline-end:8px" }, x.title + " " + x.section))) : null,
        d.overrides.length ? h("p", null, "Sat before moderation was signed: ", d.overrides.map((x) => h("a", { href: "#/assessments/" + x.id, style: "margin-inline-end:8px" }, x.title + " (" + x.sitting_override_reason + ")"))) : null) : null,
      card("Teachers", table(["Teacher", "Branch", "Section"], d.teachers.map((t) => h("tr", null, h("td", null, t.name), h("td", null, t.branch), h("td", null, t.section))))));
  });

  /* ---------- courses ---------- */
  on(/^#\/courses$/, async () => {
    const [d, s] = await Promise.all([get("/api/courses"), get("/api/admin/structure").catch(() => null)]);
    const kids = [card(null, d.courses.length ? table(["Course", "Branch", "Grade", "Term", "Status"], d.courses.map((c) => h("tr", { class: "click", onclick: () => (location.hash = "#/courses/" + c.id) },
      h("td", null, c.title), h("td", null, c.branch_name), h("td", null, c.grade_name), h("td", null, c.term_name), h("td", null, h("span", { class: "pill " + (c.status === "published" ? "good" : "grey") }, c.status === "published" ? "Published" : "Draft"))))) : empty("No courses yet. The branch lead creates the course for each grade and term."))];
    const myBranches = s ? s.branches.filter((b) => ME.leadOf.includes(b.id)) : [];
    if (myBranches.length && s) {
      const activeTerm = s.terms.find((t) => t.active);
      kids.push(card("Create a course",
        h("div", { class: "grid3" },
          h("label", null, "Branch", h("select", { id: "cbranch" }, myBranches.map((b) => h("option", { value: b.id }, b.name)))),
          h("label", null, "Grade", h("select", { id: "cgrade" }, s.grades.map((g) => h("option", { value: g.id }, "Grade " + g.name)))),
          h("label", null, "Term", h("select", { id: "cterm" }, s.terms.map((t) => h("option", { value: t.id, selected: activeTerm && t.id === activeTerm.id }, t.name))))),
        h("label", null, "Title", h("input", { id: "ctitle", type: "text", placeholder: "Grade 9 Mathematics, Term 1" })),
        h("button", { class: "btn", onclick: act(async () => { const r = await post("/api/courses", { branch_id: Number(val("cbranch")), grade_id: Number(val("cgrade")), term_id: Number(val("cterm")), title: val("ctitle") }); location.hash = "#/courses/" + r.id; }, false) }, "Create")));
    }
    page("Courses", ...kids);
  });

  on(/^#\/courses\/(\d+)$/, async (id) => {
    const d = await get("/api/courses/" + id);
    const c = d.course, oById = new Map(d.outcomes.map((o) => [o.id, o]));
    const prog = new Map(d.progress.map((p) => [p.lesson_id + ":" + p.section_id, p]));
    const notes = new Map(d.notes.map((n) => [n.lesson_id, n.note]));
    const mySections = d.sections.filter((s) => d.canEdit || ME.teaches.some((t) => t.section_id === s.id));
    const unitCards = d.units.map((u) => {
      const ls = d.lessons.filter((l) => l.unit_id === u.id);
      return h("div", { class: "unit" }, h("h3", null, "Unit " + u.position + ": " + u.title),
        ls.length ? table(["Lesson", "Outcomes", ...mySections.map((s) => s.label), "My note"], ls.map((l) => {
          const note = h("input", { type: "text", value: notes.get(l.id) || "", placeholder: "Private note" });
          return h("tr", null, h("td", null, l.title, l.week ? h("div", { class: "hint" }, "Week " + l.week) : null),
            h("td", null, l.outcome_ids.map((oid) => oById.get(oid)).filter(Boolean).map((o) => h("span", { class: "pill grey", title: o.text, style: "margin-inline-end:4px" }, o.code))),
            ...mySections.map((s) => { const p = prog.get(l.id + ":" + s.id); const mine = ME.teaches.some((t) => t.section_id === s.id && t.branch_id === c.branch_id);
              return h("td", null, mine ? h("input", { type: "checkbox", checked: !!p, title: p ? "Taught " + p.taught_on : "Mark as taught", onchange: act((e) => post("/api/lessons/" + l.id + "/progress", { section_id: s.id, taught: e.target.checked })) }) : (p ? "✓" : "")); }),
            h("td", null, h("div", { class: "row" }, note, h("button", { class: "btn small ghost", onclick: act(() => put("/api/lessons/" + l.id + "/note", { note: note.value }), false) }, "Save"))));
        })) : empty("No lessons yet."),
        d.canEdit ? h("div", { class: "row" }, h("input", { type: "text", id: "nl" + u.id, placeholder: "New lesson title" }), h("input", { type: "text", id: "nw" + u.id, placeholder: "Week", style: "width:70px" }),
          h("select", { id: "no" + u.id, multiple: true, size: 2, title: "Outcomes (hold Ctrl or Cmd to pick several)" }, d.outcomes.map((o) => h("option", { value: o.id }, o.code))),
          h("button", { class: "btn small", onclick: act(() => post("/api/units/" + u.id + "/lessons", { title: val("nl" + u.id), week: val("nw" + u.id), outcome_ids: [...document.getElementById("no" + u.id).selectedOptions].map((x) => Number(x.value)) })) }, "Add lesson")) : null);
    });
    const kids = [
      h("div", { class: "row" }, h("span", { class: "pill " + (c.status === "published" ? "good" : "grey") }, c.status === "published" ? "Published" : "Draft"),
        h("a", { class: "btn ghost small", href: "#/export/" + c.id }, "Term marks and Excel export"),
        d.canEdit && c.status !== "published" ? h("button", { class: "btn small", onclick: act(() => post("/api/courses/" + id + "/publish")) }, "Publish to teachers") : null),
    ];
    if (d.spec) {
      const dr = d.spec.draft;
      kids.push(card("Draft from the specification (check before publishing)",
        h("p", { class: "hint" }, (dr.units || []).length + " units, " + (dr.outcomes || []).length + " outcomes. Nothing is added until you publish."),
        (dr.units || []).map((u) => h("div", null, h("strong", null, u.title), h("ul", null, (u.lessons || []).map((l) => h("li", null, l.title + (l.outcome_codes && l.outcome_codes.length ? " (" + l.outcome_codes.join(", ") + ")" : "")))))),
        (dr.outcomes || []).length ? h("p", { class: "hint" }, "Outcomes: " + dr.outcomes.map((o) => o.code).join(", ")) : null,
        h("div", { class: "row" }, h("button", { class: "btn good", onclick: act(() => post("/api/spec/" + d.spec.id + "/publish")) }, "Publish this draft"), h("button", { class: "btn ghost", onclick: act(() => post("/api/spec/" + d.spec.id + "/discard")) }, "Discard"))));
    }
    kids.push(card("Units and lessons", unitCards.length ? unitCards : empty("No units yet."),
      d.canEdit ? h("div", { class: "row" }, h("input", { type: "text", id: "nunit", placeholder: "New unit title" }), h("button", { class: "btn small", onclick: act(() => post("/api/courses/" + id + "/units", { title: val("nunit") })) }, "Add unit")) : null));
    if (d.canEdit) {
      const specFile = h("input", { type: "file", id: "specfile", accept: "application/pdf" });
      kids.push(h("div", { class: "cols" },
        card("Outcome library", d.outcomes.length ? table(["Code", "Outcome"], d.outcomes.map((o) => h("tr", null, h("td", { class: "mono" }, o.code), h("td", null, o.text)))) : empty("No outcomes yet."),
          h("label", null, "Paste outcomes, one per line: code, space, text", h("textarea", { id: "olines", rows: 4, placeholder: "M9.5 Solve simultaneous linear equations" })),
          h("button", { class: "btn small", onclick: act(async () => { const r = await post("/api/branches/" + c.branch_id + "/outcomes", { lines: val("olines") }); toast(r.added + " added, " + r.updated + " updated" + (r.errors.length ? ", " + r.errors.length + " lines not understood" : "")); }) }, "Add outcomes")),
        card("Build from the course specification", h("p", { class: "hint" }, "Upload the specification PDF or paste its text. Tadqeeq drafts units, lessons and outcomes for you to check."),
          h("label", null, "PDF", specFile), h("label", null, "Or paste the text", h("textarea", { id: "spectext", rows: 4 })),
          h("button", { class: "btn small", onclick: act(async () => { const f = specFile.files[0]; await post("/api/courses/" + id + "/spec", f ? { file: { media_type: "application/pdf", data: await fileToB64(f) } } : { text: val("spectext") }); }) }, "Draft the course"))));
    }
    page(c.title, ...kids);
  });

  /* ---------- export ---------- */
  on(/^#\/export\/(\d+)$/, async (id) => {
    const [pv, ex] = await Promise.all([get("/api/courses/" + id + "/export/preview?draft=1"), get("/api/courses/" + id + "/exports")]);
    const quizN = Math.max(0, ...pv.rows.map((r) => (r.quizzes || []).length));
    page("Term marks: " + pv.course.title,
      h("p", { class: "hint" }, pv.course.grade + " · " + pv.course.branch + " · " + pv.course.term + " · Quizzes " + pv.weighting.quiz + "%, end-of-term " + pv.weighting.end_of_term + "%"),
      pv.notFinal.length ? h("div", { class: "banner warn" }, "Not approved yet: " + pv.notFinal.map((x) => x.title + " " + x.section + " (" + (STATE_LABEL[x.state] || x.state) + ")").join(", ") + ". The final export leaves these out; a draft includes them, highlighted.") : h("div", { class: "banner ok" }, "Every assessment is approved."),
      h("div", { class: "row" },
        pv.canFinal ? h("button", { class: "btn", onclick: act(async () => download(await post("/api/courses/" + id + "/export", { draft: false }))) }, "Download final Excel") : null,
        h("button", { class: "btn ghost", onclick: act(async () => download(await post("/api/courses/" + id + "/export", { draft: true }))) }, "Download draft Excel")),
      card("Preview (draft view)", pv.rows.length ? table(["ID", "Student", "Section", ...Array.from({ length: quizN }, (_, i) => "Quiz " + (i + 1)), "Quiz avg", "End of term", "Term %", "Grade", "Note"],
        pv.rows.map((r) => h("tr", null, h("td", { class: "mono" }, r.code), h("td", null, r.name), h("td", null, r.section), ...Array.from({ length: quizN }, (_, i) => h("td", { class: "num" }, r.quizzes && r.quizzes[i] !== null && r.quizzes[i] !== undefined ? r.quizzes[i] : "")),
          h("td", { class: "num" }, r.quizAvg ?? ""), h("td", { class: "num" }, r.eot ?? ""), h("td", { class: "num" }, r.term ?? ""), h("td", null, r.grade || ""), h("td", { class: "hint" }, r.note || "")))) : empty("No students yet.")),
      card("Past exports", ex.exports.length ? table(["When", "Kind", "By", ""], ex.exports.map((e) => h("tr", null, h("td", null, fmtDate(e.created_at)), h("td", null, e.draft ? "Draft" : "Final"), h("td", null, e.by_name),
        h("td", null, h("button", { class: "btn small ghost", onclick: act(async () => download(await get("/api/exports/" + e.id + "/download")), false) }, "Download"))))) : empty("None yet.")));
  });

  /* ---------- school setup (admin) ---------- */
  on(/^#\/admin(?:\/(\w+))?$/, async (tab) => {
    tab = tab || "structure";
    const s = await get("/api/admin/structure");
    const tabs = [["structure", "Years and classes"], ["people", "People"], ["teaching", "Who teaches what"], ["import", "Import"], ["settings", "Settings"], ["outbox", "Emails"]];
    const nav = h("div", { class: "tabs" }, tabs.map(([k, t]) => h("a", { href: "#/admin/" + k, class: k === tab ? "on" : null }, t)));
    const opt = (rows, label) => rows.map((r) => h("option", { value: r.id }, label(r)));
    let body;
    if (tab === "structure") {
      body = [h("div", { class: "cols" },
        card("Academic year and terms", table(["Year", "Terms"], s.years.map((y) => h("tr", null, h("td", null, y.name, y.active ? h("span", { class: "pill good", style: "margin-inline-start:6px" }, "Active") : null),
          h("td", null, s.terms.filter((t) => t.year_id === y.id).map((t) => h("span", { style: "margin-inline-end:10px" }, t.name, " ", t.active ? h("span", { class: "pill good" }, "Active") : h("button", { class: "btn small ghost", onclick: act(() => post("/api/admin/terms/" + t.id + "/activate")) }, "Make active"))))))),
          h("div", { class: "row" }, h("input", { id: "yname", placeholder: "2026-2027", style: "width:120px" }), h("button", { class: "btn small", onclick: act(() => post("/api/admin/years", { name: val("yname") })) }, "Add year")),
          s.years.length ? h("div", { class: "row" }, h("select", { id: "tyear" }, opt(s.years, (y) => y.name)), h("select", { id: "tnum" }, [1, 2, 3].map((n) => h("option", { value: n }, "Term " + n))),
            h("label", { class: "inline" }, h("input", { type: "checkbox", id: "tact" }), "Active"), h("button", { class: "btn small", onclick: act(() => post("/api/admin/terms", { year_id: Number(val("tyear")), number: Number(val("tnum")), active: val("tact") })) }, "Add term")) : null),
        card("Grades and sections", table(["Grade", "Sections (students)"], s.grades.map((g) => h("tr", null, h("td", null, g.name), h("td", null, s.sections.filter((x) => x.grade_id === g.id).map((x) => x.name + " (" + x.students + ")").join(", "))))),
          h("div", { class: "row" }, h("input", { id: "gname", placeholder: "9", style: "width:60px" }), h("button", { class: "btn small", onclick: act(() => post("/api/admin/grades", { name: val("gname") })) }, "Add grade")),
          s.grades.length ? h("div", { class: "row" }, h("select", { id: "sgrade" }, opt(s.grades, (g) => "Grade " + g.name)), h("input", { id: "sname", placeholder: "A", style: "width:60px" }), h("button", { class: "btn small", onclick: act(() => post("/api/admin/sections", { grade_id: Number(val("sgrade")), name: val("sname") })) }, "Add section")) : null)),
        card("Departments and subject branches", table(["Department", "Branch", "Subject", "Lead teacher"], s.branches.map((b) => h("tr", null, h("td", null, b.department), h("td", null, b.name), h("td", null, (s.subjects.find((x) => x.key === b.subject) || {}).label || b.subject),
          h("td", null, h("select", { onchange: act((e) => post("/api/admin/branches/" + b.id + "/lead", { user_id: Number(e.target.value) || null })) }, h("option", { value: "" }, "No lead"), s.users.filter((u) => u.active).map((u) => h("option", { value: u.id, selected: u.id === b.lead_user_id }, u.name))))))),
          h("div", { class: "row" }, h("input", { id: "dname", placeholder: "Department, e.g. Science" }), h("button", { class: "btn small", onclick: act(() => post("/api/admin/departments", { name: val("dname") })) }, "Add department")),
          s.departments.length ? h("div", { class: "row" }, h("select", { id: "bdep" }, opt(s.departments, (x) => x.name)), h("input", { id: "bname", placeholder: "Branch, e.g. Physics" }),
            h("select", { id: "bsub" }, s.subjects.map((x) => h("option", { value: x.key }, x.label))), h("button", { class: "btn small", onclick: act(() => post("/api/admin/branches", { department_id: Number(val("bdep")), name: val("bname"), subject: val("bsub") })) }, "Add branch")) : null)];
    } else if (tab === "people") {
      const linkBox = h("div");
      const showLink = (r) => linkBox.replaceChildren(h("div", { class: "banner ok" }, "Invite link (also queued as an email): ", h("span", { class: "mono" }, r.link)));
      body = [card("People", linkBox, table(["Name", "Email", "Role", "Status", ""], s.users.map((u) => h("tr", null, h("td", null, u.name), h("td", null, u.email), h("td", null, u.is_admin ? "Admin" : "Teacher", s.branches.some((b) => b.lead_user_id === u.id) ? " · Lead" : ""),
          h("td", null, !u.active ? h("span", { class: "pill grey" }, "Deactivated") : u.joined ? h("span", { class: "pill good" }, "Joined" + (u.totp ? ", 2FA on" : "")) : h("span", { class: "pill check" }, "Invited")),
          h("td", null, h("div", { class: "row" }, !u.joined && u.active ? h("button", { class: "btn small ghost", onclick: act(async () => showLink(await post("/api/admin/users/" + u.id + "/reinvite")), false) }, "New link") : null,
            u.id !== ME.user.id ? h("button", { class: "btn small ghost", onclick: act(() => post("/api/admin/users/" + u.id + "/active", { active: !u.active })) }, u.active ? "Deactivate" : "Reactivate") : null))))),
        h("h3", null, "Invite someone"), h("div", { class: "row" }, h("input", { id: "uname", placeholder: "Full name" }), h("input", { id: "uemail", type: "email", placeholder: "School email" }), h("label", { class: "inline" }, h("input", { type: "checkbox", id: "uadmin" }), "School admin"),
          h("button", { class: "btn small", onclick: act(async () => showLink(await post("/api/admin/users", { name: val("uname"), email: val("uemail"), is_admin: val("uadmin") })), false) }, "Invite")))];
    } else if (tab === "teaching") {
      body = [card("Who teaches what", table(["Teacher", "Branch", "Section", ""], s.assignments.map((a) => h("tr", null, h("td", null, a.teacher), h("td", null, a.branch), h("td", null, a.section), h("td", null, h("button", { class: "btn small ghost", onclick: act(() => del("/api/admin/assignments/" + a.id)) }, "Remove"))))),
        h("div", { class: "row" }, h("select", { id: "ateach" }, opt(s.users.filter((u) => u.active), (u) => u.name)), h("select", { id: "abranch" }, opt(s.branches, (b) => b.name)), h("select", { id: "asec" }, opt(s.sections, (x) => x.grade_name + x.name)),
          h("button", { class: "btn small", onclick: act(() => post("/api/admin/assignments", { user_id: Number(val("ateach")), branch_id: Number(val("abranch")), section_id: Number(val("asec")) })) }, "Assign")))];
    } else if (tab === "import") {
      const out = h("div");
      const mk = (kind, cols, sample) => {
        const f = h("input", { type: "file", accept: ".csv,.xlsx" }), ta = h("textarea", { rows: 4, placeholder: sample });
        const bodyOf = async (commit) => { const file = f.files[0]; const b = file ? (file.name.endsWith(".xlsx") ? { xlsx: await fileToB64(file) } : { csv: await file.text() }) : { csv: ta.value }; return Object.assign(b, { commit }); };
        const show = (r) => out.replaceChildren(card("Preview: " + kind, h("p", null, Object.entries(r.summary).map(([k, v]) => v + " " + k).join(" · ")),
          r.errors && r.errors.length ? h("ul", { class: "err" }, r.errors.map((e) => h("li", null, "Line " + e.line + ": " + e.problem))) : null,
          r.preview ? table(Object.keys(r.preview[0] || {}).filter((k) => !/_id$/.test(k)), r.preview.slice(0, 50).map((p) => h("tr", null, Object.entries(p).filter(([k]) => !/_id$/.test(k)).map(([, v]) => h("td", null, Array.isArray(v) ? v.join(", ") : v ?? ""))))) : null,
          r.links && r.links.length ? h("div", null, h("p", null, "Invite links (also queued as emails):"), h("ul", null, r.links.map((l) => h("li", { class: "mono" }, (l.email || "") + " " + l.link)))) : null,
          r.preview && !(r.errors && r.errors.length) ? h("button", { class: "btn good", onclick: act(async () => { show(await post("/api/admin/import/" + kind, await bodyOf(true))); toast("Imported."); }, false) }, "Import these rows") : null));
        return card("Import " + kind, h("p", { class: "hint" }, "Columns: " + cols + ". Upload a CSV or Excel file, or paste CSV. You see a preview before anything changes; re-importing updates rows, it never duplicates."),
          f, ta, h("button", { class: "btn small", onclick: act(async () => show(await post("/api/admin/import/" + kind, await bodyOf(false))), false) }, "Preview"));
      };
      body = [h("div", { class: "cols" }, mk("students", "student_id, name_en, name_ar, grade, section", "student_id,name_en,name_ar,grade,section\nS9001,Aisha Al Mansoori,عائشة المنصوري,9,A"),
        mk("teachers", "name, email, branch, sections (e.g. 9A;9B)", "name,email,branch,sections\nHuda Saeed,huda@school.ae,Mathematics,9A;9B")), out];
    } else if (tab === "settings") {
      const st = s.settings;
      const bIn = st.boundaries.map((b) => ({ grade: b.grade, el: h("input", { type: "number", min: 0, max: 100, value: b.min, style: "width:70px" }) }));
      const dl = Object.entries(st.deadlines).map(([k, v]) => ({ k, el: h("input", { type: "number", min: 0, max: 30, value: v, style: "width:70px" }) }));
      const DL = { moderation_before_sitting: "Moderation done, days before the sitting", lead_sign: "Lead signs moderation within", scan_after_sitting: "Scan within, after the sitting", review_after_scan: "Review within, after scanning", approve_after_submit: "Lead approves within, after submit" };
      body = [card("Term weighting and grades",
        h("div", { class: "row" }, h("label", { class: "inline" }, "Quizzes %", h("input", { id: "wq", type: "number", value: st.weighting.quiz, style: "width:70px" })), h("label", { class: "inline" }, "End of term %", h("input", { id: "we", type: "number", value: st.weighting.end_of_term, style: "width:70px" })),
          h("label", { class: "inline" }, "Quizzes per term", h("input", { id: "qc", type: "number", min: 0, max: 20, value: st.quiz_count ?? "", style: "width:70px" }))),
        h("h3", null, "Default grade boundaries (minimum %)"), h("div", { class: "row" }, bIn.map((x) => h("label", { class: "inline" }, x.grade, x.el))),
        h("h3", null, "Deadlines, in school days"), dl.map((x) => h("div", { class: "row" }, h("span", { style: "min-width:300px" }, DL[x.k] || x.k), x.el)),
        h("label", { class: "inline" }, h("input", { type: "checkbox", id: "dig", checked: st.digest }), "Send one daily email digest instead of separate emails"),
        h("p", { class: "hint" }, "Admins see aggregate results only, not individual papers (pilot default). Quiet hours: no emails " + st.quiet_hours.from + ":00 to " + st.quiet_hours.to + ":00 Dubai time."),
        h("button", { class: "btn", onclick: act(() => put("/api/admin/settings", { weighting: { quiz: Number(val("wq")), end_of_term: Number(val("we")) }, quiz_count: val("qc") === "" ? null : Number(val("qc")),
          boundaries: bIn.map((x) => ({ grade: x.grade, min: Number(x.el.value) })), deadlines: Object.fromEntries(dl.map((x) => [x.k, Number(x.el.value)])), digest: val("dig") })) }, "Save settings"))];
    } else {
      const o = await get("/api/admin/outbox");
      body = [card("Emails", h("p", { class: "hint" }, o.delivery === "log" ? "Email sending is not connected in the pilot. These are the emails Tadqeeq would send." : "Sent with " + o.delivery + "."),
        o.emails.length ? table(["To", "Subject", "Send after", "Sent"], o.emails.map((e) => h("tr", null, h("td", null, e.to_email), h("td", null, e.subject), h("td", null, fmtDate(e.send_after)), h("td", null, e.sent_at ? fmtDate(e.sent_at) : "")))) : empty("No emails yet."))];
    }
    page("School setup", nav, ...body);
  });

  /* ---------- audit log ---------- */
  on(/^#\/audit$/, async () => {
    const d = await get("/api/audit");
    page("Audit log", h("p", { class: "hint" }, "Every change is recorded and kept, including deactivated accounts' history."),
      card(null, d.audit.length ? table(["When", "Who", "What", "Detail"], d.audit.map((r) => h("tr", null, h("td", null, fmtDate(r.created_at)), h("td", null, r.user_name || "System"),
        h("td", null, r.entity === "assessment" ? h("a", { href: "#/assessments/" + r.entity_id }, r.action) : r.action), h("td", { class: "hint mono" }, r.detail ? JSON.stringify(r.detail).slice(0, 160) : "")))) : empty("Nothing yet.")));
  });

  /* ---------- start ---------- */
  (async () => { try { const s = await get("/api/setup"); DEMO = !!s.demo; } catch (e) { /* offline */ } await loadMe(); route(); })();
})();
