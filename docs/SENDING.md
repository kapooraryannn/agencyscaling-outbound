# Sending and deliverability

## Providers
| | Apollo (recommended) | Gmail direct |
|---|---|---|
| Setup | Link the inbox in Apollo + one API key | Google Cloud project + OAuth consent + refresh token |
| Inboxes | As many as you link in Apollo | One (the refresh token's account) |
| Threading | Follow-ups reply in the thread | Follow-ups reply in the thread |
| Reply / bounce check | Apollo message search | Gmail search |
| Needs | Apollo paid plan with API access (master key) | Free |

### Gmail direct setup (only if you need it)
1. In Google Cloud Console, create a project and enable the **Gmail API**.
2. Under **Google Auth Platform**: create an External app and **publish it**. In Testing mode, refresh tokens expire
   after 7 days. Add the scopes `gmail.send` and `gmail.readonly`.
3. Create an OAuth client (type: Web) with the redirect URI `https://developers.google.com/oauthplayground`.
4. In the OAuth Playground, use your own credentials (gear icon), authorise both scopes, and exchange the code for a
   **refresh token**.
5. Add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` to Supabase secrets, then add the inbox
   in the CRM with provider **Gmail**.

## Volume
- **A free Gmail address:** stay around 20–30 cold emails a day in total, and ramp up over 2–3 weeks.
- **To scale:** buy 2–3 lookalike domains (e.g. `getyourbrand.com`), set up 2–3 inboxes on each, warm them for 2–3
  weeks, and cap each at 30–50 a day. Keep your main domain for replies and clients.
- The CRM's caps: **first emails per day** (new conversations) and **all emails per day**. Each inbox also has its own
  cap; the real limit is whichever is lower.
- The gap between emails (default 4–5 minutes) is divided across active inboxes.

## Authentication records (Settings → Inboxes → Domain health)
| Record | What it does | What to add (Google Workspace example) |
|---|---|---|
| SPF | Says which servers may send for your domain | TXT `@` → `v=spf1 include:_spf.google.com ~all` |
| DKIM | Signs your emails | Admin console → Gmail → Authenticate email → generate, then add the TXT record it gives you |
| DMARC | Tells receivers what to do with failures, and reports to you | TXT `_dmarc` → `v=DMARC1; p=none; rua=mailto:you@yourdomain.com` |
| MX | Lets you receive replies | Your provider's MX records |

## Content that lands
- Plain text, no links, no images and no tracking in the first email. The engine sends with tracking off.
- A short, specific subject about their signal.
- Personal, different copy for every prospect (the banned-phrases list exists for deliverability too).
- An opt-out line (Settings → Sending) and honouring every "no": the AI reply sorter adds those people to
  do-not-contact.

## Warning signs to watch (Analytics → Inbox health)
- A bounce rate over 3%: your data source or verification needs work. Pause the inbox and clean the list.
- Reply rate falling week after week: rotate the copy (the weekly review suggests what to change).
- "Sending stopped" banners: open the error. It's usually an expired key or an inbox that got disconnected.
