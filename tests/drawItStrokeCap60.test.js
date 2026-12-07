/**
 * Draw it ! — retour de partie (2026-12-07) :
 *  1. un joueur qui devine ne pouvait pas faire défiler la page en posant le
 *     doigt sur le dessin (touch-action: none pour tout le monde) ;
 *  2. le dessinateur était bloqué à 25 traits, sans message.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

const {
  DRAW_IT_STROKE_MAX_COUNT,
  DRAW_IT_STROKE_LOW_LEFT,
  beginDrawItStroke,
  createEmptyDrawItBoard,
  drawItStrokeBudget,
  endDrawItStroke,
} = await import("../js/core/drawItStrokes.js");

describe("Draw it ! — défilement pour ceux qui devinent", () => {
  it("le canevas ne bloque le geste tactile que pour le dessinateur", () => {
    const canvas = read("js/core/drawItCanvas.js");
    assert.match(canvas, /const touchAction = ok \? "none" : "pan-y";/);
    assert.match(canvas, /canvas\.style\.setProperty\("touch-action", touchAction\)/);
    assert.match(canvas, /hostEl\.style\.setProperty\("touch-action", touchAction\)/);
    assert.doesNotMatch(canvas, /setProperty\("touch-action", "none"\)/);
  });

  it("le cadre verrouillé (joueur qui devine) laisse défiler la page", () => {
    const css = read("style.css");
    const locked = css.match(/\.draw-it-canvas-host--locked\{[^}]*\}/)?.[0] || "";
    assert.match(locked, /touch-action:pan-y/);
  });
});

describe("Draw it ! — plafond de 60 traits", () => {
  it("le plafond appli est 60", () => {
    assert.equal(DRAW_IT_STROKE_MAX_COUNT, 60);
  });

  it("60 traits passent, le 61e est refusé", () => {
    let board = createEmptyDrawItBoard();
    for (let i = 0; i < 60; i += 1) {
      board = beginDrawItStroke(board, [0.1, 0.1]);
      board = endDrawItStroke(board, [0.2, 0.2]);
    }
    assert.equal(board.strokes.length, 60);
    assert.equal(beginDrawItStroke(board, [0.3, 0.3]).currentStroke, null);
  });

  it("les gardes live suivent le plafond, plus de 25 codé en dur", () => {
    const live = read("js/core/drawItLive.js");
    assert.doesNotMatch(live, /length > 25\b/);
    assert.equal((live.match(/> DRAW_IT_STROKE_MAX_COUNT/g) || []).length, 3);
  });

  it("la migration remplace 25 par 60 dans les 4 fonctions serveur", () => {
    const sql = read("supabase/fix-drawit-stroke-cap-60.sql");
    for (const fn of [
      "append_drawit_stroke",
      "erase_drawit_strokes",
      "erase_drawit_segments",
      "undo_drawit_erase",
    ]) {
      assert.match(sql, new RegExp(`'${fn}'`));
    }
    assert.match(sql, /regexp_replace\(v_def, '\\m25\\M', '60', 'g'\)/);
    assert.match(sql, /25 restant dans/);
    assert.match(sql, /execute v_next/);
  });
});

describe("Draw it ! — compteur de traits", () => {
  it("compteur normal, alerte puis plein", () => {
    const strokes = (n) => Array.from({ length: n }, () => ({}));
    assert.deepEqual(drawItStrokeBudget(strokes(0)), {
      used: 0,
      max: 60,
      left: 60,
      level: "ok",
      label: "0/60 traits",
    });
    assert.equal(drawItStrokeBudget(strokes(60 - DRAW_IT_STROKE_LOW_LEFT - 1)).level, "ok");
    assert.equal(drawItStrokeBudget(strokes(60 - DRAW_IT_STROKE_LOW_LEFT)).level, "low");
    const full = drawItStrokeBudget(strokes(60));
    assert.equal(full.level, "full");
    assert.equal(full.left, 0);
    assert.match(full.label, /^60\/60 traits : gomme ou annule pour continuer$/);
    assert.equal(drawItStrokeBudget(null).used, 0);
  });

  it("le dessinateur voit le compteur, et un clignotement s'il dépasse", () => {
    const game = read("js/games/drawIt.js");
    assert.match(game, /id="draw-it-stroke-count"/);
    assert.match(game, /onStrokeBlocked: \(\) => \{\s*flashStrokeCap\(\);/);
    const canvas = read("js/core/drawItCanvas.js");
    assert.match(canvas, /onStrokeBlocked\?\.\(\)/);
    assert.match(read("style.css"), /\.draw-it-tools__count\[data-level="full"\]/);
  });
});
