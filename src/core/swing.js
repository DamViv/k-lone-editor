// FIL V2b : BALANCEMENT d'un robot retenu par son fil (niveaux à `tether` seulement, docs/ETUDE-FIL.md, règles validées par
// l'utilisateur le 16/12/2026).
//
// Choix d'architecture :
//  - Une CHUTE arrêtée par le fil sans appui ne fige plus le robot d'un coup : il se BALANCE comme au bout d'une liane, puis il
//    est figé (champ `hung`, V1) quand il est au repos. Pendule amorti en ENTIERS (1/16 px), méthode de Verlet :
//      1. vitesse (vx, vy, champs existants du robot) + gravité normale (plafonnée à la chute maximale du corps) ;
//      2. si le fil réel (V2a, coins enroulés compris) serait trop long, le centre visé est RAMENÉ SUR LE CERCLE autour du
//         dernier point d'attache, de rayon Lmax − longueur fixe jusqu'à ce point ;
//      3. déplacement jusqu'au contact AXE PAR AXE (X puis Y), sans rien pousser (un robot ou une plateforme arrête comme un mur),
//         avec une dernière recherche entière sur chaque axe : le fil ne dépasse JAMAIS Lmax ;
//      4. nouvelle vitesse = déplacement réel × 15/16 (amorti), arrondie au plus proche.
//  - Champ d'état `swing: [ticks immobiles, ticks de balancement]` pendant le balancement seulement (absent sinon : hashes
//    inchangés sans fil). Repos = au plus SWING_REST_SUB par axe pendant SWING_REST_TICKS ticks → figé (`hung`, événement
//    robotHung). Garde-fou : figé au plus tard après SWING_MAX_TICKS ticks.
//  - Pendant le balancement et une fois figé, les touches sont SANS EFFET, sauf ⏻ (robot.js) ; SWAP et la sélection directe
//    restent possibles (game.js). Posé sur un appui (plateforme, tête d'un autre robot) : plus de balancement ni de suspension,
//    les touches reviennent.
//  - Un passager reste porté : il monte avec son porteur (liftRiders) et suit son déplacement horizontal (squad.js, stepCarry).
//  - CARCASSE RETENUE (17/12/2026, tether.js tieCarcass) : la carcasse d'un robot tué en plein balancement FINIT SON ARC avec la
//    MÊME fonction (mode `carcass`) : elle est arrêtée par ce qui arrête une carcasse (décor, autres carcasses ; robots vivants dans
//    les niveaux à plusieurs robots), ne touche ni `onGround` ni `facing`, et elle est FIGÉE (`hung`, événement carcassHung) au
//    repos ou au garde-fou : elle est alors RETENUE (elle ne retombe jamais). Si elle se POSE sur un appui pendant l'arc
//    (18/12/2026), elle redevient une carcasse au sol ordinaire qui garde son fil (événement carcassLanded), comme un robot qui
//    se pose retrouve ses touches : une carcasse figée posée au sol serait un bloc impossible à pousser. `vx` n'existe que pendant l'arc.

import { LAYER } from "./layers.js";
import { collectSolids, sweepX, moveY, isGrounded } from "./physics.js";
import { liftRiders, ridersOn } from "./load.js";
import { swingRoute, tetherDy, tetherLength } from "./tether.js";
import { GRAVITY_FALL, SWING_DAMP_NUM, SWING_DAMP_DEN, SWING_REST_SUB, SWING_REST_TICKS, SWING_MAX_TICKS } from "./constants.js";

/** Division entière arrondie vers zéro (le même résultat dans les deux sens : pas de dérive). */
const div = (a, b) => (a >= 0 ? Math.floor(a / b) : -Math.floor(-a / b));
/**
 * Vitesse amortie : déplacement × 15/16 arrondi AU PLUS PROCHE (égalité vers zéro), symétrique. Arrondi vers zéro, un pas de
 * 1/16 px donnerait une vitesse nulle : le robot ramperait de 1/16 px par tick sans jamais accélérer et serait figé loin sous le
 * côté du pivot (mesuré : 16 px avec un fil de 400 px). Une vitesse de ±1/16 px ne s'éteint plus : c'est le repos (au plus
 * SWING_REST_SUB par axe pendant SWING_REST_TICKS ticks) qui l'arrête.
 */
