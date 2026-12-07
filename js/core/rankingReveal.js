/**
 * Révélation animée des classements (reprise de Hold Up et Bunker) :
 * les lignes arrivent une à une, du dernier au premier, le premier en dernier.
 *
 * Les écrans se redessinent souvent (sync multijoueur) : l'animation ne se
 * rejoue que si le classement a changé depuis la dernière fois qu'on l'a
 * montré dans le même emplacement.
 */

/** Écart entre deux lignes (ms). */
export const RANKING_REVEAL_STEP_MS = 180;

const lastShown = new Map();

/** Signature stable d'un classement (pseudo → score). */
export function rankingSignature(entries = []) {
  return (entries || [])
    .map((e) => `${String(e?.name ?? "")}:${Number(e?.score) || 0}`)
    .join("|");
}

/**
 * Vrai si ce classement n'a pas encore été montré dans `slot`.
 * Un classement tout à zéro ne s'anime pas (scores pas encore arrivés).
 */
export function shouldRevealRanking(slot, entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length || list.every((e) => !(Number(e?.score) > 0))) return false;
  const sig = rankingSignature(list);
  if (lastShown.get(slot) === sig) return false;
  lastShown.set(slot, sig);
  return true;
}

/**
 * Attributs d'une ligne : classe + délai (ligne i sur n, du dernier au premier).
 * Vide quand on n'anime pas.
 */
export function rankingRevealAttrs(i, n, animate) {
  if (!animate) return { cls: "", style: "" };
  const delay = Math.max(0, n - 1 - i) * RANKING_REVEAL_STEP_MS;
  return { cls: " rank-reveal", style: ` style="--party-delay:${delay}ms"` };
}

/** @internal tests */
export function resetRankingRevealMemo() {
  lastShown.clear();
}
