// Shared helpers for the engine's edge functions.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

export const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

export const errText = (e: unknown) => String((e as Error)?.message || e).slice(0, 500);

// A signed-in user whose email is in public.team_members.
export async function isTeamCaller(req: Request) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return false;
  const { data } = await sb.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase();
  if (!email) return false;
  const { data: rows } = await sb.from("team_members").select("email").ilike("email", email).limit(1);
  return !!rows?.length;
}

// The scheduler (pg_cron), which sends the token stored in Supabase Vault.
export async function isCron(req: Request) {
  const token = req.headers.get("x-cron-token");
  if (!token) return false;
  const { data } = await sb.rpc("cron_token_ok", { p_token: token });
  return data === true;
}
