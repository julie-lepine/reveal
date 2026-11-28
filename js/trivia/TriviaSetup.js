import { escapeHtml } from "../core/ui.js";
import { gameTitleHtml } from "../core/gameTitle.js";
import { playersReadySectionHtml, prepStartSlotHtml } from "../core/prepScreen.js";

export function renderTriviaSetup({
  themeId,
  themes = [],
  questionCount,
  countPresets = [],
  isHost = false,
  prep,
  members = [],
  readyMap = {},
  localReady = false,
  allReady = false,
  launchSlot = {},
} = {}) {
  return `
    ${gameTitleHtml("trivia-prep", { kicker: "Configuration", rulesKey: "trivia" })}
    <p class="game-intro">Répondez juste, mais surtout vite : une bonne réponse vaut +10 pts, le plus rapide à répondre juste prend +10 pts bonus. La manche se clôture dès que tout le monde a répondu.</p>

    <div class="card">
      <p class="card-heading">Thème</p>
      <div class="theme-chips">
        ${themes
          .map(
            (theme) => `
          <button
            type="button"
            class="theme-chip ${theme.id === themeId ? "theme-chip--active" : ""}"
            data-trivia-theme="${escapeHtml(theme.id)}"
            ${isHost ? "" : "disabled"}
          >
            ${escapeHtml(theme.label)}
          </button>`
          )
          .join("")}
      </div>
      <p class="hint">
        Banque disponible : ${prep.poolSize} question${prep.poolSize > 1 ? "s" : ""}
        ${prep.launchable ? "" : ` · il en manque ${prep.missing} pour lancer ${prep.requested}`}
      </p>
    </div>

    <div class="card">
      <p class="card-heading">Nombre de questions</p>
      <div class="theme-chips theme-chips--rounds">
        ${countPresets
          .map(
            (count) => `
          <button
            type="button"
            class="theme-chip ${count === questionCount ? "theme-chip--active" : ""}"
            data-trivia-count="${count}"
            ${isHost ? "" : "disabled"}
          >
            ${count}
          </button>`
          )
          .join("")}
      </div>
      <p class="hot-take-duration">
        <strong>${prep.requested}</strong> question${prep.requested > 1 ? "s" : ""}
        · ${escapeHtml(prep.durationLabel)}
      </p>
      ${!isHost ? `<p class="hint">Seul l'hôte peut modifier les réglages.</p>` : ""}
    </div>

    <div class="card" id="trivia-players">
      ${playersReadySectionHtml(members, readyMap)}
    </div>

    <button type="button" class="btn btn-ready ${localReady ? "btn-ready--active" : ""}" id="btn-trivia-ready">
      ${localReady ? "Prêt ✓" : "Je suis prêt !"}
    </button>

    <div id="trivia-start-slot">
      ${prepStartSlotHtml(launchSlot)}
    </div>`;
}
