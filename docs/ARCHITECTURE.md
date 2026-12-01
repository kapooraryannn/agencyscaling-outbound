# Architecture

## Pieces
| Piece | Where | Job |
|---|---|---|
| Playbooks | `playbooks/*.md` | Step-by-step routines Claude follows (morning, evening, weekly) |
| Config | `config/*` | Your targeting, signals, offer, proof, voice, banned phrases, sequence |
| Database | Supabase Postgres (`supabase/migrations`) | All prospect data, the send queue, replies, meetings, alerts, analytics views |
| Sender | `send-queued-emails` edge function | Sends one queued email per minute-tick from an inbox under its cap and gap |
| Alerts | `notify` edge function | Sends waiting alerts to Slack or any webhook |
| Meetings | `meeting-webhook` edge function | Cal.com / Calendly bookings → Meeting stage |
| Deliverability | `domain-health` edge function | SPF / DKIM / DMARC / MX checks via public DNS |
| Scheduler | `pg_cron` (`supabase/templates/cron.sql`) | Calls the sender and notifier only when there's work |
| Dashboard | `web/` | Static HTML/JS CRM: Today, Pipeline, Replies, Analytics, Do not contact, Settings |
| Snapshot page | `web/snapshot.html` | Public per-prospect page, looked up by an unguessable token |

## Data model
- `companies`: one per prospect company. Holds the stage, fit (0–3), score (0–100), angle, proof, dossier, nurture
  and pause dates, and the snapshot.
- `contacts`: people at the company (the primary contact gets the sequence).
- `signals`: the buying signals found, each with a type, date, source and strength.
- `messages`: one row per touch (`linkedin` 1–2, `email` 1–3, plus email 4 for the reply). Holds the status, schedule,
  inbox, A/B variant and provider ids.
- `replies`: every inbound reply, with its AI class and the action taken.
- `meetings`: bookings from your calendar tool.
- `do_not_contact`: suppressed emails and domains.
- `mailboxes`: sending inboxes, with provider and daily cap.
- `email_settings`: one row of global sending settings.
- `alerts`: an outbox for notifications.
- `runs` and `events`: the log of automated runs and every change to a prospect.

## Stages
`ready` (Prospect) → `linkedin_sent` → `email_sent` → `follow_up` → `replied` → `meeting` → `won`
Side exits: `nurture` (not now, with a revisit date), `lost`, `disqualified`.
Marking a touch sent or replied moves the stage forward automatically (never backwards).

## The send path
1. `email_send_plan()` lists what's due today. It applies the due dates (follow-up +4 days, last email +6),
   suppression, pauses, stage rules and daily caps.
2. The Send button calls `queue_due_emails(ids)`, which sets each email to `queued` with times spaced by the gap,
   divided by the number of active inboxes.
3. Every minute while something is due, `pg_cron` calls the sender with a token stored in Supabase Vault.
4. `claim_next_email()` locks one due email and picks an inbox: the same one as the first email for follow-ups, or
   else the least-used inbox under its cap whose last send is older than the minimum gap.
5. The sender re-checks suppression and stage, checks for replies and bounces (for follow-ups), adds the opt-out
   line to first emails, and sends.
6. `finish_email()` records the outcome. A hard error stops the whole queue, puts a banner in the CRM and sends an alert.

## Security
- Row-level security on every table: only emails listed in `team_members` can read or write.
- Public sign-up is off, so the only accounts are the ones you create.
- Service-role-only functions (`import_batch`, `claim_next_email`, `finish_email`, `record_reply`,
  `record_meeting`) can't be called from the browser.
- The scheduler token lives in Vault. Edge functions check it, or a signed-in team member.
- The dashboard holds only the anon key. API keys live in Supabase secrets.
- Snapshot pages expose only the snapshot JSON for one token, and nothing else.
