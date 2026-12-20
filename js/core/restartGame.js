import {
  catalogTitleForSessionGameId,
} from "./gameCatalogTitle.js";
import { isUnreleasedSessionGame } from "../config/gameRelease.js";
import { getLastGame, getState, saveStatePatch } from "./state.js";
import { clearTraitrePrivateForLobby } from "./traitrePrivate.js";
import { snapshotStatePatch } from "./restartGameRollback.js";
import {
  isGameSyncActive,
  isLobbyHost,
  getCachedGameSession,
  POST_GAME_SCREENS,
  startGameSession,
  hotTakeToRemote,
  traitreToRemote,
  speedVoteToRemote,
  clutchToRemote,
  holdUpToRemote,
  bunkerToRemote,
  wrongAnswerToRemote,
  triviaToRemote,
  truthMeterToRemote,
  consensusToRemote,
  dilemmaToRemote,
  guessLieToRemote,
} from "./gameSync.js";
import { navigate } from "./router.js";
import { defaultTraitrePrepSession } from "./traitreSession.js";
import { TRAITRE_MIN_PLAYERS } from "../../data/traitre.js";
import { requireMinLobbyPlayers } from "./gameLaunchGuard.js";
import { defaultSpeedVotePrepSession } from "./speedVoteSession.js";
import { defaultClutchPrepSession } from "./clutchSession.js";
import { defaultHoldUpPrepSession } from "./holdUpSession.js";
import { defaultBunkerPrepSession } from "./bunkerSession.js";
import {
  isPremiumHostPackError,
  openPremiumGameOffer,
  requirePremiumGameAccess,
} from "./premiumGames.js";
import { defaultDrawItPrepSession, drawItToRemote } from "./drawItSession.js";
import { defaultWrongAnswerPrepSession } from "./wrongAnswerSession.js";
import { defaultTriviaPrepSession } from "./triviaSession.js";
import { defaultTruthMeterPrepSession } from "./truthMeterSession.js";
import {
  consensusLobbyWriteBlocked,
  defaultConsensusPrepSession,
  releaseStaleConsensusWriteMarker,
} from "./consensusSession.js";
import { defaultDilemmaPrepSession } from "./dilemmaSession.js";
import { showAppAlert } from "./dialog.js";
import { escapeHtml } from "./ui.js";
import { createTierNightRunId, finishedTierNightLiveRemote } from "./tierNightConfig.js";
import { buildAuthoritativeTierNightPrepReset } from "./tierNightSeriesPrepContracts.js";
import { createActionLock } from "./actionLock.js";
import {
  CHAT_ROULETTE_STATE_KEY,
  isChatRouletteBlockingLaunch,
  normalizeChatRouletteEvent,
  observeChatRouletteActivity,
  chatRouletteMonotonicNow,
  parseSessionUpdatedAtMs,
} from "./chatRandomGameLogic.js";
import {
  TILE_ID_TO_SESSION_GAME_ID,
} from "./gameCatalogTitle.js";

/** ARCH-06 : exclusivité logique (survit au re-bind des boutons Recommencer). */
const restartLock = createActionLock();

/**
 * Permit ponctuel pour lancer LE jeu tiré par LA roulette active.
 * Forme : `{ rouletteId, tileId }` - nettoyé dans `finally`.
 * Impossible de réutiliser pour un autre jeu / une autre roulette.
 * @type {{ rouletteId: string, tileId: string }|null}
 */
let chatRouletteLaunchPermit = null;

/**
 * @param {{ rouletteId: string, tileId: string }} permit
 * @param {() => Promise<unknown>} fn
 */
export async function runWithChatRouletteLaunchPermit(permit, fn) {
  if (!permit?.rouletteId || !permit?.tileId) {
    throw new Error("Permit roulette invalide.");
  }
  chatRouletteLaunchPermit = {
    rouletteId: String(permit.rouletteId),
    tileId: String(permit.tileId),
  };
  try {
    return await fn();
  } finally {
    chatRouletteLaunchPermit = null;
  }
}

/**
 * Bloque uniquement une roulette **active** (TTL hybride centralisé).
 * Autorise le lancement si un permit cible exactement cette roulette + tile
 * et que `sessionGameId` correspond au tile permis.
 * @param {{ sessionGameId?: string|null }} [opts]
 */
