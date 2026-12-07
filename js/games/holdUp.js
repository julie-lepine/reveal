/**
 * FEATURE-HOLDUP-BUNKER — écran de jeu Hold Up.
 *
 * La zone de doigt reste dans le DOM toute la partie (sinon un re-rendu ferait
 * perdre le doigt posé) : seules les zones autour sont mises à jour.
 * La bombe n'est jamais connue du téléphone avant l'explosion (serveur).
 */
import { hostFailedLabel, noteHostActionError } from "../core/postGameFinish.js";
import {
  HOLD_UP_BOMB_ANNOUNCE,
  HOLD_UP_COUNTDOWN_STEP_MS,
  HOLD_UP_FORCE_START_AFTER_MS,
  HOLD_UP_MAX_RUN_MS,
  HOLD_UP_TOLERANCE_MS,
  computeHoldUpAwards,
  formatHoldUpLive,
  formatHoldUpPoints,
  holdUpLiveValue,
} from "../../data/holdUp.js";
import {
  commitHoldUpComplete,
  getHoldUpEntryScreen,
  getHoldUpSession,
  holdUpElapsedMs,
  holdUpForceStart,
  holdUpRelease,
  holdUpResolveRound,
  holdUpSetHold,
  holdUpStartNextRound,
  isHoldUpLastRound,
} from "../core/holdUpSession.js";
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

const HOST_RESOLVE_POLL_MS = 350;
const GUEST_RESOLVE_POLL_MS = 1500;

