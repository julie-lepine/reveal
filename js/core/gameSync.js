import { isSupabaseConfigured, supabase } from "./supabaseClient.js";
import { createActingHostConfirmer } from "./actingHostConfirm.js";
import { ACTING_HOST_CLIENT_STALE_MS } from "../config/lobbyLifecycle.js";
import { isNativeApp } from "./platform.js";
import { loadCapacitorApp } from "./capacitorImports.js";
import { getSupabaseUserId } from "./supabaseAuth.js";
import { resolveActingHostUserId } from "./hostPresence.js";
import { arch03AhLog } from "./arch03ActingHostDebug.js";
import { arch03LiveLog } from "./presenceUiLive.js";
import {
  getLocalDisplayName,
  getState,
  saveStatePatch,
  setLastGame,
  mergeLastGameRecord,
  mergeEveningGamesRecorded,
  normalizeEveningGamesRecorded,
  recordTierNightPlayed,
  resetGameSessionsOnly,
  defaultEveningStats,
  applyRemoteGameScoreSessionFields,
  flushPendingRemoteGameScoreSession,
} from "./state.js";
import {
  SESSION_GAME_ID_TO_TILE,
  catalogTitleForSessionGameId,
} from "./gameCatalogTitle.js";
import { navigate, getCurrentScreen, isScreenRegistered } from "./router.js";
import { postGameFallbackTarget } from "./postGameRouteFallback.js";
import { getLobbyParticipants, getLobbyStatus, getLobbyGameId, isLobbyEveningStarted } from "./lobby.js";
import { getActivePlayerNames, getActivePlayers } from "./players.js";
import {
  mergeMatchScoresForFullHydrate,
  mergeMatchScoresPatchUid,
} from "./matchScoresMerge.js";
import { hydrateTruthMeterMatchScores, isTruthMeterRemoteScoreAuthority } from "./truthMeterVoteCommit.js";
import {
  mergeTruthMeterIdentityFields,
  assertTruthMeterAuthorOrderWire,
  tm02Log,
} from "./truthMeterIdentity.js";
import { mergeGameScoreOrder } from "./gameScoreOrder.js";
import { mergeClutchTapsFrozen } from "./clutchTapCommit.js";
import {
  normalizeClutchParticipantEntries,
  resolveClutchParticipantNames,
  sessionHasClutchParticipantSnapshot,
} from "./clutchParticipants.js";
import {
  applyRemotePlayerStats,
  playerStatsToRemote,
} from "./playerStatsSync.js";
import {
  EVENING_PLAYER_NAMES_KEY,
  carryOverMissingUidEntries,
  departedDisplayName,
  departedUidForName,
  getEveningPlayerNames,
  rememberEveningParticipants,
  rememberEveningPlayerNames,
} from "./eveningPlayerNames.js";
import {
  mergeReadyMapsLocal,
  mergeDilemmaCustomDilemmas,
  mergeHotTakeCustomTakes,
  mergeDrawItCustomWords,
  sanitizeDrawItCustomWords,
  stripDrawItCustomWordTexts,
  nextDrawItCustomWordsFromPrepPatch,
  mergeDilemmaPatchState,
  mergeHotTakePatchState,
  mergeConsensusPatchState,
  mergeTriviaPatchState,
  mergeTraitrePatchState,
  mergeSpeedVotePatchState,
  mergeClutchPatchState,
  mergeClutchPhase,
  isNewClutchRound,
  mergeWrongAnswerPatchState,
  mergeWrongAnswerPhase,
  isNewWrongAnswerRound,
  mergeTruthMeterPatchState,
  mergeTruthMeterPhase,
  mergeForwardGamePhase,
  mergeTraitrePhase,
  mergeHotTakePhase,
  mergeDilemmaPhase,
  mergeSpeedVotePhase,
  isNewHotTakeVoteRound,
  isNewDilemmaVoteRound,
  isNewSpeedVoteVoteRound,
  isNewTraitreVoteRound,
  isNewTraitreGame,
  shouldInvalidateTraitrePrivateRole,
  traitrePrivateRoleFields,
  mergePlayerVoteMapsForCatchUp,
  isStaleTraitreVotePatch,
  isTraitreVoteResetAfterTie,
  isSubmissionsOnlyGamePatch,
  isVotesOnlyGamePatch,
  isAnswersOnlyGamePatch,
  isReadyOnlyGamePatch,
  mergeGuessLieSubmissions,
  isGuessLieLobbyReset,
  shouldApplyGuessLieLobbyReset,
  mergeGuessLieLobbyComplete,
  isGuessLieInPrep,
  mergeConsensusPhase,
  mergeTriviaAnswersUid,
  normalizeTriviaAnswersMap,
  isNewConsensusQuestionRound,
  isConsensusRoundAhead,
  consensusAheadAnswers,
  isNewConsensusGame,
  mergeCustomGameDeck,
  normalizePlayerKeyedMap,
  normalizeKeyedVotes,
} from "./sessionMerge.js";
import { buildRecapsFromPlacements, getTierNightSession } from "./tierNightSession.js";
import {
  fetchGameSessionByLobby,
  fetchGameSessionMeta,
  upsertGameSession,
  updateGameSession,
  deleteGameSession,
} from "./supabaseGame.js";
import {
  dehydrateConsensusDeck,
  rehydrateConsensusDeck,
  dehydrateTriviaDeck,
  rehydrateTriviaDeck,
  dehydrateDilemmaDeck,
  rehydrateDilemmaDeck,
} from "./deckCodec.js";
import { scalePollIntervalMs, SYNC_PATCH_TIMEOUT_MS } from "../config/syncConfig.js";
import { withPatchTimeout } from "./withPatchTimeout.js";
import { GUESS_LIE_SYNC_PATCH_TIMEOUT_MS } from "../../data/guessLies.js";
import { pickRemotePlayFields } from "./playPatch.js";
import {
  sanitizeDrawItFoundOrder,
  sanitizeDrawItGuesses,
} from "./drawItGuesses.js";
import {
  isNewDrawItRound,
  isStaleDrawItRound,
  nextDrawItClockSync,
} from "./drawItRound.js";
import {
  completedDrawItStrokesFromSession,
  mergeDrawItDurableSnapshot,
  sanitizeDrawItEditLog,
} from "./drawItStrokes.js";
import {
  stripCustomRosterTopicsFromGenericPatch,
  summarizeCustomRosterTopics,
  preserveCustomRosterTopicsInFullStateReplace,
} from "./customRosterTopicsSyncGuard.js";
import {
  stripCustomLiveTierListsFromGenericPatch,
  preserveCustomLiveTierListsInFullStateReplace,
  resolveCustomLiveTierListsFromRemote,
} from "./customLiveTierListsSyncGuard.js";
import { resolveCustomRosterTopicsFromRemote } from "./tierNightCustomRosterClear.js";
import {
  pickLatestConsensusAnswer,
  resolveConsensusCurrentQuestion,
} from "./consensusAnswerUtils.js";
import {
  finishedTierNightLiveRemote,
  shouldPreferTierNightEndRoute,
  tierNightConfigPatchFromRemoteState,
  tierNightRecapBelongsToRun,
} from "./tierNightConfig.js";
import { mergeTierNightTopicMeta } from "./rosterTopic.js";
import {
  mergeTierNightLiveGameFields,
  mergeTierNightLiveVotesForPatch,
} from "./tierNightLiveMerge.js";
import {
  withTierNightSeriesRemote,
  resolveTierNightSeriesMerge,
  mergeTierNightRemoteBlob,
  applySeriesDecisionToTierNightGame,
} from "./tierNightSeries.js";
import {
  mergeConsumedCustomRosterTopicIdsForHydrate,
  reconcileConsumedCustomRosterTopicIds,
  mergeTierNightPrepRemoteState,
  resolveTierNightRosterDestinationFromSharedState,
} from "./tierNightSeriesPrepContracts.js";
import { isTierNightSeriesUiEnabled } from "./tierNightSeriesGate.js";

export { withPatchTimeout };
export { pickRemotePlayFields, PLAY_PATCH_EXCLUDE } from "./playPatch.js";
import {
  detectPlayerContribution,
  detectChatRouletteReactionContribution,
  isHostPlayerContribution,
  stateKeyToGameId,
} from "./playerContribution.js";
import {
  isChatRoulettePhaseResultPatch,
  mergeChatRoulettePhaseResultPatch,
} from "./chatRandomGameLogic.js";
import {
  resolveNonHostEveningScoresPolicy,
  EVENING_SCORES_RESERVED_MSG,
  validateActingHostPlayPatch,
} from "./gameSessionSecurity.js";
import { arch03RevealLog } from "./arch03RevealDebug.js";
import { deriveTriviaCurrentQuestion } from "./triviaPlayPatch.js";
import {
  planGuessLiePlayWrite,
  buildGuessLieActingPlayFields,
} from "./guessLiePlayCommit.js";
import {
  canApplyRemoteSessionRow,
  getLastGameScopeKey,
  isSessionRowForLobby,
  shouldClearCachedSessionForLobbyBoundary,
  shouldExposeCachedSession,
} from "./lobbyBoundary.js";
import {
  captureLobbyRuntimeEpoch,
  isLobbyRuntimeEpochCurrent,
  shouldApplyLobbyRuntimeResult,
} from "./lobbyRuntime.js";

export { planGuessLiePlayWrite, buildGuessLieActingPlayFields } from "./guessLiePlayCommit.js";

let cachedRow = null;
let lastSessionSig = "";
/** Dernier updated_at connu de game_sessions : pour le polling conditionnel. */
let lastSessionUpdatedAt = "";
const listeners = new Set();
let routing = false;
let pollTimer = null;
let syncTickInFlight = false;

// --- DIAGNOSTIC TEMPORAIRE : détection de boucle d'écriture sur game_sessions ---
// Sonde NON bloquante : elle ne fait que logger une pile d'appel quand un pic
// d'écritures est détecté. Elle ne suspend JAMAIS les écritures (sinon une manche
// normale resterait coincée). À retirer une fois la boucle corrigée et validée.
const __writeTimes = [];
let __loopTraced = false;
function __trackSessionWrite(label, info) {
  const now = Date.now();
  __writeTimes.push(now);
  while (__writeTimes.length && now - __writeTimes[0] > 3000) __writeTimes.shift();
  const count = __writeTimes.length;

  // Détection : au-delà de 12 écritures / 3 s, on logge la pile UNE fois (anti-spam 5 s).
  if (count >= 12 && !__loopTraced) {
    __loopTraced = true;
    console.warn(
      `[REVEAL-LOOP] ${count} écritures game_sessions en 3 s - label=${label}`,
      info
    );
    console.trace("[REVEAL-LOOP] pile d'appel de l'écriture");
    setTimeout(() => {
      __loopTraced = false;
    }, 5000);
  }
  return false;
}
// --- FIN DIAGNOSTIC TEMPORAIRE ---

function mergeTruthy(localVal, remoteVal) {
  return Boolean(localVal) || Boolean(remoteVal);
}

/**
 * Drapeaux « manche déjà traitée » (roundScored, questionScored, takeScored…).
 * mergeTruthy(true, false) resterait true et bloque la manche suivante - utiliser
 * mergeRoundFlag avec isNew*Round (nouvelle manche / question / vote).
 */
function mergeRoundFlag(localVal, remoteVal, isNewRound) {
  return isNewRound ? Boolean(remoteVal) : mergeTruthy(localVal, remoteVal);
}

function mergeEveningStats(localStats = {}, remoteStats = {}) {
  const merged = { ...localStats };
  for (const key of Object.keys(defaultEveningStats())) {
    const localVal = Number(localStats[key]) || 0;
    const remoteVal = remoteStats[key];
    if (remoteVal != null) {
      merged[key] = Math.max(localVal, Number(remoteVal) || 0);
    }
  }
  return merged;
}

function mergeMaxIndex(localIdx, remoteIdx) {
  return Math.max(localIdx ?? -1, remoteIdx ?? -1);
}
let pollIntervalMs = 4000;
let pollUnchangedStreak = 0;
let lastGameSessionRealtimeAt = 0;
let syncVisibilityInit = false;
let syncPausedByHidden = false;
const POLL_MS_MIN = 3000;
const POLL_MS_MAX = 12000;
const POLL_MS_DEFAULT = 4000;
/** Soirée active, invité en attente sur un hub/menu : plafond de backoff plus bas pour
 *  rattraper vite un lancement raté par le Realtime (sans atteindre les 12 s). */
const POLL_MS_HUB_WAIT_MIN = 1000;
const POLL_MS_HUB_WAIT_MAX = 1500;
/** Secours si Realtime silencieux en partie active. */
const POLL_MS_ACTIVE = 2000;
/** Realtime récent : on espace le polling (egress) sans sacrifier la réactivité perçue. */
const POLL_MS_ACTIVE_RELAXED = 4000;
const REALTIME_RECENT_MS = 10000;
/** Évite de forcer l’écran de prep quand l’invité revient au menu manuellement. */
let suppressSessionRouteUntil = 0;
/** Écran de session ignoré pendant la suppression (retour invité au menu jeux). */
let suppressSessionScreen = null;
let suppressSessionSig = "";

/**
 * Invariant : invité encore dans le lobby + cible prep/play + écran local différent
 * → suivi automatique (results, leaderboard, home, game-select…).
 */
function guestMustFollowSession(targetScreen, currentScreen = getCurrentScreen()) {
  if (!targetScreen) return false;
  if (isLobbyHost()) return false;
  if (!isGameSyncActive()) return false;
  if (!getState().inLobby || !getState().lobby?.id) return false;
  if (!shouldForceGuestFollowSession(targetScreen)) return false;
  if (currentScreen === targetScreen) return false;
  return true;
}

const MENU_SCREENS = new Set([
  "home",
  "lobby",
  "game-select",
  "settings",
  "friends",
  "carnet",
  "help-legal",
  "privacy",
  // Offre Hold Up / Bunker : une page d'achat, pas une manche (sinon ‹ = « Arrêter la partie »).
  "premium-game",
]);

/** Accueil / Menu / Amis / carnet / légal / offre jeu : chrome soirée, pas une manche. */
export function isPassiveChromeScreen(screen) {
  return (
    screen === "home" ||
    screen === "settings" ||
    screen === "friends" ||
    screen === "carnet" ||
    screen === "help-legal" ||
    screen === "privacy" ||
    screen === "premium-game"
  );
}
export const POST_GAME_SCREENS = new Set(["results", "leaderboard", "tiernight-end"]);
export const DEFAULT_SYNC_PATCH_TIMEOUT_MS = SYNC_PATCH_TIMEOUT_MS;

const RESTARTABLE_SESSION_GAME_IDS = new Set([
  "traitre",
  "hottake",
  "speedvote",
  "trivia",
  "truthmeter",
  "consensus",
  "dilemma",
  "guesslie",
  "tiernight",
  "clutch",
  "wronganswer",
  "drawit",
  "holdup",
  "bunker",
]);

function titleForSessionGameId(gameId) {
  return catalogTitleForSessionGameId(gameId) || gameId;
}

/** Filet : écran résultats + game_id session si lastGame distant est obsolète. */
function syncLastGameFromSessionRow(row) {
  const currentLobbyId = getState().lobby?.id;
  if (!isSessionRowForLobby(row, currentLobbyId)) return;

  const gameId = row?.game_id;
  if (!gameId || !RESTARTABLE_SESSION_GAME_IDS.has(gameId)) return;
  if (!row.screen || !POST_GAME_SCREENS.has(row.screen)) return;

  const remoteLast = row.state?.lastGame;
  const local = getState().lastGame;
  if (remoteLast?.gameId === gameId) return;

  if (!local || local.gameId !== gameId) {
    setLastGame({
      gameId,
      title: titleForSessionGameId(gameId),
      summary: remoteLast?.gameId === gameId ? remoteLast.summary || "" : "",
    });
  }
}

/**
 * Retour forcé vers le jeu qu'un invité a volontairement quitté (suppress actif).
 * Critère = famille d'écran (même screen / prep-jeu compatible), pas le blob state :
 * votes, soumissions, timers ne doivent pas lever le suppress.
 */
function isSuppressedGameReturn(targetScreen) {
  if (Date.now() >= suppressSessionRouteUntil || !suppressSessionScreen || !targetScreen) {
    return false;
  }
  if (targetScreen === suppressSessionScreen) return true;
  /**
   * Ne pas réutiliser isCompatibleSessionScreen(hub, prep) : cette API signifie
   * « ne pas ramener de la prep vers le hub », pas « la prep est le même retour
   * volontaire ». Limiter aux familles prep/jeu réellement compatibles
   * (ex. Guess Lie menu/setup/wait).
   */
  if (
    shouldForceGuestFollowSession(suppressSessionScreen) &&
    shouldForceGuestFollowSession(targetScreen) &&
    isCompatibleSessionScreen(suppressSessionScreen, targetScreen)
  ) {
    return true;
  }
  return false;
}

/**
 * L'hôte a avancé la soirée : l'invité doit suivre malgré suppress.
 * Avancée = autre jeu / hors famille d'écran - pas une mutation de state
 * sur le même screen (ni une transition compatible type Guess Lie).
 * Prep → play du même jeu n'est pas « compatible » ici : branche
 * force_follow_from_other_active (suppress levé, invité suit).
 */
function isSessionAdvancedFromSuppress(targetScreen) {
  const forceFollow = shouldForceGuestFollowSession(targetScreen);
  const suppressFromHubOrPost =
    suppressSessionScreen === "game-select" ||
    suppressSessionScreen === "lobby" ||
    POST_GAME_SCREENS.has(suppressSessionScreen);
  const sameScreen = Boolean(
    suppressSessionScreen && targetScreen && targetScreen === suppressSessionScreen
  );
  const compatible = Boolean(
    suppressSessionScreen &&
      targetScreen &&
      isCompatibleSessionScreen(suppressSessionScreen, targetScreen)
  );

  let result = false;
  let branch = "default_false";

  if (!targetScreen) {
    result = false;
    branch = "missing_target";
  } else if (!suppressSessionScreen) {
    /**
     * Suppress actif (timer) mais baseline perdue (écran/sig null) : ne jamais
     * bloquer un vrai forceFollow. Une row post-partie seule reste false.
     */
    result = forceFollow;
    branch = forceFollow
      ? "force_follow_without_suppress_baseline"
      : "no_baseline_non_force_follow";
  } else if (sameScreen) {
    result = false;
    branch = "same_suppress_screen";
  } else if (forceFollow && (!suppressSessionSig || suppressFromHubOrPost)) {
    result = true;
    branch = "force_follow_from_hub_or_empty_sig";
  } else if (compatible) {
    result = false;
    branch = "compatible_not_advanced";
  } else if (forceFollow && shouldForceGuestFollowSession(suppressSessionScreen)) {
    result = true;
    branch = "force_follow_from_other_active";
  } else {
    result = true;
    branch = "fallback_advanced";
  }

  return result;
}

/** L'invité sur le menu jeux / lobby / post-partie suit l'hôte qui lance prep ou partie. */
function shouldFollowHostGameLaunch(current, targetScreen) {
  if (!targetScreen) return false;
  if (isPassiveChromeScreen(current)) return false;
  if (isSuppressedGameReturn(targetScreen)) return false;

  if (POST_GAME_SCREENS.has(current) && isSessionRouteSuppressed()) {
    return isSessionAdvancedFromSuppress(targetScreen);
  }

  const fromHubOrPostGame =
    current === "game-select" ||
    current === "lobby" ||
    POST_GAME_SCREENS.has(current);

  if (!fromHubOrPostGame) return false;
  if (isOnGameSetupScreen(targetScreen)) return true;
  return isInProgressPlayScreen(targetScreen);
}

/** Consultation volontaire des scores : ne pas rerouter vers prep/partie en cours. */
function isBrowsingScoresWithRouteSuppress(screen = getCurrentScreen()) {
  return POST_GAME_SCREENS.has(screen) && isSessionRouteSuppressed();
}

function shouldApplySessionRoute(row, { fromScreen = null, debugSource = null } = {}) {
  const source = debugSource || "shouldApplySessionRoute";
  const screen = getEffectiveSessionScreen(row);
  const current = getCurrentScreen();
  const routeLog = (allowed, _reason, _extra = {}) => allowed;

  if (!screen) return routeLog(false, "no_effective_screen");
  if (screen === "tiernight-end" && !canRouteToTierNightEnd(row)) {
    warnBlockedTierNightEndRoute(row, "shouldApplySessionRoute");
    return routeLog(false, "tiernight_end_not_ready");
  }
  if (screen === "game-select" && !isLobbyEveningStarted()) {
    return routeLog(false, "game_select_evening_not_started");
  }
  if (screen === current) return routeLog(false, "already_on_target_screen");
  if (isCompatibleSessionScreen(screen, current)) {
    return routeLog(false, "compatible_session_screen_no_nav");
  }

  // Sortie volontaire (returnToGameSelect) : prioritaire sur guest_must_follow /
  // force_follow tant que l'invité est sur un hub et que la session n'a pas avancé
  // vers un autre écran (isSuppressedGameReturn false si autre jeu / autre prep).
  const onVoluntaryExitHub =
    current === "game-select" ||
    current === "home" ||
    current === "lobby" ||
    isPassiveChromeScreen(current);
  if (onVoluntaryExitHub && isSuppressedGameReturn(screen)) {
    return routeLog(false, "voluntary_exit_suppress_hub");
  }

  // Invariant générique invité : prep/play distante + écran local différent → suivre.
  // La consultation scores ne bloque que si la session n'a PAS avancé depuis le suppress.
  const mustFollow = guestMustFollowSession(screen, current);
  if (mustFollow) {
    if (isBrowsingScoresWithRouteSuppress(current) && !isSessionAdvancedFromSuppress(screen)) {
      return routeLog(false, "scores_suppress_blocks_must_follow", { mustFollow: true });
    }
    return routeLog(true, "guest_must_follow", { mustFollow: true });
  }

  if (isBrowsingScoresWithRouteSuppress(current)) {
    const advancedFromSuppress = isSessionAdvancedFromSuppress(screen);
    if (advancedFromSuppress) {
      return routeLog(true, "scores_suppress_bypass_session_advanced", {
        advancedFromSuppress,
      });
    }
    if (POST_GAME_SCREENS.has(screen)) {
      return routeLog(false, "scores_suppress_stay_post_game", {
        advancedFromSuppress,
      });
    }
    if (shouldForceGuestFollowSession(screen)) {
      return routeLog(false, "scores_suppress_blocks_force_follow", {
        advancedFromSuppress,
        suppressScreen: suppressSessionScreen,
        suppressSig: suppressSessionSig || null,
      });
    }
    return routeLog(false, "scores_suppress_blocks", {
      advancedFromSuppress,
      suppressScreen: suppressSessionScreen,
      suppressSig: suppressSessionSig || null,
    });
  }

  // Hub / post-partie : les invités restent libres (home, settings, classement…).
  // Hub soirée : ne ramener que depuis le lobby d’attente, pas depuis Menu / Amis / Carnet.
  if (isSessionHubScreen(screen)) {
    if (
      screen === "game-select" &&
      isLobbyEveningStarted() &&
      current === "lobby"
    ) {
      return routeLog(true, "hub_game_select_from_passive");
    }
    return routeLog(false, "session_hub_screen_guest_free");
  }

  // Sortie volontaire d'une prépa : l'invité a quitté CE jeu (suppression ciblée sur cet
  // écran). On ne le force pas à y revenir tant que la session reste sur la même prépa,
  // sinon il boucle dessus. Il suit quand même l'hôte vers un AUTRE écran (screen
  // différent → isSuppressedGameReturn false), y compris une autre prépa.
  const routingSuppressed = Date.now() < suppressSessionRouteUntil;
  if (routingSuppressed && isOnGameSetupScreen(screen) && isSuppressedGameReturn(screen)) {
    return routeLog(false, "voluntary_prep_exit_suppress");
  }

  // Paramétrage ou partie en cours : suivi obligatoire (ignore suppressSessionRoute).
  if (shouldForceGuestFollowSession(screen)) {
    if (isBrowsingScoresWithRouteSuppress(current)) {
      return routeLog(
        isSessionAdvancedFromSuppress(screen),
        "force_follow_under_scores_suppress"
      );
    }
    return routeLog(true, "force_follow_prep_or_play", {
      localScreenMismatch: current !== screen,
      sigMatchesLast: sessionSignature(row) === lastSessionSig,
    });
  }

  if (routingSuppressed && isSuppressedGameReturn(screen)) {
    return routeLog(false, "suppressed_game_return");
  }

  const hostLaunchedFromMenu = fromScreen === "game-select" && screen !== "game-select";
  const sessionAdvanced = isSessionAdvancedFromSuppress(screen);

  if (routingSuppressed) {
    if (isPassiveChromeScreen(current)) {
      return routeLog(false, "routing_suppressed_passive_menu");
    }
    if (sessionAdvanced || hostLaunchedFromMenu || shouldFollowHostGameLaunch(current, screen)) {
      return routeLog(true, "routing_suppressed_bypass");
    }
    return routeLog(false, "routing_suppressed");
  }
  return routeLog(true, "allow");
}

function sessionSignature(row) {
  if (!row) return "";
  return `${row.screen}|${JSON.stringify(row.state || {})}`;
}

/** Jeux absents de playChanged : un reset local ne doit pas masquer une partie distante active. */
const PREP_RESTORE_GAME_KEYS = ["traitreGame", "consensusGame", "clutchGame"];

/**
 * Vrai si le patch fusionné relance une partie alors que le local, lu avant
 * merge et avant saveStatePatch, est encore en préparation.
 */
export function remoteActiveOverLocalPrep(localStarted, patch) {
  if (!patch) return false;
  return PREP_RESTORE_GAME_KEYS.some((key) => {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) return false;
    return patch[key]?.lobbyStarted === true && localStarted?.[key] !== true;
  });
}

/** Décision d'écriture locale. Ne pousse rien vers game_sessions et ne route pas. */
export function shouldPersistAppliedRemotePatch({
  hasPatch,
  sigUnchanged,
  playChanged,
  localStarted,
  patch,
}) {
  if (!hasPatch) return false;
  if (!sigUnchanged || playChanged) return true;
  return remoteActiveOverLocalPrep(localStarted, patch);
}

function isOlderSessionRow(row) {
  if (!row?.updated_at || !lastSessionUpdatedAt) return false;
  const incoming = Date.parse(row.updated_at);
  const current = Date.parse(lastSessionUpdatedAt);
  if (!Number.isFinite(incoming) || !Number.isFinite(current)) return false;
  return incoming < current;
}

export function isGameSyncActive() {
  return isSupabaseConfigured() && Boolean(getState().lobby?.id);
}

export function isLobbyHost() {
  const uid = getSupabaseUserId();
  const hostId = getState().lobby?.hostId;
  if (uid && hostId) return uid === hostId;
  const local = getState().lobby?.participants?.find((p) => p.isLocal);
  return Boolean(local?.isHost);
}

/**
 * Hôte effectif pour les contrôles de manche (révéler / manche suivante).
 * Les contrôles host-only (lancement, scores de soirée) restent réservés au vrai hôte.
 */
export function getActingHostUserId() {
  const lobby = getState().lobby;
  return resolveActingHostUserId(lobby?.participants || [], lobby?.hostId || null);
}

/** Hôte remplaçant : confirmé par le serveur avant d'avoir les boutons (voir actingHostConfirm.js). */
const actingHostConfirmer = createActingHostConfirmer({
  rpc: async (lobbyId) => {
    const { data, error } = await supabase.rpc("is_acting_host", { p_lobby_id: lobbyId });
    if (error) throw error;
    return data === true;
  },
  onChange: () => nudgeSessionListenersForActingHost(),
});

/**
 * Peut piloter les contrôles de manche : vrai hôte, ou repli si l'hôte est absent.
 * Repli : le téléphone attend 150 s (le serveur 120 s) et le serveur doit confirmer.
 */
export function canActAsHost() {
  const isRealHost = isLobbyHost();
  if (isRealHost) {
    if (arch03AhRenderPass) {
      arch03AhLog("canActAsHost @render", {
        result: true,
        reason: "isLobbyHost",
        uid: getSupabaseUserId() || null,
        actingHostUserId: getActingHostUserId(),
      });
    }
    return true;
  }
  const uid = getSupabaseUserId();
  if (!uid) {
    if (arch03AhRenderPass) {
      arch03AhLog("canActAsHost @render", {
        result: false,
        reason: "no-uid",
        uid: null,
        actingHostUserId: getActingHostUserId(),
      });
    }
    return false;
  }
  const lobby = getState().lobby;
  const acting = resolveActingHostUserId(
    lobby?.participants || [],
    lobby?.hostId || null,
    Date.now(),
    ACTING_HOST_CLIENT_STALE_MS
  );
  let result = uid === acting;
  // Salon en ligne : le serveur a le dernier mot (signal frais de l'hôte, son heure).
  if (result && lobby?.id && supabase) result = actingHostConfirmer.check(lobby.id, uid);
  if (arch03AhRenderPass) {
    arch03AhLog("canActAsHost @render", {
      result,
      reason: result ? "uid===acting" : "uid!==acting",
      uid,
      actingHostUserId: acting,
    });
  }
  return result;
}

/** Écrans de préparation (jeu choisi mais pas encore lancé). */
const GAME_SETUP_SCREENS = new Set([
  "traitre-prep",
  "hottake-prep",
  "speedvote-prep",
  "trivia-prep",
  "truthmeter-prep",
  "consensus-prep",
  "dilemma-prep",
  "clutch-prep",
  "drawit-prep",
  "wronganswer-prep",
  "holdup-prep",
  "bunker-prep",
  "guesslie-menu",
  "guesslie-setup",
  "guesslie-wait",
  "tiernight-select",
  "tiernight-prep",
  "tiernight-live-prep",
  "tiernight-create",
  "tiernight-create-roster",
]);

/** Guess The Lie : préparation par joueur - la session reste sur guesslie-menu. */
const GUESS_LIE_PREP_SCREENS = new Set(["guesslie-menu", "guesslie-setup", "guesslie-wait"]);

/** Tier Night : création locale / prep série / prep live depuis tiernight-select. */
const TIER_NIGHT_PREP_SCREENS = new Set([
  "tiernight-select",
  "tiernight-prep",
  "tiernight-live-prep",
  "tiernight-create",
  "tiernight-create-roster",
]);

function hasLocalTierNightRecap() {
  const local = getState().tierNightGame;
  if (!local?.recaps?.length) return false;
  const remote = getCachedGameSession()?.state?.tierNight;
  if (remote?.lobbyStarted) return false;
  const localRunId = local.runId || null;
  const remoteRunId = remote?.runId || null;
  if (localRunId && remoteRunId && localRunId !== remoteRunId) return false;
  return true;
}

export function canRouteToTierNightEnd(row) {
  const tn = row?.state?.tierNight;
  if (tn?.series?.phase === "series_end") {
    // Bridge legacy recap posé par finalize dernière manche, ou history non vide.
    if (tierNightRecapBelongsToRun(tn)) return true;
    const history = tn.series.roundHistory;
    return Array.isArray(history) && history.length > 0;
  }
  return tierNightRecapBelongsToRun(tn);
}

function warnBlockedTierNightEndRoute(row, source) {
  console.warn("[TierNight Route Blocked]", {
    source,
    screen: row?.screen,
    current: getCurrentScreen(),
    lobbyStarted: Boolean(row?.state?.tierNight?.lobbyStarted),
    runId: row?.state?.tierNight?.runId || null,
    recapRunId: row?.state?.tierNight?.recap?.runId || null,
    hasRecap: Boolean(row?.state?.tierNight?.recap?.recaps?.length),
  });
}

