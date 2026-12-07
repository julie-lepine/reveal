-- Draw it ! : plafond de traits par manche relevé de 25 à 60.
--
-- Les dessinateurs bloquaient vite à 25 traits (la gomme partielle coupe un
-- trait en morceaux, chacun compte). Côté appli : DRAW_IT_STROKE_MAX_COUNT = 60
-- (js/core/drawItStrokes.js), à déployer APRÈS cette migration.
--
-- Fonctions concernées (dernières définitions : feature-drawit-05-erase.sql et
-- feature-drawit-07-erase-undo.sql) :
--   append_drawit_stroke   : refus DRAWIT_STROKE_CAP à 25 traits
--   erase_drawit_strokes   : 25 identifiants max par gomme
--   erase_drawit_segments  : budget de morceaux après gomme partielle
--   undo_drawit_erase      : traits restaurés après annulation d'une gomme
--
-- Dans ces 4 fonctions, le nombre 25 ne sert qu'à ce plafond : on relit la
-- définition en place, on remplace 25 par 60 et on la réinstalle. Droits
-- (GRANT) conservés par CREATE OR REPLACE. Idempotent : relancer ne change rien.

do $$
declare
  v_name text;
  v_oid oid;
  v_def text;
  v_next text;
begin
  foreach v_name in array array[
    'append_drawit_stroke',
    'erase_drawit_strokes',
    'erase_drawit_segments',
    'undo_drawit_erase'
  ]
  loop
    select p.oid into v_oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = v_name;
    if v_oid is null then
      raise exception 'fix-drawit-stroke-cap-60 : fonction % introuvable', v_name;
    end if;

    v_def := pg_get_functiondef(v_oid);
    v_next := regexp_replace(v_def, '\m25\M', '60', 'g');

    if v_next ~ '\m25\M' then
      raise exception 'fix-drawit-stroke-cap-60 : 25 restant dans %', v_name;
    end if;
    if v_next !~ '\m60\M' then
      raise exception 'fix-drawit-stroke-cap-60 : aucun plafond 60 dans %', v_name;
    end if;

    if v_next is distinct from v_def then
      execute v_next;
    end if;
  end loop;
end;
$$;

-- Vérification : aucune fonction Draw it ne doit encore contenir 25.
-- select p.proname
-- from pg_proc p join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public' and p.proname ilike '%drawit%'
--   and pg_get_functiondef(p.oid) ~ '\m25\M';
