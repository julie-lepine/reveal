/**
 * Hôte remplaçant confirmé par le serveur.
 *
 * Le téléphone juge l'absence de l'hôte sur sa copie du salon (dernier signal de
 * l'hôte relu plus ou moins récemment, horloge du téléphone). Le serveur juge sur
 * le signal frais et son heure à lui : les deux pouvaient diverger, un invité
 * voyait « Manche suivante » et le serveur refusait. Un invité qui se croit
 * remplaçant demande donc au serveur (is_acting_host) avant d'avoir les boutons ;
 * la réponse est gardée quelques secondes, puis redemandée.
 */

export const ACTING_HOST_CONFIRM_TTL_MS = 10 * 1000;

/**
 * @param {{
 *   rpc: (lobbyId: string) => Promise<boolean>,
 *   onChange?: () => void,
 *   now?: () => number,
 *   ttlMs?: number,
 * }} opts
 */
export function createActingHostConfirmer({
  rpc,
  onChange,
  now = () => Date.now(),
  ttlMs = ACTING_HOST_CONFIRM_TTL_MS,
}) {
  /** @type {{ key: string, ok: boolean, at: number } | null} */
  let entry = null;
  let inFlightKey = null;

  /**
   * Réponse connue pour ce salon et ce joueur (false tant que le serveur n'a pas
   * dit oui). Relance une vérification si la réponse a plus de `ttlMs`.
   */
  function check(lobbyId, uid) {
    const key = `${lobbyId}:${uid}`;
    if (!entry || entry.key !== key) entry = { key, ok: false, at: Number.NEGATIVE_INFINITY };
    if (now() - entry.at >= ttlMs && inFlightKey !== key) {
      inFlightKey = key;
      Promise.resolve()
        .then(() => rpc(lobbyId))
        .then(
          (ok) => ok === true,
          () => null // réseau : on garde la réponse d'avant, nouvel essai au prochain délai
        )
        .then((ok) => {
          if (inFlightKey === key) inFlightKey = null;
          if (!entry || entry.key !== key) return;
          const before = entry.ok;
          entry = { key, ok: ok == null ? before : ok, at: now() };
          if (entry.ok !== before) onChange?.();
        });
    }
    return entry.ok;
  }

  function reset() {
    entry = null;
    inFlightKey = null;
  }

  return { check, reset };
}
