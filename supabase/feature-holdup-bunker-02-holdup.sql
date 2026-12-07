-- =============================================================================
-- FEATURE-HOLDUP-BUNKER-02 — Hold Up : manches arbitrées par le serveur
-- =============================================================================
-- Prérequis : feature-holdup-bunker-01-sessions.sql (clé d'état holdUp).
--
-- Le moment de l'explosion (bomb_ms) n'est JAMAIS dans game_sessions : il vit
-- dans holdup_private (RLS activée, aucune policy → illisible par les clients)
-- et n'est révélé dans state.holdUp.lastRound qu'une fois la manche finie.
--
-- État public state.holdUp (écrit par ces RPC) :
--   phase        'hold' (on attend que tout le monde pose le doigt)
--                'run'  (runStartAt fixé : décompte 3-2-1 puis compteur)
--                'done' (manche résolue, lastRound rempli)
--   holds        { uid: true }       doigts posés pendant 'hold'
--   holders      [uid]               joueurs engagés dans la manche
--   runStartAt   horodatage serveur du départ du compteur (fin du 3-2-1)
--   released     { uid: { pts, ms } } encaissements réussis
--   matchScores  { uid: points }     cumul de la partie
--   lastRound / history / roundScored / scoresCommittedRunId
--
-- Barème (×0,3 du prototype) : pot(s) = max(1, floor(0,3·(s + 0,24·s²))), s > 0.
-- Bombe : tirée uniformément en POINTS dans [1, 30[, convertie en ms.
-- Tolérance réseau : 500 ms (claim borné à [écoulé − 500, écoulé]).
--
-- Aucune donnée existante modifiée. Retour arrière :
-- supabase/tests/feature-holdup-bunker-rollback.sql
-- =============================================================================

create table if not exists public.holdup_private (
  lobby_id uuid not null references public.lobbies(id) on delete cascade,
  run_id text not null,
  round_idx int not null,
  bomb_ms int not null,
  run_start_at timestamptz not null,
  boom_uids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (lobby_id, run_id, round_idx)
);

alter table public.holdup_private enable row level security;
revoke all on table public.holdup_private from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Barème : points affichés après p_ms millisecondes de compteur.
-- -----------------------------------------------------------------------------
create or replace function public.holdup_pot(p_ms int)
returns int
language sql
immutable
set search_path to 'pg_catalog', 'public'
as $function$
  select case
    when p_ms is null or p_ms <= 0 then 0
    else greatest(
      1,
      floor(0.3 * ((p_ms / 1000.0) + 0.24 * (p_ms / 1000.0) * (p_ms / 1000.0)))::int
    )
  end;
$function$;

-- Joueurs attendus : participants du lancement encore membres du salon.
create or replace function public.holdup_present_uids(p_lobby_id uuid, p_hu jsonb)
returns text[]
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
  select coalesce(array_agg(distinct p ->> 'userId'), array[]::text[])
  from jsonb_array_elements(
    case when jsonb_typeof(p_hu -> 'participants') = 'array'
      then p_hu -> 'participants' else '[]'::jsonb end
  ) as p
  where coalesce(p ->> 'userId', '') <> ''
    and exists (
      select 1 from public.lobby_members m
      where m.lobby_id = p_lobby_id
        and m.user_id::text = p ->> 'userId'
    );
$function$;

-- -----------------------------------------------------------------------------
-- Interne : arme la manche (tire la bombe, fixe le départ). Ligne verrouillée.
-- -----------------------------------------------------------------------------
create or replace function public.holdup__arm(p_row public.game_sessions, p_holders text[])
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_hu jsonb := coalesce(p_row.state -> 'holdUp', '{}'::jsonb);
  v_run text := coalesce(v_hu ->> 'runId', '');
  v_round int := coalesce((v_hu ->> 'roundIdx')::int, 0);
  v_points numeric := 1 + random() * 29;
  v_bomb_ms int;
  v_start timestamptz := clock_timestamp() + interval '2100 milliseconds';
  v_row public.game_sessions;
begin
  v_bomb_ms := ceil(1000 * (sqrt(1 + 0.96 * v_points / 0.3) - 1) / 0.48)::int;

  insert into public.holdup_private (lobby_id, run_id, round_idx, bomb_ms, run_start_at, boom_uids)
  values (p_row.lobby_id, v_run, v_round, v_bomb_ms, v_start, '[]'::jsonb)
  on conflict (lobby_id, run_id, round_idx) do update
    set bomb_ms = excluded.bomb_ms,
        run_start_at = excluded.run_start_at,
        boom_uids = '[]'::jsonb,
        created_at = now();

  v_hu := v_hu || jsonb_build_object(
    'phase', 'run',
    'holders', to_jsonb(p_holders),
    'runStartAt', to_jsonb(v_start),
    'released', '{}'::jsonb
  );

  update public.game_sessions gs
  set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{holdUp}', v_hu, true)
  where gs.lobby_id = p_row.lobby_id
  returning * into v_row;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- Interne : résout la manche (explosion ou tout le monde a lâché).
-- -----------------------------------------------------------------------------
create or replace function public.holdup__resolve(p_lobby_id uuid)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_row public.game_sessions;
  v_state jsonb;
  v_hu jsonb;
  v_run text;
  v_round int;
  v_priv public.holdup_private;
  v_present text[];
  v_holder text;
  v_released jsonb;
  v_gains jsonb := '{}'::jsonb;
  v_exploded jsonb := '[]'::jsonb;
  v_pts int;
  v_match jsonb;
  v_history jsonb;
  v_last jsonb;
begin
  select * into v_row from public.game_sessions where lobby_id = p_lobby_id for update;
  v_state := coalesce(v_row.state, '{}'::jsonb);
  v_hu := coalesce(v_state -> 'holdUp', '{}'::jsonb);
  if coalesce(v_hu ->> 'phase', '') <> 'run' then
    return v_row;
  end if;
  v_run := coalesce(v_hu ->> 'runId', '');
  v_round := coalesce((v_hu ->> 'roundIdx')::int, 0);

  select * into v_priv from public.holdup_private
  where lobby_id = p_lobby_id and run_id = v_run and round_idx = v_round;
  if not found then
    return v_row;
  end if;

  v_present := public.holdup_present_uids(p_lobby_id, v_hu);
  v_released := coalesce(v_hu -> 'released', '{}'::jsonb);

  for v_holder in
    select jsonb_array_elements_text(coalesce(v_hu -> 'holders', '[]'::jsonb))
  loop
    if v_released ? v_holder then
      v_pts := coalesce((v_released #>> array[v_holder, 'pts'])::int, 0);
      v_gains := v_gains || jsonb_build_object(v_holder, v_pts);
    elsif v_holder = any (v_present) then
      v_gains := v_gains || jsonb_build_object(v_holder, 0);
      v_exploded := v_exploded || to_jsonb(v_holder);
    end if;
  end loop;

  v_match := public.drawit_add_score_deltas(v_hu -> 'matchScores', v_gains);
  v_last := jsonb_build_object(
    'roundIdx', v_round,
    'boomPts', public.holdup_pot(v_priv.bomb_ms),
    'bombMs', v_priv.bomb_ms,
    'gains', v_gains,
    'exploded', v_exploded
  );
  v_history := case when jsonb_typeof(v_hu -> 'history') = 'array'
    then v_hu -> 'history' else '[]'::jsonb end;
  v_history := v_history || jsonb_build_array(v_last);

  v_hu := v_hu || jsonb_build_object(
    'phase', 'done',
    'roundScored', true,
    'matchScores', v_match,
    'lastRound', v_last,
    'history', v_history,
    'holds', '{}'::jsonb
  );

  update public.game_sessions gs
  set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{holdUp}', v_hu, true)
  where gs.lobby_id = p_lobby_id
  returning * into v_row;
  return v_row;
end;
$function$;

-- Contrôle commun : session Hold Up, partie et manche attendues.
create or replace function public.holdup__locked_row(p_lobby_id uuid, p_run_id text, p_round_idx int)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_row public.game_sessions;
  v_hu jsonb;
begin
  select * into v_row from public.game_sessions where lobby_id = p_lobby_id for update;
  if not found or v_row.game_id is distinct from 'holdup' then
    raise exception 'HOLDUP_WRONG_GAME';
  end if;
  v_hu := coalesce(v_row.state -> 'holdUp', '{}'::jsonb);
  if coalesce(v_hu ->> 'runId', '') <> coalesce(p_run_id, '')
     or coalesce((v_hu ->> 'roundIdx')::int, -1) <> p_round_idx then
    raise exception 'HOLDUP_STALE';
  end if;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- Poser / lever le doigt avant le départ du compteur.
-- -----------------------------------------------------------------------------
create or replace function public.holdup_set_hold(
  p_lobby_id uuid,
  p_run_id text,
  p_round_idx int,
  p_hold boolean
)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_uid text := public.assert_lobby_member(p_lobby_id)::text;
  v_row public.game_sessions;
  v_hu jsonb;
  v_phase text;
  v_holds jsonb;
  v_present text[];
  v_holders text[];
begin
  v_row := public.holdup__locked_row(p_lobby_id, p_run_id, p_round_idx);
  v_hu := coalesce(v_row.state -> 'holdUp', '{}'::jsonb);
  v_present := public.holdup_present_uids(p_lobby_id, v_hu);
  if not (v_uid = any (v_present)) then
    raise exception 'HOLDUP_NOT_PLAYER';
  end if;
  v_phase := coalesce(v_hu ->> 'phase', '');
  v_holds := case when jsonb_typeof(v_hu -> 'holds') = 'object'
    then v_hu -> 'holds' else '{}'::jsonb end;

  if v_phase = 'hold' then
    if coalesce(p_hold, false) then
      v_holds := v_holds || jsonb_build_object(v_uid, true);
    else
      v_holds := v_holds - v_uid;
    end if;
    v_hu := v_hu || jsonb_build_object('holds', v_holds);
    update public.game_sessions gs
    set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{holdUp}', v_hu, true)
    where gs.lobby_id = p_lobby_id
    returning * into v_row;

    if coalesce(p_hold, false) and not exists (
      select 1 from unnest(v_present) u where not (v_holds ? u)
    ) then
      select array_agg(u order by u) into v_holders from unnest(v_present) u;
      v_row := public.holdup__arm(v_row, v_holders);
    end if;
    return v_row;
  end if;

  -- Doigt levé pendant le 3-2-1 : on annule le départ, retour à l'attente.
  if v_phase = 'run'
     and not coalesce(p_hold, false)
     and clock_timestamp() < (v_hu ->> 'runStartAt')::timestamptz
     and v_hu -> 'holders' ? v_uid
  then
    delete from public.holdup_private
    where lobby_id = p_lobby_id and run_id = p_run_id and round_idx = p_round_idx;
    v_hu := v_hu || jsonb_build_object(
      'phase', 'hold',
      'holds', (v_holds - v_uid),
      'holders', '[]'::jsonb,
      'runStartAt', null,
      'released', '{}'::jsonb
    );
    update public.game_sessions gs
    set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{holdUp}', v_hu, true)
    where gs.lobby_id = p_lobby_id
    returning * into v_row;
  end if;

  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- Hôte (ou hôte de secours) : lancer avec les doigts déjà posés.
-- -----------------------------------------------------------------------------
create or replace function public.holdup_force_start(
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
  v_hu jsonb;
  v_holds jsonb;
  v_holders text[];
begin
  if auth.uid() is null then
    raise exception 'Authentification requise.';
  end if;
  if not (public.is_lobby_host(p_lobby_id) or public.is_acting_host(p_lobby_id)) then
    raise exception 'Action réservée à l''hôte ou à l''acting host.';
  end if;
  v_row := public.holdup__locked_row(p_lobby_id, p_run_id, p_round_idx);
  v_hu := coalesce(v_row.state -> 'holdUp', '{}'::jsonb);
  if coalesce(v_hu ->> 'phase', '') <> 'hold' then
    return v_row;
  end if;
  v_holds := case when jsonb_typeof(v_hu -> 'holds') = 'object'
    then v_hu -> 'holds' else '{}'::jsonb end;
  select array_agg(u order by u) into v_holders
  from unnest(public.holdup_present_uids(p_lobby_id, v_hu)) u
  where v_holds ? u;
  if v_holders is null or cardinality(v_holders) = 0 then
    raise exception 'HOLDUP_NO_HOLDER';
  end if;
  return public.holdup__arm(v_row, v_holders);
end;
$function$;

-- -----------------------------------------------------------------------------
-- Lever le doigt pendant le compteur = encaisser (si la bombe n'a pas sauté).
-- p_claim_ms : temps de compteur vu par le joueur au moment du lâcher.
-- -----------------------------------------------------------------------------
create or replace function public.holdup_release(
  p_lobby_id uuid,
  p_run_id text,
  p_round_idx int,
  p_claim_ms int
)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_uid text := public.assert_lobby_member(p_lobby_id)::text;
  v_row public.game_sessions;
  v_hu jsonb;
  v_priv public.holdup_private;
  v_elapsed int;
  v_claim int;
  v_released jsonb;
  v_booms jsonb;
  v_present text[];
  v_tol constant int := 500;
begin
  v_row := public.holdup__locked_row(p_lobby_id, p_run_id, p_round_idx);
  v_hu := coalesce(v_row.state -> 'holdUp', '{}'::jsonb);
  if coalesce(v_hu ->> 'phase', '') <> 'run' then
    return v_row;
  end if;
  if not (coalesce(v_hu -> 'holders', '[]'::jsonb) ? v_uid) then
    return v_row;
  end if;

  select * into v_priv from public.holdup_private
  where lobby_id = p_lobby_id and run_id = p_run_id and round_idx = p_round_idx
  for update;
  if not found then
    return v_row;
  end if;

  v_released := coalesce(v_hu -> 'released', '{}'::jsonb);
  if v_released ? v_uid or v_priv.boom_uids ? v_uid then
    return v_row;
  end if;

  v_elapsed := floor(extract(epoch from (clock_timestamp() - v_priv.run_start_at)) * 1000)::int;
  if v_elapsed <= 0 then
    -- Encore dans le 3-2-1 : équivaut à lever le doigt avant le départ.
    return public.holdup_set_hold(p_lobby_id, p_run_id, p_round_idx, false);
  end if;

  v_claim := least(greatest(coalesce(p_claim_ms, v_elapsed), v_elapsed - v_tol, 0), v_elapsed);

  if v_claim >= v_priv.bomb_ms then
    v_booms := v_priv.boom_uids || to_jsonb(v_uid);
    update public.holdup_private
    set boom_uids = v_booms
    where lobby_id = p_lobby_id and run_id = p_run_id and round_idx = p_round_idx;
  else
    v_booms := v_priv.boom_uids;
    v_released := v_released || jsonb_build_object(
      v_uid,
      jsonb_build_object('pts', public.holdup_pot(v_claim), 'ms', v_claim)
    );
    v_hu := v_hu || jsonb_build_object('released', v_released);
    update public.game_sessions gs
    set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{holdUp}', v_hu, true)
    where gs.lobby_id = p_lobby_id
    returning * into v_row;
  end if;

  v_present := public.holdup_present_uids(p_lobby_id, v_hu);
  if v_elapsed >= v_priv.bomb_ms + v_tol
     or not exists (
       select 1
       from jsonb_array_elements_text(coalesce(v_hu -> 'holders', '[]'::jsonb)) h
       where h = any (v_present)
         and not (v_released ? h)
         and not (v_booms ? h)
     )
  then
    return public.holdup__resolve(p_lobby_id);
  end if;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- N'importe quel joueur : demande la résolution (sans effet si trop tôt).
-- -----------------------------------------------------------------------------
create or replace function public.holdup_resolve_round(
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
  v_hu jsonb;
  v_priv public.holdup_private;
  v_elapsed int;
  v_present text[];
  v_released jsonb;
begin
  perform public.assert_lobby_member(p_lobby_id);
  v_row := public.holdup__locked_row(p_lobby_id, p_run_id, p_round_idx);
  v_hu := coalesce(v_row.state -> 'holdUp', '{}'::jsonb);
  if coalesce(v_hu ->> 'phase', '') <> 'run' then
    return v_row;
  end if;
  select * into v_priv from public.holdup_private
  where lobby_id = p_lobby_id and run_id = p_run_id and round_idx = p_round_idx;
  if not found then
    return v_row;
  end if;
  v_elapsed := floor(extract(epoch from (clock_timestamp() - v_priv.run_start_at)) * 1000)::int;
  v_present := public.holdup_present_uids(p_lobby_id, v_hu);
  v_released := coalesce(v_hu -> 'released', '{}'::jsonb);
  if v_elapsed >= v_priv.bomb_ms + 500
     or not exists (
       select 1
       from jsonb_array_elements_text(coalesce(v_hu -> 'holders', '[]'::jsonb)) h
       where h = any (v_present)
         and not (v_released ? h)
         and not (v_priv.boom_uids ? h)
     )
  then
    return public.holdup__resolve(p_lobby_id);
  end if;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- Hôte (ou hôte de secours) : manche suivante.
-- -----------------------------------------------------------------------------
create or replace function public.holdup_start_round(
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
  v_hu jsonb;
  v_cur int;
  v_count int;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise.';
  end if;
  if not (public.is_lobby_host(p_lobby_id) or public.is_acting_host(p_lobby_id)) then
    raise exception 'Action réservée à l''hôte ou à l''acting host.';
  end if;
  select * into v_row from public.game_sessions where lobby_id = p_lobby_id for update;
  if not found or v_row.game_id is distinct from 'holdup' then
    raise exception 'HOLDUP_WRONG_GAME';
  end if;
  v_hu := coalesce(v_row.state -> 'holdUp', '{}'::jsonb);
  if coalesce(v_hu ->> 'runId', '') <> coalesce(p_run_id, '') then
    raise exception 'HOLDUP_STALE';
  end if;
  v_cur := coalesce((v_hu ->> 'roundIdx')::int, 0);
  v_count := coalesce((v_hu ->> 'roundCount')::int, 0);
  if v_cur = p_round_idx then
    return v_row;
  end if;
  if p_round_idx <> v_cur + 1
     or p_round_idx >= v_count
     or coalesce(v_hu ->> 'phase', '') <> 'done' then
    raise exception 'HOLDUP_STALE';
  end if;

  v_hu := v_hu || jsonb_build_object(
    'phase', 'hold',
    'roundIdx', p_round_idx,
    'holds', '{}'::jsonb,
    'holders', '[]'::jsonb,
    'released', '{}'::jsonb,
    'runStartAt', null,
    'roundScored', false
  );
  update public.game_sessions gs
  set state = jsonb_set(coalesce(gs.state, '{}'::jsonb), '{holdUp}', v_hu, true)
  where gs.lobby_id = p_lobby_id
  returning * into v_row;
  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- Fin de partie : crédite la soirée une seule fois par partie (runId).
-- -----------------------------------------------------------------------------
create or replace function public.holdup_finalize_scores(p_lobby_id uuid)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_row public.game_sessions;
  v_state jsonb;
  v_hu jsonb;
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
  if not found or v_row.game_id is distinct from 'holdup' then
    raise exception 'HOLDUP_WRONG_GAME';
  end if;
  v_state := coalesce(v_row.state, '{}'::jsonb);
  v_hu := coalesce(v_state -> 'holdUp', '{}'::jsonb);
  v_run := coalesce(v_hu ->> 'runId', '');
  if v_run = ''
     or coalesce(v_hu ->> 'phase', '') <> 'done'
     or coalesce((v_hu ->> 'roundIdx')::int, -1) <> coalesce((v_hu ->> 'roundCount')::int, 0) - 1
     or coalesce((v_hu ->> 'roundScored')::boolean, false) is not true
  then
    raise exception 'HOLDUP_NOT_COMPLETE';
  end if;
  if coalesce(v_hu ->> 'scoresCommittedRunId', '') = v_run then
    return v_row;
  end if;

  v_match := coalesce(v_hu -> 'matchScores', '{}'::jsonb);
  v_scores := public.drawit_add_score_deltas(v_state -> 'scores', v_match);
  v_game_scores := coalesce(v_state -> 'gameScores', '{}'::jsonb);
  if jsonb_typeof(v_game_scores) <> 'object' then
    v_game_scores := '{}'::jsonb;
  end if;
  v_game_scores := jsonb_set(
    v_game_scores, '{holdup}',
    public.drawit_add_score_deltas(v_game_scores -> 'holdup', v_match), true
  );
  v_recorded := coalesce(v_state -> 'eveningGamesRecorded', '{}'::jsonb);
  if jsonb_typeof(v_recorded) <> 'object' then
    v_recorded := '{}'::jsonb;
  end if;
  v_stats := coalesce(v_state -> 'stats', '{}'::jsonb);
  if jsonb_typeof(v_stats) <> 'object' then
    v_stats := '{}'::jsonb;
  end if;
  if coalesce((v_recorded ->> 'holdup')::boolean, false) is not true then
    v_stats := v_stats || jsonb_build_object(
      'holdUpsPlayed', coalesce((v_stats ->> 'holdUpsPlayed')::int, 0) + 1
    );
  end if;
  v_recorded := v_recorded || jsonb_build_object('holdup', true);
  v_order := coalesce(v_state -> 'gameScoreOrder', '[]'::jsonb);
  if jsonb_typeof(v_order) <> 'array' then
    v_order := '[]'::jsonb;
  end if;
  if not v_order @> '["holdup"]'::jsonb then
    v_order := v_order || '["holdup"]'::jsonb;
  end if;

  v_hu := v_hu || jsonb_build_object('scoresCommittedRunId', v_run);
  v_state := jsonb_set(v_state, '{holdUp}', v_hu, true)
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

-- Droits : RPC publiques pour les joueurs connectés, internes fermées.
revoke all on function public.holdup__arm(public.game_sessions, text[]) from public, anon, authenticated;
revoke all on function public.holdup__resolve(uuid) from public, anon, authenticated;
revoke all on function public.holdup__locked_row(uuid, text, int) from public, anon, authenticated;
revoke all on function public.holdup_present_uids(uuid, jsonb) from public, anon, authenticated;

revoke all on function public.holdup_set_hold(uuid, text, int, boolean) from public, anon;
revoke all on function public.holdup_force_start(uuid, text, int) from public, anon;
revoke all on function public.holdup_release(uuid, text, int, int) from public, anon;
revoke all on function public.holdup_resolve_round(uuid, text, int) from public, anon;
revoke all on function public.holdup_start_round(uuid, text, int) from public, anon;
revoke all on function public.holdup_finalize_scores(uuid) from public, anon;

grant execute on function public.holdup_set_hold(uuid, text, int, boolean) to authenticated;
grant execute on function public.holdup_force_start(uuid, text, int) to authenticated;
grant execute on function public.holdup_release(uuid, text, int, int) to authenticated;
grant execute on function public.holdup_resolve_round(uuid, text, int) to authenticated;
grant execute on function public.holdup_start_round(uuid, text, int) to authenticated;
grant execute on function public.holdup_finalize_scores(uuid) to authenticated;

notify pgrst, 'reload schema';
