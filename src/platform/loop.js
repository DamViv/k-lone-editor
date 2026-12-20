// Boucle de jeu à PAS FIXE (accumulateur).
// Le rendu tourne à la cadence de l'écran (60, 90, 120 Hz...) mais la simulation avance par
// ticks ENTIERS de 1/60 s : c'est ce qui garantit que le jeu est identique partout.

/** Durée d'un tick de simulation (ms). */
export const TICK_MS = 1000 / 60;

/**
 * Accumulateur : transforme des durées réelles en un nombre entier de ticks.
 * Garde-fou : un gros retard (onglet en arrière-plan, pause du debugger) est plafonné à
 * `maxDelta` ms, pour ne pas rejouer des centaines de ticks d'un coup ("spirale de la mort").
 * @param {{step:()=>void, tickMs?:number, maxDelta?:number}} opts
 */
export function createStepper({ step, tickMs = TICK_MS, maxDelta = 100 }) {
  let acc = 0;
  return {
    /**
     * @param {number} deltaMs Temps réel écoulé depuis la dernière image.
     * @returns {number} nombre de ticks exécutés
     */
    advance(deltaMs) {
      acc += Math.min(Math.max(deltaMs, 0), maxDelta);
      let n = 0;
      while (acc >= tickMs) { step(); acc -= tickMs; n++; }
      return n;
    },
    reset() { acc = 0; },
  };
}

/**
 * Lance la boucle d'animation. `raf` est injecté (window.requestAnimationFrame en vrai,
 * un faux en test).
 * @param {{step:()=>void, render:(nowMs:number)=>void, raf:(cb:(t:number)=>void)=>any, cancel?:(id:any)=>void}} opts
 * @returns {{stop():void, resetClock():void}}
 */
export function startLoop({ step, render, raf, cancel }) {
  const stepper = createStepper({ step });
  let last = null;
  let id = null;
  let running = true;
  function frame(t) {
    if (!running) return;
    if (last === null) last = t;
    stepper.advance(t - last);
    last = t;
    render(t);
    id = raf(frame);
  }
  id = raf(frame);
  return {
    stop() { running = false; if (cancel && id !== null) cancel(id); },
    /** À appeler au retour d'une pause : repart sans rattraper le temps perdu. */
    resetClock() { last = null; stepper.reset(); },
  };
}
