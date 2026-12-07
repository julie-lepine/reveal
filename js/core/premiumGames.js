/**
 * FEATURE-HOLDUP-BUNKER — jeux réservés à Maître de soirée.
 *
 * Règle : l'hôte qui lance doit avoir Maître de soirée ; les invités jouent
 * gratuitement. Les tuiles restent visibles pour tout le monde, avec un badge
 * verrou quand l'hôte du salon n'a pas le pack.
 * Autorité finale : trigger serveur game_sessions_require_host_pack
 * (feature-holdup-bunker-01-sessions.sql) → erreur PREMIUM_HOST_PACK_REQUIRED.
 */
import { isHostPack } from "./entitlements.js";
import { getLobby } from "./lobby.js";
import { getState } from "./state.js";
import { isSupabaseConfigured } from "./supabaseClient.js";

/** game_id session → tuile catalogue. */
export const PREMIUM_SESSION_GAME_TILES = Object.freeze({
  holdup: "holdup-prep",
  bunker: "bunker-prep",
});

const PREMIUM_TILE_IDS = new Set(Object.values(PREMIUM_SESSION_GAME_TILES));

export const PREMIUM_GAME_SCREEN = "premium-game";

export const PREMIUM_HOST_PACK_ERROR = "PREMIUM_HOST_PACK_REQUIRED";

export function isPremiumTileId(tileId) {
  return PREMIUM_TILE_IDS.has(String(tileId || ""));
}

export function isPremiumSessionGameId(gameId) {
  return Object.prototype.hasOwnProperty.call(PREMIUM_SESSION_GAME_TILES, String(gameId || ""));
}

function localIsLobbyHost() {
  const { lobby, supabaseUserId } = getState();
  if (!lobby) return false;
  if (supabaseUserId && lobby.hostId) return supabaseUserId === lobby.hostId;
  return Boolean(lobby.participants?.some((p) => p.isLocal && p.isHost));
}

/**
 * Le salon a-t-il accès aux jeux Maître de soirée ?
 * Hôte : son propre pack (à jour immédiatement après un achat).
 * Invité : pack de l'hôte du salon (lu avec le salon, comme le plafond 14 places).
 */
export function salonHasHostPack() {
  const lobby = getLobby();
  if (!lobby?.id || !isSupabaseConfigured()) return isHostPack();
  if (localIsLobbyHost()) return isHostPack() || lobby.hostPack === true;
  return lobby.hostPack === true;
}

export function isPremiumTileLocked(tileId) {
  return isPremiumTileId(tileId) && !salonHasHostPack();
}

/** Tuiles proposées par la roulette : sans les jeux verrouillés. */
export function filterUnlockedCatalogGames(games = []) {
  return (games || []).filter((g) => !isPremiumTileLocked(g?.id));
}

export function isPremiumHostPackError(err) {
  const msg = String(err?.message || err || "");
  return msg.includes(PREMIUM_HOST_PACK_ERROR);
}

/**
 * Garde de lancement : true si le jeu est libre ou débloqué, sinon ouvre
 * l'écran d'offre dédié et renvoie false.
 */
export async function requirePremiumGameAccess(sessionGameId) {
  if (!isPremiumSessionGameId(sessionGameId)) return true;
  if (salonHasHostPack()) return true;
  await openPremiumGameOffer(sessionGameId);
  return false;
}

export async function openPremiumGameOffer(sessionGameId) {
  const { navigate } = await import("./router.js");
  navigate(PREMIUM_GAME_SCREEN, { params: { game: String(sessionGameId || "holdup") } });
}
