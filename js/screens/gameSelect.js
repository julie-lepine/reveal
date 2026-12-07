import { GAMES, GAMES_AVAILABLE, GAMES_COMING_SOON } from "../../data/games.js";
import { RULES_KEY_BY_NAV } from "../../data/gameRules.js";
import { rulesIconButtonHtml } from "../core/gameRulesUi.js";
import { getEveningRecap } from "../core/eveningRecap.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import {
  escapeHtml,
  pageShell,
  gameTileVisualHtml,
  bindGameTileLogos,
} from "../core/ui.js";
import { SETTINGS_TAB } from "../config/settingsTabs.js";
import { handleNavTarget, goToEveningSettings } from "./nav.js";
import {
  isGameSyncActive,
  isLobbyHost,
  onGameSessionChange,
  handleSessionRoute,
  refreshGameSession,
  getCachedGameSession,
  routeToActiveGameIfNeeded,
} from "../core/gameSync.js";
import { getCurrentScreen } from "../core/router.js";
import { isSupabaseConfigured } from "../core/supabaseClient.js";
import { startLobbyPresenceSync, onLobbyBundleUpdated, getClaimHubUiToken } from "../core/supabaseLobby.js";
import { getLobby, hasActiveLobby } from "../core/lobby.js";
import { clientMayOfferHostClaim } from "../core/hostClaimOffer.js";
import { reclaimHostCtaHtml } from "../core/reclaimHostCta.js";
import { getLastGame, getState } from "../core/state.js";
import { isPremiumTileLocked, salonHasHostPack } from "../core/premiumGames.js";
import { PACK_HOST_LABEL } from "../config/premiumPacks.js";
import { isAdFree } from "../core/entitlements.js";
import { adFreeHubCardHtml } from "../core/adFreeUi.js";
import { arch03LiveLog } from "../core/presenceUiLive.js";
import {
  bindGameResumeBanner,
  gameResumeBannerHtml,
  getResumableSessionScreen,
  rejoinGameResumeTarget,
  shouldShowGameSelectResumeBanner,
  stayOnGameResumeTarget,
} from "../core/gameResume.js";
import {
  launchTraitrePrep,
  launchSpeedVotePrep,
  launchClutchPrep,
  launchHoldUpPrep,
  launchBunkerPrep,
  launchDrawItPrep,
  launchWrongAnswerPrep,
  launchTriviaPrep,
  launchTruthMeterPrep,
  launchConsensusPrep,
  launchDilemmaPrep,
  launchHotTakePrep,
  launchGuessLieMenu,
  launchTierNightSelect,
  eveningRecapRestartButtonHtml,
  resolveLastGameForRestart,
  restartGame,
  runExclusiveGameLaunch,
} from "../core/restartGame.js";

function lobbyPlayersMetaHtml(count) {
  const n = Number(count) || 0;
  const label = n <= 1 ? "joueur" : "joueurs";
  return `<p class="evening-recap__meta">${n} ${label} dans le lobby</p>`;
}

/** Logo de jeu (data/games.js) pour une statistique du récap. */
function recapGameLogo(cssClass) {
  return GAMES.find((g) => g.cssClass === cssClass)?.logo || "";
}

function recapStatHtml(cssClass, value, label) {
  const logo = recapGameLogo(cssClass);
  return `
        <div class="recap-stat" role="listitem">
          ${logo ? `<img src="${escapeHtml(logo)}" alt="" class="recap-stat__logo" />` : ""}
          <span class="recap-stat__text">
            <span class="recap-stat__value">${escapeHtml(String(value))}</span>
            <span class="recap-stat__label">${escapeHtml(label)}</span>
          </span>
        </div>`;
}

function eveningRecapHeadHtml(playersMeta) {
  return `
        <div class="evening-recap__head">
          <p class="evening-recap__title">Récap de la soirée</p>
          ${playersMeta}
        </div>`;
}

