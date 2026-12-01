# Manual setup

`/setup` in Claude Code does all of this for you. Use this page if you prefer to do it by hand, or to check a step.

## 1. Supabase project
1. Create a project at supabase.com (the free plan is fine). Note the **project ref**: the part of the URL before
   `.supabase.co`.
2. **SQL Editor:** run, in order:
   `supabase/migrations/0001_core.sql`, `0002_compliance_replies.sql`, `0003_sending.sql`, `0004_growth.sql`.
3. Add yourself (and teammates) as CRM users:
   ```sql
   insert into public.team_members (email, name) values ('you@example.com', 'Your Name');
   update public.email_settings set timezone = 'Asia/Kolkata', sender_name = 'Your Name' where id = 1;
   ```
4. **Authentication:**
   - Providers → Email: turn **off** "Allow new users to sign up".
   - Users → Add user: create your login with the same email as above.

## 2. Edge functions
With the Supabase CLI (`npm i -g supabase`, then `supabase login` and `supabase link --project-ref <ref>`):
```bash
supabase functions deploy send-queued-emails --no-verify-jwt
supabase functions deploy notify --no-verify-jwt
supabase functions deploy meeting-webhook --no-verify-jwt
supabase functions deploy domain-health
```
**Edge Functions → Secrets:** add `APOLLO_API_KEY`. Optional extras: `SLACK_WEBHOOK_URL`, `ALERT_WEBHOOK_URL`,
`CRM_URL`, `MEETING_WEBHOOK_SECRET`, and the `GOOGLE_*` secrets for direct Gmail.

## 3. Scheduler
Open `supabase/templates/cron.sql`, replace `{{PROJECT_REF}}` with your ref, and run it in the SQL Editor.
Check it with `select jobname, schedule, active from cron.job;`.

## 4. Sending inbox
1. In Apollo: **Settings → Mailboxes → Link mailbox**, and connect the inbox you'll send from.
2. In Apollo: **Settings → Integrations → API → Create key**, with *Set as master key* on and integration type
   *Private*. Paste it into Supabase secrets as `APOLLO_API_KEY`.
3. In the CRM: **Settings → Inboxes → Add inbox** (provider: Apollo), then **Check connection** and **Send test email**.

## 5. Dashboard
Copy `web/config.example.js` to `web/config.js` and fill in the project URL and the **anon** key
(Project Settings → API). Open `web/index.html` locally, or host it (see HOSTING.md).

## 6. Meeting webhooks (optional)
- **Cal.com:** Settings → Developer → Webhooks → URL
  `https://<ref>.supabase.co/functions/v1/meeting-webhook?key=<MEETING_WEBHOOK_SECRET>`, with booking created and
  cancelled events.
- **Calendly:** create a webhook subscription (API or integrations) for `invitee.created` and `invitee.canceled` to
  the same URL.

## 7. Daily routines
In Claude, create scheduled tasks:
- **Morning:** "Follow playbooks/morning-prospecting.md in <path to this repo>", daily at your run time.
- **Evening:** "Follow playbooks/evening-routine.md in <path>", daily.
- **Weekly:** "Follow playbooks/weekly-review.md in <path>", Sundays.

Or run `/prospect`, `/evening` and `/weekly-review` yourself.

## 8. Try it with sample data (optional)
```sql
select public.import_batch($p$<contents of examples/sample-batch.json>$p$::jsonb);
```
Then delete it when you're done: `delete from public.companies where source = 'sample data';`
