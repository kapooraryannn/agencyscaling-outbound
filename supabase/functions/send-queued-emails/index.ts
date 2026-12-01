// send-queued-emails
// Sends the CRM's queued emails, ONE per call, from an inbox that is under its daily cap and gap.
//   provider "apollo": Apollo one-off emails from a Gmail/Outlook inbox linked in Apollo (needs APOLLO_API_KEY).
//                      Follow-ups are threaded with in_response_to_emailer_message_id.
//   provider "gmail":  direct Gmail API for a single inbox (needs GOOGLE_CLIENT_ID / _SECRET / _REFRESH_TOKEN).
// Called every minute by pg_cron (x-cron-token) while something is due, and by team members from the CRM for:
//   status  → is each inbox connected?
//   test    → send a test email to an inbox's own address
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const STOPPED = ["replied", "meeting", "won", "nurture", "lost", "disqualified"];
const errText = (e: unknown) => String((e as Error)?.message || e).slice(0, 500);

// ---------- text helpers
const b64 = (s: string) => {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
};
const b64url = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const ascii = (s: string) => /^[\x09\x0a\x0d\x20-\x7e]*$/.test(s);
const encHeader = (s: string) => (ascii(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const addr = (from: string) => (from.match(/<([^>]+)>/)?.[1] || from).trim().toLowerCase();
const header = (m: any, name: string) =>
  (m?.payload?.headers || []).find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || "";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Plain text -> simple HTML: blank line = new paragraph, single newline = <br>.
const toHtml = (text: string) =>
  text.replace(/\r\n/g, "\n").trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
// First emails get the opt-out line (if set); follow-ups and replies stay clean.
const withOptOut = (body: string, step: number, line?: string | null) =>
  step === 1 && line && !body.includes(line) ? `${body.trimEnd()}\n\n${line}` : body;

// ---------- Apollo
const APOLLO = "https://api.apollo.io/api/v1";
async function apollo(path: string, init: RequestInit = {}) {
  const key = Deno.env.get("APOLLO_API_KEY");
  if (!key) throw new Error("Apollo isn't connected: APOLLO_API_KEY is missing in Supabase secrets.");
  const r = await fetch(APOLLO + path, {
    ...init,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-cache", "x-api-key": key },
  });
  const text = await r.text();
  let j: any;
  try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const why = j?.error || j?.message || j?.errors?.[0] || j?.raw || "";
    throw new Error(`Apollo ${path.split("?")[0]} failed (${r.status}): ${typeof why === "string" ? why : JSON.stringify(why)}`.slice(0, 500));
  }
  return j;
}

// Finds the inbox in Apollo and remembers its account id on the mailbox row.
async function apolloAccount(mailboxId: number, email: string) {
  const j = await apollo("/email_accounts");
  const acct = (j.email_accounts || []).find((a: any) => String(a.email).toLowerCase() === email.toLowerCase());
  if (!acct) throw new Error(`${email} isn't linked in Apollo (Settings → Mailboxes). Nothing was sent.`);
  if (acct.active === false) throw new Error(`${email} is linked in Apollo but inactive. Reconnect it in Apollo. Nothing was sent.`);
  await sb.from("mailboxes").update({ apollo_email_account_id: acct.id }).eq("id", mailboxId);
  return acct;
}

async function ensureApolloContact(job: any): Promise<string> {
  if (job.apollo_contact_id) return job.apollo_contact_id;
  const j = await apollo("/contacts", {
    method: "POST",
    body: JSON.stringify({
      first_name: job.first_name || undefined,
      last_name: job.last_name || undefined,
      email: job.to,
      organization_name: job.company_name || undefined,
      title: job.title || undefined,
      website_url: job.company_domain ? `https://${job.company_domain}` : undefined,
      run_dedupe: true,
    }),
  });
  const id = j?.contact?.id;
  if (!id) throw new Error("Apollo didn't return a contact id.");
  if (job.contact_id) await sb.from("contacts").update({ apollo_contact_id: id }).eq("id", job.contact_id);
  return id;
}

// Has this person replied to, or bounced, anything sent through Apollo?
async function apolloEngagement(email: string) {
  const j = await apollo(`/emailer_messages/search?q_keywords=${encodeURIComponent(email)}&per_page=50`);
  const msgs = (j.emailer_messages || []).filter((m: any) =>
    String(m.to_email || "").toLowerCase() === email.toLowerCase() ||
    (m.recipients || []).some((r: any) => String(r.email || "").toLowerCase() === email.toLowerCase()));
  return { replied: msgs.some((m: any) => m.replied === true), bounced: msgs.some((m: any) => !!m.bounce), msgs };
}

async function apolloSend(o: { contactId: string; subject: string; body: string; replyTo?: string | null; accountId: string; sender: string }) {
  const payload: Record<string, unknown> = {
    contact_id: o.contactId, subject: o.subject, body_html: toHtml(o.body), enable_tracking: false,
  };
  if (o.replyTo) payload.in_response_to_emailer_message_id = o.replyTo;
  const draft = await apollo("/emailer_messages", { method: "POST", body: JSON.stringify(payload) });
  const id = draft?.emailer_message?.id || draft?.id;
  if (!id) throw new Error("Apollo didn't return an email id for the draft.");
  try {
    await apollo(`/emailer_messages/${id}/send_now`, {
      method: "POST",
      body: JSON.stringify({ send_from: { email_account_id: o.accountId, email: o.sender } }),
    });
  } catch (e) {
    // Some accounts reject the send_from body. A failed call sends nothing, so retry plain once.
    if (!/\(4\d\d\)/.test(errText(e))) throw e;
    await apollo(`/emailer_messages/${id}/send_now`, { method: "POST", body: JSON.stringify({}) });
  }
  return id as string;
}

// ---------- Gmail (single-inbox provider)
async function googleToken(): Promise<string> {
  const id = Deno.env.get("GOOGLE_CLIENT_ID");
  const secret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  const refresh = Deno.env.get("GOOGLE_REFRESH_TOKEN");
  if (!id || !secret || !refresh) throw new Error("Gmail isn't connected: the GOOGLE_* secrets are missing in Supabase.");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google sign-in failed (${j.error_description || j.error || r.status}). Reconnect Gmail.`);
  return j.access_token;
}
async function gmail(token: string, path: string, init: RequestInit = {}) {
  const r = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gmail ${path.split("?")[0]} failed: ${j.error?.message || r.status}`);
  return j;
}
function buildRaw(o: { from: string; fromName: string; to: string; subject: string; body: string; inReplyTo?: string; references?: string }) {
  const body = o.body.replace(/\r?\n/g, "\r\n");
  const lines = [
    `From: ${encHeader(o.fromName)} <${o.from}>`, `To: ${o.to}`, `Subject: ${encHeader(o.subject)}`,
    "MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"',
    `Content-Transfer-Encoding: ${ascii(body) ? "7bit" : "base64"}`,
  ];
  if (o.inReplyTo) lines.push(`In-Reply-To: ${o.inReplyTo}`, `References: ${o.references || o.inReplyTo}`);
  const encoded = ascii(body) ? body : b64(body).replace(/.{76}/g, "$&\r\n");
  return b64url(lines.join("\r\n") + "\r\n\r\n" + encoded);
}
async function gmailCheckSender(token: string, sender: string) {
  const profile = await gmail(token, "profile");
  if (String(profile.emailAddress).toLowerCase() !== sender.toLowerCase()) {
    throw new Error(`Connected Gmail is ${profile.emailAddress}, not ${sender}. Nothing was sent.`);
  }
  return profile.emailAddress as string;
}

