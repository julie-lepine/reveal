import {
  HOT_TAKE_OPTIONS,
  HOT_TAKE_OPTION_COLORS,
  HOT_TAKE_TIMER_SEC,
  HOT_TAKE_POINTS_TIE,
} from "../../data/hotTakes.js";

import {
  getAllTakesForGame,
  getHotTakeEntryScreen,
  getHotTakeSession,
  simulateLobbyVotes,
  getMajorityOption,
  commitHotTakePlay,
  commitHotTakeVote,
  allHotTakeVotesIn,
  getHotTakeVotesForUi,
  resetHotTakeAfterGame,
} from "../core/hotTakeSession.js";
import { awardHotTakeVotes, EVENING_POINTS } from "../core/scoring.js";
import {
  applyMatchScoreDeltas,
  gameCumulativeScoresHtml,
  refreshGameScoresBox,
} from "../core/gameScores.js";
import { getActivePlayers, getActivePlayerNames } from "../core/players.js";
import { createSyncPending } from "../core/syncPending.js";
import { formatWinnersLabel, withCompetitionRanks } from "../core/competitionRank.js";
import {
  getLocalDisplayName,
  recordHotTakePlayed,
  restoreEveningScores,
  saveStatePatch,
  setLastGame,
  snapshotEveningScores,
} from "../core/state.js";
import { NEXT_ROUND_FAILED_LABEL, POST_GAME_FINISH_FAILED_LABEL, hostFailedLabel, noteHostActionError } from "../core/postGameFinish.js";
import { serializeLastGameStandings } from "../core/lastGamePodium.js";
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
  canActAsHost,
  isLobbyHost,
  getActingHostUserId,
  onGameSessionChange,
  getActingHostUiRefreshToken,
  needsActingHostUiRefresh,
  completeGameSession,
  hotTakeToRemote,
  stopGameSessionListenerOnPostGame,
  refreshGameSession,
  ensurePostGameScreen,
} from "../core/gameSync.js";
import { getSupabaseUserId } from "../core/supabaseAuth.js";
import { voteConfirmChrome, pickForVoteConfirm } from "../core/voteConfirm.js";
import { arch03AhLogSkipDecision } from "../core/arch03ActingHostDebug.js";
import { arch03RevealLog } from "../core/arch03RevealDebug.js";
import { watchLobbyDepartures } from "../core/lobbyDepartureWatch.js";

