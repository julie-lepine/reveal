-- =============================================================================
-- FEATURE-HOLDUP-BUNKER-01 — Hold Up + Bunker : branchement game_sessions
-- =============================================================================
-- Migration minimale. Chaque fonction ci-dessous est recopiée depuis sa
-- définition EN PRODUCTION (capture du 2026-12-07 : le rollback
-- supabase/tests/feature-holdup-bunker-rollback.sql contient ces définitions
-- telles quelles, corps vérifiés par md5 contre pg_proc.prosrc avant exécution)
-- et ne change que les listes de jeux :
--   + game_session_state_key          holdup → holdUp, bunker → bunker
--   + game_session_expected_game_id   holdup, bunker
--   + contribute_game_session_player  « prêt » accepté pour holdup / bunker
--   + apply_acting_host_play          écrans + game_id holdup / bunker
--   + complete_game_session_as_actor  clés holdUp / bunker (fin de partie)
--   + reveal_poll_allowed_game_ids    holdup-prep / bunker-prep (14 jeux)
--   + signature_carnet_allowed_games  holdup / bunker
-- Nouveau :
--   + game_sessions_require_host_pack (trigger) : lancer Hold Up / Bunker
--     exige que l'hôte du salon ait Maître de soirée (profiles.host_pack).
--
-- Aucune donnée modifiée. Aucune table supprimée.
-- Retour arrière : supabase/tests/feature-holdup-bunker-rollback.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- game_session_state_key
-- -----------------------------------------------------------------------------
create or replace function public.game_session_state_key(p_game text)
returns text
language sql
immutable
set search_path to 'pg_catalog', 'public'
as $function$
  select case lower(p_game)
    when 'hottake' then 'hotTake'
    when 'dilemma' then 'dilemma'
    when 'speedvote' then 'speedVote'
    when 'clutch' then 'clutch'
    when 'wronganswer' then 'wrongAnswer'
    when 'traitre' then 'traitre'
    when 'trivia' then 'trivia'
    when 'consensus' then 'consensus'
    when 'truthmeter' then 'truthMeter'
    when 'guesslie' then 'guessLie'
    when 'tiernight' then 'tierNight'
    when 'tiernightlive' then 'tierNightLive'
    when 'drawit' then 'drawIt'
    when 'holdup' then 'holdUp'
    when 'bunker' then 'bunker'
    else null
  end;
$function$;

-- -----------------------------------------------------------------------------
-- game_session_expected_game_id
-- -----------------------------------------------------------------------------
create or replace function public.game_session_expected_game_id(p_game text)
returns text
language sql
immutable
set search_path to 'pg_catalog', 'public'
as $function$
  select case lower(p_game)
    when 'hottake' then 'hottake'
    when 'dilemma' then 'dilemma'
    when 'speedvote' then 'speedvote'
    when 'clutch' then 'clutch'
    when 'wronganswer' then 'wronganswer'
    when 'traitre' then 'traitre'
    when 'trivia' then 'trivia'
    when 'consensus' then 'consensus'
    when 'truthmeter' then 'truthmeter'
    when 'guesslie' then 'guesslie'
    when 'tiernight' then 'tiernight'
    when 'tiernightlive' then 'tiernight'
    when 'drawit' then 'drawit'
    when 'holdup' then 'holdup'
    when 'bunker' then 'bunker'
    else null
  end;
$function$;

-- -----------------------------------------------------------------------------
-- contribute_game_session_player — seul changement : liste « ready »
-- -----------------------------------------------------------------------------
create or replace function public.contribute_game_session_player(
  p_lobby_id uuid,
  p_game text,
  p_kind text,
  p_value jsonb
)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_uid uuid;
  v_uid_text text;
  v_state_key text;
  v_expected_gid text;
  v_kind text := lower(trim(p_kind));
  v_game text := lower(trim(p_game));
  v_row public.game_sessions;
  v_map text;
  v_phase text;
  v_screen text;
  v_path text[];
  v_bytes int;
  v_req text;
  v_custom_id text;
  v_expected_epoch int;
  v_cur_epoch int;
  v_ready_bool jsonb;
  v_owned boolean := false;
  v_entry jsonb;
  v_prep_key text;