async function assertNoActiveChatRoulette({ sessionGameId = null } = {}) {
  if (!isGameSyncActive()) return true;
  const row = getCachedGameSession();
  const raw = row?.state?.[CHAT_ROULETTE_STATE_KEY];
  const sessionTs = parseSessionUpdatedAtMs(row?.updated_at);
  const mono = chatRouletteMonotonicNow();
  const obs = observeChatRouletteActivity(raw, {
    nowMonotonic: mono,
    sessionUpdatedAtMs: sessionTs,
  });
  const ev = normalizeChatRouletteEvent(raw);
  if (
    !isChatRouletteBlockingLaunch({
      chatRoulette: raw,
      localObservation: obs,
      nowWallClock: Date.now(),
      nowMonotonic: chatRouletteMonotonicNow(),
      sessionUpdatedAtMs: sessionTs,
    })
  ) {
    return true;
  }

  const permit = chatRouletteLaunchPermit;
  if (
    permit &&
    ev &&
    permit.rouletteId === ev.rouletteId &&
    permit.tileId === ev.selectedTileId
  ) {
    const permittedSession = TILE_ID_TO_SESSION_GAME_ID[permit.tileId];
    if (
      permittedSession &&
      (!sessionGameId || sessionGameId === permittedSession)
    ) {
      return true;
    }
  }

  await showAppAlert(
    "Une roulette « Jeu aléatoire » est en cours. Termine-la ou annule-la avant de lancer un autre jeu.",
    { title: "Jeu aléatoire", icon: "🎲" }
  );
  return false;
}

export function getRestartableGameTitle(gameId, fallbackTitle) {
  return (
    catalogTitleForSessionGameId(gameId) ||
    fallbackTitle ||
    gameId ||
    "Jeu"
  );
}

async function requireHostToLaunch(sessionGameId = null) {
  if (!(await assertNoActiveChatRoulette({ sessionGameId }))) return false;
  if (!isGameSyncActive()) return true;
  if (isLobbyHost()) return true;
  const { ensureLobbyHostOrOfferClaim } = await import("./hostClaimOffer.js");
  const access = await ensureLobbyHostOrOfferClaim({ reason: "launch" });
  return access.ok;
}

/**
 * UX-CHAT-01 : une seule tentative après engagement prep réussi (hôte).
 * Import dynamique pour éviter cycles.
 */
function fireGamePreparationChatAnnounce(gameId) {
  void import("./announceGameStartedInChat.js")
    .then(({ announceGamePreparationInChat }) =>
      announceGamePreparationInChat(gameId)
    )
    .catch((err) => {
      console.warn("[UX-CHAT-01] announce fire rejected", {
        gameId: gameId || null,
        message: err?.message || String(err),
      });
    });
}

/**
 * MP : patch local puis startGameSession ; rollback du snapshot en cas d'échec.
 * Gardes hôte / joueurs doivent être passées avant l'appel.
 * Annonce chat après succès uniquement (pas catch-up invité, pas play).
 */
async function commitPrepSessionLaunch({
  statePatch,
  gameId,
  screen,
  remoteState,
  alertTitle,
  alertFallback,
  logLabel,
  afterSuccess,
}) {
  const patchKeys = Object.keys(statePatch);
  const previousPatch = snapshotStatePatch(getState(), patchKeys);
  saveStatePatch(statePatch);

  try {
    await startGameSession(gameId, screen, remoteState);
    fireGamePreparationChatAnnounce(gameId);
    if (afterSuccess) await afterSuccess();
  } catch (e) {
    console.warn(`REVEAL launch ${logLabel}:`, e);
    saveStatePatch(previousPatch);
    // Hold Up / Bunker : le serveur refuse si l'hôte n'a pas Maître de soirée.
    if (isPremiumHostPackError(e)) {
      await openPremiumGameOffer(gameId);
      return;
    }
    await showAppAlert(e.message || alertFallback, {
      title: alertTitle,
      icon: "⚠️",
    });
  }
}

