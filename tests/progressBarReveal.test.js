import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planBarReveal } from "../js/core/progressBarReveal.js";

describe("planBarReveal", () => {
  it("nouvelle barre : part de 0", () => {
    assert.deepEqual(planBarReveal([{ index: 0, width: "60%" }], new Map()), [
      { index: 0, from: "0%", to: "60%" },
    ]);
  });

  it("même rang, même largeur (redessin) : rien ne rejoue", () => {
    assert.deepEqual(planBarReveal([{ index: 1, width: "40%" }], new Map([[1, "40%"]])), []);
  });

  it("vote arrivé : glisse de l'ancienne largeur à la nouvelle", () => {
    assert.deepEqual(planBarReveal([{ index: 0, width: "75%" }], new Map([[0, "50%"]])), [
      { index: 0, from: "50%", to: "75%" },
    ]);
  });
});
