// Dynamique des carcasses : elles TOMBENT, s'EMPILENT, et le robot peut les POUSSER.
// (Avant : rectangles figés. Un corps qui meurt en l'air restait suspendu : bug de gameplay.)
//
// Règles :
//  - Gravité : vers le bas, toujours (GAME_RULES.carcassFollowsPlayerGravity pour suivre le joueur).
//  - Collisions : une carcasse est arrêtée par le terrain et les autres carcasses, JAMAIS par le
//    robot (elle ne l'écrase pas, ne le coince pas ; voir layers.js).
//  - Poussée : horizontale seulement, à la vitesse du robot, en chaîne jusqu'à PUSH_CHAIN_MAX
//    carcasses, bloquée par le terrain. POIDS DE POUSSÉE : le poids total de la file poussée (carcasses et
//    robots en veille) ne dépasse jamais celui du robot qui pousse (chassis.js, pushWeight). Un cadavre de
//    BLINDÉ (4) n'est donc poussé que par un BLINDÉ vivant.
//  - Une carcasse posée sur une autre carcasse qu'on pousse n'est PAS emportée : elle tombe
//    quand son support glisse (effet "Jenga", lisible et déterministe).

import { dirOf } from "./sense.js";
import { LAYER } from "./layers.js";
import { collectSolids, sweepX, moveY, isGrounded } from "./physics.js";
import { GRAVITY_FALL, MAX_FALL_SPEED, PUSH_CHAIN_MAX, GAME_RULES, FALL_MARGIN, LOGICAL_H, SUB } from "./constants.js";
import { CHASSIS } from "./chassis.js";
import { tetherDx, tetherDy } from "./tether.js";
import { stepSwing } from "./swing.js";
import { frozenInTransit } from "./gates.js";

/** Carcasse retenue qui finit son arc : chute plafonnée normale (un PLANEUR mort ne plane plus). */
const CARCASS_SWING = Object.freeze({ maxFall: MAX_FALL_SPEED });

/**
 * Poids de poussée d'un corps (robot, robot en veille ou carcasse), CALCULÉ depuis son châssis : rien n'est stocké dans l'état.
 * @param {{chassis?:string}} body
 * @returns {number}
 */
export function pushWeightOf(body) {
  return (CHASSIS[body.chassis] || CHASSIS.RUNNER).pushWeight;
}

/**
 * Déplace `mover` (le robot ou une carcasse) de `dx` sur X, en poussant les carcasses
 * poussables qui le gênent (récursif, profondeur limitée).
 * @param {Object} state
 * @param {Object} level
 * @param {Object} mover Corps (x,y,w,h), modifié en place.
 * @param {number} layer LAYER.ROBOT ou LAYER.CARCASS (définit ce qui le bloque).
 * @param {number} dx Déplacement voulu (entier, 1/16 px).
 * @param {number} depth 0 pour le robot ; +1 à chaque carcasse de la chaîne.
 * @param {number} [maxChain] Nombre maximal de corps poussés de front (dépend du châssis du robot).
 * @param {number} [budget] Poids encore poussable dans la file (au départ : le poids de poussée de `mover`).
 * @returns {number} déplacement RÉEL effectué (même signe que dx, |.| <= |dx|).
 */
export function pushMoveX(state, level, mover, layer, dx, depth, maxChain = PUSH_CHAIN_MAX, budget = pushWeightOf(mover)) {
  if (dx === 0) return 0;
  const start = mover.x;
  const solids = collectSolids(level, state, layer, mover);
  for (let i = 0; i < 8; i++) {                // plafond de sécurité (boucle toujours finie)
    const remaining = dx - (mover.x - start);
    if (remaining === 0) break;
    const { allowed, blocker } = sweepX(mover, remaining, solids);
    mover.x += allowed;
    if (allowed === remaining) break;          // plus d'obstacle : terminé
    const isCarcass = blocker && state.carcasses.indexOf(blocker) >= 0;
    const isIdle = !!(blocker && state.others && state.others.indexOf(blocker) >= 0);   // robot en veille (robots multiples)
    // Une carcasse en cours de nettoyage (CLEANING) est immobilisée : le Nettoyeur la tient.
    // BOUCLES : un robot rejoué (champ `loop`) n'est jamais poussé : il bloque comme un mur. FIL : un robot suspendu (`hung`) ou qui se balance (`swing`) non plus.
    if (!(isCarcass || isIdle) || blocker.phase === "CLEANING" || blocker.loop || blocker.hung || blocker.swing || depth >= maxChain) break;
    const w = pushWeightOf(blocker);
    if (w > budget) break;                     // trop lourd pour ce qui reste de poids : bloqué
    // FIL : un robot en veille n'est pas poussé au-delà de son fil (arrêt net, comme contre un mur).
    // FIL (17/12/2026) : une carcasse qui a un fil (`tie`) non plus.
    const rest = (isIdle || (isCarcass && blocker.tie !== undefined)) && level.tether ? tetherDx(state, level, blocker, remaining - allowed, false) : remaining - allowed;
    if (rest === 0) break;
    const moved = pushMoveX(state, level, blocker, isIdle ? LAYER.ROBOT : LAYER.CARCASS, rest, depth + 1, maxChain, budget - w);
    // Un robot en veille poussé emporte ses passagers : c'est le portage (squad.js, stepCarry), qui mesure son déplacement.
    if (moved === 0) break;                    // la carcasse ne bouge pas : on est bloqué
  }
  return mover.x - start;
}