export async function launchTraitrePrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "traitre" }))) return;
  const check = await requireMinLobbyPlayers(TRAITRE_MIN_PLAYERS, {
    gameTitle: "Spot the fake",
    icon: "🎭",
  });
  if (!check.ok) return;

  const tr = defaultTraitrePrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ traitreGame: tr });
    navigate("traitre-prep");
    return;
  }

  if (!(await requireHostToLaunch("traitre"))) return;

  const lobbyId = getState().lobby?.id;
  await commitPrepSessionLaunch({
    statePatch: { traitreGame: tr },
    gameId: "traitre",
    screen: "traitre-prep",
    remoteState: { traitre: traitreToRemote(tr) },
    alertTitle: "Spot the fake",
    alertFallback: "Impossible de lancer Spot the fake.",
    logLabel: "Traitre",
    afterSuccess: lobbyId ? () => clearTraitrePrivateForLobby(lobbyId) : undefined,
  });
}

export async function launchSpeedVotePrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "speedvote" }))) return;
  const sv = defaultSpeedVotePrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ speedVoteGame: sv });
    navigate("speedvote-prep");
    return;
  }

  if (!(await requireHostToLaunch("speedvote"))) return;

  await commitPrepSessionLaunch({
    statePatch: { speedVoteGame: sv },
    gameId: "speedvote",
    screen: "speedvote-prep",
    remoteState: { speedVote: speedVoteToRemote(sv) },
    alertTitle: "SpeedVote",
    alertFallback: "Impossible de lancer SpeedVote.",
    logLabel: "SpeedVote",
  });
}

export async function launchClutchPrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "clutch" }))) return;
  const rz = defaultClutchPrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ clutchGame: rz });
    navigate("clutch-prep");
    return;
  }

  if (!(await requireHostToLaunch("clutch"))) return;

  await commitPrepSessionLaunch({
    statePatch: { clutchGame: rz },
    gameId: "clutch",
    screen: "clutch-prep",
    remoteState: { clutch: clutchToRemote(rz) },
    alertTitle: "Clutch",
    alertFallback: "Impossible de lancer Clutch.",
    logLabel: "Clutch",
  });
}

/** Hold Up / Bunker : réservés à l'hôte Maître de soirée, jouables en ligne uniquement. */
async function launchPremiumPartyPrep({ gameId, screen, stateKey, remoteKey, session, toRemote, title }) {
  if (isUnreleasedSessionGame(gameId)) return;
  if (!(await assertNoActiveChatRoulette({ sessionGameId: gameId }))) return;
  if (!isGameSyncActive()) {
    await showAppAlert(`${title} se joue en ligne, chacun sur son téléphone.`, {
      title,
      icon: "📡",
    });
    return;
  }
  // Verrou d'abord : un invité voit l'offre (et pourquoi) au lieu de la reprise d'hôte.
  if (!(await requirePremiumGameAccess(gameId))) return;
  if (!(await requireHostToLaunch(gameId))) return;

  await commitPrepSessionLaunch({
    statePatch: { [stateKey]: session },
    gameId,
    screen,
    remoteState: { [remoteKey]: toRemote(session) },
    alertTitle: title,
    alertFallback: `Impossible de lancer ${title}.`,
    logLabel: title,
  });
}

export async function launchHoldUpPrep() {
  await launchPremiumPartyPrep({
    gameId: "holdup",
    screen: "holdup-prep",
    stateKey: "holdUpGame",
    remoteKey: "holdUp",
    session: defaultHoldUpPrepSession(),
    toRemote: holdUpToRemote,
    title: "Hold Up",
  });
}

export async function launchBunkerPrep() {
  await launchPremiumPartyPrep({
    gameId: "bunker",
    screen: "bunker-prep",
    stateKey: "bunkerGame",
    remoteKey: "bunker",
    session: defaultBunkerPrepSession(),
    toRemote: bunkerToRemote,
    title: "Bunker",
  });
}

