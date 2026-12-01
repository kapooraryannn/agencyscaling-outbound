"use strict";
/* Outbound CRM: a plain-JS dashboard on Supabase. No build step.
   Pages: Today (send emails + LinkedIn tasks), Pipeline, Replies, Analytics, Do not contact, Settings. */

const cfg = window.CRM_CONFIG || {};
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const STAGES = ["new", "researching", "ready", "linkedin_sent", "email_sent", "follow_up", "replied", "meeting", "won",
  "nurture", "lost", "disqualified"];
const LABEL = {
  new: "New", researching: "Researching", ready: "Prospect", linkedin_sent: "LinkedIn sent", email_sent: "Email sent",
  follow_up: "Follow-up", replied: "Replied", meeting: "Meeting", won: "Won", nurture: "Nurture", lost: "Lost",
  disqualified: "Disqualified",
};
const REPLY_CLASS = {
  interested: ["Interested", "green"], not_now: ["Not now", "amber"], referral: ["Referral", "blue"],
  out_of_office: ["Out of office", ""], unsubscribe: ["Unsubscribe", "red"], bounce: ["Bounce", "red"], other: ["Other", ""],
};
const STOPPED = ["replied", "meeting", "won", "nurture", "lost", "disqualified"];

// Everything shown comes from scraped pages or inboxes, so escape it all.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clock = (v) => (v ? new Date(v).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
const day = (v) => (v ? new Date(v).toLocaleDateString([], { day: "numeric", month: "short" }) : "");
const person = (p) => [p?.first_name, p?.last_name].filter(Boolean).join(" ");
const touchName = (m) => ({ "linkedin1": "LinkedIn invite", "linkedin2": "LinkedIn message", "email1": "First email",
  "email2": "Follow-up", "email3": "Last email", "email4": "Reply" })[m.channel + m.step] || `${m.channel} ${m.step}`;

async function q(p) {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}
function toast(t) {
  const el = $("#toast");
  el.textContent = t; el.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("show"), 2200);
}
async function act(fn, ok) {
  try { const r = await fn(); if (ok) toast(typeof ok === "function" ? ok(r) : ok); return r; }
  catch (e) { toast(e.message); }
}
async function invoke(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch (_) {}
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// ---------------------------------------------------------------- auth & routing

async function boot() {
  if (!cfg.supabaseUrl || cfg.supabaseUrl.includes("YOUR_PROJECT")) {
    document.body.innerHTML = `<main><div class="card"><h2>Almost there</h2><p>Copy <code>web/config.example.js</code> to
      <code>web/config.js</code> and add your Supabase URL and anon key.</p></div></main>`;
    return;
  }
  const { data } = await sb.auth.getSession();
  if (!data.session) return showLogin();
  $("#who").textContent = data.session.user.email;
  $("#login").classList.add("hidden");
  $("#app").classList.remove("hidden");
  route();
}
function showLogin() {
  $("#app").classList.add("hidden");
  $("#login").classList.remove("hidden");
}
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const { error } = await sb.auth.signInWithPassword({ email: f.get("email"), password: f.get("password") });
  $("#login-error").textContent = error ? error.message : "";
  if (!error) boot();
});
$("#signout").addEventListener("click", async () => { await sb.auth.signOut(); showLogin(); });

const PAGES = { today: renderToday, pipeline: renderPipeline, replies: renderReplies, analytics: renderAnalytics,
  dnc: renderDnc, settings: renderSettings };
