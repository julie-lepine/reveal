/**
 * Retour en haut à chaque nouvelle manche / nouvelle phase d'un jeu.
 *
 * Changer d'écran remet déjà la vue en haut (router.navigate). Mais une
 * nouvelle manche (Draw It : manche suivante, Hot Take : prise suivante…)
 * redessine le même écran : chaque joueur restait à l'endroit où il était
 * à la manche précédente et ne voyait pas tout de suite le nouveau contenu.
 *
 * On suit, pour l'écran de jeu affiché, une « étape » tirée de l'état local
 * du jeu (phase + numéro de manche). Quand elle change sur le même écran, on
 * remonte en haut après le rendu. Un simple vote ou une saisie ne change pas
 * l'étape : la vue ne bouge pas.
 */

/** Écran de jeu → clé de son état local. */
export const GAME_SCREEN_STATE_KEYS = Object.freeze({
  traitre: "traitreGame",
  hottake: "hotTakeGame",
  speedvote: "speedVoteGame",
  clutch: "clutchGame",
  holdup: "holdUpGame",
  bunker: "bunkerGame",
  drawit: "drawItGame",
  wronganswer: "wrongAnswerGame",
  truthmeter: "truthMeterGame",
  dilemma: "dilemmaGame",
  trivia: "triviaGame",
  consensus: "consensusGame",
  guesslie: "guessLie",
  tiernight: "tierNightGame",
  "tiernight-live": "tierNightLiveGame",
});

/**
 * Champs qui marquent une nouvelle étape. Volontairement restreints :
 * pas le tour de parole (Spot the fake) ni les votes, pour ne pas faire
 * sauter la vue pendant qu'on lit.
 */
const STAGE_FIELDS = ["phase", "roundIdx", "takeIdx", "questionIdx", "topicId"];

/**
 * Phases affichées comme une autre : Trivia et Consensus gardent la dernière
 * révélation pendant la fin de partie (« final ») : pas de retour en haut.
 */
const SAME_VIEW_PHASES = Object.freeze({
  trivia: { final: "reveal" },
  consensus: { final: "reveal" },
});

/**
 * @param {string|null} screen
 * @param {object} state
 * @returns {string|null} null si l'écran n'est pas un écran de jeu
 */
export function gameStageKey(screen, state) {
  const stateKey = screen ? GAME_SCREEN_STATE_KEYS[screen] : null;
  if (!stateKey) return null;
  const game = state?.[stateKey];
  if (!game || typeof game !== "object") return `${screen}|`;
  const aliases = SAME_VIEW_PHASES[screen] || {};
  return `${screen}|${STAGE_FIELDS.map((f) => {
    const v = f === "phase" && aliases[game[f]] ? aliases[game[f]] : game[f];
    return v == null || typeof v === "object" ? "" : String(v);
  }).join("|")}`;
}

/**
 * @param {{
 *   getScreen: () => string|null,
 *   getState: () => object,
 *   resetScroll: () => void,
 * }} deps
 * @returns {{
 *   onScreenEntered: (screen: string|null) => void,
 *   onStatePatched: (patch?: object) => boolean,
 * }} onStatePatched renvoie true quand on remonte
 */
export function createGameStageScrollWatcher({ getScreen, getState, resetScroll }) {
  let lastScreen = null;
  let lastKey = null;

  /** Arrivée sur un écran : on note l'étape de départ (navigate remonte déjà). */
  function onScreenEntered(screen) {
    lastScreen = screen;
    lastKey = gameStageKey(screen, getState());
  }

  function onStatePatched(patch) {
    const screen = getScreen();
    const stateKey = screen ? GAME_SCREEN_STATE_KEYS[screen] : null;
    if (!stateKey) {
      lastScreen = screen;
      lastKey = null;
      return false;
    }
    if (patch && typeof patch === "object" && screen === lastScreen && !(stateKey in patch)) {
      return false;
    }
    const key = gameStageKey(screen, getState());
    const sameScreen = screen === lastScreen;
    const changed = sameScreen && lastKey != null && key !== lastKey;
    lastScreen = screen;
    lastKey = key;
    // Changement d'écran : router.navigate remonte déjà.
    if (changed) resetScroll();
    return changed;
  }

  return { onScreenEntered, onStatePatched };
}

let installed = false;

/**
 * Branche le suivi dans l'appli (une seule fois) : écran courant du routeur,
 * mises à jour de l'état, retour en haut après rendu.
 * @param {{
 *   onScreenChange: (fn: (screen: string) => void) => void,
 *   getCurrentScreen: () => string|null,
 *   getState: () => object,
 *   setStatePatchListener: (fn: (patch: object) => void) => void,
 *   schedulePageScrollReset: () => void,
 * }} deps
 */
export function installGameStageScroll(deps) {
  if (installed) return;
  installed = true;
  const watcher = createGameStageScrollWatcher({
    getScreen: deps.getCurrentScreen,
    getState: deps.getState,
    resetScroll: () => deps.schedulePageScrollReset(),
  });
  deps.onScreenChange((screen) => watcher.onScreenEntered(screen));
  deps.setStatePatchListener((patch) => watcher.onStatePatched(patch));
}
