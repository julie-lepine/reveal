/**
 * FEATURE-HOLDUP-BUNKER — session Bunker.
 * Prépa : ready + nombre de manches (comme Clutch).
 * Partie : uniquement via les RPC bunker_* (choix secrets côté serveur).
 */
import { BUNKER_DEFAULT_ROUNDS } from "../../data/bunker.js";
import { getLobbyParticipants } from "./lobby.js";
import { getState, saveStatePatch } from "./state.js";
import { supabase, isSupabaseConfigured } from "./supabaseClient.js";
import { getSupabaseUserId } from "./supabaseAuth.js";
import {
  applyRemoteSession,
  allMembersReady,
  bunkerToRemote,
  completeGameSession,
  isGameSyncActive,
  syncBunkerSession,
} from "./gameSync.js";
import { launchGameWithSync, commitPrepReadyToggle } from "./mpLaunch.js";
import { createActionLock } from "./actionLock.js";
import {
  buildPartyParticipants,
  createPartyClock,
  createPartyRunId,
} from "./partyGameShared.js";

export const bunkerClock = createPartyClock();

function defaultSession() {
  return {
    ready: {},
    lobbyStarted: false,
    roundCount: BUNKER_DEFAULT_ROUNDS,
  };
}

export function defaultBunkerPrepSession() {
  return defaultSession();
}

export function getBunkerSession() {
  return getState().bunkerGame || defaultSession();
}

export function getBunkerEntryScreen() {
  return getBunkerSession().lobbyStarted ? "bunker" : "bunker-prep";
}

export async function setBunkerRoundCount(count) {
  await syncBunkerSession({ ...getBunkerSession(), roundCount: count });
}

export async function setBunkerReady(playerName, ready) {
  await commitPrepReadyToggle({
    readyKey: playerName,
    ready,
    getSession: getBunkerSession,
    saveLocal: (session) => saveStatePatch({ bunkerGame: session }),
    stateKey: "bunker",
    gameId: "bunker",
    screen: "bunker-prep",
  });
}

export function allBunkerReady() {
  const session = getBunkerSession();
  if (isGameSyncActive()) {
    return allMembersReady(bunkerToRemote(session).ready || {});
  }
  return false;
}

/** État de lancement : phase « start », la 1re manche est ouverte par le serveur. */
export function buildBunkerLaunchState(session, participants, runId) {
  const alive = {};
  for (const p of participants) alive[p.userId] = true;
  return {
    ...session,
    lobbyStarted: true,
    runId,
    participants,
    roundIdx: -1,
    phase: "start",
    alive,
    cells: null,
    roundStartAt: null,
    done: {},
    matchScores: {},
    lastRound: null,
    history: [],
    finished: false,
    roundScored: false,
    nextCells: null,
    scoresCommittedRunId: null,
  };
}

/** Hôte : lance la partie avec les joueurs prêts (compte requis). */
export async function markBunkerLobbyStarted({ rosterNames } = {}) {
  const participants = buildPartyParticipants(rosterNames, getLobbyParticipants());
  if (!participants.length) throw new Error("BUNKER_ROSTER_REQUIRED");
  const next = buildBunkerLaunchState(getBunkerSession(), participants, createPartyRunId("bunker"));
  return launchGameWithSync({
    screen: "bunker",
    gameId: "bunker",
    mode: "push",
    applyLocal: () => saveStatePatch({ bunkerGame: next }),
    getRemoteState: () => ({ bunker: bunkerToRemote(next) }),
  });
}

function lobbyId() {
  return getState().lobby?.id || null;
}

async function callBunkerRpc(name, extra = {}) {
  const session = getBunkerSession();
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
    bunkerClock.sample(t0, t1, row);
    applyRemoteSession(row);
  }
  return row;
}

/** Hôte : ouvre la manche suivante (ou la première depuis « start »). */
export function bunkerStartNextRound() {
  const session = getBunkerSession();
  const next = session.phase === "start" ? 0 : (session.roundIdx ?? -1) + 1;
  return callBunkerRpc("rpcBunkerStartRound", { roundIdx: next });
}

export function bunkerSubmitPick({ hide, aim }) {
  return callBunkerRpc("rpcBunkerSubmitPick", { hide, aim });
}

export function bunkerRevealRound() {
  return callBunkerRpc("rpcBunkerRevealRound");
}

/** Temps écoulé depuis le début des choix (ms, serveur estimé). */
export function bunkerPickElapsedMs(session = getBunkerSession(), clientNowMs = Date.now()) {
  const start = Date.parse(session?.roundStartAt);
  if (!Number.isFinite(start)) return null;
  return bunkerClock.now(session, clientNowMs) - start;
}

/**
 * Reprise (appli relancée pendant les choix) : relit SON choix déjà envoyé.
 * La table bunker_private ne laisse lire que sa propre ligne.
 * @returns {Promise<{ hide: number|null, aim: number|null } | null>}
 */
export async function fetchMyBunkerPick(session = getBunkerSession()) {
  const id = lobbyId();
  const uid = getSupabaseUserId();
  if (!id || !uid || !session?.runId || !isSupabaseConfigured() || !supabase) return null;
  const { data, error } = await supabase
    .from("bunker_private")
    .select("hide, aim")
    .eq("lobby_id", id)
    .eq("run_id", session.runId)
    .eq("round_idx", session.roundIdx ?? 0)
    .eq("user_id", uid)
    .maybeSingle();
  if (error || !data) return null;
  return {
    hide: Number.isInteger(data.hide) ? data.hide : null,
    aim: Number.isInteger(data.aim) ? data.aim : null,
  };
}

const completeLock = createActionLock();

/**
 * Fin de partie (hôte ou hôte de secours) : points de soirée crédités par le
 * serveur une seule fois (scoresCommittedRunId), puis écran résultats.
 */
export async function commitBunkerComplete() {
  const outcome = await completeLock.run(async () => {
    const id = lobbyId();
    if (!id || !isGameSyncActive()) return { ok: false, reason: "offline" };
    try {
      const { rpcBunkerFinalizeScores } = await import("./gameSessionRpc.js");
      const row = await rpcBunkerFinalizeScores({ lobbyId: id });
      if (!row?.state) return { ok: false, reason: "scores_not_committed" };
      applyRemoteSession(row);
      const session = getBunkerSession();
      if (session.scoresCommittedRunId !== session.runId) {
        return { ok: false, reason: "scores_not_committed" };
      }
      await completeGameSession({ gameId: "bunker", screen: "results", state: {} });
      return { ok: true, reason: null };
    } catch (err) {
      console.warn("REVEAL bunker complete:", err);
      return { ok: false, reason: "rpc_failed", error: err };
    }
  });
  if (!outcome.ok && outcome.skipped) return { ok: false, reason: "in_flight" };
  return outcome.value;
}
