import { hostFailedLabel, noteHostActionError } from "../core/postGameFinish.js";
import {
  CLUTCH_GRACE_MS,
  CLUTCH_HOST_EXTRA_WAIT_MS,
  CLUTCH_HOST_SILENT_AFTER_MS,
  CLUTCH_HIDE_BEFORE_MS,
  CLUTCH_PRECOUNT_MS,
  formatClutchSeconds,
  formatClutchSecondsMs,
  formatClutchGap,
} from "../../data/clutch.js";
import {
  getClutchEntryScreen,
  getClutchSession,
  commitClutchTap,
  commitClutchPlay,
  allClutchTapsIn,
  rankClutchResults,
  startClutchRound,
  getClutchParticipantNames,
  CLUTCH_NEXT_ROUND_FAILED_LABEL,
  CLUTCH_FINISH_FAILED_LABEL,
} from "../core/clutchSession.js";
import {
  CLUTCH_TAP_FAILED_LABEL,
  CLUTCH_TAP_FAILED_LATE_LABEL,
  CLUTCH_HOST_SILENT_LABEL,
  resolveClutchTapCommitFailureUi,
  preferInFlightClutchTap,
  shouldHostRevealClutchRound,
} from "../core/clutchTapCommit.js";
import {
  CLUTCH_REVEAL_RETRY_LABEL,
  createClutchRevealRetry,
} from "../core/clutchRevealRetry.js";
import { awardClutchRound } from "../core/scoring.js";
import { applyMatchScoreDeltas, gameCumulativeScoresHtml, refreshGameScoresBox } from "../core/gameScores.js";
import {
  getLocalDisplayName,
  recordClutchPlayed,
  restoreEveningScores,
  setLastGame,
  snapshotEveningScores,
} from "../core/state.js";
import { getLobbyParticipants } from "../core/lobby.js";
import { setLobbyPlaying, setLobbyWaiting } from "../core/lobby.js";
import { requireLobbyPlay } from "../core/gameGuard.js";
import { withClickLock } from "../core/actionLock.js";
import { createMountGuard } from "../core/mountLifecycle.js";
import { navigate } from "../core/router.js";
import { escapeHtml, pageShell } from "../core/ui.js";
import { gamePlayTitleHtml } from "../core/gameTitle.js";
import { bindNav } from "../screens/nav.js";
import { gameExitBarHtml, bindExitGame } from "../core/exitGame.js";
import {
  isGameSyncActive,
  canActAsHost,
  isLobbyHost,
  onGameSessionChange,
  completeGameSession,
  stopGameSessionListenerOnPostGame,
  getActingHostUiRefreshToken,
  needsActingHostUiRefresh,
  ensurePostGameScreen,
} from "../core/gameSync.js";
import { arch03LiveLog } from "../core/presenceUiLive.js";
import { serializeLastGameStandings } from "../core/lastGamePodium.js";
import { currentGameStandings } from "../core/gameScores.js";

/** Pastille « X a tapé ! » (une ligne au-dessus du bouton) : emojis affichés au plus. */
const CLUTCH_MAX_TAPPED_FACES = 5;