// ---------- confirm Apollo delivered what we handed over
async function verifyApolloHandoffs() {
  const { data: rows } = await sb.from("messages")
    .select("id, apollo_message_id, sent_at, contacts(email)")
    .eq("provider_status", "queued_in_apollo").gt("sent_at", new Date(Date.now() - 86400000).toISOString()).limit(5);
  for (const row of rows || []) {
    const email = (row as any).contacts?.email;
    if (!email) continue;
    try {
      const { msgs } = await apolloEngagement(email);
      const m = msgs.find((x: any) => x.id === row.apollo_message_id);
      const ageMin = (Date.now() - new Date(row.sent_at).getTime()) / 60000;
      if (!m) {
        if (ageMin > 120) await sb.from("messages").update({ provider_status: "unverified" }).eq("id", row.id);
        continue;
      }
      const st = String(m.status || "");
      if (st === "completed" || st === "delivered" || m.completed_at) {
        await sb.from("messages").update({ provider_status: "delivered", sent_at: m.completed_at || row.sent_at }).eq("id", row.id);
      } else if (st === "failed" || m.failed_at || m.not_sent_reason || m.spam_blocked) {
        const reason = `Apollo did not send this email: ${m.failure_reason || m.not_sent_reason || (m.spam_blocked ? "spam blocked" : st)}`;
        await sb.from("messages").update({ status: "draft", provider_status: "failed", sent_at: null, send_error: reason }).eq("id", row.id);
        await sb.from("messages").update({ status: "draft", scheduled_at: null }).eq("status", "queued");
        await sb.from("email_settings").update({ last_error: reason, last_error_at: new Date().toISOString() }).eq("id", 1);
        await sb.from("alerts").insert({ kind: "sending_stopped", title: "Sending stopped", body: reason });
      } else if (ageMin > 180) {
        await sb.from("messages").update({ provider_status: `apollo_${st || "pending"}` }).eq("id", row.id);
      }
    } catch (_) { /* try again next minute */ }
  }
}

