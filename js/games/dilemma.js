import { DILEMMA_POINTS_MAJORITY_WIN, DILEMMA_POINTS_TIE } from "../../data/dilemma.js";
import {
  getDilemmaEntryScreen,
  getDilemmaSession,
  getDilemmaRounds,
  commitDilemmaPlay,
  commitDilemmaVote,
  allDilemmaVotesIn,
  simulateDilemmaLobbyVotes,
  countDilemmaResults,
  startDilemmaRound,
  resetDilemmaAfterGame,
  consumePlayedCustomDilemma,
} from "../core/dilemmaSession.js";
import { awardDilemmaRound } from "../core/scoring.js";
import {
  applyMatchScoreDeltas,
  gameCumulativeScoresHtml,
  refreshGameScoresBox,
} from "../core/gameScores.js";
import {
  getLocalDisplayName,
  recordDilemmaPlayed,
  restoreEveningScores,
  saveStatePatch,
  setLastGame,
  snapshotEveningScores,
} from "../core/state.js";
import { NEXT_ROUND_FAILED_LABEL, POST_GAME_FINISH_FAILED_LABEL, hostFailedLabel, noteHostActionError } from "../core/postGameFinish.js";
import { getLobbyParticipants } from "../core/lobby.js";
import { getActivePlayers, getActivePlayerNames } from "../core/players.js";
import { setLobbyPlaying, setLobbyWaiting } from "../core/lobby.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { withClickLock } from "../core/actionLock.js";
import { navigate } from "../core/router.js";
import { escapeHtml, pageShell } from "../core/ui.js";
import { gamePlayTitleHtml } from "../core/gameTitle.js";
import { bindNav } from "../screens/nav.js";
import { gameExitBarHtml, bindExitGame } from "../core/exitGame.js";
import {
  isGameSyncActive,
  canActAsHost,
  isLobbyHost,
  onGameSessionChange,
  getActingHostUiRefreshToken,
  needsActingHostUiRefresh,
  completeGameSession,
  dilemmaToRemote,
  stopGameSessionListenerOnPostGame,
  refreshGameSession,
  ensurePostGameScreen,
} from "../core/gameSync.js";
import { voteConfirmChrome, pickForVoteConfirm } from "../core/voteConfirm.js";
import { createSyncPending } from "../core/syncPending.js";
import { arch03AhLogSkipDecision } from "../core/arch03ActingHostDebug.js";
import { watchLobbyDepartures } from "../core/lobbyDepartureWatch.js";
import { serializeLastGameStandings } from "../core/lastGamePodium.js";
import { currentGameStandings } from "../core/gameScores.js";

const DILEMMA_VS_SRC = "js/games/dilemma-vs.svg";

