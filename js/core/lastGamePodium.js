import { escapeHtml } from "./ui.js";
import { playerAvatarHtml, playerNameHtml } from "./signatureUi.js";
import {
  formatNameList,
  medalForCompetitionRank,
  winnersAtRank,
} from "./competitionRank.js";
import { rankingRevealAttrs, shouldRevealRanking } from "./rankingReveal.js";

/** Snapshot sérialisable pour `lastGame.standings` (sync MP / localStorage). */
export function serializeLastGameStandings(standings = []) {
  return standings.map((player) => ({
    name: player.name,
    score: Number(player.score) || 0,
    rank: Number(player.rank) || 0,
    emoji: player.emoji || "🙂",
    color: player.color || "#888",
    nameColor: player.nameColor || null,
    signature: Boolean(player.signature),
    avatarPath: player.avatarPath || null,
    avatarRev: Number(player.avatarRev) || 0,
  }));
}

/**
 * Fin de partie (écran résultats) : classement complet de la partie qui vient de
 * se terminer, médailles sur le podium (ex æquo inclus), comme Hold Up / Bunker.
 * Révélation du dernier au premier, une fois par partie.
 */
export function lastGamePodiumHtml(lastGame) {
  const standings = (Array.isArray(lastGame?.standings) ? lastGame.standings : []).filter(
    (p) => Number(p.rank) > 0
  );
  if (!standings.length) return "";

  const winners = winnersAtRank(standings, 1);
  const winnerNames = formatNameList(winners.map((w) => w.name));
  const multi = winners.length > 1;
  const score = winners[0]?.score ?? 0;
  const summary = winnerNames
    ? multi
      ? `<p class="hint hottake-final__summary">👑 <strong>${escapeHtml(winnerNames)}</strong> remportent avec <strong>${score} pts</strong>.</p>`
      : `<p class="hint hottake-final__summary">👑 <strong>${escapeHtml(winnerNames)}</strong> remporte avec <strong>${score} pts</strong>.</p>`
    : "";

  const animate = shouldRevealRanking(
    `podium:${lastGame?.gameId || ""}:${lastGame?.at || ""}`,
    standings
  );
  const n = standings.length;

  return `
    <h3 class="section-title">Classement de la partie</h3>
    ${summary}
    <div class="party-ranking${animate ? "" : " party-ranking--static"}" role="list">
      ${standings
        .map((player, i) => {
          const reveal = rankingRevealAttrs(i, n, animate);
          const rank = Number(player.rank);
          return `
        <div class="party-ranking__row${rank === 1 ? " party-ranking__row--champion" : ""}${reveal.cls}" role="listitem"${reveal.style}>
          <span class="party-ranking__medal">${medalForCompetitionRank(rank) === "•" ? rank : medalForCompetitionRank(rank)}</span>
          ${playerAvatarHtml(player)}
          ${playerNameHtml(player, "player-name party-ranking__name")}
          <span class="party-ranking__score">${player.score} pts</span>
        </div>`;
        })
        .join("")}
    </div>`;
}
