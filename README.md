# agency-scaling-outbound

An AI outbound engine that finds companies with a real reason to buy **right now**, researches each one, writes a
personal 5-touch sequence for the person who runs it, and sends it from your own inboxes, but only after you approve.
Built to run with **Claude Code** on **Supabase**, with **Apollo** for data and sending.

> You spend about 15 minutes a day: review, edit if you want, press **Send**, do the LinkedIn touches by hand, and
> answer the people who reply.

---

## What it does

| When | What happens |
|---|---|
| **Every morning** | Claude searches Apollo for your ideal prospects, checks each one for a **buying signal** (hiring, funding, new leader, expansion, launch), reads their site and news, **scores** them 0–100, rejects weak fits, finds the decision-maker's email, and writes a 5-touch sequence (LinkedIn invite, first email, LinkedIn message, follow-up, last email) using only **your real results**. Everything lands in the CRM. |
| **During the day** | You open the CRM's **Today** page, edit anything, and press **Send**. Emails go out one at a time, spread across your inboxes with gaps between them, so they look like normal emails. Follow-ups reply in the same thread. |
| **Every evening** | Claude checks for replies and **sorts each one with AI**: interested, not now, referral, out of office, unsubscribe or bounce. The pipeline updates itself. Interested prospects get a drafted reply and a personal **snapshot page** (e.g. "5 brands I'd go after for you"). You get a Slack or WhatsApp alert. |
| **Every Sunday** | A **weekly review** reads the numbers (reply rate by signal, by case study, A/B subject results, inbox health) and proposes exact edits to your targeting and copy. You approve what changes. |

## Features
- **Any niche:** targeting, signals, scoring, offer, proof and voice live in `config/`. No code changes needed.
- **Signal scoring:** weighted buying signals, aged by freshness, give a 0–100 score that orders your day.
- **Strict qualification:** disqualify rules and a fit score, so the system never pads your list.
- **Personal sequences** with a banned-phrases check, so nothing reads like AI.
- **One-click sending** from the CRM through Apollo-linked inboxes (or Gmail directly), with daily caps and gaps.
- **Multiple inboxes:** rotation with a per-inbox daily cap; follow-ups always come from the same inbox.
- **Domain health check:** SPF, DKIM, DMARC and MX for each sending domain, explained in plain words.
- **Replies are checked** before every follow-up: anyone who replied or bounced is never emailed again.
- **AI reply sorting**, with automatic actions (nurture dates, out-of-office pauses, unsubscribes).
- **Do-not-contact list** for emails and whole domains, plus an opt-out line on first emails.
- **Meeting detection:** Cal.com and Calendly bookings move the prospect to Meeting.
- **Alerts:** Slack, or any webhook (Make, Zapier or n8n into WhatsApp or Telegram).
- **A/B testing** of first-email subjects, with results in the analytics.
- **Analytics:** funnel, weekly activity, reply rate by step and variant, by signal, by proof, and inbox health.
- **Snapshot pages:** one private link per prospect that shows the work before the call.
- **LinkedIn stays manual on purpose.** The CRM gives you a task list with copy buttons.

## How it's built

```
          ┌──────────────────────── Claude Code (scheduled) ────────────────────────┐
          │  morning-prospecting   evening-routine   weekly-review   (playbooks/)   │
          └───────┬─────────────────────┬──────────────────────┬───────────────────┘
        Apollo + web research    Gmail / Apollo replies      analytics views
                  │                     │                      │
                  ▼                     ▼                      ▼
   ┌──────────────────────────── Supabase ────────────────────────────────────┐
   │ Postgres: companies · contacts · signals · messages · replies · meetings │
   │           do_not_contact · mailboxes · alerts · runs · analytics views   │
   │ pg_cron ──► send-queued-emails ──► Apollo / Gmail ──► the prospect        │
   │         └─► notify ──► Slack / webhook                                    │
   │ meeting-webhook ◄── Cal.com / Calendly     domain-health ──► public DNS   │
   └───────────────────────────────▲───────────────────────────────────────────┘
                                   │ (sign-in + row-level security)
                     web/: the CRM dashboard (static HTML/JS)
```
More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start (about 30–45 minutes)
1. **Accounts:** Claude (a paid plan, for Claude Code and scheduled tasks), Supabase (free), Apollo (free to search;
   sending through its API needs a paid plan with a master API key), and a Gmail/Google Workspace inbox linked in Apollo.
2. **Clone** this repo and open the folder in Claude Code.
3. In Claude Code, connect the **Supabase**, **Apollo** and **Gmail** connectors, plus a web search/fetch connector.
4. Run **`/setup`**. Claude walks you through the config, applies the database, deploys the functions, schedules the
   sender, adds your inbox and sets up the daily routines. You'll paste keys into the Supabase dashboard yourself.
5. Open the dashboard (`web/`, see [docs/HOSTING.md](docs/HOSTING.md)), sign in, and click **Send test email**.
6. Run **`/prospect 3`** for a small first batch, review it in the CRM, and send.

Manual setup without the command: [docs/SETUP.md](docs/SETUP.md).

## Commands (Claude Code)
| Command | What it does |
|---|---|
| `/setup` | Guided setup, start to finish |
| `/prospect [n]` | Run the morning prospecting now (optionally n prospects) |
| `/evening` | Sync and sort replies, prepare replies for interested prospects |
| `/weekly-review` | Learning report and proposed config edits |
| `/add-inbox` | Add a sending inbox and check its domain |

## What it costs (roughly, check current pricing)
- **Supabase:** free tier is enough to start.
- **Claude:** a paid plan (Pro or Max) for Claude Code and scheduled tasks.
- **Apollo:** free plan for search; a paid plan for email reveals at volume and API sending.
- **Inboxes:** your existing Gmail to start; separate warmed-up domains to scale.
- **Hosting the dashboard:** free (Vercel, Netlify or Cloudflare Pages).

## Safety and compliance
- Nothing is sent without a person approving it.
- LinkedIn is never automated.
- Suppression is checked at three points: when drafting, when planning and right before sending.
- First emails can carry an opt-out line, and unsubscribe replies are honoured automatically.
- You are responsible for following the cold-email laws where you and your prospects are (e.g. CAN-SPAM, GDPR/PECR,
  CASL). Keep volumes reasonable and only email business addresses for relevant, legitimate-interest outreach.

## Status
Early release. The database migrations are tested (including re-running them safely). The dashboard and the edge
functions are new: if something breaks during setup, open an issue with the step and the error.

Before your first run, replace the **made-up** cases in `config/proof.md` with your own real results. The morning
routine refuses to draft emails while the example cases are still there.

## Built by
Made by **Aryan Kapoor**, who builds outbound and AI client-acquisition systems for agencies.
I share how I build these systems on YouTube ([@kapooraryan](https://www.youtube.com/@kapooraryan)) and LinkedIn
([kapooraryannn](https://www.linkedin.com/in/kapooraryannn)).

Not affiliated with Anthropic, Supabase or Apollo.

## License
[PolyForm Internal Use 1.0.0](LICENSE.md). In plain words: you can use and change this for your own company's
outreach, free. You can't resell it, redistribute it, or set it up for clients as a service. For anything else,
message me on LinkedIn.

Docs: [SETUP](docs/SETUP.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [SENDING & deliverability](docs/SENDING.md) ·
[CUSTOMIZE](docs/CUSTOMIZE.md) · [HOSTING](docs/HOSTING.md)