export function isCompatibleSessionScreen(sessionScreen, localScreen) {
  if (sessionScreen === localScreen) return true;
  /** Guess The Lie : prep par joueur (menu / setup / wait) - pas de traction entre ces écrans. */
  if (GUESS_LIE_PREP_SCREENS.has(sessionScreen) && GUESS_LIE_PREP_SCREENS.has(localScreen)) {
    return true;
  }
  if (
    (sessionScreen === "tiernight-select" ||
      sessionScreen === "tiernight-prep" ||
      sessionScreen === "tiernight-live-prep") &&
    TIER_NIGHT_PREP_SCREENS.has(localScreen)
  ) {
    return true;
  }
  /** Résultats ↔ classement : navigation locale sans forcer le retour via la session. */
  if (
    (sessionScreen === "results" && localScreen === "leaderboard") ||
    (sessionScreen === "leaderboard" && localScreen === "results")
  ) {
    return true;
  }
  /** Scores depuis le menu jeux / lobby en soirée : navigation locale libre. */
  if (
    (localScreen === "results" || localScreen === "leaderboard") &&
    (sessionScreen === "game-select" ||
      sessionScreen === "lobby" ||
      POST_GAME_SCREENS.has(sessionScreen))
  ) {
    return true;
  }
  /** Consulter le classement depuis le menu jeux / lobby (soirée en attente uniquement). */
  if (
    localScreen === "leaderboard" &&
    (sessionScreen === "game-select" || sessionScreen === "lobby")
  ) {
    if (isLobbyEveningStarted()) return false;
    return true;
  }
  /** Retour lobby volontaire depuis le menu jeux (suppress actif). */
  if (
    sessionScreen === "game-select" &&
    localScreen === "lobby" &&
    Date.now() < suppressSessionRouteUntil
  ) {
    return true;
  }
  /**
   * Hub soirée (screen DB = game-select) + mini-jeu en parallèle :
   * ne pas renvoyer vers le menu quand l'utilisateur est déjà en prep ou en partie.
   */
  if (sessionScreen === "game-select") {
    if (isOnGameSetupScreen(localScreen) || isActiveGameSessionScreen(localScreen)) {
      return true;
    }
  }
  /** Accueil / paramètres : libre si pas de partie en cours ; sinon rattrapage vers le jeu. */
  if (getState().inLobby && getState().lobby?.id) {
    if (isPassiveChromeScreen(localScreen)) {
      if (isActiveGameSessionScreen(sessionScreen)) return false;
      return true;
    }
  }
  return false;
}

export function isOnGameSetupScreen(screen = getCurrentScreen()) {
  return GAME_SETUP_SCREENS.has(screen);
}

/** Hub soirée : pas de traction automatique des invités. */
function isSessionHubScreen(screen) {
  if (!screen) return false;
  if (screen === "game-select" || screen === "lobby") return true;
  if (POST_GAME_SCREENS.has(screen)) {
    // Invité en partie ou en prépa : suit l'hôte vers résultats / classement.
    if (
      isGameSyncActive() &&
      !isLobbyHost() &&
      (isActiveGameSessionScreen(getCurrentScreen()) ||
        isOnGameSetupScreen(getCurrentScreen()))
    ) {
      return false;
    }
    return true;
  }
  return false;
}

/** Paramétrage ou partie active : l'invité doit suivre l'hôte. */
function shouldForceGuestFollowSession(screen) {
  if (!screen) return false;
  return isOnGameSetupScreen(screen) || isActiveGameSessionScreen(screen);
}

/** Filet pour écrans passifs (results, home…) : suit l'hôte vers résultats en fin de partie. */
export function tryFollowHostGameSession(row) {
  if (!isGameSyncActive() || isLobbyHost()) return false;
  if (!row) return false;
  const declared = row.screen;
  if (!declared || !POST_GAME_SCREENS.has(declared)) return false;
  const local = getCurrentScreen();
  if (!isActiveGameSessionScreen(local) && !isOnGameSetupScreen(local)) return false;
  handleSessionRoute(row);
  return true;
}

function maybeRouteToSessionScreen(row) {
  const local = getCurrentScreen();
  const effective = getEffectiveSessionScreen(row);
  if (!effective || local === effective) return;
  if (isBrowsingScoresWithRouteSuppress(local) && !isSessionAdvancedFromSuppress(effective)) {
    return;
  }
  handleSessionRoute(row);
}

function clearSuppressIfFollowingHost(screen, current) {
  if (
    shouldForceGuestFollowSession(screen) ||
    isSessionAdvancedFromSuppress(screen) ||
    shouldFollowHostGameLaunch(current, screen)
  ) {
    clearSessionRouteSuppress();
  }
}

function currentLobbyIdForSession() {
  return getState().lobby?.id || null;
}

export function getCachedGameSession() {
  const lobbyId = currentLobbyIdForSession();
  if (!shouldExposeCachedSession(cachedRow, lobbyId)) return null;
  return cachedRow;
}

export function onGameSessionChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Token incrémenté quand l'acting host change (présence lobby).
 * Les écrans jeu comparent ce token à un ack local mis à jour UNIQUEMENT
 * après un full-render réussi (voir needsActingHostUiRefresh).
 */
let actingHostUiRefreshToken = 0;
/** TEMP ARCH03-AH : active les logs canActAsHost pendant un notify/render. */
let arch03AhRenderPass = false;

export function getActingHostUiRefreshToken() {
  return actingHostUiRefreshToken;
}

export { needsActingHostUiRefresh } from "./hostPresence.js";

/**
 * Re-pousse la session cached aux listeners d'écran jeu.
 * Appelé quand le lobby détecte un changement d'acting host (hôte stale / retour).
 */
export function nudgeSessionListenersForActingHost() {
  const tokenBefore = actingHostUiRefreshToken;
  actingHostUiRefreshToken += 1;
  const tokenAfter = actingHostUiRefreshToken;
  arch03AhLog("nudgeSessionListenersForActingHost CALLED", {
    tokenBefore,
    tokenAfter,
    cachedRowScreen: cachedRow?.screen || null,
    cachedRowGameId: cachedRow?.game_id || null,
    listenerCount: listeners.size,
    actingHostUserId: getActingHostUserId(),
    localUid: getSupabaseUserId() || null,
  });
  arch03LiveLog("ARCH03-LIVE", "screen refresh requested/completed", {
    phase: "nudge-notify",
    token: tokenAfter,
    listenerCount: listeners.size,
    actingHostUserId: getActingHostUserId(),
    localUid: getSupabaseUserId() || null,
  });
  notify(cachedRow);
  // Notification UX acting host (une fois / token) - hors chemin claim lobby
  void import("./actingHostNotice.js")
    .then((m) => {
      arch03AhLog("acting notice after nudge", {
        token: tokenAfter,
        listenerCount: listeners.size,
        actingHostUserId: getActingHostUserId(),
        localUid: getSupabaseUserId() || null,
      });
      m.onActingHostElection(tokenAfter);
      m.flushPendingActingHostNotice?.();
    })
    .catch(() => {});
}

let notifying = false;
let pendingNotifyRow = null;
let hasPendingNotify = false;
/** Garde-fou : borne le drain anti-réentrance (ne devrait jamais s'enchaîner autant). */
const NOTIFY_MAX_DRAIN = 25;

/**
 * Exécute les listeners sur une COPIE du Set : un listener peut (dé)monter un écran,
 * donc muter `listeners` en pleine itération. Sans la copie, un listener ajouté pendant
 * la passe était revisité dans la même boucle → re-navigation/re-rendu en cascade
 * (freeze Firefox / OOM invité). On gère aussi les listeners async pour ne pas laisser
 * fuiter de rejets (`Uncaught (in promise): Failed to fetch`).
 */
function runNotify(row) {
  const snapshot = [...listeners];
  arch03AhLog("session listeners fire", {
    listenerCount: snapshot.length,
    token: actingHostUiRefreshToken,
    rowScreen: row?.screen || null,
    rowGameId: row?.game_id || null,
    actingHostUserId: getActingHostUserId(),
    localUid: getSupabaseUserId() || null,
  });
  arch03AhRenderPass = true;
  try {
    for (const fn of snapshot) {
      try {
        const ret = fn(row);
        if (ret && typeof ret.then === "function") {
          ret.catch((e) => console.warn("gameSync listener:", e?.message || e));
        }
      } catch (e) {
        console.warn("gameSync listener:", e?.message || e);
      }
    }
  } finally {
    arch03AhRenderPass = false;
  }
}

/**
 * Anti-réentrance : si un listener relance une notification synchrone (via navigate →
 * mount → refresh), on ne récurse pas - on mémorise la dernière `row` et on la traite
 * après la passe courante. Coupe l'emballement synchrone à la racine.
 */
function notify(row) {
  if (notifying) {
    pendingNotifyRow = row;
    hasPendingNotify = true;
    return;
  }
  notifying = true;
  try {
    runNotify(row);
    let drain = 0;
    while (hasPendingNotify && drain < NOTIFY_MAX_DRAIN) {
      hasPendingNotify = false;
      const next = pendingNotifyRow;
      pendingNotifyRow = null;
      runNotify(next);
      drain += 1;
    }
    hasPendingNotify = false;
    pendingNotifyRow = null;
  } finally {
    notifying = false;
  }
}

export function userIdForName(name) {
  const p = getState().lobby?.participants?.find((x) => x.name === name);
  if (p?.userId) return p.userId;
  if (name && name === getLocalDisplayName()) return getSupabaseUserId();
  return null;
}

export function getLocalParticipantUid() {
  const local = getState().lobby?.participants?.find((p) => p.isLocal && p.userId);
  if (local?.userId) return local.userId;
  return getSupabaseUserId();
}

export function requireLocalParticipantUid() {
  const uid = getLocalParticipantUid();
  if (uid) return uid;
  throw new Error("Synchronisation du joueur en cours. Réessaie dans un instant.");
}

export function requirePlayerUid(name) {
  const uid = userIdForName(name);
  if (uid) return uid;
  throw new Error("Synchronisation des joueurs en cours. Réessaie dans un instant.");
}

export function nameForUserId(uid) {
  if (uid == null || uid === "") return null;
  const key = String(uid);
  const p = getState().lobby?.participants?.find((x) => x.userId === key);
  if (p?.name) return p.name;
  const localUid = getSupabaseUserId();
  if (localUid && localUid === key) return getLocalDisplayName();
  const byName = getState().lobby?.participants?.find((x) => x.name === key);
  if (byName) return key;
  return null;
}

/** Clé answer/vote/score (uid ou pseudo) → pseudo affiché. */
export function playerKeyToDisplayName(key) {
  return nameForUserId(key) || null;
}

/** Votes / réponses indexés par uid ou pseudo → clés = pseudos actifs. */
export function normalizePlayerVotesMap(votes = {}, playerNames = getActivePlayerNames()) {
  return normalizePlayerKeyedMap(votes, playerNames, (key) => {
    const mapped = playerKeyToDisplayName(key);
    if (mapped) return mapped;
    return playerNames.includes(String(key)) ? String(key) : null;
  });
}

function mapReadyByName(readyByUid = {}) {
  const out = {};
  Object.entries(readyByUid).forEach(([uid, val]) => {
    const name = nameForUserId(uid) || uid;
    out[name] = Boolean(val);
  });
  return out;
}

function mapReadyByUid(readyByName = {}) {
  const out = {};
  Object.entries(readyByName).forEach(([name, val]) => {
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    out[uid] = Boolean(val);
  });
  return out;
}

function mapVotesByName(votesByUid = {}) {
  return normalizePlayerVotesMap(votesByUid);
}

function mapVotesByUid(votesByName = {}) {
  const out = {};
  Object.entries(votesByName).forEach(([name, val]) => {
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    if (val != null) out[uid] = val;
  });
  return out;
}

function playerKeyToRemoteUid(key) {
  if (key == null || key === "") return null;
  const raw = String(key);
  if (getState().lobby?.participants?.some((p) => p.userId === raw)) return raw;
  if (getSupabaseUserId() === raw) return raw;
  return userIdForName(raw);
}

/**
 * Audit badges et stats n°2 — points et stats de la soirée : un joueur parti
 * garde son pseudo (liste `eveningPlayerNames` de la session) au lieu d'être
 * ignoré, puis effacé du serveur à l'envoi suivant de l'hôte.
 */
function eveningNamesContext() {
  const lobbyId = currentLobbyIdForSession();
  const participants = getState().lobby?.participants || [];
  rememberEveningParticipants(lobbyId, participants);
  return { lobbyId, participants, names: getEveningPlayerNames(lobbyId) };
}

function eveningKeyToDisplayName(key) {
  const name = playerKeyToDisplayName(key);
  if (name) return name;
  if (key == null || key === "") return null;
  const { names, participants } = eveningNamesContext();
  return departedDisplayName(String(key), names, participants);
}

function eveningNameToRemoteUid(name) {
  const uid = playerKeyToRemoteUid(name);
  if (uid) return uid;
  if (name == null || name === "") return null;
  const { names, participants } = eveningNamesContext();
  return departedUidForName(String(name), names, participants);
}

/** Liste uid → pseudo reçue d'une session (à appeler avant de lire ses points). */
export function rememberSessionEveningPlayerNames(sessionState) {
  if (!sessionState || typeof sessionState !== "object") return;
  rememberEveningPlayerNames(
    currentLobbyIdForSession(),
    sessionState[EVENING_PLAYER_NAMES_KEY],
    getState().lobby?.participants || []
  );
}

function playerNamesToUids(names = []) {
  return (names || []).map((name) => playerKeyToRemoteUid(name)).filter(Boolean);
}

function mapTargetVotesByUid(votesByName = {}) {
  const out = {};
  Object.entries(votesByName || {}).forEach(([voter, target]) => {
    if (target == null) return;
    const voterUid = playerKeyToRemoteUid(voter);
    const targetUid = playerKeyToRemoteUid(target);
    if (voterUid && targetUid) out[voterUid] = targetUid;
  });
  return out;
}

function mapValuesByUid(valuesByName = {}, normalizeValue = (val) => val) {
  const out = {};
  Object.entries(valuesByName || {}).forEach(([name, val]) => {
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    const normalized = normalizeValue(val, name);
    if (normalized != null) out[uid] = normalized;
  });
  return out;
}

function normalizeTriviaAnswersForPlayers(answers = {}) {
  const players = getActivePlayerNames();
  return normalizeTriviaAnswersMap(answers, players, (key) => {
    const mapped = playerKeyToDisplayName(key);
    if (mapped) return mapped;
    return players.includes(String(key)) ? String(key) : null;
  });
}

function mapTriviaAnswersByName(answersByUid = {}) {
  return normalizeTriviaAnswersForPlayers(
    Object.fromEntries(
      Object.entries(answersByUid).filter(
        ([, val]) => val && Number.isInteger(val.answerIndex)
      )
    )
  );
}

function mapTriviaAnswersByUid(answersByName = {}) {
  const out = {};
  Object.entries(answersByName).forEach(([name, val]) => {
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    if (val && Number.isInteger(val.answerIndex)) {
      out[uid] = {
        answerIndex: val.answerIndex,
        answeredAt: val.answeredAt || null,
      };
    }
  });
  return out;
}

function mapConsensusAnswersByName(answersByUid = {}) {
  const out = {};
  Object.entries(answersByUid).forEach(([uid, val]) => {
    const name = playerKeyToDisplayName(uid);
    if (!name || !val || !Number.isFinite(val.value)) return;
    const prev = out[name];
    const next = {
      value: val.value,
      timestamp: val.timestamp || 0,
      submittedAt: val.submittedAt || null,
      questionIdx: val.questionIdx ?? null,
      imputed: Boolean(val.imputed),
    };
    if (!prev) {
      out[name] = next;
      return;
    }
    out[name] = pickLatestConsensusAnswer(prev, next);
  });
  return out;
}

function mapConsensusAnswersByUid(answersByName = {}) {
  const out = {};
  Object.entries(answersByName).forEach(([name, val]) => {
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    if (val && Number.isFinite(val.value)) {
      out[uid] = {
        value: val.value,
        timestamp: val.timestamp || 0,
        submittedAt: val.submittedAt || null,
        questionIdx: val.questionIdx ?? null,
        imputed: Boolean(val.imputed),
      };
    }
  });
  return out;
}

function mapSubmissionsByName(subsByUid = {}) {
  const out = {};
  Object.entries(subsByUid).forEach(([uid, val]) => {
    const name = nameForUserId(uid) || uid;
    if (val) out[name] = val;
  });
  return out;
}

function mapSubmissionsByUid(subsByName = {}) {
  const out = {};
  Object.entries(subsByName).forEach(([name, val]) => {
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    if (val) out[uid] = val;
  });
  return out;
}

function mapPlacementsByName(placementsByUid = {}) {
  const out = {};
  Object.entries(placementsByUid).forEach(([uid, val]) => {
    const name = nameForUserId(uid) || uid;
    if (val) out[name] = val;
  });
  return out;
}

function mapPlacementsByUid(placementsByName = {}) {
  const out = {};
  Object.entries(placementsByName).forEach(([name, val]) => {
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    if (val) out[uid] = val;
  });
  return out;
}

export function hotTakeToRemote(session) {
  return {
    customTakes: session.customTakes || [],
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    pausedBy: session.pausedBy ? userIdForName(session.pausedBy) : null,
    selectedThemeId: session.selectedThemeId || "catalog",
    roundCount: session.roundCount ?? 5,
    deck: session.deck || null,
    takeIdx: session.takeIdx ?? 0,
    phase: session.phase || null,
    votes: mapVotesByUid(session.votes || {}),
    voteEndsAt: session.voteEndsAt || null,
    voteTimerRemaining:
      session.voteTimerRemaining != null ? session.voteTimerRemaining : null,
    intermissionEndsAt: session.intermissionEndsAt || null,
    takeScored: Boolean(session.takeScored),
    matchScores: scoresToRemote(session.matchScores || {}),
    lastRound: session.lastRound
      ? {
          ...session.lastRound,
          deltas: scoresToRemote(session.lastRound.deltas || {}),
        }
      : null,
  };
}

/** FEATURE-TIERNIGHT-03-B / B1 / B1-bis — prep série (settings + ready + setupEpoch). */
export function tierNightPrepToRemote(session = {}) {
  const roundRaw = session.roundCount;
  const remote = {
    categoryIds: Array.isArray(session.categoryIds)
      ? session.categoryIds.map(String)
      : ["*"],
    roundCount: roundRaw == null || roundRaw === "" ? null : Number(roundRaw),
    ready: mapReadyByUid(session.ready || {}),
    setupEpoch: Number(session.setupEpoch) || 0,
  };
  if (session.poolInvalidateRequestId) {
    remote.poolInvalidateRequestId = String(session.poolInvalidateRequestId);
  } else if (session.poolInvalidateRequestId === null) {
    remote.poolInvalidateRequestId = null;
  }
  return remote;
}

export function tierNightPrepFromRemote(remote) {
  if (!remote || typeof remote !== "object") {
    return {
      categoryIds: ["*"],
      roundCount: 5,
      ready: {},
      setupEpoch: 0,
      poolInvalidateRequestId: null,
    };
  }
  // FEATURE-TIERNIGHT-03-C — ignorer path/wizard legacy (ne pas créer un prep parallèle).
  const roundRaw = remote.roundCount;
  return {
    categoryIds: Array.isArray(remote.categoryIds)
      ? remote.categoryIds.map(String)
      : ["*"],
    roundCount: roundRaw == null || roundRaw === "" ? null : Number(roundRaw),
    ready: mapReadyByName(remote.ready || {}),
    setupEpoch: Number(remote.setupEpoch) || 0,
    poolInvalidateRequestId: remote.poolInvalidateRequestId
      ? String(remote.poolInvalidateRequestId)
      : null,
  };
}

export function hotTakeFromRemote(remote) {
  if (!remote) return null;
  return {
    customTakes: remote.customTakes || [],
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    pausedBy: remote.pausedBy ? nameForUserId(remote.pausedBy) || remote.pausedBy : null,
    selectedThemeId: remote.selectedThemeId || "catalog",
    roundCount: remote.roundCount ?? 5,
    deck: remote.deck || null,
    takeIdx: remote.takeIdx ?? 0,
    phase: remote.phase || null,
    votes: mapVotesByName(remote.votes || {}),
    voteEndsAt: remote.voteEndsAt || null,
    voteTimerRemaining:
      remote.voteTimerRemaining != null ? remote.voteTimerRemaining : null,
    intermissionEndsAt: remote.intermissionEndsAt || null,
    takeScored: Boolean(remote.takeScored),
    matchScores: scoresFromRemote(remote.matchScores || {}),
    lastRound: remote.lastRound
      ? {
          ...remote.lastRound,
          deltas: scoresFromRemote(remote.lastRound.deltas || {}),
        }
      : null,
  };
}

/** Fusion des votes uid (écriture patch) - évite d’écraser les votes des autres joueurs. */
function mergeRemoteHotTakeVotesUid(cur, inc) {
  const curVotes = cur?.votes || {};
  const incVotes = inc?.votes || {};
  if (isNewHotTakeVoteRound(cur, inc)) return incVotes;
  if (
    (inc?.phase === "voting" && cur?.phase === "voting") ||
    inc?.phase === "reveal" ||
    cur?.phase === "reveal"
  ) {
    return { ...curVotes, ...incVotes };
  }
  return incVotes;
}

/** Fusion des « prêt » uid (écriture patch). */
function mergeRemoteReadyUid(cur, inc) {
  return { ...(cur?.ready || {}), ...(inc?.ready || {}) };
}

/** Fusion locale à l’application d’une session distante. */
function mergeHotTakeGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newVoteRound = isNewHotTakeVoteRound(local, remote);
  const me = getLocalDisplayName();
  const remoteVotes = remote.votes || {};
  const localVotes = local.votes || {};
  let votes = remoteVotes;
  if (newVoteRound) {
    votes = remoteVotes;
  } else if (remote.phase === "voting") {
    // AUDIT-009 / SYN-VOTE-ROLLBACK-01B : remote gagne (A→B). Ancien
    // `{...remote,...local}` conservait A chez hôte/invités après un revote.
    votes = mergePlayerVoteMapsForCatchUp(localVotes, remoteVotes);
  } else if (remote.phase === "reveal" || local.phase === "reveal") {
    votes = mergePlayerVoteMapsForCatchUp(localVotes, remoteVotes);
  }
  votes = normalizePlayerVotesMap(votes);
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};
  const customTakes = mergeHotTakeCustomTakes(
    local.customTakes || [],
    remote.customTakes || [],
    me
  );
  return {
    ...local,
    ...remote,
    phase: mergeHotTakePhase(local, remote),
    votes,
    ready,
    customTakes,
    deck: mergeCustomGameDeck(local, remote),
    takeScored: mergeRoundFlag(local.takeScored, remote.takeScored, newVoteRound),
    // AUDIT-001 — clear autoritatif prep/launch vs merge max intra-partie.
    matchScores: mergeMatchScoresForFullHydrate(local, remote),
    lastRound: remote.lastRound ?? local.lastRound ?? null,
  };
}

function isNewHotTakeVoteRoundUid(cur, inc) {
  return isNewHotTakeVoteRound(cur, inc);
}

function mergeRemoteSpeedVoteVotesUid(cur, inc) {
  const curVotes = cur?.votes || {};
  const incVotes = inc?.votes || {};
  if (isNewSpeedVoteVoteRound(cur, inc)) return incVotes;
  if (
    (inc?.phase === "voting" && cur?.phase === "voting") ||
    inc?.phase === "reveal" ||
    cur?.phase === "reveal"
  ) {
    return { ...curVotes, ...incVotes };
  }
  return incVotes;
}

function mergeDrawItGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  if (isStaleDrawItRound(local, remote)) return local;
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};
  const drawerOrder =
    Array.isArray(remote.drawerOrder) && remote.drawerOrder.length
      ? remote.drawerOrder
      : local.drawerOrder || [];
  const merged = {
    ...local,
    ...remote,
    ready,
    runId:
      !remote.lobbyStarted && !remote.runId
        ? null
        : remote.runId || local.runId || null,
    drawerOrder,
    participants:
      Array.isArray(remote.participants) && remote.participants.length
        ? remote.participants
        : local.participants || [],
  };
  if (remote.lobbyStarted || local.lobbyStarted) {
    merged.customWords = [];
  } else if (Array.isArray(remote.customWords)) {
    merged.customWords = mergeDrawItCustomWords(
      local.customWords || [],
      stripDrawItCustomWordTexts(remote.customWords),
      getLocalDisplayName(),
      getSupabaseUserId() || getLocalParticipantUid()
    );
  } else {
    merged.customWords = sanitizeDrawItCustomWords(local.customWords);
  }
  if (isNewDrawItRound(local, remote)) {
    // Nouvelle identité runId+roundIdx : aucun timestamp de l'ancienne manche
    // ne doit survivre, même face à un payload distant incomplet.
    merged.roundStartAt = remote.roundStartAt ?? null;
    merged.roundEndsAt = remote.roundEndsAt ?? null;
    merged.strokes = Array.isArray(remote.strokes) ? remote.strokes : [];
    merged.strokeSeq = remote.strokeSeq ?? 0;
    merged.canvasEpoch = remote.canvasEpoch ?? 0;
    merged.suppressedStrokeIds = [];
    merged.editLog = [];
    merged.eraseOpIds = [];
  } else {
    const snapshot = mergeDrawItDurableSnapshot(local, remote);
    merged.strokes = snapshot.strokes;
    merged.strokeSeq = snapshot.strokeSeq;
    merged.canvasEpoch = snapshot.canvasEpoch;
    merged.suppressedStrokeIds = snapshot.suppressedStrokeIds;
    merged.editLog = snapshot.editLog || [];
    merged.eraseOpIds = snapshot.eraseOpIds || [];
  }
  return merged;
}

function mergeDrawItPatchState(cur, inc, { mergeReadyUid }) {
  if (!cur) return inc;
  if (!inc) return cur;
  if (isReadyOnlyGamePatch(inc)) {
    return { ...cur, ready: mergeReadyUid(cur, inc) };
  }
  const merged = {
    ...cur,
    ...inc,
    ready: mergeReadyUid(cur, inc),
  };
  if (merged.lobbyStarted) {
    merged.customWords = [];
  } else {
    merged.customWords = nextDrawItCustomWordsFromPrepPatch(
      cur.customWords,
      inc,
      false
    );
  }
  if (!merged.lobbyStarted && Object.prototype.hasOwnProperty.call(inc, "runId")) {
    merged.runId = inc.runId || null;
  }
  return merged;
}

function mergeSpeedVoteGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newVoteRound = isNewSpeedVoteVoteRound(local, remote);
  const remoteVotes = remote.votes || {};
  const localVotes = local.votes || {};
  let votes = remoteVotes;
  if (newVoteRound) {
    votes = remoteVotes;
  } else if (remote.phase === "voting") {
    // AUDIT-009 : même contrat catch-up que Dilemma / HotTake.
    votes = mergePlayerVoteMapsForCatchUp(localVotes, remoteVotes);
  } else if (remote.phase === "reveal" || local.phase === "reveal") {
    votes = mergePlayerVoteMapsForCatchUp(localVotes, remoteVotes);
  }
  votes = normalizePlayerVotesMap(votes);
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};
  return {
    ...local,
    ...remote,
    phase: mergeSpeedVotePhase(local, remote),
    votes,
    ready,
    roundScored: mergeRoundFlag(local.roundScored, remote.roundScored, newVoteRound),
    // AUDIT-001
    matchScores: mergeMatchScoresForFullHydrate(local, remote),
  };
}

function isNewClutchRoundUid(cur, inc) {
  return isNewClutchRound(cur, inc);
}

/** Taps Clutch (clé uid ou pseudo, valeur { ms, at }) → clés = pseudos actifs. */
function normalizeClutchTaps(taps = {}, allowedNames = null) {
  // Snapshot participants when provided - never shrink to live lobby alone (leave mid-round).
  const names =
    Array.isArray(allowedNames) && allowedNames.length > 0
      ? allowedNames
      : getActivePlayerNames();
  return normalizePlayerKeyedMap(taps, names, (key) => {
    const mapped = playerKeyToDisplayName(key);
    if (mapped) return mapped;
    return names.includes(String(key)) ? String(key) : null;
  });
}

function mergeRemoteClutchTapsUid(cur, inc) {
  const curTaps = cur?.taps || {};
  const incTaps = inc?.taps || {};
  if (isNewClutchRound(cur, inc)) return incTaps;
  if (inc?.phase === "active" || inc?.phase === "reveal" || cur?.phase === "reveal") {
    // First tap wins - never replace a frozen click with a late/recomputed patch.
    return mergeClutchTapsFrozen(curTaps, incTaps);
  }
  return mergeClutchTapsFrozen(curTaps, incTaps);
}

function mergeClutchParticipantsLocal(local, remote) {
  if (sessionHasClutchParticipantSnapshot(remote)) {
    return normalizeClutchParticipantEntries(remote.participants);
  }
  if (sessionHasClutchParticipantSnapshot(local)) {
    return normalizeClutchParticipantEntries(local.participants);
  }
  return normalizeClutchParticipantEntries(remote?.participants || local?.participants || []);
}

function mergeClutchGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newRound = isNewClutchRound(local, remote);
  const remoteTaps = remote.taps || {};
  const localTaps = local.taps || {};
  let taps = remoteTaps;
  if (newRound) {
    taps = remoteTaps;
  } else {
    // Remote first, then local only fills missing keys (in-flight optimistic).
    taps = mergeClutchTapsFrozen(remoteTaps, localTaps);
  }
  const participants = mergeClutchParticipantsLocal(local, remote);
  const allowNames = resolveClutchParticipantNames(
    { participants },
    {
      activeNames: getActivePlayerNames(),
      resolveNameByUserId: (uid) => nameForUserId(uid),
    }
  );
  taps = normalizeClutchTaps(taps, allowNames);
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};
  return {
    ...local,
    ...remote,
    phase: mergeClutchPhase(local, remote),
    taps,
    ready,
    participants,
    roundScored: mergeRoundFlag(local.roundScored, remote.roundScored, newRound),
    // AUDIT-001
    matchScores: mergeMatchScoresForFullHydrate(local, remote),
    lastRound: remote.lastRound ?? local.lastRound ?? null,
  };
}

function isNewWrongAnswerRoundUid(cur, inc) {
  return isNewWrongAnswerRound(cur, inc);
}

/** Réponses texte Wrong Answer Only (clé uid ou pseudo) → clés = pseudos actifs. */
function normalizeWrongAnswerAnswers(answers = {}) {
  const names = getActivePlayerNames();
  return normalizePlayerKeyedMap(answers, names, (key) => {
    const mapped = playerKeyToDisplayName(key);
    if (mapped) return mapped;
    return names.includes(String(key)) ? String(key) : null;
  });
}

function mergeRemoteWrongAnswerAnswersUid(cur, inc) {
  const curAnswers = cur?.answers || {};
  const incAnswers = inc?.answers || {};
  if (isNewWrongAnswerRound(cur, inc)) return incAnswers;
  return { ...curAnswers, ...incAnswers };
}

/** Votes Wrong Answer Only (clé uid ou pseudo, valeur = uid/pseudo auteur voté). */
function normalizeWrongAnswerVotes(votes = {}) {
  return normalizePlayerVotesMap(votes);
}

function mergeRemoteWrongAnswerVotesUid(cur, inc) {
  const curVotes = cur?.votes || {};
  const incVotes = inc?.votes || {};
  if (isNewWrongAnswerRound(cur, inc)) return incVotes;
  return { ...curVotes, ...incVotes };
}

function mergeWrongAnswerGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newRound = isNewWrongAnswerRound(local, remote);
  const remoteAnswers = remote.answers || {};
  const localAnswers = local.answers || {};
  const remoteVotes = remote.votes || {};
  const localVotes = local.votes || {};
  const answers = normalizeWrongAnswerAnswers(
    newRound ? remoteAnswers : { ...remoteAnswers, ...localAnswers }
  );
  const votes = normalizeWrongAnswerVotes(
    newRound ? remoteVotes : { ...remoteVotes, ...localVotes }
  );
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};
  return {
    ...local,
    ...remote,
    phase: mergeWrongAnswerPhase(local, remote, { newRound }),
    answers,
    votes,
    ready,
    roundScored: mergeRoundFlag(local.roundScored, remote.roundScored, newRound),
    // AUDIT-001
    matchScores: mergeMatchScoresForFullHydrate(local, remote),
    lastRound: newRound ? remote.lastRound ?? null : remote.lastRound ?? local.lastRound ?? null,
  };
}

function isNewTraitreVoteRoundUid(cur, inc) {
  return isNewTraitreVoteRound(cur, inc);
}

function mergeRemoteTraitreVotesUid(cur, inc) {
  const curVotes = cur?.votes || {};
  const incVotes = inc?.votes || {};
  if (isNewTraitreVoteRound(cur, inc) || isTraitreVoteResetAfterTie(cur, inc)) return incVotes;
  if (inc?.phase === "vote" || cur?.phase === "vote") {
    return { ...curVotes, ...incVotes };
  }
  return incVotes;
}

