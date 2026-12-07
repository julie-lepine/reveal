import { CONSENSUS_DEFAULT_SLIDER_VALUE, CONSENSUS_REVEAL_PENDING_MS } from "../../data/consensus.js";
import { useConsensusGame } from "../core/useConsensusGame.js";
import {
  __getConsensusWriteMarkerForTests as readActiveConsensusWriteMarker,
  consensusLobbyWriteBlocked,
  consensusWriteMarkerWaitMs,
  guardConsensusServerWrite,
  releaseStaleConsensusWriteMarker,
  hasConsensusCompleteMarker,
  releaseConsensusCompleteMarkerIfPostGame,
  releaseInheritedNextQuestionMarker,
  resumeConsensusComplete,
  resumeConsensusAnswer,
  resumeConsensusNextQuestion,
  subscribeConsensusLaunchEnded,
} from "../core/consensusSession.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { withClickLock } from "../core/actionLock.js";
import { createMountGuard } from "../core/mountLifecycle.js";
import { getActivePlayers } from "../core/players.js";
import { formatWinnersLabel } from "../core/competitionRank.js";
import { serializeLastGameStandings } from "../core/lastGamePodium.js";
import { finalizeEveningScoresOnServer } from "../core/eveningFinalize.js";
import { goToGameSelect, setLobbyPlaying, setLobbyWaiting } from "../core/lobby.js";
import { onLobbyBundleUpdated } from "../core/supabaseLobby.js";
import {
  getLocalDisplayName,
  recordConsensusPlayed,
  saveStatePatch,
  setLastGame,
} from "../core/state.js";
import { showAppAlert, showAppConfirm } from "../core/dialog.js";
import { HOST_ONLY_LABEL, isNotHostError } from "../core/postGameFinish.js";
import { navigate } from "../core/router.js";
import { escapeHtml, pageShell } from "../core/ui.js";
import { gamePlayTitleHtml } from "../core/gameTitle.js";
import { bindNav } from "../screens/nav.js";
import { gameExitBarHtml, bindExitGame } from "../core/exitGame.js";
import {
  completeGameSession,
  consensusFromRemote,
  consensusToRemote,
  isGameSyncActive,
  isLobbyHost,
  canActAsHost,
  onGameSessionChange,
  getActingHostUiRefreshToken,
  needsActingHostUiRefresh,
  refreshGameSession,
  returnToGameSelect,
  startGameSession,
  stopGameSessionListenerOnPostGame,
  ensurePostGameScreen,
} from "../core/gameSync.js";
import { renderConsensusQuestion } from "../consensus/ConsensusQuestion.js";
import { renderConsensusResults } from "../consensus/ConsensusResults.js";
import {
  renderConsensusScoreboard,
  renderConsensusFinalRanking,
} from "../consensus/ConsensusScoreboard.js";
import { arch03AhLogSkipDecision } from "../core/arch03ActingHostDebug.js";

function questionKeyOf(session) {
  return `${session.questionIdx ?? 0}:${session.currentQuestion?.id || "none"}`;
}

/**
 * Libellés du bloc persistant.
 * answer et next-question nomment l'action que la relecture peut reprendre.
 * reveal et play ne sont pas relancés : le bouton ne promet qu'une relecture.
 */
export function consensusRecoveryBannerCopy(step) {
  if (step === "answer") {
    return {
      hint: "L'envoi de ta réponse n'est pas confirmé.",
      button: "Réessayer d'envoyer ma réponse",
    };
  }
  if (step === "next-question") {
    return {
      hint: "Le passage à la question suivante n'est pas confirmé.",
      button: "Réessayer de passer à la question suivante",
    };
  }
  if (step === "complete") {
    return {
      hint: "L'affichage des résultats n'est pas confirmé.",
      button: "Réessayer d'afficher les résultats",
    };
  }
  // Révélation, lancement, fin de partie, réglages… : pas relancés depuis ce téléphone,
  // mais le verrou se lève une minute au plus après l'envoi raté (audit Consensus n°1).
  return {
    hint: "Le dernier envoi n'est pas confirmé. Patiente une minute au plus, puis reprends la partie.",
    button: "Reprendre la partie",
  };
}

/**
 * Audit Consensus n°4 : textes de « Révéler maintenant ». L'hôte qui n'a pas validé
 * était annoncé « pas compté », puis sa valeur de curseur était envoyée comme une
 * vraie réponse. On le dit maintenant : sa valeur actuelle est prise, il peut
 * annuler pour la régler et la valider.
 * @param {{ waitingNames?: string[], localName?: string, localValue?: number }} opts
 * @returns {{ confirm: string, hint: string }}
 */
export function consensusForceRevealCopy({ waitingNames = [], localName = "", localValue = 50 } = {}) {
  const localWaiting = Boolean(localName) && waitingNames.includes(localName);
  const others = waitingNames.filter((name) => name !== localName);
  const othersLine = others.length
    ? `${others.length} ${others.length > 1 ? "autres joueurs" : "autre joueur"} sans réponse validée (${others.join(", ")}) ne ${others.length > 1 ? "seront pas comptés" : "sera pas compté"} dans la moyenne (0 pt cette manche).`
    : "";
  const localLine = localWaiting
    ? `Tu n'as pas validé ta réponse : ta valeur actuelle (${localValue} %) sera prise. Annule pour la régler et la valider.`
    : "";
  const confirm = [localLine, othersLine, "Continuer la révélation ?"].filter(Boolean).join("\n\n");
  const hintParts = [];
  if (others.length) {
    hintParts.push(
      `${others.length} joueur(s) sans réponse validée ne seront pas comptés dans la moyenne (0 pt cette manche) si tu révèles maintenant.`
    );
  }
  if (localWaiting) {
    hintParts.push("Si tu révèles sans valider, ta valeur actuelle sera prise.");
  }
  return { confirm, hint: hintParts.join(" ") };
}

/**
 * Après une reprise déjà terminée : même porte que le clic normal,
 * sans second envoi de réponse et sans nouvelle écoute du poll.
 */
export function shouldContinueConsensusRevealAfterRecovery({
  writesBlocked = false,
  phase = "",
  allAnswersIn = false,
  canLeadReveal = false,
  revealInFlight = false,
  revealPendingInFlight = false,
  revealPendingScheduled = false,
} = {}) {
  if (writesBlocked) return false;
  if (phase !== "question") return false;
  if (!allAnswersIn) return false;
  if (!canLeadReveal) return false;
  if (revealInFlight || revealPendingInFlight || revealPendingScheduled) return false;
  return true;
}

