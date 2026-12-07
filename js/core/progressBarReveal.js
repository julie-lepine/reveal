/**
 * Barres de résultats (.progress-fill) : elles se remplissent depuis 0 quand elles
 * apparaissent (révélation de chaque manche : HotTake, SpeedVote…).
 *
 * Les écrans de jeu se redessinent souvent (innerHTML à chaque sync multijoueur) :
 * une barre remplacée par une barre de même rang et même largeur ne rejoue rien ;
 * si la largeur a changé (vote arrivé), elle glisse de l'ancienne à la nouvelle.
 * Les barres qui gèrent déjà leur animation (Dilemma) portent data-bar-static.
 */

const BAR_SELECTOR = ".progress-fill:not([data-bar-static])";
export const BAR_REVEAL_MS = 800;
export const BAR_REVEAL_STEP_MS = 120;

function barsIn(node) {
  if (!(node instanceof Element)) return [];
  const list = node.matches?.(BAR_SELECTOR) ? [node] : [];
  return list.concat([...node.querySelectorAll(BAR_SELECTOR)]);
}

/** Position de la barre dans la page (rang parmi les barres) : son identité d'un rendu à l'autre. */
function barIndexIn(root, el) {
  return [...root.querySelectorAll(BAR_SELECTOR)].indexOf(el);
}

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Décide d'où part chaque barre ajoutée. Pur : testé sans DOM.
 * @param {{index:number,width:string}[]} added
 * @param {Map<number,string>} previousByIndex largeurs des barres retirées, par rang
 * @returns {{index:number,from:string,to:string}[]} barres à animer
 */
export function planBarReveal(added, previousByIndex) {
  return added
    .filter(({ index, width }) => previousByIndex.get(index) !== width)
    .map(({ index, width }) => ({
      index,
      from: previousByIndex.has(index) ? previousByIndex.get(index) : "0%",
      to: width,
    }));
}

function animate(el, from, to, order) {
  el.style.transition = "none";
  el.style.width = from;
  void el.offsetWidth; // fige le point de départ avant la transition
  const delay = from === "0%" ? order * BAR_REVEAL_STEP_MS : 0;
  el.style.transition = `width ${BAR_REVEAL_MS}ms cubic-bezier(.2,.9,.3,1) ${delay}ms`;
  el.style.width = to;
  el.addEventListener(
    "transitionend",
    () => {
      el.style.transition = "";
    },
    { once: true }
  );
}

let observer = null;

export function initProgressBarReveal(root) {
  if (!root || observer || typeof MutationObserver === "undefined") return;
  // Largeurs connues par rang, mises à jour à chaque lot de mutations.
  let known = new Map();
  const snapshot = () => {
    known = new Map(
      [...root.querySelectorAll(BAR_SELECTOR)].map((el, i) => [i, el.style.width || ""])
    );
  };
  observer = new MutationObserver((records) => {
    const added = [];
    for (const r of records) {
      r.addedNodes.forEach((n) => added.push(...barsIn(n)));
    }
    if (added.length && !reducedMotion()) {
      const entries = added
        .filter((el) => el.isConnected)
        .map((el) => ({ el, index: barIndexIn(root, el), width: el.style.width || "" }))
        .filter((e) => e.index >= 0 && e.width);
      const plan = planBarReveal(entries, known);
      let order = 0;
      for (const step of plan) {
        const entry = entries.find((e) => e.index === step.index);
        if (entry) animate(entry.el, step.from, step.to, order++);
      }
    }
    snapshot();
  });
  observer.observe(root, { childList: true, subtree: true });
  snapshot();
}