function eveningRecapHtml(recap) {
  const playersMeta = lobbyPlayersMetaHtml(recap.participantCount);

  if (!recap.hasActivity) {
    return `
    <div class="frame evening-recap-frame">
      <div class="evening-recap evening-recap--hub evening-recap--empty card">
        ${eveningRecapHeadHtml(playersMeta)}
        <p class="evening-recap__empty">La soirée commence… lance un premier jeu !</p>
      </div>
    </div>`;
  }

  const plural = (n, word) => `${word}${n > 1 ? "s" : ""}`;
  const stats = [
    recap.hotTakes > 0 ? recapStatHtml("hot", recap.hotTakes, plural(recap.hotTakes, "hot take")) : "",
    recap.guessLieGamesPlayed > 0
      ? recapStatHtml("guess", recap.guessLieGamesPlayed, plural(recap.guessLieGamesPlayed, "Guess the Lie"))
      : "",
    recap.liesTotal > 0
      ? recapStatHtml("guess", `${recap.liesFound}/${recap.liesTotal}`, `mensonges · ${recap.lieRate}`)
      : "",
    recap.speedVotes > 0 ? recapStatHtml("speed", recap.speedVotes, plural(recap.speedVotes, "SpeedVote")) : "",
    recap.clutches > 0 ? recapStatHtml("clutch", recap.clutches, "Clutch") : "",
    recap.wrongAnswers > 0 ? recapStatHtml("wrong", recap.wrongAnswers, "Wrong Answer Only") : "",
    recap.traitreGames > 0 ? recapStatHtml("traitre", recap.traitreGames, "Spot the fake") : "",
    recap.triviaGames > 0 ? recapStatHtml("trivia", recap.triviaGames, plural(recap.triviaGames, "Trivia")) : "",
    recap.truthMeters > 0 ? recapStatHtml("truth", recap.truthMeters, plural(recap.truthMeters, "TruthMeter")) : "",
    recap.consensusGames > 0
      ? recapStatHtml("consensus", recap.consensusGames, plural(recap.consensusGames, "Consensus"))
      : "",
    recap.dilemmas > 0 ? recapStatHtml("dilemma", recap.dilemmas, plural(recap.dilemmas, "Dilemma")) : "",
    recap.tierNights > 0 ? recapStatHtml("tier", recap.tierNights, plural(recap.tierNights, "tier list")) : "",
    recap.holdUps > 0 ? recapStatHtml("holdup", recap.holdUps, "Hold Up") : "",
    recap.bunkers > 0 ? recapStatHtml("bunker", recap.bunkers, "Bunker") : "",
  ]
    .filter(Boolean)
    .join("");

  const leader = recap.leadersLabel
    ? `<div class="evening-recap__leader">
        <span class="evening-recap__leader-avatar" style="background:${escapeHtml(recap.leaders[0].color)}">${escapeHtml(recap.leaders[0].emoji)}</span>
        <span class="evening-recap__leader-who">
          <span class="evening-recap__leader-kicker">En tête</span>
          <strong class="evening-recap__leader-name">${escapeHtml(recap.leadersLabel)}</strong>
        </span>
        <span class="evening-recap__leader-pts"><b>${recap.leaders[0].score}</b> pts</span>
      </div>`
    : "";

  const lastTier = recap.lastTier
    ? `<p class="evening-recap__last">Dernière tier : « ${escapeHtml(recap.lastTier)} »</p>`
    : "";

  const moreLink = recap.top.length
    ? `<button type="button" class="evening-recap__link" data-nav="leaderboard">Voir le classement →</button>`
    : "";

  const restartBtn = eveningRecapRestartButtonHtml(resolveLastGameForRestart());

  return `
    <div class="frame evening-recap-frame">
      <div class="evening-recap evening-recap--hub card">
        ${eveningRecapHeadHtml(playersMeta)}
        ${stats ? `<div class="recap-stats" role="list" aria-label="Parties de la soirée" tabindex="0">${stats}</div>` : ""}
        ${leader}
        ${lastTier}
        ${restartBtn}
        ${moreLink}
      </div>
    </div>`;
}

