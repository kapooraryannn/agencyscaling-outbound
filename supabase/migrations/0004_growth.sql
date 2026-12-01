-- agency-scaling-outbound · 0004 growth: analytics views, A/B results, learning data, prospect snapshot pages

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'messages_mailbox_fk') then
    alter table public.messages
      add constraint messages_mailbox_fk foreign key (mailbox_id) references public.mailboxes(id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------- analytics (views respect RLS)

-- Funnel: how many prospects reached each stage (a prospect counts for every stage it passed).
create or replace view public.v_funnel with (security_invoker = true) as
with stages(stage, ord) as (
  values ('ready',1),('linkedin_sent',2),('email_sent',3),('follow_up',4),('replied',5),('meeting',6),('won',7)
)
select s.stage, s.ord,
       (select count(*) from public.companies c
         where array_position(array['ready','linkedin_sent','email_sent','follow_up','replied','meeting','won'], c.status) >= s.ord) as prospects
from stages s order by s.ord;

-- Weekly activity: emails sent, replies, interested, meetings.
create or replace view public.v_weekly with (security_invoker = true) as
select date_trunc('week', d)::date as week,
  (select count(*) from public.messages m where m.channel = 'email' and m.sent_at >= d and m.sent_at < d + interval '7 days') as emails_sent,
  (select count(*) from public.replies r where r.received_at >= d and r.received_at < d + interval '7 days'
      and r.classification not in ('out_of_office','bounce')) as replies,
  (select count(*) from public.replies r where r.received_at >= d and r.received_at < d + interval '7 days'
      and r.classification = 'interested') as interested,
  (select count(*) from public.meetings mt where mt.created_at >= d and mt.created_at < d + interval '7 days') as meetings
from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') as d;

-- Reply rate per email step and A/B variant.
create or replace view public.v_variant_stats with (security_invoker = true) as
select m.step, coalesce(m.variant, '-') as variant,
       count(*) filter (where m.sent_at is not null) as sent,
       count(*) filter (where m.status = 'replied') as replied,
       round(100.0 * count(*) filter (where m.status = 'replied') / nullif(count(*) filter (where m.sent_at is not null), 0), 1) as reply_rate
from public.messages m
where m.channel = 'email' and m.step between 1 and 3
group by 1, 2 order by 1, 2;

-- Which kind of buying signal leads to replies.
create or replace view public.v_signal_stats with (security_invoker = true) as
select s.type as signal,
       count(distinct c.id) as prospects,
       count(distinct c.id) filter (where exists (select 1 from public.messages m where m.company_id = c.id and m.channel = 'email' and m.sent_at is not null)) as emailed,
       count(distinct c.id) filter (where c.status in ('replied','meeting','won') or exists (select 1 from public.replies r where r.company_id = c.id and r.classification = 'interested')) as positive
from public.signals s join public.companies c on c.id = s.company_id
where c.status <> 'disqualified'
group by 1 order by positive desc, prospects desc;

-- Which case study (proof) leads to replies.
create or replace view public.v_proof_stats with (security_invoker = true) as
select coalesce(nullif(split_part(c.proof, ':', 1), ''), '(none)') as proof,
       count(*) filter (where exists (select 1 from public.messages m where m.company_id = c.id and m.channel = 'email' and m.sent_at is not null)) as emailed,
       count(*) filter (where c.status in ('replied','meeting','won')) as positive
from public.companies c where c.status <> 'disqualified'
group by 1 order by positive desc, emailed desc;

-- Inbox health: sends and bounces per inbox.
create or replace view public.v_mailbox_stats with (security_invoker = true) as
select mb.id, mb.email, mb.provider, mb.daily_cap, mb.active,
       count(m.id) filter (where m.sent_at > now() - interval '1 day')  as sent_24h,
       count(m.id) filter (where m.sent_at > now() - interval '7 days') as sent_7d,
       count(m.id) filter (where m.status = 'bounced' and m.updated_at > now() - interval '30 days') as bounced_30d
from public.mailboxes mb left join public.messages m on m.mailbox_id = mb.id
group by mb.id order by mb.id;

-- ---------------------------------------------------------------- prospect snapshot pages

-- A short public page per prospect, e.g. "5 brands I'd go after for <Agency>", linked from the reply to an
-- interested prospect. Only the snapshot JSON is public, looked up by its unguessable token.
alter table public.companies add column if not exists snapshot jsonb;
alter table public.companies add column if not exists snapshot_views int not null default 0;

create or replace function public.get_snapshot(p_token text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  select id, name, snapshot into r from public.companies
   where snapshot_token = p_token and snapshot is not null;
  if not found then return null; end if;
  update public.companies set snapshot_views = snapshot_views + 1 where id = r.id;
  insert into public.events (company_id, kind, detail, actor) values (r.id, 'snapshot_view', 'Snapshot page opened', 'prospect');
  return r.snapshot || jsonb_build_object('company', r.name);
end $$;
revoke all on function public.get_snapshot(text) from public;
grant execute on function public.get_snapshot(text) to anon, authenticated;
