/**
 * Consensus — fin de partie : classement de la partie avec podium (comme Hold Up)
 * sur la révélation de la dernière question, pour l'hôte et les invités.
 * + retouches Maître de soirée : cadenas en Anton, kicker de l'offre sous le bouton retour.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

const { renderConsensusFinalRanking } = await import("../js/consensus/ConsensusScoreboard.js");
const { resetRankingRevealMemo } = await import("../js/core/rankingReveal.js");

const STANDINGS = [
  { name: "Alice", score: 12.5, emoji: "🦊", color: "#f0f" },
  { name: "Bob", score: 9, emoji: "🐼", color: "#0ff" },
  { name: "Chloé", score: 9, emoji: "🐸", color: "#0f0" },
  { name: "Dan", score: 3, emoji: "🐯", color: "#ff0" },
];

describe("Consensus — classement final", () => {
  beforeEach(() => resetRankingRevealMemo());

  it("titre, médailles du podium (ex æquo inclus) et scores à une décimale", () => {
    const html = renderConsensusFinalRanking({ standings: STANDINGS, slot: "t1" });
    assert.match(html, /Classement de la partie/);
    assert.match(html, /🥇/);
    assert.equal((html.match(/🥈/g) || []).length, 2);
    assert.match(html, /12\.5 pts/);
    assert.match(html, /party-ranking__row--champion/);
  });

  it("anime une fois, puis rendu posé quand l'écran se redessine", () => {
    const first = renderConsensusFinalRanking({ standings: STANDINGS, slot: "t2" });
    assert.match(first, /rank-reveal/);
    assert.doesNotMatch(first, /party-ranking--static/);
    const again = renderConsensusFinalRanking({ standings: STANDINGS, slot: "t2" });
    assert.match(again, /party-ranking--static/);
    assert.doesNotMatch(again, /rank-reveal/);
  });

  it("rien sans joueurs", () => {
    assert.equal(renderConsensusFinalRanking({ standings: [] }), "");
  });

  it("branché sur la dernière question, invités compris (podium gardé pour Résultats)", () => {
    const src = read("js/games/consensus.js");
    assert.match(src, /isLastQuestion\s*\n?\s*\? renderConsensusFinalRanking/);
    assert.match(src, /if \(isLastQuestion\) rememberFinalStandings\(standings\)/);
    assert.match(src, /function rememberFinalStandings[\s\S]*?setLastGame\(/);
    const css = read("css/screens.css");
    assert.match(css, /\.party-ranking--static \.party-ranking__row\{ animation:none; opacity:1; \}/);
  });
});

describe("Maître de soirée — retouches", () => {
  it("cadenas des tuiles : libellé en Anton", () => {
    const css = read("css/screens.css");
    assert.match(css, /\.game-tile__premium-lock-label\{[^}]*font-family:var\(--font-display\)/);
    assert.match(read("js/screens/gameSelect.js"), /game-tile__premium-lock-label/);
  });

  it("écran d'offre : le kicker démarre à droite du bouton retour", () => {
    const css = read("css/screens.css");
    assert.match(
      css,
      /body\[data-screen="premium-game"\] \.page:has\(\.back\) \.container > \.kicker:first-child\{[^}]*padding-left:calc\(var\(--touch-min\) \+ 12px\)/
    );
  });
});