export function buildGameSelectHandlers() {
  const launchers = {
    "traitre-prep": launchTraitrePrep,
    "speedvote-prep": launchSpeedVotePrep,
    "clutch-prep": launchClutchPrep,
    "holdup-prep": launchHoldUpPrep,
    "bunker-prep": launchBunkerPrep,
    "drawit-prep": launchDrawItPrep,
    "wronganswer-prep": launchWrongAnswerPrep,
    "trivia-prep": launchTriviaPrep,
    "truthmeter-prep": launchTruthMeterPrep,
    "consensus-prep": launchConsensusPrep,
    "dilemma-prep": launchDilemmaPrep,
    "hottake-prep": launchHotTakePrep,
    guesslie: launchGuessLieMenu,
    "tiernight-select": launchTierNightSelect,
  };
  // Audit mise à jour n°5 : un seul lancement à la fois (double appui ignoré).
  return Object.fromEntries(
    Object.entries(launchers).map(([nav, fn]) => [nav, () => runExclusiveGameLaunch(fn)])
  );
}

function gameTileMarkup(g) {
  const visual = gameTileVisualHtml(g);
  const badge = escapeHtml(g.badgeLabel || "Bientôt");

  const rulesKey = RULES_KEY_BY_NAV[g.id];

  if (!g.enabled) {
    return `
      <div class="game-tile-cell">
        <div class="game-tile game-tile--disabled ${escapeHtml(g.cssClass)}" aria-disabled="true">
          ${visual}
          <div class="game-tile__text">
            <span class="game-tile__title">${escapeHtml(g.title)}</span>
            <span class="game-tile__desc">${escapeHtml(g.desc)}</span>
            <span class="badge badge--soon">${badge}</span>
          </div>
        </div>
        ${rulesKey ? rulesIconButtonHtml(rulesKey) : ""}
      </div>`;
  }

  // Hold Up / Bunker : visibles par tous. Verrouillé (hôte sans Maître de soirée) :
  // logo flouté + cadenas posé dessus, la tuile ouvre l'offre. Débloqué : couronne sur le logo.
  const locked = isPremiumTileLocked(g.id);
  const premiumOverlay = g.premium
    ? locked
      ? `<span class="game-tile__premium-lock" aria-hidden="true"><span class="game-tile__premium-lock-icon">🔒</span><span class="game-tile__premium-lock-label">${escapeHtml(PACK_HOST_LABEL)}</span></span>`
      : `<span class="game-tile__premium-crown" aria-hidden="true">👑 ${escapeHtml(PACK_HOST_LABEL)}</span>`
    : "";
  const tileVisual = premiumOverlay ? gameTileVisualHtml(g, { overlayHtml: premiumOverlay }) : visual;
  const ariaLabel = g.premium
    ? ` aria-label="${escapeHtml(g.title)} - ${locked ? "réservé à" : "inclus dans"} ${escapeHtml(PACK_HOST_LABEL)}"`
    : "";
  return `
    <div class="game-tile-cell">
      <button type="button" class="game-tile ${escapeHtml(g.cssClass)}${locked ? " game-tile--locked" : ""}" data-nav="${escapeHtml(g.id)}"${ariaLabel}>
        ${tileVisual}
        <div class="game-tile__text">
          <span class="game-tile__title">${escapeHtml(g.title)}</span>
          <span class="game-tile__desc">${escapeHtml(g.desc)}</span>
        </div>
      </button>
      ${rulesKey ? rulesIconButtonHtml(rulesKey) : ""}
    </div>`;
}

function gameGridSection(label, games) {
  if (!games.length) return "";
  return `
    <p class="game-grid__label">${escapeHtml(label)}</p>
    <div class="game-grid">
      ${games.map((g) => gameTileMarkup(g)).join("")}
    </div>`;
}

function gameSelectRenderSnapshot() {
  const recap = getEveningRecap();
  const participants = getState().lobby?.participants || [];
  const hostId = getState().lobby?.hostId || "";
  // Inclure l'état du bandeau « Rejoindre la partie en cours » : sinon un render
  // non forcé l'ignorerait (la session est hors lobby state) et on devait forcer
  // un innerHTML complet à chaque notif lobby. En le capturant, scheduleRender(false)
  // suffit : on ne re-render que quand le bandeau apparaît/disparaît réellement.
  const resumeScreen = getResumableSessionScreen(getCachedGameSession());
  const resume = shouldShowGameSelectResumeBanner(resumeScreen) ? resumeScreen : null;
  return JSON.stringify({
    n: participants.length,
    hostId,
    localIsHost: isLobbyHost(),
    mayClaim: clientMayOfferHostClaim(),
    claimHubTok: getClaimHubUiToken(),
    code: getLobby()?.code || "",
    recap: recap.hasActivity,
    ht: recap.hotTakes,
    gl: recap.guessLieGamesPlayed,
    lies: recap.liesTotal,
    sv: recap.speedVotes,
    cl: recap.clutches,
    wao: recap.wrongAnswers,
    tr: recap.traitreGames,
    tq: recap.triviaGames,
    tm: recap.truthMeters,
    cs: recap.consensusGames,
    dl: recap.dilemmas,
    tn: recap.tierNights,
    hu: recap.holdUps,
    bk: recap.bunkers,
    premium: salonHasHostPack(),
    lastGame: getLastGame()?.gameId ?? null,
    resume,
    adFree: isAdFree(),
  });
}

