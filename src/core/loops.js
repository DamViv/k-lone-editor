// BOUCLES REC / REPLAY (niveaux qui déclarent `loops`, docs/ETUDE-BOUCLES.md §8 et §10).
//
// Un robot ENREGISTRE ses positions (REC), puis les REJOUE en aller-retour pendant que le joueur contrôle un autre robot.
// Choix d'architecture (mesuré dans l'étude) : on rejoue des POSITIONS, pas des entrées. Les entrées rejouées à l'envers ne
// ramènent pas au départ (un saut à rebours n'est pas une chute) et dérivent dès qu'il y a du relief.
//
// Règles :
//  - REC (front montant) sur le robot contrôlé : début de l'enregistrement (refusé s'il n'y a aucun autre robot libre à reprendre ;
//    depuis le 22/12/2026 un niveau à UN robot peut déclarer `loops` : REC y est toujours refusé, choix de l'utilisateur).
//    REC à nouveau, ou la durée maximale (`loops.maxTicks`) atteinte : la boucle part, le contrôle passe au robot suivant
//    NON rejoué. Moins de LOOP_MIN_TICKS ticks enregistrés : annulé. Changer de robot ou mourir pendant l'enregistrement : annulé.
//  - Pendant l'enregistrement, un arrêt d'UN tick est inséré à chaque changement de sens horizontal (un passager ne glisse pas).
//  - Rejeu : aller-retour sur les positions, LOOP_PAUSE_TICKS ticks d'arrêt à chaque bout. Pas-à-pas BLOQUANT : si le prochain pas
//    touche un solide (décor, porte fermée, carcasse, robot), le robot attend sur place. Il ne pousse pas et n'est pas poussé
//    (carcasses.js), il n'est pas porté (squad.js), la gravité ne s'applique pas à lui (il est « sur rail »).
//    Il porte ses passagers (le portage mesure son déplacement), les dangers, les portes qui se ferment et l'écrasement
//    s'appliquent comme à tout robot.
//  - FIL (22/12/2026) : permis. Le robot rejoué refait des positions qui tenaient dans son fil (son fil s'enroule et se déroule
//    comme pendant l'enregistrement) ; REC est refusé à un robot suspendu ou qui se balance, et une boucle finie suspendue est annulée.
//  - Prendre un robot rejoué (sélection directe, ou mort du joueur quand il ne reste que des robots rejoués) arrête sa boucle.
//
// État (sérialisable, ABSENT hors des niveaux à `loops`) : state.prevRec (front montant de REC), state.rec pendant
// l'enregistrement { id, t, p: [x0, y0, x1, y1, …] }, robot.loop sur un robot rejoué { p, i, d, w }.

import { LAYER } from "./layers.js";
import { collectSolids, rectsOverlap } from "./physics.js";
import { liftRiders } from "./load.js";
import { LOOP_MIN_TICKS, LOOP_PAUSE_TICKS } from "./constants.js";

/**
 * Existe-t-il un robot vivant NON rejoué, autre que `except`, à qui laisser la main ?
 * @param {Object} state
 * @param {Object} except
 * @returns {boolean}
 */
const freeRobot = (state, except) => (state.others || []).some((o) => o !== except && !o.loop);   // (un seul robot : aucun, REC refusé)

/**
 * Front montant de REC : commence l'enregistrement du robot contrôlé, ou le termine (la boucle part).
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function pressRec(state, level, events) {
  const r = state.robot;
  if (!r || state.transit) return;
  if (state.rec) { finishRec(state, level, events); return; }
  // FIL (22/12/2026) : un robot SUSPENDU ou qui se BALANCE au bout de son fil ne s'enregistre pas (il n'est pas maître de sa position)
  if (!freeRobot(state, r) || r.hung || r.swing) { events.push({ type: "recDenied", tick: state.tick, id: r.id }); return; }
  state.rec = { id: r.id, t: 0, p: [r.x, r.y] };
  events.push({ type: "recStarted", tick: state.tick, id: r.id, max: level.loops.maxTicks });
}

/**
 * Annule l'enregistrement en cours (robot changé ou mort, trop court, plus personne à qui laisser la main).
 * @param {Object} state
 * @param {Object[]} events
 * @param {string} reason
 */
export function cancelRec(state, events, reason) {
  if (!state.rec) return;
  events.push({ type: "recCanceled", tick: state.tick, id: state.rec.id, reason });
  delete state.rec;
}

