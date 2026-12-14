-- The Flow page: where a ticket's time goes, as phases derived from `activity` once, here, so the desk
-- and the daily review read the same rows. Applied by the NUC's apply list, after
-- 20261211170000_tenant_state_mail.sql.
--
-- A phase starts at a Linear history row (`event_id` `history:…`, written by `cdwr agent activity`)
-- whose `change` names it, first match wins: `→ Done` done, `→ Ready to Merge` merging,
-- `+agent:review` review, `+agent:needs-input` needs-input, `+agent:planned` planned,
-- `+agent:working` working, `+agent:ready` queued. The scheduler's own rows never start one. A phase
-- runs to the ticket's next phase start; the newest has no end. Review stays one phase:
-- `github_events` and `builds` keep only the latest state per subject, so they can't split it.
-- An `actor` of `human` is anyone but the agent and the scheduler, Linear's GitHub integration
-- closing a ticket on merge included, so it never says Håkan did it.
-- `→ Canceled` and `→ Duplicate` start a `closed` phase, and a lone `−agent:<label>` that names the
-- current phase's label starts a `left` one: both end the stay before them and are no stay of
-- their own, so a ticket that left the queue does not wait forever.

create or replace view public.flow_segments
with (security_invoker = true) as
with raw as (
  select
    a.ticket,
    a.at,
    a.actor,
    case
      when a.change ~ '→ Done(,|$)' then 'done'
      when a.change ~ '→ (Canceled|Duplicate)(,|$)' then 'closed'
      when a.change ~ '→ Ready to Merge(,|$)' then 'merging'
      when a.change ~ '(^|[[:space:]])[+]agent:review([[:space:]]|,|$)' then 'review'
      when a.change ~ '(^|[[:space:]])[+]agent:needs-input([[:space:]]|,|$)' then 'needs-input'
      when a.change ~ '(^|[[:space:]])[+]agent:planned([[:space:]]|,|$)' then 'planned'
      when a.change ~ '(^|[[:space:]])[+]agent:working([[:space:]]|,|$)' then 'working'
      when a.change ~ '(^|[[:space:]])[+]agent:ready([[:space:]]|,|$)' then 'queued'
      when a.change ~ '(^|[[:space:]])−agent:(ready|planned|working|needs-input|review)([[:space:]]|,|$)'
        then 'left:' || substring(a.change from '(?:^|[[:space:]])−agent:(ready|planned|working|needs-input|review)(?:[[:space:]]|,|$)')
    end as phase
  from public.activity a
  where a.event_id like 'history:%'
    and a.actor <> 'scheduler'
    and a.ticket is not null
),
phases as (
  select r.ticket, r.at, r.actor, case when r.phase like 'left:%' then 'left' else r.phase end as phase
  from raw r
  where r.phase is not null
    and (
      r.phase not like 'left:%'
      or r.phase = 'left:' || (
        select case p.phase when 'queued' then 'ready' else p.phase end
        from raw p
        where p.ticket = r.ticket and p.at < r.at and p.phase is not null and p.phase not like 'left:%'
        order by p.at desc
        limit 1
      )
    )
)
select
  p.ticket,
  p.phase,
  p.at as started_at,
  lead(p.at) over (partition by p.ticket order by p.at) as ended_at,
  p.actor
from phases p;

-- Each needs-input stay with why it waited: the agent comment closest to its start, within 10
-- minutes either side. A gate's `gate:<kind>` tag wins; an older, untagged gate is sorted by the
-- keywords the 2026-12-13 snapshot used, first match wins. The comment row holds only its first
-- line. `other` when no agent comment is that close.
create or replace view public.flow_waits
with (security_invoker = true) as
select
  s.ticket,
  s.started_at,
  s.ended_at,
  c.change as comment,
  case
    when c.change is null then 'other'
    when c.change ~ '`gate:(attended|rerun|question|identity|conflict)`'
      then substring(c.change from '`gate:([a-z]+)`')
    when c.change ~* 'plan ready' then 'plan'
    when c.change ~* '(attended session|SKILL[.]md|skills/|skill change|skill''s|skill text|nuc-install)'
      then 'attended'
    when c.change ~* '(flak|rerun|re-run|preview (deploy|build)|registry|Fly API|[[:<:]]CI[[:>:]]|merge queue dropped|image push|seed)'
      then 'rerun'
    when c.change ~* '(can''t push|app identity|never pushed)' then 'identity'
    when c.change ~* 'conflict' then 'conflict'
    else 'question'
  end as reason
from public.flow_segments s
left join lateral (
  select a.change
  from public.activity a
  where a.ticket = s.ticket
    and a.event_id like 'comment:%'
    and a.actor = 'agent'
    and a.at between s.started_at - interval '10 minutes' and s.started_at + interval '10 minutes'
  order by abs(extract(epoch from a.at - s.started_at))
  limit 1
) c on true
where s.phase = 'needs-input';

revoke all on public.flow_segments, public.flow_waits from public, anon, authenticated, service_role;
grant select on public.flow_segments, public.flow_waits to anon, service_role;
