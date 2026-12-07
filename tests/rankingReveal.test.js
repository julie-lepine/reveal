import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  rankingRevealAttrs,
  resetRankingRevealMemo,
  shouldRevealRanking,
  RANKING_REVEAL_STEP_MS,
} from "../js/core/rankingReveal.js";
import { lastGamePodiumHtml } from "../js/core/lastGamePodium.js";

describe("rankingReveal", () => {
  beforeEach(() => resetRankingRevealMemo());

  it("anime une fois par classement, pas aux re-rendus identiques", () => {
    const a = [{ name: "Ada", score: 10 }, { name: "Bob", score: 5 }];
    assert.equal(shouldRevealRanking("cumul", a), true);
    assert.equal(shouldRevealRanking("cumul", a), false);
    assert.equal(shouldRevealRanking("cumul", [{ name: "Ada", score: 20 }, { name: "Bob", score: 5 }]), true);
  });

  it("n'anime pas un classement vide ou tout à zéro", () => {
    assert.equal(shouldRevealRanking("cumul", []), false);
    assert.equal(shouldRevealRanking("cumul", [{ name: "Ada", score: 0 }]), false);
  });

  it("délais du dernier au premier", () => {
    assert.match(rankingRevealAttrs(0, 3, true).style, new RegExp(`${2 * RANKING_REVEAL_STEP_MS}ms`));
    assert.match(rankingRevealAttrs(2, 3, true).style, /--party-delay:0ms/);
    assert.deepEqual(rankingRevealAttrs(0, 3, false), { cls: "", style: "" });
  });

  it("podium des résultats animé une seule fois par partie", () => {
    const last = {
      gameId: "hottake",
      at: 123,
      standings: [
        { name: "Ada", score: 30, rank: 1, emoji: "🦊", color: "#f00" },
        { name: "Bob", score: 20, rank: 2, emoji: "🐱", color: "#0f0" },
      ],
    };
    assert.match(lastGamePodiumHtml(last), /rank-reveal/);
    assert.doesNotMatch(lastGamePodiumHtml(last), /rank-reveal/);
  });
});
