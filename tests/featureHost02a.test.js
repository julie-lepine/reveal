import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getState, saveStatePatch } from "../js/core/state.js";
import { hostSkuForUser } from "../js/core/purchases.js";
import { hostPackSettingsCardHtml } from "../js/core/hostPackUi.js";
import { adFreeSettingsCardHtml } from "../js/core/adFreeUi.js";
import { profilePackSettingsCardHtml } from "../js/core/profilePackUi.js";
import { premiumOfferChromeHtml } from "../js/core/premiumOfferUi.js";
import { PRIVACY_POLICY } from "../data/legalContent.js";
import {
  PLAY_PRODUCT_ID_HOST,
  PLAY_PRODUCT_ID_HOST_UPGRADE_ADFREE,
  PLAY_PRODUCT_ID_HOST_UPGRADE_PROFILE,
} from "../data/revenueCatConfig.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

function src(rel) {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("FEATURE-HOST-02A/02B — SKUs + carte Menu", () => {
  it("déclare les SKUs Maître sans secret", () => {
    const config = src("data/revenueCatConfig.js");
    assert.match(config, /PLAY_PRODUCT_ID_HOST = "reveal_host"/);
    assert.match(config, /PLAY_PRODUCT_ID_HOST_UPGRADE_ADFREE = "reveal_host_upgrade_adfree"/);
    assert.match(config, /PLAY_PRODUCT_ID_HOST_UPGRADE_PROFILE = "reveal_host_upgrade_profile"/);
    assert.match(config, /REVENUECAT_ENTITLEMENT_HOST = "host"/);
    assert.equal(/\bsk_[A-Za-z0-9]/.test(config), false);
  });

  it("9,99 / 7 € / 3 € selon le palier déjà acheté", () => {
    assert.equal(hostSkuForUser({}), PLAY_PRODUCT_ID_HOST);
    assert.equal(hostSkuForUser({ adFree: true }), PLAY_PRODUCT_ID_HOST_UPGRADE_ADFREE);
    assert.equal(hostSkuForUser({ profilePack: true }), PLAY_PRODUCT_ID_HOST_UPGRADE_PROFILE);
    assert.equal(hostSkuForUser({ hostPack: true }), PLAY_PRODUCT_ID_HOST);
    assert.equal(
      hostSkuForUser({ adFree: true, profilePack: true }),
      PLAY_PRODUCT_ID_HOST_UPGRADE_PROFILE
    );
    assert.equal(hostSkuForUser({ adFree: true, hostPack: true }), PLAY_PRODUCT_ID_HOST);
    assert.equal(
      hostSkuForUser({ adFree: false, profilePack: true, hostPack: false }),
      PLAY_PRODUCT_ID_HOST_UPGRADE_PROFILE
    );
  });

  it("hostSkuForUser ignore le user du state global", () => {
    const snapshot = structuredClone(getState());
    saveStatePatch({
      user: {
        ...(getState().user || {}),
        loggedIn: true,
        isGuest: false,
        adFree: true,
        profilePack: false,
        hostPack: false,
      },
    });
    try {
      assert.equal(hostSkuForUser({}), PLAY_PRODUCT_ID_HOST);
      assert.equal(
        hostSkuForUser({ adFree: false, profilePack: false, hostPack: false }),
        PLAY_PRODUCT_ID_HOST
      );
    } finally {
      saveStatePatch(snapshot);
    }
  });

  it("hostSkuForUser ne lit pas getState / isAdFree", () => {
    const purchases = src("js/core/purchases.js");
    const start = purchases.indexOf("export function hostSkuForUser");
    const end = purchases.indexOf("function packageForProfile");
    const fn = purchases.slice(start, end);
    assert.match(fn, /isAdFreeForUser\(user\)/);
    assert.equal(/getState\(/.test(fn), false);
    assert.equal(/isAdFree\(\)/.test(fn), false);
  });

  it("purchases n’écrit pas host_pack en base", () => {
    const purchases = src("js/core/purchases.js");
    assert.equal(/\.from\(["']profiles["']\)/.test(purchases), false);
    assert.match(purchases, /purchaseHost/);
    assert.match(purchases, /refreshHostPackFromServerUntil/);
  });

  it("Menu Forfaits : carte 9,99 / 7,00 / 3,00", () => {
    const ui = src("js/core/hostPackUi.js");
    const settings = src("js/screens/settings.js");
    assert.match(settings, /hostPackSettingsCardHtml/);
    assert.match(settings, /purchaseHost/);
    assert.match(settings, /btn-host-buy/);
    assert.match(ui, /btn-host-buy/);
    assert.match(ui, /9,99/);
    assert.match(ui, /7,00/);
    assert.match(ui, /3,00/);
    assert.match(ui, /hero: true/);
    assert.match(ui, /Le plus complet/);
    assert.match(src("js/screens/settings.js"), /premiumOfferChromeHtml/);
    assert.match(src("js/config/premiumPacks.js"), /Maître de soirée/);
  });

  it("privacy in-app : Maître 9,99 / 7,00 / 3,00, pas 12,99", () => {
    const host = PRIVACY_POLICY.sections.find((s) => s.heading === "Achat Maître de soirée");
    const hosting = PRIVACY_POLICY.sections.find((s) => s.heading === "Hébergement et sous-traitants");
    assert.equal(PRIVACY_POLICY.updated, "28 novembre 2026");
    assert.ok(host);
    assert.match(host.body, /9,99 € TTC/);
    assert.match(host.body, /7,00 € TTC/);
    assert.match(host.body, /3,00 € TTC/);
    assert.match(host.body, /14 joueurs/);
    assert.match(hosting.body, /Maître de soirée/);
    assert.equal(PRIVACY_POLICY.sections.some((s) => /12,99/.test(s.body)), false);
  });

  describe("rendu Forfaits", () => {
    let snapshot;

    beforeEach(() => {
      snapshot = structuredClone(getState());
    });

    afterEach(() => {
      saveStatePatch(snapshot);
    });

    it("compte connecté : Maître en héro, Signature et Sans pub en options", () => {
      saveStatePatch({
        user: {
          ...(getState().user || {}),
          loggedIn: true,
          isGuest: false,
          hostPack: false,
          profilePack: false,
          adFree: false,
        },
      });
      const host = hostPackSettingsCardHtml();
      const profile = profilePackSettingsCardHtml();
      const adfree = adFreeSettingsCardHtml();
      assert.match(host, /premium-offer--hero/);
      assert.match(host, /id="btn-host-buy"/);
      assert.match(host, /Le plus complet/);
      assert.match(host, /14 joueurs dans le lobby/);
      assert.match(profile, /premium-offer--side/);
      assert.match(profile, /id="btn-profile-buy"/);
      assert.equal(/btn-primary/.test(profile), false);
      assert.match(adfree, /id="btn-adfree-buy"/);
      assert.match(adfree, />Débloquer Sans pub - 2,99&nbsp;€</);
      assert.match(premiumOfferChromeHtml(), /Un paiement\. Tes soirées, à vie\./);
      assert.equal(/Facebook/i.test(premiumOfferChromeHtml()), false);
    });

    it("invité : hint e-mail seul, pas Facebook", () => {
      saveStatePatch({
        user: {
          ...(getState().user || {}),
          loggedIn: true,
          isGuest: true,
        },
      });
      const html = premiumOfferChromeHtml();
      assert.match(html, /compte e-mail/);
      assert.equal(/Facebook/i.test(html), false);
    });

    it("Maître actif : pastille Actif, pas de bouton d’achat", () => {
      saveStatePatch({
        user: {
          ...(getState().user || {}),
          loggedIn: true,
          isGuest: false,
          hostPack: true,
          profilePack: true,
          adFree: true,
        },
      });
      const host = hostPackSettingsCardHtml();
      const profile = profilePackSettingsCardHtml();
      const adfree = adFreeSettingsCardHtml();
      assert.match(host, />Actif</);
      assert.equal(host.includes("btn-host-buy"), false);
      assert.match(profile, />Inclus</);
      assert.match(profile, /Inclus dans Maître de soirée/);
      assert.match(adfree, />Inclus</);
      assert.equal(adfree.includes("btn-adfree-buy"), false);
    });
  });
});

describe("politique in-app : 18+ (classification stores)", () => {
  it("section Mineurs réservée aux 18 ans et plus", async () => {
    const { PRIVACY_POLICY } = await import("../data/legalContent.js");
    const minors = PRIVACY_POLICY.sections.find((s) => s.heading === "Mineurs");
    assert.match(minors.body, /18 ans et plus/);
    assert.doesNotMatch(minors.body, /16 ans/);
  });
});