/** Votes Spot the fake : uid ou pseudo → clés = survivants (`alive`). */
function normalizeTraitreVotesMap(votes = {}, alive = []) {
  const activeNames = getActivePlayerNames();
  return normalizeKeyedVotes(votes, alive, (key) => {
    const mapped = nameForUserId(key);
    if (mapped) return mapped;
    const s = String(key);
    if (alive.includes(s)) return s;
    if (activeNames.includes(s)) return s;
    return null;
  });
}

function mergeTraitreGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  if (local?.matchId && !remote?.matchId && remote.lobbyStarted !== false) return local;
  if (isNewTraitreGame(local, remote)) {
    const pairId = remote.pairId ?? null;
    return {
      ...remote,
      pairId,
      impostorName: remote.impostorRevealed ? remote.impostorName ?? null : null,
      ...traitrePrivateRoleFields(local, pairId, true),
    };
  }
  const newVoteRound = isNewTraitreVoteRound(local, remote);
  const tieVoteReset = isTraitreVoteResetAfterTie(local, remote);
  const remoteVotes = remote.votes || {};
  const localVotes = local.votes || {};
  const aliveList = remote.alive?.length
    ? [...remote.alive]
    : [...(local.alive || getActivePlayerNames())];
  let votes = remoteVotes;
  if (newVoteRound || tieVoteReset) {
    votes = remoteVotes;
  } else if (remote.phase === "vote" || local.phase === "vote") {
    votes = { ...remoteVotes, ...localVotes };
  } else if (remote.phase === "final" || local.phase === "final") {
    votes = { ...remoteVotes, ...localVotes };
  }
  if (
    remote.phase === "vote" ||
    local.phase === "vote" ||
    remote.phase === "final" ||
    local.phase === "final"
  ) {
    votes = normalizeTraitreVotesMap(votes, aliveList);
  }
  const remoteAcks = remote.dealAcks || {};
  const localAcks = local.dealAcks || {};
  const dealAcks = { ...remoteAcks, ...localAcks };
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};
  const pairId = remote.pairId || local.pairId || null;
  const invalidateRole = shouldInvalidateTraitrePrivateRole(local, remote);
  const privateRole = traitrePrivateRoleFields(
    local,
    pairId,
    invalidateRole,
    remote.matchId || local.matchId || null
  );
  return {
    ...local,
    ...remote,
    phase: mergeTraitrePhase(local.phase, remote.phase, {
      newVoteRound,
      staleVotePatch: isStaleTraitreVotePatch(local, remote),
    }),
    pairId,
    impostorName: (() => {
      if (invalidateRole) {
        return remote.impostorRevealed && remote.impostorName ? remote.impostorName : null;
      }
      if (isLobbyHost() && local.impostorName) return local.impostorName;
      if (remote.impostorRevealed && remote.impostorName) return remote.impostorName;
      if (local.isLocalImpostor === true) return getLocalDisplayName();
      return null;
    })(),
    ...privateRole,
    matchId: remote.matchId || local.matchId || null,
    votes,
    dealAcks,
    ready,
    tieAfterVote: tieVoteReset ? true : Boolean(remote.tieAfterVote),
  };
}

function isNewSpeedVoteVoteRoundUid(cur, inc) {
  return isNewSpeedVoteVoteRound(cur, inc);
}

function isNewTriviaQuestionRound(cur, inc) {
  if (!inc) return false;
  if (
    inc.runId &&
    cur?.runId &&
    inc.runId !== cur.runId
  ) {
    return true;
  }
  return (
    inc.phase === "question" &&
    inc.questionIdx != null &&
    cur?.questionIdx != null &&
    inc.questionIdx !== cur.questionIdx &&
    Object.keys(inc.answers || {}).length === 0
  );
}

function mergeRemoteTriviaAnswersUid(cur, inc) {
  const curAnswers = cur?.answers || {};
  const incAnswers = inc?.answers || {};
  if (isNewTriviaQuestionRound(cur, inc)) return incAnswers;
  if (
    (inc?.phase === "question" && cur?.phase === "question") ||
    inc?.phase === "reveal" ||
    cur?.phase === "reveal" ||
    inc?.phase === "final" ||
    cur?.phase === "final"
  ) {
    return mergeTriviaAnswersUid(curAnswers, incAnswers);
  }
  return incAnswers;
}

function mergeTriviaGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newQuestionRound = isNewTriviaQuestionRound(local, remote);
  const questionIdxChanged =
    remote.questionIdx != null &&
    local?.questionIdx != null &&
    remote.questionIdx !== local.questionIdx;
  const remoteAnswers = remote.answers || {};
  const localAnswers = local.answers || {};
  let answers = remoteAnswers;
  if (newQuestionRound || (questionIdxChanged && remote.phase === "question")) {
    answers = normalizeTriviaAnswersForPlayers(remoteAnswers);
  } else if (
    remote.phase === "question" ||
    remote.phase === "reveal" ||
    remote.phase === "final"
  ) {
    if (remote.phase === "question" && isGameSyncActive()) {
      answers = normalizeTriviaAnswersForPlayers(remoteAnswers);
    } else {
      answers = normalizeTriviaAnswersForPlayers({ ...localAnswers, ...remoteAnswers });
    }
  }
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};
  const deck = remote.deck || local.deck;
  const currentQuestion = deriveTriviaCurrentQuestion(
    deck,
    remote.questionIdx ?? 0,
    remote.currentQuestion ?? local.currentQuestion ?? null
  );
  return {
    ...local,
    ...remote,
    ready,
    answers,
    currentQuestion,
    matchScores: { ...(remote.matchScores || {}) },
    questionScored: mergeRoundFlag(local.questionScored, remote.questionScored, newQuestionRound),
    podiumApplied: mergeRoundFlag(local.podiumApplied, remote.podiumApplied, newQuestionRound),
  };
}

function isNewTriviaQuestionRoundUid(cur, inc) {
  return isNewTriviaQuestionRound(cur, inc);
}

function mergeRemoteConsensusAnswersUid(cur, inc) {
  const curAnswers = cur?.answers || {};
  const incAnswers = inc?.answers || {};
  if (isNewConsensusQuestionRound(cur, inc)) return incAnswers;
  const merged = { ...curAnswers };
  Object.entries(incAnswers).forEach(([uid, incoming]) => {
    const current = merged[uid];
    merged[uid] = pickLatestConsensusAnswer(current, incoming);
  });
  return merged;
}

function mergeConsensusGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newGame = isNewConsensusGame(local, remote);
  if (newGame) {
    const ready = mergeReadyMapsLocal(
      {},
      remote.ready || {},
      getActivePlayerNames(),
      getLocalDisplayName()
    );
    return { ...remote, ready };
  }
  const aheadAnswers = consensusAheadAnswers(local, remote);
  const newQuestionRound =
    aheadAnswers != null || isNewConsensusQuestionRound(local, remote);
  const remoteAnswers = remote.answers || {};
  const localAnswers = local.answers || {};
  let answers = remoteAnswers;
  if (aheadAnswers) {
    answers = aheadAnswers;
  } else if (newQuestionRound) {
    answers = remoteAnswers;
  } else if (
    remote.phase === "question" ||
    remote.phase === "reveal-pending" ||
    remote.phase === "reveal" ||
    remote.phase === "final"
  ) {
    answers = { ...remoteAnswers };
    const me = getLocalDisplayName();
    const mergedLocal = pickLatestConsensusAnswer(localAnswers[me], remoteAnswers[me]);
    if (mergedLocal) answers[me] = mergedLocal;
  }
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};
  return {
    ...local,
    ...remote,
    ready,
    phase: mergeConsensusPhase(local.phase, remote.phase, { newQuestionRound, newGame }),
    answers,
    matchScores: scoresFromRemote({
      ...scoresToRemote(local.matchScores || {}),
      ...scoresToRemote(remote.matchScores || {}),
    }),
    roundScored: mergeRoundFlag(local.roundScored, remote.roundScored, newQuestionRound),
    lastRound: newQuestionRound
      ? remote.lastRound ?? null
      : normalizeConsensusLastRoundRemote(remote.lastRound ?? local.lastRound),
    podiumApplied: mergeRoundFlag(local.podiumApplied, remote.podiumApplied, newQuestionRound),
  };
}

function normalizeConsensusPlayerList(list = []) {
  const names = new Set();
  list.forEach((id) => {
    const name = playerKeyToDisplayName(id);
    if (name && getActivePlayerNames().includes(name)) names.add(name);
  });
  return [...names];
}

function normalizeConsensusLastRoundRemote(lastRound) {
  if (!lastRound) return null;
  return {
    ...lastRound,
    deltas: scoresFromRemote(lastRound.deltas || {}),
    precisionPlayers: normalizeConsensusPlayerList(lastRound.precisionPlayers),
    closestPlayers: normalizeConsensusPlayerList(lastRound.closestPlayers),
    intuitionPlayers: normalizeConsensusPlayerList(lastRound.intuitionPlayers),
    consensusPlayers: normalizeConsensusPlayerList(lastRound.consensusPlayers),
  };
}

function isNewConsensusQuestionRoundUid(cur, inc) {
  return isNewConsensusQuestionRound(cur, inc);
}

function isNewDilemmaVoteRoundUid(cur, inc) {
  return isNewDilemmaVoteRound(cur, inc);
}

function mergeRemoteDilemmaVotes(cur, inc) {
  const curVotes = cur?.votes || {};
  const incVotes = inc?.votes || {};
  if (isNewDilemmaVoteRound(cur, inc)) return incVotes;
  if (
    (inc?.phase === "voting" && cur?.phase === "voting") ||
    inc?.phase === "reveal" ||
    cur?.phase === "reveal"
  ) {
    return { ...curVotes, ...incVotes };
  }
  return incVotes;
}

function isNewGuessLieVoteRound(cur, inc) {
  return inc?.roundIdx != null && inc.roundIdx !== cur?.roundIdx;
}

function mergeRemoteGuessLieVotes(cur, inc) {
  const curVotes = cur?.votes || {};
  const incVotes = inc?.votes || {};
  if (isNewGuessLieVoteRound(cur, inc)) return incVotes;
  if (inc?.votes !== undefined) {
    return { ...curVotes, ...incVotes };
  }
  if (
    (inc?.phase === "voting" && cur?.phase === "voting") ||
    inc?.phase === "reveal" ||
    cur?.phase === "reveal"
  ) {
    return { ...curVotes, ...incVotes };
  }
  return curVotes;
}

function mergeGuessLieGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newVoteRound = isNewGuessLieVoteRound(local, remote);
  const lobbyReset = shouldApplyGuessLieLobbyReset(local, remote);
  const inPrep = isGuessLieInPrep(local, remote);
  const remoteVotes = remote.votes || {};
  const localVotes = local.votes || {};
  let votes = remoteVotes;
  if (newVoteRound) {
    votes = remoteVotes;
  } else {
    votes = { ...remoteVotes, ...localVotes };
    const name = getLocalDisplayName();
    if (localVotes[name] != null) votes[name] = localVotes[name];
  }
  return {
    ...local,
    ...remote,
    sessionId: remote.sessionId ?? local.sessionId ?? getState().lobbyCode ?? null,
    submissions: mergeGuessLieSubmissions(local.submissions, remote.submissions, {
      reset: lobbyReset,
      prepPhase: inPrep && !lobbyReset,
      localName: getLocalDisplayName(),
    }),
    phase: newVoteRound
      ? (remote.phase ?? local.phase)
      : mergeForwardGamePhase(local.phase, remote.phase),
    votes,
    roundScored: mergeRoundFlag(local.roundScored, remote.roundScored, newVoteRound),
    statsRecordedRoundIdx: mergeMaxIndex(local.statsRecordedRoundIdx, remote.statsRecordedRoundIdx),
    lobbyComplete: mergeGuessLieLobbyComplete(local, remote, { lobbyReset }),
  };
}

function mergeDilemmaGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newVoteRound = isNewDilemmaVoteRound(local, remote);
  const me = getLocalDisplayName();
  const ready = mergeReadyMapsLocal(
    local.ready || {},
    remote.ready || {},
    getActivePlayerNames(),
    me
  );
  const customDilemmas =
    remote.lobbyStarted || local.lobbyStarted
      ? remote.customDilemmas || []
      : mergeDilemmaCustomDilemmas(
          local.customDilemmas || [],
          remote.customDilemmas || [],
          me
        );
  const remoteVotes = remote.votes || {};
  const localVotes = local.votes || {};
  let votes = remoteVotes;
  if (newVoteRound) {
    votes = remoteVotes;
  } else if (remote.phase === "voting") {
    // SYN-VOTE-ROLLBACK-01B : remote gagne (A→B). Ancien `{...remote,...local}`
    // conservait A chez hôte/invités après un changement confirmé.
    votes = mergePlayerVoteMapsForCatchUp(localVotes, remoteVotes);
  } else if (remote.phase === "reveal" || local.phase === "reveal") {
    votes = mergePlayerVoteMapsForCatchUp(localVotes, remoteVotes);
  }
  votes = normalizePlayerVotesMap(votes);
  return {
    ...local,
    ...remote,
    phase: mergeDilemmaPhase(local, remote),
    ready,
    votes,
    customDilemmas,
    deck: mergeCustomGameDeck(local, remote),
    roundScored: mergeRoundFlag(local.roundScored, remote.roundScored, newVoteRound),
    // AUDIT-001
    matchScores: mergeMatchScoresForFullHydrate(local, remote),
    lastRound: remote.lastRound ?? local.lastRound ?? null,
  };
}

function isNewTruthMeterRound(cur, inc) {
  if (!inc || inc.roundIdx == null) return false;
  const curIdx = cur?.roundIdx ?? 0;
  return inc.roundIdx > curIdx;
}

function isNewTruthMeterVoteRound(cur, inc) {
  if (!inc) return false;
  if (
    inc.phase === "voting" &&
    inc.roundIdx != null &&
    cur?.roundIdx != null &&
    inc.roundIdx !== cur.roundIdx &&
    Object.keys(inc.votes || {}).length === 0
  ) {
    return true;
  }
  return (
    inc.phase === "voting" &&
    inc.voteEndsAt &&
    inc.voteEndsAt !== cur?.voteEndsAt &&
    Object.keys(inc.votes || {}).length === 0
  );
}

function mergeRemoteTruthMeterVotesUid(cur, inc) {
  const curVotes = cur?.votes || {};
  const incVotes = inc?.votes || {};
  if (isNewTruthMeterVoteRound(cur, inc)) return incVotes;
  if (
    (inc?.phase === "voting" && cur?.phase === "voting") ||
    inc?.phase === "reveal" ||
    inc?.phase === "reveal-pending" ||
    cur?.phase === "reveal" ||
    cur?.phase === "reveal-pending"
  ) {
    return { ...curVotes, ...incVotes };
  }
  return incVotes;
}

function mergeTruthMeterGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const newVoteRound = isNewTruthMeterVoteRound(local, remote);
  const newRound = isNewTruthMeterRound(local, remote);
  const runChanged =
    Boolean(remote.runId) &&
    Boolean(local.runId) &&
    remote.runId !== local.runId;
  const remoteIsScoredAuthority = isTruthMeterRemoteScoreAuthority(local, remote);

  const remoteVotes = remote.votes || {};
  const localVotes = local.votes || {};
  let votes = remoteVotes;
  if (remoteIsScoredAuthority) {
    // Reveal / nouveau run : la session serveur est la vérité (pas de merge optimiste).
    votes = remoteVotes;
  } else if (newVoteRound) {
    votes = remoteVotes;
  } else if (remote.phase === "voting" || local.phase === "voting") {
    votes = { ...remoteVotes, ...localVotes };
  } else if (
    remote.phase === "reveal-pending" ||
    local.phase === "reveal-pending"
  ) {
    votes = { ...remoteVotes, ...localVotes };
  }
  votes = normalizePlayerVotesMap(votes);
  const ready =
    !remote.lobbyStarted && !local.lobbyStarted
      ? mergeReadyMapsLocal(local.ready || {}, remote.ready || {}, getActivePlayerNames(), getLocalDisplayName())
      : remote.ready || {};

  const matchScores = hydrateTruthMeterMatchScores(local, remote);
  const lastRound = remoteIsScoredAuthority
    ? remote.lastRound ?? null
    : remote.lastRound ?? local.lastRound ?? null;

  // BUG-TRUTHMETER-02 - identité ciblée :
  // remote snapshot : affirmation null = clear ; cross-run ignore identité locale.
  const roster = (getState().lobby?.participants || []).map((p) => ({
    userId: p.userId,
    name: p.name,
    lastSeenAt: p.lastSeenAt,
  }));
  const identity = mergeTruthMeterIdentityFields(local, remote, { roster });

  // Cross-run : pas de votes / lastRound locaux de l'ancien run.
  if (runChanged) {
    votes = normalizePlayerVotesMap(remoteVotes);
  }

  return {
    ...local,
    ...remote,
    phase: mergeTruthMeterPhase(local.phase, remote.phase, {
      newRound: newVoteRound || newRound || runChanged,
    }),
    votes: runChanged ? normalizePlayerVotesMap(remote.votes || {}) : votes,
    ready,
    roundScored: mergeRoundFlag(
      local.roundScored,
      remote.roundScored,
      newVoteRound || runChanged
    ),
    matchScores: runChanged
      ? remote.matchScores || {}
      : matchScores,
    lastRound: runChanged
      ? remote.lastRound ?? null
      : lastRound,
    authorOrder: identity.authorOrder,
    affirmation: identity.affirmation,
    authorEstimate: runChanged
      ? remote.authorEstimate ?? null
      : remote.authorEstimate !== undefined
        ? remote.authorEstimate
        : local.authorEstimate,
  };
}

export function truthMeterToRemote(session) {
  const affirmation = session.affirmation
    ? {
        text: session.affirmation.text,
        // BUG-TRUTHMETER-02 : authorUid canonique ; author = snapshot cosmétique.
        ...(session.affirmation.authorUid
          ? { authorUid: session.affirmation.authorUid }
          : {}),
        ...(session.affirmation.author != null
          ? { author: session.affirmation.author }
          : {}),
      }
    : null;
  const rosterUids = (getLobbyParticipants() || [])
    .map((p) => p.userId)
    .filter(Boolean)
    .map(String);
  const order = session.authorOrder || [];
  const wireCheck = assertTruthMeterAuthorOrderWire(order, rosterUids);
  // Nouvelles écritures MP : order doit être UID. Legacy lu/écrit tel quel (compat).
  if (
    session.lobbyStarted &&
    rosterUids.length &&
    order.length &&
    !wireCheck.ok
  ) {
    tm02Log("legacy-author-order-detected", {
      runId: session.runId || null,
      phase: session.phase || null,
      roundIdx: session.roundIdx ?? null,
      reason: "authorOrder-not-all-roster-uids",
    });
  }
  return {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    // authorOrder : UIDs pour nouvelles parties ; legacy names lus tels quels.
    authorOrder: order,
    roundIdx: session.roundIdx ?? 0,
    phase: session.phase || null,
    affirmation,
    authorEstimate:
      session.authorEstimate != null && Number.isFinite(session.authorEstimate)
        ? session.authorEstimate
        : null,
    votes: mapVotesByUid(session.votes || {}),
    voteEndsAt: session.voteEndsAt || null,
    roundScored: Boolean(session.roundScored),
    matchScores: scoresToRemote(session.matchScores || {}),
    lastRound: session.lastRound
      ? {
          ...session.lastRound,
          mindReader: session.lastRound.mindReader
            ? playerKeyToRemoteUid(session.lastRound.mindReader) ||
              session.lastRound.mindReader
            : null,
          closeVoters: Array.isArray(session.lastRound.closeVoters)
            ? session.lastRound.closeVoters
                .map((name) => playerKeyToRemoteUid(name) || name)
                .filter(Boolean)
            : [],
          deltas: scoresToRemote(session.lastRound.deltas || {}),
        }
      : null,
    runId: session.runId || null,
  };
}

export function truthMeterFromRemote(remote) {
  if (!remote) return null;
  const affirmation = remote.affirmation
    ? {
        text: remote.affirmation.text,
        ...(remote.affirmation.authorUid
          ? { authorUid: remote.affirmation.authorUid }
          : {}),
        ...(remote.affirmation.author != null
          ? { author: remote.affirmation.author }
          : {}),
      }
    : null;
  return {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    authorOrder: remote.authorOrder || [],
    roundIdx: remote.roundIdx ?? 0,
    phase: remote.phase || null,
    affirmation,
    authorEstimate:
      remote.authorEstimate != null && Number.isFinite(remote.authorEstimate)
        ? remote.authorEstimate
        : null,
    votes: mapVotesByName(remote.votes || {}),
    voteEndsAt: remote.voteEndsAt || null,
    roundScored: Boolean(remote.roundScored),
    matchScores: scoresFromRemote(remote.matchScores || {}),
    lastRound: remote.lastRound
      ? {
          ...remote.lastRound,
          mindReader: remote.lastRound.mindReader
            ? nameForUserId(remote.lastRound.mindReader) || remote.lastRound.mindReader
            : null,
          closeVoters: Array.isArray(remote.lastRound.closeVoters)
            ? remote.lastRound.closeVoters
                .map((key) => nameForUserId(key) || key)
                .filter(Boolean)
            : [],
          deltas: scoresFromRemote(remote.lastRound.deltas || {}),
        }
      : null,
    runId: remote.runId || null,
  };
}

export function consensusToRemote(session) {
  return {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    selectedModeId: session.selectedModeId || "standard",
    questionCount: session.questionCount ?? 5,
    deck: session.deck ? dehydrateConsensusDeck(session.deck) : null,
    questionIdx: session.questionIdx ?? 0,
    phase: session.phase || null,
    currentQuestion: session.currentQuestion || null,
    answers: mapConsensusAnswersByUid(session.answers || {}),
    roundScored: Boolean(session.roundScored),
    matchScores: scoresToRemote(session.matchScores || {}),
    lastRound: session.lastRound
      ? {
          ...session.lastRound,
          deltas: scoresToRemote(session.lastRound.deltas || {}),
          precisionPlayers: playerNamesToUids(session.lastRound.precisionPlayers || []),
          closestPlayers: playerNamesToUids(session.lastRound.closestPlayers || []),
          intuitionPlayers: playerNamesToUids(session.lastRound.intuitionPlayers || []),
          consensusPlayers: playerNamesToUids(session.lastRound.consensusPlayers || []),
        }
      : null,
    podiumApplied: Boolean(session.podiumApplied),
  };
}

/** Patch léger révélation : pas de re-envoi du deck / prep. */
export function consensusRevealToRemote(session) {
  const remote = consensusToRemote(session);
  return {
    phase: remote.phase,
    questionIdx: remote.questionIdx,
    currentQuestion: remote.currentQuestion,
    answers: remote.answers,
    matchScores: remote.matchScores,
    roundScored: remote.roundScored,
    lastRound: remote.lastRound,
  };
}

export function consensusFromRemote(remote) {
  if (!remote) return null;
  const deck = remote.deck ? rehydrateConsensusDeck(remote.deck) : null;
  return {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    selectedModeId: remote.selectedModeId || "standard",
    questionCount: remote.questionCount ?? 5,
    deck,
    questionIdx: remote.questionIdx ?? 0,
    phase: remote.phase || null,
    // Audit Consensus n°2 : l'hôte remplaçant ne peut pas envoyer la question.
    currentQuestion: resolveConsensusCurrentQuestion({
      currentQuestion: remote.currentQuestion || null,
      deck,
      questionIdx: remote.questionIdx ?? 0,
      selectedModeId: remote.selectedModeId || "standard",
      phase: remote.phase || null,
    }),
    answers: mapConsensusAnswersByName(remote.answers || {}),
    roundScored: Boolean(remote.roundScored),
    matchScores: scoresFromRemote(remote.matchScores || {}),
    lastRound: remote.lastRound
      ? {
          ...remote.lastRound,
          deltas: scoresFromRemote(remote.lastRound.deltas || {}),
          precisionPlayers: (remote.lastRound.precisionPlayers || []).map(
            (uid) => nameForUserId(uid) || uid
          ),
          closestPlayers: (remote.lastRound.closestPlayers || []).map(
            (uid) => nameForUserId(uid) || uid
          ),
          intuitionPlayers: (remote.lastRound.intuitionPlayers || []).map(
            (uid) => nameForUserId(uid) || uid
          ),
          consensusPlayers: (remote.lastRound.consensusPlayers || []).map(
            (uid) => nameForUserId(uid) || uid
          ),
        }
      : null,
    podiumApplied: Boolean(remote.podiumApplied),
  };
}

export function triviaToRemote(session) {
  return {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    selectedThemeId: session.selectedThemeId || "random",
    questionCount: session.questionCount ?? 5,
    runId: session.runId || null,
    questionPlayerUids: session.questionPlayerUids || null,
    deck: session.deck ? dehydrateTriviaDeck(session.deck) : null,
    questionIdx: session.questionIdx ?? 0,
    phase: session.phase || null,
    currentQuestion: session.currentQuestion || null,
    answers: mapTriviaAnswersByUid(session.answers || {}),
    questionScored: Boolean(session.questionScored),
    matchScores: scoresToRemote(session.matchScores || {}),
    lastRound: session.lastRound
      ? {
          ...session.lastRound,
          correctPlayers: playerNamesToUids(session.lastRound.correctPlayers || []),
          fastestPlayer: session.lastRound.fastestPlayer
            ? userIdForName(session.lastRound.fastestPlayer)
            : null,
          deltas: scoresToRemote(session.lastRound.deltas || {}),
        }
      : null,
    podiumApplied: Boolean(session.podiumApplied),
    results: session.results || null,
  };
}

export function triviaFromRemote(remote) {
  if (!remote) return null;
  const deck = remote.deck ? rehydrateTriviaDeck(remote.deck) : null;
  const questionIdx = remote.questionIdx ?? 0;
  return {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    selectedThemeId: remote.selectedThemeId || "random",
    questionCount: remote.questionCount ?? 5,
    runId: remote.runId || null,
    questionPlayerUids: Array.isArray(remote.questionPlayerUids)
      ? remote.questionPlayerUids
      : null,
    deck,
    questionIdx,
    phase: remote.phase || null,
    currentQuestion: deriveTriviaCurrentQuestion(
      deck,
      questionIdx,
      remote.currentQuestion || null
    ),
    answers: mapTriviaAnswersByName(remote.answers || {}),
    questionScored: Boolean(remote.questionScored),
    matchScores: scoresFromRemote(remote.matchScores || {}),
    lastRound: remote.lastRound
      ? {
          ...remote.lastRound,
          correctPlayers: (remote.lastRound.correctPlayers || []).map(
            (uid) => nameForUserId(uid) || uid
          ),
          fastestPlayer: remote.lastRound.fastestPlayer
            ? nameForUserId(remote.lastRound.fastestPlayer) || remote.lastRound.fastestPlayer
            : null,
          deltas: scoresFromRemote(remote.lastRound.deltas || {}),
        }
      : null,
    podiumApplied: Boolean(remote.podiumApplied),
    results: remote.results || null,
  };
}

export function speedVoteToRemote(session) {
  return {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    selectedThemeId: session.selectedThemeId || "catalog",
    roundCount: session.roundCount ?? 5,
    deck: session.deck || null,
    roundIdx: session.roundIdx ?? 0,
    phase: session.phase || null,
    currentQuestion: session.currentQuestion || null,
    votes: mapTargetVotesByUid(session.votes || {}),
    voteEndsAt: session.voteEndsAt || null,
    roundScored: Boolean(session.roundScored),
    modifier: session.modifier || "normal",
    matchScores: scoresToRemote(session.matchScores || {}),
  };
}

export function dilemmaToRemote(session) {
  return {
    customDilemmas: session.customDilemmas || [],
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    selectedDeckId: session.selectedDeckId || "catalog",
    roundCount: session.roundCount ?? 8,
    deck: session.deck ? dehydrateDilemmaDeck(session.deck) : null,
    roundIdx: session.roundIdx ?? 0,
    phase: session.phase || null,
    currentDilemma: session.currentDilemma || null,
    votes: mapVotesByUid(session.votes || {}),
    voteEndsAt: session.voteEndsAt || null,
    roundScored: Boolean(session.roundScored),
    blindMode: Boolean(session.blindMode),
    pausedBy: session.pausedBy ? userIdForName(session.pausedBy) : null,
    matchScores: scoresToRemote(session.matchScores || {}),
    lastRound: session.lastRound
      ? {
          ...session.lastRound,
          deltas: scoresToRemote(session.lastRound.deltas || {}),
          majorityWinners: playerNamesToUids(session.lastRound.majorityWinners || []),
          tieWinners: playerNamesToUids(session.lastRound.tieWinners || []),
        }
      : null,
  };
}

export function dilemmaFromRemote(remote) {
  if (!remote) return null;
  const votes = {};
  Object.entries(remote.votes || {}).forEach(([voterUid, choice]) => {
    const voter = nameForUserId(voterUid) || voterUid;
    votes[voter] = choice;
  });
  return {
    customDilemmas: remote.customDilemmas || [],
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    selectedDeckId: remote.selectedDeckId || "catalog",
    roundCount: remote.roundCount ?? 8,
    deck: remote.deck ? rehydrateDilemmaDeck(remote.deck) : null,
    roundIdx: remote.roundIdx ?? 0,
    phase: remote.phase || null,
    currentDilemma: remote.currentDilemma || null,
    votes,
    voteEndsAt: remote.voteEndsAt || null,
    roundScored: Boolean(remote.roundScored),
    blindMode: Boolean(remote.blindMode),
    pausedBy: remote.pausedBy ? nameForUserId(remote.pausedBy) || remote.pausedBy : null,
    matchScores: scoresFromRemote(remote.matchScores || {}),
    lastRound: remote.lastRound
      ? {
          ...remote.lastRound,
          deltas: scoresFromRemote(remote.lastRound.deltas || {}),
          majorityWinners: (remote.lastRound.majorityWinners || []).map(
            (uid) => nameForUserId(uid) || uid
          ),
          tieWinners: (remote.lastRound.tieWinners || []).map(
            (uid) => nameForUserId(uid) || uid
          ),
        }
      : null,
  };
}

function drawItLastRoundToRemote(lastRound) {
  if (!lastRound || typeof lastRound !== "object") return null;
  return {
    roundIdx: lastRound.roundIdx ?? 0,
    drawerUid: lastRound.drawerUid || null,
    wordLabel: lastRound.wordLabel != null ? String(lastRound.wordLabel) : "",
    foundOrder: sanitizeDrawItFoundOrder(lastRound.foundOrder),
    deltas: scoresToRemote(lastRound.deltas || {}),
    scoreKey: lastRound.scoreKey || null,
  };
}

function drawItScoresFromRemote(remoteScores = {}, participants = []) {
  const namesByUid = new Map(
    (Array.isArray(participants) ? participants : [])
      .map((participant) => [
        String(participant?.userId || ""),
        String(participant?.name || ""),
      ])
      .filter(([uid, name]) => uid && name)
  );
  const out = {};
  for (const [uid, value] of Object.entries(remoteScores || {})) {
    const score = Number(value);
    if (!Number.isFinite(score)) continue;
    const name =
      namesByUid.get(String(uid)) ||
      playerKeyToDisplayName(uid) ||
      String(uid);
    out[name] = out[name] == null ? score : Math.max(out[name], score);
  }
  return out;
}

function drawItLastRoundFromRemote(lastRound, participants = []) {
  if (!lastRound || typeof lastRound !== "object") return null;
  return {
    roundIdx: lastRound.roundIdx ?? 0,
    drawerUid: lastRound.drawerUid || null,
    wordLabel: lastRound.wordLabel != null ? String(lastRound.wordLabel) : "",
    foundOrder: sanitizeDrawItFoundOrder(lastRound.foundOrder),
    deltas: drawItScoresFromRemote(lastRound.deltas || {}, participants),
    scoreKey: lastRound.scoreKey || null,
  };
}

function drawItParticipantsToRemote(participants = []) {
  if (!Array.isArray(participants)) return [];
  return participants
    .map((p) => {
      if (!p || typeof p !== "object") return null;
      const userId = p.userId != null ? String(p.userId) : null;
      if (!userId) return null;
      return { userId, name: p.name != null ? String(p.name) : "" };
    })
    .filter(Boolean);
}

