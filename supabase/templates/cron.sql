-- agency-scaling-outbound · scheduler (run once, AFTER the migrations and AFTER deploying the edge functions)
-- Replace {{PROJECT_REF}} with your Supabase project ref (the part before .supabase.co). The /setup command does this.
--
-- Two jobs, each calls an edge function only when there is work, so they cost nothing while idle:
--   send-queued-emails  every minute while an email is due (or an Apollo hand-off still needs confirming)
--   notify              every minute while an alert is waiting (interested reply, meeting booked, sending stopped)

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobname) from cron.job where jobname in ('engine-send', 'engine-notify');

select cron.schedule('engine-send', '* * * * *', $job$
  select net.http_post(
    url := 'https://{{PROJECT_REF}}.supabase.co/functions/v1/send-queued-emails',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token',
      (select decrypted_secret from vault.decrypted_secrets where name = 'engine_cron_token')),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 60000)
  where exists (select 1 from public.messages
                where (status = 'queued' and scheduled_at <= now())
                   or (provider_status = 'queued_in_apollo' and sent_at > now() - interval '1 day'));
$job$);

select cron.schedule('engine-notify', '* * * * *', $job$
  select net.http_post(
    url := 'https://{{PROJECT_REF}}.supabase.co/functions/v1/notify',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token',
      (select decrypted_secret from vault.decrypted_secrets where name = 'engine_cron_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
  where exists (select 1 from public.alerts where sent_at is null and error is null
                and created_at > now() - interval '2 days');
$job$);
