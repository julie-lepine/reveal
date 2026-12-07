import { SPEED_VOTE_POINTS_WINNER } from "../../data/speedVote.js";
import {
  getSpeedVoteEntryScreen,
  getSpeedVoteSession,
  getSpeedVoteQuestions,
  getSpeedVoteModifier,
  getVoteTargets,
  commitSpeedVotePlay,
  commitSpeedVoteVote,
  allSpeedVoteVotesIn,
  countSpeedVoteVotersIn,
  simulateSpeedVoteLobbyVotes,
  countSpeedVoteResults,
  startSpeedVoteRound,
} from "../core/speedVoteSession.js";
import { awardSpeedVoteRound } from "../core/scoring.js";
import { applyMatchScoreDeltas, gameCumulativeScoresHtml, refreshGameScoresBox } from "../core/gameScores.js";
import {
  getLocalDisplayName,
  recordSpeedVotePlayed,
  restoreEveningScores,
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
import { getLobbyParticipants } from "../core/lobby.js";
import { getActivePlayers } from "../core/players.js";
import { setLobbyPlaying, setLobbyWaiting } from "../core/lobby.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { withClickLock } from "../core/actionLock.js";
import { createMountGuard } from "../core/mountLifecycle.js";
import { navigate } from "../core/router.js";
import { escapeHtml, pageShell } from "../core/ui.js";
import { gamePlayTitleHtml } from "../core/gameTitle.js";
import { playerAvatarHtml, playerNameHtml } from "../core/signatureUi.js";
import { bindNav } from "../screens/nav.js";
import { gameExitBarHtml, bindExitGame } from "../core/exitGame.js";
import {
  isGameSyncActive,
  isLobbyHost,
  canActAsHost,
  onGameSessionChange,
  getActingHostUiRefreshToken,
  needsActingHostUiRefresh,
  completeGameSession,
  stopGameSessionListenerOnPostGame,
  refreshGameSession,
  ensurePostGameScreen,
} from "../core/gameSync.js";
import { arch03AhLogSkipDecision } from "../core/arch03ActingHostDebug.js";
import { watchLobbyDepartures } from "../core/lobbyDepartureWatch.js";
import { serializeLastGameStandings } from "../core/lastGamePodium.js";
import { currentGameStandings } from "../core/gameScores.js";

export function mountSpeedVote(app) {
  if (!requireLobbyPlay()) return null;

  const entry = getSpeedVoteEntryScreen();
  if (entry !== "speedvote") {
    navigate(entry);
    return null;
  }

  const QUESTIONS = getSpeedVoteQuestions();
  if (!QUESTIONS.length) {
    navigate("speedvote-prep");
    return null;
  }

  void setLobbyPlaying("speedvote").catch(() => {});

  const mount = createMountGuard();
  let roundIdx = 0;
  let phase = "voting";
  let myVote = null;
  let votes = {};
  let lastAward = null;
  let takeScored = false;
  let revealInFlight = false;
  /** Hôte : la fin de partie (« Voir les résultats ») n'est pas partie. */
  let finishFailed = false;
  /** Hôte : le dernier « Prochaine question » n'est pas parti. */
  let nextRoundFailed = false;
  /** Hôte : le dernier envoi du verdict n'est pas parti (il reste sur le vote). */
  let revealFailed = false;
  let currentQuestion = QUESTIONS[0];
  let modifier = "normal";
  const localName = getLocalDisplayName();
  const mp = isGameSyncActive();

  function alreadyScoredThisRound() {
    if (phase !== "reveal") return false;
    return takeScored || Boolean(getSpeedVoteSession().roundScored);
  }

  function syncFromSession() {
    const s = getSpeedVoteSession();
    const prevRound = roundIdx;
    if (s.roundIdx != null) roundIdx = s.roundIdx;
    if (s.phase) phase = s.phase;
    if (s.currentQuestion) currentQuestion = s.currentQuestion;
    if (s.modifier) modifier = s.modifier;
    votes = { ...(s.votes || {}) };
    myVote = votes[localName] ?? null;
    if (roundIdx !== prevRound || phase !== "reveal") {
      lastAward = null;
    }
    if (roundIdx !== prevRound || phase !== "voting") revealFailed = false;
    takeScored = Boolean(s.roundScored);
  }

  function playerMeta(name) {
    const p = getLobbyParticipants().find((x) => x.name === name);
    return { color: p?.color || "#A78BFA", emoji: p?.emoji || "🎭" };
  }

  function modifierBadgeHtml() {
    const mod = getSpeedVoteModifier({ modifier });
    if (mod.id === "normal") return "";
    return `<p class="speedvote-modifier speedvote-modifier--${mod.id}">${mod.emoji} ${escapeHtml(mod.label)}</p>`;
  }

  /**
   * Joueurs qui peuvent gagner la manche : ceux encore dans le salon. Un joueur parti
   * garde les votes qu'il a donnés (ils comptent pour les autres) et ceux qu'il a
   * reçus restent affichés, mais il n'est pas déclaré gagnant (ses points seraient
   * perdus) : c'est le joueur présent le plus voté qui gagne.
   */
  function eligibleWinnerNames() {
    return getActivePlayers().map((p) => p.name);
  }

  function previewRoundAward() {
    const mod = getSpeedVoteModifier({ modifier });
    const { leaders } = countSpeedVoteResults(votes, { eligibleWinners: eligibleWinnerNames() });
    const pointsAwarded = SPEED_VOTE_POINTS_WINNER * mod.multiplier;
    const deltas = {};
    leaders.forEach((name) => {
      deltas[name] = pointsAwarded;
    });
    return {
      winners: leaders,
      pointsAwarded,
      deltas,
    };
  }

  function speedVoteSessionScores() {
    return getSpeedVoteSession().matchScores || {};
  }

  async function transitionToReveal() {
    if (alreadyScoredThisRound()) return;
    if (mp && !canActAsHost()) return;
    if (revealInFlight) return;

    revealInFlight = true;
    // Points de soirée avant cette manche : remis si l'envoi échoue (sinon un nouvel
    // essai les ajoutait une deuxième fois).
    const eveningBefore = snapshotEveningScores();
    try {
      takeScored = true;
      let matchScores = getSpeedVoteSession().matchScores || {};
      if (!mp || canActAsHost()) {
        const mod = getSpeedVoteModifier({ modifier });
        lastAward = awardSpeedVoteRound(votes, {
          multiplier: mod.multiplier,
          eligibleWinners: eligibleWinnerNames(),
        });
        matchScores = applyMatchScoreDeltas(matchScores, lastAward.deltas || {});
      } else {
        lastAward = previewRoundAward();
      }
      await commitSpeedVotePlay(
        {
          phase: "reveal",
          roundScored: true,
          votes,
          voteEndsAt: null,
          matchScores,
        },
        { withEveningScores: mp && isLobbyHost() }
      );
      revealFailed = false;

      if (!mp) {
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        phase = "reveal";
        render();
      }
    } catch (err) {
      // Verdict pas parti : l'hôte reste sur le vote (comme les invités), les points
      // sont remis, et un message lui dit de réessayer (« Révéler maintenant »).
      // Avant, l'erreur n'était attrapée nulle part : aucun message.
      console.warn("REVEAL speedvote verdict:", err);
      if (getSpeedVoteSession().phase !== "reveal") {
        restoreEveningScores(eveningBefore);
        takeScored = Boolean(getSpeedVoteSession().roundScored);
        noteHostActionError(err);
        revealFailed = true;
      }
      if (mount.isMounted() && mount.isCurrentMount()) render();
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

  function voteButtonsHtml() {
    const targets = getVoteTargets();
    if (!targets.length) {
      return `<p class="hint">Aucun joueur dans le lobby.</p>`;
    }
    return `
      <div class="speedvote-vote-grid">
        ${targets
          .map((p) => {
            const active = myVote === p.name;
            const selfLabel = p.isLocal || p.name === localName ? ' <span class="muted">(toi)</span>' : "";
            return `
          <button type="button" class="speedvote-vote-btn ${active ? "speedvote-vote-btn--active" : ""}"
            data-vote-player="${escapeHtml(p.name)}" style="--vote-color:${escapeHtml(p.color)}">
            ${playerAvatarHtml(p, "speedvote-vote-btn__avatar")}
            <span class="speedvote-vote-btn__name">${playerNameHtml(p, "speedvote-vote-btn__name-text")}${selfLabel}</span>
            ${active ? '<span class="speedvote-vote-btn__check">✓</span>' : ""}
          </button>`;
          })
          .join("")}
      </div>`;
  }

  function revealHtml() {
    const { counts, leaders: liveLeaders, totalVotes } = countSpeedVoteResults(votes, {
      eligibleWinners: eligibleWinnerNames(),
    });
    // Hôte : les gagnants réellement payés (un départ après le verdict ne déplace
    // pas la couronne chez lui).
    const leaders = lastAward?.winners || liveLeaders;
    const mod = getSpeedVoteModifier({ modifier });
    const names = Object.keys(counts).sort(
      (a, b) => (counts[b] || 0) - (counts[a] || 0)
    );
    const host = !mp || canActAsHost();

    const points = SPEED_VOTE_POINTS_WINNER * mod.multiplier;
    const awardHtml = leaders.length
      ? `<p class="hint">👑 ${leaders.map((n) => escapeHtml(n)).join(", ")} - <strong>+${points} pts</strong>${mod.multiplier > 1 ? " (×2)" : ""}</p>`
      : `<p class="hint">Aucun vote enregistré pour cette manche.</p>`;

    const bars = names.length
      ? names
          .map((name) => {
            const n = counts[name] || 0;
            const pct = totalVotes ? Math.round((n / totalVotes) * 100) : 0;
            const meta = playerMeta(name);
            const crown = leaders.includes(name) ? " 👑" : "";
            return `
            <div class="result-row">
              <div class="result-row__head">
                <span style="color:${escapeHtml(meta.color)}">${escapeHtml(name)}${crown}</span>
                <span class="muted">${n} vote${n > 1 ? "s" : ""} · ${pct}%</span>
              </div>
              <div class="progress">
                <div class="progress-fill" style="width:${pct}%;background:${escapeHtml(meta.color)}"></div>
              </div>
            </div>`;
          })
          .join("")
      : `<p class="hint muted">Pas de votes.</p>`;

    return `
      <h3 class="section-title">Résultats du vote</h3>
      ${awardHtml}
      ${bars}
      <div class="card card--votes">
        ${Object.entries(votes)
          .map(([voter, target]) => {
            const t = playerMeta(target);
            return `
            <div class="player-row player-row--compact">
              <span class="player-name">${escapeHtml(voter)}</span>
              <span style="color:${escapeHtml(t.color)};font-weight:800">→ ${escapeHtml(target)}</span>
            </div>`;
          })
          .join("")}
      </div>
      <div class="reveal-mid-action">
      ${
        host
          ? `<button type="button" class="btn btn-primary btn--spaced" id="next-round">
          ${roundIdx < QUESTIONS.length - 1 ? "Prochaine question →" : "Voir les résultats →"}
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
        gameLabel: "SpeedVote",
        title: "Cumul des scores",
        scores: speedVoteSessionScores(),
      })}`;
  }

  function render() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    syncFromSession();
    const total = QUESTIONS.length;
    const host = !mp || canActAsHost();
    const mod = getSpeedVoteModifier({ modifier });

    const voteHint = mp
      ? myVote
        ? allSpeedVoteVotesIn()
          ? "Tout le monde a voté !"
          : "En attente des autres joueurs…"
        : "Choisis un joueur !"
      : myVote
        ? "Les autres votent…"
        : "Choisis un joueur !";

    let phaseHtml = "";

    if (phase === "voting") {
      const votedCount = countSpeedVoteVotersIn();
      // Dénominateur = votants attendus (joueurs actifs), cohérent avec
      // allSpeedVoteVotesIn() et patchVotingChrome(), pas le nombre de cibles votables.
      const totalPlayers = getActivePlayers().length;
      phaseHtml = `
        ${modifierBadgeHtml()}
        <p class="label-upper label-upper--muted">Vote simultané</p>
        ${voteButtonsHtml()}
        <p class="hint">${voteHint}</p>
        ${
          host
            ? `<button type="button" class="btn btn-secondary btn--spaced" id="speedvote-force">
                Révéler maintenant (${votedCount}/${totalPlayers})
              </button>${
                revealFailed ? `<p class="hint">${escapeHtml(hostFailedLabel(REVEAL_FAILED_LABEL))}</p>` : ""
              }`
            : ""
        }`;
    }

    if (phase === "reveal") {
      phaseHtml = revealHtml();
    }

    app.innerHTML = pageShell({
      backTarget: "back",
      content: `
        <div class="game-header">
          <div class="dots">${QUESTIONS.map((_, i) =>
            `<span class="dot ${i === roundIdx ? "dot--active" : i < roundIdx ? "dot--done" : ""}"></span>`
          ).join("")}</div>
          <span class="muted">${roundIdx + 1}/${total}</span>
        </div>
        ${gamePlayTitleHtml("speedvote-prep", { title: "SPEED VOTE" })}
        <div class="card card--speed">
          <p class="label-upper label-upper--gold">⚡ Question #${roundIdx + 1}</p>
          <p class="hot-take-text">${escapeHtml(currentQuestion)}</p>
        </div>
        ${phaseHtml}
        ${gameExitBarHtml()}
      `,
    });

    bindNav(app);
    bindExitGame(app);

    app.querySelectorAll("[data-vote-player]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-vote-player");
        void handleSpeedVotePick(target);
      });
    });

    async function handleSpeedVotePick(target) {
      if (phase !== "voting" || myVote) return;
      if (!target) return;
      if (!mp) {
        myVote = target;
        votes = { ...votes, [localName]: target };
        votes = simulateSpeedVoteLobbyVotes(target);
        await goToReveal();
        return;
      }
      try {
        await commitSpeedVoteVote(target);
      } catch (error) {
        // Catch terminal UI (SYN-VOTE-ROLLBACK-01A) :
        // - feedback déjà présenté par patchGameStateWithFeedback ;
        // - rollback déjà effectué par commitSpeedVoteVote ;
        // - pas de seconde notification ici ;
        // - responsabilité : terminer le geste UI (grille re-votable).
        void error;
        if (!mount.isMounted() || !mount.isCurrentMount()) return;
        syncFromSession();
        myVote = getSpeedVoteSession().votes?.[localName] ?? null;
        render();
        return;
      }
      if (!mount.isMounted() || !mount.isCurrentMount()) return;
      syncFromSession();
      myVote = getSpeedVoteSession().votes?.[localName] ?? target;
      if (allSpeedVoteVotesIn() && canActAsHost()) {
        try {
          await goToReveal();
        } catch {
          // Reveal : feedback éventuel ailleurs ; ne pas rollback le vote confirmé.
        }
      }
      if (!mount.isMounted() || !mount.isCurrentMount()) return;
      render();
    }

    app.querySelector("#speedvote-force")?.addEventListener("click", () => {
      void forceReveal();
    });

    app.querySelector("#next-round")?.addEventListener("click", withClickLock(async () => {
      if (roundIdx < total - 1) {
        const nextIdx = roundIdx + 1;
        try {
          await startSpeedVoteRound(nextIdx);
        } catch (e) {
          // Rien n'est parti : l'hôte reste sur le verdict, comme les invités.
          console.warn("REVEAL speedvote question suivante:", e);
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          noteHostActionError(e);
          nextRoundFailed = true;
          syncFromSession();
          render();
          return;
        }
        nextRoundFailed = false;
        if (!(mp && isLobbyHost())) {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          syncFromSession();
        }
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        render();
      } else {
        recordSpeedVotePlayed();
        const winners = lastAward?.winners?.join(", ") || "-";
        setLastGame({
          gameId: "speedvote",
          title: "SpeedVote",
          summary: `${total} manches · derniers gagnants : ${winners}`,
          standings: serializeLastGameStandings(currentGameStandings("speedvote")),
        });
        if (mp) {
          try {
            await completeGameSession({ gameId: "speedvote", screen: "results", state: {} });
            finishFailed = false;
            ensurePostGameScreen("results", { from: "speedvote", gameId: "speedvote" });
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
          navigate("results", { navStack: ["home", "lobby", "game-select", "results"] });
        }
      }
    }));

  }

  function shouldSkipFullRender(prevPhase, prevRound, prevVotesJson) {
    if (phase !== prevPhase || roundIdx !== prevRound) return false;
    if (phase !== "voting" && phase !== "reveal") return false;
    const votesNow = JSON.stringify(getSpeedVoteSession().votes || {});
    if (votesNow !== prevVotesJson) return false;
    return true;
  }

  function patchVotingChrome() {
    const votedCount = countSpeedVoteVotersIn();
    const totalPlayers = getActivePlayers().length;
    const forceBtn = app.querySelector("#speedvote-force");
    if (forceBtn) {
      forceBtn.textContent = `Révéler maintenant (${votedCount}/${totalPlayers})`;
    }
  }

  let lastAckedActingHostToken = getActingHostUiRefreshToken();

  const unsub = onGameSessionChange((row) => {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (stopGameSessionListenerOnPostGame(row)) return;

    const prevPhase = phase;
    const prevRound = roundIdx;
    const prevVotesJson = JSON.stringify(getSpeedVoteSession().votes || {});
    const ahTokenNow = getActingHostUiRefreshToken();
    const actingHostUiRefresh = needsActingHostUiRefresh(
      lastAckedActingHostToken,
      ahTokenNow
    );
    syncFromSession();
    if (!currentQuestion && QUESTIONS[roundIdx]) {
      currentQuestion = QUESTIONS[roundIdx];
    }
    if (phase === "voting" && canActAsHost() && allSpeedVoteVotesIn()) {
      void goToReveal();
      return;
    }
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    const skipFull = shouldSkipFullRender(prevPhase, prevRound, prevVotesJson);
    arch03AhLogSkipDecision("speedVote", {
      decision: skipFull && !actingHostUiRefresh ? "skip-full-render" : "full-render",
      skipFull,
      actingHostUiRefresh,
      canActAsHost: canActAsHost(),
      phase,
    });
    if (skipFull && !actingHostUiRefresh) {
      if (phase === "voting") patchVotingChrome();
      if (phase === "reveal") {
        refreshGameScoresBox(app, {
          gameLabel: "SpeedVote",
          title: "Cumul des scores",
          scores: speedVoteSessionScores(),
        });
      }
      return;
    }
    render();
    lastAckedActingHostToken = ahTokenNow;
  });

  // Un joueur quitte le salon : s'il était le dernier à ne pas avoir voté, la
  // manche peut se conclure (rien d'autre ne la relancerait).
  const unsubDeparture = mp
    ? watchLobbyDepartures(() => {
        if (!mount.isMounted() || !mount.isCurrentMount()) return;
        syncFromSession();
        if (phase !== "voting") return;
        if (canActAsHost() && allSpeedVoteVotesIn()) {
          void goToReveal().catch((err) => {
            console.warn("REVEAL speedvote révélation après départ :", err);
          });
          return;
        }
        patchVotingChrome();
      })
    : () => {};

  render();
  lastAckedActingHostToken = getActingHostUiRefreshToken();

  return () => {
    mount.dispose();
    unsub();
    unsubDeparture();
  };
}