function hashQuestion(question) {
  const raw = `${question?.id || ""}:${question?.question || ""}`;
  let hash = 0;
  for (let index = 0; index < raw.length; index += 1) {
    hash = (hash * 31 + raw.charCodeAt(index)) % 100000;
  }
  return hash;
}

function buildNpcConsensusAnswer(question, playerIndex = 0) {
  const seed = hashQuestion(question) + playerIndex * 17;
  const base = 18 + (seed % 65);
  const cluster = Math.random() < 0.45 ? Math.round(base / 5) * 5 : base;
  const noise = Math.floor(Math.random() * 19) - 9;
  return Math.max(0, Math.min(100, Math.round(cluster + noise)));
}

function bindConsensusSlider(app, { onInput, disabled = false, value, roundKey = "" } = {}) {
  const input = app.querySelector("#consensus-slider");
  const wrap = input?.closest(".truth-meter__slider-wrap");
  if (!input || !wrap) return;
  input.dataset.roundKey = roundKey;
  if (value != null) input.value = String(value);
  input.disabled = disabled;
  if (disabled) {
    wrap.classList.add("consensus-slider--locked");
    return;
  }
  wrap.classList.remove("consensus-slider--locked");

  const pctEl = app.querySelector("#consensus-slider-pct");
  const update = () => {
    const value = Number(input.value);
    if (pctEl) pctEl.textContent = `${value}%`;
    onInput?.(value);
  };

  const setFromClientX = (clientX) => {
    const rect = input.getBoundingClientRect();
    if (!rect.width) return;
    const pct = Math.round(((clientX - rect.left) / rect.width) * 100);
    input.value = String(Math.max(0, Math.min(100, pct)));
    update();
  };

  if (input.dataset.bound !== "1") {
    input.dataset.bound = "1";
    input.addEventListener("input", update);
    input.addEventListener("change", update);
  }

  if (wrap.dataset.dragBound !== "1") {
    wrap.dataset.dragBound = "1";
    wrap.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button")) return;
      // On ne capture pas tout de suite : on attend de savoir si le geste est
      // horizontal (réglage du slider) ou vertical (scroll de la page).
      const startX = event.clientX;
      const startY = event.clientY;
      const DRAG_THRESHOLD = 6;
      let mode = "pending";

      function cleanup() {
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
        document.removeEventListener("pointercancel", onCancel);
      }

      const onMove = (moveEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (mode === "pending") {
          if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
          if (Math.abs(dy) > Math.abs(dx)) {
            mode = "scroll";
            cleanup();
            return;
          }
          mode = "drag";
          input.setPointerCapture?.(moveEvent.pointerId);
        }
        if (moveEvent.cancelable) moveEvent.preventDefault();
        setFromClientX(moveEvent.clientX);
      };
      const onUp = (upEvent) => {
        if (mode === "drag") input.releasePointerCapture?.(upEvent.pointerId);
        else if (mode === "pending") setFromClientX(upEvent.clientX);
        cleanup();
      };
      const onCancel = () => cleanup();

      document.addEventListener("pointermove", onMove, { passive: false });
      document.addEventListener("pointerup", onUp);
      document.addEventListener("pointercancel", onCancel);
    });
  }

  update();
}