/**
 * Fait tomber les carcasses d'un tick. Ordre : de la plus basse à la plus haute (une pile
 * suit son pied dans le même tick), départage par id : résultat déterministe.
 * FIL : une carcasse RETENUE par son fil (`tie`, tether.js) ne tombe pas : elle finit son arc (stepSwing) puis reste figée.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} [events]
 */
export function stepCarcasses(state, level, events = []) {
  // GRAVITÉ (19/12/2026) : avec plusieurs robots (squad ou stations), les carcasses suivent la gravité du niveau ;
  // niveaux à un seul robot : inchangés (elles tombent toujours vers le bas, docs/ETUDE-GRAVITE-PORTAILS.md §9).
  // SENS PAR CORPS (21/12/2026) : chaque carcasse tombe dans SON sens (celui du robot mort, champ inv).
  const dirC = (c) => (GAME_RULES.carcassFollowsPlayerGravity || state.others ? dirOf(state, c) : 1);
  const order = state.carcasses.slice().sort((a, b) => {
    const ea = dirC(a) > 0 ? a.y + a.h : -a.y;
    const eb = dirC(b) > 0 ? b.y + b.h : -b.y;
    return eb - ea || a.id - b.id;
  });
  for (const c of order) {
    if (state.transit && frozenInTransit(state, c)) continue;         // portée par le robot dans un portail : figée (G4)
    if (c.tie !== undefined && (c.hung || c.swing)) { if (c.swing) stepSwing(state, level, c, CARCASS_SWING, events, true); continue; }
    c.vy = (c.vy || 0) + GRAVITY_FALL * dirC(c);   // une carcasse ne fait que tomber : gravité de descente, comme le robot
    if (c.vy > MAX_FALL_SPEED) c.vy = MAX_FALL_SPEED;
    if (c.vy < -MAX_FALL_SPEED) c.vy = -MAX_FALL_SPEED;
    const solids = collectSolids(level, state, LAYER.CARCASS, c);
    if (c.tie === undefined) { if (moveY(c, c.vy, solids)) c.vy = 0; continue; }
    // FIL : chute arrêtée net au bout du fil ; sans appui, la carcasse se BALANCE (puis elle sera figée : retenue)
    const dy = tetherDy(state, level, c, c.vy);
    if (moveY(c, dy, solids)) c.vy = 0;
    else if (dy !== c.vy) {
      c.vy = 0;
      if (!isGrounded(c, state.gravityDir, solids)) { c.swing = [0, 0]; c.vx = 0; events.push({ type: "carcassSwing", tick: state.tick, id: c.id, x: c.x, y: c.y }); }
    }
  }
}

/**
 * Une carcasse est-elle sortie du monde (poussée dans le vide) ?
 * @param {Object} c
 * @param {{width:number}} level
 * @returns {boolean}
 */
export function isCarcassOutOfBounds(c, level) {
  return (
    c.y > LOGICAL_H * SUB + FALL_MARGIN ||
    c.y + c.h < -FALL_MARGIN ||
    c.x + c.w < -FALL_MARGIN ||
    c.x > level.width + FALL_MARGIN
  );
}

/**
 * Retire immédiatement une carcasse et libère son slot de quota.
 * @param {Object} state
 * @param {Object} carcass
 * @param {string} reason QUOTA | PURGE | CLEANER | FALL | SPAWN_CLEARED | EXIT_CLEARED ...
 * @param {Object[]} events
 */
export function destroyCarcass(state, carcass, reason, events) {
  const i = state.carcasses.indexOf(carcass);
  if (i < 0) return;
  state.carcasses.splice(i, 1);
  events.push({
    type: "carcassDestroyed", tick: state.tick, id: carcass.id, reason, chassis: carcass.chassis,
    x: carcass.x, y: carcass.y, w: carcass.w, h: carcass.h,
  });
}

/**
 * Lance le fondu d'une carcasse. Elle reste SOLIDE pendant `ticks` ticks, puis est détruite.
 * Un robot debout dessus tombe à la fin du fondu, sans mourir.
 * @param {Object} state
 * @param {Object} carcass
 * @param {number} ticks
 * @param {string} reason
 * @param {Object[]} events
 * @returns {boolean} false si elle était déjà en fondu
 */
export function startDissolve(state, carcass, ticks, reason, events) {
  if (carcass.phase === "DISSOLVING") return false;
  carcass.phase = "DISSOLVING";
  carcass.phaseEndTick = state.tick + ticks;
  carcass.dissolveReason = reason;
  events.push({ type: "carcassDissolving", tick: state.tick, id: carcass.id, endTick: carcass.phaseEndTick, reason });
  return true;
}
