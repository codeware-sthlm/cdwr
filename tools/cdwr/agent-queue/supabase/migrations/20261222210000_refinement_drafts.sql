-- Accept on a rewrite or split proposal on the desk's Refinement page drafts the change on the ticket,
-- and Håkan's yes there applies it (COD-1238). `desk_refine_accept` now leaves all five actions
-- pending for the NUC's refine_pass, which moves a rewrite or split to `drafting`. The draft run
-- stores the draft in `draft` and the time of its comment in `drafted_at` (`drafted`); draft_pass
-- applies it on a yes, or keeps his correction in `correction` and sends it back to `drafting`.
-- Applied by the NUC's apply list, after 20261222190000_refinement_apply.sql. Safe to run twice.

alter table public.refinement_accepts
  add column if not exists draft jsonb,
  add column if not exists drafted_at timestamptz,
  add column if not exists correction text,
  -- when the host claimed the row (`drafting on` or `applying on` in `note`); null when released or settled
  add column if not exists claimed_at timestamptz;

-- The draft is ticket text and the correction is his reply: the anon role reads the other columns only
revoke select on public.refinement_accepts from anon;
grant select (finding_id, at, actor, action, target, state, note, drafted_at, claimed_at)
  on public.refinement_accepts to anon;

alter table public.refinement_accepts drop constraint if exists refinement_accepts_state_check;
alter table public.refinement_accepts add constraint refinement_accepts_state_check
  check (state in ('pending', 'drafting', 'drafted', 'applied', 'refused'));

-- Accepts the proposal and records the command in one transaction. An id no run holds is refused
-- and no accept row is written. An accept already pending, drafting, drafted or applied is refused:
-- a refused one may be accepted again (not a split that stopped halfway), and so may one pending or
-- drafting whose claim (`claimed_at`, else `at`) is over 2 hours old (the host's DESK_STALE_SECS),
-- which lost its command or its draft run. A drafted one waits for Håkan's reply on the ticket,
-- unless its apply claim is that old and it is no split (a split whose apply died may have created
-- parts, so it is never accepted again). Service role only.
create or replace function public.desk_refine_accept(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_finding text
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
  v_proposal jsonb;
  v_ticket text;
  v_action text;
  v_target text;
  v_key text;
  v_state text;
  v_status text;
  v_note text;
  v_args jsonb := jsonb_build_object('finding', p_finding);
begin
  select e.p into v_proposal
  from public.refinements r
  cross join lateral jsonb_array_elements(r.proposals) as e(p)
  where r.proposals @> jsonb_build_array(jsonb_build_object('id', p_finding))
    and e.p ->> 'id' = p_finding
  order by r.at desc, r.id desc
  limit 1;

  v_ticket := v_proposal ->> 'ticket';
  v_action := v_proposal ->> 'action';
  v_target := v_proposal ->> 'target';

  if v_proposal is null then
    v_status := 'refused';
    v_note := 'no such proposal';
  elsif v_ticket is null or v_ticket !~ '^COD-[0-9]{1,9}$'
    or v_action is null
    or v_action not in ('cancel', 'merge', 're-parent', 'rewrite', 'split')
    or (v_action in ('merge', 're-parent') and (v_target is null or v_target !~ '^COD-[0-9]{1,9}$'))
  then
    v_status := 'refused';
    v_note := 'bad proposal';
  else
    -- A second press, or a second device, never applies or drafts the same proposal twice. Part A's
    -- rewrite and split rows with no state may be accepted again
    insert into public.refinement_accepts as a
      (finding_id, at, actor, action, target, state, note, draft, drafted_at, correction, claimed_at)
    values (p_finding, p_at, p_actor, v_action, v_target, 'pending', null, null, null, null, null)
    on conflict (finding_id) do update
      set at = excluded.at, actor = excluded.actor, action = excluded.action,
        target = excluded.target, state = 'pending', note = null,
        draft = null, drafted_at = null, correction = null, claimed_at = null
      where a.state is null
        -- a split that stopped halfway already created parts: a new draft would create them again
        or (a.state = 'refused' and coalesce(a.note, '') not like 'Linear stopped after%')
        or (a.state in ('pending', 'drafting') and coalesce(a.claimed_at, a.at) < p_at - interval '2 hours')
        -- a yes whose apply died with its claim (a killed tick) is never resumed by draft_pass; a split
        -- may have created parts, so it is not accepted again
        or (
          a.state = 'drafted' and a.note like 'applying on %' and a.claimed_at < p_at - interval '2 hours'
          and a.action <> 'split'
        )
    returning a.finding_id into v_key;
    if v_key is null then
      select a.state into v_state from public.refinement_accepts a where a.finding_id = p_finding;
      v_status := 'refused';
      v_note := 'already ' || coalesce(v_state, 'pending');
    else
      v_status := 'pending';
      v_args := v_args || jsonb_build_object(
        'ticket', v_ticket,
        'action', v_action,
        'target', v_target,
        'summary', v_proposal ->> 'summary',
        'evidence', v_proposal -> 'evidence'
      );
    end if;
  end if;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'refine-accept', v_args, p_actor, v_status,
    case when v_status = 'pending' then null else p_at end, v_note
  )
  returning c.id into v_id;

  return query select v_id, v_status, v_note;
end
$$;

revoke all on function public.desk_refine_accept(text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.desk_refine_accept(text, text, timestamptz, text)
  to service_role;
