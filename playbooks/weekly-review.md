# Weekly review: playbook (the learning loop)

Run every Sunday (`/weekly-review`). It reads the numbers, finds what works, and proposes concrete edits to the
settings files. **It proposes; you approve.** It never edits config files without your yes in chat.

## Step 1: Pull the numbers
```sql
select * from public.v_weekly order by week desc limit 4;
select * from public.v_funnel;
select * from public.v_variant_stats;
select * from public.v_signal_stats;
select * from public.v_proof_stats;
select * from public.v_mailbox_stats;
select classification, count(*) from public.replies where received_at > now() - interval '28 days' group by 1;
```

## Step 2: Read the winners and losers
- The 5 most recent `interested` replies: which first email did each answer? What do those emails have in common
  (signal type, proof, opening, subject variant, length)?
- The 10 most recent sent first emails with **no** reply after 7 days: what do they have in common?

## Step 3: Report (keep it short)
1. **This week vs last:** emails sent, reply rate, interested, meetings.
2. **A/B result:** variant a vs b reply rate. Only call a winner with at least 30 sends per arm and a gap of 3+
   points; otherwise say "not enough data yet".
3. **Best signal** and **best proof** by positive replies (with counts, so small numbers are obvious).
4. **Inbox health:** any inbox with bounces > 3% in 30 days, or near its daily cap every day.
5. **3 proposed changes**, each as an exact edit, for example:
   - `icp.yaml`: raise `funding.weight` from 30 to 40 (funding prospects: 4 of 11 replied vs 2 of 30 overall)
   - `voice.md`: make subject style b the default (b: 9.1% vs a: 4.0%, 44/45 sends)
   - `banned-phrases.txt`: add "<phrase>" (appears in 6 of 6 no-reply emails)

## Step 4: Apply only what's approved
Wait for the user to say which changes to apply, then edit those files only. Log it:
```sql
insert into public.runs (summary, note) values ('{"weekly_review":true}'::jsonb, 'Weekly review: <changes applied>');
```
