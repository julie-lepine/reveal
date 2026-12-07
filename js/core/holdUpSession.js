/**
 * FEATURE-HOLDUP-BUNKER — session Hold Up.
 * Prépa : ready + nombre de manches (comme Clutch).
 * Partie : uniquement via les RPC holdup_* (bombe secrète côté serveur).
 */
import { HOLD_UP_DEFAULT_ROUNDS } from "../../data/holdUp.js";
import { getLobbyParticipants } from "./lobby.js";
import { getState, saveStatePatch } from "./state.js";
import {
  applyRemoteSession,
  allMembersReady,
  completeGameSession,
  holdUpToRemote,
  isGameSyncActive,
  syncHoldUpSession,
} from "./gameSync.js";
import { launchGameWithSync, commitPrepReadyToggle } from "./mpLaunch.js";
import { createActionLock } from "./actionLock.js";
import {
  buildPartyParticipants,
  createPartyClock,
  createPartyRunId,
} from "./partyGameShared.js";

export const holdUpClock = createPartyClock();

function defaultSession() {
  return {
    ready: {},
    lobbyStarted: false,
    roundCount: HOLD_UP_DEFAULT_ROUNDS,
  };
}

export function defaultHoldUpPrepSession() {
  return defaultSession();
}

export function getHoldUpSession() {
  return getState().holdUpGame || defaultSession();
}

export function getHoldUpEntryScreen() {
  return getHoldUpSession().lobbyStarted ? "holdup" : "holdup-prep";
}

export async function setHoldUpRoundCount(count) {
  await syncHoldUpSession({ ...getHoldUpSession(), roundCount: count });
}

export async function setHoldUpReady(playerName, ready) {
  await commitPrepReadyToggle({
    readyKey: playerName,
    ready,
    getSession: getHoldUpSession,
    saveLocal: (session) => saveStatePatch({ holdUpGame: session }),
    stateKey: "holdUp",
    gameId: "holdup",
    screen: "holdup-prep",
  });
}

export function allHoldUpReady() {
  const session = getHoldUpSession();
  if (isGameSyncActive()) {
    return allMembersReady(holdUpToRemote(session).ready || {});
  }
  return false;
}

/** État de lancement (manche 0, attente des doigts). */
export function buildHoldUpLaunchState(session, participants, runId) {
  return {
    ...session,
    lobbyStarted: true,
    runId,
    participants,
    roundIdx: 0,
    phase: "hold",
    holds: {},
    holders: [],
    runStartAt: null,
    released: {},
    matchScores: {},
    lastRound: null,
    history: [],
    roundScored: false,
    scoresCommittedRunId: null,
  };
}

/** Hôte : lance la partie avec les joueurs prêts (compte requis). */
export async function markHoldUpLobbyStarted({ rosterNames } = {}) {
  const participants = buildPartyParticipants(rosterNames, getLobbyParticipants());
  if (!participants.length) throw new Error("HOLDUP_ROSTER_REQUIRED");
  const next = buildHoldUpLaunchState(getHoldUpSession(), participants, createPartyRunId("holdup"));
  return launchGameWithSync({
    screen: "holdup",
    gameId: "holdup",
    mode: "push",
    applyLocal: () => saveStatePatch({ holdUpGame: next }),
    getRemoteState: () => ({ holdUp: holdUpToRemote(next) }),
  });
}

function lobbyId() {
  return getState().lobby?.id || null;
}

/** Appelle une RPC Hold Up, échantillonne l'horloge et applique la ligne renvoyée. */
async function callHoldUpRpc(name, extra = {}) {
  const session = getHoldUpSession();
  const id = lobbyId();
  if (!id || !session.runId) return null;
  const rpc = await import("./gameSessionRpc.js");
  const t0 = Date.now();
  const row = await rpc[name]({
    lobbyId: id,
    runId: session.runId,
    roundIdx: session.roundIdx ?? 0,
    ...extra,
  });
  const t1 = Date.now();
  if (row?.state) {
    holdUpClock.sample(t0, t1, row);
    applyRemoteSession(row);
  }
  return row;
}

export function holdUpSetHold(hold) {
  return callHoldUpRpc("rpcHoldUpSetHold", { hold });
}

export function holdUpRelease(claimMs) {
  return callHoldUpRpc("rpcHoldUpRelease", { claimMs });
}

export function holdUpForceStart() {
  return callHoldUpRpc("rpcHoldUpForceStart");
}

export function holdUpResolveRound() {
  return callHoldUpRpc("rpcHoldUpResolveRound");
}

/** Hôte : manche suivante (le serveur refuse si la manche n'est pas finie). */
export async function holdUpStartNextRound() {
  const session = getHoldUpSession();
  return callHoldUpRpc("rpcHoldUpStartRound", { roundIdx: (session.roundIdx ?? 0) + 1 });
}

/** Temps de compteur écoulé (ms, serveur estimé) ; négatif pendant le 3-2-1. */
export function holdUpElapsedMs(session = getHoldUpSession(), clientNowMs = Date.now()) {
  const start = Date.parse(session?.runStartAt);
  if (!Number.isFinite(start)) return null;
  return holdUpClock.now(session, clientNowMs) - start;
}

export function isHoldUpLastRound(session = getHoldUpSession()) {
  return (session.roundIdx ?? 0) >= (Number(session.roundCount) || 0) - 1;
}

const completeLock = createActionLock();

/**
 * Fin de partie (hôte ou hôte de secours) : points de soirée crédités par le
 * serveur une seule fois (scoresCommittedRunId), puis écran résultats.
 * Rien n'est modifié localement si l'envoi échoue : on peut réessayer.
 */
export async function commitHoldUpComplete() {
  const outcome = await completeLock.run(async () => {
    const id = lobbyId();
    if (!id || !isGameSyncActive()) return { ok: false, reason: "offline" };
    try {
      const { rpcHoldUpFinalizeScores } = await import("./gameSessionRpc.js");
      const row = await rpcHoldUpFinalizeScores({ lobbyId: id });
      if (!row?.state) return { ok: false, reason: "scores_not_committed" };
      applyRemoteSession(row);
      const session = getHoldUpSession();
      if (session.scoresCommittedRunId !== session.runId) {
        return { ok: false, reason: "scores_not_committed" };
      }
      await completeGameSession({ gameId: "holdup", screen: "results", state: {} });
      return { ok: true, reason: null };
    } catch (err) {
      console.warn("REVEAL holdup complete:", err);
      return { ok: false, reason: "rpc_failed", error: err };
    }
  });
  if (!outcome.ok && outcome.skipped) return { ok: false, reason: "in_flight" };
  return outcome.value;
}
