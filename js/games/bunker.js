/**
 * FEATURE-HOLDUP-BUNKER — écran de jeu Bunker.
 *
 * Choix secrets (cachette + cible) envoyés au serveur, jamais visibles des
 * autres avant la révélation. Révélation en 3 temps : tirs, cachettes, sautés.
 * Les éliminés jouent en fantômes : ils visent encore (10 pts par touche).
 */
import { hostFailedLabel, noteHostActionError } from "../core/postGameFinish.js";
import {
  BUNKER_HOST_FORCE_MS,
  BUNKER_PICK_MS,
  BUNKER_POINTS,
  BUNKER_REVEAL_STEP_MS,
  BUNKER_SERVER_FORCE_MS,
  bunkerCellName,
  bunkerCols,
  randomBunkerCell,
} from "../../data/bunker.js";
import {
  bunkerPickElapsedMs,
  bunkerRevealRound,
  bunkerStartNextRound,
  bunkerSubmitPick,
  commitBunkerComplete,
  fetchMyBunkerPick,
  getBunkerEntryScreen,
  getBunkerSession,
} from "../core/bunkerSession.js";
import {
  buildPartyStandings,
  partyNameForUid,
  partyPresentUids,
  partyVibrate,
} from "../core/partyGameShared.js";
import {
  partyChipHtml,
  partyFinalRankingHtml,
  partyRoundDotsHtml,
  partyScoresByName,
} from "../core/partyGameUi.js";
import { gameCumulativeScoresHtml } from "../core/gameScores.js";
import { serializeLastGameStandings } from "../core/lastGamePodium.js";
import { setLastGame } from "../core/state.js";
import { setLobbyPlaying } from "../core/lobby.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { withClickLock } from "../core/actionLock.js";
import { createMountGuard } from "../core/mountLifecycle.js";
import { navigate } from "../core/router.js";
import { escapeHtml, pageShell } from "../core/ui.js";
import { gamePlayTitleHtml } from "../core/gameTitle.js";
import { bindNav } from "../screens/nav.js";
import { gameExitBarHtml, bindExitGame } from "../core/exitGame.js";
import { getSupabaseUserId } from "../core/supabaseAuth.js";
import {
  canActAsHost,
  ensurePostGameScreen,
  isGameSyncActive,
  onGameSessionChange,
  stopGameSessionListenerOnPostGame,
} from "../core/gameSync.js";

const TICK_MS = 250;

