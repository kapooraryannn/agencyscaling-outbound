// domain-health
// Checks the email-authentication records of each sending inbox's domain using public DNS (Cloudflare DoH):
//   SPF (TXT v=spf1), DMARC (TXT at _dmarc), DKIM (common selectors), MX.
// Free mailboxes (gmail.com, outlook.com…) are handled by the provider, so they're reported as such.
// Called by team members from the CRM's Inboxes page.
import { sb, json, errText, isTeamCaller } from "../_shared/common.ts";

const FREE = ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "proton.me"];
const DKIM_SELECTORS = ["google", "selector1", "selector2", "k1", "default", "s1", "s2", "mail", "dkim"];

async function txt(name: string, type = "TXT"): Promise<string[]> {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { accept: "application/dns-json" },
  });
  if (!r.ok) return [];
  const j = await r.json();
  return (j.Answer || []).map((a: any) => String(a.data).replace(/^"|"$/g, "").replace(/" "/g, ""));
}

async function check(domain: string) {
  if (FREE.includes(domain)) {
    return { domain, free_mailbox: true, verdict: "ok",
      note: "Free mailbox: SPF, DKIM and DMARC are handled by the provider. Keep volume low (20–30/day) and consider a custom domain to scale." };
  }
  const [mx, rootTxt, dmarc] = await Promise.all([txt(domain, "MX"), txt(domain), txt(`_dmarc.${domain}`)]);
  const spf = rootTxt.find((t) => t.toLowerCase().startsWith("v=spf1")) || null;
  const dmarcRec = dmarc.find((t) => t.toLowerCase().startsWith("v=dmarc1")) || null;
  let dkim: string | null = null;
  for (const sel of DKIM_SELECTORS) {
    const rec = (await txt(`${sel}._domainkey.${domain}`)).find((t) => /v=dkim1|k=rsa|p=/i.test(t));
    if (rec) { dkim = sel; break; }
  }
  const problems: string[] = [];
  if (!mx.length) problems.push("No MX record: replies can't be received.");
  if (!spf) problems.push("No SPF record. Add one that includes your email provider.");
  else if (!/[-~?+]all\b/i.test(spf)) problems.push("SPF has no 'all' rule at the end (add ~all).");
  else if (/\+all\b/i.test(spf)) problems.push("SPF ends with +all, which lets anyone send as you. Use ~all.");
  if (!dkim) problems.push("No DKIM found on common selectors. Turn on DKIM signing in your email provider.");
  if (!dmarcRec) problems.push("No DMARC record. Add at least: v=DMARC1; p=none; rua=mailto:you@yourdomain");
  return {
    domain, free_mailbox: false, mx: mx.length > 0, spf, dkim_selector: dkim, dmarc: dmarcRec,
    verdict: problems.length === 0 ? "ok" : problems.length <= 1 ? "warning" : "fix",
    problems,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" } });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await isTeamCaller(req))) return json({ error: "not allowed" }, 401);
  try {
    const { data: boxes } = await sb.from("mailboxes").select("email").order("id");
    const domains = [...new Set((boxes || []).map((b: any) => String(b.email).split("@")[1]?.toLowerCase()).filter(Boolean))];
    return json({ results: await Promise.all(domains.map(check)) });
  } catch (e) {
    return json({ error: errText(e) }, 500);
  }
});
