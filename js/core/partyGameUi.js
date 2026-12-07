/**
 * FEATURE-HOLDUP-BUNKER — morceaux d'interface communs à Hold Up et Bunker.
 */
import { escapeHtml } from "./ui.js";
import { playerAvatarHtml, playerNameHtml } from "./signatureUi.js";
import { medalForCompetitionRank } from "./competitionRank.js";
import { getActivePlayers } from "./players.js";
import { buildPartyStandings, partyNameForUid } from "./partyGameShared.js";

/** Joueur d'affichage (visuel du salon s'il est encore là). */
export function partyPlayerForUid(session, uid) {
  const name = partyNameForUid(session, uid);
  const live = (getActivePlayers() || []).find(
    (p) => String(p?.userId || "") === String(uid) || p?.name === name
  );
  return { ...(live || {}), name, emoji: live?.emoji || "🙂", color: live?.color || "#888" };
}

/** Pastille joueur (avatar + pseudo) avec suffixe optionnel. */
export function partyChipHtml(session, uid, { suffix = "", tone = "" } = {}) {
  const p = partyPlayerForUid(session, uid);
  return `
    <span class="party-chip${tone ? ` party-chip--${escapeHtml(tone)}` : ""}">
      ${playerAvatarHtml(p, "avatar avatar--xs")}
      <span class="party-chip__name">${escapeHtml(p.name)}</span>
      ${suffix ? `<span class="party-chip__suffix">${suffix}</span>` : ""}
    </span>`;
}

/** Scores de partie indexés par pseudo (boîte « Cumul des scores »). */
export function partyScoresByName(session) {
  const out = {};
  for (const [uid, pts] of Object.entries(session?.matchScores || {})) {
    out[partyNameForUid(session, uid)] = Number(pts) || 0;
  }
  return out;
}

/** Classement final animé (lignes qui arrivent une à une, du dernier au premier). */
export function partyFinalRankingHtml(session, { title = "Classement" } = {}) {
  const standings = buildPartyStandings(session);
  if (!standings.length) return "";
  const n = standings.length;
  return `
    <h3 class="section-title">${escapeHtml(title)}</h3>
    <div class="party-ranking" role="list">
      ${standings
        .map(
          (p, i) => `
        <div class="party-ranking__row${p.rank === 1 ? " party-ranking__row--champion" : ""}"
          role="listitem" style="--party-delay:${(n - 1 - i) * 180}ms">
          <span class="party-ranking__medal">${medalForCompetitionRank(p.rank) || p.rank}</span>
          ${playerAvatarHtml(p)}
          ${playerNameHtml(p, "player-name party-ranking__name")}
          <span class="party-ranking__score">${p.score} pts</span>
        </div>`
        )
        .join("")}
    </div>`;
}

/** Points d'avancement des manches (en-tête de jeu). */
export function partyRoundDotsHtml(roundIdx, total) {
  const idx = Math.max(0, Number(roundIdx) || 0);
  const count = Math.max(1, Number(total) || 1);
  return `
    <div class="game-header">
      <div class="dots">${Array.from(
        { length: count },
        (_, i) => `<span class="dot ${i === idx ? "dot--active" : i < idx ? "dot--done" : ""}"></span>`
      ).join("")}</div>
      <span class="muted">${Math.min(idx + 1, count)}/${count}</span>
    </div>`;
}