export function mountDilemma(app) {
  if (!requireLobbyPlay()) return null;

  const entry = getDilemmaEntryScreen();
  if (entry !== "dilemma") {
    navigate(entry);
    return null;
  }

  const ROUNDS = getDilemmaRounds();
  if (!ROUNDS.length) {
    navigate("dilemma-prep");
    return null;
  }

  void setLobbyPlaying("dilemma").catch(() => {});

  let roundIdx = 0;
  let phase = "voting";
  /** Vote validé (session). */
  let myVote = null;
  /** Choix local avant « Valider mon vote ». */
  let selected = null;
  let votes = {};
  let voteCommitInFlight = null;
  let lastAward = null;
  let roundScored = false;
  let revealInFlight = false;
  let currentDilemma = ROUNDS[0];
  let revealPctA = 0;
  let revealPctB = 0;
  let revealAnimDone = false;
  let revealAnimId = null;
  let unmounted = false;
  const localName = getLocalDisplayName();
  const mp = isGameSyncActive();
  /** ARCH-22 - soft « Envoi… » ; ne remplace pas voteCommitInFlight. */
  const syncPending = createSyncPending({
    softDelayMs: 500,
    onChange: () => {
      if (unmounted) return;
      render();
    },
  });

  function cancelRevealAnim() {
    if (revealAnimId) {
      cancelAnimationFrame(revealAnimId);
      revealAnimId = null;
    }
  }

  function syncFromSession() {
    const s = getDilemmaSession();
    if (s.roundIdx != null) roundIdx = s.roundIdx;
    if (s.phase) phase = s.phase;
    if (s.currentDilemma) currentDilemma = s.currentDilemma;
    votes = { ...(s.votes || {}) };
    if (s.phase !== "voting") {
      selected = null;
    }
    if (voteCommitInFlight != null) {
      myVote = voteCommitInFlight;
    } else {
      myVote = votes[localName] ?? null;
    }
    roundScored = Boolean(s.roundScored);
  }

  function playerMeta(name) {
    const p = getLobbyParticipants().find((x) => x.name === name);
    return { color: p?.color || "#A78BFA", emoji: p?.emoji || "🎭" };
  }

  function animateRevealBars(targetA, targetB) {
    revealAnimDone = false;
    cancelRevealAnim();
    const start = performance.now();
    const duration = 900;

    function frame(now) {
      if (unmounted) {
        revealAnimId = null;
        return;
      }
      const t = Math.min(1, (now - start) / duration);
      const ease = 1 - (1 - t) ** 3;
      revealPctA = Math.round(targetA * ease);
      revealPctB = Math.round(targetB * ease);
      const barA = app.querySelector("#dilemma-bar-a");
      const barB = app.querySelector("#dilemma-bar-b");
      const labelA = app.querySelector("#dilemma-pct-a");
      const labelB = app.querySelector("#dilemma-pct-b");
      if (barA) barA.style.width = `${revealPctA}%`;
      if (barB) barB.style.width = `${revealPctB}%`;
      if (labelA) labelA.textContent = `${revealPctA}%`;
      if (labelB) labelB.textContent = `${revealPctB}%`;
      if (t < 1) {
        revealAnimId = requestAnimationFrame(frame);
      } else {
        revealAnimId = null;
        revealAnimDone = true;
        if (unmounted) return;
        render();
      }
    }
    revealAnimId = requestAnimationFrame(frame);
  }

  function alreadyScoredThisRound() {
    const session = getDilemmaSession();
    if (session.phase === "reveal" || session.roundScored) return true;
    if (phase !== "reveal") return false;
    return roundScored || Boolean(session.roundScored);
  }

  function sessionInReveal() {
    const session = getDilemmaSession();
    return session.phase === "reveal" || Boolean(session.roundScored);
  }

  function enterRevealUi({ animate = true } = {}) {
    syncFromSession();
    if (!currentDilemma && ROUNDS[roundIdx]) currentDilemma = ROUNDS[roundIdx];
    if (!lastAward && getDilemmaSession().lastRound) {
      const lr = getDilemmaSession().lastRound;
      lastAward = {
        majority: lr.majority,
        tie: Boolean(lr.tie),
        majorityWinners: lr.majorityWinners || [],
        tieWinners: lr.tieWinners || [],
        deltas: lr.deltas || {},
      };
    }
    revealAnimDone = false;
    revealPctA = 0;
    revealPctB = 0;
    render();
    if (animate && phase === "reveal") {
      const { pctA, pctB } = countDilemmaResults(votes);
      animateRevealBars(pctA, pctB);
    }
  }

  function dilemmaSessionScores() {
    return getDilemmaSession().matchScores || {};
  }

  function buildDilemmaLastRound(award) {
    if (!award?.deltas || !Object.keys(award.deltas).length) return null;
    return {
      majority: award.majority,
      tie: Boolean(award.tie),
      majorityWinners: award.majorityWinners || [],
      tieWinners: award.tieWinners || [],
      deltas: award.deltas || {},
    };
  }

  async function transitionToReveal() {
    if (revealInFlight) return;
    if (mp && !canActAsHost()) return;

    syncFromSession();

    if (sessionInReveal() || alreadyScoredThisRound()) {
      enterRevealUi();
      return;
    }

    if (phase !== "voting") return;

    revealInFlight = true;
    let awardedThisAttempt = false;
    // Points de soirée avant cette manche : remis si l'envoi échoue (sinon un nouvel
    // essai les ajoutait une deuxième fois).
    const eveningBefore = snapshotEveningScores();
    try {
      roundScored = true;
      let matchScores = getDilemmaSession().matchScores || {};
      let lastRound = getDilemmaSession().lastRound || null;
      lastAward = awardDilemmaRound(votes);
      awardedThisAttempt = true;
      matchScores = applyMatchScoreDeltas(matchScores, lastAward.deltas || {});
      lastRound = buildDilemmaLastRound(lastAward);
      await commitDilemmaPlay(
        {
          phase: "reveal",
          roundScored: true,
          votes,
          voteEndsAt: null,
          matchScores,
          lastRound,
        },
        { withEveningScores: mp && isLobbyHost(), withPatchFeedback: mp && canActAsHost() }
      );
      if (unmounted) return;
      if (currentDilemma) {
        await consumePlayedCustomDilemma(currentDilemma);
        if (unmounted) return;
      }
      enterRevealUi();
    } catch (err) {
      if (unmounted) return;
      syncFromSession();
      if (sessionInReveal()) {
        enterRevealUi();
      } else if (awardedThisAttempt) {
        roundScored = Boolean(getDilemmaSession().roundScored);
        restoreEveningScores(eveningBefore);
      }
      console.warn("dilemma reveal:", err);
    } finally {
      revealInFlight = false;
    }
  }

  async function goToReveal() {
    await transitionToReveal();
  }

  /** Filet de sécurité hôte : clôt la manche même si un joueur n'a pas voté. */
  async function forceReveal() {
    if (mp && !canActAsHost()) return;
    await goToReveal();
  }

  /** Hôte : la fin de partie (« Voir les résultats ») n'est pas partie. */
  let finishFailed = false;
  /** Hôte : le dernier « Manche suivante » n'est pas parti. */
  let nextRoundFailed = false;

  async function advanceRound() {
    if (mp && !canActAsHost()) return;
    const total = ROUNDS.length;
    if (roundIdx < total - 1) {
      const nextIdx = roundIdx + 1;
      try {
        await startDilemmaRound(nextIdx);
      } catch (e) {
        // Rien n'est parti : l'hôte reste sur le verdict, comme les invités.
        console.warn("REVEAL dilemma manche suivante:", e);
        if (unmounted) return;
        noteHostActionError(e);
        nextRoundFailed = true;
        syncFromSession();
        render();
        return;
      }
      nextRoundFailed = false;
      if (unmounted) return;
      syncFromSession();
      selected = null;
      revealAnimDone = false;
      revealPctA = 0;
      revealPctB = 0;
      lastAward = null;
      render();
    } else {
      recordDilemmaPlayed();
      const { majority, pctA } = countDilemmaResults(votes);
      setLastGame({
        gameId: "dilemma",
        title: "Dilemma",
        summary: `${total} dilemmes · dernière manche ${pctA}% option A`,
        standings: serializeLastGameStandings(currentGameStandings("dilemma")),
      });
      const sessionBeforeReset = getDilemmaSession();
      const resetDm = await resetDilemmaAfterGame({ syncRemote: false });
      if (unmounted) return;
      if (mp) {
        try {
          await completeGameSession({
            gameId: "dilemma",
            screen: "results",
            state: { dilemma: dilemmaToRemote(resetDm) },
          });
          finishFailed = false;
          ensurePostGameScreen("results", { from: "dilemma", gameId: "dilemma" });
        } catch (e) {
          // Fin de partie pas enregistrée : l'hôte retrouve le verdict de la dernière
          // manche (comme les invités) et peut réessayer. Avant, il partait seul aux
          // résultats, avec une partie déjà remise à zéro sur son téléphone.
          console.warn("REVEAL completeGameSession:", e);
          saveStatePatch({ dilemmaGame: sessionBeforeReset });
          if (unmounted) return;
          noteHostActionError(e);
          finishFailed = true;
          syncFromSession();
          render();
          return;
        }
      } else {
        setLobbyWaiting();
      }
      if (unmounted) return;
      navigate("results", { navStack: ["home", "lobby", "game-select", "results"] });
    }
  }

  function dilemmaCardHtml() {
    const a = escapeHtml(currentDilemma?.optionA || "-");
    const b = escapeHtml(currentDilemma?.optionB || "-");
    return `
      <div class="dilemma__card card">
        <p class="dilemma__label">OPTION A</p>
        <p class="dilemma__option dilemma__option--a">${a}</p>
        <img src="${DILEMMA_VS_SRC}" class="dilemma__vs" width="45" height="45" alt="" />
        <p class="dilemma__label">OPTION B</p>
        <p class="dilemma__option dilemma__option--b">${b}</p>
      </div>`;
  }

  function voteTapHtml(displayPick) {
    return `
      <div class="dilemma__taps">
        <button type="button" class="dilemma__tap dilemma__tap--a ${displayPick === "A" ? "dilemma__tap--picked" : ""}"
          data-vote="A">
          <span class="dilemma__tap-label">Option A</span>
          ${displayPick === "A" ? '<span class="dilemma__tap-check">✓</span>' : ""}
        </button>
        <button type="button" class="dilemma__tap dilemma__tap--b ${displayPick === "B" ? "dilemma__tap--picked" : ""}"
          data-vote="B">
          <span class="dilemma__tap-label">Option B</span>
          ${displayPick === "B" ? '<span class="dilemma__tap-check">✓</span>' : ""}
        </button>
      </div>`;
  }

  function revealHtml() {
    const totalRounds = ROUNDS.length;
    const host = !mp || canActAsHost();
    const { pctA, pctB, majority, divided, total } = countDilemmaResults(votes);
    const pctADisplay = revealAnimDone ? pctA : revealPctA;
    const pctBDisplay = revealAnimDone ? pctB : revealPctB;
    const widthA = revealAnimDone ? pctA : revealPctA;
    const widthB = revealAnimDone ? pctB : revealPctB;

    const awardWinners =
      lastAward?.majorityWinners?.length > 0
        ? lastAward.majorityWinners
        : getDilemmaSession().lastRound?.majorityWinners?.length > 0
          ? getDilemmaSession().lastRound.majorityWinners
          : majority
            ? Object.entries(votes)
                .filter(([, choice]) => choice === majority)
                .map(([name]) => name)
            : [];
    const tieWinners =
      lastAward?.tieWinners?.length > 0
        ? lastAward.tieWinners
        : getDilemmaSession().lastRound?.tieWinners?.length > 0
          ? getDilemmaSession().lastRound.tieWinners
          : !majority
            ? Object.entries(votes)
                .filter(([, choice]) => choice === "A" || choice === "B")
                .map(([name]) => name)
            : [];
    const awardLine = awardWinners.length
      ? `<p class="hint">🏆 Victoire (majorité) - <strong>+${DILEMMA_POINTS_MAJORITY_WIN} pts</strong> : ${awardWinners.map((n) => escapeHtml(n)).join(", ")}</p>`
      : tieWinners.length
        ? `<p class="hint">🤝 Égalité - <strong>+${DILEMMA_POINTS_TIE} pts</strong> : ${tieWinners.map((n) => escapeHtml(n)).join(", ")}</p>`
        : "";

    const dividedBanner = divided
      ? `<p class="dilemma__divided">⚡ MANCHE LA PLUS DIVISÉE</p>`
      : "";

    return `
      <h3 class="section-title">Résultats</h3>
      ${dividedBanner}
      ${awardLine}
      <div class="dilemma__result-row ${majority === "A" ? "dilemma__result-row--winner" : ""}">
        <div class="dilemma__result-head">
          <span>Option A</span>
          <span id="dilemma-pct-a" class="dilemma__pct">${pctADisplay}%</span>
        </div>
        <div class="progress">
          <div class="progress-fill dilemma__bar-a" id="dilemma-bar-a" data-bar-static style="width:${widthA}%"></div>
        </div>
      </div>
      <div class="dilemma__result-row ${majority === "B" ? "dilemma__result-row--winner" : ""}">
        <div class="dilemma__result-head">
          <span>Option B</span>
          <span id="dilemma-pct-b" class="dilemma__pct">${pctBDisplay}%</span>
        </div>
        <div class="progress">
          <div class="progress-fill dilemma__bar-b" id="dilemma-bar-b" data-bar-static style="width:${widthB}%"></div>
        </div>
      </div>
      <p class="hint muted">${total} vote${total > 1 ? "s" : ""}</p>
      <div class="card card--votes">
        ${Object.entries(votes)
          .map(([voter, choice]) => {
            const meta = playerMeta(voter);
            const label = choice === "A" ? currentDilemma?.optionA : currentDilemma?.optionB;
            return `
            <div class="player-row player-row--compact">
              <span class="player-avatar" style="background:${escapeHtml(meta.color)}">${escapeHtml(meta.emoji)}</span>
              <span class="player-name">${escapeHtml(voter)}</span>
              <span class="dilemma__choice-tag dilemma__choice-tag--${choice}">${choice}</span>
              <span class="muted dilemma__choice-short">${escapeHtml((label || "").slice(0, 28))}${(label || "").length > 28 ? "…" : ""}</span>
            </div>`;
          })
          .join("")}
      </div>
      <div class="reveal-mid-action">
      ${
        host
          ? `<button type="button" class="btn btn-primary btn--spaced" id="next-round">
          ${roundIdx < totalRounds - 1 ? "Manche suivante →" : "Voir les résultats →"}
        </button>${
              nextRoundFailed
                ? `<p class="hint">${escapeHtml(hostFailedLabel(NEXT_ROUND_FAILED_LABEL))}</p>`
                : ""
            }${
              finishFailed
                ? `<p class="hint">${escapeHtml(hostFailedLabel(POST_GAME_FINISH_FAILED_LABEL))}</p>`
                : ""
            }`
          : `<p class="hint">En attente de l'hôte pour la suite…</p>`
      }
      </div>
      ${gameCumulativeScoresHtml({
        gameLabel: "Dilemma",
        title: "Cumul des scores",
        scores: dilemmaSessionScores(),
      })}`;
  }

  function countPlayersVoted(votesMap = votes) {
    return getActivePlayerNames().filter(
      (name) => votesMap[name] === "A" || votesMap[name] === "B"
    ).length;
  }

  function votingPhaseHtml() {
    const host = !mp || canActAsHost();
    const allIn = allDilemmaVotesIn();
    const confirm = voteConfirmChrome({
      selected,
      committed: myVote,
      allIn,
      emptyHint: "Choisis ton camp !",
    });

    const votedCount = countPlayersVoted();
    const totalPlayers = getActivePlayers().length;
    const confirmBusy = voteCommitInFlight != null;
    const confirmLabel = syncPending.getState().visible
      ? "Envoi…"
      : confirm.confirmLabel;
    return `
      <p class="label-upper label-upper--muted">Vote simultané</p>
      ${voteTapHtml(confirm.displayPick)}
      <p class="hint">${escapeHtml(confirm.hint)}</p>
      <button type="button" class="btn ${confirm.confirmClass} btn--spaced" id="dilemma-confirm"
        ${confirm.confirmDisabled || confirmBusy ? "disabled" : ""}>${escapeHtml(confirmLabel)}</button>
      ${
        host
          ? `<button type="button" class="btn btn-secondary btn--spaced" id="dilemma-force">
              Révéler maintenant (${votedCount}/${totalPlayers})
            </button>`
          : ""
      }`;
  }

  async function submitVote(pick) {
    if (pick == null || voteCommitInFlight != null) return;
    if (mp) {
      voteCommitInFlight = pick;
      const pendingToken = syncPending.start();
      render();
      let voteFailed = false;
      try {
        await commitDilemmaVote(pick);
        if (unmounted) return;
        selected = null;
        // SoT = session après patch (pas un cache myVote qui masquerait A).
        myVote = getDilemmaSession().votes?.[localName] ?? pick;
      } catch (error) {
        // Catch terminal UI :
        // - feedback réseau déjà présenté en aval du commit ;
        // - rollback déjà effectué par commitDilemmaVote ;
        // - pas de seconde notification.
        void error;
        voteFailed = true;
      } finally {
        voteCommitInFlight = null;
        syncPending.end(pendingToken);
        if (!unmounted) syncFromSession();
      }
      if (voteFailed) {
        if (!unmounted) {
          myVote = getDilemmaSession().votes?.[localName] ?? null;
          render();
        }
        return;
      }
      if (unmounted) return;
      if (allDilemmaVotesIn() && canActAsHost()) {
        await goToReveal();
        return;
      }
    } else {
      myVote = pick;
      selected = null;
      votes = simulateDilemmaLobbyVotes(pick);
      await goToReveal();
      return;
    }
    if (phase !== "reveal") render();
  }

  function canChangeVote() {
    return phase === "voting";
  }

  function render() {
    syncFromSession();
    const total = ROUNDS.length;
    let phaseHtml = "";

    if (phase === "voting") phaseHtml = votingPhaseHtml();
    if (phase === "reveal") phaseHtml = revealHtml();

    app.innerHTML = pageShell({
      backTarget: "back",
      content: `
        <div class="game-header">
          <div class="dots">${ROUNDS.map((_, i) =>
            `<span class="dot ${i === roundIdx ? "dot--active" : i < roundIdx ? "dot--done" : ""}"></span>`
          ).join("")}</div>
          <span class="muted">${roundIdx + 1}/${total}</span>
        </div>
        ${gamePlayTitleHtml("dilemma-prep", { title: "DILEMMA" })}
        ${dilemmaCardHtml()}
        ${phaseHtml}
        ${gameExitBarHtml()}
      `,
    });

    bindNav(app);
    bindExitGame(app);

    app.querySelectorAll("[data-vote]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!canChangeVote()) return;
        selected = btn.getAttribute("data-vote");
        render();
      });
    });

    app.querySelector("#dilemma-confirm")?.addEventListener("click", () => {
      void submitVote(pickForVoteConfirm(selected, myVote));
    });

    app.querySelector("#dilemma-force")?.addEventListener("click", () => {
      void forceReveal();
    });

    app.querySelector("#next-round")?.addEventListener("click", withClickLock(() => advanceRound()));

    if (phase === "reveal" && !revealAnimDone && revealPctA === 0 && revealPctB === 0) {
      const { pctA, pctB } = countDilemmaResults(votes);
      animateRevealBars(pctA, pctB);
    }
  }

  function shouldSkipFullRender(prevPhase, prevRound, prevVotesJson) {
    if (phase !== prevPhase || roundIdx !== prevRound) return false;
    if (phase !== "voting") return false;
    const votesNow = JSON.stringify(getDilemmaSession().votes || {});
    if (votesNow !== prevVotesJson) return false;
    return true;
  }

  function patchVotingChrome() {
    const votedCount = countPlayersVoted();
    const totalPlayers = getActivePlayers().length;
    const forceBtn = app.querySelector("#dilemma-force");
    if (forceBtn) {
      forceBtn.textContent = `Révéler maintenant (${votedCount}/${totalPlayers})`;
    }
  }

  let lastAckedActingHostToken = getActingHostUiRefreshToken();

  const unsub = onGameSessionChange(async (row) => {
    if (unmounted) return;
    if (stopGameSessionListenerOnPostGame(row, { cleanup: cancelRevealAnim })) return;

    const prevPhase = phase;
    const prevRound = roundIdx;
    const prevVotesJson = JSON.stringify(getDilemmaSession().votes || {});
    const ahTokenNow = getActingHostUiRefreshToken();
    const actingHostUiRefresh = needsActingHostUiRefresh(
      lastAckedActingHostToken,
      ahTokenNow
    );
    syncFromSession();
    if (!currentDilemma && ROUNDS[roundIdx]) currentDilemma = ROUNDS[roundIdx];

    if (phase === "voting" && sessionInReveal()) {
      enterRevealUi();
      lastAckedActingHostToken = ahTokenNow;
      return;
    }

    if (phase === "voting" && canActAsHost() && allDilemmaVotesIn()) {
      await goToReveal();
      if (unmounted) return;
      return;
    }
    if (phase === "voting" && prevPhase !== "voting") {
      revealAnimDone = false;
    }
    if (phase === "reveal" && prevPhase !== "reveal") {
      enterRevealUi();
      lastAckedActingHostToken = ahTokenNow;
      return;
    }
    const skipFull = shouldSkipFullRender(prevPhase, prevRound, prevVotesJson);
    const canAct = canActAsHost();
    if (phase === "reveal" && prevPhase === "reveal" && !actingHostUiRefresh) {
      arch03AhLogSkipDecision("dilemma", {
        decision: "early-return-reveal-scores-only",
        skipFull,
        actingHostUiRefresh,
        canActAsHost: canAct,
        phase,
      });
      refreshGameScoresBox(app, {
        gameLabel: "Dilemma",
        title: "Cumul des scores",
        scores: dilemmaSessionScores(),
      });
      return;
    }
    if (skipFull && !actingHostUiRefresh) {
      arch03AhLogSkipDecision("dilemma", {
        decision: "skip-full-render",
        skipFull,
        actingHostUiRefresh,
        canActAsHost: canAct,
        phase,
      });
      patchVotingChrome();
      return;
    }
    arch03AhLogSkipDecision("dilemma", {
      decision: "full-render",
      skipFull,
      actingHostUiRefresh,
      canActAsHost: canAct,
      phase,
    });
    render();
    lastAckedActingHostToken = ahTokenNow;
  });

  // Un joueur quitte le salon : s'il était le dernier à ne pas avoir voté, la
  // manche peut se conclure (rien d'autre ne la relancerait).
  const unsubDeparture = mp
    ? watchLobbyDepartures(() => {
        if (unmounted) return;
        syncFromSession();
        if (phase !== "voting") return;
        if (canActAsHost() && allDilemmaVotesIn()) {
          void goToReveal();
          return;
        }
        patchVotingChrome();
      })
    : () => {};

  render();
  lastAckedActingHostToken = getActingHostUiRefreshToken();

  return () => {
    unmounted = true;
    syncPending.dispose();
    cancelRevealAnim();
    unsub();
    unsubDeparture();
  };
}
