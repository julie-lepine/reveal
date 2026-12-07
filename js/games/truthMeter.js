import {
  TRUTH_METER_VOTE_TIMER_SEC,
  TRUTH_METER_DISPLAY_SEC,
  TRUTH_METER_REVEAL_PENDING_MS,
  TRUTH_METER_REVEAL_HOLD_SEC,
  TRUTH_METER_INTERMISSION_SEC,
  TRUTH_METER_BLUFF_GAP,
  TRUTH_METER_EXAMPLES,
} from "../../data/truthMeter.js";
import {
  getTruthMeterEntryScreen,
  getTruthMeterSession,
  getCurrentAuthor,
  getCurrentTruthMeterAuthorUid,
  getTruthMeterAuthorStatusNow,
  isLocalTruthMeterAuthorNow,
  getVoterNames,
  truthLabel,
  validateAffirmation,
  commitTruthMeterAffirmation,
  commitTruthMeterPlay,
  commitTruthMeterVote,
  commitTruthMeterReveal,
  allTruthMeterVotesIn,
  countConfirmedTruthMeterVoterVotes,
  simulateTruthMeterVotes,
  computeRoundMetrics,
  filterVoterVotes,
  skipTruthMeterAuthorRound,
  finishTruthMeterGameSession,
  resolveConfirmedTruthMeterVote,
  mapTruthMeterRevealRpcError,
  applyTruthMeterEveningFromLastRound,
} from "../core/truthMeterSession.js";
import { tm02Log, tm02QaLog } from "../core/truthMeterIdentity.js";
import { awardTruthMeterRound, EVENING_POINTS } from "../core/scoring.js";
import {
  applyMatchScoreDeltas,
  gameCumulativeScoresHtml,
  refreshGameScoresBox,
} from "../core/gameScores.js";
import { getActivePlayers } from "../core/players.js";
import { getLocalDisplayName, recordTruthMeterPlayed, setLastGame } from "../core/state.js";
import {
  NEXT_ROUND_FAILED_LABEL,
  POST_GAME_FINISH_FAILED_LABEL,
  REVEAL_FAILED_LABEL,
  hostFailedLabel,
  noteHostActionError,
} from "../core/postGameFinish.js";
import { setLobbyPlaying, setLobbyWaiting } from "../core/lobby.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { createMountGuard } from "../core/mountLifecycle.js";
import { navigate } from "../core/router.js";
import { escapeHtml, pageShell } from "../core/ui.js";
import { gameTitleHtml } from "../core/gameTitle.js";
import { bindNav } from "../screens/nav.js";
import { gameExitBarHtml, bindExitGame } from "../core/exitGame.js";
import { watchLobbyDepartures } from "../core/lobbyDepartureWatch.js";
import {
  isGameSyncActive,
  canActAsHost,
  isLobbyHost,
  onGameSessionChange,
  getActingHostUiRefreshToken,
  needsActingHostUiRefresh,
  stopGameSessionListenerOnPostGame,
  refreshGameSession,
} from "../core/gameSync.js";
import { arch03AhLogSkipDecision } from "../core/arch03ActingHostDebug.js";

import { serializeLastGameStandings } from "../core/lastGamePodium.js";
import { currentGameStandings } from "../core/gameScores.js";
function sliderBlockHtml({
  id,
  value = 50,
  disabled = false,
  hint,
  question,
}) {
  const v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  return `
    <div class="truth-meter__slider-wrap">
      ${question ? `<p class="truth-meter__question">${escapeHtml(question)}</p>` : ""}
      <p class="truth-meter__pct" id="${id}-pct">${v}%</p>
      <p class="truth-meter__label" id="${id}-label">${truthLabel(v)}</p>
      <div class="truth-meter__range-labels">
        <span>Faux</span>
        <span>Vrai</span>
      </div>
      <input type="range" class="truth-meter__range" id="${id}" min="0" max="100" step="1" value="${v}"
        ${disabled ? "disabled" : ""} />
      ${hint ? `<p class="hint truth-meter__hint">${escapeHtml(hint)}</p>` : ""}
    </div>`;
}

function blurAffirmationInput(container) {
  const textEl = container?.querySelector("#affirmation-text");
  if (textEl && document.activeElement === textEl) textEl.blur();
}

function clampPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 50;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function bindSlider(app, id, { onInput, disabled, onInteract } = {}) {
  const input = app.querySelector(`#${id}`);
  const wrap = input?.closest(".truth-meter__slider-wrap");
  if (!input || !wrap || disabled) return;

  const pctEl = app.querySelector(`#${id}-pct`);
  const labelEl = app.querySelector(`#${id}-label`);

  const update = () => {
    const v = Number(input.value);
    if (pctEl) pctEl.textContent = `${v}%`;
    if (labelEl) labelEl.textContent = truthLabel(v);
    onInput?.(v);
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
    input.addEventListener("focus", () => blurAffirmationInput(app));
  }

  if (wrap.dataset.dragBound !== "1") {
    wrap.dataset.dragBound = "1";
    wrap.addEventListener("pointerdown", (e) => {
      if (input.disabled) return;
      if (e.target.closest("button")) return;
      blurAffirmationInput(app);
      onInteract?.();
      // On ne capture pas tout de suite : on attend de savoir si le geste est
      // horizontal (réglage du slider) ou vertical (scroll de la page).
      const startX = e.clientX;
      const startY = e.clientY;
      const DRAG_THRESHOLD = 6;
      let mode = "pending";

      function cleanup() {
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
        document.removeEventListener("pointercancel", onCancel);
      }

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (mode === "pending") {
          if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
          if (Math.abs(dy) > Math.abs(dx)) {
            mode = "scroll";
            cleanup();
            return;
          }
          mode = "drag";
          input.setPointerCapture?.(ev.pointerId);
        }
        if (ev.cancelable) ev.preventDefault();
        setFromClientX(ev.clientX);
      };
      const onUp = (ev) => {
        if (mode === "drag") input.releasePointerCapture?.(ev.pointerId);
        else if (mode === "pending") setFromClientX(ev.clientX);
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

export function mountTruthMeter(app) {
  if (!requireLobbyPlay()) return null;

  const entry = getTruthMeterEntryScreen();
  if (entry !== "truthmeter") {
    navigate(entry);
    return null;
  }

  void setLobbyPlaying("truthmeter").catch(() => {});

  let phase = "writing";
  let roundIdx = 0;
  let affirmation = null;
  let authorEstimate = null;
  let votes = {};
  let myVote = null;
  let draftEstimate = 50;
  let draftText = "";
  let lastAward = null;
  let roundScored = false;
  let revealAnimId = null;
  let authorRevealed = false;
  let voteCommitInFlight = null;
  /** @type {Promise<unknown>|null} */
  let voteCommitPromise = null;
  /** Snapshot des votes déjà peints (détecte les votes distants après applyRemoteSession). */
  let lastRenderedVotesJson = JSON.stringify({});
  let displayTimeoutId = null;
  let revealPendingTimeoutId = null;
  let nextRoundInFlight = false;
  /** Hôte : la fin de partie n'est pas partie (message sous le bouton). */
  let finishFailed = false;
  /** Hôte : le dernier « Joueur suivant » n'est pas parti. */
  let nextRoundFailed = false;
  /**
   * Hôte : la révélation (« Calcul du TruthMeter… ») a échoué. Message + bouton
   * « Réessayer » ; plus de nouvel essai automatique tant qu'il n'a pas appuyé
   * (avant : une fenêtre d'alerte revenait toutes les secondes).
   * @type {string|null}
   */
  let revealFailedMessage = null;
  let revealInFlight = false;
  let authorFocusRound = -1;
  let suppressAuthorAutoFocus = false;
  const mount = createMountGuard();
  // Affichage cosmétique uniquement - identité métier = UID (isLocalTruthMeterAuthorNow).
  const localName = getLocalDisplayName();
  const mp = isGameSyncActive();

  const totalRounds = () => getTruthMeterSession().authorOrder?.length || getActivePlayers().length;

  function isAuthorNow() {
    return isLocalTruthMeterAuthorNow();
  }

  function authorLabel() {
    return getCurrentAuthor() || affirmation?.author || "Un joueur";
  }

  function authorUnresolved() {
    const r = getCurrentTruthMeterAuthorUid();
    return Boolean(r?.unresolved);
  }

  function canShowSkipAbsent() {
    if (!(!mp || canActAsHost())) return false;
    const st = getTruthMeterAuthorStatusNow();
    return st.status === "resolved-absent";
  }

  function cancelRevealAnim() {
    if (revealAnimId) {
      cancelAnimationFrame(revealAnimId);
      revealAnimId = null;
    }
  }

  function syncFromSession() {
    const s = getTruthMeterSession();
    if (s.roundIdx != null) roundIdx = s.roundIdx;
    if (s.phase) phase = s.phase;
    affirmation = s.affirmation || null;
    authorEstimate = s.authorEstimate;
    votes = { ...(s.votes || {}) };
    // myVote = confirmation distante uniquement (01A) - pas le pending in-flight.
    myVote = resolveConfirmedTruthMeterVote(s, localName);
    roundScored = Boolean(s.roundScored);
  }

  function myConfirmedVote() {
    return resolveConfirmedTruthMeterVote(getTruthMeterSession(), localName);
  }

  function displayVoteValue() {
    const confirmed = myConfirmedVote();
    if (confirmed != null) return confirmed;
    if (voteCommitInFlight != null) return voteCommitInFlight;
    return draftEstimate;
  }

  /** Votes confirmés session pour scoring UI reveal (sans draft pending). */
  function confirmedVoterVotes() {
    const author = authorLabel();
    return filterVoterVotes({ ...(getTruthMeterSession().votes || {}) }, author);
  }

  function votesForAward() {
    const author = authorLabel();
    let fromSession = { ...(getTruthMeterSession().votes || {}) };
    // In-flight confirmé en cours d'envoi : utile pour ensureLocal / force reveal local,
    // pas pour le compteur hôte (voir countConfirmedTruthMeterVoterVotes).
    if (voteCommitInFlight != null && fromSession[localName] == null && !isAuthorNow()) {
      fromSession[localName] = voteCommitInFlight;
    }
    if (
      fromSession[localName] == null &&
      !isAuthorNow() &&
      phase === "voting"
    ) {
      const pending = getPendingVoteValue();
      if (Number.isFinite(pending)) fromSession[localName] = pending;
    }
    if (!mp && Object.keys(fromSession).length === 0 && Object.keys(votes).length > 0) {
      fromSession = { ...votes };
    }
    return filterVoterVotes(fromSession, author);
  }

  function allVotesReadyForReveal() {
    if (allTruthMeterVotesIn()) return true;
    if (isAuthorNow()) return allTruthMeterVotesIn();
    const merged = { ...(getTruthMeterSession().votes || {}) };
    if (voteCommitInFlight != null) merged[localName] = voteCommitInFlight;
    const voters = getVoterNames();
    return voters.every((n) => merged[n] != null && Number.isFinite(merged[n]));
  }

  async function ensureLocalVoteCommitted() {
    if (isAuthorNow()) return;
    if (voteCommitPromise) {
      try {
        await voteCommitPromise;
      } catch {
        /* alerte déjà gérée par le commit en vol */
      }
    }
    if (myConfirmedVote() != null) return;
    if (phase !== "voting") return;
    const choice = getPendingVoteValue();
    if (!Number.isFinite(choice)) return;
    if (mp) {
      voteCommitInFlight = choice;
      voteCommitPromise = commitTruthMeterVote(choice);
      try {
        await voteCommitPromise;
      } catch {
        /* compensation + alerte dans commitTruthMeterVote */
      } finally {
        voteCommitInFlight = null;
        voteCommitPromise = null;
      }
    } else {
      myVote = choice;
      votes = { ...votes, [localName]: choice };
    }
  }

  function alreadyScoredThisRound() {
    return roundScored || Boolean(getTruthMeterSession().roundScored);
  }

  function scheduleRevealFromPending() {
    if (revealPendingTimeoutId || revealInFlight || phase !== "reveal-pending") return;
    if (mp && !canActAsHost()) return;
    // Échec précédent : on attend « Réessayer » (pas de boucle d'essais / d'alertes).
    if (revealFailedMessage) return;
    revealPendingTimeoutId = setTimeout(() => {
      revealPendingTimeoutId = null;
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      void transitionToReveal();
    }, TRUTH_METER_REVEAL_PENDING_MS);
  }

  function playerMeta(name) {
    const p = getActivePlayers().find((x) => x.name === name);
    return { color: p?.color || "#A78BFA", emoji: p?.emoji || "🎭" };
  }

  function spreadHtml(votesMap, showAuthor) {
    const author = authorLabel();
    const rows = Object.entries(votesMap)
      .filter(([name]) => name !== author)
      .map(([name, v]) => {
        const meta = playerMeta(name);
        return `
          <div class="truth-meter__spread-row">
            <span class="truth-meter__spread-name">${escapeHtml(name)}</span>
            <div class="truth-meter__spread-track">
              <span class="truth-meter__spread-dot" style="left:${v}%;background:${escapeHtml(meta.color)}"></span>
            </div>
            <span class="truth-meter__spread-val">${v}%</span>
          </div>`;
      })
      .join("");

    const authorRow =
      showAuthor && author && authorEstimate != null
        ? `
        <div class="truth-meter__spread-row truth-meter__spread-row--author">
          <span class="truth-meter__spread-name">${escapeHtml(author)} (auteur)</span>
          <div class="truth-meter__spread-track">
            <span class="truth-meter__spread-dot truth-meter__spread-dot--author" style="left:${authorEstimate}%"></span>
          </div>
          <span class="truth-meter__spread-val">${authorEstimate}%</span>
        </div>`
        : "";

    return `
      <div class="truth-meter__spread" id="truth-reveal-spread">
        ${rows}
        ${authorRow}
      </div>`;
  }

  function closestVoterNames(metrics) {
    if (Array.isArray(metrics.closeVoters) && metrics.closeVoters.length) {
      return metrics.closeVoters.filter(Boolean);
    }
    return metrics.mindReader ? [metrics.mindReader] : [];
  }

  function revealAwardLinesHtml(metrics, aff) {
    const awardLine = metrics.bluffWin
      ? `<p class="hint">🎭 Bluff réussi ! Écart <strong>${metrics.gap}</strong> - <strong>${escapeHtml(aff.author)}</strong> +${EVENING_POINTS.BONUS} pts</p>`
      : `<p class="hint">Écart avec le groupe : <strong>${metrics.gap}</strong></p>`;
    const names = closestVoterNames(metrics);
    const label = names.length > 1 ? "Les plus proches" : "Le plus proche";
    const mindLine = names.length
      ? `<p class="hint">🧠 ${label} : <strong>${names.map((name) => escapeHtml(name)).join(", ")}</strong> +${EVENING_POINTS.WIN} pts</p>`
      : "";
    return awardLine + mindLine;
  }

  function revealMetricsForDisplay() {
    const authorName = affirmation?.author;
    const sessionRound = getTruthMeterSession().lastRound;
    // Affichage reveal : préférer votes confirmés session (pas le draft pending).
    const votesToShow = confirmedVoterVotes();
    return {
      votesToShow,
      metrics: {
        ...buildRevealMetrics(votesToShow, authorName),
        ...(sessionRound || lastAward || {}),
      },
    };
  }

  function refreshRevealDom() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (phase !== "reveal" || !affirmation) return;
    const { votesToShow, metrics } = revealMetricsForDisplay();

    const spreadEl = app.querySelector("#truth-reveal-spread");
    if (spreadEl) {
      spreadEl.outerHTML = spreadHtml(votesToShow, authorRevealed);
    }

    const awardsEl = app.querySelector("#truth-reveal-awards");
    if (awardsEl) {
      awardsEl.innerHTML = revealAwardLinesHtml(metrics, affirmation);
    }

    refreshGameScoresBox(app, {
      gameLabel: "TruthMeter",
      title: "Cumul des scores",
      scores: truthMeterSessionScores(),
    });
  }

  function animateRevealGauge(targetPct) {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    const fill = app.querySelector("#truth-gauge-fill");
    const pctEl = app.querySelector("#truth-gauge-pct");
    const authorPin = app.querySelector("#truth-gauge-author-pin");
    if (!fill || !pctEl) return;

    authorRevealed = false;
    if (authorPin) authorPin.classList.add("hidden");

    const start = performance.now();
    const duration = 900;

    const step = (now) => {
      if (!mount.isMounted() || !mount.isCurrentMount()) {
        revealAnimId = null;
        return;
      }
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      const current = Math.round(targetPct * eased);
      fill.style.width = `${current}%`;
      pctEl.textContent = `${current}%`;
      if (t < 1) {
        revealAnimId = requestAnimationFrame(step);
      } else {
        revealAnimId = null;
        authorRevealed = true;
        if (authorPin) authorPin.classList.remove("hidden");
        refreshRevealDom();
      }
    };
    cancelRevealAnim();
    revealAnimId = requestAnimationFrame(step);
  }

  async function goToRevealPending() {
    if (mp) {
      const live = getTruthMeterSession();
      if (live.phase === "reveal" || live.roundScored) {
        syncFromSession();
        return;
      }
      await commitTruthMeterPlay({
        phase: "reveal-pending",
        voteEndsAt: null,
      });
      return;
    }
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    phase = "reveal-pending";
    render();
    scheduleRevealFromPending();
  }

  function truthMeterSessionScores() {
    return getTruthMeterSession().matchScores || {};
  }

  function buildTruthMeterLastRound(award) {
    if (!award || (!award.deltas || !Object.keys(award.deltas).length)) return null;
    return {
      bluffWin: Boolean(award.bluffWin),
      consensus: Boolean(award.consensus),
      mindReader: award.mindReader || null,
      closeVoters: award.closeVoters || [],
      gap: award.gap,
      groupAvg: award.groupAvg,
      authorPoints: award.authorPoints || 0,
      voterPoints: award.voterPoints || 0,
      deltas: award.deltas || {},
    };
  }

  async function transitionToReveal() {
    if (alreadyScoredThisRound()) {
      if (!mp && phase !== "reveal") {
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        phase = "reveal";
        render();
      }
      return;
    }
    if (mp && !canActAsHost()) return;
    if (revealInFlight) return;

    revealInFlight = true;
    try {
      await ensureLocalVoteCommitted();
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;

      if (mp) {
        // BUG-TRUTHMETER-01B - scoring serveur uniquement (pas de snapshot client).
        if (getTruthMeterSession().phase === "reveal" && alreadyScoredThisRound()) {
          syncFromSession();
          phase = "reveal";
          voteCommitInFlight = null;
          voteCommitPromise = null;
          render();
          const avg = getTruthMeterSession().lastRound?.groupAvg ?? 0;
          authorRevealed = false;
          requestAnimationFrame(() => {
            if (!mount.isMounted()) return;
            if (!mount.isCurrentMount()) return;
            animateRevealGauge(avg);
          });
          return;
        }
        try {
          await commitTruthMeterReveal();
          revealFailedMessage = null;
        } catch (err) {
          const mapped = mapTruthMeterRevealRpcError(err);
          console.warn("REVEAL truthMeter reveal:", mapped);
          noteHostActionError(err);
          // Message sous « Calcul du TruthMeter… » + bouton « Réessayer », au lieu
          // d'une fenêtre d'alerte relancée en boucle toutes les 0,8 s.
          revealFailedMessage = mapped?.message || hostFailedLabel(REVEAL_FAILED_LABEL);
          if (mount.isMounted() && mount.isCurrentMount()) {
            syncFromSession();
            render();
          }
          return;
        }
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        syncFromSession();
        phase = "reveal";
        voteCommitInFlight = null;
        voteCommitPromise = null;
        lastAward = getTruthMeterSession().lastRound || lastAward;
        render();
        const avg = getTruthMeterSession().lastRound?.groupAvg ?? 0;
        authorRevealed = false;
        requestAnimationFrame(() => {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          animateRevealGauge(avg);
        });
        return;
      }

      const author = authorLabel();
      const votesToScore = votesForAward();
      const est = authorEstimate;

      roundScored = true;
      let matchScores = getTruthMeterSession().matchScores || {};
      let lastRound = getTruthMeterSession().lastRound || null;
      if (author && !authorUnresolved()) {
        lastAward = awardTruthMeterRound(votesToScore, author, est);
        matchScores = applyMatchScoreDeltas(matchScores, lastAward.deltas || {});
        lastRound = buildTruthMeterLastRound(lastAward);
      } else if (!lastAward && author) {
        lastAward = {
          ...computeRoundMetrics(votesToScore, est),
          bluffWin: false,
          consensus: false,
          mindReader: null,
          deltas: {},
        };
      }
      await commitTruthMeterPlay({
        phase: "reveal",
        roundScored: true,
        votes: votesToScore,
        voteEndsAt: null,
        matchScores,
        lastRound,
      });

      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      phase = "reveal";
      render();
      const avg = lastAward?.groupAvg ?? computeRoundMetrics(votesToScore, est).groupAvg;
      animateRevealGauge(avg);
    } finally {
      revealInFlight = false;
    }
  }

  async function goToReveal() {
    await transitionToReveal();
  }

  async function startVotingPhase() {
    if (mp && !canActAsHost()) return;
    const endsAt = new Date(Date.now() + TRUTH_METER_VOTE_TIMER_SEC * 1000).toISOString();
    if (mp) {
      await commitTruthMeterPlay({
        phase: "voting",
        votes: {},
        roundScored: false,
        voteEndsAt: endsAt,
      });
      return;
    }
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    phase = "voting";
    myVote = null;
    votes = {};
    render();
  }

  /** Filet de sécurité hôte : clôt la manche même si un votant est absent. */
  async function forceReveal() {
    if (mp && !canActAsHost()) return;
    await ensureLocalVoteCommitted();
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    await goToRevealPending();
  }

  async function startDisplayPhase() {
    if (mp && !canActAsHost()) return;
    if (mp) {
      await commitTruthMeterPlay({ phase: "display", votes: {}, roundScored: false });
      return;
    }
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    phase = "display";
    render();
    setTimeout(() => {
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      if (!mp || canActAsHost()) startVotingPhase();
    }, TRUTH_METER_DISPLAY_SEC * 1000);
  }

  function render() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    syncFromSession();
    const author = authorLabel();
    const total = totalRounds();
    const isAuthor = isAuthorNow();
    const unresolved = authorUnresolved();
    const host = !mp || canActAsHost();
    let phaseHtml = "";

    if (phase === "writing" && unresolved) {
      const resolved = getCurrentTruthMeterAuthorUid();
      tm02Log("legacy-author-unresolved", {
        runId: getTruthMeterSession().runId,
        phase,
        roundIdx,
        reason: resolved.reason || "unresolved",
        legacyValue: resolved.legacyValue || null,
      });
      phaseHtml = `
        <p class="hint truth-meter__waiting">Impossible d’identifier l’auteur de cette manche (session ancienne ou ambiguë).</p>
        <p class="hint">Recharge la session. Ne passe pas l’auteur tant que l’identité n’est pas résolue.</p>`;
      if (host) {
        phaseHtml += `
          <button type="button" class="btn btn-secondary btn--spaced" id="truth-reload-author">
            Recharger la session
          </button>`;
      }
    } else if (phase === "writing") {
      if (isAuthor) {
        phaseHtml = `
          <p class="hint">Tu es l'auteur - écris une affirmation personnelle et place sa vérité.</p>
          <div class="card card--hot">
            <label class="field-label" for="affirmation-text">Ton affirmation</label>
            <textarea class="field-textarea" id="affirmation-text" rows="4" maxlength="200" autocomplete="off"
              placeholder="Ex : J'ai déjà volé quelque chose sans m'en rendre compte"></textarea>
            <p class="hint">Exemples : ${TRUTH_METER_EXAMPLES.slice(0, 2).map((e) => escapeHtml(e)).join(" · ")}</p>
          </div>
          ${sliderBlockHtml({
            id: "author-slider",
            value: draftEstimate,
            question: "Pour toi, cette affirmation est…",
            hint: "0 = Faux · 100 = Vrai (honnête)",
          })}
          <button type="button" class="btn btn-primary btn--spaced" id="btn-submit-affirmation">Envoyer →</button>`;
      } else {
        phaseHtml = `
          <p class="hint truth-meter__waiting">✍️ <strong>${escapeHtml(author || "…")}</strong> écrit son affirmation…</p>`;
        if (canShowSkipAbsent()) {
          phaseHtml += `
          <button type="button" class="btn btn-secondary btn--spaced" id="truth-skip-author">
            Passer cet auteur (absent)
          </button>${finishFailedHtml()}`;
        }
      }
    }

    if (phase === "display" && affirmation) {
      phaseHtml = `
        <div class="card card--hot truth-meter__affirmation-card">
          <p class="label-upper label-upper--hot">Affirmation</p>
          <p class="hot-take-text">"${escapeHtml(affirmation.text)}"</p>
          <p class="hint">- ${escapeHtml(author)}</p>
        </div>
        <p class="hint">${host ? "Le vote commence dans un instant…" : "Le vote va commencer…"}</p>`;
    }

    if (phase === "voting" && affirmation) {
      const confirmedVote = myConfirmedVote();
      const sendingVote = voteCommitInFlight != null;
      const voteLocked = confirmedVote != null;
      const controlsDisabled = voteLocked || sendingVote;
      let voteHint = "0 = Faux · 100 = Vrai";
      if (sendingVote) voteHint = "Envoi de ton vote…";
      else if (voteLocked) voteHint = "Vote enregistré - en attente des autres…";
      if (isAuthor) {
        phaseHtml = `
          <div class="card card--hot truth-meter__affirmation-card">
            <p class="hot-take-text">"${escapeHtml(affirmation.text)}"</p>
          </div>
          <p class="hint truth-meter__waiting">Les autres jugent ton affirmation…</p>`;
      } else {
        phaseHtml = `
          <div class="card card--hot truth-meter__affirmation-card">
            <p class="hot-take-text">"${escapeHtml(affirmation.text)}"</p>
            <p class="hint">- ${escapeHtml(author)}</p>
          </div>
          ${sliderBlockHtml({
            id: "vote-slider",
            value: displayVoteValue() ?? 50,
            disabled: controlsDisabled,
            question: "À quel point tu crois cette affirmation ?",
            hint: voteHint,
          })}
          <button type="button" class="btn btn-primary btn--spaced" id="btn-confirm-vote"
            ${controlsDisabled ? "disabled" : ""}>${
              sendingVote ? "Envoi…" : voteLocked ? "Vote enregistré" : "Valider mon vote"
            }</button>`;
      }
      if (host) {
        const votedCount = countConfirmedTruthMeterVoterVotes(
          getTruthMeterSession(),
          getVoterNames()
        );
        const totalVoters = getVoterNames().length;
        phaseHtml += `
          <button type="button" class="btn btn-secondary btn--spaced" id="truth-force">
            Révéler maintenant (${votedCount}/${totalVoters})
          </button>`;
      }
    }

    if (phase === "reveal-pending") {
      const showRetry = mp && canActAsHost() && revealFailedMessage;
      phaseHtml = `
        <div class="truth-meter__suspense">
          <p class="truth-meter__suspense-title">Calcul du TruthMeter…</p>
          <div class="truth-meter__suspense-pulse" aria-hidden="true"></div>
        </div>${
          showRetry
            ? `<p class="hint">${escapeHtml(revealFailedMessage)}</p>
        <button type="button" class="btn btn-primary btn--spaced" id="truth-reveal-retry">Réessayer</button>`
            : ""
        }`;
    }

    if (phase === "reveal" && affirmation) {
      const { metrics, votesToShow } = revealMetricsForDisplay();
      const verdictPct = metrics.groupAvg;

      phaseHtml = `
        <h3 class="section-title">TruthMeter</h3>
        <div class="card card--hot truth-meter__affirmation-card">
          <p class="hot-take-text">"${escapeHtml(affirmation.text)}"</p>
        </div>
        <div class="truth-meter__gauge card">
          <p class="truth-meter__gauge-title">Verdict du groupe</p>
          <p class="truth-meter__pct truth-meter__pct--lg" id="truth-gauge-pct">${verdictPct}%</p>
          <div class="truth-meter__gauge-track">
            <div class="truth-meter__gauge-fill" id="truth-gauge-fill"
              style="width:${authorRevealed ? verdictPct : 0}%"></div>
            <span class="truth-meter__gauge-pin hidden" id="truth-gauge-author-pin"
              style="left:${authorEstimate ?? 0}%"
              title="Position auteur"></span>
          </div>
          <div class="truth-meter__range-labels">
            <span>Faux</span>
            <span>Vrai</span>
          </div>
          <div id="truth-reveal-awards">${revealAwardLinesHtml(metrics, affirmation)}</div>
        </div>
        ${spreadHtml(votesToShow, authorRevealed)}
        <div class="reveal-mid-action">
        ${
          host
            ? `<button type="button" class="btn btn-primary btn--spaced" id="next-round">
          ${roundIdx < total - 1 ? "Joueur suivant →" : "Voir les résultats →"}
        </button>${
              nextRoundFailed
                ? `<p class="hint">${escapeHtml(hostFailedLabel(NEXT_ROUND_FAILED_LABEL))}</p>`
                : ""
            }${finishFailedHtml()}`
            : `<p class="hint">En attente de l'hôte…</p>`
        }
        </div>
        ${gameCumulativeScoresHtml({
          gameLabel: "TruthMeter",
          title: "Cumul des scores",
          scores: truthMeterSessionScores(),
        })}`;
    }

    app.innerHTML = pageShell({
      backTarget: "back",
      content: `
        <div class="game-header">
          <div class="dots">${Array.from({ length: total }, (_, i) =>
            `<span class="dot ${i === roundIdx ? "dot--active" : i < roundIdx ? "dot--done" : ""}"></span>`
          ).join("")}</div>
          <span class="muted">${roundIdx + 1}/${total}</span>
        </div>
        ${gameTitleHtml("truthmeter-prep", { title: "TRUTHMETER", rulesKey: "truthmeter" })}
        ${author ? `<p class="hint">Auteur : <strong>${escapeHtml(author)}</strong></p>` : ""}
        ${phaseHtml}
        ${gameExitBarHtml()}
      `,
    });

    bindNav(app);
    bindExitGame(app);

    if (phase === "writing" && isAuthor) {
      const textEl = app.querySelector("#affirmation-text");
      if (textEl) {
        if (!textEl.dataset.bound) {
          textEl.dataset.bound = "1";
          textEl.addEventListener("input", () => {
            draftText = textEl.value;
          });
        }
        textEl.value = draftText;
        if (authorFocusRound !== roundIdx && !suppressAuthorAutoFocus) {
          authorFocusRound = roundIdx;
          requestAnimationFrame(() => {
            if (!mount.isMounted()) return;
            if (!mount.isCurrentMount()) return;
            if (suppressAuthorAutoFocus || phase !== "writing" || !isAuthorNow()) {
              return;
            }
            if (document.activeElement?.closest(".truth-meter__slider-wrap")) return;
            textEl.focus({ preventScroll: true });
          });
        }
      }
      bindSlider(app, "author-slider", {
        onInput: (v) => {
          suppressAuthorAutoFocus = true;
          draftEstimate = v;
        },
        onInteract: () => {
          suppressAuthorAutoFocus = true;
        },
      });
      app.querySelector("#btn-submit-affirmation")?.addEventListener("click", async () => {
        const text = app.querySelector("#affirmation-text")?.value || "";
        const val = Number(app.querySelector("#author-slider")?.value ?? 50);
        const check = validateAffirmation(text);
        if (!check.ok) {
          await import("../core/dialog.js").then(({ showAppAlert }) => {
            if (!mount.isMounted()) return;
            if (!mount.isCurrentMount()) return;
            return showAppAlert(check.error, { title: "Affirmation", icon: "⚠️" });
          });
          return;
        }
        draftText = check.text;
        draftEstimate = val;
        const btn = app.querySelector("#btn-submit-affirmation");
        if (btn) btn.disabled = true;
        try {
          await commitTruthMeterAffirmation(check.text, val);
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          if (!mp) {
            startDisplayPhase();
          } else {
            syncFromSession();
            render();
          }
        } finally {
          if (mount.isMounted() && btn) btn.disabled = false;
        }
      });
    }

    if (phase === "display" && host && !displayTimeoutId) {
      displayTimeoutId = setTimeout(() => {
        displayTimeoutId = null;
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        startVotingPhase();
      }, TRUTH_METER_DISPLAY_SEC * 1000);
    }

    if (phase === "voting" && !isAuthor) {
      bindSlider(app, "vote-slider", {
        onInput: (v) => {
          draftEstimate = v;
        },
        disabled: voteCommitInFlight != null || myConfirmedVote() != null,
      });
      app.querySelector("#btn-confirm-vote")?.addEventListener("click", async () => {
        if (voteCommitInFlight != null || voteCommitPromise) return;
        if (myConfirmedVote() != null) return;
        const choice = Number(app.querySelector("#vote-slider")?.value ?? 50);
        if (!Number.isFinite(choice)) return;
        if (mp) {
          voteCommitInFlight = choice;
          voteCommitPromise = commitTruthMeterVote(choice);
          render();
          try {
            await voteCommitPromise;
            if (!mount.isMounted()) return;
            if (!mount.isCurrentMount()) return;
            syncFromSession();
            // Auto-reveal serveur (dernier vote) : ne pas repasser par reveal-pending.
            if (getTruthMeterSession().phase === "reveal") {
              voteCommitInFlight = null;
              voteCommitPromise = null;
              phase = "reveal";
              render();
              return;
            }
            if (allVotesReadyForReveal() && canActAsHost()) await goToRevealPending();
          } catch {
            /* alerte + compensation dans commitTruthMeterVote */
            if (mount.isMounted() && mount.isCurrentMount()) syncFromSession();
          } finally {
            voteCommitInFlight = null;
            voteCommitPromise = null;
            if (mount.isMounted() && mount.isCurrentMount()) render();
          }
        } else {
          myVote = choice;
          votes = simulateTruthMeterVotes(choice);
          render();
          if (allTruthMeterVotesIn()) {
            goToRevealPending();
          }
        }
      });
    }

    if (phase === "voting") {
      app.querySelector("#truth-force")?.addEventListener("click", () => {
        void forceReveal();
      });
    }

    if (phase === "writing" && host && (!isAuthor || unresolved)) {
      app.querySelector("#truth-reload-author")?.addEventListener("click", async () => {
        const btn = app.querySelector("#truth-reload-author");
        if (btn) btn.disabled = true;
        try {
          await refreshGameSession();
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          syncFromSession();
          render();
        } catch (e) {
          console.warn("[TM-02] reload after unresolved author failed", e);
        } finally {
          if (btn?.isConnected) btn.disabled = false;
        }
      });
      app.querySelector("#truth-skip-author")?.addEventListener("click", async () => {
        const btn = app.querySelector("#truth-skip-author");
        if (btn) btn.disabled = true;
        try {
          const res = await skipTruthMeterAuthorRound();
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          if (!res?.ok) {
            // Dernier auteur passé mais fin de partie pas enregistrée : message.
            if (res?.reason === "complete-failed") {
              noteHostActionError(res.error);
              finishFailed = true;
            }
            tm02QaLog("skip-rejected", {
              runId: getTruthMeterSession().runId,
              phase,
              roundIdx,
              reason: res?.reason || "unknown",
              source: "truthMeter-ui",
            });
            syncFromSession();
            render();
            return;
          }
          if (res?.completed) return;
          syncFromSession();
          render();
        } finally {
          if (btn?.isConnected) btn.disabled = false;
        }
      });
    }

    if (phase === "reveal") {
      const authorName = affirmation?.author;
      const verdictPct = buildRevealMetrics(votesForAward(), authorName).groupAvg;
      if (!revealAnimId && !authorRevealed && app.querySelector("#truth-gauge-fill")) {
        requestAnimationFrame(() => {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          animateRevealGauge(verdictPct);
        });
      }
    }

    if (phase === "reveal-pending" && host && mp) {
      app.querySelector("#truth-reveal-retry")?.addEventListener("click", () => {
        if (revealInFlight) return;
        revealFailedMessage = null;
        render();
        void transitionToReveal();
      });
      scheduleRevealFromPending();
    }
  }

  function captureAuthorDraftFromDom() {
    if (phase !== "writing" || !isAuthorNow()) return;
    const textEl = app.querySelector("#affirmation-text");
    if (textEl) draftText = textEl.value;
    const slider = app.querySelector("#author-slider");
    if (slider) draftEstimate = Number(slider.value);
  }

  function captureVoteDraftFromDom() {
    if (phase !== "voting" || isAuthorNow()) return;
    const slider = app.querySelector("#vote-slider");
    if (slider) draftEstimate = Number(slider.value);
  }

  /** Valeur du curseur (même si « Valider » n’a pas encore été pressé). */
  function getPendingVoteValue() {
    const slider = app.querySelector("#vote-slider");
    if (slider && !slider.disabled) return clampPct(slider.value);
    return clampPct(draftEstimate);
  }

  function buildRevealMetrics(votesToShow, authorName) {
    const m = computeRoundMetrics(votesToShow, authorEstimate, authorName);
    const voterVotes = filterVoterVotes(votesToShow, authorName);
    let closeVoters = [];
    let bestDist = Infinity;
    Object.entries(voterVotes).forEach(([name, v]) => {
      const d = Math.abs(v - m.groupAvg);
      if (d < bestDist - 1e-9) {
        bestDist = d;
        closeVoters = [name];
      } else if (Math.abs(d - bestDist) < 1e-9) {
        closeVoters.push(name);
      }
    });
    return {
      ...m,
      bluffWin: m.gap >= TRUTH_METER_BLUFF_GAP,
      consensus: false,
      mindReader: closeVoters[0] || null,
      closeVoters,
      voterPoints: closeVoters.length ? EVENING_POINTS.WIN : 0,
    };
  }

  /** Évite de détruire le textarea / slider à chaque poll multijoueur. */
  function shouldSkipFullRender(prevPhase, prevRound) {
    if (phase !== prevPhase || roundIdx !== prevRound) return false;
    if (phase === "writing" && isAuthorNow()) return true;
    if (phase === "voting") {
      // Comparer au dernier paint (pas au store pré-sync) : applyRemoteSession
      // a déjà écrit les votes avant onGameSessionChange.
      const votesNow = JSON.stringify(getTruthMeterSession().votes || {});
      if (votesNow !== lastRenderedVotesJson) return false;
      return true;
    }
    if (phase === "reveal-pending") return true;
    if (phase === "reveal") {
      const scoresNow = JSON.stringify(getTruthMeterSession().matchScores || {});
      const lastScores = lastRenderedVotesJson.startsWith("reveal:")
        ? lastRenderedVotesJson.slice("reveal:".length)
        : null;
      // Re-render si matchScores distants changent (convergence post-reveal).
      if (lastScores != null && scoresNow !== lastScores) return false;
      return true;
    }
    return false;
  }

  function markRenderedSessionSnapshot() {
    if (phase === "reveal") {
      lastRenderedVotesJson = `reveal:${JSON.stringify(getTruthMeterSession().matchScores || {})}`;
    } else {
      lastRenderedVotesJson = JSON.stringify(getTruthMeterSession().votes || {});
    }
  }

  function refreshForceRevealCounter() {
    const btn = app.querySelector("#truth-force");
    if (!btn || phase !== "voting") return;
    const votedCount = countConfirmedTruthMeterVoterVotes(
      getTruthMeterSession(),
      getVoterNames()
    );
    const totalVoters = getVoterNames().length;
    btn.textContent = `Révéler maintenant (${votedCount}/${totalVoters})`;
  }

  function scheduleDisplayToVote() {
    if (displayTimeoutId) return;
    displayTimeoutId = setTimeout(() => {
      displayTimeoutId = null;
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      startVotingPhase();
    }, TRUTH_METER_DISPLAY_SEC * 1000);
  }

  /** Message sous le bouton de fin quand la fin de partie n'est pas partie. */
  function finishFailedHtml() {
    return finishFailed ? `<p class="hint">${escapeHtml(hostFailedLabel(POST_GAME_FINISH_FAILED_LABEL))}</p>` : "";
  }

  async function onNextRound() {
    if (nextRoundInFlight) return;
    if (mp && !canActAsHost()) return;

    nextRoundInFlight = true;
    const btn = app.querySelector("#next-round");
    if (btn) btn.disabled = true;

    try {
      const total = totalRounds();
      if (roundIdx < total - 1) {
        const nextIdx = roundIdx + 1;
        if (mp) {
          // L'écran ne change de manche qu'une fois l'envoi réussi. Avant, il
          // passait au joueur suivant avant l'envoi, sans message en cas d'échec.
          try {
            await commitTruthMeterPlay({
              roundIdx: nextIdx,
              phase: "writing",
              affirmation: null,
              authorEstimate: null,
              votes: {},
              voteEndsAt: null,
              roundScored: false,
            });
          } catch (e) {
            console.warn("REVEAL truthmeter joueur suivant:", e);
            if (!mount.isMounted()) return;
            if (!mount.isCurrentMount()) return;
            noteHostActionError(e);
            nextRoundFailed = true;
            syncFromSession();
            render();
            return;
          }
          nextRoundFailed = false;
        }
        draftText = "";
        draftEstimate = 50;
        suppressAuthorAutoFocus = false;
        authorFocusRound = -1;
        myVote = null;
        votes = {};
        lastAward = null;
        roundScored = false;
        authorRevealed = false;
        cancelRevealAnim();
        roundIdx = nextIdx;
        phase = "writing";
        affirmation = null;
        authorEstimate = null;

        if (mp) {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          syncFromSession();
        }
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        render();
      } else {
        if (mp) {
          const finished = await finishTruthMeterGameSession();
          if (!finished.ok) {
            // Fin de partie pas enregistrée : l'hôte reste sur le verdict (comme les
            // invités) et peut réessayer.
            if (!mount.isMounted()) return;
            if (!mount.isCurrentMount()) return;
            noteHostActionError(finished.error);
            finishFailed = true;
            render();
          }
        } else {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          recordTruthMeterPlayed();
          setLastGame({
            gameId: "truthmeter",
            title: "TruthMeter",
            summary: `${total} manches · dernier verdict ${lastAward?.groupAvg ?? "-"}%`,
            standings: serializeLastGameStandings(currentGameStandings("truthmeter")),
          });
          setLobbyWaiting();
          navigate("results");
        }
      }
    } finally {
      nextRoundInFlight = false;
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      const btnAfter = app.querySelector("#next-round");
      if (btnAfter) btnAfter.disabled = false;
    }
  }

  let lastAckedActingHostToken = getActingHostUiRefreshToken();

  const unsubGame = onGameSessionChange((row) => {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (stopGameSessionListenerOnPostGame(row, { cleanup: () => {
      if (displayTimeoutId) clearTimeout(displayTimeoutId);
      if (revealPendingTimeoutId) clearTimeout(revealPendingTimeoutId);
      cancelRevealAnim();
    } })) return;

    const prevPhase = phase;
    const prevRound = roundIdx;
    const ahTokenNow = getActingHostUiRefreshToken();
    const actingHostUiRefresh = needsActingHostUiRefresh(
      lastAckedActingHostToken,
      ahTokenNow
    );
    captureAuthorDraftFromDom();
    captureVoteDraftFromDom();
    syncFromSession();

    // Nouvelle manche : on remet le curseur au neutre (50 %) pour TOUS, pas seulement
    // l'hôte (onNextRound). Sinon, un invité qui devient auteur après avoir voté ouvrirait
    // son curseur sur sa valeur précédente. Conditionné au roundIdx pour ne pas écraser la
    // saisie en cours de l'auteur durant sa propre manche.
    if (roundIdx !== prevRound) {
      draftEstimate = 50;
      draftText = "";
      voteCommitInFlight = null;
      voteCommitPromise = null;
      lastRenderedVotesJson = "";
    }
    if (phase !== prevPhase && phase !== "voting") {
      voteCommitInFlight = null;
      voteCommitPromise = null;
    }
    // Révélation passée (ou nouvelle manche) : plus de message d'échec.
    if (phase !== prevPhase || roundIdx !== prevRound) revealFailedMessage = null;
    // Reveal distant : nettoyer pending / spinner 01A (vote tardif rejeté ou auto-reveal).
    if (phase === "reveal" && prevPhase !== "reveal") {
      voteCommitInFlight = null;
      voteCommitPromise = null;
      draftEstimate = myConfirmedVote() ?? draftEstimate;
      lastAward = getTruthMeterSession().lastRound || lastAward;
      if (mp && isLobbyHost()) {
        applyTruthMeterEveningFromLastRound(getTruthMeterSession());
      }
    }

    if (phase === "voting" && canActAsHost() && allVotesReadyForReveal()) {
      void (async () => {
        await ensureLocalVoteCommitted();
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        if (getTruthMeterSession().phase === "reveal") {
          syncFromSession();
          render();
          return;
        }
        await goToRevealPending();
      })();
      return;
    }

    const skipFull = shouldSkipFullRender(prevPhase, prevRound);
    arch03AhLogSkipDecision("truthMeter", {
      decision: skipFull && !actingHostUiRefresh ? "skip-full-render" : "full-render",
      skipFull,
      actingHostUiRefresh,
      canActAsHost: canActAsHost(),
      phase,
    });
    if (skipFull && !actingHostUiRefresh) {
      if (phase === "voting") {
        refreshForceRevealCounter();
        markRenderedSessionSnapshot();
      }
      if (phase === "reveal" || phase === "voting") {
        refreshGameScoresBox(app, {
          gameLabel: "TruthMeter",
          title: "Cumul des scores",
          scores: truthMeterSessionScores(),
        });
      }
      if (phase === "reveal") {
        refreshRevealDom();
        markRenderedSessionSnapshot();
      }
      return;
    }

    render();
    markRenderedSessionSnapshot();
    lastAckedActingHostToken = ahTokenNow;
    if (phase === "display" && prevPhase !== "display" && (!mp || canActAsHost())) {
      scheduleDisplayToVote();
    }
    if (phase === "reveal-pending" && prevPhase !== "reveal-pending" && canActAsHost()) {
      scheduleRevealFromPending();
    }
    if (phase === "reveal" && prevPhase !== "reveal") {
      const authorName = affirmation?.author;
      const verdictPct = buildRevealMetrics(votesForAward(), authorName).groupAvg;
      authorRevealed = false;
      requestAnimationFrame(() => {
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        animateRevealGauge(verdictPct);
      });
    }
  });

  const onAppClick = (e) => {
    if (!e.target.closest("#next-round")) return;
    void onNextRound();
  };
  app.addEventListener("click", onAppClick);

  // Un joueur quitte le salon : s'il était le dernier à ne pas avoir voté, la
  // manche peut se conclure (rien d'autre ne la relancerait). Le serveur ne compte
  // déjà que les membres actuels (truth_meter_expected_voter_uids).
  const unsubDeparture = mp
    ? watchLobbyDepartures(() => {
        if (!mount.isMounted() || !mount.isCurrentMount()) return;
        if (phase !== "voting") return;
        if (canActAsHost() && allVotesReadyForReveal()) {
          void (async () => {
            await ensureLocalVoteCommitted();
            if (!mount.isMounted() || !mount.isCurrentMount()) return;
            if (getTruthMeterSession().phase === "reveal") {
              syncFromSession();
              render();
              return;
            }
            await goToRevealPending();
          })().catch((err) => {
            console.warn("REVEAL truthmeter révélation après départ :", err);
          });
          return;
        }
        refreshForceRevealCounter();
      })
    : () => {};

  syncFromSession();
  render();
  markRenderedSessionSnapshot();
  lastAckedActingHostToken = getActingHostUiRefreshToken();
  if (phase === "display" && (!mp || canActAsHost())) {
    scheduleDisplayToVote();
  }

  return () => {
    mount.dispose();
    unsubDeparture();
    app.removeEventListener("click", onAppClick);
    if (displayTimeoutId) clearTimeout(displayTimeoutId);
    if (revealPendingTimeoutId) clearTimeout(revealPendingTimeoutId);
    cancelRevealAnim();
    unsubGame();
    if (!mp) setLobbyWaiting();
  };
}