let refreshTimer = null;
async function route() {
  clearInterval(refreshTimer);
  const page = (location.hash || "#today").slice(1).split("?")[0];
  $$("#nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + page));
  await renderBanner();
  try { await (PAGES[page] || renderToday)(); }
  catch (e) { $("#view").innerHTML = `<div class="card error">${esc(e.message)}</div>`; }
}
window.addEventListener("hashchange", route);

async function renderBanner() {
  const s = await q(sb.from("email_settings").select("last_error,last_error_at").eq("id", 1).maybeSingle()).catch(() => null);
  const b = $("#banner");
  if (s?.last_error) {
    b.innerHTML = `<b>Sending stopped:</b> ${esc(s.last_error)} <span class="small">(${day(s.last_error_at)} ${clock(s.last_error_at)}).
      Unsent emails went back to draft.</span>`;
    b.classList.remove("hidden");
  } else b.classList.add("hidden");
}

// ---------------------------------------------------------------- Today

async function renderToday() {
  const v = $("#view");
  v.innerHTML = `<div class="card">Loading…</div>`;
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const [plan, settings, queued, sentToday, li, nurture, runs] = await Promise.all([
    q(sb.rpc("email_send_plan")),
    q(sb.from("email_settings").select("*").eq("id", 1).maybeSingle()),
    q(sb.from("messages").select("id,step,status,scheduled_at,companies(name)").eq("channel", "email")
      .in("status", ["queued", "sending"]).order("scheduled_at")),
    q(sb.from("messages").select("id,step,sent_at,sent_via,companies(name),mailboxes(email)").eq("channel", "email")
      .gte("sent_at", midnight.toISOString()).order("sent_at")),
    q(sb.from("messages").select("id,step,status,body,company_id,companies!inner(id,name,status),contacts(first_name,last_name,linkedin_url)")
      .eq("channel", "linkedin").in("status", ["draft", "approved"]).not("companies.status", "in", `(${STOPPED.join(",")})`)
      .order("created_at").limit(60)),
    q(sb.from("companies").select("id,name,revisit_on").eq("status", "nurture").lte("revisit_on", new Date().toISOString().slice(0, 10))),
    q(sb.from("runs").select("ran_at,note").order("ran_at", { ascending: false }).limit(3)),
  ]);

  const running = queued.length > 0;
  const viaQueue = sentToday.filter((m) => m.sent_via === "crm_queue").length;
  // LinkedIn: invites for new prospects; the follow-up message only once the invite has gone out
  // (stage moved past "Prospect"). Send it about 3 days after they accept.
  const liTasks = li.filter((m) => m.step === 1 || (m.step === 2 && m.companies.status !== "ready"));

  v.innerHTML = `
    <div class="kpis">
      <div class="kpi"><b>${plan.length}</b><span>emails due today</span></div>
      <div class="kpi"><b>${sentToday.length}</b><span>emails sent today</span></div>
      <div class="kpi"><b>${liTasks.length}</b><span>LinkedIn tasks</span></div>
      <div class="kpi"><b>${nurture.length}</b><span>nurture follow-ups due</span></div>
    </div>
    <section class="card" id="send-card"></section>
    <div class="grid2">
      <section class="card"><h2>LinkedIn tasks <small>${liTasks.length}</small></h2>
        <p class="muted small">Copy the note, open their profile, paste, send. Then mark it sent.</p>
        <ul class="list">${liTasks.slice(0, 25).map((m) => `
          <li><div class="row spread"><span><span class="name">${esc(m.companies.name)}</span> · ${esc(person(m.contacts))}</span>
            <span class="chip">${touchName(m)}</span></div>
            <div class="preview">${esc(m.body)}</div>
            <div class="row">
              <button class="btn small" data-copy="${m.id}">Copy${m.contacts?.linkedin_url ? " + open profile" : ""}</button>
              <button class="btn small primary" data-li-sent="${m.id}">Mark sent</button>
              <button class="btn small ghost" data-open="${m.company_id}">Open</button>
            </div></li>`).join("") || `<li class="muted">Nothing to send on LinkedIn right now.</li>`}</ul>
      </section>
      <section class="card"><h2>Recent runs</h2>
        <ul class="list">${runs.map((r) => `<li><span class="small muted">${day(r.ran_at)} ${clock(r.ran_at)}</span>${esc(r.note || "")}</li>`).join("") || `<li class="muted">No runs yet.</li>`}</ul>
        ${nurture.length ? `<h2 style="margin-top:14px">Nurture: time to revisit</h2><ul class="list">${nurture.map((c) =>
          `<li><a href="#" data-open="${c.id}">${esc(c.name)}</a> <span class="muted small">since ${day(c.revisit_on)}</span></li>`).join("")}</ul>` : ""}
      </section>
    </div>`;

  renderSendCard($("#send-card"), { plan, settings, queued, sentToday, running, viaQueue });
  $$("[data-copy]").forEach((b) => b.addEventListener("click", () => {
    const m = li.find((x) => x.id == b.dataset.copy);
    navigator.clipboard.writeText(m.body || "");
    if (m.contacts?.linkedin_url) window.open(m.contacts.linkedin_url, "_blank", "noopener");
    toast("Copied");
  }));
  $$("[data-li-sent]").forEach((b) => b.addEventListener("click", () =>
    act(() => q(sb.from("messages").update({ status: "sent", sent_via: "manual" }).eq("id", b.dataset.liSent)), "Marked sent").then(route)));
  bindOpen(v);
  if (running) refreshTimer = setInterval(route, 30000);
}

function renderSendCard(el, { plan, settings, queued, sentToday, running, viaQueue }) {
  if (running) {
    el.innerHTML = `<div class="row spread"><h2>Sending: ${viaQueue} sent, ${queued.length} to go</h2>
      <button class="btn danger" id="stop">Stop sending</button></div>
      <progress max="${viaQueue + queued.length}" value="${viaQueue}"></progress>
      <ul class="list">${queued.map((m) => `<li class="row spread"><span>${esc(m.companies?.name)} · ${touchName({ channel: "email", step: m.step })}</span>
        <span class="muted">${m.status === "sending" ? "sending now…" : "at " + clock(m.scheduled_at)}</span></li>`).join("")}
        ${sentToday.map((m) => `<li class="row spread muted"><span>✓ ${esc(m.companies?.name)} · ${touchName({ channel: "email", step: m.step })}</span>
        <span>${clock(m.sent_at)}${m.mailboxes?.email ? " · " + esc(m.mailboxes.email) : ""}</span></li>`).join("")}</ul>`;
    $("#stop", el).addEventListener("click", () => {
      if (confirm("Stop sending? Queued emails go back to draft.")) act(() => q(sb.rpc("cancel_email_queue")), (n) => `Stopped. ${n} back to draft`).then(route);
    });
    return;
  }
  const kinds = (k) => plan.filter((r) => r.kind === k).length;
  el.innerHTML = `<h2>Emails ready to send <small>${plan.length}</small></h2>
    <p class="muted small">${kinds("first")} first emails · ${kinds("followup")} follow-ups · ${kinds("reply")} replies ·
      limit ${settings?.daily_first_cap} first / ${settings?.daily_total_cap} total per day</p>
    ${plan.length ? `<table><thead><tr><th></th><th>Prospect</th><th>Email</th><th>Message</th><th></th></tr></thead><tbody>
      ${plan.map((r) => `<tr>
        <td><input type="checkbox" data-id="${r.message_id}" ${r.within_cap ? "checked" : "disabled"}></td>
        <td><span class="name">${esc(r.company_name)}</span><div class="small muted">${esc(r.contact_name || "")}</div>
          ${r.within_cap ? "" : `<span class="chip amber">over today's limit</span>`}</td>
        <td><span class="chip ${r.kind === "reply" ? "green" : ""}">${touchName({ channel: "email", step: r.step })}</span>
          ${r.variant ? `<span class="chip blue">${esc(r.variant.toUpperCase())}</span>` : ""}<div class="small muted">${esc(r.email)}</div></td>
        <td><div class="name small">${esc(r.subject || "Re: …")}</div><div class="preview small">${esc(r.body)}</div>
          ${r.send_error ? `<div class="error small">${esc(r.send_error)}</div>` : ""}</td>
        <td><button class="btn small ghost" data-open="${r.company_id}">Edit</button></td></tr>`).join("")}
      </tbody></table>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="send">Send selected, ${settings?.min_gap_seconds / 60}–${settings?.max_gap_seconds / 60} min apart</button></div>`
      : `<p class="muted">No emails due right now.</p>`}`;
  bindOpen(el);
  $("#send", el)?.addEventListener("click", () => {
    const ids = $$("input[data-id]:checked", el).map((i) => Number(i.dataset.id));
    if (!ids.length) return toast("Nothing selected");
    if (!confirm(`Send ${ids.length} emails, spaced out across your inboxes? You can stop at any time.`)) return;
    act(() => q(sb.rpc("queue_due_emails", { p_ids: ids })), (r) => `Queued ${r.queued} emails`).then(route);
  });
}

// ---------------------------------------------------------------- Pipeline

let pipeState = { stage: "active", q: "" };
async function renderPipeline() {
  const v = $("#view");
  let query = sb.from("companies").select("id,name,domain,country,employees,fit,score,status,angle,updated_at,contacts(first_name,last_name,title,is_primary),signals(type,title,signal_date)");
  if (pipeState.stage === "active") query = query.not("status", "in", "(disqualified,lost,won)");
  else if (pipeState.stage !== "all") query = query.eq("status", pipeState.stage);
  const rows = (await q(query.order("score", { ascending: false }).order("updated_at", { ascending: false }).limit(500)))
    .filter((c) => !pipeState.q || (c.name + " " + (c.domain || "")).toLowerCase().includes(pipeState.q.toLowerCase()));
  v.innerHTML = `<section class="card">
    <div class="row spread"><h2>Pipeline <small>${rows.length}</small></h2>
      <div class="row"><select id="stage"><option value="active">Active</option><option value="all">Everything</option>
        ${STAGES.map((s) => `<option value="${s}">${LABEL[s]}</option>`).join("")}</select>
        <input type="text" id="search" placeholder="Search company" value="${esc(pipeState.q)}"></div></div>
    <table><thead><tr><th>Company</th><th>Stage</th><th>Score</th><th>Contact</th><th>Signal</th></tr></thead><tbody>
    ${rows.map((c) => {
      const p = [...c.contacts].sort((a, b) => b.is_primary - a.is_primary)[0];
      const s = [...c.signals].sort((a, b) => (b.signal_date || "").localeCompare(a.signal_date || ""))[0];
      return `<tr class="click" data-open="${c.id}"><td><span class="name">${esc(c.name)}</span><div class="small muted">${esc([c.domain, c.country, c.employees && c.employees + " people"].filter(Boolean).join(" · "))}</div></td>
        <td><span class="chip ${c.status === "replied" || c.status === "meeting" ? "green" : ""}">${LABEL[c.status] || c.status}</span></td>
        <td class="score">${c.score || 0}</td>
        <td>${esc(person(p))}<div class="small muted">${esc(p?.title || "")}</div></td>
        <td class="small">${esc(s?.title || "")}</td></tr>`;
    }).join("")}</tbody></table></section>`;
  $("#stage").value = pipeState.stage;
  $("#stage").addEventListener("change", (e) => { pipeState.stage = e.target.value; renderPipeline(); });
  $("#search").addEventListener("change", (e) => { pipeState.q = e.target.value; renderPipeline(); });
  bindOpen(v);
}

// ---------------------------------------------------------------- Prospect drawer

function bindOpen(root) {
  $$("[data-open]", root).forEach((el) => el.addEventListener("click", (e) => { e.preventDefault(); openDrawer(Number(el.dataset.open)); }));
}
$("#scrim").addEventListener("click", closeDrawer);
function closeDrawer() { $("#drawer").classList.add("hidden"); $("#scrim").classList.add("hidden"); }

async function openDrawer(id) {
  $("#drawer").classList.remove("hidden"); $("#scrim").classList.remove("hidden");
  const body = $("#drawer-body");
  body.innerHTML = "Loading…";
  const [c, contacts, signals, messages, replies, events] = await Promise.all([
    q(sb.from("companies").select("*").eq("id", id).single()),
    q(sb.from("contacts").select("*").eq("company_id", id).order("is_primary", { ascending: false })),
    q(sb.from("signals").select("*").eq("company_id", id).order("signal_date", { ascending: false, nullsFirst: false })),
    q(sb.from("messages").select("*").eq("company_id", id).order("channel").order("step")),
    q(sb.from("replies").select("*").eq("company_id", id).order("received_at", { ascending: false })),
    q(sb.from("events").select("*").eq("company_id", id).order("at", { ascending: false }).limit(30)),
  ]);
  const snapUrl = c.snapshot ? `${location.origin}${location.pathname.replace(/index\.html$/, "")}snapshot.html?t=${c.snapshot_token}` : null;
  body.innerHTML = `
    <div class="row spread"><h2>${esc(c.name)}</h2><button class="btn ghost" id="close">✕</button></div>
    <div class="muted small">${esc([c.domain, c.hq_location || c.country, c.employees && c.employees + " people", c.industry].filter(Boolean).join(" · "))}</div>
    <div class="row" style="margin-top:10px">
      <label>Stage <select id="stage-sel">${STAGES.map((s) => `<option value="${s}" ${s === c.status ? "selected" : ""}>${LABEL[s]}</option>`).join("")}</select></label>
      <span class="chip">fit ${c.fit}/3</span><span class="chip blue">score ${c.score || 0}</span>
      ${c.paused_until ? `<span class="chip amber">paused until ${day(c.paused_until)}</span>` : ""}
    </div>
    ${c.angle ? `<div class="section"><h3>Angle</h3><p>${esc(c.angle)}</p>${c.proof ? `<p class="small muted">Proof: ${esc(c.proof)}</p>` : ""}</div>` : ""}
    <div class="section"><h3>Signals</h3><ul class="list">${signals.map((s) => `<li><span><span class="chip">${esc(s.type)}</span> ${esc(s.title)}</span>
      <span class="small muted">${s.signal_date ? day(s.signal_date) : "undated"}${s.source_url ? ` · <a href="${esc(s.source_url)}" target="_blank" rel="noopener">source</a>` : ""}</span>
      ${s.detail ? `<span class="small">${esc(s.detail)}</span>` : ""}</li>`).join("") || `<li class="muted">None logged.</li>`}</ul></div>
    <div class="section"><h3>People</h3><ul class="list">${contacts.map((p) => `<li><span class="name">${esc(person(p))}</span>
      <span class="small muted">${esc(p.title || "")}</span><span class="small">${esc(p.email || "no email")} ${p.email_status ? `<span class="chip">${esc(p.email_status)}</span>` : ""}
      ${p.linkedin_url ? ` · <a href="${esc(p.linkedin_url)}" target="_blank" rel="noopener">LinkedIn</a>` : ""}</span></li>`).join("")}</ul></div>
    <div class="section"><h3>Messages</h3>${messages.map((m) => msgCard(m)).join("") || `<p class="muted">No drafts.</p>`}</div>
    ${replies.length ? `<div class="section"><h3>Replies</h3><ul class="list">${replies.map((r) => `<li>
      <span><span class="chip ${REPLY_CLASS[r.classification]?.[1] || ""}">${REPLY_CLASS[r.classification]?.[0] || r.classification}</span>
      <span class="small muted">${day(r.received_at)}</span></span><span>${esc(r.summary || r.snippet || "")}</span>
      ${r.action_taken ? `<span class="small muted">→ ${esc(r.action_taken)}</span>` : ""}</li>`).join("")}</ul></div>` : ""}
    <div class="section"><h3>Snapshot page</h3>${snapUrl
      ? `<p class="small">Opened ${c.snapshot_views} times.</p><div class="row"><input type="text" readonly value="${esc(snapUrl)}"><button class="btn small" id="copy-snap">Copy link</button></div>`
      : `<p class="muted small">Built automatically for interested replies by the evening routine.</p>`}</div>
    ${c.dossier ? `<div class="section"><h3>Research</h3><p class="prose">${esc(c.dossier)}</p></div>` : ""}
    <div class="section"><h3>Notes</h3><textarea id="notes">${esc(c.notes || "")}</textarea></div>
    <div class="section row"><button class="btn danger small" id="dnc">Add to do-not-contact</button></div>
    <div class="section"><h3>History</h3><ul class="list small">${events.map((e) => `<li>${day(e.at)} ${clock(e.at)} · ${esc(e.kind)}${e.detail ? ": " + esc(e.detail) : ""} <span class="muted">${esc(e.actor || "")}</span></li>`).join("")}</ul></div>`;

  $("#close").addEventListener("click", closeDrawer);
  $("#stage-sel").addEventListener("change", (e) => act(() => q(sb.from("companies").update({ status: e.target.value }).eq("id", id)), "Stage updated"));
  $("#notes").addEventListener("blur", (e) => { if (e.target.value !== (c.notes || "")) act(() => q(sb.from("companies").update({ notes: e.target.value }).eq("id", id)), "Notes saved"); });
  $("#copy-snap")?.addEventListener("click", () => { navigator.clipboard.writeText(snapUrl); toast("Link copied"); });
  $("#dnc").addEventListener("click", () => {
    const p = contacts.find((x) => x.email);
    const which = prompt("Block this email, or type the domain to block the whole company:", p?.email || c.domain || "");
    if (!which) return;
    const row = which.includes("@") ? { email: which, reason: "manual" } : { domain: which, reason: "manual" };
    act(async () => {
      await q(sb.from("do_not_contact").insert(row));
      await q(sb.from("companies").update({ status: "lost" }).eq("id", id));
    }, "Blocked and moved to Lost").then(() => openDrawer(id));
  });
  $$("[data-edit]", body).forEach((b) => b.addEventListener("click", () => editMessage(messages.find((m) => m.id == b.dataset.edit), id)));
  $$("[data-mark]", body).forEach((b) => b.addEventListener("click", () =>
    act(() => q(sb.from("messages").update({ status: b.dataset.status, ...(b.dataset.status === "sent" ? { sent_via: "manual" } : {}) }).eq("id", b.dataset.mark)), "Updated").then(() => openDrawer(id))));
}

function msgCard(m) {
  const open = ["draft", "approved"].includes(m.status);
  const chip = m.status === "sent" ? "green" : m.status === "queued" ? "amber" : m.status === "replied" ? "blue" : m.status === "bounced" ? "red" : "";
  return `<div class="msg"><div class="row spread"><span><b>${touchName(m)}</b> <span class="chip ${chip}">${m.status}${m.status === "queued" ? " · " + clock(m.scheduled_at) : m.sent_at ? " · " + day(m.sent_at) : ""}</span>
    ${m.variant ? `<span class="chip blue">${esc(m.variant.toUpperCase())}</span>` : ""}</span>
    <span class="row">${open ? `<button class="btn small" data-edit="${m.id}">Edit</button>` : ""}
      ${open ? `<button class="btn small" data-mark="${m.id}" data-status="sent">Mark sent</button><button class="btn small ghost" data-mark="${m.id}" data-status="skipped">Skip</button>` : ""}
      ${m.status === "sent" ? `<button class="btn small ghost" data-mark="${m.id}" data-status="replied">Mark replied</button>` : ""}</span></div>
    ${m.subject ? `<div class="msg-subject">${esc(m.subject)}</div>` : ""}<div class="msg-body">${esc(m.body)}</div>
    ${m.send_error ? `<div class="error small">${esc(m.send_error)}</div>` : ""}</div>`;
}

function editMessage(m, companyId) {
  const card = $(`[data-edit="${m.id}"]`).closest(".msg");
  card.innerHTML = `<b>${touchName(m)}</b>
    ${m.channel === "email" && (m.subject || m.step === 1) ? `<label>Subject <input type="text" id="e-subj" value="${esc(m.subject || "")}"></label>` : ""}
    <label>Message <textarea id="e-body" rows="${Math.max(8, (m.body || "").split("\n").length + 1)}">${esc(m.body || "")}</textarea></label>
    <div class="row"><button class="btn primary small" id="e-save">Save</button><button class="btn small ghost" id="e-cancel">Cancel</button></div>`;
  $("#e-cancel", card).addEventListener("click", () => openDrawer(companyId));
  $("#e-save", card).addEventListener("click", () => {
    const upd = { body: $("#e-body", card).value };
    if ($("#e-subj", card)) upd.subject = $("#e-subj", card).value || null;
    act(() => q(sb.from("messages").update(upd).eq("id", m.id)), "Saved").then(() => openDrawer(companyId));
  });
}

// ---------------------------------------------------------------- Replies

let replyFilter = "unhandled";
async function renderReplies() {
  let query = sb.from("replies").select("*,companies(id,name,status)").order("received_at", { ascending: false }).limit(200);
  if (replyFilter === "unhandled") query = query.eq("handled", false);
  else if (replyFilter !== "all") query = query.eq("classification", replyFilter);
  const rows = await q(query);
  const v = $("#view");
  v.innerHTML = `<section class="card"><div class="row spread"><h2>Replies <small>${rows.length}</small></h2>
    <select id="rf"><option value="unhandled">Needs a look</option><option value="all">All</option>
      ${Object.entries(REPLY_CLASS).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
    <p class="muted small">Sorted by AI in the evening routine. The pipeline stage was already updated; tick each one off once you've handled it.</p>
    <ul class="list">${rows.map((r) => `<li>
      <div class="row spread"><span><span class="chip ${REPLY_CLASS[r.classification]?.[1] || ""}">${REPLY_CLASS[r.classification]?.[0] || r.classification}</span>
        <a href="#" data-open="${r.companies?.id}" class="name">${esc(r.companies?.name || r.from_email)}</a>
        <span class="small muted">${esc(r.from_email || "")} · ${day(r.received_at)} ${clock(r.received_at)}</span></span>
        ${r.handled ? `<span class="chip green">handled</span>` : `<button class="btn small" data-handled="${r.id}">Mark handled</button>`}</div>
      <div>${esc(r.summary || "")}</div><div class="preview small">${esc(r.snippet || "")}</div>
      ${r.action_taken ? `<div class="small muted">→ ${esc(r.action_taken)}</div>` : ""}</li>`).join("") || `<li class="muted">No replies here.</li>`}</ul></section>`;
  $("#rf").value = replyFilter;
  $("#rf").addEventListener("change", (e) => { replyFilter = e.target.value; renderReplies(); });
  $$("[data-handled]").forEach((b) => b.addEventListener("click", () =>
    act(() => q(sb.from("replies").update({ handled: true }).eq("id", b.dataset.handled)), "Done").then(renderReplies)));
  bindOpen(v);
}

// ---------------------------------------------------------------- Analytics

async function renderAnalytics() {
  const [weekly, funnel, variants, signals, proofs, boxes] = await Promise.all([
    q(sb.from("v_weekly").select("*").order("week")),
    q(sb.from("v_funnel").select("*").order("ord")),
    q(sb.from("v_variant_stats").select("*")),
    q(sb.from("v_signal_stats").select("*")),
    q(sb.from("v_proof_stats").select("*")),
    q(sb.from("v_mailbox_stats").select("*")),
  ]);
  const last4 = weekly.slice(-4);
  const sum = (k) => last4.reduce((a, r) => a + Number(r[k] || 0), 0);
  const maxF = Math.max(1, ...funnel.map((f) => f.prospects));
  const maxW = Math.max(1, ...weekly.map((w) => w.emails_sent));
  const rate = sum("emails_sent") ? ((100 * sum("replies")) / sum("emails_sent")).toFixed(1) : "0.0";
  $("#view").innerHTML = `
    <div class="kpis">
      <div class="kpi"><b>${sum("emails_sent")}</b><span>emails sent (4 weeks)</span></div>
      <div class="kpi"><b>${rate}%</b><span>reply rate</span></div>
      <div class="kpi"><b>${sum("interested")}</b><span>interested replies</span></div>
      <div class="kpi"><b>${sum("meetings")}</b><span>meetings booked</span></div>
    </div>
    <div class="grid2">
      <section class="card"><h2>Funnel</h2><div class="bars">${funnel.map((f) => `<div class="bar"><span>${LABEL[f.stage]}</span>
        <i style="width:${(100 * f.prospects) / maxF}%"></i><span>${f.prospects}</span></div>`).join("")}</div></section>
      <section class="card"><h2>Emails per week</h2><div class="bars">${weekly.map((w) => `<div class="bar"><span>${day(w.week)}</span>
        <i style="width:${(100 * w.emails_sent) / maxW}%"></i><span>${w.emails_sent} / ${w.replies}r</span></div>`).join("")}</div>
        <p class="small muted">sent / replies</p></section>
    </div>
    <div class="grid2">
      <section class="card"><h2>A/B and step results</h2><table><thead><tr><th>Step</th><th>Variant</th><th>Sent</th><th>Replied</th><th>Rate</th></tr></thead>
        <tbody>${variants.map((r) => `<tr><td>${touchName({ channel: "email", step: r.step })}</td><td>${esc(r.variant)}</td><td>${r.sent}</td><td>${r.replied}</td><td>${r.reply_rate ?? "–"}%</td></tr>`).join("")}</tbody></table>
        <p class="small muted">Call a winner only with 30+ sends per variant.</p></section>
      <section class="card"><h2>Which signals work</h2><table><thead><tr><th>Signal</th><th>Prospects</th><th>Emailed</th><th>Positive</th></tr></thead>
        <tbody>${signals.map((r) => `<tr><td>${esc(r.signal)}</td><td>${r.prospects}</td><td>${r.emailed}</td><td>${r.positive}</td></tr>`).join("")}</tbody></table></section>
    </div>
    <div class="grid2">
      <section class="card"><h2>Which proof works</h2><table><thead><tr><th>Proof</th><th>Emailed</th><th>Positive</th></tr></thead>
        <tbody>${proofs.map((r) => `<tr><td>${esc(r.proof)}</td><td>${r.emailed}</td><td>${r.positive}</td></tr>`).join("")}</tbody></table></section>
      <section class="card"><h2>Inbox health</h2><table><thead><tr><th>Inbox</th><th>24h</th><th>7d</th><th>Bounced 30d</th></tr></thead>
        <tbody>${boxes.map((b) => `<tr><td>${esc(b.email)} ${b.active ? "" : `<span class="chip">paused</span>`}</td><td>${b.sent_24h}/${b.daily_cap}</td><td>${b.sent_7d}</td>
          <td>${b.bounced_30d}</td></tr>`).join("")}</tbody></table></section>
    </div>`;
}

// ---------------------------------------------------------------- Do not contact

async function renderDnc() {
  const rows = await q(sb.from("do_not_contact").select("*").order("added_at", { ascending: false }).limit(1000));
  const v = $("#view");
  v.innerHTML = `<section class="card"><h2>Do not contact <small>${rows.length}</small></h2>
    <p class="muted small">Nobody here is ever queued, drafted for, or emailed. Unsubscribe replies are added automatically.</p>
    <form id="dnc-form" class="row"><input type="text" name="v" placeholder="email@company.com or company.com" required style="max-width:320px">
      <input type="text" name="reason" placeholder="Reason (optional)" style="max-width:220px"><button class="btn primary">Add</button></form>
    <table><thead><tr><th>Email / domain</th><th>Reason</th><th>Added</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(r.email || "@" + r.domain)}</td><td>${esc(r.reason)}</td><td class="small muted">${day(r.added_at)} · ${esc(r.added_by)}</td>
        <td><button class="btn small ghost" data-del="${r.id}">Remove</button></td></tr>`).join("")}</tbody></table></section>`;
  $("#dnc-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target); const val = String(f.get("v")).trim();
    const row = val.includes("@") ? { email: val } : { domain: val };
    if (f.get("reason")) row.reason = f.get("reason");
    act(() => q(sb.from("do_not_contact").insert(row)), "Added").then(renderDnc);
  });
  $$("[data-del]").forEach((b) => b.addEventListener("click", () => {
    if (confirm("Remove from the do-not-contact list?")) act(() => q(sb.from("do_not_contact").delete().eq("id", b.dataset.del)), "Removed").then(renderDnc);
  }));
}

// ---------------------------------------------------------------- Settings

async function renderSettings() {
  const [s, boxes] = await Promise.all([
    q(sb.from("email_settings").select("*").eq("id", 1).single()),
    q(sb.from("mailboxes").select("*").order("id")),
  ]);
  const v = $("#view");
  v.innerHTML = `
    <section class="card"><h2>Sending</h2>
      <div class="grid2">
        <label>First emails per day <input type="number" id="cap-first" min="0" value="${s.daily_first_cap}"></label>
        <label>All emails per day <input type="number" id="cap-total" min="0" value="${s.daily_total_cap}"></label>
        <label>Gap between emails, min (seconds) <input type="number" id="gap-min" value="${s.min_gap_seconds}"></label>
        <label>Gap between emails, max (seconds) <input type="number" id="gap-max" value="${s.max_gap_seconds}"></label>
        <label>Timezone <input type="text" id="tz" value="${esc(s.timezone)}"></label>
        <label>Default sender name <input type="text" id="sender-name" value="${esc(s.sender_name)}"></label>
      </div>
      <label style="margin-top:10px">Opt-out line added to first emails (leave empty for none)
        <input type="text" id="unsub" value="${esc(s.unsubscribe_line || "")}"></label>
      <label class="row" style="margin-top:10px"><input type="checkbox" id="ab" ${s.ab_testing ? "checked" : ""} style="width:auto"> A/B test first-email subjects</label>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="save-s">Save</button></div>
    </section>
    <section class="card"><div class="row spread"><h2>Inboxes <small>${boxes.length}</small></h2>
      <div class="row"><button class="btn" id="check">Check connection</button><button class="btn" id="health">Domain health</button></div></div>
      <div id="inbox-status" class="small"></div>
      <table><thead><tr><th>Inbox</th><th>Provider</th><th>Daily cap</th><th>Active</th><th></th></tr></thead><tbody>
      ${boxes.map((b) => `<tr><td>${esc(b.email)}<div class="small muted">${esc(b.display_name || "")}</div></td><td>${esc(b.provider)}</td>
        <td><input type="number" value="${b.daily_cap}" data-cap="${b.id}" style="width:80px"></td>
        <td><input type="checkbox" ${b.active ? "checked" : ""} data-active="${b.id}" style="width:auto"></td>
        <td><button class="btn small" data-test="${b.id}">Send test email</button></td></tr>`).join("")}</tbody></table>
      <form id="add-box" class="row" style="margin-top:12px">
        <input type="email" name="email" placeholder="inbox@yourdomain.com" required style="max-width:240px">
        <input type="text" name="display_name" placeholder="Display name" style="max-width:180px">
        <select name="provider" style="max-width:130px"><option value="apollo">Apollo</option><option value="gmail">Gmail (direct)</option></select>
        <input type="number" name="daily_cap" value="25" style="max-width:90px"><button class="btn primary">Add inbox</button></form>
      <p class="small muted">Free Gmail: keep it around 20–30 a day. To scale, add warmed-up inboxes on a separate domain.</p>
    </section>`;

  $("#save-s").addEventListener("click", () => act(async () => {
    await q(sb.rpc("set_email_caps", { p_first: Number($("#cap-first").value), p_total: Number($("#cap-total").value) }));
    await q(sb.rpc("update_email_settings", { p: {
      timezone: $("#tz").value, sender_name: $("#sender-name").value, min_gap_seconds: Number($("#gap-min").value),
      max_gap_seconds: Number($("#gap-max").value), unsubscribe_line: $("#unsub").value, ab_testing: $("#ab").checked,
    } }));
  }, "Settings saved"));
  $$("[data-cap]").forEach((i) => i.addEventListener("change", () => act(() => q(sb.from("mailboxes").update({ daily_cap: Number(i.value) }).eq("id", i.dataset.cap)), "Cap saved")));
  $$("[data-active]").forEach((i) => i.addEventListener("change", () => act(() => q(sb.from("mailboxes").update({ active: i.checked }).eq("id", i.dataset.active)), i.checked ? "Inbox on" : "Inbox paused")));
  $$("[data-test]").forEach((b) => b.addEventListener("click", () => act(() => invoke("send-queued-emails", { action: "test", mailbox_id: Number(b.dataset.test) }), (r) => `Test sent from ${r.inbox}`)));
  $("#add-box").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    f.daily_cap = Number(f.daily_cap);
    act(() => q(sb.from("mailboxes").insert(f)), "Inbox added").then(renderSettings);
  });
  $("#check").addEventListener("click", async () => {
    $("#inbox-status").textContent = "Checking…";
    const r = await act(() => invoke("send-queued-emails", { action: "status" }));
    if (r) $("#inbox-status").innerHTML = r.inboxes.map((i) => `<div>${i.connected ? "🟢" : "🔴"} ${esc(i.email)} (${esc(i.provider)})${i.error ? ": " + esc(i.error) : ""}</div>`).join("");
  });
  $("#health").addEventListener("click", async () => {
    $("#inbox-status").textContent = "Checking DNS…";
    const r = await act(() => invoke("domain-health", {}));
    if (r) $("#inbox-status").innerHTML = r.results.map((d) => `<div style="margin:6px 0"><b>${esc(d.domain)}</b>
      <span class="chip ${d.verdict === "ok" ? "green" : d.verdict === "warning" ? "amber" : "red"}">${d.verdict}</span>
      ${d.note ? `<div class="muted">${esc(d.note)}</div>` : ""}
      ${(d.problems || []).map((p) => `<div class="error">• ${esc(p)}</div>`).join("")}</div>`).join("");
  });
}

boot();