export function mountClutch(app) {
  if (!requireLobbyPlay()) return null;

  const entry = getClutchEntryScreen();
  if (entry !== "clutch") {
    navigate(entry);
    return null;
  }

  void setLobbyPlaying("clutch").catch(() => {});

  let roundIdx = 0;
  let phase = "active";
  let targetMs = null;
  let taps = {};
  let lastRound = null;
  let lastAward = null;
  let takeScored = false;
  let revealInFlight = false;
  /** Hôte : l'envoi des résultats a échoué, relance automatique en cours. */
  let revealRetrying = false;
  /** Hôte : le dernier « Manche suivante » n'est pas parti (message sous le bouton). */
  let nextRoundFailed = false;
  /** Hôte : la fin de partie (« Voir les résultats ») n'est pas partie. */
  let finishFailed = false;

  let localStart = null;
  let countdownEndsAt = null;
  let activeKey = null;
  let localWindowClosed = false;
  let tapCommitInFlight = false;
  /** Dernier envoi de tap échoué (réseau) : message tant que le joueur n'a pas retapé. */
  let tapFailed = false;
  let graceTimer = null;
  /** Multijoueur : attente supplémentaire avant le verdict (taps d'invités en retard). */
  let hostWaitTimer = null;
  /** L'attente de l'hôte est écoulée sur ce téléphone (cible + grâce + attente). */
  let hostWaitElapsed = false;
  /** Invité : verdict toujours absent longtemps après la fin du temps de tap. */
  let hostSilentTimer = null;
  let hostSilent = false;
  let clockRaf = null;
  let hideBeforeMs = null;
  let copyTimer = null;
  let blindVibrated = false;

  const mount = createMountGuard();
  const localName = getLocalDisplayName();
  const mp = isGameSyncActive();
  const totalRounds = getClutchSession().roundCount ?? 5;

  // Punchlines qui défilent pendant la phase aveugle (vitesse fixe : ne révèle rien).
  const BLIND_LINES = [
    "👀 Bientôt…",
    "😬 Concentre-toi…",
    "🫣 Maintenant ?!",
    "🔥 Au feeling !",
  ];

  function myTapMs() {
    const t = taps[localName];
    return t && typeof t.ms === "number" ? t.ms : null;
  }

  function hideClockAtMs() {
    return (targetMs || 0) - (hideBeforeMs || CLUTCH_HIDE_BEFORE_MS);
  }

  function currentlyHidden() {
    return localStart != null && performance.now() - localStart >= hideClockAtMs();
  }

  function clearGrace() {
    if (graceTimer) clearTimeout(graceTimer);
    graceTimer = null;
    if (hostWaitTimer) clearTimeout(hostWaitTimer);
    hostWaitTimer = null;
    if (hostSilentTimer) clearTimeout(hostSilentTimer);
    hostSilentTimer = null;
  }

  function stopClock() {
    if (clockRaf) cancelAnimationFrame(clockRaf);
    clockRaf = null;
  }

  function clearCopyTimer() {
    if (copyTimer) clearInterval(copyTimer);
    copyTimer = null;
  }

  function vibrate(ms) {
    try {
      navigator.vibrate?.(ms);
    } catch {
      /* pas de vibration dispo */
    }
  }

  /** Liste (pseudos) des participants ayant déjà tapé sur la manche en cours. */
  function tappedNames() {
    return getClutchParticipantNames().filter((n) => taps[n]?.ms != null);
  }

  /**
   * Chips « X a tapé ! » - affichées UNIQUEMENT en phase aveugle. En phase visible
   * elles fuiteraient l'estimation (on verrait le chrono ET le moment du tap).
   */
  function tappedChipsHtml(showBlind) {
    if (!showBlind) return "";
    // Dernier tap en premier : c'est lui qui met la pression.
    const names = tappedNames().sort((a, b) => (taps[b]?.at || 0) - (taps[a]?.at || 0));
    if (!names.length) return "";
    if (names.length === 1) {
      const n = names[0];
      const meta = playerMeta(n);
      const label = n === localName ? "Toi" : n;
      return `<span class="clutch-chip" style="--clutch-chip:${escapeHtml(meta.color)}">${escapeHtml(meta.emoji)} <span class="clutch-chip__name">${escapeHtml(label)}</span>${n === localName ? "as" : "a"} tapé&nbsp;!</span>`;
    }
    // Plusieurs taps : une seule pastille sur une ligne (place réservée, le bouton
    // ne bouge pas) : emojis + dernier pseudo + « et N autres ».
    const latest = names.find((n) => n !== localName) || names[0];
    const meta = playerMeta(latest);
    const faces = names
      .slice(0, CLUTCH_MAX_TAPPED_FACES)
      .map((n) => escapeHtml(playerMeta(n).emoji))
      .join("");
    const others = names.length - 1;
    return `<span class="clutch-chip clutch-chip--group" style="--clutch-chip:${escapeHtml(meta.color)}"><span class="clutch-chip__faces" aria-hidden="true">${faces}</span> <span class="clutch-chip__name">${escapeHtml(latest)}</span>et ${others} autre${others > 1 ? "s" : ""} ont tapé&nbsp;!</span>`;
  }

  function refreshTappedChips() {
    const box = app.querySelector("#clutch-tapped");
    if (box) box.innerHTML = tappedChipsHtml(currentlyHidden());
  }

  /** Rotation des punchlines de suspense pendant la phase aveugle. */
  function startBlindCopy() {
    clearCopyTimer();
    let i = 0;
    const sub = app.querySelector("#clutch-clock-sub");
    if (sub) sub.textContent = BLIND_LINES[0];
    copyTimer = setInterval(() => {
      if (!mount.isMounted() || !mount.isCurrentMount()) {
        clearCopyTimer();
        return;
      }
      const el = app.querySelector("#clutch-clock-sub");
      if (!el || phase !== "active" || myTapMs() != null) {
        clearCopyTimer();
        return;
      }
      i = (i + 1) % BLIND_LINES.length;
      el.textContent = BLIND_LINES[i];
    }, 650);
  }

  /** Bascule l'UI en mode aveugle : chrono caché, bouton qui pulse, suspense, vibration. */
  function enterBlind() {
    const clock = app.querySelector("#clutch-clock");
    if (clock) clock.textContent = "👀";
    refreshTappedChips();
    if (!blindVibrated) {
      blindVibrated = true;
      vibrate(60);
    }
    const sub = app.querySelector("#clutch-clock-sub");
    const btn = app.querySelector("#clutch-target");
    if (myTapMs() != null) {
      clearCopyTimer();
      if (sub) sub.textContent = "👀 Chrono caché - en attente…";
      return;
    }
    btn?.classList.add("clutch-tap--blind");
    startBlindCopy();
  }

  /** Anime le chrono visible montant jusqu'au masquage, puis bascule en phase aveugle. */
  function startClock() {
    stopClock();
    const tick = () => {
      if (!mount.isMounted() || !mount.isCurrentMount()) {
        stopClock();
        return;
      }
      if (phase !== "active" || localStart == null) {
        stopClock();
        return;
      }
      const clock = app.querySelector("#clutch-clock");
      if (!clock) {
        stopClock();
        return;
      }
      const elapsed = performance.now() - localStart;
      if (elapsed >= hideClockAtMs()) {
        enterBlind();
        stopClock();
        return;
      }
      clock.textContent = formatClutchSecondsMs(Math.max(0, elapsed));
      clockRaf = requestAnimationFrame(tick);
    };
    clockRaf = requestAnimationFrame(tick);
  }

  /** Pré-décompte « 3 · 2 · 1 » : on affiche la cible, le chrono ne monte pas encore. */
  function startCountdown() {
    stopClock();
    const tick = () => {
      if (!mount.isMounted() || !mount.isCurrentMount()) {
        stopClock();
        return;
      }
      if (phase !== "active" || localStart != null) return;
      const clock = app.querySelector("#clutch-clock");
      if (!clock) {
        stopClock();
        return;
      }
      const remain = (countdownEndsAt || 0) - performance.now();
      if (remain <= 0) {
        beginClock();
        return;
      }
      clock.textContent = String(Math.ceil(remain / 1000));
      clockRaf = requestAnimationFrame(tick);
    };
    clockRaf = requestAnimationFrame(tick);
  }

  /** Fin du décompte : départ réel du chrono + programmation de la clôture (cible + grâce). */
  function beginClock() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    localStart = performance.now();
    clearGrace();
    const windowMs = (targetMs || 0) + CLUTCH_GRACE_MS;
    graceTimer = setTimeout(onGraceElapsed, windowMs);
    render();
  }

  /** Maj légère en phase aveugle (tap distant) sans casser chrono/anim. */
  function refreshActiveLive() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    refreshTappedChips();
    // La phrase sous le bouton aussi (ex. « Tout le monde a tapé ! »), sans
    // re-rendu complet qui casserait le chrono et les animations.
    const statusEl = app.querySelector("#clutch-status");
    if (statusEl) statusEl.textContent = activeStatusText();
  }

  function alreadyScoredThisRound() {
    if (phase !== "reveal") return false;
    return takeScored || Boolean(getClutchSession().roundScored);
  }

  function syncFromSession() {
    const s = getClutchSession();
    if (s.roundIdx != null) roundIdx = s.roundIdx;
    if (s.phase) phase = s.phase;
    if (s.targetMs != null) targetMs = s.targetMs;
    if (s.hideBeforeMs != null) hideBeforeMs = s.hideBeforeMs;
    const sessionTaps = { ...(s.taps || {}) };
    taps = preferInFlightClutchTap(sessionTaps, taps, localName, tapCommitInFlight);
    lastRound = s.lastRound ?? lastRound;
    takeScored = Boolean(s.roundScored);
  }

  /** Démarre le chrono local d'une nouvelle manche active + programme la clôture (cible + grâce). */
  function ensureRoundTiming() {
    const s = getClutchSession();
    if (phase === "active") {
      const key = `${roundIdx}:${s.roundStartAt || ""}`;
      if (key !== activeKey) {
        activeKey = key;
        localStart = null;
        countdownEndsAt = performance.now() + CLUTCH_PRECOUNT_MS;
        localWindowClosed = false;
        hostWaitElapsed = false;
        hostSilent = false;
        tapFailed = false;
        blindVibrated = false;
        revealRetry.stop();
        revealRetrying = false;
        nextRoundFailed = false;
        clearCopyTimer();
        clearGrace();
      }
    } else {
      clearGrace();
    }
  }

  function onGraceElapsed() {
    graceTimer = null;
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (phase !== "active") return;
    localWindowClosed = true;
    if (!mp) {
      void goToReveal();
      return;
    }
    // Multijoueur : le bouton est fermé pour tout le monde, mais le verdict attend
    // encore un peu les taps d'invités en retard. Le minuteur tourne aussi chez les
    // invités : l'un d'eux peut devenir hôte remplaçant entre-temps.
    if (hostWaitTimer) clearTimeout(hostWaitTimer);
    hostWaitTimer = setTimeout(onHostWaitElapsed, CLUTCH_HOST_EXTRA_WAIT_MS);
    // Si le verdict n'arrive toujours pas, on prévient l'invité que l'hôte ne
    // répond plus (le remplaçant n'est désigné qu'au bout de ~2 min).
    if (hostSilentTimer) clearTimeout(hostSilentTimer);
    hostSilentTimer = setTimeout(onHostSilent, CLUTCH_HOST_SILENT_AFTER_MS);
    render();
  }

  function onHostSilent() {
    hostSilentTimer = null;
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (phase !== "active") return;
    hostSilent = true;
    refreshActiveLive();
  }

  function onHostWaitElapsed() {
    hostWaitTimer = null;
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (phase !== "active") return;
    hostWaitElapsed = true;
    if (canActAsHost()) void goToReveal();
  }

  async function transitionToReveal() {
    if (takeScored || alreadyScoredThisRound()) return;
    if (mp && !canActAsHost()) return;
    if (revealInFlight) return;

    revealInFlight = true;
    // Points de soirée avant cette manche : remis si l'envoi échoue (sinon chaque
    // nouvel essai de la relance automatique les ajoutait encore).
    const eveningBefore = snapshotEveningScores();
    try {
      takeScored = true;
      const session = getClutchSession();
      const names = getClutchParticipantNames(session);
      const ranking = rankClutchResults(session.taps || {}, targetMs, names);
      let matchScores = session.matchScores || {};
      if (!mp || canActAsHost()) {
        lastAward = awardClutchRound(ranking);
        matchScores = applyMatchScoreDeltas(matchScores, lastAward.deltas || {});
      } else {
        lastAward = { ranking, deltas: {} };
      }
      const lastRoundData = { targetMs, ranking, deltas: lastAward.deltas || {} };
      await commitClutchPlay(
        {
          phase: "reveal",
          roundScored: true,
          taps: session.taps || {},
          roundEndsAt: null,
          matchScores,
          lastRound: lastRoundData,
        },
        { withEveningScores: mp && isLobbyHost() }
      );
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      if (!mp) {
        phase = "reveal";
        lastRound = lastRoundData;
        render();
      }
    } catch (err) {
      // Envoi raté : on autorise un nouvel essai (sinon bloqué sur « Temps écoulé »),
      // sans garder les points ajoutés pour cet essai.
      takeScored = false;
      restoreEveningScores(eveningBefore);
      throw err;
    } finally {
      revealInFlight = false;
    }
  }

  const revealRetry = createClutchRevealRetry({
    attempt: () => transitionToReveal(),
    shouldRetry: () =>
      mount.isMounted() &&
      mount.isCurrentMount() &&
      phase === "active" &&
      (!mp || canActAsHost()) &&
      !getClutchSession().roundScored,
    onStateChange: (failing) => {
      revealRetrying = failing;
      if (!mount.isMounted()) return;
      if (!mount.isCurrentMount()) return;
      if (phase === "active") render();
    },
  });

  /** Ne rejette jamais : en cas d'échec, relance automatique toutes les 3 s. */
  async function goToReveal() {
    await revealRetry.run();
  }

  function playerMeta(name) {
    const p = getLobbyParticipants().find((x) => x.name === name);
    return { color: p?.color || "#A78BFA", emoji: p?.emoji || "🎭" };
  }

  function sessionScores() {
    return getClutchSession().matchScores || {};
  }

  /** Phrase sous le bouton (rendu complet et maj légère pendant le chrono caché). */
  function activeStatusText(tapped = myTapMs() != null, counting = localStart == null) {
    return revealRetrying && (!mp || canActAsHost())
      ? CLUTCH_REVEAL_RETRY_LABEL
      : hostSilent && mp && !canActAsHost()
      ? CLUTCH_HOST_SILENT_LABEL
      : tapFailed && !tapped && !localWindowClosed
      ? CLUTCH_TAP_FAILED_LABEL
      : tapFailed && !tapped && localWindowClosed
      ? CLUTCH_TAP_FAILED_LATE_LABEL
      : localWindowClosed
      ? "Temps écoulé - en attente du verdict…"
      : counting
        ? "Prépare-toi… le chrono démarre !"
        : tapped
          ? mp
            ? allClutchTapsIn()
              ? "Tout le monde a tapé !"
              : "C'est noté ! En attente des autres…"
            : "C'est noté !"
          : "Tape pile au moment où le chrono atteint la cible 💥";
  }

  function activeHtml() {
    const tapped = myTapMs() != null;
    const counting = localStart == null;

    const targetLabel = formatClutchSeconds(targetMs);
    const elapsedNow = localStart != null ? performance.now() - localStart : 0;
    const hidden = !counting && elapsedNow >= hideClockAtMs();

    const clockText = counting
      ? String(Math.max(1, Math.ceil(((countdownEndsAt || performance.now()) - performance.now()) / 1000)))
      : hidden
        ? "👀"
        : formatClutchSecondsMs(Math.max(0, elapsedNow));
    const clockSub = counting
      ? "Mémorise la cible… 🎯"
      : hidden
        ? tapped
          ? "👀 Chrono caché - en attente…"
          : BLIND_LINES[0]
        : "Le chrono monte vers la cible";

    const status = activeStatusText(tapped, counting);

    const btnDisabled = tapped || localWindowClosed || counting || tapCommitInFlight;
    const btnClasses = [
      "clutch-tap",
      tapped ? "clutch-tap--tapped" : "",
      hidden && !tapped ? "clutch-tap--blind" : "",
    ]
      .filter(Boolean)
      .join(" ");

    return `
      <div class="card card--speed clutch-clock-card ${hidden ? "clutch-clock-card--blind" : ""}" style="text-align:center">
        <p class="label-upper label-upper--gold">🎯 Objectif : ${escapeHtml(targetLabel)}</p>
        <p id="clutch-clock" class="clutch-clock" style="font-variant-numeric:tabular-nums">${escapeHtml(clockText)}</p>
        <p class="hint" id="clutch-clock-sub">${escapeHtml(clockSub)}</p>
        <div class="clutch-tapped" id="clutch-tapped">${tappedChipsHtml(hidden)}</div>
      </div>
      <button type="button" id="clutch-target" class="${btnClasses}"
        ${btnDisabled ? "disabled" : ""}
        style="width:220px;height:220px;margin:24px auto;display:flex;align-items:center;justify-content:center;
          border-radius:50%;border:none;cursor:${btnDisabled ? "default" : "pointer"};
          color:#fff;
          background:${tapped ? "linear-gradient(145deg,#34D399,#60A5FA)" : "radial-gradient(circle at 50% 35%, #FF6B6B 0%, #FF3CAC 55%, #2B2D66 100%)"};
          box-shadow:0 12px 40px rgba(255,60,172,.35);opacity:${(localWindowClosed && !tapped) || counting ? ".5" : "1"}">
        ${tapped ? "✓ Tapé" : "TAP !"}
      </button>
      <p class="hint" id="clutch-status" style="text-align:center">${escapeHtml(status)}</p>`;
  }

  function revealHtml() {
    const ranking = lastRound?.ranking || rankClutchResults(taps, targetMs, getClutchParticipantNames());
    const host = !mp || canActAsHost();
    const deltas = lastRound?.deltas || {};

    const rows = ranking
      .map((entry, idx) => {
        const meta = playerMeta(entry.name);
        const medal = entry.tapped && idx < 3 ? ["🥇", "🥈", "🥉"][idx] : "";
        const pts = deltas[entry.name];
        const posHtml = medal
          ? medal
          : `<span class="clutch-rank__num">${idx + 1}</span>`;
        const detail = entry.tapped
          ? `tapé à <strong>${escapeHtml(formatClutchSecondsMs(entry.ms))}</strong> · écart ${escapeHtml(formatClutchGap(entry.ms, targetMs))}`
          : "pas tapé";
        return `
          <div class="clutch-rank__row ${entry.tapped ? "" : "clutch-rank__row--out"}">
            <span class="clutch-rank__pos">${posHtml}</span>
            <span class="clutch-rank__avatar" style="--clutch-chip:${escapeHtml(meta.color)}">${escapeHtml(meta.emoji)}</span>
            <span class="clutch-rank__body">
              <span class="clutch-rank__name" style="color:${escapeHtml(meta.color)}">${escapeHtml(entry.name)}</span>
              <span class="clutch-rank__detail">${detail}</span>
            </span>
            <span class="clutch-rank__pts ${pts ? "clutch-rank__pts--gain" : ""}">${pts ? `+${pts}` : "-"}</span>
          </div>`;
      })
      .join("");

    return `
      <h3 class="section-title">Verdict de la manche</h3>
      <p class="hint">🎯 La cible était <strong>${escapeHtml(formatClutchSeconds(targetMs))}</strong></p>
      <div class="clutch-rank">${rows}</div>
      <div class="reveal-mid-action">
      ${
        host
          ? `<button type="button" class="btn btn-primary btn--spaced" id="next-round">
              ${roundIdx < totalRounds - 1 ? "Manche suivante →" : "Voir les résultats →"}
            </button>${
              nextRoundFailed
                ? `<p class="hint">${escapeHtml(hostFailedLabel(CLUTCH_NEXT_ROUND_FAILED_LABEL))}</p>`
                : ""
            }${
              finishFailed
                ? `<p class="hint">${escapeHtml(hostFailedLabel(CLUTCH_FINISH_FAILED_LABEL))}</p>`
                : ""
            }`
          : `<p class="hint">En attente de l'hôte pour la suite…</p>`
      }
      </div>
      ${gameCumulativeScoresHtml({
        gameLabel: "Clutch",
        title: "Cumul des scores",
        scores: sessionScores(),
      })}`;
  }

  function render() {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    syncFromSession();
    ensureRoundTiming();
    stopClock();
    clearCopyTimer();

    let phaseHtml = "";
    if (phase === "active") phaseHtml = activeHtml();
    if (phase === "reveal") phaseHtml = revealHtml();

    app.innerHTML = pageShell({
      backTarget: "back",
      content: `
        <div class="game-header">
          <div class="dots">${Array.from({ length: totalRounds }, (_, i) =>
            `<span class="dot ${i === roundIdx ? "dot--active" : i < roundIdx ? "dot--done" : ""}"></span>`
          ).join("")}</div>
          <span class="muted">${roundIdx + 1}/${totalRounds}</span>
        </div>
        ${gamePlayTitleHtml("clutch-prep", { title: "CLUTCH" })}
        ${phaseHtml}
        ${gameExitBarHtml()}
      `,
    });

    bindNav(app);
    bindExitGame(app);

    if (phase === "active") {
      if (localStart == null) startCountdown();
      else startClock();
    }

    const onTap = () => {
      if (
        phase !== "active" ||
        localStart == null ||
        myTapMs() != null ||
        localWindowClosed ||
        tapCommitInFlight
      ) {
        return;
      }
      const tap = {
        ms: Math.round(performance.now() - localStart),
        at: Date.now(),
      };
      tapCommitInFlight = true;
      tapFailed = false;
      taps = { ...taps, [localName]: tap };
      vibrate(35);
      render();
      void commitClutchTap(tap)
        .then(() => {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          if (!mp) {
            void goToReveal();
            return;
          }
          if (allClutchTapsIn() && canActAsHost()) void goToReveal();
        })
        .catch(() => {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          // Session déjà rollback dans commitClutchTap ; rouvre la fenêtre de tap
          // seulement si le temps n'est pas écoulé.
          const ui = resolveClutchTapCommitFailureUi(localWindowClosed);
          tapCommitInFlight = ui.tapCommitInFlight;
          localWindowClosed = ui.localWindowClosed;
          // Prévenir le joueur : sans message, le bouton revenait à « TAP ! » sans explication.
          tapFailed = true;
        })
        .finally(() => {
          tapCommitInFlight = false;
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          syncFromSession();
          render();
        });
    };
    const tapBtn = app.querySelector("#clutch-target");
    // Tap compté dès que le doigt touche le bouton (pas au relâchement) : si le
    // bouton bouge pendant l'appui, le tap n'est plus perdu, et le temps est plus juste.
    tapBtn?.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      onTap();
    });
    // Clavier (Entrée / Espace) : click sans pointeur.
    tapBtn?.addEventListener("click", (e) => {
      if (e.detail === 0) onTap();
    });

    app.querySelector("#next-round")?.addEventListener("click", withClickLock(async () => {
      if (roundIdx < totalRounds - 1) {
        try {
          await startClutchRound(roundIdx + 1);
        } catch (e) {
          // Rien n'est parti : l'hôte reste sur le verdict, comme les invités.
          console.warn("REVEAL clutch manche suivante:", e);
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          noteHostActionError(e);
          nextRoundFailed = true;
          render();
          return;
        }
        nextRoundFailed = false;
        if (!mount.isMounted()) return;
        if (!mount.isCurrentMount()) return;
        syncFromSession();
        render();
      } else {
        recordClutchPlayed();
        const winner = (lastRound?.ranking || []).find((r) => r.tapped)?.name || "-";
        setLastGame({
          gameId: "clutch",
          title: "Clutch",
          summary: `${totalRounds} manches · dernier gagnant : ${winner}`,
          standings: serializeLastGameStandings(currentGameStandings("clutch")),
        });
        if (mp) {
          try {
            await completeGameSession({ gameId: "clutch", screen: "results", state: {} });
            ensurePostGameScreen("results", { from: "clutch", gameId: "clutch" });
          } catch (e) {
            // Fin de partie pas enregistrée : l'hôte reste sur le verdict (comme les
            // invités) et peut réessayer. Avant, il partait seul aux résultats.
            console.warn("REVEAL completeGameSession:", e);
            if (!mount.isMounted()) return;
            if (!mount.isCurrentMount()) return;
            noteHostActionError(e);
            finishFailed = true;
            render();
          }
        } else {
          if (!mount.isMounted()) return;
          if (!mount.isCurrentMount()) return;
          setLobbyWaiting();
          navigate("results", { navStack: ["home", "lobby", "game-select", "results"] });
        }
      }
    }));
  }

  let lastAckedActingHostToken = getActingHostUiRefreshToken();

  const unsub = onGameSessionChange((row) => {
    if (!mount.isMounted()) return;
    if (!mount.isCurrentMount()) return;
    if (stopGameSessionListenerOnPostGame(row, { cleanup: () => {
      revealRetry.stop();
      clearGrace();
      stopClock();
    } })) return;

    const prevPhase = phase;
    const prevKey = activeKey;
    const ahTokenNow = getActingHostUiRefreshToken();
    const actingHostUiRefresh = needsActingHostUiRefresh(
      lastAckedActingHostToken,
      ahTokenNow
    );
    syncFromSession();
    ensureRoundTiming();
    // Hôte (ou remplaçant désigné après la fin du délai) : verdict si tout le monde
    // a tapé ou si le délai est écoulé ici. Sinon l'hôte parti bloquait la manche.
    if (
      shouldHostRevealClutchRound({
        phase,
        canActAsHost: canActAsHost(),
        allTapsIn: allClutchTapsIn(),
        hostWaitElapsed,
      })
    ) {
      lastAckedActingHostToken = ahTokenNow;
      void goToReveal();
      return;
    }
    // Tap distant pendant la même manche active : maj légère (chips + compteur)
    // pour ne pas réinitialiser le chrono ni les animations.
    // ARCH-03 : ne pas skipper si l'acting host vient de basculer (boutons host).
    if (
      phase === "active" &&
      prevPhase === "active" &&
      activeKey === prevKey &&
      !actingHostUiRefresh
    ) {
      lastAckedActingHostToken = ahTokenNow;
      refreshActiveLive();
      return;
    }
    if (phase === "reveal" && prevPhase === "reveal" && !actingHostUiRefresh) {
      lastAckedActingHostToken = ahTokenNow;
      refreshGameScoresBox(app, {
        gameLabel: "Clutch",
        title: "Cumul des scores",
        scores: sessionScores(),
      });
      return;
    }
    arch03LiveLog("ARCH03-LIVE", "screen refresh requested/completed", {
      phase: "clutch-full-render",
      actingHostUiRefresh,
      token: ahTokenNow,
      canActAsHost: canActAsHost(),
    });
    render();
    lastAckedActingHostToken = ahTokenNow;
  });

  render();

  return () => {
    mount.dispose();
    revealRetry.stop();
    clearGrace();
    stopClock();
    clearCopyTimer();
    unsub();
  };
}
