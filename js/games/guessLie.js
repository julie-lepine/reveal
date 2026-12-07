import { GUESS_LIE_LIAR_POINTS } from "../../data/guessLies.js";
import {
  commitGuessLieVote,
  getGuessLieRounds,
  simulateRoundVotes,
  getGuessLieSession,
} from "../core/guessLieSession.js";
import {
  isGameSyncActive,
  canActAsHost,
  isLobbyHost,
  onGameSessionChange,
  getActingHostUiRefreshToken,
  needsActingHostUiRefresh,
  commitGuessLiePlay,
  getActiveMemberUserIds,
  nameForUserId,
  completeGameSession,
  stopGameSessionListenerOnPostGame,
  ensurePostGameScreen,
} from "../core/gameSync.js";
import { arch03AhLogSkipDecision } from "../core/arch03ActingHostDebug.js";
import {
  getLocalDisplayName,
  recordGuessLieRoundStats,
  recordGuessLiePlayed,
  restoreEveningScores,
  saveStatePatch,
  setLastGame,
  snapshotEveningScores,
} from "../core/state.js";
import {
  NEXT_ROUND_FAILED_LABEL,
  POST_GAME_FINISH_FAILED_LABEL,
  REVEAL_FAILED_LABEL,
  hostFailedLabel,
  noteHostActionError,
} from "../core/postGameFinish.js";
import { startRoundWithRollback } from "../core/roundStartRollback.js";
import { awardGuessLieRound, guessLieLiarWins } from "../core/scoring.js";
import { gameCumulativeScoresHtml, refreshGameScoresBox } from "../core/gameScores.js";
import { setLobbyPlaying, setLobbyWaiting } from "../core/lobby.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { withClickLock } from "../core/actionLock.js";
import { createMountGuard } from "../core/mountLifecycle.js";
import { createSyncPending } from "../core/syncPending.js";
import { navigate } from "../core/router.js";
import { escapeHtml, pageShell } from "../core/ui.js";
import { gamePlayTitleHtml } from "../core/gameTitle.js";
import { bindNav } from "../screens/nav.js";
import { gameExitBarHtml, bindExitGame } from "../core/exitGame.js";
import { voteConfirmChrome, pickForVoteConfirm } from "../core/voteConfirm.js";
import {
  maybeLogGuessLieGhostDiagnostic,
  resetGuessLieIdentityDebugDedupe,
} from "../core/guessLieIdentityDebug.js";
import { serializeLastGameStandings } from "../core/lastGamePodium.js";
import { currentGameStandings } from "../core/gameScores.js";

function revealFeedbackTitle({ isSubject, myCorrect, liarBonus }) {
  if (isSubject) return liarBonus ? "Mensonge non trouvé 🥳" : "Mensonge trouvé 😭";
  return myCorrect ? "Mensonge trouvé 🥳" : "Mensonge non trouvé 😭";
}

