import { getEveningRecap } from "../core/eveningRecap.js";
import { getLobbyStatus, getLobbyGameId } from "../core/lobby.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { getCurrentScreen } from "../core/router.js";
import { escapeHtml, pageShell } from "../core/ui.js";
import { bindNav } from "./nav.js";
import {
  eveningRecapRestartButtonHtml,
  eveningRecapOtherGameButtonHtml,
  bindRestartGameButtons,
  resolveLastGameForRestart,
} from "../core/restartGame.js";
import { eveningGameLeaderboardsHtml, currentGameStandings } from "../core/gameScores.js";
import { lastGamePodiumHtml, serializeLastGameStandings } from "../core/lastGamePodium.js";
import { formatPlayerWithBadge } from "../core/badges.js";
import {
  isGameSyncActive,
  onGameSessionChange,
  refreshEveningScoresFromSession,
  routeToActiveGameIfNeeded,
  tryFollowHostGameSession,
  getCachedGameSession,
} from "../core/gameSync.js";
import { refreshLobbyFromSupabase, onLobbyBundleUpdated } from "../core/supabaseLobby.js";
import { bindReclaimHostButtons, reclaimHostCtaHtml } from "../core/reclaimHostCta.js";

/**
 * Classement manquant (invité dont la fin de partie de l'hôte n'est pas encore
 * arrivée, ancien enregistrement) : on le reconstruit avec les points de CE jeu.
 */
function withFallbackStandings(last) {
  if (!last?.gameId || (Array.isArray(last.standings) && last.standings.length)) return last;
  const standings = serializeLastGameStandings(currentGameStandings(last.gameId));
  return standings.length ? { ...last, standings } : last;
}

export function mountResults(app) {
  if (!requireLobbyPlay()) return null;

  function render() {
    const recap = getEveningRecap();
    const last = withFallbackStandings(resolveLastGameForRestart());
    const status = getLobbyStatus();
    const gameId = getLobbyGameId();
    const podiumHtml = lastGamePodiumHtml(last);

    const lastBlock = last
      ? `
    <div class="card card--frame results-last">
      <p class="card-heading">Fin de partie</p>
      <p class="evening-recap__title results-last__game">${escapeHtml(last.title || last.gameId)}</p>
      ${podiumHtml || `<p class="hint">${escapeHtml(last.summary || "")}</p>`}
      ${eveningRecapRestartButtonHtml(last)}
      ${eveningRecapOtherGameButtonHtml()}
      ${reclaimHostCtaHtml()}
    </div>`
      : `<p class="hint">Aucune partie récente.</p>
    ${eveningRecapOtherGameButtonHtml()}
    ${reclaimHostCtaHtml()}`;

    const chips = [
      recap.hotTakes > 0 ? `<span class="evening-recap__chip">🔥 ${recap.hotTakes}</span>` : "",
      recap.liesTotal > 0
        ? `<span class="evening-recap__chip">🕵️ ${recap.liesFound}/${recap.liesTotal}</span>`
        : "",
      recap.speedVotes > 0 ? `<span class="evening-recap__chip">⚡ ${recap.speedVotes}</span>` : "",
      recap.clutches > 0 ? `<span class="evening-recap__chip">🎯 ${recap.clutches}</span>` : "",
      recap.wrongAnswers > 0 ? `<span class="evening-recap__chip">↩️ ${recap.wrongAnswers}</span>` : "",
      recap.triviaGames > 0 ? `<span class="evening-recap__chip">🧠 ${recap.triviaGames}</span>` : "",
      recap.truthMeters > 0 ? `<span class="evening-recap__chip">📏 ${recap.truthMeters}</span>` : "",
      recap.consensusGames > 0 ? `<span class="evening-recap__chip">🤝 ${recap.consensusGames}</span>` : "",
      recap.tierNights > 0 ? `<span class="evening-recap__chip">🏆 ${recap.tierNights}</span>` : "",
      recap.holdUps > 0 ? `<span class="evening-recap__chip">💣 ${recap.holdUps}</span>` : "",
      recap.bunkers > 0 ? `<span class="evening-recap__chip">🛡️ ${recap.bunkers}</span>` : "",
    ]
      .filter(Boolean)
      .join("");

    app.innerHTML = pageShell({
      backTarget: "game-select",
      content: `
      <p class="label-upper label-upper--gold">📊 Résultats</p>
      <h2 class="screen-title">Récap de la soirée</h2>
      <p class="hint lobby-status-hint">Lobby : ${status === "playing" ? `en jeu (${gameId || "-"})` : "en attente"}</p>

      ${lastBlock}

      <div class="evening-recap evening-recap--global card">
        <p class="evening-recap__title">Stats globales</p>
        <div class="evening-recap__chips">${chips || '<span class="hint">Lance un jeu !</span>'}</div>
        ${
          recap.leadersLabel
            ? `<p class="evening-recap__meta">En tête : <strong>${escapeHtml(
                recap.leaders.length > 1
                  ? recap.leadersLabel
                  : formatPlayerWithBadge(recap.leaders[0].name)
              )}</strong> - ${recap.leaders[0].score} pts</p>`
            : ""
        }
      </div>

      ${eveningGameLeaderboardsHtml()}

      <div class="btn-row">
        <button type="button" class="btn btn-accent" data-nav="leaderboard">Classement</button>
      </div>
    `,
    });

    bindNav(app);
    bindRestartGameButtons(app);
    // Hôte absent : le remplaçant désigné peut reprendre l'animation d'ici
    // (puis « Recommencer » apparaît), sans repasser par le menu des jeux.
    bindReclaimHostButtons(app, {
      onClaimed: () => {
        if (getCurrentScreen() === "results") render();
      },
    });
  }

  let unsubSession = () => {};
  let unsubLobby = () => {};

  if (isGameSyncActive()) {
    render();
    void (async () => {
      await refreshLobbyFromSupabase();
      await refreshEveningScoresFromSession();
      if (getCurrentScreen() === "results") render();
    })();
    unsubSession = onGameSessionChange(async (row) => {
      if (!row) return;
      if (tryFollowHostGameSession(row)) {
        return;
      }
      const routed = await routeToActiveGameIfNeeded(row);
      if (routed) return;
      if (getCurrentScreen() === "results") render();
    });
    unsubLobby = onLobbyBundleUpdated(() => {
      if (getCurrentScreen() === "results") render();
    });
  } else {
    render();
  }

  return () => {
    unsubSession();
    unsubLobby();
  };
}
