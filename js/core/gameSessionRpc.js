/**
 * I-08 / ARCH-03 - appels RPC game_sessions (pas d'UPDATE libre pour invité / acting).
 */
import { supabase, isSupabaseConfigured } from "./supabaseClient.js";

function requireClient() {
  if (!isSupabaseConfigured() || !supabase) {
    throw new Error("Supabase non configuré.");
  }
}

/** @param {object|null} data */
function asSessionRow(data) {
  if (!data) return null;
  return data;
}

export async function rpcContributeGameSessionPlayer({ lobbyId, game, kind, value }) {
  requireClient();
  const { data, error } = await supabase.rpc("contribute_game_session_player", {
    p_lobby_id: lobbyId,
    p_game: game,
    p_kind: kind,
    p_value: value,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcContributeChatRouletteReaction({
  lobbyId,
  rouletteId,
  attemptId,
  reaction = null,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("contribute_chat_roulette_reaction", {
    p_lobby_id: lobbyId,
    p_roulette_id: rouletteId,
    p_attempt_id: attemptId,
    p_reaction: reaction,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcUpsertPlayerCustomEntry({ lobbyId, game, entry }) {
  requireClient();
  const { data, error } = await supabase.rpc("upsert_player_custom_entry", {
    p_lobby_id: lobbyId,
    p_game: game,
    p_entry: entry,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcDeletePlayerCustomEntry({ lobbyId, game, entryId }) {
  requireClient();
  const { data, error } = await supabase.rpc("delete_player_custom_entry", {
    p_lobby_id: lobbyId,
    p_game: game,
    p_entry_id: entryId,
  });
  if (error) throw error;
  return asSessionRow(data);
}

function asJsonArray(data) {
  if (Array.isArray(data)) return data;
  if (typeof data === "string") {
    try {
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** FEATURE-DRAWIT-10 — textes customs du joueur connecté (table privée). */
export async function rpcFetchMyDrawItCustomWords({ lobbyId }) {
  requireClient();
  const { data, error } = await supabase.rpc("fetch_my_drawit_custom_words", {
    p_lobby_id: lobbyId,
  });
  if (error) throw error;
  return asJsonArray(data);
}

/** FEATURE-DRAWIT-10 — tous les textes customs, hôte / acting, prépa uniquement. */
export async function rpcFetchDrawItCustomWordsForLaunch({ lobbyId }) {
  requireClient();
  const { data, error } = await supabase.rpc("fetch_drawit_custom_words_for_launch", {
    p_lobby_id: lobbyId,
  });
  if (error) throw error;
  return asJsonArray(data);
}

/** FEATURE-DRAWIT-10 — purge table privée (restart / nouvelle prépa). */
export async function rpcClearDrawItCustomWords({ lobbyId }) {
  requireClient();
  const { error } = await supabase.rpc("clear_drawit_custom_words", {
    p_lobby_id: lobbyId,
  });
  if (error) throw error;
}

/** FEATURE-TIERNIGHT-04C — upsert atomique customLiveTierLists. */
export async function rpcUpsertPlayerCustomLiveTierList({ lobbyId, entry }) {
  requireClient();
  const { data, error } = await supabase.rpc("upsert_player_custom_live_tier_list", {
    p_lobby_id: lobbyId,
    p_entry: entry,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/** FEATURE-TIERNIGHT-04C — delete own customLiveTierLists. */
export async function rpcDeletePlayerCustomLiveTierList({ lobbyId, entryId }) {
  requireClient();
  const { data, error } = await supabase.rpc("delete_player_custom_live_tier_list", {
    p_lobby_id: lobbyId,
    p_entry_id: entryId,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/**
 * FEATURE-TIERNIGHT-04C — clear ALL autoritatif (déclenchement 04F/04G).
 * @param {{ lobbyId: string, expectedSessionId?: string|null, reopen?: boolean }} opts
 */
export async function rpcClearTierNightCustomLiveTierLists({
  lobbyId,
  expectedSessionId = null,
  reopen = false,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("clear_tiernight_custom_live_tier_lists", {
    p_lobby_id: lobbyId,
    p_expected_session_id: expectedSessionId || null,
    p_reopen: Boolean(reopen),
  });
  if (error) throw error;
  return data && typeof data === "object" ? data : null;
}

/**
 * FEATURE-TIERNIGHT-04E — commit atomique série Rank Live (proposition client).
 * @param {{ lobbyId: string, expectedSetupEpoch: number, series: object }} opts
 */
export async function rpcStartTierNightLiveSeries({
  lobbyId,
  expectedSetupEpoch,
  series,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("start_tiernight_live_series", {
    p_lobby_id: lobbyId,
    p_expected_setup_epoch: Number(expectedSetupEpoch),
    p_series: series,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/**
 * FEATURE-TIERNIGHT-03 — hôte réel : vide tous les customRosterTopics (CAS session).
 * @param {{ lobbyId: string, expectedSessionId?: string|null, reopen?: boolean }} opts
 */
export async function rpcClearTierNightCustomRosterTopics({
  lobbyId,
  expectedSessionId = null,
  reopen = false,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("clear_tiernight_custom_roster_topics", {
    p_lobby_id: lobbyId,
    p_expected_session_id: expectedSessionId || null,
    p_reopen: Boolean(reopen),
  });
  if (error) throw error;
  return data && typeof data === "object" ? data : null;
}

export async function rpcSubmitTruthMeterAffirmation({ lobbyId, text, authorEstimate }) {
  requireClient();
  const { data, error } = await supabase.rpc("submit_truth_meter_affirmation", {
    p_lobby_id: lobbyId,
    p_text: text,
    p_author_estimate: authorEstimate,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcApplyActingHostPlay({
  lobbyId,
  action,
  game,
  playPatch = {},
  screen = null,
  gameId = null,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("apply_acting_host_play", {
    p_lobby_id: lobbyId,
    p_action: action,
    p_game: game,
    p_play_patch: playPatch,
    p_screen: screen,
    p_game_id: gameId,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcCompleteGameSessionAsActor({ lobbyId, screen = "results" }) {
  requireClient();
  const { data, error } = await supabase.rpc("complete_game_session_as_actor", {
    p_lobby_id: lobbyId,
    p_screen: screen,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/** BUG-TRIVIA-01B - reveal atomique (hôte réel + acting host). */
export async function rpcRevealTriviaRound({ lobbyId, runId, questionIdx }) {
  requireClient();
  const { data, error } = await supabase.rpc("reveal_trivia_round", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_question_idx: questionIdx,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/** BUG-TRIVIA-01B-bis - réponse atomique + auto-reveal serveur (tous les joueurs MP). */
export async function rpcSubmitTriviaAnswer({
  lobbyId,
  runId,
  questionIdx,
  answerIndex,
  answeredAt,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("submit_trivia_answer", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_question_idx: questionIdx,
    p_answer_index: answerIndex,
    p_answered_at: answeredAt,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/** BUG-TRUTHMETER-01B - reveal/scoring atomique (hôte réel + acting host). */
export async function rpcRevealTruthMeterRound({ lobbyId, runId, roundIdx }) {
  requireClient();
  const { data, error } = await supabase.rpc("reveal_truth_meter_round", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/** BUG-TRUTHMETER-01B - vote atomique + auto-reveal serveur. */
export async function rpcSubmitTruthMeterVote({ lobbyId, runId, roundIdx, value }) {
  requireClient();
  const { data, error } = await supabase.rpc("submit_truth_meter_vote", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_value: value,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcRevealDrawItRound({ lobbyId }) {
  requireClient();
  const { data, error } = await supabase.rpc("reveal_drawit_round", {
    p_lobby_id: lobbyId,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcAdvanceDrawItRound({ lobbyId }) {
  requireClient();
  const { data, error } = await supabase.rpc("advance_drawit_round", {
    p_lobby_id: lobbyId,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/**
 * Spot the Fake — transition d'hôte ou d'acting host.
 * N'envoie pas le blob : action + gardes de phase. Le fake reste dans traitre_private.
 * Un retry reçoit la ligne déjà avancée (idempotent), sans second scoring.
 */
export async function rpcAdvanceTraitrePlay({
  lobbyId,
  matchId = null,
  action,
  expectedPhase,
  expectedSpeakRound,
  expectedPairId,
  expectedAliveCount,
  force = false,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("advance_traitre_play", {
    p_lobby_id: lobbyId,
    p_match_id: matchId,
    p_action: action,
    p_expected_phase: expectedPhase,
    p_expected_speak_round: expectedSpeakRound,
    p_expected_pair_id: expectedPairId,
    p_expected_alive_count: expectedAliveCount,
    p_force: force === true,
  });
  if (error) throw error;
  if (Array.isArray(data)) return data[0] ?? null;
  return data ?? null;
}

export async function rpcFinalizeDrawItScores({ lobbyId }) {
  requireClient();
  const { data, error } = await supabase.rpc("finalize_drawit_scores", {
    p_lobby_id: lobbyId,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/** Trivia / Consensus : points de soirée ajoutés par le serveur, une fois par partie. */
export async function rpcFinalizeEveningScores({ rpc, lobbyId }) {
  requireClient();
  if (rpc !== "finalize_trivia_scores" && rpc !== "finalize_consensus_scores") {
    throw new Error(`RPC de fin de partie inconnue : ${rpc}`);
  }
  const { data, error } = await supabase.rpc(rpc, { p_lobby_id: lobbyId });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcSubmitDrawItGuess({ lobbyId, runId, roundIdx, value }) {
  requireClient();
  const { data, error } = await supabase.rpc("submit_drawit_guess", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_value: value,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcAppendDrawItStroke({
  lobbyId,
  runId,
  roundIdx,
  canvasEpoch,
  stroke,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("append_drawit_stroke", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_canvas_epoch: canvasEpoch,
    p_stroke: stroke,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcUndoDrawItStroke({
  lobbyId,
  runId,
  roundIdx,
  canvasEpoch,
  strokeId,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("undo_drawit_stroke", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_canvas_epoch: canvasEpoch,
    p_stroke_id: strokeId,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcClearDrawItCanvas({
  lobbyId,
  runId,
  roundIdx,
  canvasEpoch,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("clear_drawit_canvas", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_canvas_epoch: canvasEpoch,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcEraseDrawItStrokes({
  lobbyId,
  runId,
  roundIdx,
  canvasEpoch,
  strokeIds,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("erase_drawit_strokes", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_canvas_epoch: canvasEpoch,
    p_stroke_ids: strokeIds,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcEraseDrawItSegments({
  lobbyId,
  runId,
  roundIdx,
  canvasEpoch,
  operationId,
  replacements,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("erase_drawit_segments", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_canvas_epoch: canvasEpoch,
    p_operation_id: operationId,
    p_replacements: replacements,
  });
  if (error) throw error;
  return asSessionRow(data);
}

export async function rpcUndoDrawItErase({
  lobbyId,
  runId,
  roundIdx,
  canvasEpoch,
  eraseOperationId,
}) {
  requireClient();
  const { data, error } = await supabase.rpc("undo_drawit_erase", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_canvas_epoch: canvasEpoch,
    p_erase_operation_id: eraseOperationId,
  });
  if (error) throw error;
  return asSessionRow(data);
}

/* FEATURE-HOLDUP-BUNKER : manches arbitrées par le serveur (bombe / choix secrets). */
async function rpcPartyGame(name, params) {
  requireClient();
  const { data, error } = await supabase.rpc(name, params);
  if (error) throw error;
  return asSessionRow(data);
}

export function rpcHoldUpSetHold({ lobbyId, runId, roundIdx, hold }) {
  return rpcPartyGame("holdup_set_hold", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_hold: Boolean(hold),
  });
}

export function rpcHoldUpForceStart({ lobbyId, runId, roundIdx }) {
  return rpcPartyGame("holdup_force_start", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
  });
}

export function rpcHoldUpRelease({ lobbyId, runId, roundIdx, claimMs }) {
  return rpcPartyGame("holdup_release", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_claim_ms: Math.max(0, Math.round(Number(claimMs) || 0)),
  });
}

export function rpcHoldUpResolveRound({ lobbyId, runId, roundIdx }) {
  return rpcPartyGame("holdup_resolve_round", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
  });
}

export function rpcHoldUpStartRound({ lobbyId, runId, roundIdx }) {
  return rpcPartyGame("holdup_start_round", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
  });
}

export function rpcHoldUpFinalizeScores({ lobbyId }) {
  return rpcPartyGame("holdup_finalize_scores", { p_lobby_id: lobbyId });
}

export function rpcBunkerSubmitPick({ lobbyId, runId, roundIdx, hide, aim }) {
  return rpcPartyGame("bunker_submit_pick", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
    p_hide: Number.isInteger(hide) ? hide : null,
    p_aim: Number.isInteger(aim) ? aim : null,
  });
}

export function rpcBunkerRevealRound({ lobbyId, runId, roundIdx }) {
  return rpcPartyGame("bunker_reveal_round", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
  });
}

export function rpcBunkerStartRound({ lobbyId, runId, roundIdx }) {
  return rpcPartyGame("bunker_start_round", {
    p_lobby_id: lobbyId,
    p_run_id: runId,
    p_round_idx: roundIdx,
  });
}

export function rpcBunkerFinalizeScores({ lobbyId }) {
  return rpcPartyGame("bunker_finalize_scores", { p_lobby_id: lobbyId });
}