export function drawItToRemote(session) {
  const base = {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    selectedCategoryId: session.selectedCategoryId || "catalog",
    roundCount: session.roundCount ?? 5,
  };
  if (!session.lobbyStarted && !session.runId) return base;
  return {
    ...base,
    runId: session.runId || null,
    participants: drawItParticipantsToRemote(session.participants),
    drawerOrder: Array.isArray(session.drawerOrder)
      ? session.drawerOrder.map(String)
      : [],
    roundIdx: session.roundIdx ?? 0,
    phase: session.phase || null,
    drawerUid: session.drawerUid || null,
    roundStartAt: session.roundStartAt || null,
    roundEndsAt: session.roundEndsAt || null,
    roundScored: Boolean(session.roundScored),
    lastRound: drawItLastRoundToRemote(session.lastRound),
    matchScores: scoresToRemote(session.matchScores || {}),
    scoresCommittedRunId: session.scoresCommittedRunId || null,
    foundOrder: sanitizeDrawItFoundOrder(session.foundOrder),
    guesses: sanitizeDrawItGuesses(session.guesses),
    canvasEpoch: session.canvasEpoch ?? 0,
    strokeSeq: session.strokeSeq ?? 0,
    strokes: completedDrawItStrokesFromSession(session),
    editLog: sanitizeDrawItEditLog(session.editLog, session.canvasEpoch),
    eraseOpIds: Array.isArray(session.eraseOpIds)
      ? session.eraseOpIds.map(String).filter(Boolean).slice(-32)
      : [],
  };
}

export function drawItFromRemote(remote) {
  if (!remote) return null;
  const base = {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    selectedCategoryId: remote.selectedCategoryId || "catalog",
    roundCount: remote.roundCount ?? 5,
  };
  if (!remote.lobbyStarted) {
    if (Array.isArray(remote.customWords)) {
      base.customWords = stripDrawItCustomWordTexts(remote.customWords);
    }
    return base;
  }
  return {
    ...base,
    runId: remote.runId || null,
    participants: drawItParticipantsToRemote(remote.participants),
    drawerOrder: Array.isArray(remote.drawerOrder)
      ? remote.drawerOrder.map(String)
      : [],
    roundIdx: remote.roundIdx ?? 0,
    phase: remote.phase || null,
    drawerUid: remote.drawerUid || null,
    roundStartAt: remote.roundStartAt || null,
    roundEndsAt: remote.roundEndsAt || null,
    roundScored: Boolean(remote.roundScored),
    lastRound: drawItLastRoundFromRemote(remote.lastRound, remote.participants),
    matchScores: drawItScoresFromRemote(
      remote.matchScores || {},
      remote.participants
    ),
    scoresCommittedRunId: remote.scoresCommittedRunId || null,
    foundOrder: sanitizeDrawItFoundOrder(remote.foundOrder),
    guesses: sanitizeDrawItGuesses(remote.guesses),
    canvasEpoch: remote.canvasEpoch ?? 0,
    strokeSeq: remote.strokeSeq ?? 0,
    strokes: completedDrawItStrokesFromSession(remote),
    editLog: sanitizeDrawItEditLog(remote.editLog, remote.canvasEpoch),
    eraseOpIds: Array.isArray(remote.eraseOpIds)
      ? remote.eraseOpIds.map(String).filter(Boolean).slice(-32)
      : [],
  };
}

/* ---------------------------------------------------------------------------
 * Hold Up / Bunker (FEATURE-HOLDUP-BUNKER) : partie arbitrée par le serveur.
 * En prépa, l'hôte publie ready + roundCount ; en partie, seules les RPC
 * holdup_* / bunker_* écrivent l'état de jeu (clés par uid, telles quelles).
 * ------------------------------------------------------------------------- */