export async function launchDrawItPrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "drawit" }))) return;
  const di = defaultDrawItPrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ drawItGame: di });
    navigate("drawit-prep");
    return;
  }

  if (!(await requireHostToLaunch("drawit"))) return;

  await commitPrepSessionLaunch({
    statePatch: { drawItGame: di },
    gameId: "drawit",
    screen: "drawit-prep",
    remoteState: { drawIt: { ...drawItToRemote(di), customWords: [], runId: null } },
    alertTitle: "Draw it !",
    alertFallback: "Impossible de lancer Draw it !.",
    logLabel: "DrawIt",
    afterSuccess: async () => {
      try {
        const { clearRemoteDrawItCustomWords } = await import("./drawItCustomWords.js");
        await clearRemoteDrawItCustomWords();
      } catch {
        /* SQL 10 optionnelle */
      }
    },
  });
}

export async function launchWrongAnswerPrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "wronganswer" }))) return;
  const wa = defaultWrongAnswerPrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ wrongAnswerGame: wa });
    navigate("wronganswer-prep");
    return;
  }

  if (!(await requireHostToLaunch("wronganswer"))) return;

  await commitPrepSessionLaunch({
    statePatch: { wrongAnswerGame: wa },
    gameId: "wronganswer",
    screen: "wronganswer-prep",
    remoteState: { wrongAnswer: wrongAnswerToRemote(wa) },
    alertTitle: "Wrong Answer Only",
    alertFallback: "Impossible de lancer Wrong Answer Only.",
    logLabel: "Wrong Answer Only",
  });
}

export async function launchDilemmaPrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "dilemma" }))) return;
  const dm = defaultDilemmaPrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ dilemmaGame: dm });
    navigate("dilemma-prep");
    return;
  }

  if (!(await requireHostToLaunch("dilemma"))) return;

  await commitPrepSessionLaunch({
    statePatch: { dilemmaGame: dm },
    gameId: "dilemma",
    screen: "dilemma-prep",
    remoteState: { dilemma: dilemmaToRemote(dm) },
    alertTitle: "Dilemma",
    alertFallback: "Impossible de lancer Dilemma.",
    logLabel: "Dilemma",
  });
}

export async function launchTriviaPrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "trivia" }))) return;
  const trivia = defaultTriviaPrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ triviaGame: trivia });
    navigate("trivia-prep");
    return;
  }

  if (!(await requireHostToLaunch("trivia"))) return;

  await commitPrepSessionLaunch({
    statePatch: { triviaGame: trivia },
    gameId: "trivia",
    screen: "trivia-prep",
    remoteState: { trivia: triviaToRemote(trivia) },
    alertTitle: "Trivia",
    alertFallback: "Impossible de lancer Trivia.",
    logLabel: "Trivia",
  });
}

export async function launchTruthMeterPrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "truthmeter" }))) return;
  const tm = defaultTruthMeterPrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ truthMeterGame: tm });
    navigate("truthmeter-prep");
    return;
  }

  if (!(await requireHostToLaunch("truthmeter"))) return;

  await commitPrepSessionLaunch({
    statePatch: { truthMeterGame: tm },
    gameId: "truthmeter",
    screen: "truthmeter-prep",
    remoteState: { truthMeter: truthMeterToRemote(tm) },
    alertTitle: "TruthMeter",
    alertFallback: "Impossible de lancer TruthMeter.",
    logLabel: "TruthMeter",
  });
}

export async function launchConsensusPrep() {
  if (consensusLobbyWriteBlocked()) {
    // Audit Consensus n°1 : action volontaire hors partie, on lève un verrou périmé
    // (même d'une ancienne version) ; sinon on le dit au lieu de ne rien faire.
    const stale = releaseStaleConsensusWriteMarker({
      allowLegacy: true,
      includeSelfResuming: true,
      includeManual: true,
    });
    if (!stale.released) {
      const seconds = Math.max(1, Math.ceil(stale.waitMs / 1000));
      try {
        await showAppAlert(
          `Le dernier envoi de Consensus n'est pas encore confirmé. Réessaie dans ${seconds} s.`,
          { title: "Consensus", icon: "⏳" }
        );
      } catch {
        /* pas de fenêtre disponible : on ne lance rien, c'est l'essentiel */
      }
      return;
    }
  }
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "consensus" }))) return;
  const consensus = defaultConsensusPrepSession();

  if (!isGameSyncActive()) {
    saveStatePatch({ consensusGame: consensus });
    navigate("consensus-prep");
    return;
  }

  if (!(await requireHostToLaunch("consensus"))) return;

  await commitPrepSessionLaunch({
    statePatch: { consensusGame: consensus },
    gameId: "consensus",
    screen: "consensus-prep",
    remoteState: { consensus: consensusToRemote(consensus) },
    alertTitle: "Consensus",
    alertFallback: "Impossible de lancer Consensus.",
    logLabel: "Consensus",
  });
}

