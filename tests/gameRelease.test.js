/**
 * Hold Up / Bunker pas encore sortis (js/config/gameRelease.js) :
 * absents partout pour le public, visibles sur le web avec `?labs=1`, jamais en natif.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PARTY_GAMES_RELEASED, PARTY_GAMES_VISIBLE, isUnreleasedSessionGame } from "../js/config/gameRelease.js";
import { GAMES, GAMES_AVAILABLE, GAMES_COMING_SOON } from "../data/games.js";
import { PRIVACY_POLICY } from "../data/legalContent.js";
import { HOST_FEATURES } from "../js/core/hostPackUi.js";
import { eveningRecapRestartButtonHtml } from "../js/core/restartGame.js";

const NAMES = /Hold ?Up|Bunker/i;
let n = 0;
async function visibleWith({ search, native = false, stored = null }) {
  const store = new Map(stored ? [["reveal-labs", stored]] : []);
  const saved = {};
  const stubs = {
    location: { search },
    sessionStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
    window: { Capacitor: native ? { isNativePlatform: () => true } : undefined },
  };
  for (const [k, value] of Object.entries(stubs)) {
    saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  }
  try {
    const mod = await import(`../js/config/gameRelease.js?case=${++n}`);
    return mod.PARTY_GAMES_VISIBLE;
  } finally {
    for (const [k, d] of Object.entries(saved)) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
}

describe("Jeux pas encore sortis : public", { skip: PARTY_GAMES_RELEASED }, () => {
  it("12 jeux, ni disponibles ni « Prochainement »", () => {
    assert.equal(PARTY_GAMES_VISIBLE, false);
    assert.equal(GAMES.length, 14);
    assert.equal(GAMES_AVAILABLE.length, 12);
    assert.equal([...GAMES_AVAILABLE, ...GAMES_COMING_SOON].some((g) => NAMES.test(g.title)), false);
  });

  it("Maître de soirée et politique in-app ne les promettent pas", () => {
    assert.doesNotMatch(HOST_FEATURES.join(" "), NAMES);
    const text = PRIVACY_POLICY.sections.map((s) => s.body).join(" ");
    assert.doesNotMatch(text, NAMES);
    assert.match(text, /jusqu'à 14 joueurs \(toi \+ 13\)\. Un Maître invité/);
  });

  it("ni lancement ni « Recommencer »", () => {
    assert.equal(isUnreleasedSessionGame("holdup"), true);
    assert.equal(isUnreleasedSessionGame("bunker"), true);
    assert.equal(isUnreleasedSessionGame("clutch"), false);
    assert.equal(eveningRecapRestartButtonHtml({ gameId: "bunker", title: "Bunker" }), "");
    assert.match(eveningRecapRestartButtonHtml({ gameId: "clutch", title: "Clutch" }), /Recommencer/);
    const src = readFileSync(new URL("../js/core/restartGame.js", import.meta.url), "utf8");
    assert.match(src, /launchPremiumPartyPrep\([^)]*\) \{\s+if \(isUnreleasedSessionGame\(gameId\)\) return;/);
  });
});

describe("Lien de test ?labs=1", { skip: PARTY_GAMES_RELEASED }, () => {
  it("web : visible avec le lien, gardé dans l'onglet, coupé par ?labs=0", async () => {
    assert.equal(await visibleWith({ search: "" }), false);
    assert.equal(await visibleWith({ search: "?labs=1" }), true);
    assert.equal(await visibleWith({ search: "", stored: "1" }), true);
    assert.equal(await visibleWith({ search: "?labs=0", stored: "1" }), false);
  });

  it("app native : jamais, même avec le lien", async () => {
    assert.equal(await visibleWith({ search: "?labs=1", native: true, stored: "1" }), false);
  });
});