function partyParticipantsToRemote(participants = []) {
  if (!Array.isArray(participants)) return [];
  return participants
    .map((p) => {
      if (!p || typeof p !== "object") return null;
      const userId = p.userId != null ? String(p.userId) : null;
      if (!userId) return null;
      return { userId, name: p.name != null ? String(p.name) : "" };
    })
    .filter(Boolean);
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

function plainArray(value) {
  return Array.isArray(value) ? [...value] : [];
}

function holdUpPlayFields(src = {}) {
  return {
    runId: src.runId || null,
    participants: partyParticipantsToRemote(src.participants),
    roundIdx: Number.isInteger(src.roundIdx) ? src.roundIdx : 0,
    phase: src.phase || null,
    holds: plainObject(src.holds),
    holders: plainArray(src.holders).map(String),
    runStartAt: src.runStartAt || null,
    released: plainObject(src.released),
    matchScores: plainObject(src.matchScores),
    lastRound: src.lastRound && typeof src.lastRound === "object" ? src.lastRound : null,
    history: plainArray(src.history),
    roundScored: Boolean(src.roundScored),
    scoresCommittedRunId: src.scoresCommittedRunId || null,
  };
}

export function holdUpToRemote(session = {}) {
  const base = {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    roundCount: session.roundCount ?? 5,
  };
  if (!session.lobbyStarted && !session.runId) return base;
  return { ...base, ...holdUpPlayFields(session) };
}

export function holdUpFromRemote(remote) {
  if (!remote) return null;
  const base = {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    roundCount: remote.roundCount ?? 5,
  };
  if (!remote.lobbyStarted && !remote.runId) return base;
  return { ...base, ...holdUpPlayFields(remote) };
}

function bunkerPlayFields(src = {}) {
  return {
    runId: src.runId || null,
    participants: partyParticipantsToRemote(src.participants),
    roundIdx: Number.isInteger(src.roundIdx) ? src.roundIdx : -1,
    phase: src.phase || null,
    alive: plainObject(src.alive),
    cells: Number(src.cells) || null,
    roundStartAt: src.roundStartAt || null,
    done: plainObject(src.done),
    matchScores: plainObject(src.matchScores),
    lastRound: src.lastRound && typeof src.lastRound === "object" ? src.lastRound : null,
    history: plainArray(src.history),
    finished: Boolean(src.finished),
    roundScored: Boolean(src.roundScored),
    nextCells: Number(src.nextCells) || null,
    scoresCommittedRunId: src.scoresCommittedRunId || null,
  };
}

export function bunkerToRemote(session = {}) {
  const base = {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    roundCount: session.roundCount ?? 5,
  };
  if (!session.lobbyStarted && !session.runId) return base;
  return { ...base, ...bunkerPlayFields(session) };
}

export function bunkerFromRemote(remote) {
  if (!remote) return null;
  const base = {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    roundCount: remote.roundCount ?? 5,
  };
  if (!remote.lobbyStarted && !remote.runId) return base;
  return { ...base, ...bunkerPlayFields(remote) };
}

/** Signature de jeu (détection de changement à l'application d'une session). */
function partyPlaySignature(session) {
  if (!session) return "";
  const { ready, serverTimeAtSync, clientTimeAtSyncMs, ...rest } = session;
  return JSON.stringify(rest);
}

/** Prépa : ready fusionné ; partie : le serveur fait foi (champs de jeu remplacés). */
function mergePartyGamePatchState(cur, inc, { mergeReadyUid }) {
  if (!cur) return inc;
  if (!inc) return cur;
  if (isReadyOnlyGamePatch(inc)) {
    return { ...cur, ready: mergeReadyUid(cur, inc) };
  }
  return { ...cur, ...inc, ready: mergeReadyUid(cur, inc) };
}


export function speedVoteFromRemote(remote) {
  if (!remote) return null;
  const votes = {};
  Object.entries(remote.votes || {}).forEach(([voterUid, targetUid]) => {
    const voter = nameForUserId(voterUid) || voterUid;
    const target = nameForUserId(targetUid) || targetUid;
    votes[voter] = target;
  });
  return {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    selectedThemeId: remote.selectedThemeId || "catalog",
    roundCount: remote.roundCount ?? 5,
    deck: remote.deck || null,
    roundIdx: remote.roundIdx ?? 0,
    phase: remote.phase || null,
    currentQuestion: remote.currentQuestion || null,
    votes,
    voteEndsAt: remote.voteEndsAt || null,
    roundScored: Boolean(remote.roundScored),
    modifier: remote.modifier || "normal",
    matchScores: scoresFromRemote(remote.matchScores || {}),
  };
}

export function clutchToRemote(session) {
  const remoteTaps = {};
  Object.entries(session.taps || {}).forEach(([name, val]) => {
    if (!val) return;
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    remoteTaps[uid] = {
      ms: typeof val.ms === "number" ? val.ms : null,
      at: typeof val.at === "number" ? val.at : null,
    };
  });
  const participants = normalizeClutchParticipantEntries(session.participants || []).map((p) => ({
    uid: p.userId || null,
    name: p.name,
  }));
  return {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    roundCount: session.roundCount ?? 5,
    roundIdx: session.roundIdx ?? 0,
    phase: session.phase || null,
    targetMs: session.targetMs ?? null,
    hideBeforeMs: session.hideBeforeMs ?? null,
    roundStartAt: session.roundStartAt || null,
    roundEndsAt: session.roundEndsAt || null,
    taps: remoteTaps,
    roundScored: Boolean(session.roundScored),
    matchScores: scoresToRemote(session.matchScores || {}),
    participants,
    lastRound: session.lastRound
      ? {
          targetMs: session.lastRound.targetMs ?? null,
          ranking: (session.lastRound.ranking || [])
            .map((r) => {
              const uid = playerKeyToRemoteUid(r.name);
              if (!uid) return null;
              return {
                uid,
                ms: r.ms ?? null,
                gap: Number.isFinite(r.gap) ? r.gap : null,
                tapped: Boolean(r.tapped),
              };
            })
            .filter(Boolean),
          deltas: scoresToRemote(session.lastRound.deltas || {}),
        }
      : null,
  };
}

export function clutchFromRemote(remote) {
  if (!remote) return null;
  const taps = {};
  Object.entries(remote.taps || {}).forEach(([uid, val]) => {
    if (!val) return;
    const name = nameForUserId(uid) || uid;
    taps[name] = {
      ms: typeof val.ms === "number" ? val.ms : null,
      at: typeof val.at === "number" ? val.at : null,
    };
  });
  const participants = normalizeClutchParticipantEntries(
    (remote.participants || []).map((p) => ({
      userId: p?.uid ?? p?.userId ?? null,
      name: p?.name || nameForUserId(p?.uid ?? p?.userId) || "",
    }))
  );
  return {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    roundCount: remote.roundCount ?? 5,
    roundIdx: remote.roundIdx ?? 0,
    phase: remote.phase || null,
    targetMs: remote.targetMs ?? null,
    hideBeforeMs: remote.hideBeforeMs ?? null,
    roundStartAt: remote.roundStartAt || null,
    roundEndsAt: remote.roundEndsAt || null,
    taps,
    roundScored: Boolean(remote.roundScored),
    matchScores: scoresFromRemote(remote.matchScores || {}),
    participants,
    lastRound: remote.lastRound
      ? {
          targetMs: remote.lastRound.targetMs ?? null,
          ranking: (remote.lastRound.ranking || []).map((r) => ({
            name: nameForUserId(r.uid) || r.uid,
            ms: r.ms ?? null,
            gap: r.gap == null ? Infinity : r.gap,
            tapped: Boolean(r.tapped),
          })),
          deltas: scoresFromRemote(remote.lastRound.deltas || {}),
        }
      : null,
  };
}

export function wrongAnswerToRemote(session) {
  const remoteAnswers = {};
  Object.entries(session.answers || {}).forEach(([name, val]) => {
    if (!val) return;
    const uid = playerKeyToRemoteUid(name);
    if (!uid) return;
    remoteAnswers[uid] = {
      text: typeof val.text === "string" ? val.text : "",
      at: typeof val.at === "number" ? val.at : null,
    };
  });
  return {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    roundCount: session.roundCount ?? 5,
    deck: session.deck || null,
    roundIdx: session.roundIdx ?? 0,
    phase: session.phase || null,
    currentPrompt: session.currentPrompt || null,
    roundStartAt: session.roundStartAt || null,
    answers: remoteAnswers,
    votes: mapTargetVotesByUid(session.votes || {}),
    roundScored: Boolean(session.roundScored),
    matchScores: scoresToRemote(session.matchScores || {}),
    lastRound: session.lastRound
      ? {
          ...session.lastRound,
          deltas: scoresToRemote(session.lastRound.deltas || {}),
          counts: scoresToRemote(session.lastRound.counts || {}),
        }
      : null,
  };
}

export function wrongAnswerFromRemote(remote) {
  if (!remote) return null;
  const answers = {};
  Object.entries(remote.answers || {}).forEach(([uid, val]) => {
    if (!val) return;
    const name = nameForUserId(uid) || uid;
    answers[name] = {
      text: typeof val.text === "string" ? val.text : "",
      at: typeof val.at === "number" ? val.at : null,
    };
  });
  const votes = {};
  Object.entries(remote.votes || {}).forEach(([voterUid, targetUid]) => {
    if (targetUid == null) return;
    const voter = nameForUserId(voterUid) || voterUid;
    votes[voter] = nameForUserId(targetUid) || targetUid;
  });
  return {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    roundCount: remote.roundCount ?? 5,
    deck: remote.deck || null,
    roundIdx: remote.roundIdx ?? 0,
    phase: remote.phase || null,
    currentPrompt: remote.currentPrompt || null,
    roundStartAt: remote.roundStartAt || null,
    answers,
    votes,
    roundScored: Boolean(remote.roundScored),
    matchScores: scoresFromRemote(remote.matchScores || {}),
    lastRound: remote.lastRound
      ? {
          ...remote.lastRound,
          deltas: scoresFromRemote(remote.lastRound.deltas || {}),
          counts: scoresFromRemote(remote.lastRound.counts || {}),
        }
      : null,
  };
}

function sanitizeTraitreMergeInc(curTr, incTr) {
  if (!incTr || curTr?.impostorRevealed || incTr.impostorRevealed) return incTr;
  const cleaned = { ...incTr };
  delete cleaned.rolesByUid;
  delete cleaned.impostorName;
  delete cleaned.impostorUid;
  delete cleaned.isLocalImpostor;
  return cleaned;
}

export function traitreToRemote(session) {
  const remoteVotes = mapTargetVotesByUid(session.votes || {});
  const dealAcks = mapValuesByUid(session.dealAcks || {}, (val) => (val ? true : null));
  const revealed = Boolean(session.impostorRevealed);
  const remote = {
    ready: mapReadyByUid(session.ready || {}),
    lobbyStarted: Boolean(session.lobbyStarted),
    phase: session.phase || null,
    pairId: session.pairId || null,
    matchId: session.matchId || null,
    speakRound: session.speakRound ?? 1,
    speakerIndex: session.speakerIndex ?? 0,
    alive: [...(session.alive || [])],
    eliminated: [...(session.eliminated || [])],
    votes: remoteVotes,
    revotePending: Boolean(session.revotePending),
    revoteCount: session.revoteCount ?? 0,
    tieAfterVote: Boolean(session.tieAfterVote),
    voteSurvivals: session.voteSurvivals ?? 0,
    dealAcks,
    lastVoteSnapshot: session.lastVoteSnapshot
      ? mapTargetVotesByUid(session.lastVoteSnapshot)
      : null,
    lastEliminated: session.lastEliminated || null,
    intuitionAwards: { ...(session.intuitionAwards || {}) },
    impostorRevealed: revealed,
    winner: session.winner || null,
    scoresApplied: Boolean(session.scoresApplied),
    lastRound: session.lastRound || null,
  };
  if (revealed && session.impostorName) {
    remote.impostorName = session.impostorName;
    remote.impostorUid = playerKeyToRemoteUid(session.impostorName);
  }
  return remote;
}

export function traitreFromRemote(remote) {
  if (!remote) return null;
  const alive = [...(remote.alive || [])];
  const votes = {};
  Object.entries(remote.votes || {}).forEach(([voterUid, targetUid]) => {
    const voter = nameForUserId(voterUid) || voterUid;
    const target = nameForUserId(targetUid) || targetUid;
    votes[voter] = target;
  });
  const dealAcks = {};
  Object.entries(remote.dealAcks || {}).forEach(([uid, val]) => {
    const name = nameForUserId(uid) || uid;
    if (val) dealAcks[name] = true;
  });
  const revealed = Boolean(remote.impostorRevealed);
  const impostorName = revealed
    ? nameForUserId(remote.impostorUid) || remote.impostorName || null
    : null;
  let lastVoteSnapshot = null;
  if (remote.lastVoteSnapshot) {
    lastVoteSnapshot = {};
    Object.entries(remote.lastVoteSnapshot).forEach(([voterUid, targetUid]) => {
      const voter = nameForUserId(voterUid) || voterUid;
      const target = nameForUserId(targetUid) || targetUid;
      lastVoteSnapshot[voter] = target;
    });
  }
  return {
    ready: mapReadyByName(remote.ready || {}),
    lobbyStarted: Boolean(remote.lobbyStarted),
    phase: remote.phase || null,
    pairId: remote.pairId || null,
    matchId: remote.matchId || null,
    isLocalImpostor: null,
    privateRoleSynced: false,
    privateRolePairId: null,
    privateRoleNonce: 0,
    impostorName,
    speakRound: remote.speakRound ?? 1,
    speakerIndex: remote.speakerIndex ?? 0,
    alive,
    eliminated: [...(remote.eliminated || [])],
    votes: normalizeTraitreVotesMap(votes, alive),
    revotePending: Boolean(remote.revotePending),
    revoteCount: remote.revoteCount ?? 0,
    tieAfterVote: Boolean(remote.tieAfterVote),
    voteSurvivals: remote.voteSurvivals ?? 0,
    dealAcks,
    lastVoteSnapshot: lastVoteSnapshot
      ? normalizeTraitreVotesMap(lastVoteSnapshot, alive)
      : null,
    lastEliminated: remote.lastEliminated || null,
    intuitionAwards: { ...(remote.intuitionAwards || {}) },
    impostorRevealed: Boolean(remote.impostorRevealed),
    winner: remote.winner || null,
    scoresApplied: Boolean(remote.scoresApplied),
    lastRound: remote.lastRound || null,
  };
}

export function guessLieToRemote(gl) {
  return {
    sessionId: gl.sessionId,
    submissions: mapSubmissionsByUid(gl.submissions || {}),
    lobbyComplete: Boolean(gl.lobbyComplete),
    roundIdx: gl.roundIdx ?? 0,
    phase: gl.phase || null,
    votes: mapVotesByUid(gl.votes || {}),
    roundScored: Boolean(gl.roundScored),
    statsRecordedRoundIdx: gl.statsRecordedRoundIdx ?? -1,
    // Score de la partie (cumul des manches) : la règle serveur « hôte absent »
    // en tire les points de soirée des manches annoncées par un remplaçant.
    matchScores: scoresToRemote(gl.matchScores || {}),
  };
}

export function guessLieFromRemote(remote) {
  if (!remote) return null;
  return {
    sessionId: remote.sessionId ?? getState().lobbyCode ?? null,
    submissions: mapSubmissionsByName(remote.submissions || {}),
    lobbyComplete: Boolean(remote.lobbyComplete),
    currentRound: remote.roundIdx ?? 0,
    roundIdx: remote.roundIdx ?? 0,
    phase: remote.phase || null,
    votes: mapVotesByName(remote.votes || {}),
    roundScored: Boolean(remote.roundScored),
    statsRecordedRoundIdx: remote.statsRecordedRoundIdx ?? -1,
    matchScores: scoresFromRemote(remote.matchScores || {}),
  };
}

export function tierNightToRemote({
  runId,
  topicId,
  game,
  placements,
  finished,
  mode,
  modifier,
  lobbyStarted,
  items,
  playerRoster,
  listName,
  topicEmoji,
  series,
}) {
  // Rank it (`consensus`) normalisé vers roster - plateau partagé Classe le groupe.
  let normalizedMode = "roster";
  if (mode === "live") normalizedMode = "live";
  else if (mode === "roster") normalizedMode = "roster";
  const remote = {
    runId: runId || null,
    topicId: topicId || null,
    mode: normalizedMode,
    modifier: modifier || "normal",
    lobbyStarted: Boolean(lobbyStarted),
    game: game ?? (lobbyStarted ? true : null),
    items: Array.isArray(items) ? items : null,
    playerRoster: Array.isArray(playerRoster) ? playerRoster : null,
    listName: typeof listName === "string" ? listName : "",
    topicEmoji: typeof topicEmoji === "string" ? topicEmoji : "",
    placements: mapPlacementsByUid(placements || {}),
    finished: finished || {},
    recap: null,
  };
  // SERIES-02 : n'embarque une série que si elle valide (jamais de copie brute invalide).
  const withSeries = withTierNightSeriesRemote(remote, series, {
    runId: remote.runId,
  });
  if (
    series !== undefined &&
    series != null &&
    !Object.prototype.hasOwnProperty.call(withSeries, "series")
  ) {
    console.warn(
      "REVEAL FEATURE-TIERNIGHT-SERIES-02: series omise à la sérialisation"
    );
  }
  return withSeries;
}

export function tierNightFromRemote(remote) {
  if (!remote) return null;
  return remote;
}

/** Récap Tier Night partagé (hôte → invités via game_sessions.state.tierNight.recap). */
export function tierNightRecapToRemote(session) {
  if (!session?.recaps?.length || !tierNightRecapHasPlacements(session)) return null;
  return {
    runId: session.runId ?? null,
    topicId: session.topicId ?? null,
    listName: session.listName ?? "",
    topicEmoji: session.topicEmoji ?? "",
    recaps: session.recaps.map((r) => ({
      player: r.player,
      emoji: r.emoji,
      color: r.color,
      placed: r.placed || {},
      consensusPoints: r.consensusPoints ?? 0,
      outsiderBonus: r.outsiderBonus ?? 0,
    })),
    consensus: session.consensus || null,
    controversialItem: session.controversialItem ?? null,
    controversialSpread: session.controversialSpread ?? 0,
    scoresApplied: Boolean(session.scoresApplied),
  };
}

function tierNightRecapHasPlacements(recapLike = {}) {
  return (recapLike.recaps || []).some(
    (r) => tierNightPlacedItemsCount(r.placed || {}) > 0
  );
}

export function applyTierNightRecapFromRemote(recap) {
  if (!recap?.recaps?.length) return false;
  const localName = getLocalDisplayName();
  const localPts =
    recap.recaps.find((r) => r.player === localName)?.consensusPoints ?? 0;
  saveStatePatch({
    tierNightGame: {
      ...getTierNightSession(),
      ...recap,
      localConsensusPoints: localPts,
      recapSynced: true,
    },
  });
  return true;
}

/* ----- Tier Night « En direct » (mode live temps réel) ----- */

export function tierNightLiveToRemote(session) {
  const remote = {
    runId: session.runId || null,
    lobbyStarted: Boolean(session.lobbyStarted),
    topicId: session.topicId || null,
    listName: session.listName || "",
    deck: session.deck || null,
    playerRoster: Array.isArray(session.playerRoster) ? session.playerRoster : null,
    roundIdx: session.roundIdx ?? 0,
    phase: session.phase || null,
    votes: mapVotesByUid(session.votes || {}),
    placements: mapPlacementsByUid(session.placements || {}),
    finished: Boolean(session.finished),
  };
  // FEATURE-TIERNIGHT-04E — série canonique (vérité runtime).
  // `series: null` explicite = clear (sinon omit → merge conserve l'ancienne série).
  if (Object.prototype.hasOwnProperty.call(session || {}, "series")) {
    remote.series =
      session.series && typeof session.series === "object" ? session.series : null;
  } else if (session.series && typeof session.series === "object") {
    remote.series = session.series;
  }
  return remote;
}

export function tierNightLiveFromRemote(remote) {
  if (!remote) return null;
  const playerRoster = Array.isArray(remote.playerRoster) ? remote.playerRoster : null;
  const votes = {};
  Object.entries(remote.votes || {}).forEach(([uid, tier]) => {
    // BUG-TIERNIGHT-04 : ne jamais dropper un vote si nameForUserId est null.
    const snap = playerRoster?.find((r) => r.userId === uid);
    votes[snap?.displayName || nameForUserId(uid) || uid] = tier;
  });
  const out = {
    runId: remote.runId || null,
    lobbyStarted: Boolean(remote.lobbyStarted),
    topicId: remote.topicId || null,
    listName: remote.listName || "",
    deck: remote.deck || null,
    playerRoster,
    roundIdx: remote.roundIdx ?? 0,
    phase: remote.phase || null,
    votes,
    placements: mapPlacementsByName(remote.placements || {}),
    finished: Boolean(remote.finished),
  };
  if (Object.prototype.hasOwnProperty.call(remote, "series")) {
    out.series =
      remote.series && typeof remote.series === "object" ? remote.series : null;
  } else if (remote.series && typeof remote.series === "object") {
    out.series = remote.series;
  }
  return out;
}

/** Merge additif des votes (reset sur nouvelle manche / nouveau runId / remote reset). */
function mergeRemoteTierNightLiveVotesUid(cur, inc) {
  return mergeTierNightLiveVotesForPatch(cur, inc);
}

function mergeTierNightLiveVotesPreserve(votes, playerRoster) {
  // Ne pas passer par normalizePlayerVotesMap (drop si pseudo non résolu).
  const out = {};
  const byUid = new Map((playerRoster || []).map((r) => [r.userId, r.displayName]));
  Object.entries(votes || {}).forEach(([key, val]) => {
    if (val == null || val === "") return;
    const k = String(key);
    if (byUid.has(k)) {
      out[byUid.get(k)] = val;
      return;
    }
    const mapped = nameForUserId(k);
    out[mapped || k] = val;
  });
  return out;
}

function mergeTierNightLiveGameLocal(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const merged = mergeTierNightLiveGameFields(local, remote);
  return {
    ...merged,
    votes: mergeTierNightLiveVotesPreserve(merged.votes, merged.playerRoster),
  };
}

export function scoresToRemote(scoresByName = {}, toUid = playerKeyToRemoteUid) {
  const out = {};
  Object.entries(scoresByName).forEach(([name, val]) => {
    const uid = toUid(name);
    if (!uid) return;
    if (typeof val === "number" && Number.isFinite(val)) out[uid] = val;
  });
  return out;
}

function scoresFromRemote(remote = {}, toName = playerKeyToDisplayName) {
  const out = {};
  Object.entries(remote).forEach(([uid, val]) => {
    const name = toName(uid);
    if (!name || typeof val !== "number" || !Number.isFinite(val)) return;
    const prev = out[name];
    out[name] = prev == null ? val : Math.max(prev, val);
  });
  return out;
}

/**
 * BUG-TIERNIGHT-SERIES-QA-02 — retire les alias UID d’une map name-keyed.
 * Si la clé se résout vers un autre pseudo, merge max puis purge la clé technique.
 */
export function pruneUidAliasKeysFromScoreMap(mapByName = {}) {
  const next = { ...(mapByName || {}) };
  for (const key of Object.keys(next)) {
    const display = playerKeyToDisplayName(key);
    if (!display || display === key) continue;
    const pts = next[key];
    if (typeof pts === "number" && Number.isFinite(pts)) {
      next[display] = Math.max(next[display] || 0, pts);
    }
    delete next[key];
  }
  return next;
}

export { playerStatsToRemote, applyRemotePlayerStats } from "./playerStatsSync.js";

/** Fusion des matchScores côté blob session (clés uid). */
function mergeRemoteMatchScoresUid(cur = {}, inc = {}) {
  const merged = { ...cur };
  Object.entries(inc).forEach(([uid, val]) => {
    if (typeof val !== "number" || !Number.isFinite(val)) return;
    merged[uid] = Math.max(merged[uid] || 0, val);
  });
  return merged;
}

function gameScoresToRemote(byGame = {}) {
  const out = {};
  Object.entries(byGame).forEach(([gid, scoresByName]) => {
    out[gid] = scoresToRemote(scoresByName || {}, eveningNameToRemoteUid);
  });
  return out;
}

export function gameScoresFromRemote(remote = {}) {
  const out = {};
  Object.entries(remote || {}).forEach(([gid, scoresByUid]) => {
    out[gid] = scoresFromRemote(scoresByUid || {}, eveningKeyToDisplayName);
  });
  return out;
}

/**
 * Merge remote UID-keyed gameScores → local name-keyed, sans laisser d’alias UID.
 */
export function mergeRemoteGameScoresIntoLocal(current = {}, remote = {}) {
  const byGame = gameScoresFromRemote(remote);
  const merged = { ...current };
  Object.entries(byGame).forEach(([gid, scoresByName]) => {
    let prev = pruneUidAliasKeysFromScoreMap({ ...(merged[gid] || {}) });
    // Purge aussi les UID présents dans le payload remote (même si déjà absents du prev).
    for (const uid of Object.keys(remote?.[gid] || {})) {
      const display = playerKeyToDisplayName(uid);
      if (display && display !== uid && Object.prototype.hasOwnProperty.call(prev, uid)) {
        const pts = prev[uid];
        if (typeof pts === "number" && Number.isFinite(pts)) {
          prev[display] = Math.max(prev[display] || 0, pts);
        }
        delete prev[uid];
      }
    }
    Object.entries(scoresByName).forEach(([name, pts]) => {
      prev[name] = Math.max(prev[name] || 0, pts);
    });
    merged[gid] = pruneUidAliasKeysFromScoreMap(prev);
  });
  return merged;
}

function applyRemoteGameScores(remote, order) {
  if (!remote || typeof remote !== "object") return;
  const merged = mergeRemoteGameScoresIntoLocal(getState().gameScores || {}, remote);
  const patch = {
    gameScores: merged,
    gameScoreOrder: mergeGameScoreOrder(
      getState().gameScoreOrder,
      Array.isArray(order) ? order : [],
      Object.keys(merged),
      Object.keys(getState().eveningGamesRecorded || {})
    ),
  };
  saveStatePatch(patch);
}

/**
 * Audit n°4, point 3 — vrai hôte, juste avant d'écrire ses points de soirée :
 * reprend (au maximum) ceux que le serveur a ajoutés sans que ce téléphone les
 * ait encore reçus (règle « hôte absent », fins de partie Draw It / Trivia /
 * Consensus, rôles du Traître). Sinon l'écriture de l'hôte les effaçait.
 * Fusion au maximum : pas de remise à zéro dans un même salon (seulement au
 * changement de salon), donc rien de légitime n'est perdu.
 */
export function absorbServerEveningScores(serverState) {
  if (!serverState || typeof serverState !== "object") return;
  rememberSessionEveningPlayerNames(serverState);
  if (serverState.scores) applyRemoteLobbyScores(serverState.scores);
  if (serverState.gameScores) {
    applyRemoteGameScores(serverState.gameScores, serverState.gameScoreOrder);
  }
  if (serverState.playerStats) {
    applyRemotePlayerStats(serverState.playerStats, eveningKeyToDisplayName);
  }
  const patch = {};
  if (serverState.stats && typeof serverState.stats === "object") {
    patch.stats = mergeEveningStats(getState().stats, serverState.stats);
  }
  if (serverState.eveningGamesRecorded && typeof serverState.eveningGamesRecorded === "object") {
    patch.eveningGamesRecorded = mergeEveningGamesRecorded(
      getState().eveningGamesRecorded,
      serverState.eveningGamesRecorded
    );
  }
  if (Object.keys(patch).length) saveStatePatch(patch);
}

export function applyRemoteLobbyScores(remote) {
  if (!remote || typeof remote !== "object") return;
  const byName = scoresFromRemote(remote, eveningKeyToDisplayName);
  if (!Object.keys(byName).length) return;

  const merged = { ...getState().scores };
  getLobbyParticipants().forEach((p) => {
    if (byName[p.name] != null) {
      merged[p.name] = Math.max(merged[p.name] || 0, byName[p.name]);
    }
  });
  Object.entries(byName).forEach(([name, pts]) => {
    merged[name] = Math.max(merged[name] || 0, pts);
  });
  saveStatePatch({ scores: merged });
}

function eveningStateToRemote() {
  const {
    stats,
    lastGame,
    tierNightGame,
    gameScoreSessionBaseline,
    gameScoreSessionGameId,
    gameScoreSessionKey,
    eveningGamesRecorded,
  } = getState();
  // customRosterTopics / customLiveTierLists volontairement ABSENTS :
  // collections concurrentes multi-auteurs (RPC dédiées uniquement).
  // Toute republication de tableau complet depuis un snapshot client provoque des lost updates.
  // Écritures = RPC atomique ; survie aux startGameSession = préservation explicite (voir helpers).
  const remote = {
    scores: scoresToRemote(getState().scores, eveningNameToRemoteUid),
    playerStats: playerStatsToRemote(getState().playerStats || {}, eveningNameToRemoteUid),
    gameScores: gameScoresToRemote(getState().gameScores || {}),
    gameScoreOrder: [...(getState().gameScoreOrder || [])],
    gameScoreSessionBaseline: scoresToRemote(gameScoreSessionBaseline || {}),
    gameScoreSessionGameId: gameScoreSessionGameId || null,
    gameScoreSessionKey: gameScoreSessionKey || null,
    eveningGamesRecorded: normalizeEveningGamesRecorded(eveningGamesRecorded || {}),
    stats: {
      hotTakesPlayed: stats.hotTakesPlayed || 0,
      speedVotesPlayed: stats.speedVotesPlayed || 0,
      clutchesPlayed: stats.clutchesPlayed || 0,
      wrongAnswersPlayed: stats.wrongAnswersPlayed || 0,
      triviaGamesPlayed: stats.triviaGamesPlayed || 0,
      truthMetersPlayed: stats.truthMetersPlayed || 0,
      consensusGamesPlayed: stats.consensusGamesPlayed || 0,
      dilemmasPlayed: stats.dilemmasPlayed || 0,
      traitreGamesPlayed: stats.traitreGamesPlayed || 0,
      guessLieGamesPlayed: stats.guessLieGamesPlayed || 0,
      liesFound: stats.liesFound || 0,
      liesTotal: stats.liesTotal || 0,
      tierNightsPlayed: stats.tierNightsPlayed || 0,
      holdUpsPlayed: stats.holdUpsPlayed || 0,
      bunkersPlayed: stats.bunkersPlayed || 0,
    },
    lastGame: lastGame ? { ...lastGame } : null,
    lastTierName: tierNightGame?.listName || null,
  };
  keepServerEveningEntries(remote);
  return remote;
}

/**
 * Audit badges et stats n°2 — l'envoi remplace les listes entières : on y remet
 * les joueurs que le serveur connaît et ce téléphone non (joueur parti avant
 * son arrivée, appli relancée), et la liste uid → pseudo des joueurs vus.
 */
function keepServerEveningEntries(remote) {
  const { lobbyId, names } = eveningNamesContext();
  const prev = cachedRow && cachedRow.lobby_id === lobbyId ? cachedRow.state || {} : {};
  remote.scores = carryOverMissingUidEntries(remote.scores, prev.scores);
  remote.playerStats = carryOverMissingUidEntries(
    remote.playerStats,
    prev.playerStats,
    (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v)
  );
  const prevGames = prev.gameScores && typeof prev.gameScores === "object" ? prev.gameScores : {};
  for (const [gid, byUid] of Object.entries(prevGames)) {
    remote.gameScores[gid] = carryOverMissingUidEntries(remote.gameScores[gid], byUid);
  }
  const prevNames = prev[EVENING_PLAYER_NAMES_KEY];
  remote[EVENING_PLAYER_NAMES_KEY] = {
    ...(prevNames && typeof prevNames === "object" && !Array.isArray(prevNames) ? prevNames : {}),
    ...names,
  };
}

export function applyRemoteEveningState(st) {
  if (!st || typeof st !== "object") return;
  rememberSessionEveningPlayerNames(st);
  const patch = {};

  if (st.stats && typeof st.stats === "object") {
    patch.stats = mergeEveningStats(getState().stats, st.stats);
  }
  if (st.lastGame !== undefined) {
    const scopeKey = getLastGameScopeKey(getState().lobby, getState().lobbyCode);
    const remoteLast =
      st.lastGame && typeof st.lastGame === "object"
        ? { ...st.lastGame, scopeKey }
        : st.lastGame;
    patch.lastGame = mergeLastGameRecord(getState().lastGame, remoteLast);
  }
  if (st.eveningGamesRecorded && typeof st.eveningGamesRecorded === "object") {
    patch.eveningGamesRecorded = mergeEveningGamesRecorded(
      getState().eveningGamesRecorded,
      st.eveningGamesRecorded
    );
  }
  if (st.lastTierName && getState().tierNightGame) {
    patch.tierNightGame = { ...getState().tierNightGame, listName: st.lastTierName };
  } else if (st.lastTierName) {
    patch.tierNightGame = { listName: st.lastTierName };
  }

  if (Array.isArray(st.customRosterTopics)) {
    const localBefore = getState().customRosterTopics || [];
    const remoteList = st.customRosterTopics;
    const localAuthor = getLocalDisplayName();
    const localAuthorUid = getSupabaseUserId();
    const localEpoch = Number(getState().customRosterTopicsEpoch) || 0;
    const remoteEpoch = Number(st.customRosterTopicsEpoch) || 0;

    const resolved = resolveCustomRosterTopicsFromRemote({
      remoteList,
      localBefore,
      localAuthor,
      localAuthorUid,
      localEpoch,
      remoteState: st,
    });

    if (typeof globalThis !== "undefined" && globalThis.__REVEAL_DEBUG_ROSTER__) {
      console.debug("REVEAL roster hydrate", {
        remote: summarizeCustomRosterTopics(remoteList),
        localBefore: summarizeCustomRosterTopics(localBefore),
        merged: summarizeCustomRosterTopics(resolved.topics),
        mode: resolved.mode,
        localAuthor,
        localAuthorUid,
      });
    }

    patch.customRosterTopics = resolved.topics;
    if (
      (resolved.mode === "authoritative" || remoteEpoch > localEpoch) &&
      remoteEpoch > 0
    ) {
      patch.customRosterTopicsEpoch = remoteEpoch;
    }
    if (st.customRosterTopicsWritable === true || st.customRosterTopicsWritable === false) {
      patch.customRosterTopicsWritable = Boolean(st.customRosterTopicsWritable);
    }
  } else if (
    st.customRosterTopicsEpoch != null ||
    st.customRosterTopicsWritable === true ||
    st.customRosterTopicsWritable === false
  ) {
    if (st.customRosterTopicsEpoch != null) {
      patch.customRosterTopicsEpoch = Number(st.customRosterTopicsEpoch) || 0;
    }
    if (st.customRosterTopicsWritable === true || st.customRosterTopicsWritable === false) {
      patch.customRosterTopicsWritable = Boolean(st.customRosterTopicsWritable);
    }
  }

  // FEATURE-TIERNIGHT-04C — customLiveTierLists (multi-auteur).
  if (Array.isArray(st.customLiveTierLists)) {
    const localBeforeLive = getState().customLiveTierLists || [];
    const remoteLiveList = st.customLiveTierLists;
    const liveAuthor = getLocalDisplayName();
    const liveAuthorUid = getSupabaseUserId();
    const localLiveEpoch = Number(getState().customLiveTierListsEpoch) || 0;
    const remoteLiveEpoch = Number(st.customLiveTierListsEpoch) || 0;
    const resolvedLive = resolveCustomLiveTierListsFromRemote({
      remoteList: remoteLiveList,
      localBefore: localBeforeLive,
      localAuthor: liveAuthor,
      localAuthorUid: liveAuthorUid,
      localEpoch: localLiveEpoch,
      remoteState: st,
    });

    patch.customLiveTierLists = resolvedLive.lists;
    if (remoteLiveEpoch > localLiveEpoch || resolvedLive.mode === "authoritative") {
      if (remoteLiveEpoch > 0) patch.customLiveTierListsEpoch = remoteLiveEpoch;
    }
    if (st.customLiveTierListsWritable === true || st.customLiveTierListsWritable === false) {
      patch.customLiveTierListsWritable = Boolean(st.customLiveTierListsWritable);
    }
  } else if (
    st.customLiveTierListsEpoch != null ||
    st.customLiveTierListsWritable === true ||
    st.customLiveTierListsWritable === false
  ) {
    if (st.customLiveTierListsEpoch != null) {
      patch.customLiveTierListsEpoch = Number(st.customLiveTierListsEpoch) || 0;
    }
    if (st.customLiveTierListsWritable === true || st.customLiveTierListsWritable === false) {
      patch.customLiveTierListsWritable = Boolean(st.customLiveTierListsWritable);
    }
  }

  if (Array.isArray(st.consumedCustomRosterTopicIds) || st.consumedCustomRosterTopicIds === null) {
    patch.consumedCustomRosterTopicIds = mergeConsumedCustomRosterTopicIdsForHydrate(
      getState().consumedCustomRosterTopicIds,
      st.consumedCustomRosterTopicIds
    );
  }

  if (Object.keys(patch).length) saveStatePatch(patch);
  if (st.scores) applyRemoteLobbyScores(st.scores);
  if (st.playerStats) applyRemotePlayerStats(st.playerStats, eveningKeyToDisplayName);
  if (st.gameScores) applyRemoteGameScores(st.gameScores, st.gameScoreOrder);
  if (
    st.gameScoreSessionGameId !== undefined ||
    st.gameScoreSessionBaseline ||
    st.gameScoreSessionKey !== undefined
  ) {
    const byName = st.gameScoreSessionBaseline
      ? scoresFromRemote(st.gameScoreSessionBaseline)
      : undefined;
    applyRemoteGameScoreSessionFields({
      remoteKey: st.gameScoreSessionKey !== undefined ? st.gameScoreSessionKey : undefined,
      remoteGameId:
        st.gameScoreSessionGameId !== undefined ? st.gameScoreSessionGameId : undefined,
      remoteBaseline: byName,
    });
  }
  flushPendingRemoteGameScoreSession();
}

/**
 * FEATURE-TIERNIGHT-02 - replace complet de state en préservant
 * customRosterTopics côté serveur (transaction FOR UPDATE, anti lost-update).
 */
async function upsertSessionPreservingRosterTopics({
  lobbyId,
  gameId,
  screen,
  hostId,
  state,
}) {
  const { upsertGameSessionPreservingRosterTopics } = await import("./supabaseGame.js");
  try {
    return await upsertGameSessionPreservingRosterTopics({
      lobbyId,
      gameId,
      screen,
      state: state || {},
    });
  } catch (e) {
    // Compat : SQL pas encore déployé → fallback client (moins sûr, logué).
    console.warn(
      "REVEAL upsert preserving roster topics fallback:",
      e?.message || e
    );
    const { upsertGameSession, fetchGameSessionByLobby } = await import(
      "./supabaseGame.js"
    );
    const { preserveCustomRosterTopicsInFullStateReplace } = await import(
      "./customRosterTopicsSyncGuard.js"
    );
    const { preserveCustomLiveTierListsInFullStateReplace } = await import(
      "./customLiveTierListsSyncGuard.js"
    );
    let existing = null;
    try {
      existing = await fetchGameSessionByLobby(lobbyId);
    } catch {
      existing = cachedRow;
    }
    let mergedState = preserveCustomRosterTopicsInFullStateReplace(
      state || {},
      existing?.state || cachedRow?.state || {},
      getState().customRosterTopics || []
    );
    mergedState = preserveCustomLiveTierListsInFullStateReplace(
      mergedState,
      existing?.state || cachedRow?.state || {},
      getState().customLiveTierLists || []
    );
    return upsertGameSession({
      lobbyId,
      gameId,
      screen,
      hostId,
      state: mergedState,
    });
  }
}

/** Hôte : pousse scores + stats de soirée vers game_sessions.state */
export async function syncLobbyScores() {
  if (!isGameSyncActive() || !isLobbyHost()) return;
  await patchGameState(eveningStateToRemote());
}

/** Recharge le classement depuis la session multijoueur (résultats / leaderboard). */
export async function refreshEveningScoresFromSession() {
  if (!isGameSyncActive()) return null;
  const lobbyId = currentLobbyIdForSession();
  const row = await refreshGameSession();
  if (row && !isSessionRowForLobby(row, lobbyId)) return null;
  rememberSessionEveningPlayerNames(row?.state);
  if (row?.state?.scores) applyRemoteLobbyScores(row.state.scores);
  if (row?.state?.playerStats) {
    applyRemotePlayerStats(row.state.playerStats, eveningKeyToDisplayName);
  }
  return row;
}

let confirmingMissingSession = false;

/**
 * Une session "nulle" (event DELETE Realtime, fetch raté) peut être transitoire :
 * avant d'éjecter un invité (retour lobby + suppression du routage), on reconfirme
 * par un fetch direct. Si la session existe toujours, on l'applique (le routage suit
 * alors l'hôte normalement) au lieu de sortir le joueur de la partie par erreur.
 */
async function confirmMissingSessionThenRoute() {
  if (confirmingMissingSession) return;
  confirmingMissingSession = true;
  const epoch = captureLobbyRuntimeEpoch(getState().lobby?.id || null);
  try {
    const lobbyId = getState().lobby?.id;
    if (!lobbyId || !isGameSyncActive()) return;

    let confirmedRow = null;
    try {
      confirmedRow = await fetchGameSessionByLobby(lobbyId);
    } catch {
      return;
    }

    if (!isLobbyRuntimeEpochCurrent(epoch)) return;

    if (confirmedRow) {
      applyRemoteSession(confirmedRow, { epoch });
      return;
    }

    if (!isGameSyncActive()) return;
    const current = getCurrentScreen();
    if (isOnPostGameScreen(current)) {
      // Toujours mémoriser un écran de référence : un timer sans baseline laisse
      // isBrowsingScoresWithRouteSuppress actif tout en cassant isSessionAdvancedFromSuppress.
      suppressSessionRoute(120000, current || "results");
      return;
    }
    if (isActiveGameSessionScreen(current) || isOnGameSetupScreen(current)) {
      suppressSessionRoute(120000, current);
      // Soirée toujours lancée (l'hôte est juste revenu au menu des jeux) : on suit vers le
      // hub plutôt que de renvoyer l'invité sur le lobby d'attente (clignotement + reset prêt).
      if (isLobbyEveningStarted()) {
        routeToSessionScreen("game-select", { force: true });
      } else {
        const { goToLobby } = await import("./lobby.js");
        goToLobby();
      }
    }
  } finally {
    confirmingMissingSession = false;
  }
}

export function applyRemoteSession(row, { epoch = null } = {}) {
  if (epoch && !isLobbyRuntimeEpochCurrent(epoch)) {
    return;
  }

  if (isOlderSessionRow(row)) {
    return;
  }

  const currentLobbyId = currentLobbyIdForSession();
  if (
    row &&
    epoch &&
    !shouldApplyLobbyRuntimeResult(epoch, row.lobby_id, currentLobbyId)
  ) {
    return;
  }
  if (!canApplyRemoteSessionRow(row, currentLobbyId, cachedRow)) {
    return;
  }

  const prevScreen = cachedRow?.screen ?? null;
  const prevGuessLie = getState().guessLie;
  const sig = sessionSignature(row);
  const sigUnchanged = sig === lastSessionSig;
  if (!sigUnchanged) lastSessionSig = sig;

  if (row?.updated_at) lastSessionUpdatedAt = row.updated_at;

  cachedRow = row;

  if (!row?.state) {
    if (!sigUnchanged) {
      notify(row);
    }
    if (!row && isGameSyncActive()) {
      void confirmMissingSessionThenRoute();
    }
    return;
  }

  const patch = {};
  // Avant tout merge : un reset invité a pu remettre ces jeux en préparation
  // sans changer la signature de la ligne distante déjà vue.
  const localLobbyStartedBeforeMerge = {
    traitreGame: getState().traitreGame?.lobbyStarted === true,
    consensusGame: getState().consensusGame?.lobbyStarted === true,
    clutchGame: getState().clutchGame?.lobbyStarted === true,
  };
  const prevDmPhase = getState().dilemmaGame?.phase ?? null;
  const prevDmRoundIdx = getState().dilemmaGame?.roundIdx ?? null;
  const prevWaPhase = getState().wrongAnswerGame?.phase ?? null;
  const prevWaRoundIdx = getState().wrongAnswerGame?.roundIdx ?? null;
  const prevWaAnswers = JSON.stringify(getState().wrongAnswerGame?.answers || {});
  const prevWaVotes = JSON.stringify(getState().wrongAnswerGame?.votes || {});
  const prevDmVotes = JSON.stringify(getState().dilemmaGame?.votes || {});
  const prevHtPhase = getState().hotTakeGame?.phase ?? null;
  const prevHtTakeIdx = getState().hotTakeGame?.takeIdx ?? null;
  const prevHtVotes = JSON.stringify(getState().hotTakeGame?.votes || {});
  const prevSvVotes = JSON.stringify(getState().speedVoteGame?.votes || {});
  const prevDiPhase = getState().drawItGame?.phase ?? null;
  const prevDiRoundIdx = getState().drawItGame?.roundIdx ?? null;
  const prevDiGuesses = JSON.stringify(getState().drawItGame?.guesses || []);
  const prevDiFound = JSON.stringify(getState().drawItGame?.foundOrder || []);
  const prevDiCustomWords = JSON.stringify(getState().drawItGame?.customWords || []);
  const prevTmVotes = JSON.stringify(getState().truthMeterGame?.votes || {});
  const prevHuSig = partyPlaySignature(getState().holdUpGame);
  const prevBkSig = partyPlaySignature(getState().bunkerGame);
  const prevTierNightRunId = getState().tierNightGame?.runId ?? null;
  const prevTierNightRecaps = JSON.stringify(getState().tierNightGame?.recaps || []);
  const prevTierNightLiveRunId = getState().tierNightLiveGame?.runId ?? null;
  const prevTierNightLivePhase = getState().tierNightLiveGame?.phase ?? null;
  const prevTierNightLiveRoundIdx = getState().tierNightLiveGame?.roundIdx ?? null;
  const prevTierNightLiveVotes = JSON.stringify(getState().tierNightLiveGame?.votes || {});
  const st = { ...(row.state || {}) };

  if (st.hotTake) {
    const remote = hotTakeFromRemote(st.hotTake);
    const local = getState().hotTakeGame;
    patch.hotTakeGame = local ? mergeHotTakeGameLocal(local, remote) : remote;
  }
  if (st.speedVote) {
    const remote = speedVoteFromRemote(st.speedVote);
    const local = getState().speedVoteGame;
    patch.speedVoteGame = local ? mergeSpeedVoteGameLocal(local, remote) : remote;
  }
  if (st.drawIt) {
    const local = getState().drawItGame;
    const remote = {
      ...drawItFromRemote(st.drawIt),
      ...nextDrawItClockSync(local, row.updated_at),
    };
    patch.drawItGame = local ? mergeDrawItGameLocal(local, remote) : remote;
  }
  if (st.holdUp) {
    const local = getState().holdUpGame;
    patch.holdUpGame = {
      ...holdUpFromRemote(st.holdUp),
      ...nextDrawItClockSync(local, row.updated_at),
    };
  }
  if (st.bunker) {
    const local = getState().bunkerGame;
    patch.bunkerGame = {
      ...bunkerFromRemote(st.bunker),
      ...nextDrawItClockSync(local, row.updated_at),
    };
  }
  if (st.clutch) {
    const remote = clutchFromRemote(st.clutch);
    const local = getState().clutchGame;
    patch.clutchGame = local ? mergeClutchGameLocal(local, remote) : remote;
  }
  if (st.wrongAnswer) {
    const remote = wrongAnswerFromRemote(st.wrongAnswer);
    const local = getState().wrongAnswerGame;
    patch.wrongAnswerGame = local ? mergeWrongAnswerGameLocal(local, remote) : remote;
  }
  if (st.traitre) {
    const remote = traitreFromRemote(st.traitre);
    const local = getState().traitreGame;
    patch.traitreGame = local ? mergeTraitreGameLocal(local, remote) : remote;
    if (st.traitre.pairId && st.traitre.matchId && st.traitre.lobbyStarted) {
      void import("./traitrePrivate.js").then(({ syncTraitrePrivateRole }) =>
        syncTraitrePrivateRole(st.traitre.pairId, {
          matchId: st.traitre.matchId,
          maxAttempts: 8,
          delayMs: 500,
          notify: () => notify(row),
        })
      );
    }
  }
  if (st.trivia) {
    const remote = triviaFromRemote(st.trivia);
    const local = getState().triviaGame;
    patch.triviaGame = local ? mergeTriviaGameLocal(local, remote) : remote;
  }
  if (st.truthMeter) {
    const remote = truthMeterFromRemote(st.truthMeter);
    const local = getState().truthMeterGame;
    patch.truthMeterGame = local ? mergeTruthMeterGameLocal(local, remote) : remote;
  }
  if (st.consensus) {
    const remote = consensusFromRemote(st.consensus);
    const local = getState().consensusGame;
    patch.consensusGame = local ? mergeConsensusGameLocal(local, remote) : remote;
  }
  if (st.dilemma) {
    const remote = dilemmaFromRemote(st.dilemma);
    const local = getState().dilemmaGame;
    patch.dilemmaGame = local ? mergeDilemmaGameLocal(local, remote) : remote;
  }
  if (st.guessLie) {
    const remote = guessLieFromRemote(st.guessLie);
    const local = getState().guessLie;
    patch.guessLie = local ? mergeGuessLieGameLocal(local, remote) : remote;
  }
  if (st.tierNightPrep) {
    patch.tierNightSeriesPrep = tierNightPrepFromRemote(st.tierNightPrep);
  }
  if (st.tierNightLivePrep) {
    // Codec ready partagé (tierNightPrepFromRemote) ; domaine local distinct.
    // mergeReadyMapsLocal = même primitive Hot Take (évite flicker Ready pendant echo patch).
    const base = tierNightPrepFromRemote(st.tierNightLivePrep);
    const local = getState().tierNightLiveSeriesPrep || {};
    const roundN = Number(base.roundCount);
    const me = getLocalDisplayName();
    patch.tierNightLiveSeriesPrep = {
      ...base,
      categoryIds: Array.isArray(base.categoryIds) ? base.categoryIds.map(String) : ["*"],
      // Prep Live : nouveaux counts 3/5/8 uniquement (7 = legacy série en cours, pas prep).
      roundCount: [3, 5, 8].includes(roundN) ? roundN : 5,
      ready: mergeReadyMapsLocal(
        local.ready || {},
        base.ready || {},
        getActivePlayerNames(),
        me
      ),
    };
  }
  Object.assign(patch, tierNightConfigPatchFromRemoteState(st));

  if (st.tierNight) {
    const tn = tierNightFromRemote(st.tierNight);
    const localGame = getState().tierNightGame || {};
    const localRunId = localGame.runId || null;
    const remoteRunId = tn.runId || null;
    const recapRunId = tn.recap?.runId || null;
    const recapMatchesRun =
      !remoteRunId || !recapRunId || remoteRunId === recapRunId;
    const recapMatchesLocal =
      !localRunId || !recapRunId || localRunId === recapRunId;

    const remoteHasSeriesKey = Object.prototype.hasOwnProperty.call(tn, "series");
    const seriesDecision = resolveTierNightSeriesMerge({
      remoteSeries: remoteHasSeriesKey ? tn.series : undefined,
      remoteHasSeriesKey,
      remoteRunId,
      localSeries: localGame.series ?? null,
      localRunId,
      remoteTopicId: tn.topicId ?? null,
      remoteListName: typeof tn.listName === "string" ? tn.listName : null,
      remoteTopicEmoji: typeof tn.topicEmoji === "string" ? tn.topicEmoji : null,
      source: "full",
    });
    if (
      seriesDecision.action === "keep_local_reject_remote" ||
      seriesDecision.action === "reject_invalid"
    ) {
      console.warn(
        "REVEAL FEATURE-TIERNIGHT-SERIES-02: hydrate series rejected",
        seriesDecision.diagnostic || seriesDecision.action
      );
    }

    if (
      tn.recap?.recaps?.length &&
      !tn.lobbyStarted &&
      recapMatchesRun &&
      recapMatchesLocal &&
      !(remoteRunId && !recapRunId)
    ) {
      const localName = getLocalDisplayName();
      const localPts =
        tn.recap.recaps.find((r) => r.player === localName)?.consensusPoints ?? 0;
      patch.tierNightGame = applySeriesDecisionToTierNightGame(
        {
          ...localGame,
          ...tn.recap,
          localConsensusPoints: localPts,
          recapSynced: true,
        },
        seriesDecision
      );
    } else if (tn.lobbyStarted || tn.game) {
      // BUG-TIERNIGHT-04 : hydrater runId + items + playerRoster (tn.game peut être `true`).
      const local = localGame;
      const gameObj = typeof tn.game === "object" && tn.game ? tn.game : {};
      const meta = mergeTierNightTopicMeta({
        local,
        remote: tn,
        remoteRunId: tn.runId ?? null,
        localRunId: local.runId ?? null,
      });
      patch.tierNightGame = applySeriesDecisionToTierNightGame(
        {
          ...local,
          ...gameObj,
          runId: tn.runId ?? local.runId ?? null,
          topicId: tn.topicId ?? local.topicId ?? null,
          listName: meta.listName,
          topicEmoji: meta.topicEmoji,
          items:
            Array.isArray(tn.items) && tn.items.length
              ? tn.items
              : local.items,
          playerRoster:
            Array.isArray(tn.playerRoster) && tn.playerRoster.length
              ? tn.playerRoster
              : local.playerRoster,
        },
        seriesDecision
      );
    } else if (!tn.lobbyStarted && (tn.recap == null || tn.recap === undefined)) {
      // Recommencer / prep reset : effacer un récap local stale (run précédent).
      const local = localGame;
      const localHasRecap = Array.isArray(local.recaps) && local.recaps.length > 0;
      const runChanged = remoteRunId && localRunId && remoteRunId !== localRunId;
      if (localHasRecap || runChanged || (remoteRunId && localRunId !== remoteRunId)) {
        // Prep / nouveau run : clear série (legacy ou nouvelle série pas encore lancée).
        patch.tierNightGame = {
          runId: remoteRunId || null,
          recaps: [],
          topicId: tn.topicId ?? null,
          listName: "",
          topicEmoji: "",
          controversialItem: null,
          consensus: null,
          localConsensusPoints: 0,
          recapSynced: false,
          items: null,
          playerRoster: null,
        };
      }
    }
  }

  // FEATURE-TIERNIGHT-03-B1 — réconciliation ledger depuis queue série (crash-safe)
  {
    const seriesForLedger = patch.tierNightGame?.series || null;
    if (seriesForLedger && typeof seriesForLedger === "object") {
      const base =
        patch.consumedCustomRosterTopicIds !== undefined
          ? patch.consumedCustomRosterTopicIds
          : getState().consumedCustomRosterTopicIds;
      patch.consumedCustomRosterTopicIds = reconcileConsumedCustomRosterTopicIds(
        base,
        seriesForLedger
      );
    }
  }

  if (st.tierNightLive) {
    const remote = tierNightLiveFromRemote(st.tierNightLive);
    const local = getState().tierNightLiveGame;
    patch.tierNightLiveGame = local
      ? mergeTierNightLiveGameLocal(local, remote)
      : remote;
  }

  const guessLiePlayChanged =
    patch.guessLie &&
    (Boolean(patch.guessLie.lobbyComplete) !== Boolean(prevGuessLie?.lobbyComplete) ||
      (patch.guessLie.phase ?? null) !== (prevGuessLie?.phase ?? null) ||
      JSON.stringify(patch.guessLie.votes || {}) !==
        JSON.stringify(prevGuessLie?.votes || {}));

  const dilemmaPlayChanged =
    patch.dilemmaGame &&
    ((patch.dilemmaGame.phase ?? null) !== prevDmPhase ||
      (patch.dilemmaGame.roundIdx ?? null) !== prevDmRoundIdx ||
      JSON.stringify(patch.dilemmaGame.votes || {}) !== prevDmVotes);

  const hotTakePlayChanged =
    patch.hotTakeGame &&
    ((patch.hotTakeGame.phase ?? null) !== prevHtPhase ||
      (patch.hotTakeGame.takeIdx ?? null) !== prevHtTakeIdx ||
      JSON.stringify(patch.hotTakeGame.votes || {}) !== prevHtVotes);

  const speedVotePlayChanged =
    patch.speedVoteGame &&
    ((patch.speedVoteGame.phase ?? null) !== (getState().speedVoteGame?.phase ?? null) ||
      (patch.speedVoteGame.roundIdx ?? null) !== (getState().speedVoteGame?.roundIdx ?? null) ||
      JSON.stringify(patch.speedVoteGame.votes || {}) !== prevSvVotes);

  const drawItPlayChanged =
    patch.drawItGame &&
    ((patch.drawItGame.phase ?? null) !== prevDiPhase ||
      (patch.drawItGame.roundIdx ?? null) !== prevDiRoundIdx ||
      JSON.stringify(patch.drawItGame.guesses || []) !== prevDiGuesses ||
      JSON.stringify(patch.drawItGame.foundOrder || []) !== prevDiFound ||
      JSON.stringify(patch.drawItGame.customWords || []) !== prevDiCustomWords);

  const partyPlayChanged =
    (patch.holdUpGame && partyPlaySignature(patch.holdUpGame) !== prevHuSig) ||
    (patch.bunkerGame && partyPlaySignature(patch.bunkerGame) !== prevBkSig);

  const truthMeterPlayChanged =
    patch.truthMeterGame &&
    ((patch.truthMeterGame.phase ?? null) !== (getState().truthMeterGame?.phase ?? null) ||
      (patch.truthMeterGame.roundIdx ?? null) !== (getState().truthMeterGame?.roundIdx ?? null) ||
      JSON.stringify(patch.truthMeterGame.votes || {}) !== prevTmVotes);

  const wrongAnswerPlayChanged =
    patch.wrongAnswerGame &&
    ((patch.wrongAnswerGame.phase ?? null) !== prevWaPhase ||
      (patch.wrongAnswerGame.roundIdx ?? null) !== prevWaRoundIdx ||
      JSON.stringify(patch.wrongAnswerGame.answers || {}) !== prevWaAnswers ||
      JSON.stringify(patch.wrongAnswerGame.votes || {}) !== prevWaVotes);

  const tierNightPlayChanged =
    patch.tierNightGame &&
    ((patch.tierNightGame.runId ?? null) !== prevTierNightRunId ||
      JSON.stringify(patch.tierNightGame.recaps || []) !== prevTierNightRecaps);

  const tierNightLivePlayChanged =
    patch.tierNightLiveGame &&
    ((patch.tierNightLiveGame.runId ?? null) !== prevTierNightLiveRunId ||
      (patch.tierNightLiveGame.phase ?? null) !== prevTierNightLivePhase ||
      (patch.tierNightLiveGame.roundIdx ?? null) !== prevTierNightLiveRoundIdx ||
      JSON.stringify(patch.tierNightLiveGame.votes || {}) !== prevTierNightLiveVotes);

  const playChanged = Boolean(
    guessLiePlayChanged ||
      dilemmaPlayChanged ||
      hotTakePlayChanged ||
      speedVotePlayChanged ||
      drawItPlayChanged ||
      partyPlayChanged ||
      truthMeterPlayChanged ||
      wrongAnswerPlayChanged ||
      tierNightPlayChanged ||
      tierNightLivePlayChanged
  );

  // Signature distante inchangée (souvent un simple touch `updated_at` sans modif de
  // `state`) et aucune transition locale en retard : l'état local reflète déjà le
  // distant. On évite alors la réécriture localStorage (JSON.stringify de tout le state)
  // qui, multipliée par chaque push/poll, était un coût CPU inutile.
  // Exception : local remis en préparation alors que la fusion est une partie active.
  if (
    shouldPersistAppliedRemotePatch({
      hasPatch: Object.keys(patch).length > 0,
      sigUnchanged,
      playChanged,
      localStarted: localLobbyStartedBeforeMerge,
      patch,
    })
  ) {
    saveStatePatch(patch);
  }

  if (tierNightPlayChanged || tierNightLivePlayChanged) {
    flushPendingRemoteGameScoreSession();
  }

  applyRemoteEveningState(st);
  syncLastGameFromSessionRow(row);

  // FEATURE-TIERNIGHT-03-B1-bis / BUG-TIERNIGHT-PREP-GUEST-01 —
  // hôte honore invalidation pool (empreinte customs + request) — catch terminal.
  import("./tierNightSeriesPrepSession.js")
    .then((m) =>
      m.scheduleTierNightPrepHostHonors(
        st.tierNightPrep || getState().tierNightSeriesPrep,
        getState().customRosterTopics
      )
    )
    .catch((err) => {
      console.warn("REVEAL tierNight prep host honor schedule:", err);
    });

  if (sigUnchanged && !playChanged) {
    // Session déjà observée ≠ navigation déjà réussie : retenter si mustFollow.
    const effective = getEffectiveSessionScreen(row);
    const current = getCurrentScreen();
    const mustFollow = guestMustFollowSession(effective, current);
    if (
      mustFollow &&
      shouldApplySessionRoute(row, {
        fromScreen: prevScreen,
        debugSource: "applyRemoteSession/sig_unchanged_retry",
      })
    ) {
      clearSuppressIfFollowingHost(effective, current);
      handleSessionRoute(row, {
        fromScreen: prevScreen,
        debugSource: "applyRemoteSession/sig_unchanged_handle",
      });
    }
    return;
  }

  if (hotTakePlayChanged) {
    arch03RevealLog("applyRemoteSession hotTake changed (server/realtime)", {
      phase: patch.hotTakeGame?.phase ?? null,
      takeScored: patch.hotTakeGame?.takeScored ?? null,
      takeIdx: patch.hotTakeGame?.takeIdx ?? null,
      updated_at: row?.updated_at || null,
      screen: row?.screen || null,
    });
  }

  notify(row);
  if (patch.drawItGame && !patch.drawItGame.lobbyStarted) {
    void import("./drawItCustomWords.js").then(async (m) => {
      const changed = await m.hydrateOwnDrawItCustomWordsIfNeeded({
        sessionUpdatedAt: row?.updated_at,
      });
      if (changed) notify(row);
    });
  }
  const routeAllowed = shouldApplySessionRoute(row, {
    fromScreen: prevScreen,
    debugSource: "applyRemoteSession/shouldApply",
  });
  if (routeAllowed) {
    const screen = getEffectiveSessionScreen(row);
    const cur = getCurrentScreen();
    clearSuppressIfFollowingHost(screen, cur);
    handleSessionRoute(row, { fromScreen: prevScreen, debugSource: "applyRemoteSession/handle" });
  }
}

export async function refreshGameSession(capturedEpoch = null) {
  const lobbyId = getState().lobby?.id;
  if (!lobbyId) return null;
  const epoch = capturedEpoch || captureLobbyRuntimeEpoch(lobbyId);
  const row = await fetchGameSessionByLobby(lobbyId);
  if (!isLobbyRuntimeEpochCurrent(epoch)) return null;
  if (row) applyRemoteSession(row, { epoch });
  else {
    applyRemoteSession(null, { epoch });
    try {
      const { refreshLobbyFromSupabase } = await import("./supabaseLobby.js");
      await refreshLobbyFromSupabase();
    } catch {
      /* lobby fermé → handleLobbyDissolvedForGuest */
    }
  }
  return row;
}

function navStackFor(screen) {
  const base = ["home", "lobby", "game-select"];
  const gameScreens = new Set([
    "traitre-prep",
    "traitre",
    "hottake-prep",
    "hottake",
    "speedvote-prep",
    "speedvote",
    "trivia-prep",
    "trivia",
    "truthmeter-prep",
    "truthmeter",
    "consensus-prep",
    "consensus",
    "guesslie-menu",
    "guesslie-setup",
    "guesslie-wait",
    "guesslie",
    "tiernight-select",
    "tiernight-prep",
    "tiernight-create",
    "tiernight-create-roster",
    "tiernight",
    "tiernight-live",
    "tiernight-end",
    "results",
  ]);
  if (gameScreens.has(screen)) return [...base, screen];
  return [...base, screen];
}

function isAppContentMounted() {
  if (typeof document === "undefined") return true;
  const app = document.getElementById("app");
  return Boolean(app?.innerHTML?.trim());
}

export { isAppContentMounted };

export function routeToSessionScreen(screen, { force = false } = {}) {
  if (!screen || routing) {
    return false;
  }
  // Session orpheline (jeu retiré) : hub soirée plutôt qu'un navigate silencieux en échec.
  const target =
    isScreenRegistered(screen) || screen === "lobby" ? screen : "game-select";
  const current = getCurrentScreen();
  if (!force && current === target) return isAppContentMounted();

  routing = true;
  try {
    if (target === "game-select") {
      navigate("game-select", { navStack: navStackFor("game-select") });
    } else if (target === "lobby") {
      navigate("lobby", { navStack: ["home", "lobby"] });
    } else if (target === "results") {
      navigate("results", { navStack: navStackFor("results") });
    } else {
      navigate(target, { navStack: navStackFor(target) });
    }
  } finally {
    routing = false;
  }
  return isAppContentMounted();
}

export function suppressSessionRoute(ms = 45000, screen = getCachedGameSession()?.screen ?? null) {
  suppressSessionRouteUntil = Date.now() + ms;
  // Ne jamais activer le timer avec une baseline nulle : sinon isSessionRouteSuppressed()
  // reste true alors que isSessionAdvancedFromSuppress ne peut plus décider.
  suppressSessionScreen = screen ?? getCurrentScreen() ?? "game-select";
  suppressSessionSig = sessionSignature(getCachedGameSession());
}

export function clearSessionRouteSuppress() {
  suppressSessionRouteUntil = 0;
  suppressSessionScreen = null;
  suppressSessionSig = "";
}

export function isSessionRouteSuppressed() {
  return Date.now() < suppressSessionRouteUntil;
}

/**
 * Consulter le classement / les résultats pendant une soirée en cours.
 * On suspend le routage auto vers le jeu courant (sinon le prochain tick de polling
 * renverrait l'utilisateur dans la partie au bout de quelques secondes), tout en
 * gardant la bascule automatique si l'hôte lance/avance vers un AUTRE écran.
 */
export function suppressRoutingForScoreView(ms = 15 * 60 * 1000) {
  const row = getCachedGameSession();
  const active = row ? getEffectiveSessionScreen(row) : null;
  const screenToSuppress =
    active && (isInProgressPlayScreen(active) || isOnGameSetupScreen(active))
      ? active
      : isGameSyncActive()
        ? active || row?.screen || "game-select"
        : null;
  if (!screenToSuppress) return;
  suppressSessionRoute(ms, screenToSuppress);
}

/** Partie en cours (écran de jeu, hors prep et post-partie). */
export function isSessionInProgressPlay(screen) {
  if (!screen || MENU_SCREENS.has(screen) || POST_GAME_SCREENS.has(screen)) return false;
  if (isOnGameSetupScreen(screen)) return false;
  // Jeux retirés du produit : écran non enregistré → jamais « en cours ».
  if (!isScreenRegistered(screen)) return false;
  return true;
}

function isInProgressPlayScreen(screen) {
  return isSessionInProgressPlay(screen);
}

/** Prep ou play reprenable (gate unique - bandeau game-select + getResumableSessionScreen). */
export function isResumableSessionDestination(screen) {
  if (!screen) return false;
  return isOnGameSetupScreen(screen) || isSessionInProgressPlay(screen);
}

/** Prep ou partie en cours a reprendre (pas post-partie ni menu soiree). */
export function getResumableSessionScreen(row = getCachedGameSession()) {
  if (!row || !isGameSyncActive()) return null;
  if (!isSessionRowForLobby(row, currentLobbyIdForSession())) return null;
  const screen = getEffectiveSessionScreen(row);
  if (!screen || isOnPostGameScreen(screen)) return null;
  if (screen === "game-select" && isLobbyEveningStarted()) return null;
  if (isResumableSessionDestination(screen)) return screen;
  return null;
}

export function isActiveGameSessionScreen(screen) {
  if (!screen || MENU_SCREENS.has(screen)) return false;
  if (POST_GAME_SCREENS.has(screen)) return false;
  if (!isScreenRegistered(screen)) return false;
  return true;
}

/** Écran réel de la partie (row.screen ou état jeu si le champ screen n’a pas été mis à jour). */
function resolveActivePlayScreen(st, gid, declared) {
  if (st.hotTake?.lobbyStarted) return "hottake";
  if (st.speedVote?.lobbyStarted) return "speedvote";
  if (st.drawIt?.lobbyStarted) return "drawit";
  if (st.holdUp?.lobbyStarted) return "holdup";
  if (st.bunker?.lobbyStarted) return "bunker";
  if (st.clutch?.lobbyStarted) return "clutch";
  if (st.wrongAnswer?.lobbyStarted) return "wronganswer";
  if (st.traitre?.lobbyStarted) {
    if (declared === "game-select" && !isLobbyEveningStarted()) return "game-select";
    return "traitre";
  }
  if (st.trivia?.lobbyStarted) return "trivia";
  if (st.truthMeter?.lobbyStarted) return "truthmeter";
  if (st.consensus?.lobbyStarted) return "consensus";
  if (st.dilemma?.lobbyStarted) return "dilemma";

  if (st.guessLie?.lobbyComplete) return "guesslie";
  const glPhase = st.guessLie?.phase;
  if (glPhase && glPhase !== "idle" && glPhase !== "lobby") return "guesslie";
  // FEATURE-TIERNIGHT-04F — phase série Rank Live avant lobbyStarted générique.
  // Ne pas laisser series_end / between écraser une re-entrée prep/select
  // (hôte a republie tiernight-live-prep ; l’invité doit suivre le declared).
  const liveSeries = st.tierNightLive?.series;
  const liveSetupReentry =
    declared === "tiernight-live-prep" ||
    declared === "tiernight-prep" ||
    declared === "tiernight-select";
  if (liveSeries?.kind === "live" && !liveSetupReentry) {
    if (liveSeries.phase === "between_lists") return "tiernight-between";
    if (liveSeries.phase === "series_end") return "tiernight-end";
  }
  if (st.tierNightLive?.lobbyStarted && !st.tierNightLive?.finished) return "tiernight-live";
  // FEATURE-TIERNIGHT-03-C/D/E — phase série prioritaire (between / end / ranking).
  // round_result / phase invalide : null (pas d’écran jouable incorrect).
  const tnSeries = st.tierNight?.series;
  if (tnSeries && typeof tnSeries === "object") {
    const phase = tnSeries.phase;
    if (phase === "between_rounds") return "tiernight-between";
    if (phase === "series_end") return "tiernight-end";
    if (phase === "ranking") return "tiernight";
    return null;
  }
  if (st.tierNight?.lobbyStarted) return "tiernight";
  return null;
}

export function getEffectiveSessionScreen(row) {
  if (!row) return null;
  const declared = row.screen || null;
  const st = row.state || {};
  const gid = row.game_id || null;
  const local = getCurrentScreen();

  if (
    shouldPreferTierNightEndRoute({
      state: st,
      declared,
      local,
      localHasRecap: hasLocalTierNightRecap(),
    })
  ) {
    if (canRouteToTierNightEnd(row)) return "tiernight-end";
  }

  if (declared === "tiernight-end" && !canRouteToTierNightEnd(row)) {
    const activePlay = resolveActivePlayScreen(st, gid, declared);
    return activePlay || null;
  }

  if (declared && POST_GAME_SCREENS.has(declared)) {
    // AUDIT-010 — volontairement PAS de resolveActivePlayScreen ici.
    // Contrat : screen post-game + (local Results|suppress) → rester sur declared
    // (browsing scores / ARCH-05). Convergence Guest = Event B (row.screen prep/play),
    // pas un blob state play arrivé avant le screen. Voir tests/audit010*.
    const lobbyGid = getLobbyGameId();
    const lobbyPrep =
      isLobbyEveningStarted() && lobbyGid && lobbyGid !== "menu"
        ? SESSION_GAME_ID_TO_TILE[lobbyGid] || null
        : null;
    if (POST_GAME_SCREENS.has(local) || isSessionRouteSuppressed()) {
      return declared;
    }
    if (lobbyPrep) return lobbyPrep;
    return declared;
  }

  const activePlay = resolveActivePlayScreen(st, gid, declared);
  if (activePlay) return activePlay;

  // FEATURE-TIERNIGHT-03-E1 — série présente mais phase non jouable (ex. round_result) :
  // ne pas conserver un declared play (between/tiernight) qui laisserait le board actif.
  const tnSeries = st.tierNight?.series;
  if (tnSeries && typeof tnSeries === "object" && tnSeries.phase) {
    const phase = tnSeries.phase;
    if (
      phase !== "ranking" &&
      phase !== "between_rounds" &&
      phase !== "series_end"
    ) {
      const safe = resolveTierNightRosterDestinationFromSharedState({
        tierNight: st.tierNight,
        seriesUiEnabled: isTierNightSeriesUiEnabled(),
        declaredScreen: declared,
      });
      return safe.screen;
    }
  }

  if (declared && GAME_SETUP_SCREENS.has(declared)) return declared;

  if (declared && !MENU_SCREENS.has(declared) && !POST_GAME_SCREENS.has(declared)) {
    return declared;
  }

  if (declared && POST_GAME_SCREENS.has(declared)) {
    return declared;
  }

  if (declared && MENU_SCREENS.has(declared)) {
    return declared;
  }

  if (st.hotTake) {
    if (gid === "hottake" || declared === "hottake-prep") return "hottake-prep";
  }
  if (st.speedVote) {
    if (gid === "speedvote" || declared === "speedvote-prep") return "speedvote-prep";
  }
  if (st.drawIt) {
    if (gid === "drawit" || declared === "drawit-prep") return "drawit-prep";
  }
  if (st.clutch) {
    if (gid === "clutch" || declared === "clutch-prep") return "clutch-prep";
  }
  if (st.holdUp) {
    if (gid === "holdup" || declared === "holdup-prep") return "holdup-prep";
  }
  if (st.bunker) {
    if (gid === "bunker" || declared === "bunker-prep") return "bunker-prep";
  }
  if (st.wrongAnswer) {
    if (gid === "wronganswer" || declared === "wronganswer-prep") return "wronganswer-prep";
  }
  if (st.traitre) {
    if (gid === "traitre" || declared === "traitre-prep") return "traitre-prep";
  }
  if (st.trivia) {
    if (gid === "trivia" || declared === "trivia-prep") return "trivia-prep";
  }
  if (st.truthMeter) {
    if (gid === "truthmeter" || declared === "truthmeter-prep") return "truthmeter-prep";
  }
  if (st.consensus) {
    if (gid === "consensus" || declared === "consensus-prep") return "consensus-prep";
  }
  if (st.dilemma) {
    if (gid === "dilemma" || declared === "dilemma-prep") return "dilemma-prep";
  }

  if (gid === "guesslie" || declared === "guesslie-menu") return "guesslie-menu";
  if (st.tierNightPrep && (gid === "tiernight" || declared === "tiernight-prep")) {
    return "tiernight-prep";
  }
  if (
    st.tierNightLivePrep &&
    (gid === "tiernight" || declared === "tiernight-live-prep")
  ) {
    return "tiernight-live-prep";
  }
  return declared;
}

/** Renvoie l’invité (ou l’hôte) vers la partie en cours si une session active existe. */
export async function routeToActiveGameIfNeeded(
  cachedRowOnly = null,
  { force = false, shouldContinue = null } = {}
) {
  const canContinue = () => typeof shouldContinue !== "function" || shouldContinue();
  const source = "routeToActiveGameIfNeeded";
  if (!isGameSyncActive()) {
    return false;
  }
  const row =
    cachedRowOnly || (await refreshGameSession()) || getCachedGameSession();
  if (!canContinue()) return false;
  if (row && !isSessionRowForLobby(row, currentLobbyIdForSession())) {
    return false;
  }
  const screen = getEffectiveSessionScreen(row);
  const routeLog = (allowed, _reason, _extra = {}) => allowed;

  if (!screen) return routeLog(false, "no_effective_screen");
  const isEveningHub = screen === "game-select" && isLobbyEveningStarted();
  if (!isEveningHub && !isActiveGameSessionScreen(screen) && !isOnGameSetupScreen(screen)) {
    return routeLog(false, "effective_screen_post_game_only");
  }
  const current = getCurrentScreen();
  if (current === screen) return routeLog(isAppContentMounted(), "already_on_target_screen");
  if (
    !force &&
    isBrowsingScoresWithRouteSuppress(current) &&
    !isSessionAdvancedFromSuppress(screen)
  ) {
    return routeLog(false, "scores_suppress_blocks", {
      advancedFromSuppress: false,
      suppressScreen: suppressSessionScreen,
      suppressSig: suppressSessionSig || null,
    });
  }
  if (!force && isCompatibleSessionScreen(screen, current)) {
    return routeLog(true, "compatible_session_screen_no_nav");
  }
  if (!force && !shouldApplySessionRoute(row, { debugSource: `${source}/shouldApply` })) {
    return routeLog(false, "should_apply_session_route_false", {
      localScreenMismatch: current !== screen,
      sigMatchesLast: row ? sessionSignature(row) === lastSessionSig : null,
    });
  }
  if (
    isSessionAdvancedFromSuppress(screen) ||
    shouldFollowHostGameLaunch(current, screen)
  ) {
    clearSessionRouteSuppress();
  }
  if (!canContinue()) return false;
  routeLog(true, "navigate");
  return routeToSessionScreen(screen, { force: true });
}

export function handleSessionRoute(row, { fromScreen = null, debugSource = null } = {}) {
  const source = debugSource || "handleSessionRoute";
  const screen = getEffectiveSessionScreen(row);
  const decision = shouldApplySessionRoute(row, {
    fromScreen,
    debugSource: `${source}/shouldApply`,
  });
  if (!decision) {
    return;
  }
  const current = getCurrentScreen();
  clearSuppressIfFollowingHost(screen, current);
  routeToSessionScreen(screen, { force: true });
}

/** Polling de secours si Realtime ne pousse pas l’événement (fréquent en local). */
export function pulseGameSessionRealtime() {
  lastGameSessionRealtimeAt = Date.now();
  pollUnchangedStreak = 0;
  if (isActiveGameSessionScreen(getCurrentScreen())) {
    pollIntervalMs = scalePollIntervalMs(POLL_MS_ACTIVE_RELAXED);
  } else {
    pollIntervalMs = scalePollIntervalMs(POLL_MS_MIN);
  }
}

function normalizeForegroundCatchUpErrorForLog(error) {
  if (error instanceof Error) {
    return { errorName: error.name, errorMessage: error.message };
  }
  if (error == null) {
    return { errorName: "Error", errorMessage: String(error) };
  }
  if (typeof error === "string") {
    return { errorName: "Error", errorMessage: error };
  }
  try {
    return { errorName: "Error", errorMessage: JSON.stringify(error) };
  } catch {
    return { errorName: "Error", errorMessage: String(error) };
  }
}

function logForegroundLobbyRefreshFailure(error, lobbyModule) {
  const { errorName, errorMessage } = normalizeForegroundCatchUpErrorForLog(error);
  const meta = lobbyModule?.getLobbyRealtimeMeta?.() ?? {};
  console.warn("[MP-RT] catch-up failed", {
    event: "mp_rt_catchup_failed",
    phase: "foreground_refresh",
    stage: "refresh_lobby",
    attempt: 1,
    lobbyId: getState().lobby?.id ?? null,
    channelGeneration: meta.gen ?? null,
    subscriptionStatus: meta.status ?? null,
    currentScreen: getCurrentScreen(),
    joinSessionHydrating: lobbyModule.isJoinSessionHydrating?.() ?? false,
    errorName,
    errorMessage,
  });
}

/** idle | running — un seul cycle de rattrapage foreground possède le verrou. */
let foregroundPhase = "idle";
/** @type {{ lobbyId: string, epoch: import("./lobbyRuntime.js").LobbyRuntimeEpoch } | null} */
let foregroundAgain = null;
let foregroundCycleToken = 0;
let foregroundSyncTickCalls = 0;
/** @type {((event: Event) => void) | null} */
let visibilityListener = null;
/** @type {{ remove?: () => void } | null} */
let nativeForegroundHandle = null;
let nativeForegroundInstallGen = 0;
/** @type {null | (() => Promise<object>)} */
let foregroundLobbyImporter = null;

function snapshotForegroundLobby() {
  const lobbyId = getState().lobby?.id;
  if (!lobbyId) return null;
  return {
    lobbyId,
    epoch: captureLobbyRuntimeEpoch(lobbyId),
  };
}

function isForegroundSnapshotValid(snapshot) {
  if (!snapshot?.lobbyId || !snapshot.epoch) return false;
  if (!isGameSyncActive() || !getState().inLobby) return false;
  const currentId = getState().lobby?.id;
  if (!currentId || currentId !== snapshot.lobbyId) return false;
  return isLobbyRuntimeEpochCurrent(snapshot.epoch);
}

async function importLobbyModuleForForegroundCatchUp() {
  if (foregroundLobbyImporter) return foregroundLobbyImporter();
  return import("./supabaseLobby.js");
}

/**
 * Retour au premier plan (visibility visible ou App.appStateChange isActive).
 * Ne lit pas document.hidden : la WebView peut encore le laisser vrai.
 * isActive === false n'entre pas ici.
 */
function resumeMultiplayerSyncAfterForeground() {
  const wasPaused = syncPausedByHidden;
  syncPausedByHidden = false;
  if (!isGameSyncActive() || !getState().inLobby || !getState().lobby?.id) return;
  if (foregroundPhase === "running") {
    if (wasPaused) {
      foregroundAgain = snapshotForegroundLobby();
      scheduleSyncPoll();
      foregroundSyncTickCalls += 1;
      void syncTick();
    }
    return;
  }
  if (!wasPaused && pollTimer) return;
  armForegroundCatchUp(snapshotForegroundLobby());
}

/** Démarre un cycle sans repasser par resume() ni exiger une transition de paused. */
function armForegroundCatchUp(snapshot) {
  if (!isForegroundSnapshotValid(snapshot)) return;
  const myToken = ++foregroundCycleToken;
  foregroundPhase = "running";
  foregroundAgain = null;
  scheduleSyncPoll();
  foregroundSyncTickCalls += 1;
  void syncTick();
  void runForegroundCatchUp(myToken, snapshot);
}

async function runForegroundCatchUp(myToken, snapshot) {
  let lobbyModule = null;
  try {
    lobbyModule = await importLobbyModuleForForegroundCatchUp();
    if (myToken !== foregroundCycleToken) return;
    if (!isForegroundSnapshotValid(snapshot)) return;
    lobbyModule.resubscribeLobbyRealtime?.();
    await lobbyModule.refreshLobbyFromSupabase?.();
  } catch (error) {
    logForegroundLobbyRefreshFailure(error, lobbyModule ?? {});
  } finally {
    if (myToken !== foregroundCycleToken) return;
    let follow = foregroundAgain;
    foregroundAgain = null;
    if (syncPausedByHidden) follow = null;
    if (follow && isForegroundSnapshotValid(follow)) {
      armForegroundCatchUp(follow);
      return;
    }
    foregroundPhase = "idle";
  }
}

function onMultiplayerSyncVisibilityChange() {
  if (document.hidden) {
    syncPausedByHidden = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    return;
  }
  resumeMultiplayerSyncAfterForeground();
}

async function installNativeForegroundCatchUp() {
  const gen = ++nativeForegroundInstallGen;
  try {
    if (!isNativeApp()) return;
    if (gen !== nativeForegroundInstallGen || !syncVisibilityInit) return;
    const mod = await loadCapacitorApp();
    if (gen !== nativeForegroundInstallGen || !syncVisibilityInit) return;
    const App = mod?.App;
    if (!App?.addListener) return;
    const handle = await App.addListener("appStateChange", (event) => {
      if (event?.isActive !== true) return;
      resumeMultiplayerSyncAfterForeground();
    });
    if (gen !== nativeForegroundInstallGen || !syncVisibilityInit) {
      handle?.remove?.();
      return;
    }
    nativeForegroundHandle = handle;
  } catch (error) {
    console.warn("[MP-RT] native foreground listener:", error?.message || error);
  }
}

/** Pause le polling quand l’onglet est en arrière-plan (egress + batterie). */
export function initMultiplayerSyncVisibility() {
  if (syncVisibilityInit || typeof document === "undefined") return;
  syncVisibilityInit = true;
  visibilityListener = onMultiplayerSyncVisibilityChange;
  document.addEventListener("visibilitychange", visibilityListener);
  void installNativeForegroundCatchUp();
}

/** Tests ARCH-07 - réinitialise le listener visibility (singleton). */
export function __testResetSyncVisibilityForTests() {
  syncVisibilityInit = false;
  syncPausedByHidden = false;
  foregroundPhase = "idle";
  foregroundAgain = null;
  foregroundCycleToken += 1;
  foregroundSyncTickCalls = 0;
  nativeForegroundInstallGen += 1;
  if (visibilityListener && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", visibilityListener);
  }
  visibilityListener = null;
  const handle = nativeForegroundHandle;
  nativeForegroundHandle = null;
  handle?.remove?.();
  stopMultiplayerSync();
}

/** Tests P1 foreground - état du cycle (pas une preuve à lui seul). */
export function __testReadForegroundCatchUpForTests() {
  return {
    phase: foregroundPhase,
    paused: syncPausedByHidden,
    again: foregroundAgain ? { lobbyId: foregroundAgain.lobbyId, generation: foregroundAgain.epoch?.generation } : null,
    cycleToken: foregroundCycleToken,
    pollTimerActive: Boolean(pollTimer),
    syncTickCalls: foregroundSyncTickCalls,
  };
}

/** Tests P1 foreground - remplace l'import dynamique du module lobby. */
export function __testSetForegroundLobbyImporterForTests(importer) {
  foregroundLobbyImporter = importer;
}

/** Tests ARCH-07 - logger foreground (robustesse erreurs). */
export { logForegroundLobbyRefreshFailure as __testLogForegroundLobbyRefreshFailure };
export { normalizeForegroundCatchUpErrorForLog as __testNormalizeForegroundCatchUpErrorForLog };

function isRecentGameSessionRealtime() {
  return Date.now() - lastGameSessionRealtimeAt < REALTIME_RECENT_MS;
}

const EVENING_STATE_KEYS = new Set([
  "scores",
  EVENING_PLAYER_NAMES_KEY,
  "playerStats",
  "gameScores",
  "gameScoreOrder",
  "gameScoreSessionBaseline",
  "gameScoreSessionGameId",
  "gameScoreSessionKey",
  "eveningGamesRecorded",
  "stats",
  "lastGame",
  "lastTierName",
]);

const GAME_PLAY_STATE_KEYS = new Set([
  "hotTake",
  "speedVote",
  "clutch",
  "wrongAnswer",
  "traitre",
  "trivia",
  "truthMeter",
  "consensus",
  "dilemma",
  "guessLie",
  "tierNight",
  "tierNightLive",
  "drawIt",
  "holdUp",
  "bunker",
]);

function isEveningScoresOnlyMerge(stateMerge) {
  if (!stateMerge || typeof stateMerge !== "object") return false;
  const keys = Object.keys(stateMerge);
  if (!keys.length) return false;
  return keys.every((k) => EVENING_STATE_KEYS.has(k));
}

/**
 * Destinations admises pour quitter un écran post-partie via patch play.
 * Ne PAS élargir à tout `!POST_GAME` : une string arbitraire ne doit pas
 * désarmer la garde late-play (BUG-MP-NAV-01B).
 */
export function isAdmittedPostGameExitScreen(screen) {
  if (!screen || typeof screen !== "string") return false;
  if (POST_GAME_SCREENS.has(screen)) return false;
  if (GAME_SETUP_SCREENS.has(screen)) return true;
  if (screen === "game-select") return true;
  return false;
}

/**
 * Patch concurrent (votes / réponses) après post-partie : refuse de réouvrir le blob play.
 *
 * BUG-MP-NAV-01 / 01B :
 * block = post-game courant
 *   ET patch contient du play
 *   ET aucune transition vers une destination ADMISE hors post-game
 *
 * Autoriser seulement GAME_SETUP_SCREENS | game-select (pas « n’importe quelle string »).
 *
 * @param {{ screen?: string|null }|null} row
 * @param {object} [stateMerge]
 * @param {string|null} [screen] cible demandée par le patch
 */
export function shouldBlockLateGamePatchAfterPostGame(
  row,
  stateMerge = {},
  screen = null
) {
  if (!row || !POST_GAME_SCREENS.has(row.screen)) return false;
  const hasLatePlay = Object.keys(stateMerge || {}).some((key) =>
    GAME_PLAY_STATE_KEYS.has(key)
  );
  if (!hasLatePlay) return false;
  if (
    isAdmittedPostGameExitScreen(screen) &&
    screen !== row.screen
  ) {
    return false;
  }
  return true;
}

/** @deprecated alias interne — préférer shouldBlockLateGamePatchAfterPostGame */
function isLateGamePatchAfterPostGame(row, stateMerge = {}, screen = null) {
  return shouldBlockLateGamePatchAfterPostGame(row, stateMerge, screen);
}

function isStaleTierNightEndPatch(row, stateMerge = {}, screen = null) {
  if (screen !== "tiernight-end") return false;
  const incoming = stateMerge?.tierNight;
  if (!incoming || typeof incoming !== "object") return false;
  const currentRunId = row?.state?.tierNight?.runId || null;
  if (!currentRunId) return false;
  return (incoming.runId || null) !== currentRunId;
}

function patchNeedsFreshSessionRow(mergePayload = {}) {
  for (const inc of Object.values(mergePayload)) {
    if (!inc || typeof inc !== "object") continue;
    if (isVotesOnlyGamePatch(inc) || isAnswersOnlyGamePatch(inc)) return true;
    if (Object.prototype.hasOwnProperty.call(inc, "votes")) return true;
    if (Object.prototype.hasOwnProperty.call(inc, "dealAcks")) return true;
  }
  return false;
}

/**
 * Évite un fetch complet du blob `state` avant merge :
 * - patch scores seulement (hôte) : cache local,
 * - hôte ou invité avec cache : méta légère ; fetch complet seulement si `updated_at` a bougé
 *   (ex. vote invité) - sinon on retéléchargeait le blob à chaque action hôte (egress).
 */
async function loadSessionRowForPatch(lobbyId, { scoresOnly = false, forceFresh = false } = {}) {
  if (forceFresh) return fetchGameSessionByLobby(lobbyId);
  const cached =
    cachedRow?.state && cachedRow.lobby_id === lobbyId ? cachedRow : null;
  if (cached && isLobbyHost() && scoresOnly) return cached;
  if (cached) {
    try {
      const meta = await fetchGameSessionMeta(lobbyId);
      if (meta?.updated_at && meta.updated_at === lastSessionUpdatedAt) {
        return cached;
      }
    } catch {
      /* fetch complet ci-dessous */
    }
  }
  return fetchGameSessionByLobby(lobbyId);
}

function scheduleSyncPoll() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(syncTick, pollIntervalMs);
}