export function mountConsensus(app) {
  if (!requireLobbyPlay()) return null;

  const consensus = useConsensusGame();
  const entry = consensus.getEntryScreen();
  if (entry !== "consensus") {
    navigate(entry);
    return null;
  }

  if (consensus.getSession().phase !== "final") {
    void setLobbyPlaying("consensus").catch(() => {});
  }

  let phase = "question";
  let questionIdx = 0;
  let currentQuestion = null;
  let answers = {};
  let matchScores = {};
  let lastRound = null;
  let npcTimers = [];
  let npcRoundKey = "";
  let revealInFlight = false;
  let revealPendingInFlight = false;
  let revealPendingTimeoutId = null;
  let roundKey = "";
  let draftValue = CONSENSUS_DEFAULT_SLIDER_VALUE;
  let renderTimer = null;
  let lastQuestionRenderKey = "";
  let lastRenderedPhase = "";
  let lastRenderedQuestionIdx = -1;

  const mount = createMountGuard();
  const localName = getLocalDisplayName();
  const mp = isGameSyncActive();

  function consensusAnswerCounts(session) {
    const qIdx = session.questionIdx ?? 0;
    const totalPlayers = getActivePlayers().length;
    const answeredCount = getActivePlayers().filter((p) =>
      consensus.isAnswerForRound(session.answers?.[p.name], qIdx)
    ).length;
    return { qIdx, totalPlayers, answeredCount, missingCount: totalPlayers - answeredCount };
  }

  /** Audit Consensus n°4 : phrase sous « Révéler maintenant ». */
  function forceRevealHintText() {
    return consensusForceRevealCopy({
      waitingNames: consensus.getWaitingPlayers().map((player) => player.name),
      localName,
      localValue: consensus.clampValue(draftValue),
    }).hint;
  }

  function consensusForceRevealChromeHtml(session) {
    const { totalPlayers, answeredCount } = consensusAnswerCounts(session);
    const hintText = forceRevealHintText();
    const forceHint = hintText
      ? `<p class="hint consensus-force-hint" id="consensus-force-hint">${escapeHtml(hintText)}</p>`
      : `<p class="hint consensus-force-hint" id="consensus-force-hint" hidden></p>`;
    return `
      <button type="button" class="btn btn-secondary btn--spaced" id="btn-consensus-force">
        Révéler maintenant (${answeredCount}/${totalPlayers})
      </button>
      ${forceHint}`;
  }

  function clearNpcTimers() {
    npcTimers.forEach((timerId) => clearTimeout(timerId));
    npcTimers = [];
    npcRoundKey = "";
  }

  function clearRevealPending() {
    if (revealPendingTimeoutId) {
      clearTimeout(revealPendingTimeoutId);
      revealPendingTimeoutId = null;
    }
  }

  function writesBlocked() {
    return mp && consensusLobbyWriteBlocked();
  }

  function recoveryBannerHtml() {
    if (!writesBlocked()) return "";
    const copy = consensusRecoveryBannerCopy(readActiveConsensusWriteMarker()?.step);
    return `<div class="card card--highlight">
                <p class="hint">${copy.hint}</p>
                <button type="button" class="btn btn-secondary btn--spaced" id="btn-consensus-recheck">${copy.button}</button>
              </div>`;
  }

  async function rereadSharedConsensus() {
    if (hasConsensusCompleteMarker()) {
      await recheckConsensusComplete();
      return;
    }
    let row = null;
    try {
      row = await refreshGameSession();
    } catch (err) {
      console.warn("Consensus reread:", err);
      if (!mount.isMounted() || !mount.isCurrentMount()) return;
      await showAppAlert(isNotHostError(err) ? HOST_ONLY_LABEL : "Vérifie ta connexion réseau et réessaie", {
        title: "Partie",
        icon: isNotHostError(err) ? "👑" : "📡",
      });
      return;
    }
    if (!mount.isMounted() || !mount.isCurrentMount()) return;
    // Audit Consensus n°1 : verrou sans reprise propre (révélation, lancement…).
    const blockedStep = readActiveConsensusWriteMarker()?.step || null;
    const stale = releaseStaleConsensusWriteMarker({ allowLegacy: true, includeManual: true });
    if (stale.reason === "recent") {
      await showAppAlert(
        `Le dernier envoi peut encore arriver. Réessaie dans ${Math.ceil(stale.waitMs / 1000)} s.`,
        { title: "Partie", icon: "⏳" }
      );
      if (!mount.isMounted() || !mount.isCurrentMount()) return;
      syncFromSession();
      render();
      return;
    }
    if (stale.released && blockedStep === "lobby-start" && returnToPrepIfLaunchMissing(row)) {
      return;
    }
    const released = releaseInheritedNextQuestionMarker(row);
    if (!released?.released) {
      const resumed = await resumeConsensusNextQuestion();
      const answerResumed =
        resumed?.reason === "not-next-question"
          ? await resumeConsensusAnswer({ fallbackValue: draftValue })
          : null;
      const reason = answerResumed?.reason || resumed?.reason;
      if (
        reason === "read-failed" ||
        reason === "unknown" ||
        reason === "incomplete-read" ||
        reason === "pending" ||
        reason === "stopped" ||
        reason === "incoherent" ||
        reason === "incomplete-marker"
      ) {
        await showAppAlert("Vérifie ta connexion réseau et réessaie", {
          title: "Partie",
          icon: "📡",
        });
      }
    }
    if (!mount.isMounted() || !mount.isCurrentMount()) return;
    syncFromSession();
    render();
    continueRevealPendingAfterRecovery();
    if (
      shouldContinueConsensusRevealAfterRecovery({
        writesBlocked: writesBlocked(),
        phase,
        allAnswersIn: consensus.allAnswersIn(),
        canLeadReveal: !mp || canActAsHost(),
        revealInFlight,
        revealPendingInFlight,
        revealPendingScheduled: Boolean(revealPendingTimeoutId),
      })
    ) {
      await beginReveal();
    }
  }

  async function beginReveal() {
    if (writesBlocked()) return;
    const livePhase = consensus.getSession().phase;
    if (livePhase !== "question") return;
    if (!mp) {
      clearRevealPending();
      await goToReveal();
      return;
    }
    await goToRevealPending();
  }

  function scheduleRevealFromPending() {
    if (writesBlocked()) return;
    if (revealPendingTimeoutId || revealInFlight || phase !== "reveal-pending") return;
    if (mp && !canActAsHost()) return;
    revealPendingTimeoutId = setTimeout(() => {
      revealPendingTimeoutId = null;
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      void goToReveal();
    }, CONSENSUS_REVEAL_PENDING_MS);
  }

  /**
   * Audit Consensus n°3 : un joueur quitte le salon alors que tous les autres ont
   * répondu. Aucune réponse n'arrivera plus pour déclencher la révélation : l'hôte
   * (ou le remplaçant) la lance dès que tous les joueurs encore présents ont répondu.
   * Un joueur qui a seulement perdu le réseau reste membre, donc toujours attendu.
   */
  function maybeRevealWhenAllPresentAnswered() {
    if (!mp || !canActAsHost()) return;
    if (!mount.isMounted() || !mount.isCurrentMount()) return;
    if (writesBlocked()) return;
    if (revealInFlight || revealPendingInFlight || revealPendingTimeoutId) return;
    if (consensus.getSession().phase !== "question") return;
    if (!consensus.allAnswersIn()) return;
    void beginReveal();
  }

  /** Révélation restée en attente quand le verrou bloquait : on la termine. */
  function continueRevealPendingAfterRecovery() {
    if (writesBlocked()) return;
    if (consensus.getSession().phase !== "reveal-pending") return;
    if (mp && !canActAsHost()) return;
    scheduleRevealFromPending();
  }

  /**
   * Lancement raté (le premier envoi et l'essai en arrière-plan) : le serveur est
   * resté sur la préparation. On y revient au lieu de jouer seul une partie que
   * personne d'autre ne voit.
   */
  function returnToPrepIfLaunchMissing(row) {
    const remote = row?.state?.consensus;
    if (!row || row.game_id !== "consensus" || !remote) return false;
    if (remote.lobbyStarted === true) return false;
    const prep = consensusFromRemote(remote);
    saveStatePatch({
      consensusGame: {
        ...consensus.buildReplaySession(prep || consensus.getSession()),
        ready: prep?.ready || {},
        lobbyStarted: false,
      },
    });
    navigate("consensus-prep", {
      navStack: ["home", "lobby", "game-select", "consensus-prep"],
    });
    return true;
  }

  /** Verrou récent : on reprend tout seul dès qu'il est périmé (sans attendre un clic). */
  let staleMarkerTimerId = null;
  function scheduleStaleMarkerResume() {
    if (staleMarkerTimerId || !mp) return;
    const waitMs = consensusWriteMarkerWaitMs();
    if (waitMs <= 0) return;
    staleMarkerTimerId = setTimeout(() => {
      staleMarkerTimerId = null;
      if (!mount.isMounted() || !mount.isCurrentMount()) return;
      render();
      continueRevealPendingAfterRecovery();
      if (
        shouldContinueConsensusRevealAfterRecovery({
          writesBlocked: writesBlocked(),
          phase,
          allAnswersIn: consensus.allAnswersIn(),
          canLeadReveal: canActAsHost(),
          revealInFlight,
          revealPendingInFlight,
          revealPendingScheduled: Boolean(revealPendingTimeoutId),
        })
      ) {
        void beginReveal();
      }
    }, waitMs + 250);
  }

  function sliderMatchesCurrentRound() {
    const slider = app.querySelector("#consensus-slider");
    return Boolean(slider && phase === "question" && slider.dataset.roundKey === roundKey);
  }

  function captureDraftFromDom() {
    if (!sliderMatchesCurrentRound()) return;
    const slider = app.querySelector("#consensus-slider");
    draftValue = consensus.clampValue(slider.value);
  }

  function syncFromSession() {
    const session = consensus.getSession();
    const nextRoundKey = questionKeyOf(session);
    const questionIdxNow = session.questionIdx ?? 0;
    const roundChanged = nextRoundKey !== roundKey;
    phase = session.phase || "question";
    questionIdx = questionIdxNow;
    currentQuestion = session.currentQuestion || null;
    answers = { ...(session.answers || {}) };
    matchScores = { ...(session.matchScores || {}) };
    lastRound = session.lastRound || null;
    if (roundChanged) {
      const mine = session.answers?.[localName];
      draftValue = consensus.isAnswerForRound(mine, questionIdxNow)
        ? consensus.clampValue(mine.value)
        : CONSENSUS_DEFAULT_SLIDER_VALUE;
      roundKey = nextRoundKey;
      lastQuestionRenderKey = "";
    }
    return roundChanged;
  }

  /**
   * Phase affichée : pendant la fin de partie (« final » avant le récap de la
   * soirée), on garde la dernière révélation au lieu d'un flash « Partie terminée ».
   */
  function viewPhase() {
    return phase === "final" && currentQuestion ? "reveal" : phase;
  }

  function shouldScrollToTop() {
    return (
      viewPhase() !== lastRenderedPhase ||
      (phase === "question" && questionIdx !== lastRenderedQuestionIdx)
    );
  }

  function scrollPageToTop() {
    const scrollEl = app.querySelector(".page--scroll");
    if (scrollEl) scrollEl.scrollTop = 0;
    if (typeof window !== "undefined") {
      window.scrollTo(0, 0);
      app.scrollTop = 0;
    }
  }

  function questionRenderKey(session) {
    const qIdx = session.questionIdx ?? 0;
    const answeredCount = getActivePlayers().filter((p) =>
      consensus.isAnswerForRound(session.answers?.[p.name], qIdx)
    ).length;
    return [
      phase,
      questionIdx,
      session.currentQuestion?.id || "",
      answerState(),
      answeredCount,
      writesBlocked() ? "blocked" : "open",
    ].join("|");
  }

  function patchQuestionPhaseChrome(session) {
    const { answeredCount, totalPlayers } = consensusAnswerCounts(session);
    const forceBtn = app.querySelector("#btn-consensus-force");
    if (forceBtn) {
      forceBtn.textContent = `Révéler maintenant (${answeredCount}/${totalPlayers})`;
    }
    const forceHint = app.querySelector("#consensus-force-hint");
    if (forceHint) {
      const hintText = forceRevealHintText();
      if (hintText) {
        forceHint.textContent = hintText;
        forceHint.hidden = false;
      } else {
        forceHint.hidden = true;
      }
    }
    const boardHost = app.querySelector("[data-consensus-live-board]");
    if (boardHost) {
      const standings = consensus.getPodiumAwards(
        consensus.buildStandings(matchScores || session.matchScores || {})
      );
      boardHost.innerHTML = renderConsensusScoreboard({
        standings,
        title: "Classement de la partie",
      });
    }
  }

  function scheduleRender({ force = false, scrollTop = false } = {}) {
    if (renderTimer) {
      clearTimeout(renderTimer);
      renderTimer = null;
    }
    if (force) {
      if (scrollTop) {
        lastRenderedPhase = "";
        lastRenderedQuestionIdx = -1;
      }
      render();
      return;
    }
    renderTimer = setTimeout(() => {
      renderTimer = null;
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      render();
    }, 100);
  }

  function myAnswer() {
    return answers[localName] || null;
  }

  function answerState() {
    return consensus.isAnswerForRound(myAnswer(), questionIdx) ? "submitted" : "draft";
  }

  function waitingMessage() {
    if (writesBlocked()) {
      return consensusRecoveryBannerCopy(readActiveConsensusWriteMarker()?.step).hint;
    }
    if (phase !== "question") return "";
    const mine = myAnswer();
    if (consensus.isAnswerForRound(mine, questionIdx)) {
      return consensus.allAnswersIn()
        ? "Tout le monde a répondu. Révélation en cours…"
        : "Réponse enregistrée - en attente des autres joueurs…";
    }
    return "Choisis une valeur entre 0 et 100 puis valide.";
  }

  async function commitLocalDraft({ submitted = false } = {}) {
    if (submitted && !sliderMatchesCurrentRound()) return false;
    if (submitted) captureDraftFromDom();
    const value = consensus.clampValue(draftValue);
    await consensus.commitAnswer(value, { submitted });
    answers = { ...(consensus.getSession().answers || {}) };
    return true;
  }

  async function fillMissingLocalAnswers() {
    const session = consensus.getSession();
    const questionIdxNow = session.questionIdx ?? 0;
    const nextAnswers = { ...(session.answers || {}) };
    if (!consensus.isAnswerForRound(nextAnswers[localName], questionIdxNow)) {
      nextAnswers[localName] = {
        value: consensus.clampValue(draftValue),
        timestamp: Date.now(),
        submittedAt: Date.now(),
        questionIdx: questionIdxNow,
        imputed: false,
      };
    }
    getActivePlayers()
      .filter((player) => !player.isLocal)
      .forEach((player, index) => {
        if (consensus.isAnswerForRound(nextAnswers[player.name], questionIdxNow)) return;
        nextAnswers[player.name] = {
          value: buildNpcConsensusAnswer(session.currentQuestion, index),
          timestamp: Date.now(),
          submittedAt: Date.now(),
          questionIdx: questionIdxNow,
          imputed: false,
        };
      });
    await consensus.commitPlay({
      ...session,
      answers: nextAnswers,
    });
  }

  function scheduleLocalNpcAnswers() {
    clearNpcTimers();
    const session = consensus.getSession();
    const nextRoundKey = questionKeyOf(session);
    npcRoundKey = nextRoundKey;

    getActivePlayers()
      .filter((player) => !player.isLocal)
      .forEach((player, index) => {
        const delayMs = 1600 + index * 550 + Math.floor(Math.random() * 2200);
        const timeoutId = setTimeout(async () => {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          const live = consensus.getSession();
          if (live.phase !== "question") return;
          const qIdx = live.questionIdx ?? 0;
          if (consensus.isAnswerForRound((live.answers || {})[player.name], qIdx)) return;
          const nextAnswers = {
            ...(live.answers || {}),
            [player.name]: {
              value: buildNpcConsensusAnswer(live.currentQuestion, index),
              timestamp: Date.now(),
              submittedAt: Date.now(),
              questionIdx: qIdx,
              imputed: false,
            },
          };
          await consensus.commitPlay({
            ...live,
            answers: nextAnswers,
          });
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          if (consensus.allAnswersIn()) {
            await beginReveal();
          } else {
            render();
          }
        }, delayMs);
        npcTimers.push(timeoutId);
      });
  }

  async function syncRevealToRemote(revealSession) {
    if (!mp) {
      saveStatePatch({ consensusGame: revealSession });
      return;
    }
    await consensus.commitReveal(revealSession);
  }

  async function goToRevealPending() {
    const live = consensus.getSession();
    if (live.phase === "reveal" || live.phase === "final") return;
    if (live.phase === "reveal-pending") {
      scheduleRevealFromPending();
      return;
    }
    if (writesBlocked()) return;
    if (revealInFlight || revealPendingInFlight) return;
    revealPendingInFlight = true;
    let failed = false;
    try {
      if (mp) {
        await consensus.commitPhase("reveal-pending");
      } else {
        saveStatePatch({
          consensusGame: { ...consensus.getSession(), phase: "reveal-pending" },
        });
      }
    } catch (err) {
      failed = true;
      console.warn("Consensus reveal-pending:", err);
      if (mp && canActAsHost() && mount.isMounted() && mount.isCurrentMount()) {
        await showAppAlert(
          "La révélation n'a pas été lancée. Tout le monde reste sur la question en cours.",
          { title: "Partie", icon: "📡" }
        );
      }
    } finally {
      revealPendingInFlight = false;
    }
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    syncFromSession();
    render();
    if (!failed && !writesBlocked()) scheduleRevealFromPending();
  }

  /** Filet de sécurité hôte : clôt la manche même si un joueur n'a pas validé sa réponse. */
  async function forceReveal() {
    if (mp && !canActAsHost()) return;
    if (writesBlocked()) {
      await showAppAlert(
        "La révélation ne partira pas depuis ce téléphone.",
        { title: "Partie", icon: "📡" }
      );
      return;
    }
    const waiting = consensus.getWaitingPlayers();
    if (waiting.length > 0) {
      captureDraftFromDom();
      const copy = consensusForceRevealCopy({
        waitingNames: waiting.map((player) => player.name),
        localName,
        localValue: consensus.clampValue(draftValue),
      });
      const confirmed = await showAppConfirm(
        copy.confirm,
        {
          title: "Révéler maintenant",
          confirmLabel: "Révéler",
          cancelLabel: "Annuler",
          icon: "🤝",
        }
      );
      if (!confirmed || !mount.isMounted()) return;
    }
    try {
      if (!mp) {
        await fillMissingLocalAnswers();
      } else {
        await commitLocalDraft({ submitted: true });
      }
    } catch (err) {
      console.warn("Consensus force reveal:", err);
      if (mount.isMounted() && mount.isCurrentMount()) render();
      return;
    }
    await beginReveal();
  }

  function scoreFlagsCoherent(session) {
    return Boolean(session?.roundScored) === Boolean(session?.lastRound);
  }

  async function goToReveal() {
    if (revealInFlight) return;
    if (writesBlocked()) return;
    const live = consensus.getSession();
    if (live.phase !== "question" && live.phase !== "reveal-pending") return;
    const expectedIdx = live.questionIdx ?? 0;
    const expectedPhase = live.phase;
    revealInFlight = true;
    clearNpcTimers();
    clearRevealPending();
    let syncFailed = false;
    try {
      let base = live;
      if (mp) {
        const row = await refreshGameSession().catch(() => null);
        const remote = row?.state?.consensus;
        if (remote) base = consensusFromRemote(remote);
      }
      if ((base.questionIdx ?? 0) !== expectedIdx || base.phase === "reveal" || base.phase === "final") {
        return;
      }
      if (base.phase !== expectedPhase && base.phase !== "reveal-pending" && base.phase !== "question") {
        return;
      }
      if (!scoreFlagsCoherent(base)) {
        syncFailed = true;
        return;
      }
      const scored = consensus.scoreRound(base);
      const revealSession = { ...scored, phase: "reveal" };
      await syncRevealToRemote(revealSession);
    } catch (err) {
      syncFailed = true;
      console.warn("Consensus reveal:", err);
    } finally {
      revealInFlight = false;
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      if (syncFailed && mp && canActAsHost()) {
        await showAppAlert(
          "Les résultats n'ont pas été montrés aux autres. Ils restent sur la question en cours.",
          { title: "Partie", icon: "📡" }
        );
      }
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      syncFromSession();
      render();
    }
  }

  async function openConsensusSetup(configSession) {
    if (writesBlocked()) {
      await showAppAlert(
        "Les réglages n'ont pas été changés.",
        { title: "Partie", icon: "📡" }
      );
      return;
    }
    if (mp) {
      if (!isLobbyHost()) {
        await showAppAlert("Seul l'hôte peut modifier les réglages.", {
          title: "Action réservée",
          icon: "👑",
        });
        return;
      }
      try {
        await guardConsensusServerWrite("prep", () =>
          startGameSession("consensus", "consensus-prep", {
            consensus: consensusToRemote(configSession),
          })
        );
      } catch (err) {
        console.warn("Consensus prep:", err);
        return;
      }
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      navigate("consensus-prep", {
        navStack: ["home", "lobby", "game-select", "consensus-prep"],
      });
      return;
    }

    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    saveStatePatch({ consensusGame: configSession });
    navigate("consensus-prep", {
      navStack: ["home", "lobby", "game-select", "consensus-prep"],
    });
  }

  async function replayConsensus() {
    if (writesBlocked()) {
      await showAppAlert(
        "La partie n'a pas été relancée.",
        { title: "Partie", icon: "📡" }
      );
      return;
    }
    const replaySession = consensus.buildReplaySession(consensus.getSession());
    const started = consensus.createStartedSession(replaySession);
    if (!started.ok) {
      await showAppAlert(
        `Il manque ${started.missing} question(s) pour relancer ${started.requested} manche(s).`,
        {
          title: "Banque insuffisante",
          icon: "🤝",
        }
      );
      return;
    }

    if (mp) {
      if (!isLobbyHost()) {
        await showAppAlert("Seul l'hôte peut relancer la partie.", {
          title: "Action réservée",
          icon: "👑",
        });
        return;
      }
      try {
        await guardConsensusServerWrite("restart", () =>
          startGameSession("consensus", "consensus", {
            consensus: consensusToRemote(started.session),
          })
        );
      } catch (err) {
        console.warn("Consensus replay:", err);
        if (mount.isMounted() && mount.isCurrentMount()) render();
        return;
      }
    } else {
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      saveStatePatch({ consensusGame: started.session });
      await setLobbyPlaying("consensus");
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      navigate("consensus", {
        navStack: ["home", "lobby", "game-select", "consensus"],
      });
    }
  }

  async function finishConsensusGame() {
    if (mp && !canActAsHost()) return;
    if (writesBlocked()) return;

    clearNpcTimers();
    clearRevealPending();

    const live = consensus.getSession();
    // Podium affiché sur l'écran résultats (plus de phase intermédiaire).
    if (!live.podiumApplied) {
      const claimed = {
        ...live,
        phase: "final",
        podiumApplied: true,
      };
      if (mp) {
        try {
          // Audit Consensus n°2 : seulement ce qui change. Le serveur refuse
          // `currentQuestion` chez l'hôte remplaçant ; le reste y est déjà.
          await consensus.commitPlay({ phase: "final", podiumApplied: true });
        } catch (err) {
          console.warn("Consensus final:", err);
          if (!mount.isMounted() || !mount.isCurrentMount()) return;
          await showAppAlert(isNotHostError(err) ? HOST_ONLY_LABEL : "Vérifie ta connexion réseau et réessaie", {
            title: "Partie",
            icon: isNotHostError(err) ? "👑" : "📡",
          });
          render();
          return;
        }
      } else {
        saveStatePatch({ consensusGame: claimed });
      }

      if (!mp) {
        const standings = consensus.applyLobbyPodium(consensus.getSession());
        recordConsensusPlayed();
        setLastGame({
          gameId: "consensus",
          title: "Consensus",
          summary: `${standings.length} joueur(s) · ${formatWinnersLabel(standings)}`,
          standings: serializeLastGameStandings(standings),
        });
      }
    }

    if (mp) {
      // Points de soirée : ajoutés par le serveur, une fois par partie, même si
      // c'est le remplaçant qui termine (avant : perdus pour les autres joueurs).
      // Appelé à chaque essai : sans effet si c'est déjà fait.
      try {
        await finalizeEveningScoresOnServer("consensus");
      } catch (err) {
        console.warn("Consensus points de soirée:", err);
        if (!mount.isMounted() || !mount.isCurrentMount()) return;
        await showAppAlert(isNotHostError(err) ? HOST_ONLY_LABEL : "Vérifie ta connexion réseau et réessaie", {
          title: "Partie",
          icon: isNotHostError(err) ? "👑" : "📡",
        });
        render();
        return;
      }
      if (!mount.isMounted() || !mount.isCurrentMount()) return;
      const standings = consensus.getPodiumAwards(
        consensus.buildStandings(consensus.getSession().matchScores || {})
      );
      setLastGame({
        gameId: "consensus",
        title: "Consensus",
        summary: `${standings.length} joueur(s) · ${formatWinnersLabel(standings)}`,
        standings: serializeLastGameStandings(standings),
      });
    }

    await showEveningResults();
  }

  /** Emplacement de l'animation du classement final : un par partie (même deck). */
  function finalRankingSlot(session) {
    const deckKey = (session.deck || [])
      .map((q) => q?.id ?? q?.text ?? q?.question ?? "")
      .join("|");
    return `consensus-final:${deckKey}`;
  }

  /**
   * Invités : l'hôte enregistre seul le podium (finishConsensusGame). On le garde
   * aussi chez l'invité, sinon l'écran Résultats n'a pas de podium pour lui.
   * Une seule fois par classement (setLastGame relance l'animation du podium).
   */
  let rememberedFinalSig = "";
  function rememberFinalStandings(standings) {
    if (!mp || canActAsHost() || !standings.length) return;
    const sig = standings.map((p) => `${p.name}:${p.score}`).join("|");
    if (sig === rememberedFinalSig) return;
    rememberedFinalSig = sig;
    setLastGame({
      gameId: "consensus",
      title: "Consensus",
      summary: `${standings.length} joueur(s) · ${formatWinnersLabel(standings)}`,
      standings: serializeLastGameStandings(standings),
    });
  }

  function finalConsensusSession() {
    return {
      ...consensus.getSession(),
      phase: "final",
      podiumApplied: true,
    };
  }

  /** Envoi de la fin de partie (même contenu au premier essai et aux reprises). */
  function completeConsensusOnServer() {
    return completeGameSession({
      gameId: "consensus",
      screen: "results",
      state: { consensus: consensusToRemote(finalConsensusSession()) },
    });
  }

  /**
   * Reprise après un échec d'envoi de la fin de partie : relit la session, puis
   * rejoint les résultats (déjà enregistrés) ou renvoie la fin de partie.
   */
  async function recheckConsensusComplete() {
    const outcome = await resumeConsensusComplete({
      readSession: () => refreshGameSession(),
      complete: completeConsensusOnServer,
    });
    if (!mount.isMounted() || !mount.isCurrentMount()) return;
    if (outcome.done) {
      ensurePostGameScreen("results", { from: "consensus", gameId: "consensus" });
      return;
    }
    await showAppAlert("Vérifie ta connexion réseau et réessaie", {
      title: "Partie",
      icon: "📡",
    });
    if (!mount.isMounted() || !mount.isCurrentMount()) return;
    render();
  }

  async function showEveningResults() {
    const finalSession = finalConsensusSession();

    clearNpcTimers();
    clearRevealPending();

    if (mp) {
      if (!canActAsHost()) return;
      if (hasConsensusCompleteMarker()) {
        await recheckConsensusComplete();
        return;
      }
      if (writesBlocked()) return;
      try {
        await guardConsensusServerWrite("complete", completeConsensusOnServer);
        ensurePostGameScreen("results", { from: "consensus", gameId: "consensus" });
      } catch (e) {
        if (e?.code === "CONSENSUS_WRITE_BLOCKED") return;
        // Fin de partie pas confirmée : l'hôte reste sur « Partie terminée » (comme
        // les invités) avec le bandeau de reprise. Avant, il partait seul aux résultats.
        console.warn("REVEAL completeGameSession:", e);
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        await showAppAlert("Vérifie ta connexion réseau et réessaie", {
          title: "Partie",
          icon: "📡",
        });
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        render();
      }
      return;
    }

    await setLobbyWaiting();
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    saveStatePatch({ consensusGame: finalSession });
    navigate("results", { navStack: ["home", "lobby", "game-select", "results"] });
  }

  function render() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    const roundChanged = syncFromSession();
    if (!roundChanged) captureDraftFromDom();
    const session = consensus.getSession();
    const totalQuestions = session.deck?.length || 0;
    const standings = consensus.getPodiumAwards(
      consensus.buildStandings(matchScores || session.matchScores || {})
    );

    if (phase === "question") {
      const qKey = questionRenderKey(session);
      if (qKey === lastQuestionRenderKey && app.querySelector("#consensus-slider")) {
        patchQuestionPhaseChrome(session);
        return;
      }
      lastQuestionRenderKey = qKey;
    } else {
      lastQuestionRenderKey = "";
    }

    const scrollEl = app.querySelector(".page--scroll");
    const scrollToTop = shouldScrollToTop();
    const scrollTop = scrollToTop ? 0 : scrollEl?.scrollTop ?? 0;

    let phaseHtml = "";
    if (phase === "question") {
      phaseHtml = `
        ${renderConsensusQuestion({
          question: currentQuestion,
          questionIdx,
          totalQuestions,
          value: draftValue,
          answerState: answerState(),
          answerLocked: answerState() === "submitted",
          waitingMessage: waitingMessage(),
          interactionBlocked: writesBlocked(),
          blockedMessage: waitingMessage(),
        })}
        <div data-consensus-live-board>
          ${renderConsensusScoreboard({
            standings,
            title: "Classement de la partie",
          })}
        </div>
        ${
          !mp || canActAsHost()
            ? consensusForceRevealChromeHtml(session)
            : ""
        }`;
    } else if (phase === "reveal-pending") {
      phaseHtml = `
        <div class="truth-meter__suspense consensus-pending">
          <p class="truth-meter__suspense-title">Le groupe se révèle…</p>
          <p class="hint">On compare toutes les réponses pour faire émerger la perception collective.</p>
          <div class="truth-meter__suspense-pulse" aria-hidden="true"></div>
        </div>`;
    } else if (viewPhase() === "reveal") {
      // Dernière question : classement de la partie avec podium pour tout le monde
      // (comme Hold Up), avant que l'hôte n'envoie tout le monde aux résultats.
      const isLastQuestion = questionIdx >= totalQuestions - 1;
      if (isLastQuestion) rememberFinalStandings(standings);
      phaseHtml = `
        ${renderConsensusResults({
          question: currentQuestion,
          answers,
          lastRound,
          players: getActivePlayers(),
        })}
        ${
          isLastQuestion
            ? renderConsensusFinalRanking({ standings, slot: finalRankingSlot(session) })
            : ""
        }
        <div class="reveal-mid-action">
        ${
          !mp || canActAsHost()
            ? `<button type="button" class="btn btn-primary btn--spaced" id="btn-consensus-next">
                ${isLastQuestion ? "Voir les résultats →" : "Question suivante →"}
              </button>`
            : `<p class="hint">${isLastQuestion ? "L'hôte affiche les résultats…" : "En attente de l'hôte pour la suite…"}</p>`
        }
        </div>
        ${
          isLastQuestion
            ? ""
            : renderConsensusScoreboard({
                standings,
                title: "Classement en direct",
                deltaMap: lastRound?.deltas || {},
              })
        }`;
    } else {
      // Legacy : session encore en phase final → bascule vers résultats.
      phaseHtml = `
        <div class="card card--highlight consensus-final">
          <p class="label-upper label-upper--gold">🤝 Consensus</p>
          <h3 class="section-title">Partie terminée</h3>
          <p class="hint">Le podium s'affiche dans les résultats de la soirée.</p>
          ${
            !mp || canActAsHost()
              ? `<button type="button" class="btn btn-primary btn--spaced" data-consensus-action="show-results">Voir les résultats</button>`
              : `<p class="hint">En attente de l'hôte pour afficher les résultats…</p>`
          }
          ${
            !mp || isLobbyHost()
              ? `<div class="btn-row consensus-final__actions">
                  <button type="button" class="btn btn-secondary" data-consensus-action="replay">Rejouer</button>
                  <button type="button" class="btn btn-accent" data-consensus-action="change-settings">Changer réglages</button>
                </div>`
              : ""
          }
        </div>
        ${renderConsensusScoreboard({
          standings,
          title: "Classement final Consensus",
        })}`;
    }

    app.innerHTML = pageShell({
      backTarget: "back",
      scroll: true,
      content: `
        <div class="game-header">
          <div class="dots">
            ${(session.deck || [])
              .map(
                (_, index) => `
              <span class="dot ${index === questionIdx ? "dot--active" : index < questionIdx ? "dot--done" : ""}"></span>`
              )
              .join("")}
          </div>
          <span class="muted">${Math.min(questionIdx + 1, Math.max(totalQuestions, 1))}/${Math.max(totalQuestions, 1)}</span>
        </div>
        ${gamePlayTitleHtml("consensus-prep", { title: "CONSENSUS" })}
        ${recoveryBannerHtml()}
        ${phaseHtml}
        ${gameExitBarHtml()}
      `,
    });

    bindNav(app);
    bindExitGame(app);
    app.querySelector("#btn-consensus-recheck")?.addEventListener("click", () => {
      void rereadSharedConsensus();
    });
    if (writesBlocked()) scheduleStaleMarkerResume();

    const newScrollEl = app.querySelector(".page--scroll");
    if (newScrollEl) newScrollEl.scrollTop = scrollTop;
    if (scrollToTop) {
      requestAnimationFrame(() => {
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        scrollPageToTop();
      });
    }
    lastRenderedPhase = viewPhase();
    lastRenderedQuestionIdx = questionIdx;

    if (phase === "question") {
      const answerLocked = answerState() === "submitted" || writesBlocked();
      bindConsensusSlider(app, {
        disabled: answerLocked,
        value: draftValue,
        roundKey,
        onInput: (value) => {
          draftValue = value;
        },
      });
      const submitBtn = app.querySelector("#btn-consensus-submit");
      if (submitBtn && writesBlocked()) submitBtn.disabled = false;
      submitBtn?.addEventListener("click", async () => {
        if (writesBlocked()) {
          await rereadSharedConsensus();
          return;
        }
        if (answerState() === "submitted") return;
        try {
          const committed = await commitLocalDraft({ submitted: true });
          if (!committed) return;
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          if (writesBlocked()) return;
          if (
            consensus.getSession().phase === "question" &&
            consensus.allAnswersIn() &&
            (!mp || canActAsHost())
          ) {
            await beginReveal();
          } else {
            render();
          }
        } catch (err) {
          console.warn("Consensus answer:", err);
          if (!mount.isMounted() || !mount.isCurrentMount()) return;
          render();
        }
      });
      app.querySelector("#btn-consensus-force")?.addEventListener("click", () => {
        void forceReveal();
      });
    }

    app.querySelector("#btn-consensus-next")?.addEventListener("click", withClickLock(async () => {
      if (writesBlocked()) {
        await rereadSharedConsensus();
        return;
      }
      try {
        if (questionIdx < totalQuestions - 1) {
          await consensus.startQuestion(questionIdx + 1);
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          render();
          return;
        }
        await finishConsensusGame();
      } catch (err) {
        console.warn("Consensus next:", err);
        if (!mount.isMounted() || !mount.isCurrentMount()) return;
        await showAppAlert(isNotHostError(err) ? HOST_ONLY_LABEL : "Vérifie ta connexion réseau et réessaie", {
          title: "Partie",
          icon: isNotHostError(err) ? "👑" : "📡",
        });
        render();
      }
    }));

    app.querySelectorAll("[data-consensus-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.getAttribute("data-consensus-action");
        if (action === "show-results") {
          await showEveningResults();
          return;
        }
        if (action === "replay") {
          await replayConsensus();
          return;
        }
        if (action === "change-settings") {
          await openConsensusSetup(consensus.buildReplaySession(consensus.getSession()));
          return;
        }
        if (action === "back-select") {
          if (mp) {
            await returnToGameSelect();
          } else {
            await goToGameSelect();
          }
        }
      });
    });

    if (phase === "question") {
      const nextRoundKey = questionKeyOf(session);
      if (!mp && nextRoundKey !== npcRoundKey) {
        scheduleLocalNpcAnswers();
      }
    } else {
      clearNpcTimers();
    }
  }

  function shouldSkipFullRender(prevPhase, prevQuestion) {
    if (phase !== prevPhase || questionIdx !== prevQuestion) return false;
    if (phase === "reveal-pending") return true;
    if (phase === "question") {
      const session = consensus.getSession();
      return questionRenderKey(session) === lastQuestionRenderKey;
    }
    return false;
  }

  let lastAckedActingHostToken = getActingHostUiRefreshToken();

  const unsub = onGameSessionChange((row) => {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (stopGameSessionListenerOnPostGame(row, { cleanup: () => {
      // Fin de partie bien arrivée au serveur : plus de raison de bloquer ce téléphone.
      releaseConsensusCompleteMarkerIfPostGame(row);
      clearNpcTimers();
      clearRevealPending();
      if (renderTimer) clearTimeout(renderTimer);
    } })) return;

    const prevPhase = phase;
    const prevQuestion = questionIdx;
    const ahTokenNow = getActingHostUiRefreshToken();
    const actingHostUiRefresh = needsActingHostUiRefresh(
      lastAckedActingHostToken,
      ahTokenNow
    );
    const roundChanged = syncFromSession();
    if (!roundChanged) captureDraftFromDom();
    if (
      phase === "question" &&
      canActAsHost() &&
      consensus.allAnswersIn() &&
      !writesBlocked() &&
      !revealInFlight &&
      !revealPendingInFlight &&
      !revealPendingTimeoutId
    ) {
      void beginReveal();
    }
    if (phase === "reveal-pending" && !writesBlocked()) {
      scheduleRevealFromPending();
    }
    const skipFull = shouldSkipFullRender(prevPhase, prevQuestion);
    arch03AhLogSkipDecision("consensus", {
      decision: skipFull && !actingHostUiRefresh ? "skip-full-render" : "full-render",
      skipFull,
      actingHostUiRefresh,
      canActAsHost: canActAsHost(),
      phase,
    });
    if (skipFull && !actingHostUiRefresh) {
      if (phase === "question") patchQuestionPhaseChrome(consensus.getSession());
      return;
    }
    const phaseChanged = prevPhase !== phase;
    const questionChanged =
      phase === "question" && questionIdx !== lastRenderedQuestionIdx;
    scheduleRender({
      force: phaseChanged || phase !== "question" || actingHostUiRefresh,
      scrollTop: phaseChanged || questionChanged,
    });
    lastAckedActingHostToken = ahTokenNow;
  });

  // Départ d'un joueur : la liste des membres change sans que la partie change.
  const unsubLobby = mp
    ? onLobbyBundleUpdated(() => {
        if (!mount.isMounted() || !mount.isCurrentMount()) return;
        maybeRevealWhenAllPresentAnswered();
        if (phase === "question") scheduleRender();
      })
    : () => {};

  render();
  lastAckedActingHostToken = getActingHostUiRefreshToken();
  maybeRevealWhenAllPresentAnswered();
  const unsubscribeLaunchEnded = subscribeConsensusLaunchEnded(() => {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    render();
  });

  if (
    mp &&
    canActAsHost() &&
    !consensusLobbyWriteBlocked() &&
    consensus.getSession().phase === "reveal-pending"
  ) {
    scheduleRevealFromPending();
  }

  return () => {
    mount.dispose();
    clearNpcTimers();
    clearRevealPending();
    if (renderTimer) clearTimeout(renderTimer);
    if (staleMarkerTimerId) clearTimeout(staleMarkerTimerId);
    unsub();
    unsubLobby();
    unsubscribeLaunchEnded();
  };
}
