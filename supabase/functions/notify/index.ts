// notify
// Drains public.alerts (interested reply, meeting booked, sending stopped) to your channels:
//   SLACK_WEBHOOK_URL  → a Slack incoming webhook
//   ALERT_WEBHOOK_URL  → any webhook (Make / Zapier / n8n), e.g. to forward to WhatsApp or Telegram
// Called every minute by pg_cron while an alert is waiting. With no channel set, alerts are marked as skipped.
import { sb, json, errText, isCron, isTeamCaller } from "../_shared/common.ts";

const ICON: Record<string, string> = {
  interested_reply: "🟢", meeting_booked: "📅", sending_stopped: "🔴", daily_summary: "📊",
};

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`webhook ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await isCron(req)) && !(await isTeamCaller(req))) return json({ error: "not allowed" }, 401);
  const slack = Deno.env.get("SLACK_WEBHOOK_URL");
  const hook = Deno.env.get("ALERT_WEBHOOK_URL");
  const crm = Deno.env.get("CRM_URL") || "";

  const { data: alerts, error } = await sb.from("alerts").select("*")
    .is("sent_at", null).is("error", null).order("id").limit(20);
  if (error) return json({ error: error.message }, 500);

  let sent = 0;
  for (const a of alerts || []) {
    try {
      if (!slack && !hook) {
        await sb.from("alerts").update({ error: "no alert channel configured" }).eq("id", a.id);
        continue;
      }
      const text = `${ICON[a.kind] || "•"} *${a.title}*${a.body ? `\n${a.body}` : ""}${crm ? `\n${crm}` : ""}`;
      if (slack) await post(slack, { text });
      if (hook) await post(hook, { kind: a.kind, title: a.title, body: a.body, link: a.link || crm, created_at: a.created_at });
      await sb.from("alerts").update({ sent_at: new Date().toISOString() }).eq("id", a.id);
      sent++;
    } catch (e) {
      await sb.from("alerts").update({ error: errText(e) }).eq("id", a.id);
    }
  }
  return json({ sent });
});
