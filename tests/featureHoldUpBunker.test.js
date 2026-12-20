/**
 * FEATURE-HOLDUP-BUNKER — Hold Up 💣 et Bunker 🛡️ (jeux Maître de soirée).
 *
 * - Hold Up : barème ×0,3, bombe uniforme 1–30 points, distinctions.
 * - Bunker : grilles, éliminations, fantômes, fin de partie.
 * - Joueur parti, verrou Maître de soirée, codec de session.
 * - SQL (statique) : bombe jamais dans game_sessions, trigger pack hôte, rollback complet.
 * - Une partie complète simulée pour chaque jeu (logique pure).
 */
import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Jeux pas encore sortis (js/config/gameRelease.js) : ces tests les voient comme un hôte `?labs=1`.
globalThis.location = { search: "?labs=1", hash: "", pathname: "/" };

let supabaseConfigured = true;
mock.module("../js/core/supabaseClient.js", {
  namedExports: {
    isSupabaseConfigured: () => supabaseConfigured,
    supabase: null,
  },
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

const {
  HOLD_UP_BOMB_MAX_POINTS,
  HOLD_UP_BOMB_MIN_POINTS,
  HOLD_UP_MAX_RUN_MS,
  HOLD_UP_ROUND_PRESETS,
  computeHoldUpAwards,
  drawHoldUpBomb,
  formatHoldUpLive,
  formatHoldUpPoints,
  holdUpLiveValue,
  holdUpMsForPoints,
  holdUpPot,
} = await import("../data/holdUp.js");
const {
  BUNKER_POINTS,
  BUNKER_ROUND_PRESETS,
  bunkerCellName,
  bunkerCellsFor,
  bunkerCols,
  isBunkerOver,
  randomBunkerCell,
  resolveBunkerRound,
} = await import("../data/bunker.js");
const { GAMES_AVAILABLE } = await import("../data/games.js");
const { partyPresentUids } = await import("../js/core/partyGameShared.js");
const {
  filterUnlockedCatalogGames,
  isPremiumHostPackError,
  isPremiumTileLocked,
  salonHasHostPack,
} = await import("../js/core/premiumGames.js");
const { getState } = await import("../js/core/state.js");
const { holdUpToRemote, holdUpFromRemote, bunkerToRemote, bunkerFromRemote } = await import(
  "../js/core/gameSync.js"
);

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- Hold Up

describe("Hold Up — barème ×0,3", () => {
  it("pot(s) = max(1, floor(0,3·(s + 0,24·s²))) dès que le compteur tourne", () => {
    assert.equal(holdUpPot(0), 0);
    assert.equal(holdUpPot(-50), 0);
    assert.equal(holdUpPot(1), 1);
    assert.equal(holdUpPot(1000), 1); // 0,3 × 1,24 = 0,37 → plancher 1
    assert.equal(holdUpPot(5000), 3); // 0,3 × 11 = 3,3
    assert.equal(holdUpPot(10000), 10); // 0,3 × 34 = 10,2
    assert.equal(holdUpPot(15000), 20); // 0,3 × 69 = 20,7
  });

  it("le compteur ne redescend jamais", () => {
    let prev = 0;
    for (let ms = 0; ms <= HOLD_UP_MAX_RUN_MS; ms += 37) {
      const p = holdUpPot(ms);
      assert.ok(p >= prev, `pot(${ms}) = ${p} < ${prev}`);
      prev = p;
    }
  });

  it("holdUpMsForPoints est l'inverse du barème (entiers 1 à 30)", () => {
    for (let v = 2; v <= 30; v += 1) {
      const ms = holdUpMsForPoints(v);
      assert.ok(holdUpPot(ms) >= v, `pot(${ms}) devrait atteindre ${v}`);
      assert.ok(holdUpPot(ms - 1) < v, `pot(${ms - 1}) ne devrait pas encore valoir ${v}`);
    }
  });

  it("bombe uniforme en points dans [1, 30[ et manche ≤ durée max", () => {
    assert.equal(HOLD_UP_BOMB_MIN_POINTS, 1);
    assert.equal(HOLD_UP_BOMB_MAX_POINTS, 30);
    assert.equal(drawHoldUpBomb(() => 0).points, 1);
    const top = drawHoldUpBomb(() => 0.999999);
    assert.ok(top.points < 30 && top.points > 29.99);
    assert.ok(top.bombMs <= HOLD_UP_MAX_RUN_MS);
    const rnd = seeded(42);
    const buckets = new Array(29).fill(0);
    for (let i = 0; i < 29000; i += 1) {
      const { points, bombMs } = drawHoldUpBomb(rnd);
      assert.ok(points >= 1 && points < 30);
      assert.ok(bombMs > 0 && bombMs <= HOLD_UP_MAX_RUN_MS);
      buckets[Math.floor(points) - 1] += 1;
    }
    // Uniforme en points : chaque tranche d'1 point ≈ 1000 tirages.
    for (const n of buckets) assert.ok(n > 800 && n < 1200, `tranche déséquilibrée : ${n}`);
  });

  it("points encaissés entiers et manches 3 / 5 / 7", () => {
    assert.equal(formatHoldUpPoints(12.9), "12");
    assert.equal(formatHoldUpPoints(-3), "0");
    assert.deepEqual(HOLD_UP_ROUND_PRESETS, [3, 5, 7]);
  });

  it("compteur en direct à une décimale, tronquée", () => {
    assert.equal(formatHoldUpLive(1), "1,0");
    assert.equal(formatHoldUpLive(7.89), "7,8");
    assert.equal(formatHoldUpLive(10.2), "10,2");
    assert.equal(formatHoldUpLive(29.99), "29,9");
    assert.equal(holdUpLiveValue(0), 0);
    assert.equal(holdUpLiveValue(500), 1, "plancher 1,0 dès le départ");
  });

  it("la partie entière affichée = les points encaissés, à chaque instant", () => {
    for (let ms = 1; ms <= HOLD_UP_MAX_RUN_MS; ms += 13) {
      const shown = formatHoldUpLive(holdUpLiveValue(ms));
      assert.equal(Number(shown.split(",")[0]), holdUpPot(ms), `à ${ms} ms : ${shown} ≠ ${holdUpPot(ms)}`);
    }
  });

  it("le chiffre bouge : après le plancher « 1,0 », jamais plus de 0,6 s figé", () => {
    // Plancher du barème (1 point minimum) : 1,0 jusqu'à ~2,2 s, puis ça monte.
    const floorEnd = holdUpMsForPoints(1);
    assert.ok(floorEnd > 2100 && floorEnd < 2300);
    let last = formatHoldUpLive(holdUpLiveValue(floorEnd));
    let since = floorEnd;
    for (let ms = floorEnd; ms <= HOLD_UP_MAX_RUN_MS; ms += 10) {
      const text = formatHoldUpLive(holdUpLiveValue(ms));
      if (text !== last) {
        assert.ok(ms - since <= 600, `figé ${ms - since} ms sur ${last}`);
        last = text;
        since = ms;
      }
    }
  });

  it("le miroir SQL utilise le même barème et le même tirage", () => {
    const sql = read("supabase/feature-holdup-bunker-02-holdup.sql");
    assert.ok(
      sql.includes("floor(0.3 * ((p_ms / 1000.0) + 0.24 * (p_ms / 1000.0) * (p_ms / 1000.0)))"),
      "holdup_pot : barème ×0,3 attendu"
    );
    assert.match(sql, /1 \+ random\(\) \* 29/);
    assert.match(sql, /ceil\(1000 \* \(sqrt\(1 \+ 0\.96 \* v_points \/ 0\.3\) - 1\) \/ 0\.48\)/);
  });
});

describe("Hold Up — bombe illisible côté téléphone", () => {
  const sql = read("supabase/feature-holdup-bunker-02-holdup.sql");

  it("bomb_ms vit dans holdup_private (RLS sans policy, aucun droit client)", () => {
    assert.match(sql, /create table if not exists public\.holdup_private/);
    assert.match(sql, /alter table public\.holdup_private enable row level security/);
    assert.match(sql, /revoke all on table public\.holdup_private from anon, authenticated/);
    assert.doesNotMatch(sql, /create policy[^;]*holdup_private/i);
  });

  it("l'état publié pendant la manche ne contient pas la bombe", () => {
    const arm = sql.slice(sql.indexOf("function public.holdup__arm"), sql.indexOf("function public.holdup__resolve"));
    const published = arm.slice(arm.indexOf("jsonb_build_object"));
    assert.doesNotMatch(published, /bomb/i);
    // Elle n'apparaît qu'au résultat (lastRound, phase « done »).
    const resolve = sql.slice(sql.indexOf("function public.holdup__resolve"), sql.indexOf("function public.holdup__locked_row"));
    assert.match(resolve, /'bombMs', v_priv\.bomb_ms/);
    assert.match(resolve, /'phase', 'done'/);
  });

  it("le codec client ne transporte pas de champ bombe en cours de manche", () => {
    const remote = holdUpToRemote({
      lobbyStarted: true,
      runId: "r1",
      phase: "run",
      bombMs: 1234,
      bomb_ms: 1234,
      participants: [{ userId: "u1", name: "A" }],
    });
    assert.equal("bombMs" in remote, false);
    assert.equal("bomb_ms" in remote, false);
  });
});

describe("Hold Up — distinctions", () => {
  it("Sang-froid, Trouillard, Kamikaze", () => {
    const history = [
      { roundIdx: 0, gains: { a: 12, b: 2, c: 0 }, exploded: ["c"] },
      { roundIdx: 1, gains: { a: 0, b: 3, c: 0 }, exploded: ["a", "c"] },
      { roundIdx: 2, gains: { a: 7, b: 1, c: 9 }, exploded: [] },
    ];
    const { iceCold, coward, kamikaze } = computeHoldUpAwards(history);
    assert.deepEqual(iceCold, { uid: "a", value: 12 });
    assert.deepEqual(coward, { uid: "b", value: 2 });
    assert.deepEqual(kamikaze, { uid: "c", value: 2 });
  });

  it("historique vide : aucune distinction", () => {
    assert.deepEqual(computeHoldUpAwards([]), { coward: null, iceCold: null, kamikaze: null });
  });
});

// ---------------------------------------------------------------- Bunker

describe("Bunker — grille", () => {
  it("nombre de cases selon les vivants", () => {
    assert.equal(bunkerCellsFor(2), 4);
    assert.equal(bunkerCellsFor(3), 6);
    assert.equal(bunkerCellsFor(4), 9);
    assert.equal(bunkerCellsFor(6), 9);
    assert.equal(bunkerCellsFor(7), 12);
    assert.equal(bunkerCellsFor(14), 12);
  });

  it("colonnes et noms façon bataille navale", () => {
    assert.equal(bunkerCols(4), 2);
    assert.equal(bunkerCols(6), 3);
    assert.equal(bunkerCols(9), 3);
    assert.equal(bunkerCols(12), 4);
    assert.equal(bunkerCellName(0, 9), "A1");
    assert.equal(bunkerCellName(4, 9), "B2");
    assert.equal(bunkerCellName(11, 12), "D3");
    assert.equal(bunkerCellName(3, 4), "B2");
  });

  it("case au hasard jamais égale à la case exclue", () => {
    const rnd = seeded(7);
    for (let i = 0; i < 500; i += 1) {
      const c = randomBunkerCell(9, 4, rnd);
      assert.ok(c >= 0 && c < 9 && c !== 4);
    }
  });

  it("miroir SQL : mêmes paliers de cases", () => {
    const sql = read("supabase/feature-holdup-bunker-03-bunker.sql");
    const fn = sql.slice(sql.indexOf("function public.bunker_cells_for"), sql.indexOf("function public.bunker__reveal"));
    assert.match(fn, /when p_alive >= 7 then 12/);
    assert.match(fn, /when p_alive >= 4 then 9/);
    assert.match(fn, /when p_alive = 3 then 6/);
    assert.match(fn, /else 4/);
  });
});

describe("Bunker — éliminations et points", () => {
  it("survivre +10, toucher +15, toucher en fantôme +10", () => {
    assert.deepEqual({ ...BUNKER_POINTS }, { survive: 10, hit: 15, ghostHit: 10 });
  });

  it("tir croisé : les deux sautent et marquent chacun leur touche", () => {
    const r = resolveBunkerRound({
      players: [
        { uid: "a", alive: true, hide: 0, aim: 1 },
        { uid: "b", alive: true, hide: 1, aim: 0 },
        { uid: "c", alive: true, hide: 2, aim: 3 },
      ],
    });
    assert.deepEqual(r.victims.sort(), ["a", "b"]);
    assert.deepEqual(r.gains, { a: 15, b: 15, c: 10 });
    assert.equal(r.aliveAfter, 1);
  });

  it("deux tireurs sur la même case : chacun marque", () => {
    const r = resolveBunkerRound({
      players: [
        { uid: "a", alive: true, hide: 0, aim: 2 },
        { uid: "b", alive: true, hide: 1, aim: 2 },
        { uid: "c", alive: true, hide: 2, aim: 0 },
      ],
    });
    assert.deepEqual(r.victims.sort(), ["a", "c"]);
    assert.equal(r.gains.a, 15);
    assert.equal(r.gains.b, 15 + 10);
    assert.equal(r.gains.c, 15);
  });

  it("deux planqués sur la même case touchée : les deux sautent", () => {
    const r = resolveBunkerRound({
      players: [
        { uid: "a", alive: true, hide: 3, aim: 0 },
        { uid: "b", alive: true, hide: 3, aim: 1 },
        { uid: "c", alive: true, hide: 5, aim: 3 },
      ],
    });
    assert.deepEqual(r.victims.sort(), ["a", "b"]);
    assert.equal(r.gains.c, 2 * 15 + 10);
  });

  it("viser sa propre planque ne compte pas", () => {
    const r = resolveBunkerRound({
      players: [
        { uid: "a", alive: true, hide: 2, aim: 2 },
        { uid: "b", alive: true, hide: 1, aim: 0 },
      ],
    });
    assert.deepEqual(r.victims, []);
    assert.deepEqual(r.gains, { a: 10, b: 10 });
  });

  it("fantôme : vise encore, 10 pts par touche, ne peut pas être touché", () => {
    const r = resolveBunkerRound({
      players: [
        { uid: "g", alive: false, hide: null, aim: 1 },
        { uid: "a", alive: true, hide: 1, aim: 4 },
        { uid: "b", alive: true, hide: 4, aim: 5 },
      ],
    });
    assert.deepEqual(r.victims.sort(), ["a", "b"]);
    assert.equal(r.gains.g, 10);
    assert.equal(r.gains.a, 15);
    assert.equal(r.gains.b, 0);
    assert.equal(r.aliveAfter, 0);
  });

  it("sans cible (temps écoulé) : survivre rapporte quand même", () => {
    const r = resolveBunkerRound({
      players: [
        { uid: "a", alive: true, hide: 0, aim: null },
        { uid: "b", alive: true, hide: 1, aim: null },
      ],
    });
    assert.deepEqual(r.gains, { a: 10, b: 10 });
    assert.equal(r.aliveAfter, 2);
  });

  it("fin : dernière manche jouée ou un seul survivant (ou aucun)", () => {
    assert.equal(isBunkerOver({ roundIdx: 4, roundCount: 5, aliveAfter: 3 }), true);
    assert.equal(isBunkerOver({ roundIdx: 1, roundCount: 5, aliveAfter: 1 }), true);
    assert.equal(isBunkerOver({ roundIdx: 1, roundCount: 5, aliveAfter: 0 }), true);
    assert.equal(isBunkerOver({ roundIdx: 1, roundCount: 5, aliveAfter: 2 }), false);
    assert.deepEqual(BUNKER_ROUND_PRESETS, [3, 5, 7]);
  });

  it("miroir SQL : mêmes points et même fin de partie", () => {
    const sql = read("supabase/feature-holdup-bunker-03-bunker.sql");
    const reveal = sql.slice(sql.indexOf("function public.bunker__reveal"), sql.indexOf("function public.bunker__locked_row"));
    assert.ok(reveal.includes("v_hits * (case when v_is_alive then 15 else 10 end)"));
    assert.ok(reveal.includes("then 10 else 0 end"));
    assert.ok(reveal.includes("(v_round + 1) >= v_count or v_alive_after <= 1"));
  });
});

// ---------------------------------------------------------------- Joueur parti

describe("Joueur parti en cours de partie", () => {
  const session = {
    participants: [
      { userId: "a", name: "Ana" },
      { userId: "b", name: "Bob" },
      { userId: "c", name: "Cid" },
    ],
  };

  it("seuls les participants encore dans le salon comptent (miroir holdup_present_uids)", () => {
    const lobby = [{ userId: "a", name: "Ana" }, { userId: "c", name: "Cid" }, { userId: "z", name: "Zoé" }];
    assert.deepEqual(partyPresentUids(session, lobby), ["a", "c"]);
  });

  it("Bunker : un joueur parti ne tire plus et ne marque plus", () => {
    const present = new Set(partyPresentUids(session, [{ userId: "a" }, { userId: "c" }]));
    const all = [
      { uid: "a", alive: true, hide: 0, aim: 2 },
      { uid: "b", alive: true, hide: 1, aim: 0 }, // parti : son tir sur « a » ne compte pas
      { uid: "c", alive: true, hide: 2, aim: 1 },
    ];
    const r = resolveBunkerRound({ players: all.filter((p) => present.has(p.uid)) });
    assert.deepEqual(r.victims, ["c"]);
    assert.equal("b" in r.gains, false);
    assert.equal(r.gains.a, 15 + 10);
    assert.equal(r.aliveAfter, 1);
  });

  it("SQL : la résolution et l'attente ne portent que sur les présents", () => {
    const hu = read("supabase/feature-holdup-bunker-02-holdup.sql");
    const bk = read("supabase/feature-holdup-bunker-03-bunker.sql");
    assert.match(hu, /from public\.lobby_members/);
    assert.match(hu.slice(hu.indexOf("function public.holdup_set_hold")), /holdup_present_uids/);
    assert.match(bk.slice(bk.indexOf("function public.bunker__reveal")), /holdup_present_uids/);
    assert.match(bk.slice(bk.indexOf("function public.bunker_submit_pick")), /holdup_present_uids/);
  });
});

// ---------------------------------------------------------------- Verrou Maître de soirée

describe("Verrou Maître de soirée", () => {
  beforeEach(() => {
    supabaseConfigured = true;
    const st = getState();
    st.user = { id: "u-host", hostPack: false };
    st.supabaseUserId = "u-host";
    st.lobby = { id: "L1", hostId: "u-host", hostPack: false, participants: [] };
  });

  it("14 jeux au catalogue, Hold Up et Bunker marqués premium", () => {
    assert.equal(GAMES_AVAILABLE.length, 14);
    const premium = GAMES_AVAILABLE.filter((g) => g.premium).map((g) => g.id).sort();
    assert.deepEqual(premium, ["bunker-prep", "holdup-prep"]);
  });

  it("grille 2 colonnes : Hold Up et Bunker jamais sur la même ligne ni côte à côte", () => {
    const ids = GAMES_AVAILABLE.map((g) => g.id);
    const hu = ids.indexOf("holdup-prep");
    const bk = ids.indexOf("bunker-prep");
    assert.equal(hu, 2);
    assert.equal(bk, 9);
    assert.notEqual(Math.floor(hu / 2), Math.floor(bk / 2));
  });

  it("écran d'offre = page de menu, pas une partie (‹ sans « Arrêter la partie », pas de renvoi auto)", async () => {
    const { isPassiveChromeScreen } = await import("../js/core/gameSync.js");
    assert.equal(isPassiveChromeScreen("premium-game"), true);
    const src = read("js/core/gameSync.js");
    const menu = src.slice(src.indexOf("const MENU_SCREENS"), src.indexOf("]);", src.indexOf("const MENU_SCREENS")));
    assert.match(menu, /"premium-game"/);
  });

  it("tuile verrouillée : cadenas posé sur le logo (hors du flou), plus de badge sous le texte", () => {
    const sel = read("js/screens/gameSelect.js");
    assert.match(sel, /game-tile__premium-lock/);
    assert.doesNotMatch(sel, /badge--premium/);
    const css = read("css/screens.css");
    assert.match(css, /\.game-tile--locked \.game-tile__logo-inner > \*\{ filter:blur/);
    assert.doesNotMatch(css, /\.badge--premium/);
  });

  it("hôte sans pack : tuiles verrouillées, retirées de la roulette", () => {
    assert.equal(salonHasHostPack(), false);
    assert.equal(isPremiumTileLocked("holdup-prep"), true);
    assert.equal(isPremiumTileLocked("bunker-prep"), true);
    assert.equal(isPremiumTileLocked("clutch-prep"), false);
    const ids = filterUnlockedCatalogGames(GAMES_AVAILABLE).map((g) => g.id);
    assert.equal(ids.length, 12);
    assert.equal(ids.includes("holdup-prep"), false);
  });

  it("hôte avec pack : tout est ouvert", () => {
    getState().user.hostPack = true;
    assert.equal(salonHasHostPack(), true);
    assert.equal(isPremiumTileLocked("holdup-prep"), false);
    assert.equal(filterUnlockedCatalogGames(GAMES_AVAILABLE).length, 14);
  });

  it("invité : suit le pack de l'hôte du salon, pas le sien", () => {
    const st = getState();
    st.supabaseUserId = "u-guest";
    st.user = { id: "u-guest", hostPack: true };
    st.lobby.hostPack = false;
    assert.equal(salonHasHostPack(), false, "un Maître invité ne débloque pas le salon d'un autre");
    st.user = { id: "u-guest", hostPack: false };
    st.lobby.hostPack = true;
    assert.equal(salonHasHostPack(), true, "invité gratuit quand l'hôte a le pack");
  });

  it("compte invité (mode guest) : jamais de pack propre", () => {
    const st = getState();
    st.user = { id: "u-host", isGuest: true, hostPack: true };
    assert.equal(salonHasHostPack(), false);
  });

  it("erreur serveur reconnue pour ouvrir l'écran d'offre", () => {
    assert.equal(isPremiumHostPackError(new Error("PREMIUM_HOST_PACK_REQUIRED")), true);
    assert.equal(isPremiumHostPackError({ message: "P0001: PREMIUM_HOST_PACK_REQUIRED" }), true);
    assert.equal(isPremiumHostPackError(new Error("autre")), false);
  });

  it("SQL : trigger sur game_sessions, pack de l'HÔTE du salon, testeurs = host_pack", () => {
    const sql = read("supabase/feature-holdup-bunker-01-sessions.sql");
    const fn = sql.slice(sql.indexOf("function public.game_sessions_require_host_pack"));
    assert.ok(fn.includes("NEW.game_id not in ('holdup', 'bunker')"));
    assert.match(fn, /lobbies/);
    assert.match(fn, /host_id/);
    assert.match(fn, /host_pack/);
    assert.match(fn, /PREMIUM_HOST_PACK_REQUIRED/);
    assert.match(fn, /auth\.uid\(\) is null/);
    assert.match(sql, /before insert or update[\s\S]*on public\.game_sessions/);
  });

  it("écran d'offre dédié (pas d'alerte) réutilisant purchaseHost", () => {
    const screen = read("js/screens/premiumGame.js");
    assert.match(screen, /purchaseHost/);
    assert.match(screen, /restoreHost/);
    assert.match(read("js/main.js"), /registerScreen\("premium-game", mountPremiumGame\)/);
    const restart = read("js/core/restartGame.js");
    assert.match(restart, /requirePremiumGameAccess/);
    assert.match(restart, /openPremiumGameOffer/);
  });

  it("aucune limite de joueurs propre à ces jeux (défaut appli)", () => {
    const prep = read("js/screens/partyGamePrep.js");
    assert.match(prep, /DEFAULT_PREP_MIN_PLAYERS/);
    assert.doesNotMatch(prep, /maxPlayers/);
    assert.doesNotMatch(read("js/screens/bunkerPrep.js"), /minPlayers/);
  });
});

// ---------------------------------------------------------------- Codec

describe("Codec de session Hold Up / Bunker", () => {
  it("prépa : ready par pseudo localement ↔ par uid à distance", () => {
    const st = getState();
    st.lobby = {
      id: "L1",
      hostId: "u1",
      participants: [
        { name: "Ana", userId: "u1" },
        { name: "Bob", userId: "u2" },
      ],
    };
    const remote = holdUpToRemote({ ready: { Ana: true, Bob: false }, roundCount: 7 });
    assert.equal(remote.roundCount, 7);
    assert.equal(remote.lobbyStarted, false);
    assert.equal("phase" in remote, false);
    const back = holdUpFromRemote(remote);
    assert.equal(back.roundCount, 7);
    assert.equal(back.ready.Ana, true);
  });

  it("en partie : champs de jeu recopiés tels quels (clés uid)", () => {
    const remote = {
      lobbyStarted: true,
      runId: "run-1",
      roundCount: 3,
      participants: [{ userId: "u1", name: "Ana" }],
      roundIdx: 2,
      phase: "pick",
      alive: { u1: true, u2: false },
      cells: 9,
      done: { u1: true },
      matchScores: { u1: 25 },
      history: [{ roundIdx: 0, victims: [], gains: { u1: 10 } }],
      finished: false,
    };
    const local = bunkerFromRemote(remote);
    assert.equal(local.phase, "pick");
    assert.deepEqual(local.alive, { u1: true, u2: false });
    assert.equal(local.cells, 9);
    assert.deepEqual(local.matchScores, { u1: 25 });
    const again = bunkerToRemote(local);
    assert.equal(again.runId, "run-1");
    assert.deepEqual(again.done, { u1: true });
    assert.equal(again.history.length, 1);
  });
});

// ---------------------------------------------------------------- Rollback

describe("SQL — rollback complet", () => {
  const files = [
    "supabase/feature-holdup-bunker-01-sessions.sql",
    "supabase/feature-holdup-bunker-02-holdup.sql",
    "supabase/feature-holdup-bunker-03-bunker.sql",
  ].map(read);
  const rollback = read("supabase/tests/feature-holdup-bunker-rollback.sql");
  const SHARED = new Set([
    "game_session_state_key",
    "game_session_expected_game_id",
    "contribute_game_session_player",
    "apply_acting_host_play",
    "complete_game_session_as_actor",
    "reveal_poll_allowed_game_ids",
    "signature_carnet_allowed_games",
  ]);

  function created(sql) {
    const out = [];
    for (const m of sql.matchAll(/create or replace function public\.([a-z0-9_]+)\s*\(([^)]*)\)/g)) {
      const types = m[2]
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => p.replace(/\s+default\s+.*$/i, "").split(/\s+/).slice(1).join(" "));
      out.push({ name: m[1], sig: `${m[1]}(${types.join(", ")})` });
    }
    return out;
  }

  it("chaque nouvelle fonction est supprimée avec sa signature exacte", () => {
    for (const { name, sig } of files.flatMap(created)) {
      if (SHARED.has(name)) continue;
      assert.ok(
        rollback.includes(`drop function if exists public.${sig};`),
        `rollback : drop manquant pour ${sig}`
      );
    }
  });

  it("les 7 fonctions partagées reviennent à la version production (12 jeux)", () => {
    for (const name of SHARED) {
      assert.ok(rollback.includes(`create or replace function public.${name}(`), `restauration manquante : ${name}`);
    }
    const restored = rollback.slice(rollback.indexOf("create or replace function"));
    assert.doesNotMatch(restored, /holdup|bunker/i);
  });

  it("trigger et tables privées supprimés, aucune donnée existante touchée", () => {
    assert.match(rollback, /drop trigger if exists game_sessions_require_host_pack on public\.game_sessions/);
    assert.match(rollback, /drop table if exists public\.holdup_private/);
    assert.match(rollback, /drop table if exists public\.bunker_private/);
    // Hors corps de fonctions (exécuté à la migration) : aucune suppression de données.
    const forward = files.join("\n").replace(/\$function\$[\s\S]*?\$function\$/g, "");
    assert.doesNotMatch(forward, /\bdelete from\b|\btruncate\b|\bdrop table\b|\bupdate public\./i);
    const rollbackTop = rollback.replace(/\$function\$[\s\S]*?\$function\$/g, "");
    assert.doesNotMatch(rollbackTop, /\bdelete from\b|\btruncate\b|\bupdate public\./i);
  });

  it("allowlist sondages : 14 jeux, mêmes ids que le catalogue", () => {
    const fn = files[0].slice(files[0].indexOf("function public.reveal_poll_allowed_game_ids"));
    const block = fn.slice(0, fn.indexOf("$function$;"));
    for (const g of GAMES_AVAILABLE) assert.match(block, new RegExp(`'${g.id}'`));
  });
});

// ---------------------------------------------------------------- Parties simulées

describe("Partie complète simulée — Hold Up (5 manches, 4 joueurs)", () => {
  it("scores cohérents, bombe respectée, distinctions et classement", () => {
    const rnd = seeded(2026);
    const players = ["ana", "bob", "cid", "dan"];
    // Style de chaque joueur : instant de lâcher visé (points), dan ne lâche jamais.
    const target = { ana: 4, bob: 9, cid: 16, dan: Infinity };
    const matchScores = Object.fromEntries(players.map((p) => [p, 0]));
    const history = [];
    for (let round = 0; round < 5; round += 1) {
      const { bombMs } = drawHoldUpBomb(rnd);
      const gains = {};
      const exploded = [];
      for (const p of players) {
        const releaseMs = Number.isFinite(target[p]) ? holdUpMsForPoints(target[p]) : Infinity;
        if (releaseMs < bombMs) {
          gains[p] = holdUpPot(releaseMs);
        } else {
          gains[p] = 0;
          exploded.push(p);
        }
        matchScores[p] += gains[p];
      }
      history.push({ roundIdx: round, boomPts: holdUpPot(bombMs), gains, exploded });
      // Personne n'encaisse plus que la bombe.
      for (const p of players) assert.ok(gains[p] <= holdUpPot(bombMs));
    }
    assert.equal(matchScores.dan, 0, "ne jamais lâcher = toujours exploser");
    assert.equal(history.every((r) => r.exploded.includes("dan")), true);
    for (const p of players) {
      assert.equal(matchScores[p], history.reduce((s, r) => s + r.gains[p], 0));
    }
    const awards = computeHoldUpAwards(history);
    assert.equal(awards.kamikaze.uid, "dan");
    assert.equal(awards.kamikaze.value, 5);
    assert.equal(awards.coward.uid, "ana");
    assert.ok(awards.iceCold.value >= 9);
    const ranking = [...players].sort((a, b) => matchScores[b] - matchScores[a]);
    assert.equal(ranking.at(-1), "dan");
  });
});

describe("Partie complète simulée — Bunker (7 manches, 6 joueurs)", () => {
  it("éliminations, fantômes, fin anticipée ou après la dernière manche", () => {
    const rnd = seeded(77);
    const uids = ["a", "b", "c", "d", "e", "f"];
    const alive = Object.fromEntries(uids.map((u) => [u, true]));
    const scores = Object.fromEntries(uids.map((u) => [u, 0]));
    const roundCount = 7;
    let rounds = 0;
    let over = false;
    for (let round = 0; round < roundCount && !over; round += 1) {
      const aliveCount = uids.filter((u) => alive[u]).length;
      const cells = bunkerCellsFor(aliveCount);
      const players = uids.map((uid) => {
        if (!alive[uid]) return { uid, alive: false, hide: null, aim: Math.floor(rnd() * cells) };
        const hide = Math.floor(rnd() * cells);
        return { uid, alive: true, hide, aim: randomBunkerCell(cells, hide, rnd) };
      });
      const r = resolveBunkerRound({ players });
      for (const v of r.victims) {
        assert.equal(alive[v], true, "un fantôme ne peut pas être éliminé");
        alive[v] = false;
      }
      for (const [uid, g] of Object.entries(r.gains)) {
        assert.ok(g >= 0);
        if (!players.find((p) => p.uid === uid).alive) assert.equal(g % BUNKER_POINTS.ghostHit, 0);
        scores[uid] += g;
      }
      assert.equal(r.aliveAfter, uids.filter((u) => alive[u]).length);
      over = isBunkerOver({ roundIdx: round, roundCount, aliveAfter: r.aliveAfter });
      rounds += 1;
    }
    assert.equal(over, true);
    const survivors = uids.filter((u) => alive[u]);
    assert.ok(rounds === roundCount || survivors.length <= 1);
    // Chaque manche survécue rapporte 10 : un survivant a au moins 10 × manches jouées.
    for (const u of survivors) assert.ok(scores[u] >= BUNKER_POINTS.survive * rounds);
  });
});
