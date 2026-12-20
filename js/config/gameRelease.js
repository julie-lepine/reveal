/**
 * Sortie de Hold Up et Bunker : UN SEUL interrupteur.
 *
 * `false` → les 2 jeux sont absents du catalogue, de la roulette, des sondages,
 * de la carte Maître de soirée et de la politique in-app, et ne se lancent plus.
 * Le code, les écrans et le SQL restent en place.
 * Pour les sortir : passer à `true` (puis textes stores : docs/STORE_HOLDUP_BUNKER.md).
 *
 * Test sur le site web uniquement : ouvrir avec `?labs=1` (valable pour l'onglet).
 * Seul l'hôte en a besoin, les invités suivent la partie. Sans effet dans l'app native.
 */
import { isNativeApp } from "../core/platform.js";

export const PARTY_GAMES_RELEASED = false;

const LABS_KEY = "reveal-labs";

function webLabsEnabled() {
  try {
    if (isNativeApp()) return false;
    const param = new URLSearchParams(globalThis.location?.search || "").get("labs");
    if (param === "1") globalThis.sessionStorage?.setItem(LABS_KEY, "1");
    if (param === "0") globalThis.sessionStorage?.removeItem(LABS_KEY);
    return param === "1" || (param !== "0" && globalThis.sessionStorage?.getItem(LABS_KEY) === "1");
  } catch {
    return false;
  }
}

/** Hold Up et Bunker sont-ils proposés sur cet appareil ? */
export const PARTY_GAMES_VISIBLE = PARTY_GAMES_RELEASED || webLabsEnabled();

const PARTY_SESSION_GAME_IDS = new Set(["holdup", "bunker"]);

/** game_id session d'un jeu pas encore sorti : ni lancement, ni « Recommencer ». */
export function isUnreleasedSessionGame(gameId) {
  return !PARTY_GAMES_VISIBLE && PARTY_SESSION_GAME_IDS.has(String(gameId || ""));
}