function adjustPollBackoff(sigChanged) {
  /**
   * En partie active : 4 s si Realtime vient de pousser, 2 s sinon (filet de secours).
   * Si le websocket est étranglé (mobile arrière-plan, réseau restrictif), on retombe
   * sur le polling serré dès que Realtime se tait.
   */
  if (isActiveGameSessionScreen(getCurrentScreen())) {
    pollUnchangedStreak = sigChanged ? 0 : pollUnchangedStreak + 1;
    pollIntervalMs = scalePollIntervalMs(
      isRecentGameSessionRealtime() ? POLL_MS_ACTIVE_RELAXED : POLL_MS_ACTIVE
    );
    return;
  }
  if (sigChanged) {
    pollUnchangedStreak = 0;
    pollIntervalMs = scalePollIntervalMs(POLL_MS_DEFAULT);
    return;
  }
  pollUnchangedStreak += 1;
  const recentRealtime = isRecentGameSessionRealtime();
  if (recentRealtime && pollUnchangedStreak >= 2) {
    pollIntervalMs = Math.min(
      scalePollIntervalMs(POLL_MS_MAX),
      pollIntervalMs + scalePollIntervalMs(1500)
    );
  } else if (!recentRealtime && pollUnchangedStreak >= 1) {
    pollIntervalMs = Math.min(
      scalePollIntervalMs(POLL_MS_MAX),
      Math.round(pollIntervalMs * 1.25)
    );
  }
  // Soirée lancée mais invité encore hors partie (menu jeux, lobby, résultats) : on
  // garde un poll réactif pour suivre l'hôte même si le Realtime s'est tu.
  if (isLobbyEveningStarted()) {
    pollIntervalMs = Math.min(pollIntervalMs, scalePollIntervalMs(POLL_MS_HUB_WAIT_MAX));
  }
  const waitingOnHub =
    isLobbyEveningStarted() &&
    !isActiveGameSessionScreen(getCurrentScreen()) &&
    !isOnGameSetupScreen(getCurrentScreen());
  const minPollMs = waitingOnHub ? POLL_MS_HUB_WAIT_MIN : POLL_MS_MIN;
  pollIntervalMs = Math.max(scalePollIntervalMs(minPollMs), pollIntervalMs);
}

