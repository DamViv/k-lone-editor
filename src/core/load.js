// CHARGE d'un robot (robots multiples, règles du 13/12/2026) : calcul PUR, rien n'est stocké dans l'état.
//
//  - La charge d'un robot = somme des poids (pushWeight : ASPIRATEUR 1, PLANEUR 2, COUREUR 3, BLINDÉ 4) des corps posés sur sa tête,
//    passagers des passagers compris.
//  - CARCASSES (décision du 13/12/2026, remplace « ne comptent pas ») : une carcasse posée sur un robot suit les mêmes règles qu'un
//    robot : elle pèse son poids et TRANSMET la charge de ce qu'elle porte (robot ← carcasse ← robot : tout compte). Une carcasse
//    n'est en revanche JAMAIS écrasée (seuls les robots vivants le sont, voir squad.js).
//  - Un robot posé sur deux robots à la fois ne pèse que sur UN : celui qu'il recouvre le plus ; à égalité, le plus petit numéro (id).
//    Les ids sont uniques et ne dépendent pas de l'ordre interne (state.robot / state.others, échangés pendant la simulation) : le
//    résultat est le même quel que soit le robot contrôlé.
//
// Sans robots multiples (pas de state.others), il n'y a qu'un robot vivant : sa charge vaut toujours 0.

import { dirOf } from "./sense.js";
import { pushWeightOf } from "./carcasses.js";
import { LOAD_SQRT_1024, MAX_FALL_SPEED } from "./constants.js";
import { LAYER } from "./layers.js";
import { collectSolids, moveY } from "./physics.js";
import { tetherDy } from "./tether.js";

/**
 * Robots vivants du niveau (contrôlé et en veille), triés par id (ordre canonique).
 * @param {Object} state
 * @returns {Object[]}
 */
export function liveRobots(state) {
  const out = state.others ? state.others.slice() : [];
  if (state.robot) out.push(state.robot);
  return out.sort((a, b) => a.id - b.id);
}

/**
 * Corps qui peuvent porter ou être portés : robots vivants ET carcasses, triés par id (ordre canonique ; les ids sont uniques :
 * robots en veille négatifs, robot imprimé et carcasses tirés de state.nextId).
 * @param {Object} state
 * @returns {Object[]}
 */
export function loadBodies(state) {
  return liveRobots(state).concat(state.carcasses || []).sort((a, b) => a.id - b.id);
}

/** Recouvrement horizontal (1/16 px) de deux corps. */
const overlapX = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);

/**
 * Le corps (robot vivant ou carcasse) sur lequel `rider` est posé (bas de `rider` collé au haut du support, recouvrement horizontal > 0), ou null.
 * @param {Object[]} bodies loadBodies(state)
 * @param {Object} rider
 * @returns {Object|null}
 */
export function supportOf(bodies, rider, dir = 1) {
  let best = null, bestOv = 0;
  for (const b of bodies) {
    if (b === rider || (dir > 0 ? rider.y + rider.h !== b.y : rider.y !== b.y + b.h)) continue;   // gravité inversée : appui AU-DESSUS
    if (!b.inv !== !rider.inv) continue;                   // SENS PAR CORPS : deux corps de sens opposés ne se portent jamais
    const ov = overlapX(rider, b);
    if (ov > bestOv) { best = b; bestOv = ov; }           // bodies est trié par id : à égalité, le premier (plus petit id) reste
  }
  return best;
}

/**
 * Passagers DIRECTS de `body` (robots vivants ou carcasses dont il est le support), triés par id.
 * @param {Object} state
 * @param {Object} body
 * @param {Object[]} [bodies]
 * @returns {Object[]}
 */
export function ridersOn(state, body, bodies = loadBodies(state)) {
  // FIL : une carcasse RETENUE (figée ou qui se balance au bout de son fil) tient par son fil : elle ne pèse sur rien et n'est ni
  // portée ni soulevée. Une carcasse posée qui a un fil (`tie` seul) reste un passager ordinaire.
  return bodies.filter((r) => r !== body && !(r.tie !== undefined && (r.hung || r.swing)) && supportOf(bodies, r, dirOf(state, r)) === body);
}

