/**
 * FEATURE-HOLDUP-BUNKER — écran d'offre des jeux Maître de soirée.
 * Ouvert depuis une tuile verrouillée (Hold Up / Bunker) : présente le jeu et
 * réutilise l'achat existant (purchaseHost, comme Menu → Forfaits).
 */
import { GAMES } from "../../data/games.js";
import { PACK_HOST_LABEL } from "../config/premiumPacks.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { getScreenParams } from "../core/router.js";
import { escapeHtml, pageShell, gameTileVisualHtml, bindGameTileLogos } from "../core/ui.js";
import { showAppAlert } from "../core/dialog.js";
import { createMountGuard } from "../core/mountLifecycle.js";
import { isLoggedIn, isGuest } from "../core/auth.js";
import { isHostPack } from "../core/entitlements.js";
import { purchaseHost, restoreHost } from "../core/purchases.js";
import { refreshAdsForEntitlement } from "../core/ads.js";
import { premiumOfferStoreHint } from "../core/premiumOfferUi.js";
import { hostPackPriceLabel, HOST_FEATURES } from "../core/hostPackUi.js";
import { isGameSyncActive, isLobbyHost } from "../core/gameSync.js";
import {
  PREMIUM_SESSION_GAME_TILES,
  isPremiumSessionGameId,
  salonHasHostPack,
} from "../core/premiumGames.js";
import { bindNav } from "./nav.js";

const PITCH = {
  holdup: {
    hook: "Garde le doigt posé. Lâche avant le boom.",
    lines: [
      "Tout le monde tient, le compteur grimpe.",
      "Une bombe explose au hasard entre 1 et 30 points.",
      "Lâche à temps pour encaisser… ou saute avec.",
    ],
  },
  bunker: {
    hook: "Planque-toi. Vise juste. Survis.",
    lines: [
      "Chacun choisit en secret sa planque et sa cible.",
      "Révélation en trois temps : tirs, planques, éliminés.",
      "Les éliminés reviennent en fantômes et continuent de viser.",
    ],
  },
};

const OTHER_GAME = { holdup: "bunker", bunker: "holdup" };

export function mountPremiumGame(app) {
  if (!requireLobbyPlay()) return null;
  const mount = createMountGuard();
  const params = getScreenParams() || {};
  const gameId = isPremiumSessionGameId(params.game) ? params.game : "holdup";
  const tile = GAMES.find((g) => g.id === PREMIUM_SESSION_GAME_TILES[gameId]);
  const otherTile = GAMES.find((g) => g.id === PREMIUM_SESSION_GAME_TILES[OTHER_GAME[gameId]]);
  let busy = false;

  function localCanLaunch() {
    return !isGameSyncActive() || isLobbyHost();
  }

  function ctaHtml() {
    if (salonHasHostPack()) {
      return localCanLaunch()
        ? `<button type="button" class="btn btn-primary btn--spaced" id="premium-game-play">Lancer ${escapeHtml(tile?.title || "le jeu")} →</button>`
        : `<p class="settings-premium__ok" role="status">L'hôte a ${escapeHtml(PACK_HOST_LABEL)} : il peut lancer le jeu.</p>`;
    }
    if (!isLoggedIn() || isGuest()) {
      return `<p class="hint premium-offer__login">Connecte-toi avec un compte e-mail pour débloquer ${escapeHtml(PACK_HOST_LABEL)}. Le droit suit le compte, pas le téléphone.</p>`;
    }
    if (isHostPack()) {
      // Pack actif mais pas hôte du salon : c'est l'hôte qui lance.
      return `<p class="hint">Tu as ${escapeHtml(PACK_HOST_LABEL)}. Pour lancer ce jeu, deviens l'hôte du salon (ou crée le tien).</p>`;
    }
    return `
      <button type="button" class="btn btn-primary btn--spaced" id="premium-game-buy">
        Débloquer ${escapeHtml(PACK_HOST_LABEL)} - ${escapeHtml(hostPackPriceLabel())}
      </button>
      <button type="button" class="btn btn-ghost btn--spaced" id="premium-game-restore">J'ai déjà acheté</button>`;
  }

  function guestNoteHtml() {
    if (salonHasHostPack() || localCanLaunch()) return "";
    return `<p class="hint premium-game__note">C'est l'hôte du salon qui lance les jeux : s'il a ${escapeHtml(PACK_HOST_LABEL)}, tout le monde joue gratuitement.</p>`;
  }

  function render() {
    const pitch = PITCH[gameId];
    app.innerHTML = pageShell({
      backTarget: "back",
      content: `
        <p class="kicker kicker--gold">👑 ${escapeHtml(PACK_HOST_LABEL)}</p>
        <div class="premium-game premium-game--${escapeHtml(gameId)}">
          <div class="premium-game__visual">${tile ? gameTileVisualHtml(tile) : ""}</div>
          <h2 class="title-display premium-game__title">${escapeHtml(tile?.title || "")}</h2>
          <p class="premium-game__hook">${escapeHtml(pitch.hook)}</p>
          <ul class="premium-offer__feats premium-game__lines">
            ${pitch.lines.map((l) => `<li class="premium-offer__feat">${escapeHtml(l)}</li>`).join("")}
          </ul>
        </div>

        <div class="card settings-section settings-premium premium-offer premium-offer--hero premium-game__card">
          <p class="premium-game__card-title">Inclus dans ${escapeHtml(PACK_HOST_LABEL)}</p>
          <ul class="premium-offer__feats">
            ${HOST_FEATURES.map((f) => `<li class="premium-offer__feat">${escapeHtml(f)}</li>`).join("")}
          </ul>
          <p class="hint premium-game__free">Les invités jouent gratuitement : seul l'hôte a besoin du pack.</p>
          ${guestNoteHtml()}
          ${ctaHtml()}
          <p class="hint premium-offer__store">${escapeHtml(premiumOfferStoreHint())}</p>
        </div>

        ${
          otherTile
            ? `<p class="hint premium-game__other">Débloque aussi <strong>${escapeHtml(otherTile.title)}</strong>.</p>`
            : ""
        }
      `,
    });
    bindNav(app);
    bindGameTileLogos(app);
    bindEvents();
  }

  async function runPurchase(action) {
    if (busy) return;
    busy = true;
    try {
      const res = await action();
      refreshAdsForEntitlement();
      if (!mount.isMounted()) return;
      render();
      if (res?.cancelled) return;
      await showAppAlert(res?.message || "Action terminée.", {
        title: PACK_HOST_LABEL,
        icon: res?.ok && (res?.hostPack || isHostPack()) ? "✨" : "📢",
      });
    } catch (e) {
      if (!mount.isMounted()) return;
      await showAppAlert(e?.message || "Impossible de finaliser l’achat.", {
        title: PACK_HOST_LABEL,
        icon: "⚠️",
      });
    } finally {
      busy = false;
      if (mount.isMounted()) render();
    }
  }

  async function launchGame() {
    const { buildGameSelectHandlers } = await import("./gameSelect.js");
    const launch = buildGameSelectHandlers()[PREMIUM_SESSION_GAME_TILES[gameId]];
    if (typeof launch === "function") await launch();
  }

  function bindEvents() {
    app.querySelector("#premium-game-buy")?.addEventListener("click", () => {
      void runPurchase(purchaseHost);
    });
    app.querySelector("#premium-game-restore")?.addEventListener("click", () => {
      void runPurchase(restoreHost);
    });
    app.querySelector("#premium-game-play")?.addEventListener("click", () => {
      void launchGame();
    });
  }

  render();
  return () => {};
}