async function syncTick() {
  if (!isGameSyncActive() || !getState().inLobby) {
    stopMultiplayerSync();
    return;
  }
  if (syncPausedByHidden) return;
  if (syncTickInFlight) return;
  syncTickInFlight = true;
  const prevSig = lastSessionSig;
  const epoch = captureLobbyRuntimeEpoch(getState().lobby?.id || null);
  try {
    const lobbyId = getState().lobby?.id;
    // Pas de session tant que la soirée n'est pas lancée - évite le polling inutile.
    if (!getCachedGameSession() && !isLobbyEveningStarted()) {
      adjustPollBackoff(false);
      scheduleSyncPoll();
      return;
    }
    // Polling conditionnel : on récupère d'abord une méta légère (sans `state`),
    // et on ne télécharge le blob complet que si `updated_at` a changé.
    let meta = null;
    try {
      meta = await fetchGameSessionMeta(lobbyId);
    } catch {
      meta = null;
    }

    if (meta && meta.updated_at && meta.updated_at === lastSessionUpdatedAt) {
      adjustPollBackoff(false);
      scheduleSyncPoll();
      if (!isLobbyRuntimeEpochCurrent(epoch)) return;
      const cached = getCachedGameSession();
      if (cached) {
        if (await routeToActiveGameIfNeeded(cached)) return;
        maybeRouteToSessionScreen(cached);
      }
      return;
    }
    const row = await refreshGameSession(epoch);
    if (!isLobbyRuntimeEpochCurrent(epoch)) return;
    if (!row) return;
    adjustPollBackoff(sessionSignature(row) !== prevSig);
    scheduleSyncPoll();
    if (await routeToActiveGameIfNeeded(row)) return;
    maybeRouteToSessionScreen(row);
  } catch (e) {
    console.warn("REVEAL sync:", e.message || e);
  } finally {
    syncTickInFlight = false;
  }
}

export function startMultiplayerSync() {
  if (!isGameSyncActive()) return;
  initMultiplayerSyncVisibility();
  stopMultiplayerSync();
  pollIntervalMs = scalePollIntervalMs(POLL_MS_DEFAULT);
  pollUnchangedStreak = 0;
  lastSessionUpdatedAt = "";
  lastGameSessionRealtimeAt = Date.now();
  import("./supabaseLobby.js").then((m) => m.startLobbyPresenceSync());
  if (!syncPausedByHidden) {
    syncTick();
    scheduleSyncPoll();
  }
}

export function stopMultiplayerSync() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  pollIntervalMs = scalePollIntervalMs(POLL_MS_DEFAULT);
  pollUnchangedStreak = 0;
}

/**
 * Relit la partie du serveur et reprend ses points de soirée (au maximum) avant
 * une réécriture complète par l'hôte. Échec de lecture : comportement d'avant.
 */
async function fetchServerRowForEveningWrite(lobbyId) {
  try {
    const row = await fetchGameSessionByLobby(lobbyId);
    if (row?.state) absorbServerEveningScores(row.state);
    return row || null;
  } catch {
    return null;
  }
}

export async function startGameSession(gameId, screen, state) {
  if (!isGameSyncActive()) return null;
  const lobbyId = getState().lobby.id;
  const hostId = getSupabaseUserId();
  if (!hostId) throw new Error("Session requise.");

  const { setLobbyPlaying } = await import("./lobby.js");
  await setLobbyPlaying(gameId);
  // Toute la partie est remplacée par les points de ce téléphone : reprendre
  // d'abord ceux que le serveur a ajoutés entre-temps.
  await fetchServerRowForEveningWrite(lobbyId);
  const row = await upsertSessionPreservingRosterTopics({
    lobbyId,
    gameId,
    screen,
    hostId,
    state: {
      ...eveningStateToRemote(),
      ...(state || {}),
      // Hint client : si la base est vide (amputation), SQL peut réinjecter.
      customRosterTopics: getState().customRosterTopics || [],
      customLiveTierLists: getState().customLiveTierLists || [],
    },
  });
  applyRemoteSession(row);
  routeToSessionScreen(screen, { force: true });
  return row;
}

async function pushGameSessionInner({ screen, gameId, state }) {
  const lobbyId = getState().lobby.id;
  const hostId = getSupabaseUserId();
  if (!hostId) throw new Error("Session requise.");

  // FEATURE-TIERNIGHT-02 - un push complet (launchGameWithSync mode "push")
  // réécrivait tout `state` via updateGameSession à partir du cache local.
  // Si le cache était en retard sur les RPC invitées, customRosterTopics
  // était amputé côté serveur (hôte ne voyait plus que ses thèmes ; invité
  // masquait la perte via merge auteur-local). Même filet que start/complete :
  // fetch frais + strip + RPC de préservation.
  let existing = cachedRow;
  try {
    existing = (await fetchGameSessionByLobby(lobbyId)) || cachedRow;
  } catch {
    existing = cachedRow;
  }
  const current = existing?.state || cachedRow?.state || {};
  let { safePayload, stripped } = stripCustomRosterTopicsFromGenericPatch(
    state && typeof state === "object" ? state : {}
  );
  if (stripped) {
    console.warn(
      "REVEAL FEATURE-TIERNIGHT-02: customRosterTopics stripped from pushGameSession"
    );
  }
  const liveStrip = stripCustomLiveTierListsFromGenericPatch(safePayload);
  safePayload = liveStrip.safePayload;
  if (liveStrip.stripped) {
    console.warn(
      "REVEAL FEATURE-TIERNIGHT-04C: customLiveTierLists stripped from pushGameSession"
    );
  }
  const merged = Object.keys(safePayload).length
    ? { ...current, ...safePayload }
    : { ...current };
  let nextState = preserveCustomRosterTopicsInFullStateReplace(
    merged,
    existing?.state || cachedRow?.state || {},
    getState().customRosterTopics || []
  );
  nextState = preserveCustomLiveTierListsInFullStateReplace(
    nextState,
    existing?.state || cachedRow?.state || {},
    getState().customLiveTierLists || []
  );

  const row = await upsertSessionPreservingRosterTopics({
    lobbyId,
    gameId: gameId || existing?.game_id || cachedRow?.game_id || "menu",
    screen: screen || existing?.screen || cachedRow?.screen || "game-select",
    hostId,
    state: nextState,
  });
  if (!row) {
    throw new Error("Impossible de synchroniser la partie (session introuvable).");
  }
  applyRemoteSession(row);
  if (screen) handleSessionRoute(row);
  return row;
}

export async function pushGameSession({
  screen,
  gameId,
  state,
  timeoutMs = DEFAULT_SYNC_PATCH_TIMEOUT_MS,
  alertOnFailure = true,
} = {}) {
  if (
    __trackSessionWrite("pushGameSession", {
      keys: Object.keys(state || {}),
      screen,
      gameId,
    })
  ) {
    return null;
  }
  if (!isGameSyncActive()) return null;
  try {
    return await withPatchTimeout(
      pushGameSessionInner({ screen, gameId, state }),
      timeoutMs
    );
  } catch (err) {
    console.warn("pushGameSession:", err);
    if (alertOnFailure) {
      const { showAppAlert } = await import("./dialog.js");
      await showAppAlert(
        err?.message || "Impossible de synchroniser la partie.",
        { title: "Connexion", icon: "📡" }
      );
    }
    return null;
  }
}

export function guessLieLobbyStartToRemote() {
  return {
    lobbyComplete: true,
    roundIdx: 0,
    phase: "voting",
    roundScored: false,
  };
}

const GUESS_LIE_MP_PATCH_OPTS = {
  gameId: "guesslie",
  screen: "guesslie",
  timeoutMs: GUESS_LIE_SYNC_PATCH_TIMEOUT_MS || SYNC_PATCH_TIMEOUT_MS,
};

/** MP : lancement lobby (phase + roundIdx) sans renvoyer tout le blob submissions. */
export async function commitGuessLieLobbyStart() {
  const { commitMultiplayerLaunch } = await import("./mpLaunch.js");
  return commitMultiplayerLaunch({
    screen: "guesslie",
    gameId: "guesslie",
    state: { guessLie: guessLieLobbyStartToRemote() },
    mode: "patch",
    timeoutMs: GUESS_LIE_MP_PATCH_OPTS.timeoutMs,
  });
}

export async function fetchRawGameSessionRow(lobbyId = getState().lobby?.id) {
  if (!lobbyId) return null;
  return fetchGameSessionByLobby(lobbyId);
}

export async function patchGameState(
  stateMerge,
  {
    screen,
    gameId,
    withEveningScores = false,
    timeoutMs = DEFAULT_SYNC_PATCH_TIMEOUT_MS,
    observeConsensusAttempt = null,
    conditionalUpdatedAt = false,
    baselineQuestionIdx = null,
    baselinePhase = null,
  } = {}
) {
  if (
    __trackSessionWrite("patchGameState", {
      keys: Object.keys(stateMerge || {}),
      stateKeys: Object.fromEntries(
        Object.entries(stateMerge || {}).map(([k, v]) => [
          k,
          v && typeof v === "object" ? Object.keys(v) : v,
        ])
      ),
      screen,
      gameId,
      withEveningScores,
    })
  ) {
    return null;
  }
  let mutableStarted = false;
  const inner = patchGameStateInner(stateMerge, {
    screen,
    gameId,
    withEveningScores,
    conditionalUpdatedAt,
    baselineQuestionIdx,
    baselinePhase,
    markMutable() {
      mutableStarted = true;
    },
  });
  observeConsensusAttempt?.({
    promise: inner,
    mutableStarted: () => mutableStarted,
  });
  return withPatchTimeout(inner, timeoutMs);
}

/**
 * I-08 : invité / acting host - jamais d'UPDATE direct game_sessions.
 * Contributions simples → RPC contribute ; acting play → RPC host-play.
 */
async function patchGameStateAsNonHost(
  stateMerge,
  { screen, gameId, withEveningScores = false } = {}
) {
  const lobbyId = getState().lobby.id;
  const uid = getSupabaseUserId();
  if (!uid) throw new Error("Session requise.");

  arch03RevealLog("patchGameStateAsNonHost enter", {
    localUserId: uid,
    hostUserId: getState().lobby?.hostId || null,
    actingHostUserId: getActingHostUserId(),
    isLobbyHost: isLobbyHost(),
    canActAsHost: canActAsHost(),
    withEveningScoresBefore: withEveningScores,
    stateKeys: Object.keys(stateMerge || {}),
    playKeys: Object.keys(stateMerge?.[Object.keys(stateMerge || {})[0]] || {}),
    sessionUpdatedAt: cachedRow?.updated_at || null,
  });

  // Evening scores = hôte réel only (UPDATE direct). Les jeux passaient souvent
  // withEveningScores: canActAsHost() → popup bloquante alors que merge_play est OK.
  // Aligné RPC apply_acting_host_play (refuse scores/soirée, autorise matchScores).
  const eveningPolicy = resolveNonHostEveningScoresPolicy({
    withEveningScores,
    canActAsHost: canActAsHost(),
  });
  arch03RevealLog("resolveNonHostEveningScoresPolicy", {
    withEveningScoresBefore: withEveningScores,
    withEveningScoresAfterNormalization: false,
    dropEveningScores: eveningPolicy.dropEveningScores,
    ok: eveningPolicy.ok,
    error: eveningPolicy.error || null,
  });
  if (!eveningPolicy.ok) {
    arch03RevealLog("THROW evening scores popup", {
      error: eveningPolicy.error || EVENING_SCORES_RESERVED_MSG,
    });
    throw new Error(eveningPolicy.error || EVENING_SCORES_RESERVED_MSG);
  }

  const rouletteReaction = detectChatRouletteReactionContribution(stateMerge, uid);
  if (rouletteReaction) {
    const { persistChatRouletteReactionRemote } = await import(
      "./chatRandomGameReaction.js"
    );
    return persistChatRouletteReactionRemote({
      reaction: rouletteReaction.reaction,
    });
  }

  const contribution = detectPlayerContribution(stateMerge, uid);
  if (contribution) {
    arch03RevealLog("route contribute_game_session_player", contribution);
    return contributeGameSessionPlayerAndApply(lobbyId, contribution);
  }

  // Acting host : play patch contrôlé (pas d'UPDATE libre)
  if (canActAsHost()) {
    const keys = Object.keys(stateMerge || {});
    if (keys.length !== 1) {
      throw new Error("Patch acting host : un seul jeu à la fois.");
    }
    const stateKey = keys[0];
    const game = stateKeyToGameId(stateKey);
    if (!game) {
      throw new Error("Jeu non autorisé pour acting host.");
    }
    const playPatch = stateMerge[stateKey];
    if (!playPatch || typeof playPatch !== "object") {
      throw new Error("Patch play invalide.");
    }
    const keyCheck = validateActingHostPlayPatch(playPatch);
    arch03RevealLog("apply_acting_host_play CALL", {
      rpc: "apply_acting_host_play",
      action: "merge_play",
      game,
      playPatchKeys: Object.keys(playPatch),
      playPatch,
      keyCheck,
      screen: screen || null,
      gameId: gameId || null,
      sessionUpdatedAtBefore: cachedRow?.updated_at || null,
    });
    const { rpcApplyActingHostPlay } = await import("./gameSessionRpc.js");
    let row;
    try {
      row = await rpcApplyActingHostPlay({
        lobbyId,
        action: "merge_play",
        game,
        playPatch,
        screen: screen || null,
        gameId: gameId || null,
      });
    } catch (err) {
      arch03RevealLog("apply_acting_host_play ERROR", {
        message: err?.message || String(err),
        code: err?.code || null,
        details: err?.details || null,
        hint: err?.hint || null,
        status: err?.status || null,
      });
      throw err;
    }
    let full = row;
    if (!row?.state) {
      full = (await fetchGameSessionByLobby(lobbyId)) || row;
    }
    arch03RevealLog("apply_acting_host_play OK", {
      updated_at: full?.updated_at || null,
      screen: full?.screen || null,
      phase: full?.state?.[stateKey]?.phase ?? full?.state?.hotTake?.phase ?? null,
      takeScored: full?.state?.[stateKey]?.takeScored ?? full?.state?.hotTake?.takeScored ?? null,
    });
    applyRemoteSession(full);
    if (screen) handleSessionRoute(full);
    return full;
  }

  throw new Error(
    "Action non autorisée : utilise une contribution joueur ou attends l'hôte."
  );
}

/**
 * Contribution d'un joueur (vote, tap, réponse…) via la RPC serveur : le serveur
 * ajoute la seule entrée du joueur, sans réécrire le reste de la partie.
 */
async function contributeGameSessionPlayerAndApply(lobbyId, contribution) {
  const { rpcContributeGameSessionPlayer } = await import("./gameSessionRpc.js");
  const row = await rpcContributeGameSessionPlayer({
    lobbyId,
    game: contribution.game,
    kind: contribution.kind,
    value: contribution.value,
  });
  if (!row) throw new Error("Contribution refusée.");
  // RPC peut ne pas renvoyer state selon PostgREST ; recharger si besoin
  let full = row;
  if (!row.state) {
    full = (await fetchGameSessionByLobby(lobbyId)) || row;
  }
  applyRemoteSession(full);
  return full;
}

async function patchGameStateInner(
  stateMerge,
  {
    screen,
    gameId,
    withEveningScores = false,
    markMutable = null,
    conditionalUpdatedAt = false,
    baselineQuestionIdx = null,
    baselinePhase = null,
  } = {}
) {
  if (!isGameSyncActive()) return null;
  const lobbyId = getState().lobby.id;

  if (conditionalUpdatedAt && !isLobbyHost()) {
    return { applied: false, reason: "not-real-host", row: null };
  }

  // I-08 : seul l'hôte réel conserve updateGameSession
  if (!isLobbyHost()) {
    return patchGameStateAsNonHost(stateMerge, { screen, gameId, withEveningScores });
  }

  const hostUid = getSupabaseUserId();
  const hostRouletteReaction =
    hostUid && Object.keys(stateMerge || {}).length === 1
      ? detectChatRouletteReactionContribution(stateMerge, hostUid)
      : null;
  if (hostRouletteReaction) {
    arch03RevealLog("route host contribute_chat_roulette_reaction", {
      reaction: hostRouletteReaction.reaction,
    });
    const { persistChatRouletteReactionRemote } = await import(
      "./chatRandomGameReaction.js"
    );
    return persistChatRouletteReactionRemote({
      reaction: hostRouletteReaction.reaction,
    });
  }

  const hostContribution = hostUid ? detectPlayerContribution(stateMerge, hostUid) : null;
  if (isHostPlayerContribution(hostContribution)) {
    arch03RevealLog("route host contribute_game_session_player", hostContribution);
    return contributeGameSessionPlayerAndApply(lobbyId, hostContribution);
  }

  let mergePayload = stateMerge;
  if (withEveningScores && isLobbyHost()) {
    mergePayload = { ...stateMerge, ...eveningStateToRemote() };
  }
  const scoresOnly = isEveningScoresOnlyMerge(mergePayload);
  const forceFresh = patchNeedsFreshSessionRow(mergePayload);
  let freshRow = await loadSessionRowForPatch(lobbyId, { scoresOnly, forceFresh });

  if (!freshRow && conditionalUpdatedAt) {
    return { applied: false, reason: "missing-row", row: null };
  }

  if (!freshRow) {
    const hostId = getSupabaseUserId();
    if (!hostId) throw new Error("Session requise.");
    if (isLobbyHost()) {
      const cachedSession = getCachedGameSession();
      let { safePayload, stripped } =
        stripCustomRosterTopicsFromGenericPatch(stateMerge);
      if (stripped) {
        console.warn(
          "REVEAL FEATURE-TIERNIGHT-02: customRosterTopics stripped from generic patch (upsert fallback)"
        );
      }
      const liveStripFb = stripCustomLiveTierListsFromGenericPatch(safePayload);
      safePayload = liveStripFb.safePayload;
      if (liveStripFb.stripped) {
        console.warn(
          "REVEAL FEATURE-TIERNIGHT-04C: customLiveTierLists stripped from generic patch (upsert fallback)"
        );
      }
      markMutable?.();
      freshRow = await upsertSessionPreservingRosterTopics({
        lobbyId,
        gameId: gameId || cachedSession?.game_id || "consensus",
        screen: screen || cachedSession?.screen || "game-select",
        hostId,
        state: {
          ...(cachedRow?.state || cachedSession?.state || {}),
          ...eveningStateToRemote(),
          ...safePayload,
        },
      });
    } else {
      throw new Error(
        "Session de jeu introuvable. Demande à l'hôte de lancer la soirée depuis le lobby."
      );
    }
  }

  if (freshRow) {
    cachedRow = freshRow;
    lastSessionSig = sessionSignature(freshRow);
  }

  // Points de soirée de l'hôte : reprendre d'abord ceux ajoutés par le serveur
  // (au maximum), puis recalculer ce qu'on envoie, pour ne pas les effacer.
  if ((withEveningScores || scoresOnly) && freshRow?.state) {
    absorbServerEveningScores(freshRow.state);
    mergePayload = { ...stateMerge, ...eveningStateToRemote() };
  }

  if (isLateGamePatchAfterPostGame(freshRow, mergePayload, screen)) {
    applyRemoteSession(freshRow);
    return freshRow;
  }

  if (isStaleTierNightEndPatch(freshRow, mergePayload, screen)) {
    applyRemoteSession(freshRow);
    return freshRow;
  }

  const current = freshRow?.state || cachedRow?.state || {};
  // FEATURE-TIERNIGHT-02 / 04C - strip collections multi-auteur, pas merge.
  let { safePayload: safeMergePayload, stripped: strippedRoster } =
    stripCustomRosterTopicsFromGenericPatch(mergePayload);
  if (strippedRoster) {
    console.warn(
      "REVEAL FEATURE-TIERNIGHT-02: customRosterTopics stripped from generic patchGameState"
    );
  }
  const liveStripPatch = stripCustomLiveTierListsFromGenericPatch(safeMergePayload);
  safeMergePayload = liveStripPatch.safePayload;
  if (liveStripPatch.stripped) {
    console.warn(
      "REVEAL FEATURE-TIERNIGHT-04C: customLiveTierLists stripped from generic patchGameState"
    );
  }
  let nextState = { ...current, ...safeMergePayload };
  if (mergePayload.hotTake) {
    const curHt = current.hotTake;
    const incHt = mergePayload.hotTake;
    const me = getLocalDisplayName();
    nextState.hotTake = curHt
      ? mergeHotTakePatchState(curHt, incHt, me, {
          mergeReadyUid: mergeRemoteReadyUid,
          mergeVotes: mergeRemoteHotTakeVotesUid,
        })
      : incHt;
    if (curHt && incHt && nextState.hotTake) {
      const newHtVote = isNewHotTakeVoteRoundUid(curHt, incHt);
      nextState.hotTake.takeScored = mergeRoundFlag(
        curHt.takeScored,
        incHt.takeScored,
        newHtVote
      );
      // AUDIT-001 — omit ≠ clear ; `{}` explicite = clear autoritatif.
      nextState.hotTake.matchScores = mergeMatchScoresPatchUid(
        curHt.matchScores || {},
        incHt.matchScores,
        { keyPresent: Object.prototype.hasOwnProperty.call(incHt, "matchScores") }
      );
      if (incHt.lastRound != null) {
        nextState.hotTake.lastRound = incHt.lastRound;
      }
    }
  }
  if (mergePayload.speedVote) {
    const curSv = current.speedVote;
    const incSv = mergePayload.speedVote;
    const newSvVote = curSv && incSv ? isNewSpeedVoteVoteRoundUid(curSv, incSv) : false;
    nextState.speedVote = curSv
      ? {
          ...mergeSpeedVotePatchState(curSv, incSv, {
            mergeReadyUid: mergeRemoteReadyUid,
            mergeVotes: mergeRemoteSpeedVoteVotesUid,
          }),
          roundScored: mergeRoundFlag(curSv.roundScored, incSv.roundScored, newSvVote),
        }
      : incSv;
    if (curSv && incSv && nextState.speedVote) {
      nextState.speedVote.matchScores = mergeMatchScoresPatchUid(
        curSv.matchScores || {},
        incSv.matchScores,
        { keyPresent: Object.prototype.hasOwnProperty.call(incSv, "matchScores") }
      );
    }
  }
  if (mergePayload.drawIt) {
    const curDi = current.drawIt;
    const incDi = mergePayload.drawIt;
    nextState.drawIt = curDi
      ? mergeDrawItPatchState(curDi, incDi, {
          mergeReadyUid: mergeRemoteReadyUid,
        })
      : incDi;
  }
  if (mergePayload.holdUp) {
    nextState.holdUp = mergePartyGamePatchState(current.holdUp, mergePayload.holdUp, {
      mergeReadyUid: mergeRemoteReadyUid,
    });
  }
  if (mergePayload.bunker) {
    nextState.bunker = mergePartyGamePatchState(current.bunker, mergePayload.bunker, {
      mergeReadyUid: mergeRemoteReadyUid,
    });
  }
  if (mergePayload.tierNightLive) {
    const curTl = current.tierNightLive;
    const incTl = mergePayload.tierNightLive;
    nextState.tierNightLive = curTl
      ? mergeSpeedVotePatchState(curTl, incTl, {
          mergeReadyUid: mergeRemoteReadyUid,
          mergeVotes: mergeRemoteTierNightLiveVotesUid,
        })
      : incTl;
  }
  if (mergePayload.clutch) {
    const curRz = current.clutch;
    const incRz = mergePayload.clutch;
    const newRzRound = curRz && incRz ? isNewClutchRoundUid(curRz, incRz) : false;
    nextState.clutch = curRz
      ? {
          ...mergeClutchPatchState(curRz, incRz, {
            mergeReadyUid: mergeRemoteReadyUid,
            mergeTaps: mergeRemoteClutchTapsUid,
          }),
          roundScored: mergeRoundFlag(curRz.roundScored, incRz.roundScored, newRzRound),
        }
      : incRz;
    if (curRz && incRz && nextState.clutch) {
      nextState.clutch.matchScores = mergeMatchScoresPatchUid(
        curRz.matchScores || {},
        incRz.matchScores,
        { keyPresent: Object.prototype.hasOwnProperty.call(incRz, "matchScores") }
      );
      if (incRz.lastRound != null) {
        nextState.clutch.lastRound = incRz.lastRound;
      }
    }
  }
  if (mergePayload.wrongAnswer) {
    const curWa = current.wrongAnswer;
    const incWa = mergePayload.wrongAnswer;
    const newWaRound = curWa && incWa ? isNewWrongAnswerRoundUid(curWa, incWa) : false;
    nextState.wrongAnswer = curWa
      ? {
          ...mergeWrongAnswerPatchState(curWa, incWa, {
            mergeReadyUid: mergeRemoteReadyUid,
            mergeAnswers: mergeRemoteWrongAnswerAnswersUid,
            mergeVotes: mergeRemoteWrongAnswerVotesUid,
            newRound: newWaRound,
          }),
          roundScored: mergeRoundFlag(curWa.roundScored, incWa.roundScored, newWaRound),
        }
      : incWa;
    if (curWa && incWa && nextState.wrongAnswer) {
      nextState.wrongAnswer.matchScores = mergeMatchScoresPatchUid(
        curWa.matchScores || {},
        incWa.matchScores,
        { keyPresent: Object.prototype.hasOwnProperty.call(incWa, "matchScores") }
      );
      if (newWaRound) {
        nextState.wrongAnswer.lastRound = incWa.lastRound ?? null;
      } else if (incWa.lastRound != null) {
        nextState.wrongAnswer.lastRound = incWa.lastRound;
      }
    }
  }
  if (mergePayload.traitre) {
    const curTr = current.traitre;
    const incTr = sanitizeTraitreMergeInc(curTr, mergePayload.traitre);
    const newTrVote = curTr && incTr ? isNewTraitreVoteRoundUid(curTr, incTr) : false;
    const newTrGame = curTr && incTr ? isNewTraitreGame(curTr, incTr) : false;
    nextState.traitre = curTr
      ? mergeTraitrePatchState(curTr, incTr, {
          mergeReadyUid: mergeRemoteReadyUid,
          mergeVotes: mergeRemoteTraitreVotesUid,
          newVoteRound: newTrVote,
          newGame: newTrGame,
        })
      : incTr;
  }
  if (mergePayload.trivia) {
    const curTrivia = current.trivia;
    const incTrivia = mergePayload.trivia;
    const newTriviaQ = curTrivia && incTrivia ? isNewTriviaQuestionRoundUid(curTrivia, incTrivia) : false;
    nextState.trivia = curTrivia
      ? {
          ...mergeTriviaPatchState(curTrivia, incTrivia, {
            mergeReadyUid: mergeRemoteReadyUid,
            mergeAnswers: mergeRemoteTriviaAnswersUid,
            newQuestionRound: newTriviaQ,
          }),
          matchScores: { ...(curTrivia.matchScores || {}), ...(incTrivia.matchScores || {}) },
          questionScored: mergeRoundFlag(
            curTrivia.questionScored,
            incTrivia.questionScored,
            newTriviaQ
          ),
          podiumApplied: mergeRoundFlag(
            curTrivia.podiumApplied,
            incTrivia.podiumApplied,
            newTriviaQ
          ),
        }
      : incTrivia;
  }
  if (mergePayload.truthMeter) {
    const curTm = current.truthMeter;
    const incTm = mergePayload.truthMeter;
    const newTmVote = curTm && incTm ? isNewTruthMeterVoteRound(curTm, incTm) : false;
    const newTmRound = curTm && incTm ? isNewTruthMeterRound(curTm, incTm) : false;
    nextState.truthMeter = curTm
      ? {
          ...mergeTruthMeterPatchState(curTm, incTm, {
            mergeReadyUid: mergeRemoteReadyUid,
            mergeVotes: mergeRemoteTruthMeterVotesUid,
            newRound: newTmVote || newTmRound,
          }),
          roundScored: mergeRoundFlag(curTm.roundScored, incTm.roundScored, newTmVote),
          matchScores: mergeRemoteMatchScoresUid(curTm.matchScores || {}, incTm.matchScores || {}),
          lastRound: incTm.lastRound != null ? incTm.lastRound : curTm.lastRound,
        }
      : incTm;
  }
  if (mergePayload.consensus) {
    const curConsensus = current.consensus;
    const incConsensus = mergePayload.consensus;
    const newConsensusQ =
      curConsensus && incConsensus
        ? isNewConsensusQuestionRoundUid(curConsensus, incConsensus)
        : false;
    nextState.consensus = curConsensus
      ? {
          ...mergeConsensusPatchState(curConsensus, incConsensus, {
            mergeReadyUid: mergeRemoteReadyUid,
            mergeAnswers: mergeRemoteConsensusAnswersUid,
            newQuestionRound: newConsensusQ,
          }),
          matchScores: scoresFromRemote({
            ...(curConsensus.matchScores || {}),
            ...(incConsensus.matchScores || {}),
          }),
          roundScored: mergeRoundFlag(
            curConsensus.roundScored,
            incConsensus.roundScored,
            newConsensusQ
          ),
          lastRound: newConsensusQ
            ? incConsensus.lastRound ?? null
            : normalizeConsensusLastRoundRemote(
                incConsensus.lastRound ?? curConsensus.lastRound
              ),
          podiumApplied: mergeRoundFlag(
            curConsensus.podiumApplied,
            incConsensus.podiumApplied,
            newConsensusQ
          ),
        }
      : incConsensus;
  }
  if (mergePayload.dilemma) {
    const curDm = current.dilemma;
    const incDm = mergePayload.dilemma;
    const me = getLocalDisplayName();
    nextState.dilemma = curDm
      ? mergeDilemmaPatchState(curDm, incDm, me, {
          mergeReadyUid: mergeRemoteReadyUid,
          mergeVotes: mergeRemoteDilemmaVotes,
        })
      : incDm;
    if (curDm && incDm && nextState.dilemma) {
      const newDmVote = isNewDilemmaVoteRoundUid(curDm, incDm);
      nextState.dilemma.roundScored = mergeRoundFlag(
        curDm.roundScored,
        incDm.roundScored,
        newDmVote
      );
      nextState.dilemma.matchScores = mergeMatchScoresPatchUid(
        curDm.matchScores || {},
        incDm.matchScores,
        { keyPresent: Object.prototype.hasOwnProperty.call(incDm, "matchScores") }
      );
      if (incDm.lastRound != null) {
        nextState.dilemma.lastRound = incDm.lastRound;
      }
    }
  }
  if (mergePayload.tierNight) {
    const { tierNight: mergedTn, decision } = mergeTierNightRemoteBlob(
      current.tierNight,
      mergePayload.tierNight,
      { source: "patch" }
    );
    if (mergedTn.__seriesMergeDiagnostic) {
      console.warn(
        "REVEAL FEATURE-TIERNIGHT-SERIES-02: series merge diagnostic",
        mergedTn.__seriesMergeDiagnostic
      );
      delete mergedTn.__seriesMergeDiagnostic;
    }
    if (
      decision?.action === "keep_local_reject_remote" ||
      decision?.action === "reject_invalid"
    ) {
      console.warn(
        "REVEAL FEATURE-TIERNIGHT-SERIES-02: remote series rejected",
        decision.diagnostic || decision.action
      );
    }
    nextState.tierNight = mergedTn;
  }
  if (mergePayload.tierNightPrep) {
    const curPrep = current.tierNightPrep || {};
    const incPrep = mergePayload.tierNightPrep;
    nextState.tierNightPrep = mergeTierNightPrepRemoteState(curPrep, incPrep);
  }
  if (mergePayload.tierNightLivePrep) {
    const curPrep = current.tierNightLivePrep || {};
    const incPrep = mergePayload.tierNightLivePrep;
    nextState.tierNightLivePrep = mergeTierNightPrepRemoteState(curPrep, incPrep);
  }
  if (
    Array.isArray(mergePayload.consumedCustomRosterTopicIds) ||
    mergePayload.consumedCustomRosterTopicIds === null
  ) {
    // null n’est pas un clear autorisé ici — union monotone seulement si array
    if (Array.isArray(mergePayload.consumedCustomRosterTopicIds)) {
      nextState.consumedCustomRosterTopicIds = mergeConsumedCustomRosterTopicIdsForHydrate(
        current.consumedCustomRosterTopicIds,
        mergePayload.consumedCustomRosterTopicIds
      );
    }
  }
  if (mergePayload.guessLie) {
    const curGl = current.guessLie;
    const incGl = mergePayload.guessLie;
    if (curGl && incGl && isSubmissionsOnlyGamePatch(incGl)) {
      nextState.guessLie = {
        ...curGl,
        submissions: { ...(curGl.submissions || {}), ...(incGl.submissions || {}) },
      };
    } else {
    const newGlRound = curGl && incGl ? isNewGuessLieVoteRound(curGl, incGl) : false;
    let mergedSubmissions = curGl?.submissions;
    if (incGl?.submissions !== undefined) {
      if (shouldApplyGuessLieLobbyReset(curGl, incGl)) {
        mergedSubmissions = {};
      } else if (Object.keys(incGl.submissions || {}).length > 0) {
        mergedSubmissions = { ...(curGl.submissions || {}), ...(incGl.submissions || {}) };
      }
    }
    const glLobbyReset = shouldApplyGuessLieLobbyReset(curGl, incGl);
    nextState.guessLie = curGl
      ? {
          ...curGl,
          ...incGl,
          submissions: mergedSubmissions,
          phase: newGlRound
            ? (incGl.phase ?? curGl.phase)
            : mergeForwardGamePhase(curGl.phase, incGl.phase),
          votes: mergeRemoteGuessLieVotes(curGl, incGl),
          roundScored: mergeRoundFlag(curGl.roundScored, incGl.roundScored, newGlRound),
          statsRecordedRoundIdx: mergeMaxIndex(
            curGl.statsRecordedRoundIdx,
            incGl.statsRecordedRoundIdx
          ),
          lobbyComplete: mergeGuessLieLobbyComplete(curGl, incGl, { lobbyReset: glLobbyReset }),
        }
      : incGl;
    }
  }
  if (mergePayload.chatRoulette) {
    const incCr = mergePayload.chatRoulette;
    if (isChatRoulettePhaseResultPatch(incCr)) {
      nextState.chatRoulette = mergeChatRoulettePhaseResultPatch(
        current.chatRoulette,
        incCr
      );
    } else {
      nextState.chatRoulette = incCr;
    }
  }
  const patch = { state: nextState };
  if (screen) patch.screen = screen;
  if (gameId) patch.game_id = gameId;

  // Anti-boucle d'écritures : si ce patch n'apporte AUCUN changement par rapport à la
  // ligne serveur qu'on vient de relire (même state + même screen/game_id), on n'écrit
  // pas. C'est le coupe-circuit central qui neutralise tout ping-pong (ex. deux hôtes
  // après un transfert qui réagissent mutuellement à des sessions identiques, ou un
  // listener qui relance un reveal déjà acté). Les vraies transitions changent toujours
  // l'état (phase, votes, scores, voteEndsAt…) et passent donc normalement.
  if (freshRow) {
    const sameState = JSON.stringify(nextState) === JSON.stringify(freshRow.state || {});
    const sameScreen = (screen || freshRow.screen) === freshRow.screen;
    const sameGameId = (gameId || freshRow.game_id) === freshRow.game_id;
    if (sameState && sameScreen && sameGameId) {
      // Pas d'écriture, mais on resynchronise l'état local sur la ligne serveur (utile
      // si ce client était en retard). applyRemoteSession sort tôt via `sigUnchanged`,
      // donc aucune cascade `notify` → pas de réentrée.
      applyRemoteSession(freshRow);
      if (screen) handleSessionRoute(freshRow);
      return freshRow;
    }
  }

  if (conditionalUpdatedAt) {
    const remote = freshRow?.state?.consensus;
    const baseline = {
      lobbyStarted: true,
      questionIdx: baselineQuestionIdx,
      phase: baselinePhase || "reveal",
    };
    const token = freshRow?.updated_at;
    if (typeof token !== "string" || token.length === 0) {
      return { applied: false, reason: "missing-token", row: null };
    }
    if (remote && isConsensusRoundAhead(baseline, remote)) {
      applyRemoteSession(freshRow);
      if (screen) handleSessionRoute(freshRow);
      return { adopted: true, applied: false, row: freshRow };
    }
    if (
      !remote ||
      remote.lobbyStarted !== true ||
      remote.questionIdx !== baselineQuestionIdx ||
      remote.phase !== baseline.phase
    ) {
      applyRemoteSession(freshRow);
      if (screen) handleSessionRoute(freshRow);
      return { applied: false, reason: "not-baseline", row: freshRow };
    }
    markMutable?.();
    const returned = await updateGameSession(lobbyId, patch, {
      expectedUpdatedAt: token,
      returnState: true,
    });
    if (!returned?.state || typeof returned.state !== "object") {
      return { applied: false, reason: "not-applied", row: null };
    }
    applyRemoteSession(returned);
    if (screen) handleSessionRoute(returned);
    return { applied: true, row: returned };
  }

  markMutable?.();
  let row = await updateGameSession(lobbyId, patch);
  // L'update ne renvoie plus `state` : on le rattache localement (on vient de l'écrire).
  if (row) {
    row = { ...row, state: nextState };
  } else {
    row = await fetchGameSessionByLobby(lobbyId);
  }
  if (!row) {
    throw new Error("Impossible de synchroniser la partie (session introuvable).");
  }
  applyRemoteSession(row);
  if (screen) handleSessionRoute(row);
  return row;
}

