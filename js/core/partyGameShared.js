/**
 * FEATURE-HOLDUP-BUNKER — outils communs à Hold Up et Bunker.
 * Les deux jeux sont arbitrés par le serveur : l'état de partie est indexé par
 * uid, on ne fait ici que de l'affichage (pseudos, classements) et de l'horloge.
 */
import { getLobbyParticipants } from "./lobby.js";
import { getActivePlayers } from "./players.js";
import { sortAndRankByScore } from "./competitionRank.js";
import { drawItSyncedNowMs } from "./drawItRound.js";

/** Nouvel identifiant de partie (comme Draw it !). */
export function createPartyRunId(prefix = "party") {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Snapshot des participants au lancement : joueurs prêts ayant un compte
 * (les RPC identifient chaque joueur par son uid).
 */
export function buildPartyParticipants(rosterNames = [], lobbyParticipants = getLobbyParticipants()) {
  const byName = new Map();
  for (const p of lobbyParticipants || []) {
    if (p?.name) byName.set(String(p.name), p);
  }
  const seen = new Set();
  const out = [];
  for (const raw of rosterNames || []) {
    const name = String(raw || "").trim();
    const p = byName.get(name);
    const userId = p?.userId ? String(p.userId) : "";
    if (!name || !userId || seen.has(userId)) continue;
    seen.add(userId);
    out.push({ userId, name });
  }
  return out;
}

/** Pseudo à afficher pour un uid : pseudo actuel du salon, sinon celui du lancement. */
export function partyNameForUid(session, uid, lobbyParticipants = getLobbyParticipants()) {
  const key = String(uid || "");
  const live = (lobbyParticipants || []).find((p) => String(p?.userId || "") === key);
  if (live?.name) return live.name;
  const snap = (session?.participants || []).find((p) => String(p?.userId || "") === key);
  return snap?.name || "Joueur";
}

/** Participants encore dans le salon (miroir de holdup_present_uids). */
export function partyPresentUids(session, lobbyParticipants = getLobbyParticipants()) {
  const members = new Set(
    (lobbyParticipants || []).map((p) => String(p?.userId || "")).filter(Boolean)
  );
  return (session?.participants || [])
    .map((p) => String(p?.userId || ""))
    .filter((uid) => uid && members.has(uid));
}

/** Visuel (emoji, couleur, signature) d'un joueur pour les classements. */
function visualForUid(uid, name) {
  const players = getActivePlayers() || [];
  return (
    players.find((p) => String(p?.userId || "") === String(uid)) ||
    players.find((p) => p?.name === name) ||
    null
  );
}

/**
 * Classement de la partie (tous les participants du lancement, même partis).
 * @returns {Array<{ uid: string, name: string, score: number, rank: number, emoji: string, color: string }>}
 */
export function buildPartyStandings(session) {
  const scores = session?.matchScores || {};
  const entries = (session?.participants || []).map((p) => {
    const uid = String(p.userId);
    const name = partyNameForUid(session, uid);
    const visual = visualForUid(uid, name);
    return {
      ...(visual || {}),
      uid,
      name,
      score: Number(scores[uid]) || 0,
      emoji: visual?.emoji || "🙂",
      color: visual?.color || "#888",
    };
  });
  return sortAndRankByScore(entries, (e) => e.score);
}

/** Vibration courte si l'appareil la permet (aucun réglage dédié). */
export function partyVibrate(pattern) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* pas de vibration disponible */
  }
}

/**
 * Horloge serveur estimée. Meilleur échantillon = aller-retour RPC le plus court
 * (updated_at de la ligne renvoyée ≈ heure serveur au milieu de l'appel).
 * Repli : synchro « à l'arrivée » de Draw it ! (serverTimeAtSync / clientTimeAtSyncMs).
 */
export function createPartyClock() {
  let best = null;
  return {
    /** À appeler avec l'heure locale avant / après une RPC et la ligne renvoyée. */
    sample(t0, t1, row) {
      const server = Date.parse(row?.updated_at);
      if (!Number.isFinite(server) || !Number.isFinite(t0) || !Number.isFinite(t1)) return;
      const rtt = Math.max(0, t1 - t0);
      const offset = server - (t0 + t1) / 2;
      // Un échantillon vieux de plus d'une minute est remplacé (dérive, veille…).
      if (!best || rtt <= best.rtt || Date.now() - best.at > 60000) {
        best = { rtt, offset, at: Date.now() };
      }
    },
    now(session, clientNowMs = Date.now()) {
      if (best) return clientNowMs + best.offset;
      return drawItSyncedNowMs(session, clientNowMs);
    },
    hasSample() {
      return Boolean(best);
    },
  };
}
