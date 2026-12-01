---
description: Add a sending inbox (Apollo-linked or direct Gmail) and check its domain
---

1. Ask: the inbox address, the display name, and whether it sends through **Apollo** (the inbox is linked in Apollo →
   Settings → Mailboxes; needs the APOLLO_API_KEY secret) or **Gmail** directly (one inbox only; needs the GOOGLE_* secrets).
2. Ask the daily cap. Suggest 20–30 for a free Gmail address, 30–50 for a warmed-up custom-domain inbox.
3. Insert it:
   ```sql
   insert into public.mailboxes (email, display_name, provider, daily_cap)
   values ('<email>', '<name>', '<apollo|gmail>', <cap>) on conflict (email) do update
     set display_name = excluded.display_name, provider = excluded.provider, daily_cap = excluded.daily_cap, active = true;
   ```
4. Tell the user to open the dashboard → Settings → Inboxes and click **Check** (connection) and **Domain health**
   (SPF / DKIM / DMARC). Explain any problem it shows in plain words, with the exact DNS record to add.