export async function endGameSession() {
  if (!isGameSyncActive()) return;
  const lobbyId = getState().lobby.id;
  try {
    await withPatchTimeout(
      deleteGameSession(lobbyId),
      DEFAULT_SYNC_PATCH_TIMEOUT_MS,
      "Fermeture de partie trop longue."
    );
  } catch (err) {
    // Timeout / réseau : succès serveur possible (DELETE 0-row = OK).
    const row = await fetchGameSessionByLobby(lobbyId);
    if (row) throw err;
  }
  cachedRow = null;
  lastSessionSig = "";
  lastSessionUpdatedAt = "";
  // Retour au menu des jeux : la soirée continue (statut "playing"), donc on NE repasse PAS
  // le lobby en "waiting" (ce qui réinitialiserait les "prêt" et renverrait les invités sur
  // l'écran d'attente). On garde l'évènement actif via setLobbyBetweenGames.
  const { setLobbyBetweenGames } = await import("./lobby.js");
  await setLobbyBetweenGames();
  notify(null);
}

/** Fin de partie : écran résultats pour tout le lobby (upsert, pas delete+update). */
function deactivatePlayFlagsInSessionState(state = {}) {
  const st = { ...state };
  const lobbyStartedGames = [
    "hotTake",
    "speedVote",
    "clutch",
    "wrongAnswer",
    "traitre",
    "trivia",
    "truthMeter",
    "consensus",
    "dilemma",
    "tierNight",
    "tierNightLive",
    "drawIt",
    "holdUp",
    "bunker",
  ];
  lobbyStartedGames.forEach((key) => {
    if (st[key] && typeof st[key] === "object") {
      // Invalide les prêts prep de la partie terminée (évite stale local / F5 après Recommencer).
      const next = { ...st[key], lobbyStarted: false, ready: {} };
      if (key === "drawIt") next.customWords = [];
      st[key] = next;
    }
  });
  if (st.guessLie && typeof st.guessLie === "object") {
    st.guessLie = { ...st.guessLie, lobbyComplete: false, phase: "idle" };
  }
  if (st.tierNight && typeof st.tierNight === "object") {
    st.tierNight = { ...st.tierNight, lobbyStarted: false, finished: true };
  }
  return st;
}

export async function completeGameSession({ gameId = "menu", screen = "results", state = {} } = {}) {
  if (!isGameSyncActive()) return null;
  const lobbyId = getState().lobby.id;
  const actorId = getSupabaseUserId();
  if (!actorId) return null;

  // ARCH-03 / I-08 : acting host → RPC dédiée (pas d'upsert / pas de scores client)
  if (!isLobbyHost()) {
    if (!canActAsHost()) return null;
    const { rpcCompleteGameSessionAsActor } = await import("./gameSessionRpc.js");
    // Allowlist SQL historique : results|leaderboard|game-select.
    // tiernight-end (BUG-TIERNIGHT-SERIES-QA-01) : tenter d’abord ; fallback results + route force.
    const actorScreens = new Set(["results", "leaderboard", "game-select", "tiernight-end"]);
    let rpcScreen = actorScreens.has(screen) ? screen : "results";
    let row;
    try {
      row = await rpcCompleteGameSessionAsActor({ lobbyId, screen: rpcScreen });
    } catch (err) {
      if (rpcScreen === "tiernight-end") {
        row = await rpcCompleteGameSessionAsActor({ lobbyId, screen: "results" });
        rpcScreen = "results";
      } else {
        throw err;
      }
    }
    let full = row;
    if (!row?.state) {
      full = (await fetchGameSessionByLobby(lobbyId)) || row;
    }
    applyRemoteSession(full);
    try {
      const { clearRemoteDrawItCustomWords } = await import("./drawItCustomWords.js");
      await clearRemoteDrawItCustomWords();
    } catch {
      /* SQL 10 optionnelle */
    }
    const routeScreen =
      screen === "tiernight-end" ||
      full?.state?.tierNight?.series?.phase === "series_end"
        ? "tiernight-end"
        : rpcScreen;
    routeToSessionScreen(routeScreen, { force: true });
    return full;
  }

  const hostId = getState().lobby?.hostId || actorId;

  const { setLobbyBetweenGames } = await import("./lobby.js");
  await setLobbyBetweenGames();

  // Sur un écran post-partie, on écrit game_id = "menu" : sinon le game_id du jeu
  // terminé reste en base et le routage le réinterprète en prépa (renvoi des invités
  // vers la prépa au lieu des résultats). Robuste face à l'ordre d'arrivée des sync
  // lobby/session, contrairement à une inférence basée sur le gameId du lobby.
  const sessionGameId = POST_GAME_SCREENS.has(screen) ? "menu" : gameId;
  // Toute la partie est réécrite avec les points de ce téléphone : relire d'abord
  // la partie du serveur et reprendre les points qu'il a ajoutés entre-temps.
  const serverRow = await fetchServerRowForEveningWrite(lobbyId);
  const priorState = serverRow?.state || cachedRow?.state || {};
  try {
    const { clearRemoteDrawItCustomWords } = await import("./drawItCustomWords.js");
    await clearRemoteDrawItCustomWords();
  } catch {
    /* SQL 10 optionnelle */
  }
  const sessionState = deactivatePlayFlagsInSessionState({
    ...priorState,
    ...eveningStateToRemote(),
    ...(state || {}),
    customRosterTopics: getState().customRosterTopics || [],
    customLiveTierLists: getState().customLiveTierLists || [],
  });

  const row = await upsertSessionPreservingRosterTopics({
    lobbyId,
    gameId: sessionGameId,
    screen,
    hostId,
    state: sessionState,
  });
  applyRemoteSession(row);
  routeToSessionScreen(screen, { force: true });
  return row;
}

function resetLocalGamePrepState() {
  resetGameSessionsOnly();
}

function isSessionCacheEmpty() {
  return cachedRow == null && lastSessionSig === "" && lastSessionUpdatedAt === "";
}

/** Vide le cache session multijoueur (après quit lobby). */
export function clearCachedGameSession() {
  if (isSessionCacheEmpty()) return;
  cachedRow = null;
  lastSessionSig = "";
  lastSessionUpdatedAt = "";
  notify(null);
}

/**
 * ARCH-10 - invalidation précoce du cache session MP du lobby courant.
 * Idempotent : ne stoppe pas sync, ne touche pas membership ni navigation.
 */
export function invalidateCurrentLobbySessionCache() {
  clearCachedGameSession();
}

/** Invalide le cache s'il appartient à un autre lobby (frontière ou hydrate confirmée). */
export function clearCachedGameSessionUnlessForLobby(lobbyId) {
  if (shouldClearCachedSessionForLobbyBoundary(cachedRow, lobbyId)) {
    clearCachedGameSession();
  }
}

/** Tests uniquement - injecte une ligne cache sans passer par applyRemoteSession. */
export function __setCachedGameSessionRowForTests(row) {
  cachedRow = row;
}

/** Tests uniquement - ce que l'hôte enverrait comme points et stats de soirée. */
export function __testEveningStateToRemote() {
  return eveningStateToRemote();
}

/** Tests uniquement - remet le cache session à zéro. */
export function __resetCachedGameSessionForTests() {
  clearCachedGameSession();
}

export function isOnPostGameScreen(screen = getCurrentScreen()) {
  return POST_GAME_SCREENS.has(screen);
}

/** Stoppe un ancien listener de jeu quand la session distante est déjà en post-partie. */
export function stopGameSessionListenerOnPostGame(
  row = getCachedGameSession(),
  { cleanup } = {}
) {
  const screen = row?.screen || null;
  if (!isOnPostGameScreen(screen)) return false;
  if (typeof cleanup === "function") cleanup();
  routeToSessionScreen(screen, { force: true });
  return true;
}

/**
 * Filet après `completeGameSession` côté hôte : si l'on est encore sur l'écran du
 * jeu, on rejoint l'écran post-partie localement.
 *
 * Couvre deux cas silencieux : `completeGameSession` qui renvoie `null` (sync ou
 * identité pas prête) et un `routeToSessionScreen` ignoré parce qu'un autre
 * routage était en cours (verrou `routing`) - l'écho de session, déjà en cache,
 * ne reroute alors pas. Sans effet si une navigation a déjà eu lieu (`from` ≠
 * écran courant), pour ne jamais écraser un choix de l'utilisateur.
 *
 * @param {string} screen écran post-partie visé (ex. "results")
 * @param {{ from: string, gameId?: string|null }} opts `from` = écran du jeu
 * @returns {boolean} true si la navigation de secours a eu lieu
 */
export function ensurePostGameScreen(screen = "results", { from, gameId = null } = {}) {
  const target = postGameFallbackTarget(screen, {
    from,
    current: getCurrentScreen(),
    postGameScreens: POST_GAME_SCREENS,
  });
  if (!target) return false;
  console.warn("[MP-RT] post-game route fallback", {
    event: "post_game_route_fallback",
    gameId,
    from,
    target,
  });
  navigate(target, { navStack: navStackFor(target) });
  return true;
}

/** Retour au menu jeux (hôte : ferme la session ; invité : navigation locale). */
export async function returnToGameSelect({ shouldContinue = null } = {}) {
  const canContinue = () => typeof shouldContinue !== "function" || shouldContinue();
  if (!isGameSyncActive()) return false;

  // Clear distant host-only avant delete (évite revive post-session fantôme).
  if (isLobbyHost()) {
    const { clearTierNightCustomRosterTopicsAtExitBoundary } = await import(
      "./tierNightCustomRosterClear.js"
    );
    const cleared = await clearTierNightCustomRosterTopicsAtExitBoundary({
      reopen: false,
      shouldContinue,
    });
    if (
      cleared &&
      cleared.ok === false &&
      !cleared.stale &&
      cleared.code !== "SESSION_ABSENT" &&
      cleared.code !== "SESSION_ABSENT_CANNOT_REOPEN"
    ) {
      // Ne bloque pas la sortie menu si session déjà absente ; sinon surface l’échec.
      if (cleared.code !== "NO_LOBBY") {
        console.warn("REVEAL clear customRosterTopics failed before returnToGameSelect", cleared);
      }
    }
  } else {
    const { clearCustomRosterTopicsLocal } = await import("./customRosterTopicSession.js");
    clearCustomRosterTopicsLocal();
  }

  if (isLobbyHost()) {
    await endGameSession();
    // Delete déjà commit : reset local même si le mount est stale (évite série fantôme).
    resetLocalGamePrepState();
    if (!canContinue()) return true;
    routeToSessionScreen("game-select", { force: true });
    return true;
  }

  resetLocalGamePrepState();
  suppressSessionRoute(
    120000,
    getEffectiveSessionScreen(getCachedGameSession()) || getCurrentScreen()
  );
  if (!canContinue()) return false;
  navigate("game-select", { navStack: ["home", "lobby", "game-select"] });
  return true;
}

/** Quitter la préparation d’un jeu (retour au menu jeux) - multijoueur. */
export async function leaveGameSetup() {
  if (!isGameSyncActive() || !isLobbyHost()) return false;
  return returnToGameSelect();
}

export async function syncHotTakeSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().hotTakeGame, ...extra };
  saveStatePatch({ hotTakeGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ hotTake: hotTakeToRemote(session) }, patchOpts);
  return session;
}

export async function syncSpeedVoteSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().speedVoteGame, ...extra };
  saveStatePatch({ speedVoteGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ speedVote: speedVoteToRemote(session) }, patchOpts);
  return session;
}

export async function syncDrawItSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().drawItGame, ...extra };
  saveStatePatch({ drawItGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ drawIt: drawItToRemote(session) }, patchOpts);
  return session;
}

/** Prépa uniquement (ready / manches) : en partie, seules les RPC écrivent. */
export async function syncHoldUpSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().holdUpGame, ...extra };
  saveStatePatch({ holdUpGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ holdUp: holdUpToRemote(session) }, patchOpts);
  return session;
}

/** Prépa uniquement (ready / manches) : en partie, seules les RPC écrivent. */
export async function syncBunkerSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().bunkerGame, ...extra };
  saveStatePatch({ bunkerGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ bunker: bunkerToRemote(session) }, patchOpts);
  return session;
}

export async function syncClutchSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().clutchGame, ...extra };
  saveStatePatch({ clutchGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ clutch: clutchToRemote(session) }, patchOpts);
  return session;
}

export async function syncWrongAnswerSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().wrongAnswerGame, ...extra };
  saveStatePatch({ wrongAnswerGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ wrongAnswer: wrongAnswerToRemote(session) }, patchOpts);
  return session;
}

export async function syncTraitreSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().traitreGame, ...extra };
  saveStatePatch({ traitreGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ traitre: traitreToRemote(session) }, patchOpts);
  return session;
}

export async function syncTriviaSession(extra = {}, patchOpts = {}) {
  if (patchOpts.inGameTransition) {
    throw new Error(
      "syncTriviaSession réservé à la préparation ; utiliser commitTriviaPlay en partie."
    );
  }
  const session = { ...getState().triviaGame, ...extra };
  saveStatePatch({ triviaGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ trivia: triviaToRemote(session) }, patchOpts);
  return session;
}

export async function syncTruthMeterSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().truthMeterGame, ...extra };
  saveStatePatch({ truthMeterGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ truthMeter: truthMeterToRemote(session) }, patchOpts);
  return session;
}

export async function syncConsensusSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().consensusGame, ...extra };
  saveStatePatch({ consensusGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ consensus: consensusToRemote(session) }, patchOpts);
  return session;
}

export async function syncDilemmaSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().dilemmaGame, ...extra };
  saveStatePatch({ dilemmaGame: session });
  if (!isGameSyncActive()) return session;
  await patchGameState({ dilemma: dilemmaToRemote(session) }, patchOpts);
  return session;
}

export async function commitGuessLieSubmission(playerName, payload) {
  const gl = { ...getState().guessLie };
  gl.submissions = { ...(gl.submissions || {}), [playerName]: payload };
  saveStatePatch({ guessLie: gl });
  if (!isGameSyncActive()) return gl;
  const uid = requirePlayerUid(playerName);
  const { patchGameStateWithFeedback } = await import("./patchGameStateFeedback.js");
  await patchGameStateWithFeedback(
    { guessLie: { submissions: { [uid]: payload } } },
    { gameId: "guesslie", screen: "guesslie-menu" }
  );
  return gl;
}

export async function syncGuessLieSession(extra = {}, patchOpts = {}) {
  const gl = { ...getState().guessLie, ...extra };
  saveStatePatch({ guessLie: gl });
  if (!isGameSyncActive()) return gl;
  await patchGameState({ guessLie: guessLieToRemote(gl) }, patchOpts);
  return gl;
}

/**
 * Commit play Guess The Lie (reveal / manche suivante).
 * - Hôte réel : patchGameState (UPDATE direct), evening scores OK si demandé.
 * - Acting host : apply_acting_host_play via patchGameStateAsNonHost ; pas de save avant RPC.
 * - Invité : no-op (pas de fantôme local).
 */
export async function commitGuessLiePlay(patch, { screen, withEveningScores = false } = {}) {
  const plan = planGuessLiePlayWrite({
    isSyncActive: isGameSyncActive(),
    isRealHost: isLobbyHost(),
    canAct: canActAsHost(),
    withEveningScores,
  });
  const screenOut = screen || "guesslie";

  if (plan.channel === "local") {
    const gl = { ...getState().guessLie, ...patch };
    saveStatePatch({ guessLie: gl });
    return gl;
  }

  if (plan.channel === "noop") {
    return getState().guessLie;
  }

  if (plan.channel === "patchGameState") {
    // Comportement hôte réel conservé (save local puis sync)
    const gl = { ...getState().guessLie, ...patch };
    saveStatePatch({ guessLie: gl });
    await patchGameState(
      { guessLie: pickRemotePlayFields(guessLieToRemote(gl), patch) },
      {
        screen: screenOut,
        gameId: "guesslie",
        withEveningScores: plan.withEveningScores,
      }
    );
    return getState().guessLie;
  }

  // actingRpc - miroir commitHostGamePlay : pas de saveLocal avant confirmation
  const session = { ...getState().guessLie, ...patch };
  const playPatch = buildGuessLieActingPlayFields(guessLieToRemote(session), patch);
  const keyCheck = validateActingHostPlayPatch(playPatch);
  if (!keyCheck.ok) {
    throw new Error(`Champ play Guess Lie non autorisé pour acting host: ${keyCheck.key}`);
  }

  try {
    const { patchGameStateWithFeedback } = await import("./patchGameStateFeedback.js");
    await patchGameStateWithFeedback(
      { guessLie: playPatch },
      {
        screen: screenOut,
        gameId: "guesslie",
        withEveningScores: false,
      }
    );
  } catch (err) {
    // prev intact - aucun saveStatePatch avant succès
    throw err;
  }

  // applyRemoteSession a synchronisé ; clés local-only (hors whitelist RPC)
  if (patch.statsRecordedRoundIdx != null) {
    saveStatePatch({
      guessLie: {
        ...getState().guessLie,
        statsRecordedRoundIdx: patch.statsRecordedRoundIdx,
      },
    });
  }
  return getState().guessLie;
}

export async function syncTierNightSession(payload) {
  if (payload.topicId != null) saveStatePatch({ tierNightTopicId: payload.topicId });
  if (payload.mode != null) saveStatePatch({ tierNightMode: payload.mode });
  if (payload.modifier != null) saveStatePatch({ tierNightModifier: payload.modifier });
  if (payload.game) saveStatePatch({ tierNightGame: payload.game });
  if (!isGameSyncActive()) return;
  const cached = getTierNightRemote() || {};
  const localGame = getState().tierNightGame || {};
  const remote = tierNightToRemote({
    runId: payload.runId ?? localGame.runId ?? cached.runId ?? null,
    topicId: payload.topicId ?? getState().tierNightTopicId,
    mode: payload.mode ?? getState().tierNightMode,
    modifier: payload.modifier ?? getState().tierNightModifier,
    game: payload.game ?? localGame,
    placements: payload.placements ?? cached.placements,
    finished: payload.finished ?? cached.finished,
    lobbyStarted: payload.lobbyStarted ?? cached.lobbyStarted ?? true,
    items: payload.items ?? cached.items ?? localGame.items ?? null,
    playerRoster:
      payload.playerRoster ?? cached.playerRoster ?? localGame.playerRoster ?? null,
    listName: payload.listName ?? localGame.listName ?? cached.listName ?? "",
    topicEmoji: payload.topicEmoji ?? localGame.topicEmoji ?? cached.topicEmoji ?? "",
    // SERIES-02 : republier la série locale/cache si présente (clé absente → preserve patch).
    series:
      payload.series !== undefined
        ? payload.series
        : localGame.series ?? cached.series ?? undefined,
  });
  await patchGameState({ tierNight: remote }, { screen: payload.screen, gameId: "tiernight" });
}

export function getActiveMemberUserIds() {
  return (getState().lobby?.participants || [])
    .map((p) => p.userId)
    .filter(Boolean);
}

export function allMembersReady(readyMapByUid) {
  const participants = getState().lobby?.participants || [];
  if (!participants.length) return false;
  return participants.every((p) => {
    if (p.userId && readyMapByUid[p.userId]) return true;
    if (p.name && readyMapByUid[p.name]) return true;
    return false;
  });
}

export function getTierNightRemote() {
  return getCachedGameSession()?.state?.tierNight || null;
}

export async function syncTierNightLiveSession(extra = {}, patchOpts = {}) {
  const session = { ...getState().tierNightLiveGame, ...extra };
  saveStatePatch({ tierNightLiveGame: session });
  if (!isGameSyncActive()) return;
  await patchGameState({ tierNightLive: tierNightLiveToRemote(session) }, patchOpts);
}

export function getTierNightLiveRemote() {
  return getCachedGameSession()?.state?.tierNightLive || null;
}

export function getTierNightExpectedMemberUserIds() {
  const remote = getTierNightRemote();
  const roster = remote?.playerRoster;
  if (Array.isArray(roster) && roster.length) {
    return roster.map((r) => r.userId).filter(Boolean);
  }
  const local = getState().tierNightGame?.playerRoster;
  if (Array.isArray(local) && local.length) {
    return local.map((r) => r.userId).filter(Boolean);
  }
  return getActiveMemberUserIds();
}

export function getTierNightLobbyProgress() {
  const remote = getTierNightRemote() || {};
  const finished = remote.finished || {};
  const roster = remote.playerRoster || getState().tierNightGame?.playerRoster;
  if (Array.isArray(roster) && roster.length) {
    return roster.map((r) => {
      const live = getLobbyParticipants().find((p) => p.userId === r.userId);
      return {
        name: r.displayName || live?.name || "Joueur",
        emoji: live?.emoji || "👤",
        color: live?.color || "#64748B",
        userId: r.userId,
        done: Boolean(r.userId && finished[r.userId]),
      };
    });
  }
  return getLobbyParticipants().map((p) => ({
    name: p.name,
    emoji: p.emoji,
    color: p.color,
    userId: p.userId,
    done: Boolean(p.userId && finished[p.userId]),
  }));
}

export function allTierNightMembersFinished(finishedMap) {
  const ids = getTierNightExpectedMemberUserIds();
  if (!ids.length) return false;
  const map = finishedMap ?? getTierNightRemote()?.finished ?? {};
  return ids.every((id) => map[id]);
}

export function countTierNightMembersFinished(finishedMap) {
  const map = finishedMap ?? getTierNightRemote()?.finished ?? {};
  return getTierNightExpectedMemberUserIds().filter((id) => map[id]).length;
}

export function canForceTierNightResults() {
  const finished = countTierNightMembersFinished();
  const total = getTierNightExpectedMemberUserIds().length;
  return finished > 0 && finished < total;
}

function tierNightLocalRecapsComplete(session, list) {
  if (session.recapSynced) return true;
  if (session.topicId !== list.id) return false;
  const recaps = session.recaps || [];
  if (!recaps.length) return false;
  if (recaps[0]?.consensusPoints == null) return false;
  const expected = getActivePlayers().length;
  if (expected > 0 && recaps.length < expected) return false;
  return recaps.some((r) => Object.values(r.placed || {}).flat().length > 0);
}

function tierNightPlacedItemsCount(placements = {}) {
  return Object.values(placements || {}).reduce(
    (sum, placed) => sum + Object.values(placed || {}).flat().length,
    0
  );
}

function tierNightPlacementsByName(placements = {}) {
  const byName = {};
  const participants = getLobbyParticipants();
  participants.forEach((p) => {
    if (placements[p.name]) byName[p.name] = placements[p.name];
    else if (p.userId && placements[p.userId]) byName[p.name] = placements[p.userId];
  });
  Object.entries(placements || {}).forEach(([key, placed]) => {
    if (!placed || byName[key]) return;
    const known = participants.some((p) => p.name === key || p.userId === key);
    if (!known) byName[key] = placed;
  });
  return byName;
}

function buildTierNightRecapFromLiveSession(live, list = null) {
  const liveItems = Array.isArray(live?.deck) ? live.deck : [];
  const livePlacements = tierNightPlacementsByName(live?.placements || {});
  if (!liveItems.length || tierNightPlacedItemsCount(livePlacements) <= 0) return null;
  const built = buildRecapsFromPlacements(
    live.topicId || list?.id || null,
    live.listName || list?.name || "Tier list",
    liveItems,
    livePlacements
  );
  return built.some((r) => Object.values(r.placed || {}).flat().length > 0) ? built : null;
}

export async function ensureTierNightRecapsFromRemote(list) {
  if (isGameSyncActive()) {
    await refreshGameSession();
  }

  const tn = getTierNightRemote();
  if (!tn) return;

  if (tn.recap?.recaps?.length && tierNightRecapHasPlacements(tn.recap)) {
    if (!tierNightRecapBelongsToRun(tn)) return;
    applyTierNightRecapFromRemote(tn.recap);
    return;
  }

  const live = getState().tierNightLiveGame;
  const liveBuilt = buildTierNightRecapFromLiveSession(live, list);
  if (liveBuilt) {
    recordTierNightPlayed();
    return;
  }

  if (!list) return;

  const session = getTierNightSession();
  if (tierNightLocalRecapsComplete(session, list)) {
    return;
  }

  const byName = tierNightPlacementsByName(tn.placements || {});

  const built = buildRecapsFromPlacements(list.id, list.name, list.items, byName);
  if (built.some((r) => Object.values(r.placed || {}).flat().length > 0)) {
    recordTierNightPlayed();
  }
}

/** Hôte : publie le récap Tier Night pour les invités. */
export async function pushTierNightRecapToSession() {
  if (!isGameSyncActive() || !isLobbyHost()) return;
  const recap = tierNightRecapToRemote(getTierNightSession());
  if (!recap) return;
  const tn = getTierNightRemote() || {};
  await patchGameState({ tierNight: { ...tn, recap } });
}

/**
 * Hôte (mode live) : publie le récap, marque la partie live terminée et bascule
 * tout le monde sur l'écran de résultats Tier Night.
 * @param {{ shouldContinue?: () => boolean }} [opts]
 *   ARCH-06 C2 : après le patch, skip navigate si l'appelant ne doit plus produire d'effet local.
 *   Défaut : continuer (comportement historique). Ne bloque pas le patch déjà lancé.
 */
export async function finalizeTierNightLiveToResults({ shouldContinue = null } = {}) {
  if (!isGameSyncActive() || !isLobbyHost()) return false;
  const canContinue = () => typeof shouldContinue !== "function" || shouldContinue();
  let recap = tierNightRecapToRemote(getTierNightSession());
  if (!recap) {
    const liveBuilt = buildTierNightRecapFromLiveSession(getState().tierNightLiveGame);
    if (liveBuilt) {
      recordTierNightPlayed();
      recap = tierNightRecapToRemote(getTierNightSession());
    }
  }
  const tnRemote = getTierNightRemote() || {};
  const row = await patchGameState(
    {
      tierNight: { ...tnRemote, lobbyStarted: false, ...(recap ? { recap } : {}) },
      tierNightLive: finishedTierNightLiveRemote(getState().tierNightLiveGame),
    },
    { screen: "tiernight-end", gameId: "tiernight", withEveningScores: true }
  );
  if (!canContinue()) return false;
  if (getEffectiveSessionScreen(row) !== "tiernight-end") return false;
  navigate("tiernight-end");
  return true;
}

/** Hôte : fin Tier Night - récap + scores + écran en un seul write. */
export async function advanceTierNightToResultsWhenReady(
  list,
  { force = false, shouldContinue = null, isMounted = null } = {}
) {
  if (!isGameSyncActive() || !isLobbyHost()) return false;
  if (!force && !allTierNightMembersFinished()) return false;
  if (force && countTierNightMembersFinished() === 0) return false;

  // shouldContinue préféré (ARCH-06 C2) ; isMounted conservé comme alias de transition.
  const canContinue = () => {
    if (typeof shouldContinue === "function") return shouldContinue();
    if (typeof isMounted === "function") return isMounted();
    return true;
  };

  await ensureTierNightRecapsFromRemote(list);
  if (!canContinue()) return false;
  const recap = tierNightRecapToRemote(getTierNightSession());
  const tnRemote = getTierNightRemote() || {};
  const row = await patchGameState(
    { tierNight: { ...tnRemote, lobbyStarted: false, ...(recap ? { recap } : {}) } },
    { screen: "tiernight-end", gameId: "tiernight", withEveningScores: true }
  );
  if (!canContinue()) return false;
  if (getEffectiveSessionScreen(row) !== "tiernight-end") return false;
  navigate("tiernight-end");
  return true;
}

export function allMembersVoted(votesByUid, options = {}) {
  const { excludeUserId = null } = options;
  const ids = getActiveMemberUserIds().filter((id) => id !== excludeUserId);
  if (!ids.length) return false;
  return ids.every((id) => votesByUid[id] != null && votesByUid[id] !== "");
}

export function initGameSyncFromLobby(row) {
  if (row) applyRemoteSession(row);
}