begin
  v_uid := public.assert_lobby_member(p_lobby_id);
  v_uid_text := v_uid::text;
  v_state_key := public.game_session_state_key(v_game);
  v_expected_gid := public.game_session_expected_game_id(v_game);

  if v_state_key is null or v_expected_gid is null then
    raise exception 'Jeu non autorisé: %', p_game;
  end if;

  if p_value is null then
    raise exception 'Valeur requise.';
  end if;

  v_bytes := octet_length(p_value::text);
  if v_bytes > 16384 then
    raise exception 'Contribution trop volumineuse.';
  end if;

  v_map := case v_kind
    when 'ready' then 'ready'
    when 'vote' then 'votes'
    when 'answer' then 'answers'
    when 'tap' then 'taps'
    when 'deal_ack' then 'dealAcks'
    when 'submission' then 'submissions'
    when 'placement' then 'placements'
    when 'finished' then 'finished'
    when 'pool_invalidate_request' then 'poolInvalidateRequestId'
    else null
  end;

  if v_map is null then
    raise exception 'Type de contribution non autorisé: %', p_kind;
  end if;

  if v_kind = 'ready' and v_game not in (
    'hottake','dilemma','speedvote','clutch','wronganswer','traitre',
    'trivia','consensus','truthmeter','tiernight','drawit','holdup','bunker'
  ) then
    raise exception 'Ready non supporté pour ce jeu.';
  end if;
  if v_kind = 'pool_invalidate_request' and v_game <> 'tiernight' then
    raise exception 'pool_invalidate_request réservé à TierNight série prep.';
  end if;
  if v_kind = 'vote' and v_game not in (
    'hottake','dilemma','speedvote','wronganswer','traitre',
    'truthmeter','guesslie','tiernightlive'
  ) then
    raise exception 'Vote non supporté pour ce jeu.';
  end if;
  if v_kind = 'answer' and v_game not in ('wronganswer','trivia','consensus') then
    raise exception 'Réponse non supportée pour ce jeu.';
  end if;
  if v_kind = 'tap' and v_game <> 'clutch' then
    raise exception 'Tap réservé à Clutch.';
  end if;
  if v_kind = 'deal_ack' and v_game <> 'traitre' then
    raise exception 'Deal ack réservé au Traître.';
  end if;
  if v_kind = 'submission' and v_game <> 'guesslie' then
    raise exception 'Submission réservée à Guess The Lie.';
  end if;
  if v_kind in ('placement','finished') and v_game <> 'tiernight' then
    raise exception 'Placement/finished réservés à TierNight classic.';
  end if;

  select * into v_row
  from public.game_sessions
  where lobby_id = p_lobby_id
  for update;

  if not found then
    raise exception 'Session de jeu introuvable.';
  end if;

  v_screen := coalesce(v_row.screen, '');

  if v_game = 'tiernight' and v_kind = 'ready' then
    if v_row.game_id is distinct from 'tiernight' then
      raise exception
        'Jeu de session incompatible pour TierNight prep (attendu tiernight, reçu %).',
        v_row.game_id;
    end if;
    if v_screen is distinct from 'tiernight-prep'
       and v_screen is distinct from 'tiernight-live-prep' then
      raise exception
        'Contribution TierNight ready uniquement sur tiernight-prep|tiernight-live-prep (écran %).',
        v_screen;
    end if;
  elsif v_game = 'tiernight' and v_kind = 'pool_invalidate_request' then
    if v_row.game_id is distinct from 'tiernight' then
      raise exception
        'Jeu de session incompatible pour TierNight prep (attendu tiernight, reçu %).',
        v_row.game_id;
    end if;
    if v_screen is distinct from 'tiernight-prep' then
      raise exception
        'pool_invalidate_request uniquement sur tiernight-prep (écran %).',
        v_screen;
    end if;
  elsif v_row.game_id is distinct from v_expected_gid
     and not (v_kind = 'ready' and v_row.game_id in (v_expected_gid, 'menu'))
     and not (v_kind = 'submission' and v_row.game_id in ('guesslie', 'menu'))
  then
    if v_kind = 'ready' then
      null;
    elsif v_kind = 'submission' and v_row.screen like 'guesslie%' then
      null;
    elsif v_kind in ('placement','finished') and v_row.game_id = 'tiernight' then
      null;
    else
      raise exception 'Jeu de session incompatible (attendu %, reçu %).', v_expected_gid, v_row.game_id;
    end if;
  end if;

  v_phase := v_row.state #>> array[v_state_key, 'phase'];

  if v_kind = 'ready' then
    if v_game = 'tiernight' then
      if jsonb_typeof(p_value) <> 'object' then
        raise exception 'Ready TierNight: objet {ready, expectedSetupEpoch} attendu.';
      end if;
      if jsonb_typeof(p_value -> 'ready') <> 'boolean' then
        raise exception 'Ready TierNight: booléen ready attendu.';
      end if;
      begin
        v_expected_epoch := (p_value ->> 'expectedSetupEpoch')::int;
      exception when others then
        raise exception 'Ready TierNight: expectedSetupEpoch entier requis.';
      end;
      if v_expected_epoch is null or v_expected_epoch < 0 then
        raise exception 'Ready TierNight: expectedSetupEpoch entier requis.';
      end if;

      v_prep_key := case
        when v_screen = 'tiernight-live-prep' then 'tierNightLivePrep'
        else 'tierNightPrep'
      end;

      begin
        v_cur_epoch := coalesce((v_row.state #>> array[v_prep_key, 'setupEpoch'])::int, 0);
      exception when others then
        v_cur_epoch := 0;
      end;
      if v_expected_epoch is distinct from v_cur_epoch then
        raise exception 'Ready obsolète: setupEpoch divergé (% vs %).', v_expected_epoch, v_cur_epoch;
      end if;
      v_ready_bool := p_value -> 'ready';
      p_value := v_ready_bool;
    else
      if v_screen not like '%prep%'
         and v_screen not like '%setup%'
         and v_screen not in ('guesslie-menu', 'guesslie-wait', 'guesslie-setup')
      then
        raise exception 'Ready uniquement en préparation (écran %).', v_screen;
      end if;
      if jsonb_typeof(p_value) <> 'boolean' then
        raise exception 'Ready: booléen attendu.';
      end if;
    end if;
  elsif v_kind = 'pool_invalidate_request' then
    if jsonb_typeof(p_value) <> 'object' then
      raise exception 'pool_invalidate_request: objet {requestId, customEntryId} attendu.';
    end if;
    v_req := left(trim(coalesce(p_value ->> 'requestId', '')), 128);
    v_custom_id := left(trim(coalesce(p_value ->> 'customEntryId', '')), 128);
    if v_req is null or length(v_req) < 1 then
      raise exception 'pool_invalidate_request: requestId requis.';
    end if;
    if v_custom_id is null or length(v_custom_id) < 1 then
      raise exception 'pool_invalidate_request: customEntryId requis.';
    end if;
    for v_entry in
      select value
      from jsonb_array_elements(coalesce(v_row.state -> 'customRosterTopics', '[]'::jsonb))
    loop
      if coalesce(v_entry ->> 'id', '') = v_custom_id
         and coalesce(v_entry ->> 'authorUid', '') = v_uid_text
      then
        v_owned := true;
        exit;
      end if;
    end loop;
    if not v_owned then
      raise exception 'pool_invalidate_request: custom inexistant ou non possédé.';
    end if;
    p_value := to_jsonb(v_req);
  elsif v_kind = 'vote' then
    if v_phase is not null and v_phase not in ('voting','question','display','speak','vote') then
      if not (v_game = 'truthmeter' and v_phase = 'display')
         and not (v_game = 'guesslie' and v_phase in ('voting','guessing', 'play', 'round'))
         and not (v_game = 'traitre' and v_phase in ('vote','speak','voting'))
      then
        if v_phase not in ('voting', 'question') then
          raise exception 'Vote interdit en phase %.', v_phase;
        end if;
      end if;
    end if;
    if jsonb_typeof(p_value) not in ('string','number','boolean') then
      raise exception 'Vote: valeur scalaire attendue.';
    end if;
    if jsonb_typeof(p_value) = 'string'
       and (p_value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then
      if not exists (
        select 1 from public.lobby_members
        where lobby_id = p_lobby_id and user_id = (p_value #>> '{}')::uuid
      ) then
        raise exception 'Cible de vote invalide.';
      end if;
    end if;
  elsif v_kind = 'answer' then
    if v_phase is not null and v_phase not in ('answer','question','answering') then
      raise exception 'Réponse interdite en phase %.', v_phase;
    end if;
    if jsonb_typeof(p_value) <> 'object' then
      raise exception 'Réponse: objet attendu.';
    end if;
  elsif v_kind = 'tap' then
    if v_phase is not null and v_phase not in ('active','play','tapping') then
      raise exception 'Tap interdit en phase %.', v_phase;
    end if;
    if jsonb_typeof(p_value) <> 'object' then
      raise exception 'Tap: objet attendu.';
    end if;
  elsif v_kind = 'deal_ack' then
    if v_phase is not null and v_phase not in ('deal','speak','vote') then
      raise exception 'Deal ack interdit en phase %.', v_phase;
    end if;
    if p_value <> 'true'::jsonb then
      raise exception 'Deal ack: true attendu.';
    end if;
  elsif v_kind = 'submission' then
    if jsonb_typeof(p_value) <> 'object' then
      raise exception 'Submission: objet attendu.';
    end if;
  elsif v_kind = 'placement' then
    if jsonb_typeof(p_value) <> 'object' then
      raise exception 'Placement: objet attendu.';
    end if;
  elsif v_kind = 'finished' then
    if p_value <> 'true'::jsonb then
      raise exception 'Finished: true attendu.';
    end if;
  end if;

  if v_kind = 'pool_invalidate_request' then
    update public.game_sessions gs
    set state = jsonb_set(
          jsonb_set(
            coalesce(gs.state, '{}'::jsonb),
            array['tierNightPrep'],
            coalesce(gs.state -> 'tierNightPrep', '{}'::jsonb),
            true
          ),
          array['tierNightPrep', 'poolInvalidateRequestId'],
          p_value,
          true
        )
    where gs.lobby_id = p_lobby_id
    returning * into v_row;
    return v_row;
  end if;

  if v_kind = 'ready' and v_game = 'tiernight' then
    v_prep_key := case
      when v_screen = 'tiernight-live-prep' then 'tierNightLivePrep'
      else 'tierNightPrep'
    end;
    v_path := array[v_prep_key, 'ready', v_uid_text];
  else
    v_path := array[v_state_key, v_map, v_uid_text];
  end if;

  update public.game_sessions gs
  set state = jsonb_set(
        coalesce(gs.state, '{}'::jsonb),
        v_path,
        p_value,
        true
      )
  where gs.lobby_id = p_lobby_id
  returning * into v_row;

  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- apply_acting_host_play — seul changement : écrans et game_id holdup / bunker
-- -----------------------------------------------------------------------------
create or replace function public.apply_acting_host_play(
  p_lobby_id uuid,
  p_action text,
  p_game text,
  p_play_patch jsonb default '{}'::jsonb,
  p_screen text default null::text,
  p_game_id text default null::text
)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_action text := lower(trim(p_action));
  v_game text := lower(trim(p_game));
  v_state_key text;
  v_row public.game_sessions;
  v_patch jsonb := '{}'::jsonb;
  v_key text;
  v_val jsonb;
  v_allowed text[] := array[
    'phase','roundIdx','takeIdx','questionIdx','votes','voteEndsAt','roundScored',
    'questionScored','podiumApplied',
    'takeScored','intermissionEndsAt','voteTimerRemaining',
    'pausedBy','taps','answers','dealAcks','currentDilemma','currentTake',
    'affirmation','authorEstimate','finished','placements','matchScores','lastRound',
    'roundResults','speakEndsAt','answerEndsAt','displayEndsAt','forceReveal',
    'allAnswered','podium','final','roundIdx','deckCursor','itemIdx','tierVotes',
    'accumulated','currentItem','itemsLeft','revealIndex','scored'
  ];
  v_allowed_screens text[] := array[
    'hottake','dilemma','speedvote','clutch','wronganswer','traitre',
    'trivia','consensus','truthmeter','guesslie','tiernight','tiernight-live','tiernight-end',
    'holdup','bunker'
  ];
  v_trivia_current jsonb;
begin
  if v_uid is null then
    raise exception 'Authentification requise.';
  end if;

  if not (public.is_lobby_host(p_lobby_id) or public.is_acting_host(p_lobby_id)) then
    raise exception 'Action réservée à l''hôte ou à l''acting host.';
  end if;

  if v_action in ('launch','restart','delete','set_host','evening_scores') then
    raise exception 'Action interdite pour acting host play.';
  end if;

  if v_action not in ('merge_play', 'set_screen') then
    raise exception 'Action host-play inconnue: %', p_action;
  end if;

  v_state_key := public.game_session_state_key(v_game);
  if v_state_key is null then
    raise exception 'Jeu invalide.';
  end if;

  select * into v_row
  from public.game_sessions
  where lobby_id = p_lobby_id
  for update;

  if not found then
    raise exception 'Session de jeu introuvable.';
  end if;

  if v_action = 'merge_play' then
    if p_play_patch is null or jsonb_typeof(p_play_patch) <> 'object' then
      raise exception 'play_patch objet requis.';
    end if;
    if octet_length(p_play_patch::text) > 65536 then
      raise exception 'play_patch trop volumineux.';
    end if;

    for v_key, v_val in select * from jsonb_each(p_play_patch)
    loop
      if not (v_key = any (v_allowed)) then
        raise exception 'Champ play non autorisé: %', v_key;
      end if;
      if v_key in ('scores','stats','playerStats','eveningGamesRecorded') then
        raise exception 'Scores soirée interdits.';
      end if;
      v_patch := v_patch || jsonb_build_object(v_key, v_val);
    end loop;

    if v_game = 'trivia' then
      v_trivia_current := coalesce(v_row.state -> v_state_key, '{}'::jsonb);
      perform public.validate_trivia_acting_host_patch(v_trivia_current, v_patch);
    end if;

    update public.game_sessions gs
    set state = jsonb_set(
          coalesce(gs.state, '{}'::jsonb),
          array[v_state_key],
          coalesce(gs.state -> v_state_key, '{}'::jsonb) || v_patch,
          true
        ),
        screen = case
          when p_screen is not null and p_screen = any (v_allowed_screens)
            then p_screen
          else gs.screen
        end
    where gs.lobby_id = p_lobby_id
    returning * into v_row;

  elsif v_action = 'set_screen' then
    if p_screen is null or not (p_screen = any (v_allowed_screens)) then
      raise exception 'Écran non autorisé.';
    end if;
    if p_game_id is not null and p_game_id not in (
      'hottake','dilemma','speedvote','clutch','wronganswer','traitre',
      'trivia','consensus','truthmeter','guesslie','tiernight','menu',
      'holdup','bunker'
    ) then
      raise exception 'game_id non autorisé.';
    end if;

    update public.game_sessions gs
    set screen = p_screen,
        game_id = coalesce(p_game_id, gs.game_id)
    where gs.lobby_id = p_lobby_id
    returning * into v_row;
  end if;

  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- complete_game_session_as_actor — seul changement : clés holdUp / bunker
-- -----------------------------------------------------------------------------
create or replace function public.complete_game_session_as_actor(
  p_lobby_id uuid,
  p_screen text default 'results'::text
)
returns public.game_sessions
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_host_id uuid;
  v_row public.game_sessions;
  v_state jsonb;
  v_key text;
  v_game_keys text[] := array[
    'hotTake','speedVote','clutch','wrongAnswer','traitre','trivia','consensus',
    'dilemma','truthMeter','guessLie','tierNight','tierNightLive','drawIt',
    'holdUp','bunker'
  ];
  v_blob jsonb;
begin
  if v_uid is null then
    raise exception 'Authentification requise.';
  end if;

  if not (public.is_lobby_host(p_lobby_id) or public.is_acting_host(p_lobby_id)) then
    raise exception 'Clôture réservée à l''hôte ou à l''acting host.';
  end if;

  if p_screen is null or p_screen not in ('results','leaderboard','game-select','tiernight-end') then
    raise exception 'Écran de clôture non autorisé.';
  end if;

  select host_id into v_host_id from public.lobbies where id = p_lobby_id;
  if v_host_id is null then
    raise exception 'Lobby introuvable.';
  end if;

  update public.lobbies
  set status = 'playing',
      game_id = 'menu'
  where id = p_lobby_id;

  select * into v_row
  from public.game_sessions
  where lobby_id = p_lobby_id
  for update;

  if not found then
    raise exception 'Session de jeu introuvable.';
  end if;

  v_state := coalesce(v_row.state, '{}'::jsonb);

  foreach v_key in array v_game_keys
  loop
    v_blob := v_state -> v_key;
    if v_blob is not null and jsonb_typeof(v_blob) = 'object' then
      v_blob := v_blob || jsonb_build_object('lobbyStarted', false);
      if v_key = 'guessLie' then
        v_blob := v_blob || jsonb_build_object('lobbyComplete', false);
      end if;
      if v_key in ('tierNight','tierNightLive') then
        v_blob := v_blob || jsonb_build_object('finished', true);
      end if;
      if v_key = 'drawIt' then
        v_blob := v_blob || jsonb_build_object(
          'customWords', '[]'::jsonb,
          'ready', '{}'::jsonb
        );
      end if;
      v_state := jsonb_set(v_state, array[v_key], v_blob, true);
    end if;
  end loop;

  if to_regclass('public.drawit_custom_words') is not null then
    delete from public.drawit_custom_words where lobby_id = p_lobby_id;
  end if;
  if to_regclass('public.drawit_custom_words_unassigned') is not null then
    delete from public.drawit_custom_words_unassigned where lobby_id = p_lobby_id;
  end if;

  update public.game_sessions gs
  set game_id = 'menu',
      screen = p_screen,
      host_id = v_host_id,
      state = v_state
  where gs.lobby_id = p_lobby_id
  returning * into v_row;

  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- reveal_poll_allowed_game_ids — 14 jeux (miroir de lobby-polls.sql)
-- -----------------------------------------------------------------------------
create or replace function public.reveal_poll_allowed_game_ids()
returns text[]
language sql
immutable
set search_path to 'pg_catalog', 'public'
as $function$
  -- REVEAL_POLL_GAME_ALLOWLIST_BEGIN
  select array[
    'traitre-prep',
    'consensus-prep',
    'hottake-prep',
    'guesslie',
    'speedvote-prep',
    'clutch-prep',
    'drawit-prep',
    'wronganswer-prep',
    'dilemma-prep',
    'truthmeter-prep',
    'tiernight-select',
    'trivia-prep',
    'holdup-prep',
    'bunker-prep'
  ]::text[];
  -- REVEAL_POLL_GAME_ALLOWLIST_END
$function$;

-- -----------------------------------------------------------------------------
-- signature_carnet_allowed_games — + holdup / bunker
-- -----------------------------------------------------------------------------
create or replace function public.signature_carnet_allowed_games()
returns text[]
language sql
immutable
as $function$
  select array[
    'hottake','speedvote','trivia','truthmeter','consensus','dilemma',
    'guesslie','tiernight','clutch','drawit','wronganswer','traitre',
    'holdup','bunker'
  ];
$function$;

-- -----------------------------------------------------------------------------
-- Verrou serveur Maître de soirée : passer la session sur holdup / bunker
-- exige profiles.host_pack = true pour l'hôte du salon (lobbies.host_id).
-- profiles.host_pack n'est pas modifiable par le client (profiles_protect_host_pack).
-- Ne s'applique qu'au changement de game_id (prépa / relance), pas en cours de partie.
-- -----------------------------------------------------------------------------
create or replace function public.game_sessions_require_host_pack()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_host uuid;
  v_ok boolean;
begin
  if NEW.game_id is null or NEW.game_id not in ('holdup', 'bunker') then
    return NEW;
  end if;
  if tg_op = 'UPDATE' and OLD.game_id is not distinct from NEW.game_id then
    return NEW;
  end if;
  -- Écriture service (cron, admin) : pas de contrôle.
  if auth.uid() is null then
    return NEW;
  end if;

  select l.host_id into v_host
  from public.lobbies l
  where l.id = NEW.lobby_id;

  select coalesce(p.host_pack, false) into v_ok
  from public.profiles p
  where p.id = v_host;

  if coalesce(v_ok, false) is not true then
    raise exception 'PREMIUM_HOST_PACK_REQUIRED';
  end if;
  return NEW;
end;
$function$;

revoke all on function public.game_sessions_require_host_pack() from public;

drop trigger if exists game_sessions_require_host_pack on public.game_sessions;
create trigger game_sessions_require_host_pack
before insert or update on public.game_sessions
for each row execute function public.game_sessions_require_host_pack();

notify pgrst, 'reload schema';