export async function launchHotTakePrep() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "hottake" }))) return;
  const ht = {
    customTakes: [],
    ready: {},
    lobbyStarted: false,
    pausedBy: null,
    selectedThemeId: "catalog",
    roundCount: 5,
    deck: null,
    takeIdx: 0,
    phase: null,
    votes: {},
    voteEndsAt: null,
    intermissionEndsAt: null,
    takeScored: false,
  };

  if (!isGameSyncActive()) {
    saveStatePatch({ hotTakeGame: ht });
    navigate("hottake-prep");
    return;
  }

  if (!(await requireHostToLaunch("hottake"))) return;

  await commitPrepSessionLaunch({
    statePatch: { hotTakeGame: ht },
    gameId: "hottake",
    screen: "hottake-prep",
    remoteState: { hotTake: hotTakeToRemote(ht) },
    alertTitle: "Hot Take",
    alertFallback: "Impossible de lancer Hot Take.",
    logLabel: "Hot Take",
  });
}

export async function launchGuessLieMenu() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "guesslie" }))) return;
  const gl = {
    sessionId: getState().lobbyCode,
    submissions: {},
    lobbyComplete: false,
    roundIdx: 0,
    phase: null,
    votes: {},
    roundScored: false,
    // Score de la partie : sert à la règle serveur « hôte absent » (points de soirée).
    matchScores: {},
  };

  if (!isGameSyncActive()) {
    saveStatePatch({ guessLie: gl });
    navigate("guesslie-menu");
    return;
  }

  if (!(await requireHostToLaunch("guesslie"))) return;

  await commitPrepSessionLaunch({
    statePatch: { guessLie: gl },
    gameId: "guesslie",
    screen: "guesslie-menu",
    remoteState: { guessLie: guessLieToRemote(gl) },
    alertTitle: "Guess The Lie",
    alertFallback: "Impossible de lancer Guess The Lie.",
    logLabel: "Guess The Lie",
  });
}

/**
 * Entrée hub TierNight (game-select / recommencer Rank Live / gate OFF).
 * FEATURE-TIERNIGHT-03-C / C1 / E — ouvre le choix de mode (select).
 * Sous gate série, « Classe le groupe » mène ensuite à tiernight-prep.
 * Fin de série / legacy roster sous gate : `restartGame` → `replayTierNightAfterSeriesEnd` (prep).
 * Reset prep remote : intention autoritative hôte uniquement, epoch bumpée,
 * même mutation que le changement d’écran (commitPrepSessionLaunch).
 * consumed + customs non touchés.
 *
 * Note E : le `runId` minté ici sert au shell hub / Rank Live ; le runId de série
 * est reminté uniquement dans `prepareTierNightSeriesLaunchAttempt` au launch.
 */
