-- =============================================================================
-- FEATURE-HOLDUP-BUNKER — répétition à blanc (runbook)
-- =============================================================================
-- Usage (rien n'est jamais validé : l'exception finale DRYRUN_OK annule tout) :
--   begin;
--   <feature-holdup-bunker-01-sessions.sql> <02-holdup.sql> <03-bunker.sql>
--     (sans les lignes « notify pgrst » ; inutile si déjà en prod)
--   <ce fichier>
--   rollback;
-- Crée 3 comptes fictifs (@example.invalid), un salon, joue 3 manches de Hold Up
-- et 2 manches de Bunker, vérifie verrou, scores, stats et lectures privées.
-- Résultat attendu : ERROR DRYRUN_OK | lock:PREMIUM_HOST_PACK_REQUIRED | ...
-- (2026-12-07 : OK, voir docs/DEPLOYMENTS_SQL.md §61). ~10 s (pg_sleep).
-- =============================================================================

-- ============================================================================
-- RÉPÉTITION À BLANC : tout ce qui précède et suit est annulé par l'exception
-- finale DRYRUN_OK (la transaction n'est jamais validée).
-- ============================================================================
create function pg_temp.as_user(p uuid) returns void language sql as $f$
  select set_config('request.jwt.claims',
    case when p is null then '' else json_build_object('sub', p, 'role', 'authenticated')::text end, true);
$f$;

do $sim$
declare
  h uuid := gen_random_uuid();
  g1 uuid := gen_random_uuid();
  g2 uuid := gen_random_uuid();
  lob uuid := gen_random_uuid();
  r public.game_sessions;
  st jsonb;
  i int;
  log text := '';
  parts jsonb;
  err text;
begin
  perform pg_temp.as_user(null);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values
    (h,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dry-h-'  || h  || '@example.invalid', '{"display_name":"Hote"}', '{}', now(), now()),
    (g1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dry-g1-' || g1 || '@example.invalid', '{"display_name":"Ana"}',  '{}', now(), now()),
    (g2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dry-g2-' || g2 || '@example.invalid', '{"display_name":"Bob"}',  '{}', now(), now());
  insert into public.profiles (id, display_name) values (h, 'Hote'), (g1, 'Ana'), (g2, 'Bob')
    on conflict (id) do nothing;
  update public.profiles set host_pack = false where id in (h, g1, g2);

  insert into public.lobbies (id, code, host_id) values (lob, 'DRY' || substr(md5(lob::text), 1, 5), h);
  insert into public.lobby_members (lobby_id, user_id, display_name) values (lob, h, 'Hote'), (lob, g1, 'Ana'), (lob, g2, 'Bob');

  parts := jsonb_build_array(
    jsonb_build_object('userId', h, 'name', 'Hote'),
    jsonb_build_object('userId', g1, 'name', 'Ana'),
    jsonb_build_object('userId', g2, 'name', 'Bob'));

  -- 1) Verrou : hôte SANS Maître de soirée → refus serveur.
  perform pg_temp.as_user(h);
  begin
    insert into public.game_sessions (lobby_id, game_id, screen, host_id, state)
    values (lob, 'holdup', 'holdup', h, '{}'::jsonb);
    log := log || ' | LOCK:NOT_ENFORCED';
  exception when others then
    log := log || ' | lock:' || sqlerrm;
  end;
  -- Un invité avec le pack ne débloque pas le salon d'un autre.
  perform pg_temp.as_user(null);
  update public.profiles set host_pack = true where id = g1;
  perform pg_temp.as_user(g1);
  begin
    insert into public.game_sessions (lobby_id, game_id, screen, host_id, state)
    values (lob, 'holdup', 'holdup', h, '{}'::jsonb);
    log := log || ' | GUEST_PACK_UNLOCKED:BUG';
  exception when others then
    log := log || ' | guest-pack:' || sqlerrm;
  end;
  -- Jeux libres inchangés pour un hôte sans pack.
  perform pg_temp.as_user(h);
  insert into public.game_sessions (lobby_id, game_id, screen, host_id, state)
  values (lob, 'clutch', 'clutch-prep', h, '{}'::jsonb);
  log := log || ' | clutch-free:ok';

  -- 2) Hôte AVEC le pack : lancement Hold Up.
  perform pg_temp.as_user(null);
  update public.profiles set host_pack = true where id = h;
  perform pg_temp.as_user(h);
  update public.game_sessions
  set game_id = 'holdup', screen = 'holdup',
      state = jsonb_build_object('holdUp', jsonb_build_object(
        'lobbyStarted', true, 'runId', 'dry-hu', 'roundCount', 3, 'participants', parts,
        'roundIdx', 0, 'phase', 'hold', 'holds', '{}'::jsonb, 'holders', '[]'::jsonb,
        'released', '{}'::jsonb, 'matchScores', '{}'::jsonb, 'history', '[]'::jsonb, 'ready', '{}'::jsonb))
  where lobby_id = lob;
  log := log || ' | holdup-launch:ok';

  for i in 0..2 loop
    perform pg_temp.as_user(h);  perform public.holdup_set_hold(lob, 'dry-hu', i, true);
    perform pg_temp.as_user(g1); perform public.holdup_set_hold(lob, 'dry-hu', i, true);
    perform pg_temp.as_user(g2); r := public.holdup_set_hold(lob, 'dry-hu', i, true);
    st := r.state -> 'holdUp';
    if st ->> 'phase' <> 'run' then raise exception 'HU round % pas armé : %', i, st; end if;
    if (st - 'lastRound' - 'history')::text ilike '%bomb%' then raise exception 'HU bombe visible dans state : %', st; end if;
    perform pg_sleep(2.7);
    -- h encaisse tôt ; g1 encaisse ; g2 encaisse en dernier (résolution quand tous ont fini).
    perform pg_temp.as_user(h);  perform public.holdup_release(lob, 'dry-hu', i, 450);
    perform pg_temp.as_user(g1); perform public.holdup_release(lob, 'dry-hu', i, 500);
    perform pg_temp.as_user(g2); r := public.holdup_release(lob, 'dry-hu', i, 550);
    st := r.state -> 'holdUp';
    if st ->> 'phase' <> 'done' then raise exception 'HU round % non résolu : %', i, st; end if;
    log := log || format(' | hu%s boom=%s gains=%s', i, st #>> '{lastRound,boomPts}', st #> '{lastRound,gains}');
    if i < 2 then
      perform pg_temp.as_user(g1);
      begin
        perform public.holdup_start_round(lob, 'dry-hu', i + 1);
        log := log || ' | GUEST_START:BUG';
      exception when others then null;
      end;
      perform pg_temp.as_user(h);
      r := public.holdup_start_round(lob, 'dry-hu', i + 1);
      if r.state #>> '{holdUp,phase}' <> 'hold' then raise exception 'HU next round : %', r.state -> 'holdUp'; end if;
    end if;
  end loop;
  perform pg_temp.as_user(h);
  r := public.holdup_finalize_scores(lob);
  log := log || format(' | hu-final committed=%s scores=%s stats=%s', r.state #>> '{holdUp,scoresCommittedRunId}',
    r.state -> 'scores', r.state #> '{stats,holdUpsPlayed}');
  r := public.holdup_finalize_scores(lob);
  log := log || format(' | hu-final-again scores=%s', r.state -> 'scores');

  -- 3) Bunker.
  update public.game_sessions
  set game_id = 'bunker', screen = 'bunker',
      state = state || jsonb_build_object('bunker', jsonb_build_object(
        'lobbyStarted', true, 'runId', 'dry-bk', 'roundCount', 3, 'participants', parts,
        'roundIdx', -1, 'phase', 'start',
        'alive', jsonb_build_object(h::text, true, g1::text, true, g2::text, true),
        'done', '{}'::jsonb, 'matchScores', '{}'::jsonb, 'history', '[]'::jsonb, 'finished', false))
  where lobby_id = lob;
  r := public.bunker_start_round(lob, 'dry-bk', 0);
  if r.state #>> '{bunker,phase}' <> 'pick' or (r.state #>> '{bunker,cells}')::int <> 6 then
    raise exception 'BK start : %', r.state -> 'bunker';
  end if;
  -- Manche 1 : g1 touché par h. Attendu h +25, g1 0, g2 +10.
  perform pg_temp.as_user(h);  perform public.bunker_submit_pick(lob, 'dry-bk', 0, 0, 1);
  perform pg_temp.as_user(g1);
  begin
    perform public.bunker_submit_pick(lob, 'dry-bk', 0, 1, 1);
    log := log || ' | SELF_AIM:BUG';
  exception when others then log := log || ' | self-aim:' || sqlerrm; end;
  perform public.bunker_submit_pick(lob, 'dry-bk', 0, 1, 3);
  if exists (select 1 from public.game_sessions where lobby_id = lob and state::text ~ '"hide"') then
    raise exception 'BK planque visible dans state';
  end if;
  perform pg_temp.as_user(g2); r := public.bunker_submit_pick(lob, 'dry-bk', 0, 2, 4);
  st := r.state -> 'bunker';
  log := log || format(' | bk0 phase=%s victims=%s gains=%s finished=%s next=%s', st ->> 'phase',
    st #> '{lastRound,victims}', st #> '{lastRound,gains}', st ->> 'finished', st ->> 'nextCells');
  perform pg_temp.as_user(h);
  r := public.bunker_start_round(lob, 'dry-bk', 1);
  st := r.state -> 'bunker';
  if (st ->> 'cells')::int <> 4 then raise exception 'BK cells manche 2 : %', st; end if;
  -- Manche 2 : g1 fantôme (cachette refusée), touche h ; h touche g2. Attendu h 15, g1 10, g2 0, fin.
  perform pg_temp.as_user(g1);
  begin
    perform public.bunker_submit_pick(lob, 'dry-bk', 1, 2, 0);
    log := log || ' | GHOST_HIDE:BUG';
  exception when others then log := log || ' | ghost-hide:' || sqlerrm; end;
  perform public.bunker_submit_pick(lob, 'dry-bk', 1, null, 0);
  perform pg_temp.as_user(h);  perform public.bunker_submit_pick(lob, 'dry-bk', 1, 0, 1);
  perform pg_temp.as_user(g2); r := public.bunker_submit_pick(lob, 'dry-bk', 1, 1, 2);
  st := r.state -> 'bunker';
  log := log || format(' | bk1 victims=%s gains=%s finished=%s alive=%s', st #> '{lastRound,victims}',
    st #> '{lastRound,gains}', st ->> 'finished', st -> 'alive');
  perform pg_temp.as_user(h);
  r := public.bunker_finalize_scores(lob);
  log := log || format(' | bk-final match=%s scores=%s stats=%s', r.state #> '{bunker,matchScores}',
    r.state -> 'scores', r.state #> '{stats,bunkersPlayed}');
  -- Lecture privée : chacun ne voit que sa ligne.
  perform set_config('role', 'authenticated', true);
  perform pg_temp.as_user(g2);
  log := log || format(' | bk-private-visible-to-g2=%s', (select count(*) from public.bunker_private where lobby_id = lob));
  begin
    perform 1 from public.holdup_private limit 1;
    log := log || ' | HOLDUP_PRIVATE_READABLE:BUG';
  exception when others then log := log || ' | holdup-private:' || sqlerrm; end;
  perform set_config('role', 'postgres', true);

  log := log || format(' | poll14=%s carnet=%s key=%s',
    array_length(public.reveal_poll_allowed_game_ids(), 1),
    'holdup' = any (public.signature_carnet_allowed_games()),
    public.game_session_state_key('holdup'));

  raise exception 'DRYRUN_OK%', log;
end
$sim$;