const damp = (d) => (d >= 0 ? 1 : -1) * Math.floor((Math.abs(d) * SWING_DAMP_NUM + (SWING_DAMP_DEN / 2 - 1)) / SWING_DAMP_DEN);

/** Pile au-dessus d'un corps (passagers, récursif) : elle monte avec lui, elle ne l'arrête pas. */
function tower(state, b) {
  const out = [];
  for (let i = -1; i < out.length; i++) for (const r of ridersOn(state, i < 0 ? b : out[i])) if (!out.includes(r)) out.push(r);
  return out;
}

/**
 * Plus grand pas entier (même signe que d, |pas| <= |d|) tel que la longueur du fil en ce point tienne dans Lmax ; la longueur
 * au départ tient (invariant) et la distance à un point fixe est convexe le long d'un segment : recherche dichotomique exacte.
 */
function fitStep(state, level, b, d, axisX, Lmax) {
  const at = (m) => { const r = swingRoute(state, level, b, axisX ? b.x + m : b.x, axisX ? b.y : b.y + m); return r.len <= Lmax; };
  if (d === 0 || at(d)) return d;
  const s = Math.sign(d);
  let lo = 0, hi = Math.abs(d);
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (at(s * m)) lo = m; else hi = m; }
  return s * lo;
}

/**
 * Le robot vient d'être retenu en tombant, sans appui : début du balancement (sa vitesse horizontale réelle est gardée).
 * @param {Object} robot
 * @param {number} movedX déplacement horizontal réel de ce tick
 * @param {Object[]} events
 * @param {number} tick
 */
export function startSwing(robot, movedX, events, tick) {
  robot.swing = [0, 0];
  robot.vx = movedX;
  robot.vy = 0;
  delete robot.cv; delete robot.slip;
  events.push({ type: "robotSwing", tick, id: robot.id, x: robot.x, y: robot.y });
}

/**
 * Le robot (figé ou en balancement) est-il posé sur un appui ? (décor, carcasse, autre robot ; gravité normale : niveaux à fil)
 * @param {Object} state
 * @param {Object} level
 * @param {Object} robot
 * @returns {boolean}
 */
export function swingLanded(state, level, robot) {
  return isGrounded(robot, state.gravityDir, collectSolids(level, state, LAYER.ROBOT));
}

/**
 * Un tick de balancement du robot `state.robot` (contrôlé, ou en veille simulé à sa place), ou d'une CARCASSE RETENUE qui finit
 * son arc (`carcass` vrai, appelé par stepCarcasses). Les touches sont ignorées.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} robot Robot, ou carcasse retenue.
 * @param {{maxFall:number}} def corps
 * @param {Object[]} events
 * @param {boolean} [carcass=false]
 */