/**
 * Fin de l'enregistrement : le robot contrôlé part en boucle (il est au dernier point), le contrôle passe au robot suivant
 * NON rejoué (même rotation que SWAP).
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
function finishRec(state, level, events) {
  const rec = state.rec, r = state.robot;
  if (rec.t < LOOP_MIN_TICKS) { cancelRec(state, events, "SHORT"); return; }
  if (!freeRobot(state, r)) { cancelRec(state, events, "ALONE"); return; }
  if (r.hung || r.swing) { cancelRec(state, events, "HUNG"); return; }      // FIL : suspendu pendant l'enregistrement : pas de boucle
  delete state.rec;
  r.vx = 0; r.vy = 0;
  r.loop = { p: rec.p, i: (rec.p.length >> 1) - 1, d: -1, w: LOOP_PAUSE_TICKS };   // il vient d'arriver au bout : pause, puis retour
  const k = state.others.findIndex((o) => !o.loop);
  state.robot = state.others[k];
  state.others = state.others.slice(k + 1).concat([r], state.others.slice(0, k));
  state.robot.prevJump = true;                     // garder SAUT enfoncé ne fait pas sauter le robot repris
  events.push({ type: "loopStarted", tick: state.tick, id: r.id, ticks: rec.t });
  events.push({ type: "robotSwitched", tick: state.tick, from: r.id, to: state.robot.id });
}

/**
 * Fin de tick, robot vivant : ajoute sa position à l'enregistrement (avec l'arrêt d'un tick à chaque changement de sens), et
 * lance la boucle quand la durée maximale est atteinte. Robot changé : enregistrement annulé.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function recordStep(state, level, events) {
  const rec = state.rec, r = state.robot;
  if (!r || r.id !== rec.id) { cancelRec(state, events, "SWITCH"); return; }
  const p = rec.p, n = p.length;
  const dx = r.x - p[n - 2], before = n >= 4 ? p[n - 2] - p[n - 4] : 0;
  if (dx !== 0 && before !== 0 && Math.sign(dx) !== Math.sign(before)) p.push(p[n - 2], p[n - 1]);   // demi-tour : un tick d'arrêt
  p.push(r.x, r.y);
  rec.t++;
  if (rec.t >= level.loops.maxTicks) finishRec(state, level, events);
}

/**
 * Un pas de rejeu pour un robot en boucle : pause aux bouts, sinon le point suivant du trajet SI tout le pas est libre.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} r robot rejoué (dans state.others)
 * @param {Object[]} events
 */
function stepLoop(state, level, r, events) {
  const lp = r.loop, n = lp.p.length >> 1;
  if (lp.w > 0) { lp.w--; return; }
  const j = lp.i + lp.d, tx = lp.p[2 * j], ty = lp.p[2 * j + 1], dx = tx - r.x, dy = ty - r.y;
  if (dy * state.gravityDir < 0) liftRiders(state, level, r, dy);                       // il monte : ses passagers d'abord (comme un saut)
  // Pas BLOQUANT : le rectangle balayé (départ ∪ arrivée) ne doit toucher aucun solide qui ne le touchait pas déjà.
  const sweep = { x: Math.min(r.x, tx), y: Math.min(r.y, ty), w: r.w + Math.abs(dx), h: r.h + Math.abs(dy) };
  const solids = collectSolids(level, state, LAYER.ROBOT, r);
  if (state.robot) solids.push(state.robot);                          // le robot contrôlé n'est pas dans la liste des robots en veille
  for (const s of solids) if (rectsOverlap(sweep, s) && !rectsOverlap(r, s)) { events.push({ type: "loopBlocked", tick: state.tick, id: r.id }); return; }
  r.x = tx; r.y = ty; lp.i = j;
  if (dx) r.facing = Math.sign(dx);
  if (j === 0 || j === n - 1) { lp.d = -lp.d; lp.w = LOOP_PAUSE_TICKS; }
}

/**
 * Un tick de rejeu pour tous les robots en boucle (ordre de state.others : déterministe). À appeler entre carrySnapshot et
 * stepCarry : leurs passagers suivent leur déplacement réel.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function stepLoops(state, level, events) {
  for (const r of state.others || []) if (r.loop) stepLoop(state, level, r, events);
}

/**
 * Arrête la boucle d'un robot qu'on reprend en main : il redevient un robot normal, là où il est.
 * @param {Object} state
 * @param {Object} r
 * @param {Object[]} events
 */
export function stopLoop(state, r, events) {
  if (!r || !r.loop) return;
  delete r.loop;
  r.vx = 0; r.vy = 0;
  events.push({ type: "loopStopped", tick: state.tick, id: r.id });
}