export function mountGuessLie(app) {
  if (!requireLobbyPlay()) return null;

  const rounds = getGuessLieRounds();
  if (!rounds.length) {
    app.innerHTML = pageShell({
      backTarget: "back",
      content: `
        <p class="label-upper label-upper--green">🕵️ Guess The Lie</p>
        <h2 class="screen-title">Partie indisponible</h2>
        <p class="hint">Les affirmations du lobby ne sont pas encore prêtes.</p>
        <button type="button" class="btn btn-secondary btn--spaced" data-nav="guesslie-wait">Retour au salon</button>
      `,
    });
    bindNav(app);
    return null;
  }

  void setLobbyPlaying("guesslie").catch(() => {});

  const mount = createMountGuard();
  const mp = isGameSyncActive();
  /** ARCH-22 - soft « Envoi… » ; ne remplace pas voteCommitInFlight. */
  const syncPending = createSyncPending({
    softDelayMs: 500,
    onChange: () => {
      if (!mount.isMounted() || !mount.isCurrentMount()) return;
      render();
    },
  });

  let roundIdx = 0;
  let phase = "voting";
  /** Vote validé (session / UI). */
  let myVote = null;
  /** Choix local avant « Valider mon vote ». */
  let selected = null;
  let voteCommitInFlight = null;
  let roundScored = false;
  let revealResult = null;
  let revealAdvancing = false;
  /** Hôte : la fin de partie (« Voir les résultats ») n'est pas partie. */
  let finishFailed = false;
  /** Hôte : le dernier « Manche suivante » n'est pas parti. */
  let nextRoundFailed = false;
  /** Hôte : la dernière annonce du verdict n'est pas partie (message sous le bouton). */
  let revealFailed = false;
  const localName = getLocalDisplayName();
  resetGuessLieIdentityDebugDedupe();

  function currentRound() {
    return rounds[roundIdx] ?? rounds[0];
  }

  function detectiveNamesForRound(round) {
    return getActiveMemberUserIds()
      .map((uid) => nameForUserId(uid))
      .filter((n) => n && n !== round.player);
  }

  function allDetectivesVoted(votes, round) {
    const detectives = detectiveNamesForRound(round);
    return detectives.length > 0 && detectives.every((n) => votes[n] != null);
  }

  function countDetectiveVotes(votes, round) {
    const base = { ...votes };
    if (voteCommitInFlight != null) base[localName] = voteCommitInFlight;
    else if (myVote != null) base[localName] = myVote;
    return detectiveNamesForRound(round).filter((n) => base[n] != null).length;
  }

  function localPick() {
    return pickForVoteConfirm(selected, myVote);
  }

  async function transitionToReveal() {
    const gl = getGuessLieSession();
    if (roundScored || gl.roundScored) {
      if (!revealResult) setRevealDisplay(computeReveal());
      return;
    }
    if (mp && !canActAsHost()) return;

    const result = computeReveal();
    const { correct, round, liarBonus } = result;
    const lieDetected = correct.length > 0;
    const recordStats = gl.statsRecordedRoundIdx !== roundIdx;

    roundScored = true;
    revealFailed = false;

    // Points de soirée avant cette manche : remis si l'envoi échoue (sinon un nouvel
    // essai « Révéler maintenant » les ajoutait une deuxième fois).
    const eveningBefore = snapshotEveningScores();
    const award = awardGuessLieRound({
      correct,
      liarName: round.player,
      liarBonus,
    });
    // Score de la partie (mêmes points que la soirée) : quand c'est un remplaçant
    // qui annonce, le serveur en tire les points de soirée (règle « hôte absent ») ;
    // avant, ces manches ne comptaient pour personne d'autre que lui.
    const matchScores = { ...(gl.matchScores || {}) };
    correct.forEach((name) => {
      matchScores[name] = (Number(matchScores[name]) || 0) + award.detectivePoints;
    });
    if (award.liarPoints && round.player) {
      matchScores[round.player] = (Number(matchScores[round.player]) || 0) + award.liarPoints;
    }

    try {
      await commitGuessLiePlay(
        {
          phase: "reveal",
          roundScored: true,
          matchScores,
          ...(recordStats ? { statsRecordedRoundIdx: roundIdx } : {}),
        },
        { withEveningScores: mp && isLobbyHost() }
      );
    } catch (err) {
      restoreEveningScores(eveningBefore);
      roundScored = false;
      // Vrai hôte : commitGuessLiePlay enregistre « reveal » chez lui AVANT l'envoi.
      // On remet la manche d'avant (celle des invités), sinon il voyait le verdict
      // seul et « Révéler maintenant » ne faisait plus rien.
      noteHostActionError(err);
      saveStatePatch({ guessLie: gl });
      revealFailed = true;
      throw err;
    }

    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;

    if (recordStats && (!mp || canActAsHost())) {
      recordGuessLieRoundStats(lieDetected);
    }
    setRevealDisplay(result);
  }

  async function tryAdvanceToReveal() {
    if (!mp || phase !== "voting" || revealAdvancing) return;
    if (voteCommitInFlight != null) return;
    const gl = getGuessLieSession();
    const votes = gl.votes || {};
    const round = currentRound();
    if (!allDetectivesVoted(votes, round) || !canActAsHost()) return;
    if (gl.roundScored || roundScored) return;
    revealAdvancing = true;
    try {
      await transitionToReveal();
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      render();
    } catch (err) {
      onRevealFailed(err);
    } finally {
      revealAdvancing = false;
    }
  }

  /** Échec de l'annonce : l'hôte reste sur le vote, voit le message, peut réessayer. */
  function onRevealFailed(err) {
    console.warn("REVEAL guesslie verdict:", err);
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    syncFromGl();
    render();
  }

  function ensureRevealDisplay() {
    if (phase !== "reveal") return;
    if (!revealResult) setRevealDisplay(computeReveal());
  }

  function syncFromGl() {
    const prevIdx = roundIdx;
    const prevPhase = phase;
    const gl = getGuessLieSession();
    if (gl.roundIdx != null) roundIdx = gl.roundIdx;
    if (gl.phase) phase = gl.phase;
    const serverPick = (gl.votes || {})[localName] ?? null;

    if (roundIdx !== prevIdx) revealFailed = false;
    if (roundIdx !== prevIdx || (phase === "voting" && prevPhase === "reveal")) {
      selected = null;
      myVote = serverPick;
    } else if (phase !== "voting") {
      selected = null;
      myVote = null;
    } else if (voteCommitInFlight != null) {
      myVote = voteCommitInFlight;
    } else {
      myVote = serverPick;
    }

    roundScored = Boolean(gl.roundScored);
  }

  function computeReveal() {
    const round = currentRound();
    const gl = getGuessLieSession();
    const all = mp
      ? { ...(gl.votes || {}) }
      : { ...simulateRoundVotes(round, round.player) };
    const pick = localPick();
    if (pick != null && localName !== round.player) all[localName] = pick;
    const voters = Object.keys(all).filter((n) => n !== round.player);
    const correct = voters.filter((n) => all[n] === round.lie);
    const ratio = voters.length ? correct.length / voters.length : 0;
    const liarBonus = guessLieLiarWins(correct.length, voters.length);
    return { all, correct, ratio, round, liarBonus };
  }

  function setRevealDisplay(result) {
    revealResult = { ...result, all: result.all };
  }

  /** Filet de sécurité hôte : clôt la manche même si un détective n'a pas voté. */
  async function forceReveal() {
    if (mp && !canActAsHost()) return;
    if (getGuessLieSession().roundScored || roundScored) return;
    if (mp) {
      if (revealAdvancing || phase !== "voting") return;
      revealAdvancing = true;
      try {
        await transitionToReveal();
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        render();
      } catch (err) {
        onRevealFailed(err);
      } finally {
        revealAdvancing = false;
      }
    } else {
      phase = "reveal";
      await transitionToReveal();
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      render();
    }
  }

  function beginRound() {
    phase = "voting";
    selected = null;
    myVote = null;
    roundScored = false;
    revealResult = null;
    render();
  }

  async function nextRound() {
    if (mp && !canActAsHost()) return;

    if (roundIdx >= rounds.length - 1) {
      if (!mp || canActAsHost()) {
        recordGuessLiePlayed();
      }
      setLastGame({
        gameId: "guesslie",
        title: "Guess The Lie",
        summary: `${rounds.length} manches jouées`,
        standings: serializeLastGameStandings(currentGameStandings("guesslie")),
      });
      if (mp) {
        try {
          await completeGameSession({ gameId: "guesslie", screen: "results", state: {} });
          finishFailed = false;
          ensurePostGameScreen("results", { from: "guesslie", gameId: "guesslie" });
        } catch (e) {
          // Fin de partie pas enregistrée : l'hôte reste sur le verdict (comme les
          // invités) et peut réessayer. Avant, il partait seul aux résultats.
          console.warn("REVEAL completeGameSession:", e);
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          noteHostActionError(e);
          finishFailed = true;
          render();
        }
      } else {
        setLobbyWaiting();
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        navigate("results");
      }
      return;
    }
    const next = roundIdx + 1;
    if (mp) {
      // L'écran ne change de manche qu'une fois l'envoi réussi. En cas d'échec,
      // le téléphone de l'hôte (vrai hôte : enregistre puis envoie) revient à la
      // manche en cours, comme les invités.
      try {
        await startRoundWithRollback({
          previous: getGuessLieSession(),
          send: () =>
            commitGuessLiePlay(
              { roundIdx: next, phase: "voting", votes: {}, roundScored: false },
              { screen: "guesslie" }
            ),
          restore: (gl) => saveStatePatch({ guessLie: gl }),
        });
      } catch (e) {
        console.warn("REVEAL guesslie manche suivante:", e);
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        noteHostActionError(e);
        nextRoundFailed = true;
        render();
        return;
      }
      nextRoundFailed = false;
      roundIdx = next;
      phase = "voting";
      selected = null;
      myVote = null;
      roundScored = false;
      revealResult = null;
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      render();
    } else {
      roundIdx = next;
      beginRound();
    }
  }

  async function submitVote(pick) {
    if (pick == null || voteCommitInFlight != null) return;
    if (mp) {
      voteCommitInFlight = pick;
      const pendingToken = syncPending.start();
      render();
      try {
        await commitGuessLieVote(pick);
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        selected = null;
        myVote = pick;
      } catch {
        // Feedback déjà affiché ; l'état revient via syncFromGl.
      } finally {
        voteCommitInFlight = null;
        syncPending.end(pendingToken);
        if (mount.isMounted() && mount.isCurrentMount()) syncFromGl();
      }
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      await tryAdvanceToReveal();
      if (mount.isMounted() && mount.isCurrentMount() && phase !== "reveal") render();
    } else {
      myVote = pick;
      selected = null;
      phase = "reveal";
      await transitionToReveal();
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      render();
    }
  }

  function render() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    syncFromGl();
    ensureRevealDisplay();

    const round = currentRound();
    const total = rounds.length;
    if (!round) {
      app.innerHTML = pageShell({
        backTarget: "back",
        content: `
          <p class="label-upper label-upper--green">🕵️ Guess The Lie</p>
          <p class="hint">Chargement de la manche…</p>`,
      });
      bindNav(app);
      return;
    }

    const isSubject = round.player === localName;

    maybeLogGuessLieGhostDiagnostic({
      round,
      localNameClosure: localName,
      isSubject,
      roundIdx,
      submissions: getGuessLieSession().submissions || {},
      sessionId: getGuessLieSession().sessionId,
      phase,
    });

    let body = "";

    if (phase === "voting") {
      const statementsBlock = `
        <p class="game-intro">Manche de <strong>${escapeHtml(round.player)}</strong></p>
        <p class="hint">${isSubject ? "🎭 Tu es le menteur - les détectives votent." : "Quelle affirmation est le mensonge ?"}</p>`;

      if (isSubject) {
        const lieLetter = String.fromCharCode(65 + round.lie);
        body = `
          ${statementsBlock}
          <div class="statements statements--readonly">
            ${round.statements
              .map(
                (text, i) => `
              <div class="statement statement--readonly">
                <span class="statement__letter">${String.fromCharCode(65 + i)}</span>
                <span>${escapeHtml(text)}</span>
              </div>`
              )
              .join("")}
          </div>
          <div class="liar-stage" aria-live="polite">
            <div class="liar-stage__pulse"></div>
            <p class="liar-stage__badge">🎭 Tu es le menteur</p>
            <p class="liar-stage__title">Les détectives votent…</p>
            <p class="liar-stage__secret">Ton mensonge : <strong>lettre ${lieLetter}</strong></p>
            <div class="liar-stage__detectives">
              <span class="liar-detective liar-detective--1">🕵️</span>
              <span class="liar-detective liar-detective--2">🔍</span>
              <span class="liar-detective liar-detective--3">👀</span>
            </div>
            <div class="liar-stage__scan"></div>
          </div>`;
      } else {
        const votes = getGuessLieSession().votes || {};
        const detectivesDone = allDetectivesVoted(votes, round);
        const confirm = voteConfirmChrome({
          selected,
          committed: myVote,
          allIn: detectivesDone,
          emptyHint: "Choisis la lettre du mensonge.",
        });
        const confirmBusy = voteCommitInFlight != null;
        const confirmLabel = syncPending.getState().visible
          ? "Envoi…"
          : confirm.confirmLabel;
        body = `
          ${statementsBlock}
          <p class="hint">${escapeHtml(confirm.hint)}</p>
          <div class="statements">
            ${round.statements
              .map((text, i) => {
                const cls = confirm.displayPick === i ? "statement statement--picked" : "statement";
                return `
              <button type="button" class="${cls}" data-pick="${i}">
                <span class="statement__letter">${String.fromCharCode(65 + i)}</span>
                <span>${escapeHtml(text)}</span>
              </button>`;
              })
              .join("")}
          </div>
          <button type="button" class="btn ${confirm.confirmClass} btn--spaced" id="confirm"
            ${confirm.confirmDisabled || confirmBusy ? "disabled" : ""}>${escapeHtml(confirmLabel)}</button>`;
      }
      if (!mp || canActAsHost()) {
        const votes = getGuessLieSession().votes || {};
        const votedCount = countDetectiveVotes(votes, round);
        const totalDetectives = detectiveNamesForRound(round).length;
        body += `
          <button type="button" class="btn btn-secondary btn--spaced" id="guesslie-force">
            Révéler maintenant (${votedCount}/${totalDetectives})
          </button>${
            revealFailed ? `<p class="hint">${escapeHtml(hostFailedLabel(REVEAL_FAILED_LABEL))}</p>` : ""
          }`;
      }
    }

    if (phase === "reveal" && revealResult) {
      const { all, correct, liarBonus } = revealResult;
      const myCorrect = correct.includes(localName);
      const voterNames = Object.keys(all).filter((n) => n !== round.player);

      body = `
        <p class="game-intro">Manche de <strong>${escapeHtml(round.player)}</strong></p>
        <h3 class="section-title">Révélation</h3>
        <div class="statements">
          ${round.statements
            .map((text, i) => {
              let cls = "statement statement--readonly";
              if (i === round.lie) cls += " statement--lie";
              return `
            <div class="${cls}">
              <span class="statement__letter">${i === round.lie ? "✓" : String.fromCharCode(65 + i)}</span>
              <span>${escapeHtml(text)}</span>
            </div>`;
            })
            .join("")}
        </div>
        <div class="card card--feedback ${myCorrect && localName !== round.player ? "card--ok" : localName === round.player ? "card--ok" : "card--fail"}">
          <p class="feedback-title">${revealFeedbackTitle({ isSubject: localName === round.player, myCorrect, liarBonus })}</p>
          <p class="feedback-sub">${correct.length} détective(s) sur ${voterNames.length}${liarBonus ? ` · ${escapeHtml(round.player)} +${GUESS_LIE_LIAR_POINTS} pts` : ""}</p>
        </div>
        <div class="card card--votes">
          ${Object.entries(all)
            .map(
              ([name, pick]) => `
            <div class="player-row player-row--compact">
              <span>${escapeHtml(name)}</span>
              <span>${String.fromCharCode(65 + pick)}${pick === round.lie ? " ✓" : ""}</span>
            </div>`
            )
            .join("")}
        </div>
        <div class="reveal-mid-action">
        ${
          !mp || canActAsHost()
            ? `<button type="button" class="btn btn-primary btn--spaced" id="next-round">
          ${roundIdx >= total - 1 ? "Voir les résultats →" : "Manche suivante →"}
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
        ${gameCumulativeScoresHtml({ gameId: "guesslie", gameLabel: "Guess The Lie", title: "Cumul des scores" })}`;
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
        ${gamePlayTitleHtml("guesslie", { title: "GUESS THE LIE" })}
        ${body}
        ${gameExitBarHtml()}
      `,
    });

    bindNav(app);
    bindExitGame(app);

    app.querySelectorAll("[data-pick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (phase !== "voting" || voteCommitInFlight != null) return;
        selected = Number(btn.getAttribute("data-pick"));
        render();
      });
    });

    app.querySelector("#confirm")?.addEventListener("click", () => {
      void submitVote(localPick());
    });

    app.querySelector("#guesslie-force")?.addEventListener("click", () => void forceReveal());

    app.querySelector("#next-round")?.addEventListener("click", withClickLock(nextRound));
  }

  function shouldSkipFullRender(prevIdx, prevPhase) {
    if (roundIdx !== prevIdx || phase !== prevPhase) return false;
    return phase === "voting" || phase === "reveal";
  }

  function patchVotingChrome() {
    const round = currentRound();
    if (!round || round.player === localName) return;
    const votes = getGuessLieSession().votes || {};
    const votedCount = countDetectiveVotes(votes, round);
    const totalDetectives = detectiveNamesForRound(round).length;
    const detectivesDone = allDetectivesVoted(votes, round);
    const forceBtn = app.querySelector("#guesslie-force");
    if (forceBtn) {
      forceBtn.textContent = `Révéler maintenant (${votedCount}/${totalDetectives})`;
    }
    const confirm = voteConfirmChrome({
      selected,
      committed: myVote,
      allIn: detectivesDone,
      emptyHint: "Choisis la lettre du mensonge.",
    });
    const hintEl = app.querySelector(".hint");
    if (hintEl && voteCommitInFlight == null) {
      hintEl.textContent = confirm.hint;
    }
    const confirmBtn = app.querySelector("#confirm");
    if (confirmBtn && voteCommitInFlight == null) {
      confirmBtn.textContent = confirm.confirmLabel;
      confirmBtn.disabled = confirm.confirmDisabled;
      confirmBtn.className = `btn ${confirm.confirmClass} btn--spaced`;
    } else if (confirmBtn && voteCommitInFlight != null) {
      const pendingVisible = syncPending.getState().visible;
      confirmBtn.textContent = pendingVisible ? "Envoi…" : confirm.confirmLabel;
      confirmBtn.disabled = true;
      confirmBtn.className = pendingVisible
        ? "btn btn-secondary btn--spaced"
        : `btn ${confirm.confirmClass} btn--spaced`;
    }
  }

  let lastAckedActingHostToken = getActingHostUiRefreshToken();

  function onSyncUpdate(row) {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (stopGameSessionListenerOnPostGame(row)) return;

    const prevIdx = roundIdx;
    const prevPhase = phase;
    const prevVotes = JSON.stringify(getGuessLieSession().votes || {});
    const ahTokenNow = getActingHostUiRefreshToken();
    const actingHostUiRefresh = needsActingHostUiRefresh(
      lastAckedActingHostToken,
      ahTokenNow
    );
    syncFromGl();
    const votesChanged = JSON.stringify(getGuessLieSession().votes || {}) !== prevVotes;
    const advanced =
      mp && (roundIdx !== prevIdx || (phase === "voting" && prevPhase === "reveal"));
    if (phase === "reveal" && prevPhase === "voting") {
      ensureRevealDisplay();
      render();
      lastAckedActingHostToken = ahTokenNow;
      return;
    }
    if (advanced) {
      revealResult = null;
      if (phase === "voting") {
        selected = null;
      }
      render();
      lastAckedActingHostToken = ahTokenNow;
      void tryAdvanceToReveal();
      return;
    }
    void tryAdvanceToReveal();
    const skipFull = shouldSkipFullRender(prevIdx, prevPhase);
    arch03AhLogSkipDecision("guessLie", {
      decision:
        skipFull && !votesChanged && !actingHostUiRefresh
          ? "skip-full-render"
          : "full-render",
      skipFull,
      votesChanged,
      actingHostUiRefresh,
      canActAsHost: canActAsHost(),
      phase,
    });
    if (skipFull && !votesChanged && !actingHostUiRefresh) {
      if (phase === "voting") patchVotingChrome();
      if (phase === "reveal") {
        refreshGameScoresBox(app, {
          gameId: "guesslie",
          gameLabel: "Guess The Lie",
          title: "Cumul des scores",
        });
      }
      return;
    }
    render();
    lastAckedActingHostToken = ahTokenNow;
  }

  const unsub = onGameSessionChange(onSyncUpdate);

  if (mp) {
    render();
    lastAckedActingHostToken = getActingHostUiRefreshToken();
    onSyncUpdate();
  } else {
    beginRound();
  }

  return () => {
    syncPending.dispose();
    mount.dispose();
    unsub();
    if (!mp) setLobbyWaiting();
  };
}
