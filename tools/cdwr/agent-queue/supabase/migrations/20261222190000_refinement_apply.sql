-- Accept on the desk's Refinement page applies a cancel, merge or re-parent proposal in Linear
-- (COD-1237). `desk_refine_accept` looks the proposal up in the newest refinement run that holds
-- its id, so the desk never names the ticket or the target, and leaves those three pending for the
-- NUC's refine_pass; rewrite and split still read as accepted only. Each accept row keeps the
-- proposal's action and target and, for the three, a state with the pass's note, which the desk
-- shows on the card. Applied by the NUC's apply list, after 20261222090000_refinement_accepts.sql.
-- Safe to run twice.

alter table public.refinement_accepts
  add column if not exists action text,
  add column if not exists target text,
  -- null for rewrite and split (accepted, nothing applied); pending until refine_pass decides
  add column if not exists state text check (state in ('pending', 'applied', 'refused')),
  add column if not exists note text;

-- Accepts the proposal and records the command in one transaction. An id no run holds is refused
-- and no accept row is written; a cancel, merge or re-parent already pending or applied is refused,
-- and a refused one may be accepted again. Service role only.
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
  elsif v_action in ('cancel', 'merge', 're-parent') then
    -- A second press, or a second device, never applies the same proposal twice. A pending accept
    -- older than the command's 2 hours (the host's DESK_STALE_SECS) lost its command, so it may be
    -- accepted again
    insert into public.refinement_accepts as a (finding_id, at, actor, action, target, state, note)
    values (p_finding, p_at, p_actor, v_action, v_target, 'pending', null)
    on conflict (finding_id) do update
      set at = excluded.at, actor = excluded.actor, action = excluded.action,
        target = excluded.target, state = 'pending', note = null
      where a.state is null or a.state = 'refused'
        or (a.state = 'pending' and a.at < p_at - interval '2 hours')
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
  else
    -- rewrite and split: accepted, nothing applied (an accept again moves its time, so it can
    -- follow a dismissal). An earlier run's action on the same finding that still waits for its
    -- command keeps the row, so the card never hides what refine_pass is about to write
    insert into public.refinement_accepts as a (finding_id, at, actor, action, target, state, note)
    values (p_finding, p_at, p_actor, v_action, v_target, null, null)
    on conflict (finding_id) do update
      set at = excluded.at, actor = excluded.actor, action = excluded.action,
        target = excluded.target, state = null, note = null
      where a.state is distinct from 'pending' or a.at < p_at - interval '2 hours'
    returning a.finding_id into v_key;
    if v_key is null then
      v_status := 'refused';
      v_note := 'already pending';
    else
      v_status := 'applied';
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