// ---------- one send
async function tick() {
  await verifyApolloHandoffs();
  const { data: job, error } = await sb.rpc("claim_next_email");
  if (error) throw error;
  if (!job) return { idle: true };
  const finish = (p_outcome: string, extra: Record<string, string> = {}) =>
    sb.rpc("finish_email", { p_id: job.id, p_outcome, ...extra });
  try {
    if (!job.to) return (await finish("skip", { p_error: "Not sent: this contact has no email address." }), { skipped: job.id });
    if (job.suppressed) return (await finish("skip", { p_error: "Not sent: on the do-not-contact list." }), { skipped: job.id });
    if (!job.body?.trim()) return (await finish("skip", { p_error: "Not sent: the message is empty." }), { skipped: job.id });
    if (job.step < 4 && STOPPED.includes(job.company_status)) {
      return (await finish("skip", { p_error: `Not sent: prospect is marked ${job.company_status}.` }), { skipped: job.id });
    }
    let subject: string = job.subject || "";
    if (job.step >= 2 && !subject) subject = job.first_subject ? `Re: ${String(job.first_subject).replace(/^re:\s*/i, "")}` : "";
    if (!subject) return (await finish("skip", { p_error: "Not sent: no subject line." }), { skipped: job.id });
    const body = withOptOut(job.body, job.step, job.unsubscribe_line);

    if (job.mailbox_provider === "apollo") {
      const acct = await apolloAccount(job.mailbox_id, job.mailbox_email);
      if (job.step >= 2 && job.step < 4) {
        const eng = await apolloEngagement(job.to);
        if (eng.replied) return (await finish("replied", { p_error: "Not sent: they replied. Marked Replied." }), { replied: job.id });
        if (eng.bounced) return (await finish("bounced", { p_error: "Not sent: an earlier email bounced." }), { bounced: job.id });
      }
      const contactId = await ensureApolloContact(job);
      const apolloId = await apolloSend({
        contactId, subject, body, replyTo: job.step >= 2 ? job.reply_to_apollo_message_id : null,
        accountId: acct.id, sender: job.mailbox_email,
      });
      await finish("sent", { p_apollo_message: apolloId });
      return { sent: job.id, via: "apollo", inbox: job.mailbox_email };
    }

    // Gmail provider
    const token = await googleToken();
    const sender = String(job.mailbox_email).toLowerCase();
    await gmailCheckSender(token, sender);
    let threadId: string | undefined, inReplyTo: string | undefined, references: string | undefined;
    if (job.step >= 2) {
      if (job.step < 4) {
        const since = job.first_sent_at ? Math.floor(new Date(job.first_sent_at).getTime() / 1000) - 3600 : null;
        const q = `from:${job.to} -in:sent${since ? ` after:${since}` : " newer_than:60d"}`;
        const replies = await gmail(token, `messages?maxResults=1&q=${encodeURIComponent(q)}`);
        if (replies.messages?.length) return (await finish("replied", { p_error: "Not sent: they replied in Gmail. Marked Replied." }), { replied: job.id });
      }
      if (job.thread_id) {
        const t = await gmail(token, `threads/${job.thread_id}?format=metadata&metadataHeaders=From&metadataHeaders=Message-ID&metadataHeaders=References`);
        const msgs = t.messages || [];
        if (job.step < 4 && msgs.some((m: any) => addr(header(m, "From")) !== sender)) {
          return (await finish("replied", { p_error: "Not sent: they replied in the thread. Marked Replied." }), { replied: job.id });
        }
        const last = msgs[msgs.length - 1];
        inReplyTo = header(last, "Message-ID") || undefined;
        references = [header(last, "References"), inReplyTo].filter(Boolean).join(" ") || undefined;
        threadId = job.thread_id;
      }
    }
    const raw = buildRaw({ from: job.mailbox_email, fromName: job.sender_name, to: job.to, subject, body, inReplyTo, references });
    const sent = await gmail(token, "messages/send", { method: "POST", body: JSON.stringify(threadId ? { raw, threadId } : { raw }) });
    await finish("sent", { p_thread: sent.threadId, p_message: sent.id });
    return { sent: job.id, via: "gmail", inbox: job.mailbox_email };
  } catch (e) {
    await finish("error", { p_error: errText(e) });
    throw e;
  }
}