export function mountHoldUp(app) {
  if (!requireLobbyPlay()) return null;

  const entry = getHoldUpEntryScreen();
  if (entry !== "holdup") {
    navigate(entry);
    return null;
  }
  if (!isGameSyncActive()) {
    navigate("game-select");
    return null;
  }

  void setLobbyPlaying("holdup").catch(() => {});

  const mount = createMountGuard();
  const myUid = String(getSupabaseUserId() || "");

  /** Doigt posé sur la zone (état local, indépendant du serveur). */
  let pressing = false;
  let activePointerId = null;
  /** Encaissement envoyé pour cette manche (évite un double envoi). */
  let releaseSentKey = null;
  let releaseFailed = false;
  let holdFailed = false;
  let advanceFailed = false;
  let rafId = 0;
  let pollId = 0;
  let lastPollAt = 0;
  let pollInFlight = false;
  let holdPhaseSeenAt = performance.now();
  let lastRoundKey = null;
  let lastPhase = null;
  let lastCountdownStep = null;
  let vibratedBoomKey = null;

  const session = () => getHoldUpSession();
  const roundKey = (s = session()) => `${s.runId || ""}:${s.roundIdx ?? 0}`;
  const isHolder = (s = session()) => (s.holders || []).map(String).includes(myUid);
  const isPlayer = (s = session()) =>
    (s.participants || []).some((p) => String(p.userId) === myUid);
  const myRelease = (s = session()) => (s.released || {})[myUid] || null;

  function countdownRemainingMs(s = session()) {
    const elapsed = holdUpElapsedMs(s);
    return elapsed == null ? null : -elapsed;
  }

  // ---------------------------------------------------------------- rendu

  function shellHtml() {
    const s = session();
    return pageShell({
      backTarget: "back",
      content: `
        <div id="hu-header">${partyRoundDotsHtml(s.roundIdx, s.roundCount)}</div>
        ${gamePlayTitleHtml("holdup-prep", { title: "HOLD UP" })}
        <p class="holdup-announce" id="hu-announce">💣 ${escapeHtml(HOLD_UP_BOMB_ANNOUNCE)}</p>
        <div class="holdup-stage" id="hu-stage">
          <div class="holdup-counter" id="hu-counter" aria-live="off"></div>
          <div class="holdup-gauge" aria-hidden="true"><span class="holdup-gauge__fill" id="hu-gauge"></span></div>
          <button type="button" class="holdup-zone" id="hu-zone" aria-label="Zone : garde le doigt posé">
            <span class="holdup-zone__ring" aria-hidden="true"></span>
            <span class="holdup-zone__label" id="hu-zone-label">Pose ton doigt</span>
          </button>
          <p class="holdup-status" id="hu-status" role="status"></p>
        </div>
        <div id="hu-players" class="holdup-players"></div>
        <div id="hu-result"></div>
        <div id="hu-host"></div>
        <div id="hu-final"></div>
        ${gameExitBarHtml()}
      `,
    });
  }

  function playersHtml(s) {
    const phase = s.phase;
    const present = partyPresentUids(s);
    if (phase === "hold") {
      const holds = s.holds || {};
      return present
        .map((uid) => partyChipHtml(s, uid, { suffix: holds[uid] ? "✋" : "…", tone: holds[uid] ? "on" : "" }))
        .join("");
    }
    if (phase === "run") {
      const released = s.released || {};
      return (s.holders || [])
        .map(String)
        .map((uid) => {
          const r = released[uid];
          return r
            ? partyChipHtml(s, uid, { suffix: `+${formatHoldUpPoints(r.pts)}`, tone: "cash" })
            : partyChipHtml(s, uid, { suffix: "✋", tone: "on" });
        })
        .join("");
    }
    return "";
  }

  function statusText(s) {
    const phase = s.phase;
    if (phase === "hold") {
      if (holdFailed) return "Ton doigt n'a pas été pris en compte, repose-le.";
      if (!isPlayer(s)) return "Tu regardes cette partie.";
      return pressing ? "Tiens bon… on attend les autres." : "Pose ton doigt et garde-le.";
    }
    if (phase === "run") {
      const remaining = countdownRemainingMs(s);
      if (!isHolder(s)) return "Tu n'es pas dans cette manche : regarde les autres trembler.";
      const mine = myRelease(s);
      if (mine) return `Encaissé : +${formatHoldUpPoints(mine.pts)} 🤑`;
      if (releaseSentKey === roundKey(s)) {
        return releaseFailed ? "Envoi raté… on réessaie." : "Lâché ! On vérifie…";
      }
      if (remaining != null && remaining > 0) return "Ne lâche pas !";
      return "Lâche pour encaisser !";
    }
    return "";
  }

  function resultHtml(s) {
    const last = s.lastRound;
    if (s.phase !== "done" || !last) return "";
    const exploded = new Set((last.exploded || []).map(String));
    const gains = last.gains || {};
    const mine = gains[myUid];
    const iBoomed = exploded.has(myUid);
    const headline = iBoomed
      ? `💥 Boom ! Tu tenais encore : 0`
      : mine != null
        ? `Tu repars avec +${formatHoldUpPoints(mine)}`
        : "Manche terminée";
    const rows = Object.keys(gains)
      .sort((a, b) => (Number(gains[b]) || 0) - (Number(gains[a]) || 0))
      .map((uid) =>
        exploded.has(uid)
          ? partyChipHtml(s, uid, { suffix: "💥 0", tone: "boom" })
          : partyChipHtml(s, uid, { suffix: `+${formatHoldUpPoints(gains[uid])}`, tone: "cash" })
      )
      .join("");
    return `
      <div class="card holdup-result${iBoomed ? " holdup-result--boom" : ""}">
        <p class="holdup-result__boom">💣 Ça a explosé à <strong>${formatHoldUpPoints(last.boomPts)}</strong> point${Number(last.boomPts) > 1 ? "s" : ""}</p>
        <p class="holdup-result__mine">${escapeHtml(headline)}</p>
        <div class="holdup-players">${rows}</div>
      </div>
      ${isHoldUpLastRound(s) ? "" : gameCumulativeScoresHtml({ gameLabel: "Hold Up", title: "Cumul des scores", scores: partyScoresByName(s) })}`;
  }

  function awardsHtml(s) {
    const { coward, iceCold, kamikaze } = computeHoldUpAwards(s.history || []);
    const items = [
      iceCold && { icon: "🧊", title: "Sang-froid", uid: iceCold.uid, detail: `+${iceCold.value} en une manche` },
      coward && { icon: "🐔", title: "Trouillard", uid: coward.uid, detail: `lâche en moyenne à ${String(coward.value).replace(".", ",")}` },
      kamikaze && { icon: "💥", title: "Kamikaze", uid: kamikaze.uid, detail: `${kamikaze.value} explosion${kamikaze.value > 1 ? "s" : ""}` },
    ].filter(Boolean);
    if (!items.length) return "";
    return `
      <h3 class="section-title">Distinctions</h3>
      <div class="party-awards">
        ${items
          .map(
            (a) => `
          <div class="party-award">
            <span class="party-award__icon" aria-hidden="true">${a.icon}</span>
            <span class="party-award__title">${escapeHtml(a.title)}</span>
            <span class="party-award__who">${escapeHtml(partyNameForUid(s, a.uid))}</span>
            <span class="party-award__detail">${escapeHtml(a.detail)}</span>
          </div>`
          )
          .join("")}
      </div>`;
  }

  function filmHtml(s) {
    const history = Array.isArray(s.history) ? s.history : [];
    if (!history.length) return "";
    return `
      <h3 class="section-title">Le film de la partie</h3>
      <ol class="party-film">
        ${history
          .map((r) => {
            const exploded = new Set((r.exploded || []).map(String));
            const gains = r.gains || {};
            const parts = Object.keys(gains).map((uid) =>
              exploded.has(uid)
                ? `${escapeHtml(partyNameForUid(s, uid))} 💥`
                : `${escapeHtml(partyNameForUid(s, uid))} +${formatHoldUpPoints(gains[uid])}`
            );
            return `
            <li class="party-film__round">
              <span class="party-film__label">Manche ${Number(r.roundIdx) + 1} · boom à ${formatHoldUpPoints(r.boomPts)}</span>
              <span class="party-film__detail">${parts.join(" · ") || "personne n'a joué"}</span>
            </li>`;
          })
          .join("")}
      </ol>`;
  }

  function finalHtml(s) {
    if (s.phase !== "done" || !isHoldUpLastRound(s)) return "";
    return `
      <div class="card party-final">
        ${partyFinalRankingHtml(s, { title: "Classement de la partie" })}
        ${awardsHtml(s)}
        ${filmHtml(s)}
      </div>`;
  }

  function hostHtml(s) {
    if (!canActAsHost()) {
      if (s.phase === "done") {
        return `<p class="hint holdup-wait">${isHoldUpLastRound(s) ? "L'hôte affiche les résultats…" : "L'hôte lance la manche suivante…"}</p>`;
      }
      return "";
    }
    if (s.phase === "hold") {
      const holders = partyPresentUids(s).filter((uid) => (s.holds || {})[uid]);
      const waited = performance.now() - holdPhaseSeenAt >= HOLD_UP_FORCE_START_AFTER_MS;
      if (!waited || !holders.length) return "";
      return `<button type="button" class="btn btn-secondary btn--spaced" id="hu-force">Lancer avec ceux qui tiennent (${holders.length})</button>`;
    }
    if (s.phase === "done") {
      const last = isHoldUpLastRound(s);
      return `
        ${advanceFailed ? `<p class="hint hint--warn">${hostFailedLabel(last ? "Les résultats ne sont pas partis, réessaie !" : "La manche suivante n’est pas partie, réessaie !")}</p>` : ""}
        <button type="button" class="btn btn-primary btn--spaced" id="hu-advance">${last ? "Voir les résultats →" : "Manche suivante →"}</button>`;
    }
    return "";
  }

  /**
   * Dernier HTML posé par zone (par élément : un rendu complet repart de zéro).
   * On ne relit pas `innerHTML` : le navigateur le réécrit (disabled="", espaces…),
   * la comparaison échouait toujours et chaque battement relançait les animations.
   */
  const lastHtml = new WeakMap();
  function setHtml(id, html) {
    const el = app.querySelector(`#${id}`);
    if (!el || lastHtml.get(el) === html) return;
    lastHtml.set(el, html);
    el.innerHTML = html;
  }

  /** Mise à jour des zones (sans toucher à la zone de doigt). */
  function update() {
    if (!mount.isMounted()) return;
    const s = session();
    const phase = s.phase;
    const key = roundKey(s);

    if (key !== lastRoundKey) {
      lastRoundKey = key;
      releaseSentKey = null;
      releaseFailed = false;
      advanceFailed = false;
      lastCountdownStep = null;
    }
    if (phase === "hold" && lastPhase !== "hold") holdPhaseSeenAt = performance.now();
    if (phase !== lastPhase) {
      if (phase === "done" && lastPhase === "run") onRoundDone(s);
      lastPhase = phase;
    }

    setHtml("hu-header", partyRoundDotsHtml(s.roundIdx, s.roundCount));
    const stage = app.querySelector("#hu-stage");
    stage?.classList.toggle("holdup-stage--done", phase === "done");
    stage?.classList.toggle("holdup-stage--pressing", pressing);
    stage?.classList.toggle("holdup-stage--spectator", phase === "run" && !isHolder(s));
    app.querySelector("#hu-announce")?.toggleAttribute("hidden", phase === "done");
    setHtml("hu-zone-label", escapeHtml(zoneLabel(s)));
    setHtml("hu-status", escapeHtml(statusText(s)));
    setHtml("hu-players", playersHtml(s));
    setHtml("hu-result", resultHtml(s));
    setHtml("hu-final", finalHtml(s));
    setHtml("hu-host", hostHtml(s));
    bindHostButtons();
    tickCounter();
    schedulePoll();
  }

  function zoneLabel(s) {
    if (s.phase === "hold") return pressing ? "Tiens bon !" : "Pose ton doigt";
    if (s.phase === "run") {
      if (!isHolder(s)) return "Spectateur";
      if (myRelease(s) || releaseSentKey === roundKey(s)) return "Lâché";
      return pressing ? "Lâche pour encaisser" : "Lâché";
    }
    return "";
  }

  /** Compteur : 3-2-1 puis points (requestAnimationFrame pendant la manche). */
  function tickCounter() {
    cancelAnimationFrame(rafId);
    rafId = 0;
    const s = session();
    const counter = app.querySelector("#hu-counter");
    const gauge = app.querySelector("#hu-gauge");
    if (!counter) return;
    if (s.phase !== "run") {
      counter.textContent = s.phase === "hold" ? "✋" : "";
      counter.className = "holdup-counter";
      if (gauge) gauge.style.transform = "scaleX(0)";
      return;
    }
    const elapsed = holdUpElapsedMs(s);
    if (elapsed == null) return;
    if (elapsed < 0) {
      const step = Math.min(3, Math.max(1, Math.ceil(-elapsed / HOLD_UP_COUNTDOWN_STEP_MS)));
      if (step !== lastCountdownStep) {
        lastCountdownStep = step;
        counter.textContent = String(step);
        counter.className = "holdup-counter holdup-counter--countdown";
        if (isHolder(s) && pressing) partyVibrate(30);
      }
      if (gauge) gauge.style.transform = "scaleX(0)";
    } else {
      const mine = myRelease(s);
      // En direct : une décimale (le chiffre bouge sans arrêt) ; encaissé : entier.
      const text = mine ? formatHoldUpPoints(mine.pts) : formatHoldUpLive(holdUpLiveValue(elapsed));
      if (counter.textContent !== text) counter.textContent = text;
      counter.className = `holdup-counter holdup-counter--run${mine ? " holdup-counter--cashed" : ""}`;
      if (gauge) {
        const ratio = Math.min(1, elapsed / HOLD_UP_MAX_RUN_MS);
        gauge.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
      if (lastCountdownStep !== 0) {
        lastCountdownStep = 0;
        setHtml("hu-status", escapeHtml(statusText(s)));
      }
    }
    rafId = requestAnimationFrame(tickCounter);
  }

  function onRoundDone(s) {
    const last = s.lastRound;
    if (!last) return;
    const key = roundKey(s);
    if (vibratedBoomKey === key) return;
    vibratedBoomKey = key;
    const boomed = (last.exploded || []).map(String).includes(myUid);
    partyVibrate(boomed ? [120, 60, 220] : 40);
    // Doigt encore posé après l'explosion : on oublie l'appui pour la manche suivante.
    pressing = false;
    if (isHoldUpLastRound(s) && canActAsHost()) rememberLastGame(s);
  }

  function rememberLastGame(s) {
    setLastGame({
      gameId: "holdup",
      title: "Hold Up",
      summary: `${s.roundCount} manches`,
      standings: serializeLastGameStandings(buildPartyStandings(s)),
    });
  }

  // ------------------------------------------------------- serveur (RPC)

  /** Hôte : résolution fréquente pendant le compteur ; invités : filet lent. */
  function schedulePoll() {
    clearTimeout(pollId);
    const s = session();
    if (s.phase !== "run") return;
    const host = canActAsHost();
    const interval = host ? HOST_RESOLVE_POLL_MS : GUEST_RESOLVE_POLL_MS;
    pollId = setTimeout(() => void pollResolve(), interval);
  }

  async function pollResolve() {
    if (!mount.isMounted()) return;
    const s = session();
    if (s.phase !== "run") return;
    const elapsed = holdUpElapsedMs(s);
    // Avant le départ, inutile ; invités : seulement si la manche traîne (hôte absent).
    const guestLate = elapsed != null && elapsed > HOLD_UP_MAX_RUN_MS + 3000;
    if (elapsed == null || elapsed < 0 || (!canActAsHost() && !guestLate)) {
      schedulePoll();
      return;
    }
    if (pollInFlight || performance.now() - lastPollAt < 200) {
      schedulePoll();
      return;
    }
    pollInFlight = true;
    lastPollAt = performance.now();
    try {
      await holdUpResolveRound();
    } catch (err) {
      console.warn("REVEAL holdup resolve:", err);
    } finally {
      pollInFlight = false;
      if (mount.isMounted()) update();
    }
  }

  async function sendHold(hold) {
    const s = session();
    if (!isPlayer(s)) return;
    try {
      holdFailed = false;
      await holdUpSetHold(hold);
    } catch (err) {
      console.warn("REVEAL holdup hold:", err);
      if (hold) holdFailed = true;
    }
    if (mount.isMounted()) update();
  }

  async function sendRelease() {
    const s = session();
    const key = roundKey(s);
    if (releaseSentKey === key || myRelease(s)) return;
    const elapsed = holdUpElapsedMs(s);
    if (elapsed == null) return;
    releaseSentKey = key;
    // Valeur vue à l'écran au moment du lâcher (le serveur la borne à sa tolérance).
    const claimMs = Math.max(0, Math.round(elapsed));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        releaseFailed = false;
        await holdUpRelease(claimMs);
        partyVibrate(25);
        break;
      } catch (err) {
        console.warn("REVEAL holdup release:", err);
        releaseFailed = true;
        if (mount.isMounted()) update();
        // Au-delà de la tolérance, un nouvel essai ne servirait plus.
        if ((holdUpElapsedMs(session()) ?? 0) - claimMs > HOLD_UP_TOLERANCE_MS) break;
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    if (mount.isMounted()) update();
  }

  // --------------------------------------------------------------- doigt

  function onPress(event) {
    if (pressing) return;
    const s = session();
    if (!isPlayer(s)) return;
    if (s.phase === "run" && !(s.holders || []).map(String).includes(myUid)) return;
    pressing = true;
    activePointerId = event?.pointerId ?? null;
    try {
      if (event?.pointerId != null) event.currentTarget?.setPointerCapture?.(event.pointerId);
    } catch {
      /* capture indisponible */
    }
    if (s.phase === "hold") void sendHold(true);
    update();
  }

  function onLift(event) {
    if (!pressing) return;
    if (event?.pointerId != null && activePointerId != null && event.pointerId !== activePointerId) return;
    pressing = false;
    activePointerId = null;
    const s = session();
    if (s.phase === "hold") {
      void sendHold(false);
    } else if (s.phase === "run" && isHolder(s)) {
      const elapsed = holdUpElapsedMs(s);
      if (elapsed != null && elapsed < 0) void sendHold(false);
      else void sendRelease();
    }
    update();
  }

  function bindZone() {
    const zone = app.querySelector("#hu-zone");
    if (!zone) return;
    zone.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      onPress(e);
    });
    zone.addEventListener("pointerup", onLift);
    zone.addEventListener("pointercancel", onLift);
    zone.addEventListener("lostpointercapture", onLift);
    zone.addEventListener("contextmenu", (e) => e.preventDefault());
    // Clavier (accessibilité) : Espace maintenu = doigt posé.
    zone.addEventListener("keydown", (e) => {
      if (e.code === "Space" && !e.repeat) {
        e.preventDefault();
        onPress(null);
      }
    });
    zone.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        e.preventDefault();
        onLift(null);
      }
    });
  }

  /** Appli en arrière-plan = doigt levé (sinon on « tiendrait » sans le savoir). */
  const onHidden = () => {
    if (document.visibilityState === "hidden") onLift(null);
  };
  const onBlur = () => onLift(null);

  function bindHostButtons() {
    const force = app.querySelector("#hu-force");
    if (force && !force.dataset.bound) {
      force.dataset.bound = "1";
      force.addEventListener(
        "click",
        withClickLock(async () => {
          try {
            await holdUpForceStart();
          } catch (err) {
            console.warn("REVEAL holdup force start:", err);
          }
          update();
        })
      );
    }
    const advance = app.querySelector("#hu-advance");
    if (advance && !advance.dataset.bound) {
      advance.dataset.bound = "1";
      advance.addEventListener("click", withClickLock(onAdvance));
    }
  }

  async function onAdvance() {
    const s = session();
    if (isHoldUpLastRound(s)) {
      rememberLastGame(s);
      const done = await commitHoldUpComplete();
      if (done?.ok === false) {
        if (done.reason === "in_flight") return;
        noteHostActionError(done.error);
        advanceFailed = true;
        update();
        return;
      }
      advanceFailed = false;
      ensurePostGameScreen("results", { from: "holdup", gameId: "holdup" });
      return;
    }
    try {
      advanceFailed = false;
      await holdUpStartNextRound();
    } catch (err) {
      console.warn("REVEAL holdup next round:", err);
      noteHostActionError(err);
      advanceFailed = true;
    }
    update();
  }

  // ----------------------------------------------------------- montage

  app.innerHTML = shellHtml();
  bindNav(app);
  bindExitGame(app, { shouldContinue: () => mount.isMounted() });
  bindZone();
  document.addEventListener("visibilitychange", onHidden);
  window.addEventListener("blur", onBlur);
  update();

  // Le bouton « Lancer avec ceux qui tiennent » apparaît après un délai.
  const forceTimer = setInterval(() => {
    if (session().phase === "hold" && canActAsHost()) setHtml("hu-host", hostHtml(session()));
    bindHostButtons();
  }, 1000);

  const unsub = onGameSessionChange((row) => {
    if (!mount.isMounted() || !mount.isCurrentMount()) return;
    if (
      stopGameSessionListenerOnPostGame(row, {
        cleanup: () => {
          cancelAnimationFrame(rafId);
          clearTimeout(pollId);
        },
      })
    ) {
      return;
    }
    update();
  });

  return () => {
    mount.dispose();
    cancelAnimationFrame(rafId);
    clearTimeout(pollId);
    clearInterval(forceTimer);
    document.removeEventListener("visibilitychange", onHidden);
    window.removeEventListener("blur", onBlur);
    unsub();
  };
}
