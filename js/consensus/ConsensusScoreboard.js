import { escapeHtml } from "../core/ui.js";
import { playerAvatarHtml, playerNameHtml } from "../core/signatureUi.js";
import { withCompetitionRanks, medalForCompetitionRank } from "../core/competitionRank.js";
import { rankingRevealAttrs, shouldRevealRanking } from "../core/rankingReveal.js";

function formatScore(value) {
  const rounded = Math.round((Number(value) || 0) * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function renderConsensusScoreboard({
  standings = [],
  title = "Classement Consensus",
  deltaMap = {},
} = {}) {
  if (!standings.length) return "";

  const ranked = withCompetitionRanks(standings, (p) => p.score || 0);

  return `
    <div class="card game-scores-box consensus-scoreboard">
      <p class="card-heading game-scores-box__title">${escapeHtml(title)}</p>
      ${ranked
        .map((player) => {
          const delta = deltaMap[player.name] || 0;
          return `
            <div class="game-scores-box__row consensus-scoreboard__row ${delta > 0 ? "consensus-scoreboard__row--bump" : ""}">
              <span class="game-scores-box__rank">${player.rank}</span>
              ${playerAvatarHtml(player)}
              ${playerNameHtml(player, "player-name game-scores-box__name")}
              ${delta > 0 ? `<span class="consensus-scoreboard__delta">+${formatScore(delta)}</span>` : ""}
              <span class="player-score ${player.rank === 1 ? "player-score--gold" : ""}">${formatScore(player.score || 0)}</span>
            </div>`;
        })
        .join("")}
    </div>`;
}

/**
 * Fin de partie (révélation de la dernière question) : classement de la partie
 * pour tout le monde, médailles sur le podium et révélation du dernier au premier,
 * comme Hold Up / Bunker. `slot` : une seule animation par partie.
 */
export function renderConsensusFinalRanking({ standings = [], slot = "consensus-final" } = {}) {
  if (!standings.length) return "";
  const ranked = withCompetitionRanks(standings, (p) => p.score || 0);
  const animate = shouldRevealRanking(slot, ranked);
  const n = ranked.length;
  return `
    <div class="card party-final consensus-final-ranking">
      <h3 class="section-title">Classement de la partie</h3>
      <div class="party-ranking${animate ? "" : " party-ranking--static"}" role="list">
        ${ranked
          .map((p, i) => {
            const reveal = rankingRevealAttrs(i, n, animate);
            return `
          <div class="party-ranking__row${p.rank === 1 ? " party-ranking__row--champion" : ""}${reveal.cls}" role="listitem"${reveal.style}>
            <span class="party-ranking__medal">${medalForCompetitionRank(p.rank) || p.rank}</span>
            ${playerAvatarHtml(p)}
            ${playerNameHtml(p, "player-name party-ranking__name")}
            <span class="party-ranking__score">${formatScore(p.score)} pts</span>
          </div>`;
          })
          .join("")}
      </div>
    </div>`;
}
