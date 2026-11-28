/**
 * Retour en haut à chaque nouvelle manche / phase d'un jeu (même écran).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  GAME_SCREEN_STATE_KEYS,
  createGameStageScrollWatcher,
  gameStageKey,
} from "../js/core/gameStageScroll.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

function setup(initialScreen, initialState) {
  let screen = initialScreen;
  let state = initialState;
  let resets = 0;
  const w = createGameStageScrollWatcher({
    getScreen: () => screen,
    getState: () => state,
    resetScroll: () => {
      resets += 1;
    },
  });
  return {
    w,
    go(next) {
      screen = next;
      w.onScreenEntered(next);
    },
    patch(p) {
      state = { ...state, ...p };
      return w.onStatePatched(p);
    },
    get resets() {
      return resets;
    },
  };
}

describe("gameStageKey", () => {
  it("phase et numéro de manche, rien d'autre", () => {
    const a = gameStageKey("drawit", { drawItGame: { phase: "drawing", roundIdx: 0, guesses: [1] } });
    const b = gameStageKey("drawit", { drawItGame: { phase: "drawing", roundIdx: 0, guesses: [1, 2] } });
    const c = gameStageKey("drawit", { drawItGame: { phase: "drawing", roundIdx: 1 } });
    assert.equal(a, b, "une proposition ne change pas l'étape");
    assert.notEqual(a, c);
  });

  it("le tour de parole de Spot the fake ne compte pas", () => {
    const a = gameStageKey("traitre", { traitreGame: { phase: "clues", speakerIndex: 0 } });
    const b = gameStageKey("traitre", { traitreGame: { phase: "clues", speakerIndex: 1 } });
    assert.equal(a, b);
  });

  it("écran hors jeu : pas d'étape", () => {
    assert.equal(gameStageKey("home", {}), null);
    assert.equal(gameStageKey("drawit-prep", {}), null);
  });

  it("tous les écrans de jeu sont suivis", () => {
    const main = read("js/main.js");
    for (const screen of Object.keys(GAME_SCREEN_STATE_KEYS)) {
      assert.match(main, new RegExp(`registerScreen\\("${screen}",`), screen);
    }
  });
});

describe("retour en haut", () => {
  it("Draw It : manche suivante → retour en haut", () => {
    const t = setup("drawit-prep", {});
    t.go("drawit");
    t.patch({ drawItGame: { phase: "drawing", roundIdx: 0 } });
    assert.equal(t.resets, 1, "début de la partie (phase posée après l'arrivée)");
    t.patch({ drawItGame: { phase: "reveal", roundIdx: 0 } });
    t.patch({ drawItGame: { phase: "drawing", roundIdx: 1 } });
    assert.equal(t.resets, 3);
  });

  it("vote ou saisie dans la même manche : la vue ne bouge pas", () => {
    const t = setup("hottake", { hotTakeGame: { phase: "vote", takeIdx: 2, votes: {} } });
    t.go("hottake");
    t.patch({ hotTakeGame: { phase: "vote", takeIdx: 2, votes: { a: 1 } } });
    t.patch({ scores: { a: 3 } });
    assert.equal(t.resets, 0);
  });

  it("première nouvelle manche juste après l'arrivée sur l'écran", () => {
    const t = setup("drawit", { drawItGame: { phase: "drawing", roundIdx: 0 } });
    t.go("drawit");
    t.patch({ drawItGame: { phase: "drawing", roundIdx: 1 } });
    assert.equal(t.resets, 1);
  });

  it("changement d'écran : pas de doublon (le routeur remonte déjà)", () => {
    const t = setup("drawit", { drawItGame: { phase: "reveal", roundIdx: 4 } });
    t.go("drawit");
    t.go("results");
    t.patch({ drawItGame: { phase: null, roundIdx: 0 } });
    assert.equal(t.resets, 0);
  });

  it("branché dans l'appli : saveStatePatch prévient, main.js installe", () => {
    assert.match(read("js/core/state.js"), /notifyStatePatched\(patch\);\r?\n\}/);
    assert.match(read("js/main.js"), /installGameStageScroll\(\{/);
  });
});

describe("fin de partie Trivia / Consensus", () => {
  it("révélation → final : la vue ne bouge pas", () => {
    for (const [screen, key] of [["trivia", "triviaGame"], ["consensus", "consensusGame"]]) {
      const t = setup(screen, { [key]: { phase: "reveal", questionIdx: 9 } });
      t.go(screen);
      t.patch({ [key]: { phase: "final", questionIdx: 9 } });
      assert.equal(t.resets, 0, screen);
    }
  });

  it("phase final : la dernière révélation reste affichée (pas de flash « Partie terminée »)", () => {
    const trivia = read("js/games/trivia.js");
    assert.match(trivia, /const showReveal = phase === "reveal" \|\| \(phase === "final" && Boolean\(currentQuestion\)\);/);
    assert.match(trivia, /\} else if \(showReveal\) \{/);
    const consensus = read("js/games/consensus.js");
    assert.match(consensus, /return phase === "final" && currentQuestion \? "reveal" : phase;/);
    assert.match(consensus, /\} else if \(viewPhase\(\) === "reveal"\) \{/);
    assert.match(consensus, /lastRenderedPhase = viewPhase\(\);/);
  });
});