export async function launchTierNightSelect() {
  if (!(await assertNoActiveChatRoulette({ sessionGameId: "tiernight" }))) return;
  const runId = createTierNightRunId();
  const tierNightReset = {
    runId,
    recaps: [],
    topicId: null,
    listName: "",
    topicEmoji: "",
    controversialItem: null,
  };
  // series:null explicite — évite de conserver une série live stale en local.
  const tierNightLiveReset = {
    runId,
    lobbyStarted: false,
    topicId: null,
    listName: "",
    deck: null,
    roundIdx: 0,
    phase: null,
    votes: {},
    placements: {},
    finished: false,
    series: null,
  };
  const prevEpoch = Number(getState().tierNightSeriesPrep?.setupEpoch) || 0;
  const prepReset = buildAuthoritativeTierNightPrepReset({
    previousSetupEpoch: prevEpoch,
    categoryIds: ["*"],
    roundCount: 5,
  });
  const prevLiveEpoch = Number(getState().tierNightLiveSeriesPrep?.setupEpoch) || 0;
  const livePrepReset = {
    categoryIds: ["*"],
    roundCount: 5,
    ready: {},
    setupEpoch: prevLiveEpoch + 1,
    poolInvalidateRequestId: null,
  };
  const statePatch = {
    tierNightTopicId: null,
    tierNightMode: "roster",
    tierNightModifier: "normal",
    tierNightGame: tierNightReset,
    tierNightLiveGame: tierNightLiveReset,
    // Prep reset settings/ready (B1/C1) — consumed ledger préservé (non touché ici).
    tierNightSeriesPrep: prepReset,
    // Rank Live prep : republier dans startGameSession (sinon wipe → TNS_LIVE_CORRUPT_STATE).
    tierNightLiveSeriesPrep: livePrepReset,
    // Réouvre localement ; le serveur est réouvert à l’entrée live-prep (preserve start).
    customLiveTierListsWritable: true,
  };

  if (!isGameSyncActive()) {
    saveStatePatch(statePatch);
    navigate("tiernight-select");
    return;
  }

  if (!(await requireHostToLaunch("tiernight"))) return;

  try {
    const { clearInFlightTierNightLiveLaunchAttempt } = await import(
      "./tierNightLiveSeriesLaunch.js"
    );
    clearInFlightTierNightLiveLaunchAttempt();
  } catch {
    /* ignore */
  }

  await commitPrepSessionLaunch({
    statePatch,
    gameId: "tiernight",
    screen: "tiernight-select",
    remoteState: {
      tierNight: {
        runId,
        topicId: null,
        mode: "roster",
        modifier: "normal",
        lobbyStarted: false,
        listName: "",
        topicEmoji: "",
        placements: {},
        finished: {},
        game: null,
        recap: null,
        series: null,
      },
      // series:null explicite via hasOwn → clear distant (codec live).
      tierNightLive: {
        ...finishedTierNightLiveRemote({ runId }),
        series: null,
      },
      tierNightPrep: {
        categoryIds: prepReset.categoryIds,
        roundCount: prepReset.roundCount,
        ready: {},
        setupEpoch: prepReset.setupEpoch,
      },
      // Évite un state sans tierNightLivePrep après full replace startGameSession.
      tierNightLivePrep: {
        categoryIds: livePrepReset.categoryIds,
        roundCount: livePrepReset.roundCount,
        ready: {},
        setupEpoch: livePrepReset.setupEpoch,
      },
    },
    alertTitle: "TierNight",
    alertFallback: "Impossible de lancer TierNight.",
    logLabel: "TierNight",
  });
}

const RESTART_HANDLERS = {
  traitre: launchTraitrePrep,
  hottake: launchHotTakePrep,
  speedvote: launchSpeedVotePrep,
  clutch: launchClutchPrep,
  holdup: launchHoldUpPrep,
  bunker: launchBunkerPrep,
  drawit: launchDrawItPrep,
  wronganswer: launchWrongAnswerPrep,
  trivia: launchTriviaPrep,
  truthmeter: launchTruthMeterPrep,
  consensus: launchConsensusPrep,
  dilemma: launchDilemmaPrep,
  guesslie: launchGuessLieMenu,
  tiernight: launchTierNightSelect,
};

export async function restartGame(gameId) {
  const fn = RESTART_HANDLERS[gameId];
  if (!fn) return;
  if (!(await assertNoActiveChatRoulette({ sessionGameId: gameId }))) return;

  // FEATURE-TIERNIGHT-03-E — sous gate, fin série / legacy roster → prep (pas classic / pas select).
  // FEATURE-TIERNIGHT-04F — fin série Rank Live → live prep.
  if (gameId === "tiernight") {
    const {
      shouldReplayTierNightSeriesToPrep,
      shouldReplayTierNightLiveSeriesToPrep,
      replayTierNightAfterSeriesEnd,
      replayTierNightLiveAfterSeriesEnd,
    } = await import("./tierNightSeriesExitNav.js");
    if (shouldReplayTierNightLiveSeriesToPrep()) {
      const outcome = await restartLock.run(() =>
        replayTierNightLiveAfterSeriesEnd()
      );
      return outcome.ok ? outcome.value : undefined;
    }
    if (shouldReplayTierNightSeriesToPrep()) {
      const outcome = await restartLock.run(() =>
        replayTierNightAfterSeriesEnd()
      );
      return outcome.ok ? outcome.value : undefined;
    }
  }

  const outcome = await restartLock.run(() => fn());
  return outcome.ok ? outcome.value : undefined;
}

