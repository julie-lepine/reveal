import {
  allBunkerReady,
  getBunkerEntryScreen,
  getBunkerSession,
  markBunkerLobbyStarted,
  setBunkerReady,
  setBunkerRoundCount,
} from "../core/bunkerSession.js";
import { BUNKER_DEFAULT_ROUNDS, BUNKER_ROUND_PRESETS } from "../../data/bunker.js";
import { mountPartyGamePrep } from "./partyGamePrep.js";

export function mountBunkerPrep(app) {
  return mountPartyGamePrep(app, {
    prepScreen: "bunker-prep",
    gameScreen: "bunker",
    rulesKey: "bunker",
    title: "Bunker",
    prefix: "bunker",
    intro:
      "Chaque manche, choisis en secret ta planque et ta cible. Touché ? Tu deviens un fantôme qui continue de viser. La grille rétrécit avec les survivants.",
    presets: BUNKER_ROUND_PRESETS,
    defaultRounds: BUNKER_DEFAULT_ROUNDS,
    // 15 s de choix + révélation en 3 temps.
    roundSecRange: [22, 32],
    accountHint: "Chacun joue sur son téléphone, connecté à un compte.",
    getSession: getBunkerSession,
    getEntryScreen: getBunkerEntryScreen,
    setRoundCount: setBunkerRoundCount,
    setReady: setBunkerReady,
    allReady: allBunkerReady,
    markStarted: markBunkerLobbyStarted,
  });
}