/**
 * Charge de `body` : somme des poids des corps (robots vivants et carcasses) empilés sur lui (récursif).
 * @param {Object} state
 * @param {Object} body
 * @param {Object[]} [bodies]
 * @returns {number}
 */
export function loadOf(state, body, bodies = loadBodies(state)) {
  if (!state.others) return 0;                             // un seul robot vivant : jamais de charge
  let sum = 0;
  for (const r of ridersOn(state, body, bodies)) sum += pushWeightOf(r) + loadOf(state, r, bodies);
  return sum;
}

/**
 * Capacités de vol d'un robot chargé : vitesse de saut, vitesse de coupure du saut variable, chute plafonnée (plané).
 *  - Saut : HAUTEUR × max(0, P − C) / P, par la table de racines (LOAD_SQRT_1024).
 *  - Plané (PLANEUR, chute plafonnée sous MAX_FALL_SPEED) : PORTÉE × max(0, P − C) / P. La portée (avance par pixel de descente)
 *    vaut course / chute plafonnée : la chute plafonnée est donc DIVISÉE par le facteur, arrondie au-dessus, sans dépasser la
 *    chute normale ; facteur nul : plus de plané.
 * Sans charge, rend exactement les valeurs du châssis.
 * @param {{jump:number, maxFall:number, pushWeight:number}} def Châssis.
 * @param {number} load Charge.
 * @param {number} cut Vitesse de coupure de base (JUMP_CUT_SPEED).
 * @returns {{jump:number, cut:number, maxFall:number}}
 */
export function loadedFlight(def, load, cut) {
  if (load <= 0) return { jump: def.jump, cut, maxFall: def.maxFall };
  const p = def.pushWeight, k = load >= p ? 0 : LOAD_SQRT_1024[p][load], rest = Math.max(0, p - load);
  const maxFall = def.maxFall >= MAX_FALL_SPEED ? def.maxFall : rest === 0 ? MAX_FALL_SPEED : Math.min(MAX_FALL_SPEED, Math.ceil((def.maxFall * p) / rest));
  return { jump: Math.floor((def.jump * k) / 1024), cut: Math.floor((cut * k) / 1024), maxFall };
}

/**
 * Tous les corps (robots vivants et carcasses) portés par `body`, directement ou par d'autres passagers (chacun une seule fois).
 * @param {Object} state
 * @param {Object} body
 * @returns {Object[]}
 */
export function riderTower(state, body) {
  const bodies = loadBodies(state), tower = [];
  const walk = (b) => { for (const r of ridersOn(state, b, bodies)) if (!tower.includes(r)) { tower.push(r); walk(r); } };
  walk(body);
  return tower;
}

/**
 * Le corps est-il une carcasse ? (déclaration de fonction : load.js et carcasses.js s'importent l'un l'autre, une `const` ne serait
 * pas encore définie au chargement)
 * @param {Object} state
 * @param {Object} b
 * @returns {boolean}
 */
export function isCarcass(state, b) { return state.carcasses.indexOf(b) >= 0; }

/**
 * LEVÉE : quand un porteur monte de `dy` (négatif), la pile de ses passagers monte avec lui, du plus haut au plus bas.
 * Chacun est arrêté par le décor et les carcasses (un passager qui touche le plafond s'arrête ; le porteur, qui le voit comme
 * solide, s'arrêtera sous lui). Le porteur occupe state.robot pendant son pas : il ne gêne pas ses passagers.
 * Une carcasse portée monte aussi : elle ne bloque plus le saut comme un plafond.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} carrier
 * @param {number} dy
 */
export function liftRiders(state, level, carrier, dy) {
  const tower = riderTower(state, carrier);
  tower.sort((a, b) => (dirOf(state, carrier) > 0 ? a.y - b.y : b.y + b.h - (a.y + a.h)) || a.id - b.id);   // le plus loin du support d'abord
  // FIL : une carcasse soulevée ne monte pas au-delà de son fil (arrêt net ; le porteur s'arrêtera sous elle)
  for (const r of tower) moveY(r, r.tie !== undefined ? tetherDy(state, level, r, dy) : dy, collectSolids(level, state, isCarcass(state, r) ? LAYER.CARCASS : LAYER.ROBOT, r));
}