export function stepSwing(state, level, robot, def, events, carcass = false) {
  const Lmax = tetherLength(state, level, robot), x0 = robot.x, y0 = robot.y;
  const route0 = swingRoute(state, level, robot, x0, y0);
  if (!route0) {                                                     // plus de fil (ne devrait pas arriver) : chute normale
    delete robot.swing;
    if (carcass) { delete robot.tie; delete robot.wrap; delete robot.vx; }
    return;
  }
  // 1. vitesse + gravité
  const g = state.gravityDir;                                  // signe de la gravité (1 = bas, -1 = haut)
  let vx = robot.vx, vy = robot.vy + GRAVITY_FALL * g;
  if (vy * g > def.maxFall) vy = g * def.maxFall;
  let tx = x0 + vx, ty = y0 + vy;
  // 2. ramené sur le cercle autour du dernier point d'attache
  const r = swingRoute(state, level, robot, tx, ty);
  if (r.len > Lmax) {
    const cx = tx + robot.w / 2, cy = ty + robot.h / 2, px = r.pivot.x, py = r.pivot.y;
    const d = r.len - r.fixed, rad = Math.max(0, Lmax - r.fixed);
    if (d > 0) { tx = px + div((cx - px) * rad, d) - robot.w / 2; ty = py + div((cy - py) * rad, d) - robot.h / 2; }
  }
  // 3. jusqu'au contact, axe par axe, sans pousser ; dernière recherche entière : jamais au-delà de Lmax
  const above = tower(state, robot);
  const solids = carcass ? collectSolids(level, state, LAYER.CARCASS, robot) : collectSolids(level, state, LAYER.ROBOT), walls = solids.filter((s) => !above.includes(s));
  let dx = sweepX(robot, tx - x0, solids).allowed;
  dx = fitStep(state, level, robot, dx, true, Lmax);
  robot.x = x0 + dx;
  const probe = { x: robot.x, y: y0, w: robot.w, h: robot.h };
  moveY(probe, ty - y0, walls);                                       // la pile au-dessus monte avec lui : elle ne l'arrête pas
  let dy = fitStep(state, level, robot, probe.y - y0, false, Lmax);
  if (dy * g < 0 && above.length) liftRiders(state, level, robot, dy);
  moveY(robot, dy, solids);                                           // un passager bloqué par le plafond arrête son porteur
  dy = robot.y - y0;
  // en descendant, la pile DESCEND AVEC LUI (sinon le passager tombe à part, décolle d'une fraction de pixel et n'est plus porté
  // pendant ce tick : mesuré, il prenait 12 px de retard sur l'arc et finissait au bord, son centre hors du porteur)
  if (dy * g > 0) for (const r of above.slice().sort((a, b) => (g > 0 ? b.y - a.y : a.y + a.h - (b.y + b.h)) || a.id - b.id)) {
    // FIL : un passager qui a un fil (carcasse retenue, ou robot vivant : 20/12/2026) ne descend pas au-delà de ce fil
    moveY(r, tetherDy(state, level, r, dy), collectSolids(level, state, state.carcasses.includes(r) ? LAYER.CARCASS : LAYER.ROBOT, r));
  }
  // 4. vitesse = déplacement réel, amorti
  robot.vx = damp(dx);
  robot.vy = damp(dy);
  if (carcass) {
    // CARCASSE : posée sur un appui = carcasse au sol ordinaire (garde son fil) ; figée au repos ou au garde-fou
    if (isGrounded(robot, g, solids)) {
      delete robot.swing; delete robot.vx;
      robot.vy = 0;
      events.push({ type: "carcassLanded", tick: state.tick, id: robot.id, x: robot.x, y: robot.y });
      return;
    }
    const still = Math.abs(dx) <= SWING_REST_SUB && Math.abs(dy) <= SWING_REST_SUB ? robot.swing[0] + 1 : 0, n = robot.swing[1] + 1;
    if (still >= SWING_REST_TICKS || n >= SWING_MAX_TICKS) {
      delete robot.swing; delete robot.vx;
      robot.hung = true;
      robot.vy = 0;
      events.push({ type: "carcassHung", tick: state.tick, id: robot.id, x: robot.x, y: robot.y, swingTicks: n });
      return;
    }
    robot.swing = [still, n];
    return;
  }
  if (dx) robot.facing = Math.sign(dx);
  // posé sur un appui : fin du balancement, les touches reviennent
  robot.onGround = isGrounded(robot, g, solids);
  if (robot.onGround) { delete robot.swing; robot.vx = 0; robot.vy = 0; events.push({ type: "swingLanded", tick: state.tick, id: robot.id }); return; }
  const still = Math.abs(dx) <= SWING_REST_SUB && Math.abs(dy) <= SWING_REST_SUB ? robot.swing[0] + 1 : 0, n = robot.swing[1] + 1;
  if (still >= SWING_REST_TICKS || n >= SWING_MAX_TICKS) {
    delete robot.swing;
    robot.hung = true;
    robot.vx = 0; robot.vy = 0;
    events.push({ type: "robotHung", tick: state.tick, id: robot.id, x: robot.x, y: robot.y, swingTicks: n });
    return;
  }
  robot.swing = [still, n];
}