/**
 * Audit mise à jour n°5 : les tuiles du menu des jeux passent par le même
 * verrou que « Recommencer » et la roulette. Un second appui pendant un
 * lancement est ignoré (plus de double partie ni de double annonce chat).
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T|undefined>}
 */
export async function runExclusiveGameLaunch(fn) {
  const outcome = await restartLock.run(() => fn());
  return outcome.ok ? outcome.value : undefined;
}

/**
 * FEATURE-CHAT-03 - lance un jeu depuis un id catalogue (tile),
 * sans passer par game-select. Réutilise `restartGame` / launchers existants.
 * @param {string} tileId
 */
export async function launchCatalogGame(tileId) {
  const sessionId = TILE_ID_TO_SESSION_GAME_ID[tileId];
  if (!sessionId) {
    await showAppAlert("Jeu inconnu.", { title: "Jeu aléatoire", icon: "🎲" });
    return;
  }
  return restartGame(sessionId);
}

/** lastGame local + filet session multijoueur (game_id sur écran résultats). */
export function resolveLastGameForRestart() {
  const last = getLastGame();
  if (!isGameSyncActive()) return last;

  const row = getCachedGameSession();
  const sessionGameId = row?.game_id;
  if (
    !sessionGameId ||
    !RESTART_HANDLERS[sessionGameId] ||
    !row.screen ||
    !POST_GAME_SCREENS.has(row.screen)
  ) {
    return last;
  }

  if (!last || last.gameId !== sessionGameId) {
    return {
      gameId: sessionGameId,
      title: getRestartableGameTitle(sessionGameId),
      summary: last?.gameId === sessionGameId ? last.summary || "" : "",
    };
  }

  return last;
}

export function eveningRecapRestartButtonHtml(lastGame = resolveLastGameForRestart()) {
  if (isGameSyncActive() && !isLobbyHost()) return "";
  if (!lastGame?.gameId || !RESTART_HANDLERS[lastGame.gameId]) return "";
  if (isUnreleasedSessionGame(lastGame.gameId)) return "";
  const title = getRestartableGameTitle(lastGame.gameId, lastGame.title);
  return `<button type="button" class="btn btn-secondary evening-recap__restart" data-restart-game="${escapeHtml(lastGame.gameId)}">Recommencer une partie de ${escapeHtml(title)}</button>`;
}

export const OTHER_GAME_LABEL = "Jouer à un autre jeu";

/**
 * « Jouer à un autre jeu », sous « Recommencer » en fin de partie.
 * Même règle que Recommencer : hôte (ou hors multijoueur) seulement - les invités
 * ne lancent pas de jeu et naviguent via la barre de menu.
 * Par défaut `data-nav="game-select"` (retour menu jeux géré par nav.js) ; `id`
 * pour un écran qui a déjà son propre gestionnaire de sortie.
 */
export function eveningRecapOtherGameButtonHtml({ id = "" } = {}) {
  if (isGameSyncActive() && !isLobbyHost()) return "";
  const hook = id ? `id="${escapeHtml(id)}"` : `data-nav="game-select"`;
  return `<button type="button" class="btn btn-secondary evening-recap__other-game" ${hook}>${OTHER_GAME_LABEL}</button>`;
}

/**
 * Bind « Recommencer une partie de X ».
 * L'exclusivité est dans `restartGame` (verrou logique), pas sur le nœud -
 * un re-render peut re-créer le bouton pendant l'await.
 */
export function bindRestartGameButtons(root) {
  root.querySelectorAll("[data-restart-game]").forEach((el) => {
    el.addEventListener("click", () => {
      const id = el.getAttribute("data-restart-game");
      void restartGame(id);
    });
  });
}
