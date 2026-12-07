/**
 * FEATURE-HOLDUP-BUNKER — écran de préparation commun à Hold Up et Bunker
 * (même déroulé que Clutch : manches, joueurs prêts, lancement hôte).
 * Pas de minimum ni de maximum propre au jeu : règle par défaut de l'appli.
 */
import { getLobbyParticipants } from "../core/lobby.js";
import { getLocalDisplayName } from "../core/state.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { isLobbyHost, onGameSessionChange } from "../core/gameSync.js";
import { prepGuestFollowOnSession } from "../core/mpLaunch.js";
import { prepLaunchSlotParams, DEFAULT_PREP_MIN_PLAYERS, executePrepLaunch } from "../core/prepLaunch.js";
import { createPrepLobbyController } from "../core/usePrepLobby.js";
import {
  playersReadySectionHtml,
  prepStartSlotHtml,
  refreshPrepReadyUi,
  updatePrepStartSlot,
  bindPrepLaunchButtons,
} from "../core/prepScreen.js";
import { pageShell, escapeHtml } from "../core/ui.js";
import { gameTitleHtml } from "../core/gameTitle.js";
import { navigate } from "../core/router.js";
import { formatDurationRange } from "../core/hotTakeDuration.js";
import { bindNav } from "./nav.js";

/**
 * @param {{
 *   prepScreen: string, gameScreen: string, rulesKey: string, title: string,
 *   intro: string, presets: number[], defaultRounds: number,
 *   roundSecRange: [number, number], prefix: string,
 *   getSession: () => object, getEntryScreen: () => string,
 *   setRoundCount: (n: number) => Promise<void>, setReady: Function,
 *   allReady: () => boolean, markStarted: Function, accountHint?: string,
 * }} cfg
 */
export function mountPartyGamePrep(app, cfg) {
  if (!requireLobbyPlay()) return null;

  const entry = cfg.getEntryScreen();
  if (entry !== cfg.prepScreen) {
    navigate(entry);
    return null;
  }

  const localName = getLocalDisplayName();
  const prepLobby = createPrepLobbyController({
    localKey: localName,
    getReadyMap: () => cfg.getSession().ready || {},
  });
  const sel = (id) => `#${cfg.prefix}-${id}`;
  const navStack = ["home", "lobby", "game-select", cfg.prepScreen, cfg.gameScreen];

  function roundCount() {
    return cfg.getSession().roundCount ?? cfg.defaultRounds;
  }

  function durationHtml() {
    const n = roundCount();
    const [minS, maxS] = cfg.roundSecRange;
    return `
      <strong>${n}</strong> manche${n > 1 ? "s" : ""}
      · ${escapeHtml(formatDurationRange(n * minS, n * maxS))}
      <span class="muted"> (estimation)</span>`;
  }

  function startSlotHtml(allReady) {
    return prepStartSlotHtml(
      prepLaunchSlotParams({
        readyMap: cfg.getSession().ready || {},
        allReady,
        isHost: isLobbyHost(),
        minPlayers: DEFAULT_PREP_MIN_PLAYERS,
        launchLabel: `Lancer ${cfg.title} →`,
      })
    );
  }

  function refreshReadySection() {
    const session = cfg.getSession();
    refreshPrepReadyUi(app, {
      playersSelector: sel("players"),
      readyBtnSelector: "#btn-ready",
      members: getLobbyParticipants(),
      readyMap: session.ready || {},
      localReady: prepLobby.localReadyState(),
    });
    updatePrepStartSlot(app.querySelector(sel("start-slot")), startSlotHtml(cfg.allReady()), onLaunch);
  }

  function refreshRounds() {
    const n = roundCount();
    const isHost = isLobbyHost();
    app.querySelectorAll("[data-round]").forEach((btn) => {
      btn.classList.toggle("theme-chip--active", n === Number(btn.getAttribute("data-round")));
      btn.disabled = !isHost;
    });
    const dur = app.querySelector(sel("duration"));
    if (dur) dur.innerHTML = durationHtml();
  }

  function refreshFromSync() {
    refreshRounds();
    refreshReadySection();
  }

  async function onLaunch({ force = false } = {}) {
    await executePrepLaunch({
      force,
      btn: app.querySelector(force ? "#btn-force-start-game" : "#btn-start-game"),
      getReadyMap: () => cfg.getSession().ready || {},
      minPlayers: DEFAULT_PREP_MIN_PLAYERS,
      gameTitle: cfg.title,
      gameScreen: cfg.gameScreen,
      navStack,
      markStarted: cfg.markStarted,
      allReadyFn: cfg.allReady,
    });
  }

  function bindEvents() {
    bindNav(app);
    app.querySelectorAll("[data-round]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isLobbyHost() || btn.disabled) return;
        await cfg.setRoundCount(Number(btn.getAttribute("data-round")));
        refreshFromSync();
      });
    });
    app.querySelector("#btn-ready")?.addEventListener("click", () => {
      void prepLobby.toggleReady({ setReady: cfg.setReady, render: refreshReadySection });
    });
    bindPrepLaunchButtons(app, { onLaunch });
  }

  function render() {
    const session = cfg.getSession();
    const n = roundCount();
    const isHost = isLobbyHost();
    const localReady = prepLobby.localReadyState();

    app.innerHTML = pageShell({
      backTarget: "back",
      content: `
        ${gameTitleHtml(cfg.prepScreen, { kicker: "Préparation", rulesKey: cfg.rulesKey })}
        <p class="game-intro">${escapeHtml(cfg.intro)}</p>

        <div class="card">
          <p class="card-heading">Nombre de manches</p>
          <div class="theme-chips theme-chips--rounds">
            ${cfg.presets
              .map(
                (value) => `
              <button type="button" class="theme-chip ${n === value ? "theme-chip--active" : ""}"
                data-round="${value}" ${isHost ? "" : "disabled"}>
                ${value}
              </button>`
              )
              .join("")}
          </div>
          <p class="hot-take-duration" id="${cfg.prefix}-duration" aria-live="polite">${durationHtml()}</p>
          ${!isHost ? `<p class="hint">Seul l'hôte peut modifier les réglages.</p>` : ""}
        </div>

        <div class="card" id="${cfg.prefix}-players">
          ${playersReadySectionHtml(getLobbyParticipants(), session.ready || {})}
        </div>
        ${cfg.accountHint ? `<p class="hint">${escapeHtml(cfg.accountHint)}</p>` : ""}

        <button type="button" class="btn btn-ready ${localReady ? "btn-ready--active" : ""}" id="btn-ready">
          ${localReady ? "Prêt ✓" : "Je suis prêt !"}
        </button>

        <div id="${cfg.prefix}-start-slot">
          ${startSlotHtml(cfg.allReady())}
        </div>
      `,
    });
    bindEvents();
  }

  render();

  const guestFollow = prepGuestFollowOnSession({
    prepScreen: cfg.prepScreen,
    getEntryScreen: cfg.getEntryScreen,
    buildNavStack: (target) => ["home", "lobby", "game-select", cfg.prepScreen, target],
  });

  const unsub = onGameSessionChange(() => {
    if (guestFollow()) return;
    refreshFromSync();
  });

  return () => {
    prepLobby.dispose();
    unsub();
  };
}
