import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  HOST_ONLY_LABEL,
  NEXT_ROUND_FAILED_LABEL,
  hostFailedLabel,
  isNotHostError,
  noteHostActionError,
} from "../js/core/postGameFinish.js";

describe("refus « pas l'hôte »", () => {
  it("reconnaît les refus du serveur liés au rôle", () => {
    assert.equal(isNotHostError({ message: "Action réservée à l'hôte ou à l'acting host." }), true);
    assert.equal(isNotHostError({ message: "Clôture réservée à l'hôte ou à l'acting host." }), true);
    assert.equal(isNotHostError({ message: "NOT_HOST" }), true);
    assert.equal(isNotHostError({ code: "42501", message: "permission denied" }), true);
    assert.equal(isNotHostError(new Error('new row violates row-level security policy for table "game_sessions"')), true);
  });

  it("ne confond pas avec une panne réseau", () => {
    assert.equal(isNotHostError(new TypeError("Failed to fetch")), false);
    assert.equal(isNotHostError(null), false);
    assert.equal(isNotHostError({ message: "Vote interdit en phase reveal." }), false);
  });

  it("le libellé suit le dernier échec", () => {
    noteHostActionError({ message: "Action réservée à l'hôte ou à l'acting host." });
    assert.equal(hostFailedLabel(NEXT_ROUND_FAILED_LABEL), HOST_ONLY_LABEL);
    noteHostActionError(new TypeError("Failed to fetch"));
    assert.equal(hostFailedLabel(NEXT_ROUND_FAILED_LABEL), NEXT_ROUND_FAILED_LABEL);
  });

  it("chaque jeu retient la cause de l'échec et l'affiche", () => {
    for (const f of [
      "bunker", "clutch", "dilemma", "guessLie", "holdUp", "hotTake",
      "speedVote", "trivia", "truthMeter", "wrongAnswer",
    ]) {
      const src = fs.readFileSync(`js/games/${f}.js`, "utf8");
      assert.match(src, /noteHostActionError\(/, `${f} : catch sans noteHostActionError`);
      assert.match(src, /hostFailedLabel\(/, `${f} : libellé sans hostFailedLabel`);
    }
    const consensus = fs.readFileSync("js/games/consensus.js", "utf8");
    assert.match(consensus, /isNotHostError\(err\) \? HOST_ONLY_LABEL/);
  });
});
