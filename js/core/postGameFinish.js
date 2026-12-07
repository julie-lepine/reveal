/**
 * Message de l'hôte quand l'envoi de la fin de partie (« Voir les résultats ») a échoué :
 * il reste sur l'écran du jeu, comme les invités, et peut réessayer.
 */
export const POST_GAME_FINISH_FAILED_LABEL = "Les résultats ne sont pas partis, réessaie !";

/**
 * Message de l'hôte quand le passage à la manche suivante n'a pas pu être envoyé :
 * il reste sur le verdict, comme les invités, et peut réessayer.
 */
export const NEXT_ROUND_FAILED_LABEL = "La manche suivante n’est pas partie, réessaie !";

/**
 * Message de l'hôte quand l'annonce du verdict de la manche n'a pas pu être envoyée :
 * il reste sur le vote, comme les invités, et peut réessayer (« Révéler maintenant »).
 */
export const REVEAL_FAILED_LABEL = "Le verdict n’est pas parti, réessaie !";

/**
 * Message de l'hôte quand le passage au vote (Wrong Answer) n'a pas pu être envoyé :
 * il reste sur les réponses, comme les invités, et peut réessayer (« Passer au vote »).
 */
export const VOTE_START_FAILED_LABEL = "Le vote n’est pas parti, réessaie !";

/**
 * Message quand le serveur refuse l'action parce que ce téléphone n'est pas (ou plus)
 * l'hôte : « … n'est pas parti, réessaie » faisait croire à un souci de réseau.
 */
export const HOST_ONLY_LABEL = "Seul l’hôte peut lancer la suite.";

const NOT_HOST_PATTERN =
  /NOT_HOST|réservée? à l['’]h[ôo]te|réservées? à l['’]h[ôo]te|acting host play|row-level security/i;

/** L'erreur dit-elle « tu n'es pas l'hôte » (et pas « réseau / serveur en panne ») ? */
export function isNotHostError(err) {
  if (!err) return false;
  if (err.code === "42501") return true;
  const text = [err.message, err.details, err.hint, typeof err === "string" ? err : ""]
    .filter(Boolean)
    .join(" ");
  return NOT_HOST_PATTERN.test(text);
}

let lastHostDenied = false;

/** À appeler dans chaque catch d'action d'hôte : retient si le refus venait du rôle. */
export function noteHostActionError(err) {
  lastHostDenied = isNotHostError(err);
}

/** Libellé d'échec à afficher : « seul l'hôte… » si le dernier refus venait du rôle. */
export function hostFailedLabel(fallback) {
  return lastHostDenied ? HOST_ONLY_LABEL : fallback;
}