function gameSelectHeaderHtml() {
  const code = getLobby()?.code || "";
  const codeChip = code
    ? `<button type="button" class="game-select-code-chip" id="game-select-copy-code" data-code="${escapeHtml(code)}" aria-label="Copier le code ${escapeHtml(code)}">
        <span class="game-select-code-chip__code">${escapeHtml(code)}</span>
        <span class="game-select-code-chip__icon" aria-hidden="true">⧉</span>
      </button>`
    : "";

  return `
    <p class="kicker kicker--gold">🎮 La soirée</p>
    <div class="screen-head game-select-header">
      <h2 class="title-display">Choisir un jeu</h2>
      ${codeChip}
    </div>`;
}

function gameSelectActionsHtml() {
  const reclaim = reclaimHostCtaHtml();
  if (!reclaim) return "";
  return `
    <div class="game-select-actions">
      ${reclaim}
    </div>`;
}

export function mountGameSelect(app) {
  if (!requireLobbyPlay()) return null;

  app.innerHTML = pageShell({
    back: false,
    content: `<p class="hint">Chargement…</p>`,
  });

  let unsubSession = () => {};
  let unsubResumeBanner = () => {};
  let renderTimer = null;
  /** Écran quitté : plus aucun rafraîchissement programmé (ex. fin d'un chargement en cours). */
  let disposed = false;
  let renderInFlight = false;
  let lastSnapshot = "";
  const catchupTimers = new Set();
  const navHandlers = buildGameSelectHandlers();

  function onGameSelectClick(e) {
    if (getCurrentScreen() !== "game-select") return;

    if (e.target.closest("#game-resume-banner-join")) {
      e.preventDefault();
      const btn = e.target.closest("#game-resume-banner-join");
      const resumeScreen =
        btn?.getAttribute("data-resume-screen") ||
        getResumableSessionScreen(getCachedGameSession());
      void rejoinGameResumeTarget(resumeScreen);
      return;
    }

    if (e.target.closest("#game-resume-banner-stay")) {
      e.preventDefault();
      const btn = e.target.closest("#game-resume-banner-stay");
      const resumeScreen =
        btn?.getAttribute("data-resume-screen") ||
        getResumableSessionScreen(getCachedGameSession());
      stayOnGameResumeTarget(resumeScreen);
      scheduleRender(true);
      return;
    }

    const copyBtn = e.target.closest("#game-select-copy-code");
    if (copyBtn) {
      e.preventDefault();
      const code = copyBtn.getAttribute("data-code") || getLobby()?.code || "";
      const icon = copyBtn.querySelector(".game-select-code-chip__icon");
      void (async () => {
        try {
          await navigator.clipboard.writeText(code);
          if (icon) icon.textContent = "✓";
        } catch {
          if (icon) icon.textContent = "!";
        }
        setTimeout(() => {
          if (icon) icon.textContent = "⧉";
        }, 1200);
      })();
      return;
    }

    const restartEl = e.target.closest("[data-restart-game]");
    if (restartEl) {
      void restartGame(restartEl.getAttribute("data-restart-game"));
      return;
    }

    if (e.target.closest("[data-claim-host]")) {
      void (async () => {
        const { ensureLobbyHostOrOfferClaim } = await import("../core/hostClaimOffer.js");
        const access = await ensureLobbyHostOrOfferClaim({ reason: "reclaim-cta" });
        if (access.ok || access.claimed) scheduleRender(true);
      })();
      return;
    }

    if (e.target.closest("#btn-adfree-hub")) {
      e.preventDefault();
      goToEveningSettings({ tab: SETTINGS_TAB.FORFAITS });
      return;
    }

    const navEl = e.target.closest("[data-nav]");
    if (navEl) {
      void handleNavTarget(navEl.getAttribute("data-nav"), navHandlers);
    }
  }

  app.addEventListener("click", onGameSelectClick);

  function bindGameSelectEvents() {
    bindGameTileLogos(app);
  }

  function scheduleRender(force = false) {
    if (disposed) return;
    if (renderTimer) clearTimeout(renderTimer);
    const delay = force ? 0 : 300;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      void renderIfNeeded(force);
    }, delay);
  }

  function scheduleSessionCatchup() {
    [0, 250, 800, 1500].forEach((delay) => {
      const timer = setTimeout(async () => {
        catchupTimers.delete(timer);
        if (getCurrentScreen() !== "game-select" || !isGameSyncActive()) return;
        const row = await refreshGameSession();
        if (row && (await routeToActiveGameIfNeeded(row))) return;
        scheduleRender(false);
      }, delay);
      catchupTimers.add(timer);
    });
  }

  async function renderIfNeeded(force = false) {
    if (getCurrentScreen() !== "game-select") return;
    const snap = gameSelectRenderSnapshot();
    if (!force && snap === lastSnapshot) return;
    if (renderInFlight) {
      scheduleRender(false);
      return;
    }
    renderInFlight = true;
    try {
      await render();
      lastSnapshot = snap;
    } finally {
      renderInFlight = false;
    }
  }

  async function render() {
    const recap = getEveningRecap();
    const resumeScreen = getResumableSessionScreen(getCachedGameSession());
    const resumeBanner =
      shouldShowGameSelectResumeBanner(resumeScreen) ? gameResumeBannerHtml(resumeScreen) : "";

    app.innerHTML = pageShell({
      back: false,
      content: `
      ${resumeBanner}
      ${gameSelectHeaderHtml()}
      <p class="game-intro">Sélectionne une activité pour le lobby.</p>
      ${gameSelectActionsHtml()}

      ${eveningRecapHtml(recap)}
      ${adFreeHubCardHtml()}

      ${gameGridSection("🎮 Jeux disponibles", GAMES_AVAILABLE)}
      ${gameGridSection("🔜 Prochainement", GAMES_COMING_SOON)}
    `,
    });

    unsubResumeBanner();
    if (resumeScreen && shouldShowGameSelectResumeBanner(resumeScreen)) {
      unsubResumeBanner = bindGameResumeBanner(app, resumeScreen);
    }

    bindGameSelectEvents();
  }

  scheduleRender(true);

  if (isSupabaseConfigured() && hasActiveLobby()) {
    startLobbyPresenceSync();
  }

  const unsubLobby = onLobbyBundleUpdated(() => {
    // Toujours re-évaluer le snapshot hub (mayClaim / claimHubTok) - le catchup
    // session seul ne suffit pas quand seul un bit de présence (hc/hp) bascule.
    const mayClaim = clientMayOfferHostClaim();
    arch03LiveLog("ARCH03B-LIVE", "hub UI nudge", {
      phase: "game-select-lobby-listener",
      mayClaim,
      claimHubTok: getClaimHubUiToken(),
      currentScreen: getCurrentScreen(),
    });
    scheduleRender(false);
    if (isGameSyncActive()) {
      scheduleSessionCatchup();
    }
  });

  if (isGameSyncActive()) {
    void (async () => {
      await refreshGameSession();
      scheduleRender(true);
    })();

    unsubSession = onGameSessionChange(async (row) => {
      if (!row) return;
      const resumeScreen = getResumableSessionScreen(row);
      if (shouldShowGameSelectResumeBanner(resumeScreen)) {
        scheduleRender(false);
        return;
      }
      if (await routeToActiveGameIfNeeded(row)) return;
      handleSessionRoute(row);
    });
  }

  return () => {
    disposed = true;
    app.removeEventListener("click", onGameSelectClick);
    unsubResumeBanner();
    unsubSession();
    unsubLobby();
    if (renderTimer) clearTimeout(renderTimer);
    catchupTimers.forEach((timer) => clearTimeout(timer));
    catchupTimers.clear();
  };
}
