import {
  allHoldUpReady,
  getHoldUpEntryScreen,
  getHoldUpSession,
  markHoldUpLobbyStarted,
  setHoldUpReady,
  setHoldUpRoundCount,
} from "../core/holdUpSession.js";
import { HOLD_UP_DEFAULT_ROUNDS, HOLD_UP_ROUND_PRESETS } from "../../data/holdUp.js";
import { mountPartyGamePrep } from "./partyGamePrep.js";

export function mountHoldUpPrep(app) {
  return mountPartyGamePrep(app, {
    prepScreen: "holdup-prep",
    gameScreen: "holdup",
    rulesKey: "holdup",
    title: "Hold Up",
    prefix: "holdup",
    intro:
      "Tout le monde garde le doigt posé, le compteur de points grimpe. Ça explose au hasard entre 1 et 30 points : lâche avant le boom pour encaisser.",
    presets: HOLD_UP_ROUND_PRESETS,
    defaultRounds: HOLD_UP_DEFAULT_ROUNDS,
    // Attente des doigts + 3-2-1 + compteur (≤ 18,4 s) + résultat.
    roundSecRange: [15, 35],
    accountHint: "Chacun joue sur son téléphone, connecté à un compte.",
    getSession: getHoldUpSession,
    getEntryScreen: getHoldUpEntryScreen,
    setRoundCount: setHoldUpRoundCount,
    setReady: setHoldUpReady,
    allReady: allHoldUpReady,
    markStarted: markHoldUpLobbyStarted,
  });
}
