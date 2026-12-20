// Chronologie de l'animation d'un PORTAIL, côté entrée comme côté sortie. Fonctions pures (testées).
//
// Chaque pastille joue la même séquence sur `t` de 0 à 1 :
//   0 -> 0,30   les anneaux MONTENT du sol
//   0,30 -> 0,62 ils ENVELOPPENT le robot (moitié arrière derrière lui, moitié avant devant)
//   FLASH_AT     un FLASH lumineux : à l'entrée le robot DISPARAÎT, à la sortie il APPARAÎT
//   0,62 -> 1   les anneaux REDESCENDENT dans le sol
// Le transit complet = la séquence d'entrée (première moitié) puis celle de sortie (seconde moitié).

/** Hauteur des anneaux au repos (presque dans le sol). */
export const IDLE_LIFT = 0.1;
/** Instant (dans la séquence d'une pastille) où le flash est à son maximum. */
export const FLASH_AT = 0.46;
const smooth = (v) => { const c = Math.max(0, Math.min(1, v)); return c * c * (3 - 2 * c); };

/**
 * @param {number} t progression 0..1 dans la séquence de CETTE pastille
 * @param {boolean} entering vrai côté entrée (le robot s'efface), faux côté sortie (le robot apparaît)
 * @returns {{lift:number, flash:number, robotAlpha:number}} lift : 0 (rien) .. 1 (anneaux à fond) ; flash : 0..1 ; robotAlpha : opacité du robot
 */
export function portalPhase(t, entering) {
  let lift;
  if (t < 0.3) lift = IDLE_LIFT + (1 - IDLE_LIFT) * smooth(t / 0.3);
  else if (t < 0.62) lift = 1;
  else lift = IDLE_LIFT + (1 - IDLE_LIFT) * (1 - smooth((t - 0.62) / 0.38));
  const flash = Math.exp(-(((t - FLASH_AT) / 0.07) ** 2));
  const fade = 0.06;                                                  // juste avant / après le flash, le robot se « défait » un peu
  let robotAlpha;
  if (entering) robotAlpha = t < FLASH_AT - fade ? 1 : t < FLASH_AT ? 1 - ((t - (FLASH_AT - fade)) / fade) * 0.6 : 0;
  else robotAlpha = t < FLASH_AT ? 0 : t < FLASH_AT + fade ? 0.4 + ((t - FLASH_AT) / fade) * 0.6 : 1;
  return { lift, flash, robotAlpha };
}

/**
 * Où en est CHAQUE pastille d'un transit de portail de progression p (0..1) ?
 * @returns {{role:"in"|"out"|null, t:number}} role de la pastille `i` (in = entrée, out = sortie), t = progression dans sa séquence
 */
export function padRole(p, i, from, to) {
  if (i === from) return p < 0.5 ? { role: "in", t: p / 0.5 } : { role: null, t: 1 };
  if (i === to) return p >= 0.5 ? { role: "out", t: (p - 0.5) / 0.5 } : { role: null, t: 0 };
  return { role: null, t: 0 };
}

/** Hauteur visible du rayon d'un inverseur à chaque bout : celle du robot le plus haut (le BLINDÉ, 48 px). */
export const RAY_VISIBLE = 48;
/**
 * Le rayon n'est visible qu'au DÉPART (autour de la pastille) et à l'ARRIVÉE (autour de la surface), pas sur toute la distance.
 * @param {number} length longueur de la colonne (px), de la pastille à la surface
 * @returns {{from:number,to:number,kind:"start"|"end"|"full"}[]} fenêtres, en distance depuis la pastille ; une colonne courte reste d'un seul tenant
 */
export function rayWindows(length, vis = RAY_VISIBLE, gap = 24) {
  if (length <= 2 * vis + gap) return [{ from: 0, to: length, kind: "full" }];
  return [{ from: 0, to: vis, kind: "start" }, { from: length - vis, to: length, kind: "end" }];
}

