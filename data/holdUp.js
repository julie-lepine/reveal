// HOLD UP 💣 — tout le monde garde le doigt posé, un compteur de points monte,
// une bombe explose à un moment secret. Lâche avant pour encaisser ce qu'affiche
// le compteur ; encore posé au boom : 0 pour la manche.
//
// Barème (×0,3 du prototype) : pot(s) = max(1, floor(0,3·(s + 0,24·s²))) pour s > 0.
// La bombe est tirée uniformément en POINTS entre 1 et 30 (miroir SQL, voir
// supabase/feature-holdup-bunker-02-holdup.sql). Max ≈ 18,4 s de compteur.

export const HOLD_UP_ROUND_PRESETS = [3, 5, 7];
export const HOLD_UP_DEFAULT_ROUNDS = 5;

/** Multiplicateur appliqué au barème du prototype. */
export const HOLD_UP_SCALE = 0.3;

/** Bornes de la bombe, en points. */
export const HOLD_UP_BOMB_MIN_POINTS = 1;
export const HOLD_UP_BOMB_MAX_POINTS = 30;

/** Décompte 3-2-1 quand tout le monde tient (serveur : run_start_at = maintenant + 2100 ms). */
export const HOLD_UP_COUNTDOWN_MS = 2100;
export const HOLD_UP_COUNTDOWN_STEP_MS = 700;

/** Tolérance réseau du serveur (claim borné à [écoulé − 500, écoulé]). */
export const HOLD_UP_TOLERANCE_MS = 500;

/** Hôte : bouton « Lancer avec ceux qui tiennent » après ce délai d'attente. */
export const HOLD_UP_FORCE_START_AFTER_MS = 8000;

/** Points affichés après `ms` millisecondes de compteur (miroir de holdup_pot). */
export function holdUpPot(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const s = n / 1000;
  return Math.max(1, Math.floor(HOLD_UP_SCALE * (s + 0.24 * s * s)));
}

/** Instant (ms) où le compteur atteint `points` (inverse continu du barème). */
export function holdUpMsForPoints(points) {
  const v = Number(points);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.ceil((1000 * (Math.sqrt(1 + (0.96 * v) / HOLD_UP_SCALE) - 1)) / 0.48);
}

/** Tirage de la bombe (miroir de holdup__arm) : renvoie { points, bombMs }. */
export function drawHoldUpBomb(random = Math.random) {
  const span = HOLD_UP_BOMB_MAX_POINTS - HOLD_UP_BOMB_MIN_POINTS;
  const points = HOLD_UP_BOMB_MIN_POINTS + random() * span;
  return { points, bombMs: holdUpMsForPoints(points) };
}

/** Durée maximale possible d'une manche (bombe à 30 points). */
export const HOLD_UP_MAX_RUN_MS = holdUpMsForPoints(HOLD_UP_BOMB_MAX_POINTS);

/**
 * Valeur continue du compteur (une décimale à l'écran). Sa partie entière vaut
 * toujours holdUpPot(ms) : c'est ce qu'on encaisse en lâchant.
 */
export function holdUpLiveValue(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const s = n / 1000;
  return Math.max(1, HOLD_UP_SCALE * (s + 0.24 * s * s));
}

/** Compteur en direct : une décimale tronquée (« 7,8 » → on encaisse 7). */
export function formatHoldUpLive(value) {
  const tenths = Math.floor(Math.max(0, Number(value) || 0) * 10 + 1e-9);
  return `${Math.floor(tenths / 10)},${tenths % 10}`;
}

/** Points encaissés, bombes, scores : entiers. */
export function formatHoldUpPoints(points) {
  const n = Math.max(0, Math.floor(Number(points) || 0));
  return String(n);
}

/** Texte d'annonce affiché avant chaque manche. */
export const HOLD_UP_BOMB_ANNOUNCE = "Ça explose au hasard entre 1 et 30 points.";

/**
 * Distinctions de fin de partie à partir de l'historique des manches.
 * - Trouillard : a encaissé le plus petit total en lâchant (moyenne des encaissements la plus basse).
 * - Sang-froid : plus gros encaissement réussi sur une manche.
 * - Kamikaze : a sauté le plus souvent avec la bombe.
 * @param {Array<{gains?:object, exploded?:string[]}>} history
 * @returns {{ coward: {uid:string,value:number}|null, iceCold: {uid:string,value:number}|null, kamikaze: {uid:string,value:number}|null }}
 */
export function computeHoldUpAwards(history = []) {
  const cashes = new Map();
  const booms = new Map();
  let iceCold = null;
  for (const round of Array.isArray(history) ? history : []) {
    const exploded = new Set(Array.isArray(round?.exploded) ? round.exploded.map(String) : []);
    for (const [uid, value] of Object.entries(round?.gains || {})) {
      const pts = Number(value) || 0;
      if (exploded.has(uid)) continue;
      if (pts <= 0) continue;
      const list = cashes.get(uid) || [];
      list.push(pts);
      cashes.set(uid, list);
      if (!iceCold || pts > iceCold.value) iceCold = { uid, value: pts };
    }
    for (const uid of exploded) booms.set(uid, (booms.get(uid) || 0) + 1);
  }
  let coward = null;
  for (const [uid, list] of cashes) {
    const avg = list.reduce((a, b) => a + b, 0) / list.length;
    if (!coward || avg < coward.value) coward = { uid, value: Math.round(avg * 10) / 10 };
  }
  let kamikaze = null;
  for (const [uid, count] of booms) {
    if (!kamikaze || count > kamikaze.value) kamikaze = { uid, value: count };
  }
  if (coward && iceCold && coward.uid === iceCold.uid && cashes.size > 1) {
    // Même joueur partout : on garde le titre le plus parlant (Sang-froid).
    coward = null;
  }
  return { coward, iceCold, kamikaze };
}
