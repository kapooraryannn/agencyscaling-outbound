// meeting-webhook
// Receives booking webhooks from Cal.com or Calendly and moves the matching prospect to "Meeting".
// Webhook URL to paste into Cal.com / Calendly:
//   https://<PROJECT_REF>.supabase.co/functions/v1/meeting-webhook?key=<MEETING_WEBHOOK_SECRET>
// Deploy with verify_jwt = false (the ?key= secret protects it).
import { sb, json, errText } from "../_shared/common.ts";

type Booking = { invitee_email?: string; invitee_name?: string; starts_at?: string; external_id?: string; status: string; source: string };

function parse(body: any): Booking | null {
  // Cal.com: { triggerEvent: "BOOKING_CREATED" | "BOOKING_CANCELLED" | "BOOKING_RESCHEDULED", payload: {...} }
  if (body?.triggerEvent && body?.payload) {
    const p = body.payload;
    const a = (p.attendees || [])[0] || {};
    const status = /CANCEL/.test(body.triggerEvent) ? "cancelled" : "booked";
    return { invitee_email: a.email, invitee_name: a.name, starts_at: p.startTime, external_id: `calcom:${p.uid || p.bookingId}`, status, source: "calcom" };
  }
  // Calendly: { event: "invitee.created" | "invitee.canceled", payload: {...} }
  if (body?.event && body?.payload) {
    const p = body.payload;
    const status = body.event === "invitee.canceled" ? "cancelled" : "booked";
    return {
      invitee_email: p.email, invitee_name: p.name, starts_at: p.scheduled_event?.start_time,
      external_id: `calendly:${p.uri || p.event}`, status, source: "calendly",
    };
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const secret = Deno.env.get("MEETING_WEBHOOK_SECRET");
  const key = new URL(req.url).searchParams.get("key");
  if (!secret || key !== secret) return json({ error: "not allowed" }, 401);
  try {
    const booking = parse(await req.json());
    if (!booking) return json({ ignored: true });
    const { data, error } = await sb.rpc("record_meeting", { payload: booking });
    if (error) throw error;
    return json(data);
  } catch (e) {
    return json({ error: errText(e) }, 500);
  }
});