function buildHotTakeStandings(matchScores = {}) {
  const sorted = [...getActivePlayers()]
    .map((player) => ({
      ...player,
      score: Number(matchScores[player.name]) || 0,
    }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return withCompetitionRanks(sorted, (p) => p.score);
}

export function mountHotTake(app) {
  if (!requireLobbyPlay()) return null;

  const entry = getHotTakeEntryScreen();
  if (entry !== "hottake") {
    navigate(entry);
    return null;
  }

  const TAKES = getAllTakesForGame();
  if (!TAKES.length) {
    navigate("hottake-prep");
    return null;
  }

  if (getHotTakeSession().phase !== "final") {
    void setLobbyPlaying("hottake").catch(() => {});
  }

  let takeIdx = 0;
  let phase = "question";
  /** Vote validé (session). */
  let myVote = null;
  /** Choix local avant « Valider mon vote ». */
  let selected = null;
  let votes = {};
  let lastAward = null;
  let takeScored = false;
  /** Hôte : la fin de partie (« Voir les résultats ») n'est pas partie. */
  let finishFailed = false;
  /** Hôte : le dernier « Prochain Hot Take » n'est pas parti. */
  let nextRoundFailed = false;
  /** Évite deux révélations / double scoring concurrentes. */
  let revealInFlight = false;
  /** Vote en cours d’envoi - évite que la synchro efface l’UI avant la réponse serveur. */
  let voteCommitInFlight = null;
  const mount = createMountGuard();
  /** ARCH-22 - soft « Envoi… » ; ne remplace pas voteCommitInFlight. */
  const syncPending = createSyncPending({
    softDelayMs: 500,
    onChange: () => {
      if (!mount.isMounted() || !mount.isCurrentMount()) return;
      render();
    },
  });
  const localName = getLocalDisplayName();
  const mp = isGameSyncActive();

  /** Votes complets pour le scoring (session sync), pas le snapshot local du clic. */
  function votesForAward() {
    const fromSession = { ...getHotTakeVotesForUi() };
    if (voteCommitInFlight != null && fromSession[localName] == null) {
      fromSession[localName] = voteCommitInFlight;
    }
    if (!mp && Object.keys(fromSession).length === 0 && Object.keys(votes).length > 0) {
      return { ...votes };
    }
    votes = fromSession;
    return fromSession;
  }

  function alreadyScoredThisTake() {
    if (phase !== "reveal") return false;
    return takeScored || Boolean(getHotTakeSession().takeScored);
  }

  function sessionInReveal() {
    const session = getHotTakeSession();
    return session.phase === "reveal" || Boolean(session.takeScored);
  }

  function enterRevealUi() {
    syncFromSession();
    if (!lastAward && hotTakeLastRoundFromSession()) {
      const lr = hotTakeLastRoundFromSession();
      lastAward = {
        majority: lr.majority,
        pointsAwarded: Boolean(lr.pointsAwarded),
        deltas: lr.deltas || {},
        dissenters: lr.dissenters || [],
        majorityWinners: lr.majorityWinners || [],
      };
    }
    render();
  }

  function canAwardThisTake() {
    return !alreadyScoredThisTake() && (!mp || canActAsHost());
  }

  function syncFromSession() {
    const s = getHotTakeSession();
    if (s.takeIdx != null) takeIdx = s.takeIdx;
    if (s.phase) phase = s.phase;
    votes = { ...getHotTakeVotesForUi() };

    if (phase !== "voting") {
      myVote = null;
      selected = null;
    } else if (voteCommitInFlight != null) {
      myVote = voteCommitInFlight;
    } else {
      myVote = votes[localName] ?? null;
    }
    takeScored = Boolean(s.takeScored);
    if (phase === "voting" && !takeScored) {
      lastAward = null;
    }
  }

  function takeLabel(take) {
    if (typeof take === "string") return { text: take, author: null, themeId: null };
    return {
      text: take.text,
      author: take.author || null,
      themeId: take.themeId || null,
    };
  }

  function takeAuthorLine(take) {
    if (take.themeId !== "custom" || !take.author) return "";
    return `<p class="hot-take-author">Hot take de ${escapeHtml(take.author)}</p>`;
  }

  /**
   * Auteur à exclure du verdict (majorité + points), comme TruthMeter exclut l'auteur.
   * Uniquement les takes custom (vraie paternité) : les takes du pool reçoivent un
   * `author` pseudo-aléatoire (round-robin) qui n'est pas une vraie paternité - l'exclure
   * supprimerait à tort le vote d'un joueur à presque chaque manche.
   */
  function currentTakeVerdictAuthor() {
    const take = takeLabel(TAKES[takeIdx]);
    return take.themeId === "custom" && take.author ? take.author : null;
  }

  function voteCounts(votesMap = votes) {
    return HOT_TAKE_OPTIONS.reduce((acc, opt) => {
      acc[opt] = Object.values(votesMap).filter((v) => v === opt).length;
      return acc;
    }, {});
  }

  function hotTakePlayerVotesHtml(votesMap, majority = null) {
    const players = getActivePlayers();
    if (!players.length) return "";

    const rows = players
      .map((p) => {
        const choice = votesMap[p.name];
        const isOutsider = Boolean(majority && choice && choice !== majority);
        const voteHtml = choice
          ? `<span class="hot-take-vote-pill ${isOutsider ? "hot-take-vote-pill--outsider" : ""}" style="color:${HOT_TAKE_OPTION_COLORS[choice]}">${escapeHtml(choice)}${isOutsider ? " 🔥" : ""}</span>`
          : `<span class="muted">Pas voté</span>`;
        return `
          <div class="player-row player-row--compact ${isOutsider ? "player-row--outsider" : ""}">
            ${playerAvatarHtml(p)}
            ${playerNameHtml(p)}${isOutsider ? ` <span class="hot-take-outsider-tag">outsider</span>` : ""}
            ${voteHtml}
          </div>`;
      })
      .join("");

    return `
      <h3 class="section-title section-title--sm">Votes des joueurs</h3>
      <div class="card card--votes">${rows}</div>`;
  }

  function canChangeVote() {
    return phase === "voting";
  }

  function hotTakeSessionScores() {
    return getHotTakeSession().matchScores || {};
  }

  function hotTakeLastRoundFromSession() {
    return getHotTakeSession().lastRound || null;
  }

  function buildHotTakeLastRound(award) {
    if (!award?.pointsAwarded) return null;
    return {
      majority: award.majority,
      tied: Boolean(award.tied),
      pointsAwarded: true,
      deltas: award.deltas || {},
      dissenters: award.dissenters || [],
      majorityWinners: award.majorityWinners || [],
      tieWinners: award.tieWinners || [],
    };
  }

  function hotTakePlayersByCamp(votesMap, majority) {
    if (!majority) {
      return { outsiders: [], troupeau: [] };
    }
    const outsiders = [];
    const troupeau = [];
    getActivePlayers().forEach((player) => {
      const choice = votesMap[player.name];
      if (!choice) return;
      if (choice === majority) troupeau.push(player.name);
      else outsiders.push(player.name);
    });
    return { outsiders, troupeau };
  }

  function hotTakeRevealSummaryHtml(voteResult, votesMap, { pointsAwarded = false } = {}) {
    if (!voteResult) return "";
    if (voteResult.tied || !voteResult.majority) {
      if (pointsAwarded) {
        return `<p class="hint">Égalité - <strong>+${HOT_TAKE_POINTS_TIE} pts</strong> pour tout le monde.</p>`;
      }
      return `<p class="hint">Égalité - <strong>aucun point</strong> (pas de troupeau ni d'outsider).</p>`;
    }

    const majority = voteResult.majority;
    const { outsiders, troupeau } = hotTakePlayersByCamp(votesMap, majority);
    const namesHtml = (list) => list.map((name) => escapeHtml(name)).join(", ");
    let banner = "";

    if (pointsAwarded && outsiders.length) {
      if (outsiders.length === 1) {
        banner = `
          <div class="hot-take-outsider-banner hot-take-outsider-banner--solo">
            <p class="hot-take-outsider-banner__kicker">🔥 Outsider de la manche</p>
            <p class="hot-take-outsider-banner__title">Seul·e face au monde</p>
            <p class="hot-take-outsider-banner__body"><strong>${namesHtml(outsiders)}</strong> - respect · +${EVENING_POINTS.BONUS} pts</p>
          </div>`;
      } else {
        banner = `
          <div class="hot-take-outsider-banner">
            <p class="hot-take-outsider-banner__kicker">🔥 Camp outsider</p>
            <p class="hot-take-outsider-banner__title">Contre le troupeau</p>
            <p class="hot-take-outsider-banner__body"><strong>${namesHtml(outsiders)}</strong> - +${EVENING_POINTS.BONUS} pts chacun·e</p>
          </div>`;
      }
    }

    const localIsOutsider = pointsAwarded && outsiders.includes(localName);
    const localIsTroupeau = pointsAwarded && troupeau.includes(localName);
    const localLine = localIsOutsider
      ? `<p class="hot-take-outsider-local">T'es pas dans le troupeau - et c'est mieux pour ton score (+${EVENING_POINTS.BONUS}).</p>`
      : localIsTroupeau
        ? `<p class="hot-take-troupeau-local hint">Tu suis le troupeau (+${EVENING_POINTS.WIN}). Les outsiders ont pris +${EVENING_POINTS.BONUS}…</p>`
        : "";

    const troupeauLine = `<p class="hint">Troupeau : <strong style="color:${HOT_TAKE_OPTION_COLORS[majority]}">${majority}</strong>${
      pointsAwarded ? ` - +${EVENING_POINTS.WIN} pts` : ""
    }</p>`;

    return `${banner}${localLine}${troupeauLine}`;
  }

  function hotTakeAwardSummaryHtml(voteResult, votesMap, options = {}) {
    return hotTakeRevealSummaryHtml(voteResult, votesMap, options);
  }

  /** Message sous « Voir les résultats » quand la fin de partie n'est pas partie. */
  function finishFailedHtml() {
    return finishFailed ? `<p class="hint">${escapeHtml(hostFailedLabel(POST_GAME_FINISH_FAILED_LABEL))}</p>` : "";
  }

  async function finishHotTakeGame() {
    if (mp && !canActAsHost()) return;

    const live = getHotTakeSession();
    // Podium affiché sur l'écran résultats (plus de phase intermédiaire).
    if (live.phase !== "final") {
      const standings = buildHotTakeStandings(live.matchScores || {});
      recordHotTakePlayed();
      setLastGame({
        gameId: "hottake",
        title: "Hot Take",
        summary: `${TAKES.length} prises · ${formatWinnersLabel(standings)}`,
        standings: serializeLastGameStandings(standings),
      });
    }

    await showEveningResults();
  }

  async function showEveningResults() {
    if (mp && !canActAsHost()) return;

    const sessionBeforeReset = getHotTakeSession();
    const resetHt = await resetHotTakeAfterGame({ syncRemote: false });
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;

    if (mp) {
      try {
        await completeGameSession({
          gameId: "hottake",
          screen: "results",
          state: { hotTake: hotTakeToRemote(resetHt) },
        });
        finishFailed = false;
        ensurePostGameScreen("results", { from: "hottake", gameId: "hottake" });
      } catch (e) {
        // Fin de partie pas enregistrée : l'hôte retrouve sa partie (comme les
        // invités) et peut réessayer. Avant, il partait seul aux résultats, avec
        // une partie déjà remise à zéro sur son téléphone.
        console.warn("REVEAL completeGameSession:", e);
        saveStatePatch({ hotTakeGame: sessionBeforeReset });
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        noteHostActionError(e);
        finishFailed = true;
        syncFromSession();
        render();
      }
      return;
    }

    await setLobbyWaiting();
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    navigate("results", { navStack: ["home", "lobby", "game-select", "results"] });
  }

  async function goToReveal() {
    if (revealInFlight) return;
    arch03RevealLog("goToReveal handler", {
      localUserId: getSupabaseUserId() || null,
      actingHostUserId: getActingHostUserId(),
      isLobbyHost: isLobbyHost(),
      canActAsHost: canActAsHost(),
      phaseBefore: phase,
      takeScored,
    });
    if (mp && canActAsHost()) {
      await refreshGameSession();
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      syncFromSession();
    }
    const votesToScore = votesForAward();

    if (alreadyScoredThisTake()) {
      if (mp && getHotTakeSession().phase !== "reveal") {
        try {
          await commitHotTakePlay({
            phase: "reveal",
            takeScored: true,
            votes: votesToScore,
            voteEndsAt: null,
          });
        } catch {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          syncFromSession();
          render();
          return;
        }
      }
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      enterRevealUi();
      arch03RevealLog("enterRevealUi reason", { reason: "already-scored" });
      return;
    }

    if (!canAwardThisTake()) {
      if (mp) {
        try {
          await commitHotTakePlay({
            phase: "reveal",
            votes: votesToScore,
            voteEndsAt: null,
          });
        } catch {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          syncFromSession();
          render();
          return;
        }
      } else {
        phase = "reveal";
      }
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      enterRevealUi();
      arch03RevealLog("enterRevealUi reason", { reason: "no-award" });
      return;
    }

    revealInFlight = true;
    // Points de soirée avant cette manche : remis si l'envoi échoue (sinon un nouvel
    // essai les ajoutait une deuxième fois).
    const eveningBefore = snapshotEveningScores();
    try {
      let matchScores = getHotTakeSession().matchScores || {};
      let lastRound = getHotTakeSession().lastRound || null;
      let award = null;
      if (canAwardThisTake()) {
        // Le vote de l'auteur (take custom) ne compte ni dans la majorité ni dans les
        // points. Les votes commités (votesToScore) restent intacts pour l'affichage.
        const verdictAuthor = currentTakeVerdictAuthor();
        const votesForVerdict = verdictAuthor
          ? Object.fromEntries(
              Object.entries(votesToScore).filter(([name]) => name !== verdictAuthor)
            )
          : votesToScore;
        award = awardHotTakeVotes(votesForVerdict, HOT_TAKE_OPTIONS);
        matchScores = applyMatchScoreDeltas(matchScores, award.deltas || {});
        lastRound = buildHotTakeLastRound(award);
      }
      const eveningFlag = mp && isLobbyHost();
      arch03RevealLog("goToReveal commit payload", {
        withEveningScores: eveningFlag,
        withEveningScoresSource: "mp && isLobbyHost()",
        buildProof: "hotTake.js withEveningScores uses isLobbyHost (not canActAsHost)",
        phase: "reveal",
        takeScored: true,
        hasMatchScores: Boolean(matchScores),
        hasLastRound: Boolean(lastRound),
      });
      await commitHotTakePlay(
        {
          phase: "reveal",
          takeScored: true,
          votes: votesToScore,
          voteEndsAt: null,
          matchScores,
          lastRound,
        },
        {
          withEveningScores: eveningFlag,
          withPatchFeedback: mp && canActAsHost(),
        }
      );
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      // Uniquement après succès serveur (MP) : syncFromSession lit l'état autoritaire
      if (award) lastAward = award;
      takeScored = true;
      phase = "reveal";
      enterRevealUi();
      arch03RevealLog("enterRevealUi reason", {
        reason: "server-confirmed-reveal",
        phaseAfter: getHotTakeSession().phase,
        takeScoredAfter: getHotTakeSession().takeScored,
      });
    } catch (err) {
      if (getHotTakeSession().phase !== "reveal") restoreEveningScores(eveningBefore);
      arch03RevealLog("goToReveal aborted - stay on voting", {
        message: err?.message || String(err),
        phaseNow: getHotTakeSession().phase,
      });
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      syncFromSession();
      render();
    } finally {
      revealInFlight = false;
    }
  }

  async function startVotePhase() {
    if (mp && !canActAsHost()) return;
    const endsAt = new Date(Date.now() + HOT_TAKE_TIMER_SEC * 1000).toISOString();
    if (mp) {
      await commitHotTakePlay({
        phase: "voting",
        votes: {},
        takeScored: false,
        voteEndsAt: endsAt,
        intermissionEndsAt: null,
        pausedBy: null,
      });
    } else {
      phase = "voting";
      myVote = null;
      selected = null;
      votes = {};
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      render();
    }
  }

  async function startNextTakeVote() {
    if (mp && !canActAsHost()) return;
    try {
      await commitHotTakePlay({
        phase: "voting",
        takeIdx,
        votes: {},
        takeScored: false,
        voteEndsAt: new Date(Date.now() + HOT_TAKE_TIMER_SEC * 1000).toISOString(),
        intermissionEndsAt: null,
        pausedBy: null,
      });
    } catch (err) {
      arch03RevealLog("startNextTakeVote aborted", {
        message: err?.message || String(err),
        phaseNow: getHotTakeSession().phase,
      });
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      // Rien n'est parti : l'hôte reste sur le verdict et est prévenu (avant, le
      // bouton revenait sans explication).
      noteHostActionError(err);
      nextRoundFailed = true;
      syncFromSession();
      render();
      return;
    }
    nextRoundFailed = false;
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    selected = null;
    syncFromSession();
    render();
  }

  /** Filet de sécurité hôte : clôt le vote même si un joueur n'a pas voté. */
  async function forceReveal() {
    arch03RevealLog("forceReveal click", {
      localUserId: getSupabaseUserId() || null,
      actingHostUserId: getActingHostUserId(),
      isLobbyHost: isLobbyHost(),
      canActAsHost: canActAsHost(),
      phaseBefore: phase,
    });
    if (mp && !canActAsHost()) return;
    if (!mp && !myVote) {
      const pick = pickForVoteConfirm(selected, myVote) ?? HOT_TAKE_OPTIONS[0];
      myVote = pick;
      votes = simulateLobbyVotes(pick, HOT_TAKE_OPTIONS);
    }
    await goToReveal();
  }

  async function submitVote(pick) {
    if (pick == null || voteCommitInFlight != null) return;
    if (mp) {
      voteCommitInFlight = pick;
      const pendingToken = syncPending.start();
      render();
      try {
        await commitHotTakeVote(pick);
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        selected = null;
        myVote = pick;
      } catch {
        // Feedback déjà affiché ; rollback session dans commitHotTakeVote.
      } finally {
        voteCommitInFlight = null;
        syncPending.end(pendingToken);
        if (mount.isMounted() && mount.isCurrentMount()) syncFromSession();
      }
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      if (allHotTakeVotesIn() && canActAsHost()) {
        await goToReveal();
        return;
      }
    } else {
      myVote = pick;
      selected = null;
      votes = simulateLobbyVotes(pick, HOT_TAKE_OPTIONS);
      render();
      await goToReveal();
      return;
    }
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    render();
  }

  function countPlayersVoted() {
    const base = getHotTakeVotesForUi();
    if (voteCommitInFlight != null) {
      base[localName] = voteCommitInFlight;
    }
    const names = getActivePlayerNames();
    return names.filter((name) => base[name] != null && base[name] !== "").length;
  }

  function render() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    syncFromSession();
    const take = takeLabel(TAKES[takeIdx]);
    const total = TAKES.length;
    const counts = voteCounts();
    const totalVotes = Object.values(counts).reduce((a, b) => a + b, 0);
    const host = !mp || canActAsHost();
    const voteOptionsHint =
      "Valide = d'accord · Acceptable = bof · Criminel = pas d'accord";
    const outsiderTip = `<p class="hint hot-take-outsider-tip">💡 La minorité fait mieux que le troupeau (+${EVENING_POINTS.BONUS} vs +${EVENING_POINTS.WIN}). Ose le contre-pied ?</p>`;

    let phaseHtml = "";

    if (phase === "question") {
      phaseHtml = host
        ? `<p class="hint hot-take-outsider-tip">Ici, parfois c'est mieux d'être outsider (+${EVENING_POINTS.BONUS} pts).</p>
        <p class="hint">Vote simultané - lance le vote quand tout le monde est prêt.</p>
        <button type="button" class="btn btn-primary" id="start-vote">Lancer le vote →</button>`
        : `<p class="hint hot-take-outsider-tip">Ici, parfois c'est mieux d'être outsider (+${EVENING_POINTS.BONUS} pts).</p>
        <p class="hint">En attente que l'hôte lance le vote…</p>`;
    }

    if (phase === "voting") {
      const canVote = canChangeVote();
      const votedCount = countPlayersVoted();
      const totalPlayers = getActivePlayers().length;
      const allIn = allHotTakeVotesIn();
      const confirm = voteConfirmChrome({
        selected,
        committed: myVote,
        allIn,
        emptyHint: "Choisis ton camp !",
      });
      const confirmBusy = voteCommitInFlight != null;
      const confirmLabel = syncPending.getState().visible
        ? "Envoi…"
        : confirm.confirmLabel;
      phaseHtml = `
        <p class="label-upper label-upper--muted">Vote simultané</p>
        <div class="vote-buttons">
          ${HOT_TAKE_OPTIONS.map(
            (opt) => `
            <button type="button" class="vote-btn ${confirm.displayPick === opt ? "vote-btn--active" : ""}"
              data-vote="${opt}" style="--vote-color:${HOT_TAKE_OPTION_COLORS[opt]}"
              ${canVote ? "" : "disabled"}>
              ${opt}${confirm.displayPick === opt ? " ✓" : ""}
            </button>`
          ).join("")}
        </div>
        <p class="hint">${voteOptionsHint}</p>
        ${outsiderTip}
        <p class="hint">${escapeHtml(confirm.hint)}</p>
        <button type="button" class="btn ${confirm.confirmClass} btn--spaced" id="hottake-confirm"
          ${confirm.confirmDisabled || confirmBusy ? "disabled" : ""}>${escapeHtml(confirmLabel)}</button>
        ${
          host
            ? `<button type="button" class="btn btn-secondary btn--spaced" id="hottake-force">
                Révéler maintenant (${votedCount}/${totalPlayers})
              </button>`
            : ""
        }`;
    }

    if (phase === "reveal") {
      const revealVotes = votesForAward();
      const revealCounts = voteCounts(revealVotes);
      const revealTotal = Object.values(revealCounts).reduce((a, b) => a + b, 0);
      const voteResult = getMajorityOption(revealVotes, HOT_TAKE_OPTIONS);
      const crownOpt = voteResult.majority;
      const pointsAwarded = Boolean(
        lastAward?.pointsAwarded || hotTakeLastRoundFromSession()?.pointsAwarded
      );
      const awardHtml = hotTakeAwardSummaryHtml(voteResult, revealVotes, { pointsAwarded });
      phaseHtml = `
        <h3 class="section-title">Résultats du vote</h3>
        ${awardHtml}
        ${HOT_TAKE_OPTIONS.map((opt) => {
          const n = revealCounts[opt] || 0;
          const pct = revealTotal ? Math.round((n / revealTotal) * 100) : 0;
          const isTroupeau = crownOpt && opt === crownOpt;
          const isOutsiderCamp = crownOpt && opt !== crownOpt && n > 0;
          const campLabel = isTroupeau ? " 👑" : isOutsiderCamp ? " 🔥" : "";
          return `
            <div class="result-row ${isOutsiderCamp ? "result-row--outsider" : ""}">
              <div class="result-row__head">
                <span style="color:${HOT_TAKE_OPTION_COLORS[opt]}">${opt}${campLabel}${isOutsiderCamp ? ` <span class="hot-take-outsider-tag">outsider</span>` : ""}</span>
                <span class="muted">${n} vote${n > 1 ? "s" : ""} · ${pct}%</span>
              </div>
              <div class="progress">
                <div class="progress-fill" style="width:${pct}%;background:${HOT_TAKE_OPTION_COLORS[opt]}"></div>
              </div>
            </div>`;
        }).join("")}
        ${hotTakePlayerVotesHtml(revealVotes, crownOpt)}
        <div class="reveal-mid-action">
        ${
          host
            ? `<button type="button" class="btn btn-primary btn--spaced" id="next-take">
          ${takeIdx < total - 1 ? "Prochain Hot Take →" : "Voir les résultats →"}
        </button>${
              nextRoundFailed
                ? `<p class="hint">${escapeHtml(hostFailedLabel(NEXT_ROUND_FAILED_LABEL))}</p>`
                : ""
            }${finishFailedHtml()}`
            : `<p class="hint">En attente de l'hôte pour la suite…</p>`
        }
        </div>
        ${gameCumulativeScoresHtml({
          gameLabel: "Hot Take",
          title: "Cumul des scores",
          scores: hotTakeSessionScores(),
        })}`;
    }

    // Legacy : ancienne session encore en phase final → bascule vers résultats.
    if (phase === "final") {
      phaseHtml = `
        <div class="card card--highlight hottake-final">
          <p class="label-upper label-upper--hot">🔥 Hot Take</p>
          <h3 class="section-title">Partie terminée</h3>
          <p class="hint">Le podium s'affiche dans les résultats de la soirée.</p>
          ${
            !mp || canActAsHost()
              ? `<button type="button" class="btn btn-primary btn--spaced" data-hottake-action="show-results">Voir les résultats</button>${finishFailedHtml()}`
              : `<p class="hint">En attente de l'hôte pour afficher les résultats…</p>`
          }
        </div>`;
    }

    const mainContent =
      phase === "final"
        ? `
        <div class="game-header">
          <div class="dots">${TAKES.map((_, i) =>
            `<span class="dot ${i === takeIdx ? "dot--active" : i < takeIdx ? "dot--done" : ""}"></span>`
          ).join("")}</div>
          <span class="muted">${Math.min(takeIdx + 1, total)}/${total}</span>
        </div>
        ${gamePlayTitleHtml("hottake-prep", { title: "HOT TAKE" })}
        ${phaseHtml}
        ${gameExitBarHtml()}`
        : `
        <div class="game-header">
          <div class="dots">${TAKES.map((_, i) =>
            `<span class="dot ${i === takeIdx ? "dot--active" : i < takeIdx ? "dot--done" : ""}"></span>`
          ).join("")}</div>
          <span class="muted">${takeIdx + 1}/${total}</span>
        </div>
        ${gamePlayTitleHtml("hottake-prep", { title: "HOT TAKE" })}
        <div class="card card--hot">
          <p class="label-upper label-upper--hot">🔥 Hot Take #${takeIdx + 1}</p>
          ${takeAuthorLine(take)}
          <p class="hot-take-text">"${escapeHtml(take.text)}"</p>
        </div>
        ${phaseHtml}
        ${gameExitBarHtml()}`;

    app.innerHTML = pageShell({
      backTarget: "back",
      content: mainContent,
    });

    bindNav(app);
    bindExitGame(app);

    app.querySelector("#start-vote")?.addEventListener("click", () => startVotePhase());

    app.querySelectorAll("[data-vote]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!canChangeVote()) return;
        selected = btn.getAttribute("data-vote");
        render();
      });
    });

    app.querySelector("#hottake-confirm")?.addEventListener("click", () => {
      void submitVote(pickForVoteConfirm(selected, myVote));
    });

    app.querySelector("#hottake-force")?.addEventListener("click", () => {
      void forceReveal();
    });

    app.querySelector("#next-take")?.addEventListener("click", withClickLock(async () => {
      if (takeIdx < total - 1) {
        const nextIdx = takeIdx + 1;
        takeIdx = nextIdx;
        myVote = null;
        selected = null;
        votes = {};
        lastAward = null;
        takeScored = false;
        await startNextTakeVote();
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        render();
      } else {
        await finishHotTakeGame();
      }
    }));

    app.querySelectorAll("[data-hottake-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.getAttribute("data-hottake-action");
        if (action === "show-results") {
          await showEveningResults();
        }
      });
    });
  }

  function shouldSkipFullRender(prevPhase, prevTake, prevVotesJson) {
    if (phase !== prevPhase || takeIdx !== prevTake) return false;
    if (phase !== "voting") return false;
    const votesNow = JSON.stringify(getHotTakeSession().votes || {});
    if (votesNow !== prevVotesJson) return false;
    return true;
  }

  function patchVotingChrome() {
    const votedCount = countPlayersVoted();
    const totalPlayers = getActivePlayers().length;
    const forceBtn = app.querySelector("#hottake-force");
    if (forceBtn) {
      forceBtn.textContent = `Révéler maintenant (${votedCount}/${totalPlayers})`;
    }
  }

  /** Acquitté seulement après full-render (ou enterRevealUi), jamais au début du listener. */
  let lastAckedActingHostToken = getActingHostUiRefreshToken();

  const unsubGame = onGameSessionChange((row) => {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (stopGameSessionListenerOnPostGame(row)) return;

    const prevPhase = phase;
    const prevTake = takeIdx;
    const prevVotesJson = JSON.stringify(getHotTakeSession().votes || {});
    const ahTokenNow = getActingHostUiRefreshToken();
    const actingHostUiRefresh = needsActingHostUiRefresh(
      lastAckedActingHostToken,
      ahTokenNow
    );
    syncFromSession();

    if (phase === "voting" && sessionInReveal()) {
      enterRevealUi();
      lastAckedActingHostToken = ahTokenNow;
      return;
    }

    if (phase === "voting" && canActAsHost() && allHotTakeVotesIn()) {
      void goToReveal();
      return;
    }

    if (phase === "reveal" && prevPhase !== "reveal") {
      enterRevealUi();
      lastAckedActingHostToken = ahTokenNow;
      return;
    }

    const skipFull = shouldSkipFullRender(prevPhase, prevTake, prevVotesJson);
    const canAct = canActAsHost();

    if (phase === "reveal" && prevPhase === "reveal" && !actingHostUiRefresh) {
      arch03AhLogSkipDecision("hotTake", {
        decision: "early-return-reveal-scores-only",
        skipFull,
        actingHostUiRefresh,
        lastAckedActingHostToken,
        ahTokenNow,
        canActAsHost: canAct,
        phase,
      });
      refreshGameScoresBox(app, {
        gameLabel: "Hot Take",
        title: "Cumul des scores",
        scores: hotTakeSessionScores(),
      });
      return;
    }

    if (skipFull && !actingHostUiRefresh) {
      arch03AhLogSkipDecision("hotTake", {
        decision: "skip-full-render",
        skipFull,
        actingHostUiRefresh,
        lastAckedActingHostToken,
        ahTokenNow,
        canActAsHost: canAct,
        phase,
      });
      patchVotingChrome();
      return;
    }
    arch03AhLogSkipDecision("hotTake", {
      decision: "full-render",
      skipFull,
      actingHostUiRefresh,
      lastAckedActingHostToken,
      ahTokenNow,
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
        if (!mount.isMounted() || !mount.isCurrentMount()) return;
        syncFromSession();
        if (phase !== "voting") return;
        if (canActAsHost() && allHotTakeVotesIn()) {
          void goToReveal();
          return;
        }
        patchVotingChrome();
      })
    : () => {};

  syncFromSession();
  render();
  lastAckedActingHostToken = getActingHostUiRefreshToken();

  return () => {
    syncPending.dispose();
    mount.dispose();
    unsubGame();
    unsubDeparture();
    if (!mp) setLobbyWaiting();
  };
}
