-- =============================================================================
-- FEATURE-HOLDUP-BUNKER-03 — Bunker : choix secrets et révélation serveur
-- =============================================================================
-- Prérequis : feature-holdup-bunker-01-sessions.sql (clé d'état bunker),
--             feature-holdup-bunker-02-holdup.sql (holdup_present_uids).
--
-- Les cachettes et les cibles vivent dans bunker_private (chaque joueur ne lit
-- que sa ligne). Rien n'est publié dans game_sessions avant la révélation :
-- state.bunker.done ne dit que « a choisi ».
--
-- État public state.bunker :
--   phase      'start' (avant la 1re manche) | 'pick' | 'reveal'
--   alive      { uid: bool }   vivant (true) ou fantôme (false)
--   cells      nombre de cases de la manche (4, 6, 9 ou 12)
--   roundStartAt horodatage serveur du début des choix (15 s côté écran)
--   done       { uid: true }
--   matchScores, lastRound, history, finished, roundScored, scoresCommittedRunId
--
-- Barème : survivre +10, chaque touche +15 (vivant), touche de fantôme +10.
-- Révélation forcée possible 18 s après roundStartAt (choix manquants :
-- cachette au hasard, pas de tir).
--
-- Aucune donnée existante modifiée. Retour arrière :
-- supabase/tests/feature-holdup-bunker-rollback.sql
-- =============================================================================

create table if not exists public.bunker_private (
  lobby_id uuid not null references public.lobbies(id) on delete cascade,
  run_id text not null,
  round_idx int not null,
  user_id uuid not null,
  hide int,
  aim int,
  created_at timestamptz not null default now(),
  primary key (lobby_id, run_id, round_idx, user_id)
);

alter table public.bunker_private enable row level security;
revoke all on table public.bunker_private from anon, authenticated;
grant select on table public.bunker_private to authenticated;

drop policy if exists bunker_private_select_own on public.bunker_private;
create policy bunker_private_select_own on public.bunker_private
  for select to authenticated
  using (user_id = auth.uid());

create or replace function public.bunker_cells_for(p_alive int)
returns int
language sql
immutable
set search_path to 'pg_catalog', 'public'
as $function$
  select case
    when p_alive >= 7 then 12
    when p_alive >= 4 then 9
    when p_alive = 3 then 6
    else 4
  end;
$function$;

-- -----------------------------------------------------------------------------
-- Interne : révélation de la manche courante (ligne verrouillée par l'appelant).
-- -----------------------------------------------------------------------------
create or replace function public.bunker__reveal(p_lobby_id uuid)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_row public.game_sessions;
  v_bk jsonb;
  v_run text;
  v_round int;
  v_cells int;
  v_count int;
  v_present text[];
  v_alive_map jsonb;
  v_hid jsonb := '{}'::jsonb;
  v_aims jsonb := '{}'::jsonb;
  v_victims jsonb := '[]'::jsonb;
  v_gains jsonb := '{}'::jsonb;
  v_uid text;
  v_s text;
  v_hide int;
  v_aim int;
  v_is_alive boolean;
  v_hits int;
  v_pts int;
  v_alive_after int := 0;
  v_over boolean;
  v_last jsonb;
  v_history jsonb;
begin
  select * into v_row from public.game_sessions where lobby_id = p_lobby_id for update;
  v_bk := coalesce(v_row.state -> 'bunker', '{}'::jsonb);
  if coalesce(v_bk ->> 'phase', '') <> 'pick' then
    return v_row;
  end if;
  v_run := coalesce(v_bk ->> 'runId', '');
  v_round := coalesce((v_bk ->> 'roundIdx')::int, 0);
  v_cells := greatest(coalesce((v_bk ->> 'cells')::int, 4), 1);
  v_count := coalesce((v_bk ->> 'roundCount')::int, 0);
  v_present := public.holdup_present_uids(p_lobby_id, v_bk);
  v_alive_map := case when jsonb_typeof(v_bk -> 'alive') = 'object'
    then v_bk -> 'alive' else '{}'::jsonb end;

  -- 1. Cachettes et cibles (au hasard pour les vivants sans choix).
  foreach v_uid in array v_present
  loop
    v_is_alive := coalesce((v_alive_map ->> v_uid)::boolean, true);
    select p.hide, p.aim into v_hide, v_aim
    from public.bunker_private p
    where p.lobby_id = p_lobby_id and p.run_id = v_run
      and p.round_idx = v_round and p.user_id::text = v_uid;
    if not found then
      v_hide := null;
      v_aim := null;
    end if;
    if v_is_alive then
      if v_hide is null or v_hide < 0 or v_hide >= v_cells then
        v_hide := floor(random() * v_cells)::int;
      end if;
      v_hid := v_hid || jsonb_build_object(v_uid, v_hide);
    end if;
    if v_aim is not null and v_aim >= 0 and v_aim < v_cells
       and (not v_is_alive or v_aim <> v_hide) then
      v_aims := v_aims || jsonb_build_object(v_uid, v_aim);
    else
      v_aims := v_aims || jsonb_build_object(v_uid, null);
    end if;
  end loop;

  -- 2. Victimes : vivant dont la case est visée par un autre joueur.
  for v_uid in select jsonb_object_keys(v_hid)
  loop
    if exists (
      select 1 from jsonb_each(v_aims) a
      where a.key <> v_uid
        and jsonb_typeof(a.value) = 'number'
        and (a.value #>> '{}')::int = (v_hid ->> v_uid)::int
    ) then
      v_victims := v_victims || to_jsonb(v_uid);
    end if;
  end loop;

  -- 3. Points de chaque joueur présent.
  foreach v_s in array v_present
  loop
    v_is_alive := v_hid ? v_s;
    v_hits := 0;
    if jsonb_typeof(v_aims -> v_s) = 'number' then
      select count(*) into v_hits
      from jsonb_array_elements_text(v_victims) v
      where v <> v_s and (v_hid ->> v)::int = (v_aims ->> v_s)::int;
    end if;
    v_pts := v_hits * (case when v_is_alive then 15 else 10 end)
      + (case when v_is_alive and not (v_victims ? v_s) then 10 else 0 end);
    v_gains := v_gains || jsonb_build_object(v_s, v_pts);
    if v_is_alive and not (v_victims ? v_s) then
      v_alive_after := v_alive_after + 1;
    end if;
  end loop;

  -- 4. Vivants / fantômes pour la suite.
  for v_uid in select jsonb_array_elements_text(v_victims)
  loop
    v_alive_map := v_alive_map || jsonb_build_object(v_uid, false);
  end loop;

  v_over := (v_round + 1) >= v_count or v_alive_after <= 1;
  v_last := jsonb_build_object(
    'roundIdx', v_round,
    'cells', v_cells,
    'hid', v_hid,
    'aims', v_aims,
    'victims', v_victims,
    'gains', v_gains,
    'aliveAfter', v_alive_after
  );
  v_history := case when jsonb_typeof(v_bk -> 'history') = 'array'
    then v_bk -> 'history' else '[]'::jsonb end;
  v_history := v_history || jsonb_build_array(
    jsonb_build_object('roundIdx', v_round, 'victims', v_victims, 'gains', v_gains)
  );

  v_bk := v_bk || jsonb_build_object(
    'phase', 'reveal',
    'alive', v_alive_map,
    'matchScores', public.drawit_add_score_deltas(v_bk -> 'matchScores', v_gains),
    'lastRound', v_last,
    'history', v_history,
    'finished', v_over,
    'roundScored', true,
    'nextCells', public.bunker_cells_for(v_alive_after)
  );

  update public.game_sessions gs
  set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{bunker}', v_bk, true)
  where gs.lobby_id = p_lobby_id
  returning * into v_row;
  return v_row;
end;
$function$;

create or replace function public.bunker__locked_row(p_lobby_id uuid, p_run_id text, p_round_idx int)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_row public.game_sessions;
  v_bk jsonb;
begin
  select * into v_row from public.game_sessions where lobby_id = p_lobby_id for update;
  if not found or v_row.game_id is distinct from 'bunker' then
    raise exception 'BUNKER_WRONG_GAME';
  end if;
  v_bk := coalesce(v_row.state -> 'bunker', '{}'::jsonb);
  if coalesce(v_bk ->> 'runId', '') <> coalesce(p_run_id, '')
     or coalesce((v_bk ->> 'roundIdx')::int, -1) <> p_round_idx then
    raise exception 'BUNKER_STALE';
  end if;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- Choix secret : cachette (vivants) + cible (tout le monde, facultative).
-- -----------------------------------------------------------------------------
create or replace function public.bunker_submit_pick(
  p_lobby_id uuid,
  p_run_id text,
  p_round_idx int,
  p_hide int,
  p_aim int
)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_uid uuid := public.assert_lobby_member(p_lobby_id);
  v_row public.game_sessions;
  v_bk jsonb;
  v_cells int;
  v_alive boolean;
  v_done jsonb;
  v_present text[];
begin
  v_row := public.bunker__locked_row(p_lobby_id, p_run_id, p_round_idx);
  v_bk := coalesce(v_row.state -> 'bunker', '{}'::jsonb);
  if coalesce(v_bk ->> 'phase', '') <> 'pick' then
    return v_row;
  end if;
  v_present := public.holdup_present_uids(p_lobby_id, v_bk);
  if not (v_uid::text = any (v_present)) then
    raise exception 'BUNKER_NOT_PLAYER';
  end if;
  v_done := case when jsonb_typeof(v_bk -> 'done') = 'object'
    then v_bk -> 'done' else '{}'::jsonb end;
  if v_done ? v_uid::text then
    return v_row;
  end if;

  v_cells := greatest(coalesce((v_bk ->> 'cells')::int, 4), 1);
  v_alive := coalesce((v_bk #>> array['alive', v_uid::text])::boolean, true);
  if v_alive then
    if p_hide is null or p_hide < 0 or p_hide >= v_cells then
      raise exception 'BUNKER_BAD_HIDE';
    end if;
  elsif p_hide is not null then
    raise exception 'BUNKER_GHOST_HIDE';
  end if;
  if p_aim is not null and (p_aim < 0 or p_aim >= v_cells or (v_alive and p_aim = p_hide)) then
    raise exception 'BUNKER_BAD_AIM';
  end if;

  insert into public.bunker_private (lobby_id, run_id, round_idx, user_id, hide, aim)
  values (p_lobby_id, p_run_id, p_round_idx, v_uid, case when v_alive then p_hide end, p_aim)
  on conflict (lobby_id, run_id, round_idx, user_id) do nothing;

  v_done := v_done || jsonb_build_object(v_uid::text, true);
  v_bk := v_bk || jsonb_build_object('done', v_done);
  update public.game_sessions gs
  set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{bunker}', v_bk, true)
  where gs.lobby_id = p_lobby_id
  returning * into v_row;

  if not exists (select 1 from unnest(v_present) u where not (v_done ? u)) then
    return public.bunker__reveal(p_lobby_id);
  end if;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- N'importe quel joueur : révéler (tout le monde a choisi, ou délai dépassé).
-- -----------------------------------------------------------------------------
create or replace function public.bunker_reveal_round(
  p_lobby_id uuid,
  p_run_id text,
  p_round_idx int
)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_row public.game_sessions;
  v_bk jsonb;
  v_done jsonb;
  v_start timestamptz;
begin
  perform public.assert_lobby_member(p_lobby_id);
  v_row := public.bunker__locked_row(p_lobby_id, p_run_id, p_round_idx);
  v_bk := coalesce(v_row.state -> 'bunker', '{}'::jsonb);
  if coalesce(v_bk ->> 'phase', '') <> 'pick' then
    return v_row;
  end if;
  v_done := case when jsonb_typeof(v_bk -> 'done') = 'object'
    then v_bk -> 'done' else '{}'::jsonb end;
  v_start := nullif(v_bk ->> 'roundStartAt', '')::timestamptz;
  if (v_start is not null and clock_timestamp() >= v_start + interval '18 seconds')
     or not exists (
       select 1 from unnest(public.holdup_present_uids(p_lobby_id, v_bk)) u
       where not (v_done ? u)
     )
  then
    return public.bunker__reveal(p_lobby_id);
  end if;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- Hôte (ou hôte de secours) : ouvrir la manche p_round_idx (0 = première).
-- -----------------------------------------------------------------------------
create or replace function public.bunker_start_round(
  p_lobby_id uuid,
  p_run_id text,
  p_round_idx int
)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_row public.game_sessions;
  v_bk jsonb;
  v_phase text;
  v_cur int;
  v_alive_map jsonb;
  v_alive_count int;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise.';
  end if;
  if not (public.is_lobby_host(p_lobby_id) or public.is_acting_host(p_lobby_id)) then
    raise exception 'Action réservée à l''hôte ou à l''acting host.';
  end if;
  select * into v_row from public.game_sessions where lobby_id = p_lobby_id for update;
  if not found or v_row.game_id is distinct from 'bunker' then
    raise exception 'BUNKER_WRONG_GAME';
  end if;
  v_bk := coalesce(v_row.state -> 'bunker', '{}'::jsonb);
  if coalesce(v_bk ->> 'runId', '') <> coalesce(p_run_id, '') then
    raise exception 'BUNKER_STALE';
  end if;
  v_phase := coalesce(v_bk ->> 'phase', '');
  v_cur := coalesce((v_bk ->> 'roundIdx')::int, -1);

  if v_cur = p_round_idx and v_phase = 'pick' then
    return v_row;
  end if;
  if not (
    (p_round_idx = 0 and v_phase = 'start')
    or (
      v_phase = 'reveal'
      and p_round_idx = v_cur + 1
      and coalesce((v_bk ->> 'finished')::boolean, false) is not true
    )
  ) then
    raise exception 'BUNKER_STALE';
  end if;

  v_alive_map := case when jsonb_typeof(v_bk -> 'alive') = 'object'
    then v_bk -> 'alive' else '{}'::jsonb end;
  select count(*) into v_alive_count
  from unnest(public.holdup_present_uids(p_lobby_id, v_bk)) u
  where coalesce((v_alive_map ->> u)::boolean, true);

  v_bk := v_bk || jsonb_build_object(
    'phase', 'pick',
    'roundIdx', p_round_idx,
    'cells', public.bunker_cells_for(v_alive_count),
    'roundStartAt', to_jsonb(clock_timestamp()),
    'done', '{}'::jsonb,
    'roundScored', false
  );
  update public.game_sessions gs
  set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{bunker}', v_bk, true)
  where gs.lobby_id = p_lobby_id
  returning * into v_row;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- Fin de partie : crédite la soirée une seule fois par partie (runId).
-- -----------------------------------------------------------------------------
create or replace function public.bunker_finalize_scores(p_lobby_id uuid)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_row public.game_sessions;
  v_state jsonb;
  v_bk jsonb;
  v_run text;
  v_match jsonb;
  v_scores jsonb;
  v_game_scores jsonb;
  v_recorded jsonb;
  v_order jsonb;
  v_stats jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise.';
  end if;
  if not (public.is_lobby_host(p_lobby_id) or public.is_acting_host(p_lobby_id)) then
    raise exception 'Action réservée à l''hôte ou à l''acting host.';
  end if;

  select * into v_row from public.game_sessions where lobby_id = p_lobby_id for update;
  if not found or v_row.game_id is distinct from 'bunker' then
    raise exception 'BUNKER_WRONG_GAME';
  end if;
  v_state := coalesce(v_row.state, '{}'::jsonb);
  v_bk := coalesce(v_state -> 'bunker', '{}'::jsonb);
  v_run := coalesce(v_bk ->> 'runId', '');
  if v_run = ''
     or coalesce(v_bk ->> 'phase', '') <> 'reveal'
     or coalesce((v_bk ->> 'finished')::boolean, false) is not true
     or coalesce((v_bk ->> 'roundScored')::boolean, false) is not true
  then
    raise exception 'BUNKER_NOT_COMPLETE';
  end if;
  if coalesce(v_bk ->> 'scoresCommittedRunId', '') = v_run then
    return v_row;
  end if;

  v_match := coalesce(v_bk -> 'matchScores', '{}'::jsonb);
  v_scores := public.drawit_add_score_deltas(v_state -> 'scores', v_match);
  v_game_scores := coalesce(v_state -> 'gameScores', '{}'::jsonb);
  if jsonb_typeof(v_game_scores) <> 'object' then
    v_game_scores := '{}'::jsonb;
  end if;
  v_game_scores := jsonb_set(
    v_game_scores, '{bunker}',
    public.drawit_add_score_deltas(v_game_scores -> 'bunker', v_match), true
  );
  v_recorded := coalesce(v_state -> 'eveningGamesRecorded', '{}'::jsonb);
  if jsonb_typeof(v_recorded) <> 'object' then
    v_recorded := '{}'::jsonb;
  end if;
  v_stats := coalesce(v_state -> 'stats', '{}'::jsonb);
  if jsonb_typeof(v_stats) <> 'object' then
    v_stats := '{}'::jsonb;
  end if;
  if coalesce((v_recorded ->> 'bunker')::boolean, false) is not true then
    v_stats := v_stats || jsonb_build_object(
      'bunkersPlayed', coalesce((v_stats ->> 'bunkersPlayed')::int, 0) + 1
    );
  end if;
  v_recorded := v_recorded || jsonb_build_object('bunker', true);
  v_order := coalesce(v_state -> 'gameScoreOrder', '[]'::jsonb);
  if jsonb_typeof(v_order) <> 'array' then
    v_order := '[]'::jsonb;
  end if;
  if not v_order @> '["bunker"]'::jsonb then
    v_order := v_order || '["bunker"]'::jsonb;
  end if;

  v_bk := v_bk || jsonb_build_object('scoresCommittedRunId', v_run);
  v_state := jsonb_set(v_state, '{bunker}', v_bk, true)
    || jsonb_build_object(
      'scores', v_scores,
      'gameScores', v_game_scores,
      'eveningGamesRecorded', v_recorded,
      'gameScoreOrder', v_order,
      'stats', v_stats
    );

  update public.game_sessions set state = v_state
  where lobby_id = p_lobby_id
  returning * into v_row;
  return v_row;
end;
$function$;

revoke all on function public.bunker__reveal(uuid) from public, anon, authenticated;
revoke all on function public.bunker__locked_row(uuid, text, int) from public, anon, authenticated;

revoke all on function public.bunker_submit_pick(uuid, text, int, int, int) from public, anon;
revoke all on function public.bunker_reveal_round(uuid, text, int) from public, anon;
revoke all on function public.bunker_start_round(uuid, text, int) from public, anon;
revoke all on function public.bunker_finalize_scores(uuid) from public, anon;

grant execute on function public.bunker_submit_pick(uuid, text, int, int, int) to authenticated;
grant execute on function public.bunker_reveal_round(uuid, text, int) to authenticated;
grant execute on function public.bunker_start_round(uuid, text, int) to authenticated;
grant execute on function public.bunker_finalize_scores(uuid) to authenticated;

notify pgrst, 'reload schema';
