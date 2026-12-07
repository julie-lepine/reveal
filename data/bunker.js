// BUNKER 🛡️ — chaque joueur vivant choisit en secret une case où se planquer
// et une case à viser. Révélation : qui visait où, qui était où, qui saute.
// Les éliminés deviennent des fantômes qui continuent de viser.
//
// Miroir exact de bunker__reveal (supabase/feature-holdup-bunker-03-bunker.sql).

export const BUNKER_ROUND_PRESETS = [3, 5, 7];
export const BUNKER_DEFAULT_ROUNDS = 5;

/** Temps de choix affiché (s'arrête à 0 : choix au hasard pour la cachette). */
export const BUNKER_PICK_MS = 15000;
/** Le serveur accepte la révélation forcée 18 s après le début des choix. */
export const BUNKER_SERVER_FORCE_MS = 18000;
/** L'hôte demande la révélation à 20 s (marge réseau). */
export const BUNKER_HOST_FORCE_MS = 20000;

/** Étapes de la révélation (cases visées → qui était où → éliminations). */
export const BUNKER_REVEAL_STEP_MS = 1600;

export const BUNKER_POINTS = Object.freeze({
  survive: 10,
  hit: 15,
  ghostHit: 10,
});

/** Nombre de cases selon le nombre de vivants. */
export function bunkerCellsFor(alive) {
  const a = Number(alive) || 0;
  if (a >= 7) return 12;
  if (a >= 4) return 9;
  if (a === 3) return 6;
  return 4;
}

/** Colonnes de la grille (12 → 4, 4 → 2, sinon 3). */
export function bunkerCols(cells) {
  if (cells === 12) return 4;
  if (cells === 4) return 2;
  return 3;
}

/** Nom de case façon bataille navale : A1, B1… */
export function bunkerCellName(index, cells) {
  const cols = bunkerCols(cells);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0) return "?";
  return `${"ABCD"[i % cols]}${Math.floor(i / cols) + 1}`;
}

/**
 * Résout une manche (miroir de bunker__reveal, hors tirage au hasard).
 * @param {{ players: Array<{ uid: string, alive: boolean, hide: number|null, aim: number|null }> }} input
 *   `hide` déjà complété pour les vivants (hasard côté serveur si absent).
 * @returns {{ victims: string[], gains: Record<string, number>, aliveAfter: number }}
 */
export function resolveBunkerRound({ players = [] } = {}) {
  const hid = new Map();
  const aims = new Map();
  for (const p of players) {
    if (p.alive && Number.isInteger(p.hide)) hid.set(p.uid, p.hide);
    const aimOk =
      Number.isInteger(p.aim) && (!p.alive || p.aim !== p.hide);
    aims.set(p.uid, aimOk ? p.aim : null);
  }
  const victims = [];
  for (const [uid, cell] of hid) {
    for (const [shooter, aim] of aims) {
      if (shooter !== uid && aim === cell) {
        victims.push(uid);
        break;
      }
    }
  }
  const victimSet = new Set(victims);
  const gains = {};
  let aliveAfter = 0;
  for (const p of players) {
    const isAlive = hid.has(p.uid);
    const aim = aims.get(p.uid);
    let hits = 0;
    if (aim != null) {
      for (const v of victims) {
        if (v !== p.uid && hid.get(v) === aim) hits += 1;
      }
    }
    const survived = isAlive && !victimSet.has(p.uid);
    gains[p.uid] =
      hits * (isAlive ? BUNKER_POINTS.hit : BUNKER_POINTS.ghostHit) +
      (survived ? BUNKER_POINTS.survive : 0);
    if (survived) aliveAfter += 1;
  }
  return { victims, gains, aliveAfter };
}

/** Partie finie : toutes les manches jouées ou un seul survivant (ou aucun). */
export function isBunkerOver({ roundIdx, roundCount, aliveAfter }) {
  return Number(roundIdx) + 1 >= Number(roundCount) || Number(aliveAfter) <= 1;
}

/** Case au hasard différente de `exclude` (cible tirée à 0 s : aucune). */
export function randomBunkerCell(cells, exclude = null, random = Math.random) {
  const n = Math.max(1, Number(cells) || 1);
  if (exclude == null || n === 1) return Math.floor(random() * n);
  const pick = Math.floor(random() * (n - 1));
  return pick >= exclude ? pick + 1 : pick;
}
