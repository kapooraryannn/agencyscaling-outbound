---
description: Set up the outbound engine step by step (Supabase, sending, scheduler, dashboard, routines)
---

You are setting up this repo for the user. Go one step at a time. After each step, tell the user in one or two plain
sentences what you did and what's next. Stop and ask whenever something needs them (an account, a key, an approval).
Never ask the user to paste a secret into the chat: secrets go into the Supabase dashboard or `.env`.

## 1. Check the basics
- Confirm these connectors are available: Supabase, Apollo, Gmail (for replies), and a web search/fetch tool.
  If one is missing, tell the user how to add it in Claude's connector settings and wait.
- Read `config/settings.yaml`. If `project_ref` is still `YOUR_PROJECT_REF`, ask whether to use an existing Supabase
  project or create a new one (use the Supabase connector; free plan is fine). Write the ref into settings.yaml.

## 2. Fill in the config with the user
Walk through `config/icp.yaml`, `config/offer.md`, `config/proof.md` and `config/voice.md`. Ask short questions
(who they target, what they sell, 2–5 real results with numbers). Rewrite the example content with their answers.
Once `config/proof.md` holds only their real cases, delete its `EXAMPLE-PROOF` marker line (the morning run refuses
to draft while it is there).
Never invent results for them.

## 3. Database
Apply `supabase/migrations/0001_core.sql` … `0004_growth.sql` in order with the Supabase connector (`apply_migration`).
Then ask for the email(s) of the people who'll use the CRM and add them:
```sql
insert into public.team_members (email, name) values ('<email>', '<name>') on conflict do nothing;
update public.email_settings set timezone = '<tz from settings.yaml>', sender_name = '<their name>' where id = 1;
```
Tell the user to turn OFF public sign-ups (Supabase → Authentication → Sign In / Providers → "Allow new users to
sign up") and to create their login (Authentication → Users → Add user).

## 4. Edge functions
Deploy with the Supabase connector (`deploy_edge_function`), including `supabase/functions/_shared/common.ts` where used:
- `send-queued-emails` (verify_jwt false), `notify` (verify_jwt false), `meeting-webhook` (verify_jwt false),
  `domain-health` (verify_jwt true)
Then ask the user to add these secrets in Supabase → Edge Functions → Secrets (they paste the values there, not here):
- `APOLLO_API_KEY` (Apollo → Settings → Integrations → API → master key), if sending through Apollo
- optional: `SLACK_WEBHOOK_URL`, `ALERT_WEBHOOK_URL`, `CRM_URL`, `MEETING_WEBHOOK_SECRET` (any long random string)
- optional for direct Gmail: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` (see docs/SENDING.md)

## 5. Scheduler
Read `supabase/templates/cron.sql`, replace `{{PROJECT_REF}}`, and run it with `execute_sql`. Confirm with
`select jobname, schedule, active from cron.job;`.

## 6. Sending inbox
Run `/add-inbox` (or insert into `public.mailboxes` yourself after asking which inbox and provider). Then call the
`send-queued-emails` function's `status` action from the dashboard (Settings → Inboxes → Check) or tell the user to.

## 7. Dashboard
Copy `web/config.example.js` to `web/config.js` with the project URL and the **anon** key (Supabase →
Project Settings → API). Tell the user how to open it locally (`npx serve web` or just open web/index.html) and how
to host it for free (docs/HOSTING.md). Ask them to sign in and click **Send test email** on the Settings page.

## 8. Daily routines
If Claude's scheduled tasks are available, create:
- "Morning prospecting" at `prospecting.run_time` daily: "Follow playbooks/morning-prospecting.md in <repo path>."
- "Evening routine" at `evening.run_time` daily: "Follow playbooks/evening-routine.md in <repo path>."
- "Weekly review" Sundays: "Follow playbooks/weekly-review.md in <repo path>."
Otherwise explain how to run `/prospect`, `/evening` and `/weekly-review` by hand.

## 9. Try it
Run `/prospect` once with `new_prospects_per_day: 3` so the user can review the output in the dashboard before going live.
Finish with a short checklist of what's done and anything the user still has to do.