export function mountBunker(app) {
  if (!requireLobbyPlay()) return null;

  const entry = getBunkerEntryScreen();
  if (entry !== "bunker") {
    navigate(entry);
    return null;
  }
  if (!isGameSyncActive()) {
    navigate("game-select");
    return null;
  }

  void setLobbyPlaying("bunker").catch(() => {});

  const mount = createMountGuard();
  const myUid = String(getSupabaseUserId() || "");

  /** Choix local de la manche en cours. */
  let pick = { key: null, hide: null, aim: null, submitted: false, sending: false, failed: false };
  /** Révélation : clé de manche → instant local d'arrivée (étapes animées). */
  let revealKey = null;
  let revealSeenAt = 0;
  let revealInstant = false;
  let startRequested = null;
  let revealRequestedKey = null;
  let advanceFailed = false;
  let lastPhase = null;
  let tickId = 0;
  let firstRender = true;

  const session = () => getBunkerSession();
  const roundKey = (s = session()) => `${s.runId || ""}:${s.roundIdx ?? -1}`;
  const isPlayer = (s = session()) =>
    (s.participants || []).some((p) => String(p.userId) === myUid);
  const iAmAlive = (s = session()) => (s.alive || {})[myUid] !== false;
  const isLast = (s = session()) => s.phase === "reveal" && s.finished === true;

  function resetPickIfNewRound(s) {
    const key = roundKey(s);
    if (pick.key === key) return;
    pick = { key, hide: null, aim: null, submitted: false, sending: false, failed: false };
    const alreadyDone = Boolean((s.done || {})[myUid]);
    if (s.phase === "pick" && alreadyDone) {
      pick.submitted = true;
      // Reprise : on relit son propre choix pour le réafficher.
      void fetchMyBunkerPick(s).then((mine) => {
        if (!mine || pick.key !== key || !mount.isMounted()) return;
        pick.hide = mine.hide;
        pick.aim = mine.aim;
        update();
      });
    }
  }

  function pickRemainingMs(s = session()) {
    const elapsed = bunkerPickElapsedMs(s);
    if (elapsed == null) return BUNKER_PICK_MS;
    return BUNKER_PICK_MS - elapsed;
  }

  /** Étape de révélation affichée (0 = rien, 1 = tirs, 2 = cachettes, 3 = sautés). */
  function revealStep(s = session()) {
    if (s.phase !== "reveal" || !s.lastRound) return 0;
    if (revealInstant) return 3;
    const t = performance.now() - revealSeenAt;
    if (t < BUNKER_REVEAL_STEP_MS) return 1;
    if (t < BUNKER_REVEAL_STEP_MS * 2) return 2;
    return 3;
  }

  // ---------------------------------------------------------------- rendu

  function shellHtml() {
    return pageShell({
      backTarget: "back",
      content: `
        <div id="bk-header"></div>
        ${gamePlayTitleHtml("bunker-prep", { title: "BUNKER" })}
        <p class="bunker-status" id="bk-status" role="status"></p>
        <div class="bunker-timer" id="bk-timer" aria-hidden="true"><span class="bunker-timer__fill" id="bk-timer-fill"></span></div>
        <div id="bk-grid"></div>
        <div id="bk-actions"></div>
        <div id="bk-players" class="bunker-players"></div>
        <div id="bk-result"></div>
        <div id="bk-host"></div>
        <div id="bk-final"></div>
        ${gameExitBarHtml()}
      `,
    });
  }

  function statusText(s) {
    if (s.phase === "start") return "On prépare le bunker…";
    if (s.phase === "pick") {
      if (!isPlayer(s)) return "Tu regardes cette partie.";
      const sec = Math.max(0, Math.ceil(pickRemainingMs(s) / 1000));
      if (pick.submitted) return `Choix envoyé 🤫 · on attend les autres (${sec} s)`;
      if (pick.failed) return "Envoi raté, réessaie !";
      if (!iAmAlive(s)) {
        return `👻 Fantôme : vise une case (+${BUNKER_POINTS.ghostHit} par touche) · ${sec} s`;
      }
      if (pick.hide == null) return `1. Choisis ta planque · ${sec} s`;
      return `2. Choisis ta cible · ${sec} s`;
    }
    if (s.phase === "reveal") {
      const step = revealStep(s);
      if (step === 1) return "🎯 Les tirs…";
      if (step === 2) return "🫣 Les planques…";
      const victims = (s.lastRound?.victims || []).length;
      return victims ? `💥 ${victims} joueur${victims > 1 ? "s" : ""} touché${victims > 1 ? "s" : ""} !` : "😮‍💨 Personne n'a été touché";
    }
    return "";
  }

  function gridHtml(s) {
    const cells = s.phase === "reveal" ? Number(s.lastRound?.cells) || Number(s.cells) || 4 : Number(s.cells) || 0;
    if (!cells || (s.phase !== "pick" && s.phase !== "reveal")) return "";
    const cols = bunkerCols(cells);
    const step = revealStep(s);
    const last = s.lastRound || {};
    const aimsByCell = new Map();
    const hidByCell = new Map();
    if (s.phase === "reveal") {
      for (const [uid, cell] of Object.entries(last.aims || {})) {
        if (cell == null) continue;
        aimsByCell.set(Number(cell), [...(aimsByCell.get(Number(cell)) || []), uid]);
      }
      for (const [uid, cell] of Object.entries(last.hid || {})) {
        hidByCell.set(Number(cell), [...(hidByCell.get(Number(cell)) || []), uid]);
      }
    }
    const victims = new Set((last.victims || []).map(String));
    const canPick = s.phase === "pick" && isPlayer(s) && !pick.submitted && !pick.sending;
    const buttons = Array.from({ length: cells }, (_, i) => {
      const classes = ["bunker-cell"];
      let marks = "";
      if (s.phase === "pick") {
        if (pick.hide === i) classes.push("bunker-cell--hide");
        if (pick.aim === i) classes.push("bunker-cell--aim");
        if (pick.hide === i) marks += `<span class="bunker-cell__mark" aria-hidden="true">🫣</span>`;
        if (pick.aim === i) marks += `<span class="bunker-cell__mark" aria-hidden="true">🎯</span>`;
      } else {
        const shooters = aimsByCell.get(i) || [];
        const hiders = step >= 2 ? hidByCell.get(i) || [] : [];
        if (shooters.length) classes.push("bunker-cell--targeted");
        if (step >= 3 && hiders.some((uid) => victims.has(String(uid)))) classes.push("bunker-cell--hit");
        if (shooters.length) {
          marks += `<span class="bunker-cell__shots">${"🎯".repeat(Math.min(3, shooters.length))}</span>`;
        }
        if (hiders.length) {
          marks += `<span class="bunker-cell__who">${hiders
            .map((uid) => {
              const dead = step >= 3 && victims.has(String(uid));
              return `<span class="bunker-cell__name${dead ? " bunker-cell__name--dead" : ""}">${dead ? "💥 " : ""}${escapeHtml(partyNameForUid(s, uid))}</span>`;
            })
            .join("")}</span>`;
        }
      }
      return `
        <button type="button" class="${classes.join(" ")}" data-cell="${i}" ${canPick ? "" : "disabled"}
          aria-label="Case ${bunkerCellName(i, cells)}">
          <span class="bunker-cell__label">${bunkerCellName(i, cells)}</span>
          ${marks}
        </button>`;
    }).join("");
    return `<div class="bunker-grid" style="--bunker-cols:${cols}">${buttons}</div>`;
  }

  function actionsHtml(s) {
    if (s.phase !== "pick" || !isPlayer(s) || pick.submitted) return "";
    const alive = iAmAlive(s);
    const ready = alive ? pick.hide != null && pick.aim != null : pick.aim != null;
    const cells = Number(s.cells) || 4;
    const summary = alive
      ? `Planque : <strong>${pick.hide != null ? bunkerCellName(pick.hide, cells) : "?"}</strong> · Cible : <strong>${pick.aim != null ? bunkerCellName(pick.aim, cells) : "?"}</strong>`
      : `Cible : <strong>${pick.aim != null ? bunkerCellName(pick.aim, cells) : "?"}</strong>`;
    return `
      <p class="bunker-summary">${summary}</p>
      <div class="bunker-actions">
        ${alive ? `<button type="button" class="btn btn-ghost" id="bk-reset" ${pick.hide == null && pick.aim == null ? "disabled" : ""}>Changer</button>` : ""}
        <button type="button" class="btn btn-primary" id="bk-submit" ${ready && !pick.sending ? "" : "disabled"}>Valider en secret 🤫</button>
      </div>`;
  }

  function playersHtml(s) {
    const alive = s.alive || {};
    const done = s.done || {};
    const present = partyPresentUids(s);
    if (s.phase === "pick") {
      return present
        .map((uid) => {
          const ghost = alive[uid] === false;
          const suffix = done[uid] ? "✓" : "…";
          return partyChipHtml(s, uid, { suffix: `${ghost ? "👻 " : ""}${suffix}`, tone: done[uid] ? "on" : ghost ? "ghost" : "" });
        })
        .join("");
    }
    if (s.phase === "reveal" && revealStep(s) >= 3) {
      const gains = s.lastRound?.gains || {};
      const victims = new Set((s.lastRound?.victims || []).map(String));
      return Object.keys(gains)
        .sort((a, b) => (Number(gains[b]) || 0) - (Number(gains[a]) || 0))
        .map((uid) => {
          const tone = victims.has(uid) ? "boom" : alive[uid] === false ? "ghost" : "cash";
          const icon = victims.has(uid) ? "💥 " : alive[uid] === false ? "👻 " : "";
          return partyChipHtml(s, uid, { suffix: `${icon}+${Number(gains[uid]) || 0}`, tone });
        })
        .join("");
    }
    return "";
  }

  function resultHtml(s) {
    if (s.phase !== "reveal" || revealStep(s) < 3 || isLast(s)) return "";
    return gameCumulativeScoresHtml({ gameLabel: "Bunker", title: "Cumul des scores", scores: partyScoresByName(s) });
  }

  function filmHtml(s) {
    const history = Array.isArray(s.history) ? s.history : [];
    if (!history.length) return "";
    return `
      <h3 class="section-title">Le film de la partie</h3>
      <ol class="party-film">
        ${history
          .map((r) => {
            const victims = (r.victims || []).map((uid) => escapeHtml(partyNameForUid(s, uid)));
            return `
            <li class="party-film__round">
              <span class="party-film__label">Manche ${Number(r.roundIdx) + 1}</span>
              <span class="party-film__detail">${victims.length ? `💥 ${victims.join(", ")}` : "personne n'a sauté"}</span>
            </li>`;
          })
          .join("")}
      </ol>`;
  }

  function finalHtml(s) {
    if (!isLast(s) || revealStep(s) < 3) return "";
    const survivors = partyPresentUids(s).filter((uid) => (s.alive || {})[uid] !== false);
    const survivorsLine = survivors.length
      ? `<p class="bunker-survivors">🛡️ Survivant${survivors.length > 1 ? "s" : ""} : <strong>${survivors.map((uid) => escapeHtml(partyNameForUid(s, uid))).join(", ")}</strong></p>`
      : `<p class="bunker-survivors">💀 Personne n'a survécu.</p>`;
    return `
      <div class="card party-final">
        ${survivorsLine}
        ${partyFinalRankingHtml(s, { title: "Classement de la partie" })}
        ${filmHtml(s)}
      </div>`;
  }

  function hostHtml(s) {
    const host = canActAsHost();
    if (s.phase === "reveal" && revealStep(s) >= 3) {
      if (!host) {
        return `<p class="hint bunker-wait">${isLast(s) ? "L'hôte affiche les résultats…" : "L'hôte lance la manche suivante…"}</p>`;
      }
      return `
        ${advanceFailed ? `<p class="hint hint--warn">${hostFailedLabel(isLast(s) ? "Les résultats ne sont pas partis, réessaie !" : "La manche suivante n’est pas partie, réessaie !")}</p>` : ""}
        <button type="button" class="btn btn-primary btn--spaced" id="bk-advance">${isLast(s) ? "Voir les résultats →" : "Manche suivante →"}</button>`;
    }
    if (s.phase === "start" && host && advanceFailed) {
      return `<button type="button" class="btn btn-primary btn--spaced" id="bk-advance">Lancer la 1re manche →</button>`;
    }
    return "";
  }

  /**
   * Dernier HTML posé par zone (par élément : un rendu complet repart de zéro).
   * On ne relit pas `innerHTML` : le navigateur le
   * réécrit (disabled="", espaces…), la comparaison échouait toujours et chaque
   * battement reconstruisait la zone, relançant les animations en boucle.
   */
  const lastHtml = new WeakMap();
  function setHtml(id, html) {
    const el = app.querySelector(`#${id}`);
    if (!el || lastHtml.get(el) === html) return;
    lastHtml.set(el, html);
    el.innerHTML = html;
  }

  /**
   * Grille : mise à jour case par case. Une case inchangée garde son élément (ses
   * animations ne repartent pas) ; une case qui change garde son bouton et ne
   * reçoit que ses nouvelles classes / son nouveau contenu.
   */
  const lastCells = [];
  let lastGridEl = null;
  function setGrid(html) {
    const host = app.querySelector("#bk-grid");
    if (!host) return;
    const tpl = document.createElement("template");
    tpl.innerHTML = html.trim();
    const nextGrid = tpl.content.firstElementChild;
    const grid = host.firstElementChild;
    const nextCells = nextGrid ? [...nextGrid.children] : [];
    if (
      !nextGrid ||
      !grid ||
      grid !== lastGridEl ||
      grid.getAttribute("style") !== nextGrid.getAttribute("style") ||
      grid.children.length !== nextCells.length
    ) {
      lastHtml.delete(host);
      setHtml("bk-grid", html);
      lastGridEl = host.firstElementChild;
      lastCells.length = 0;
      nextCells.forEach((c) => lastCells.push(c.outerHTML));
      return;
    }
    nextCells.forEach((next, i) => {
      const sig = next.outerHTML;
      if (lastCells[i] === sig) return;
      lastCells[i] = sig;
      const cur = grid.children[i];
      if (cur.className !== next.className) cur.className = next.className;
      cur.disabled = next.disabled;
      cur.setAttribute("aria-label", next.getAttribute("aria-label") || "");
      if (cur.innerHTML !== next.innerHTML) cur.innerHTML = next.innerHTML;
    });
  }

  function update() {
    if (!mount.isMounted()) return;
    const s = session();
    resetPickIfNewRound(s);

    if (s.phase === "reveal") {
      const key = roundKey(s);
      if (revealKey !== key) {
        revealKey = key;
        revealSeenAt = performance.now();
        // Écran ouvert en pleine révélation (reprise) : tout de suite le résultat.
        revealInstant = firstRender;
        if (!revealInstant) {
          const hitMe = (s.lastRound?.victims || []).map(String).includes(myUid);
          setTimeout(() => {
            if (mount.isMounted() && revealKey === key) partyVibrate(hitMe ? [120, 60, 220] : 30);
          }, BUNKER_REVEAL_STEP_MS * 2);
        }
      }
    }
    if (s.phase !== lastPhase) {
      lastPhase = s.phase;
      advanceFailed = false;
    }
    firstRender = false;

    setHtml("bk-header", s.roundIdx >= 0 ? partyRoundDotsHtml(s.roundIdx, s.roundCount) : "");
    setHtml("bk-status", escapeHtml(statusText(s)));
    setGrid(gridHtml(s));
    setHtml("bk-actions", actionsHtml(s));
    setHtml("bk-players", playersHtml(s));
    setHtml("bk-result", resultHtml(s));
    setHtml("bk-final", finalHtml(s));
    setHtml("bk-host", hostHtml(s));
    updateTimer(s);
    bindDynamic();
    if (s.phase === "reveal" && revealStep(s) >= 3 && isLast(s) && canActAsHost()) rememberLastGame(s);
  }

  function updateTimer(s) {
    const bar = app.querySelector("#bk-timer");
    const fill = app.querySelector("#bk-timer-fill");
    if (!bar || !fill) return;
    const show = s.phase === "pick";
    bar.toggleAttribute("hidden", !show);
    if (!show) return;
    const ratio = Math.max(0, Math.min(1, pickRemainingMs(s) / BUNKER_PICK_MS));
    fill.style.transform = `scaleX(${ratio.toFixed(3)})`;
    bar.classList.toggle("bunker-timer--urgent", ratio < 0.34);
  }

  function rememberLastGame(s) {
    setLastGame({
      gameId: "bunker",
      title: "Bunker",
      summary: `${(s.history || []).length} manche${(s.history || []).length > 1 ? "s" : ""}`,
      standings: serializeLastGameStandings(buildPartyStandings(s)),
    });
  }

  // ------------------------------------------------------- choix et serveur

  function onCellClick(i) {
    const s = session();
    if (s.phase !== "pick" || pick.submitted || pick.sending || !isPlayer(s)) return;
    if (!iAmAlive(s)) {
      pick.aim = i;
    } else if (pick.hide == null) {
      pick.hide = i;
      if (pick.aim === i) pick.aim = null;
    } else if (i === pick.hide) {
      // Toucher à nouveau sa planque la retire.
      pick.hide = null;
    } else {
      pick.aim = i;
    }
    partyVibrate(10);
    update();
  }

  async function submitPick({ auto = false } = {}) {
    const s = session();
    if (s.phase !== "pick" || pick.submitted || pick.sending || !isPlayer(s)) return;
    const cells = Number(s.cells) || 4;
    const alive = iAmAlive(s);
    let hide = alive ? pick.hide : null;
    let aim = pick.aim;
    if (auto && alive && hide == null) hide = randomBunkerCell(cells, aim);
    if (alive && aim === hide) aim = null;
    if (alive && hide == null) return;
    pick.sending = true;
    pick.failed = false;
    pick.hide = hide;
    pick.aim = aim;
    update();
    try {
      await bunkerSubmitPick({ hide, aim });
      pick.submitted = true;
    } catch (err) {
      console.warn("REVEAL bunker pick:", err);
      pick.failed = true;
    } finally {
      pick.sending = false;
      if (mount.isMounted()) update();
    }
  }

  async function requestReveal() {
    const s = session();
    const key = roundKey(s);
    if (revealRequestedKey === key) return;
    revealRequestedKey = key;
    try {
      await bunkerRevealRound();
    } catch (err) {
      console.warn("REVEAL bunker reveal:", err);
      // Nouvel essai au prochain battement.
      setTimeout(() => {
        if (revealRequestedKey === key) revealRequestedKey = null;
      }, 1500);
    }
  }

  async function requestStart() {
    const s = session();
    const key = `${s.runId}:start`;
    if (startRequested === key) return;
    startRequested = key;
    try {
      await bunkerStartNextRound();
    } catch (err) {
      console.warn("REVEAL bunker start:", err);
      noteHostActionError(err);
      advanceFailed = true;
      startRequested = null;
      update();
    }
  }

  /** Battement : minuteur, envoi auto à 0 s, révélation forcée, 1re manche. */
  function tick() {
    if (!mount.isMounted()) return;
    const s = session();
    if (s.phase === "start" && canActAsHost() && !advanceFailed) void requestStart();
    if (s.phase === "pick") {
      const remaining = pickRemainingMs(s);
      if (remaining <= 0 && isPlayer(s) && !pick.submitted && !pick.sending && !pick.failed) {
        void submitPick({ auto: true });
      }
      const elapsed = BUNKER_PICK_MS - remaining;
      const threshold = canActAsHost() ? BUNKER_HOST_FORCE_MS : BUNKER_SERVER_FORCE_MS + 3000;
      if (elapsed >= threshold) void requestReveal();
      updateTimer(s);
      setHtml("bk-status", escapeHtml(statusText(s)));
    }
    if (s.phase === "reveal" && revealStep(s) < 3) {
      update();
    } else if (s.phase === "reveal" && !app.querySelector("#bk-final")?.innerHTML && isLast(s)) {
      update();
    } else if (s.phase === "reveal" && !app.querySelector("#bk-host")?.innerHTML) {
      update();
    }
    tickId = setTimeout(tick, TICK_MS);
  }

  function bindDynamic() {
    app.querySelectorAll("[data-cell]").forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => onCellClick(Number(btn.getAttribute("data-cell"))));
    });
    const reset = app.querySelector("#bk-reset");
    if (reset && !reset.dataset.bound) {
      reset.dataset.bound = "1";
      reset.addEventListener("click", () => {
        pick.hide = null;
        pick.aim = null;
        update();
      });
    }
    const submit = app.querySelector("#bk-submit");
    if (submit && !submit.dataset.bound) {
      submit.dataset.bound = "1";
      submit.addEventListener("click", withClickLock(() => submitPick()));
    }
    const advance = app.querySelector("#bk-advance");
    if (advance && !advance.dataset.bound) {
      advance.dataset.bound = "1";
      advance.addEventListener("click", withClickLock(onAdvance));
    }
  }

  async function onAdvance() {
    const s = session();
    if (s.phase === "start") {
      advanceFailed = false;
      startRequested = null;
      await requestStart();
      update();
      return;
    }
    if (isLast(s)) {
      rememberLastGame(s);
      const done = await commitBunkerComplete();
      if (done?.ok === false) {
        if (done.reason === "in_flight") return;
        noteHostActionError(done.error);
        advanceFailed = true;
        update();
        return;
      }
      advanceFailed = false;
      ensurePostGameScreen("results", { from: "bunker", gameId: "bunker" });
      return;
    }
    try {
      advanceFailed = false;
      await bunkerStartNextRound();
    } catch (err) {
      console.warn("REVEAL bunker next round:", err);
      noteHostActionError(err);
      advanceFailed = true;
    }
    update();
  }

  // ----------------------------------------------------------- montage

  app.innerHTML = shellHtml();
  bindNav(app);
  bindExitGame(app, { shouldContinue: () => mount.isMounted() });
  update();
  tick();

  const unsub = onGameSessionChange((row) => {
    if (!mount.isMounted() || !mount.isCurrentMount()) return;
    if (stopGameSessionListenerOnPostGame(row, { cleanup: () => clearTimeout(tickId) })) return;
    update();
  });

  return () => {
    mount.dispose();
    clearTimeout(tickId);
    unsub();
  };
}