// ---------- status / test
async function mailboxes() {
  const { data, error } = await sb.from("mailboxes").select("*").order("id");
  if (error) throw error;
  return data || [];
}
async function settings() {
  const { data, error } = await sb.from("email_settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return data;
}

async function status() {
  const s = await settings();
  const out = [];
  for (const mb of await mailboxes()) {
    try {
      if (mb.provider === "apollo") await apolloAccount(mb.id, mb.email);
      else await gmailCheckSender(await googleToken(), mb.email);
      out.push({ id: mb.id, email: mb.email, provider: mb.provider, active: mb.active, connected: true });
    } catch (e) {
      out.push({ id: mb.id, email: mb.email, provider: mb.provider, active: mb.active, connected: false, error: errText(e) });
    }
  }
  return { inboxes: out, connected: out.some((x) => x.connected && x.active), last_error: s.last_error };
}

async function testSend(mailboxId?: number) {
  const s = await settings();
  const all = await mailboxes();
  const mb = all.find((m: any) => m.id === mailboxId) || all.find((m: any) => m.active);
  if (!mb) throw new Error("Add a sending inbox first.");
  const body = `This is a test from your outbound CRM. Sending from ${mb.email} is connected.\n\n${mb.display_name || s.sender_name}`;
  if (mb.provider === "apollo") {
    const acct = await apolloAccount(mb.id, mb.email);
    let contactId = s.apollo_test_contact_id as string | null;
    if (!contactId) {
      const j = await apollo("/contacts", {
        method: "POST",
        body: JSON.stringify({ first_name: "CRM", last_name: "Test", email: mb.email, run_dedupe: true }),
      });
      contactId = j?.contact?.id;
      if (!contactId) throw new Error("Apollo didn't return a contact id for the test.");
      await sb.from("email_settings").update({ apollo_test_contact_id: contactId }).eq("id", 1);
    }
    const id = await apolloSend({ contactId, subject: "Outbound CRM test", body, accountId: acct.id, sender: mb.email });
    return { ok: true, provider: "apollo", inbox: mb.email, apollo_message_id: id };
  }
  const token = await googleToken();
  await gmailCheckSender(token, mb.email);
  const raw = buildRaw({ from: mb.email, fromName: mb.display_name || s.sender_name, to: mb.email, subject: "Outbound CRM test", body });
  const sent = await gmail(token, "messages/send", { method: "POST", body: JSON.stringify({ raw }) });
  return { ok: true, provider: "gmail", inbox: mb.email, id: sent.id };
}

// ---------- auth
async function isTeamCaller(req: Request) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return false;
  const { data } = await sb.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase();
  if (!email) return false;
  const { data: rows } = await sb.from("team_members").select("email").ilike("email", email).limit(1);
  return !!rows?.length;
}
async function isCron(req: Request) {
  const token = req.headers.get("x-cron-token");
  if (!token) return false;
  const { data } = await sb.rpc("cron_token_ok", { p_token: token });
  return data === true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const cron = await isCron(req);
  if (!cron && !(await isTeamCaller(req))) return json({ error: "not allowed" }, 401);
  const { action = "tick", mailbox_id } = await req.json().catch(() => ({}));
  try {
    if (action === "status") return json(await status());
    if (action === "test") return json(await testSend(mailbox_id));
    if (action === "verify") { await verifyApolloHandoffs(); return json({ ok: true }); }
    if (action === "tick") {
      if (!cron) return json({ error: "tick is for the scheduler" }, 403);
      return json(await tick());
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    return json({ error: errText(e) }, 500);
  }
});
