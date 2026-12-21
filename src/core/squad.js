// ROBOTS MULTIPLES (prototype) : plusieurs robots VIVANTS à la fois, un seul contrôlé.
//
// Choix d'architecture : `state.robot` reste LE robot contrôlé (tout le code existant continue de le lire tel quel) ;
// les robots en veille vivent dans `state.others`, un tableau qui n'existe QUE dans les niveaux à `squad`
// (sans lui, l'état et les hashes de référence sont identiques à l'historique).
//
// Pour appliquer aux robots en veille EXACTEMENT les règles du robot contrôlé (gravité, pointes, lasers, Warden, chute),
// on les « échange » un instant : le robot en veille prend la place de `state.robot`, le robot contrôlé prend la sienne
// dans `state.others`, on appelle la fonction habituelle, puis on remet tout en place. Aucune règle n'est dupliquée.
//
// Règles (décidées le 12/12/2026) :
//  - SWAP (touche E ou Tab) passe au robot vivant suivant ; le robot quitté reste où il est, en veille (il tombe, pèse sur
//    les plaques, sert de marche, meurt sur les dangers).
//  - Un robot en veille qui meurt laisse une carcasse comptée dans le quota, comme les autres.
//  - Le Warden tue au contact TOUT robot vivant ; son ciblage ne change pas (carcasses d'abord, puis le robot contrôlé).
//  - Victoire dès qu'un robot vivant est dans la porte. Réimpression seulement quand plus aucun robot n'est vivant.
//  - FIL (niveaux à `tether`) : SWAP choisit aussi un robot SUSPENDU (il faut le reprendre pour lui faire ⏻).
//  - PORTAGE avec INERTIE (13/12/2026) : un passager (robot ou carcasse) dont le centre est au-dessus de son support le suit, avec
//    une adhérence limitée : départ, arrêt, mur sont sûrs ; un demi-tour franc le fait glisser et tomber (voir stepCarry).

import { dirOf } from "./sense.js";
import { LAYER } from "./layers.js";
import { getChassis } from "./chassis.js";
import { stepRobot, isOutOfBounds, convertToCarcass, removeRobot } from "./robot.js";
import { pushMoveX } from "./carcasses.js";
import { checkHazards } from "./traps.js";
import { checkWardenKill } from "./cleaners.js";
import { GAME_RULES, ROBOT_W, ROBOT_H, CRUSH_MARGIN, CRUSH_TICKS, CARRY_GRIP, CARRY_SLIDE_BASE, CARRY_SLIDE_PER_WEIGHT } from "./constants.js";
import { liveRobots, loadBodies, loadOf, supportOf } from "./load.js";
import { pushWeightOf } from "./carcasses.js";
import { tetherDx } from "./tether.js";
import { frozenInTransit } from "./gates.js";

/**
 * Crée les robots en veille d'un niveau à `squad` (appelé une fois, après l'impression du premier robot).
 * Même forme d'objet qu'un robot imprimé ; la position désigne un corps COUREUR de référence (bas-centre aligné).
 * Numéros NÉGATIFS (-1, -2…) : ils ne consomment pas state.nextId, donc les numéros des carcasses ne changent pas
 * (retirer `others` de l'état redonne exactement l'état d'une partie à un seul robot).
 * @param {Object} state
 * @param {Object} level
 */
export function createSquad(state, level) {
  state.others = level.squad.map((b, k) => {
    const def = getChassis(b.chassis);
    return {
      id: -(k + 1), chassis: b.chassis,
      x: b.x + (ROBOT_W - def.w) / 2, y: state.gravityDir === -1 ? b.y : b.y + ROBOT_H - def.h, w: def.w, h: def.h,   // posé côté « sol » de la gravité
      vx: 0, vy: 0, onGround: false, coyoteTicks: 0, jumpBufferTicks: 0, prevJump: true, facing: 1, alive: true,
    };
  });
}

/**
 * Exécute `fn` avec le robot en veille n°i à la place de `state.robot` (et le robot contrôlé rangé dans `state.others`).
 * @param {Object} state
 * @param {number} i
 * @param {() => void} fn
 * @returns {boolean} true si ce robot est mort pendant `fn` (il est alors retiré de `state.others`)
 */
/**
 * Un robot EN VEILLE devient carcasse là où il est (portail : passager qui ne tient pas à l'arrivée, G4). Événement robotDied
 * marqué idle (compté par game.js comme les autres morts des robots en veille).
 * @param {Object} state
 * @param {Object} level
 * @param {Object} o robot de state.others
 * @param {string} cause
 * @param {Object[]} events
 */
export function idleToCarcass(state, level, o, cause, events) {
  const i = state.others.indexOf(o);
  if (i < 0) return;
  const n = events.length;
  asActive(state, i, () => convertToCarcass(state, cause, events, level));
  for (let k = n; k < events.length; k++) if (events[k].type === "robotDied") events[k].idle = true;
}

function asActive(state, i, fn) {
  const active = state.robot, rest = state.others, body = rest[i];
  state.others = active ? rest.map((o, k) => (k === i ? active : o)) : rest.filter((_, k) => k !== i);
  state.robot = body;
  fn();
  const died = state.robot === null;
  state.robot = active;
  state.others = rest;
  if (died) rest.splice(i, 1);
  return died;
}

/**
 * Passe au robot vivant suivant (SWAP). Sans robot en veille, ne fait rien.
 * @param {Object} state
 * @param {Object[]} events
 */
export function switchRobot(state, events) {
  if (!state.robot || !state.others.length) return;
  // BOUCLES : SWAP saute les robots rejoués (champ `loop`, absent hors des niveaux à `loops` : k = 0, comportement historique).
  const k = state.others.findIndex((o) => !o.loop);
  if (k < 0) return;
  const prev = state.robot;
  prev.vx = 0;
  const next = state.others[k];
  state.others = state.others.slice(k + 1).concat([prev], state.others.slice(0, k));
  state.robot = next;
  state.robot.prevJump = true;                     // garder SAUT enfoncé pendant le changement ne fait pas sauter le nouveau robot
  events.push({ type: "robotSwitched", tick: state.tick, from: prev.id, to: state.robot.id });
}

/** Centre de `r` au-dessus du dessus de `s` (bords compris ; calcul en double pour rester entier). */
const centered = (r, s) => 2 * r.x + r.w >= 2 * s.x && 2 * r.x + r.w <= 2 * (s.x + s.w);

/**
 * Frottement de glissement d'un passager (1/16 px/tick²) : K = BASE + PAR_POIDS × poids, réduit par la charge qu'il porte lui-même
 * (K × P / (P + C), au moins 1) : une pile haute glisse plus facilement.
 * @param {Object} state
 * @param {Object} body
 * @returns {number}
 */
export function slideOf(state, body) {
  const p = pushWeightOf(body), c = loadOf(state, body);
  return Math.max(1, Math.floor(((CARRY_SLIDE_BASE + CARRY_SLIDE_PER_WEIGHT * p) * p) / (p + c)));
}

/**
 * Déplace un corps (robot contrôlé, robot en veille ou carcasse) de `dx` avec les règles de poussée habituelles.
 * @returns {number} déplacement réel
 */
function moveBody(state, level, b, dx) {
  if (dx === 0) return 0;
  if (b.hung || b.swing) return 0;                       // FIL : un robot suspendu ou qui se balance n'est ni poussé ni porté
  const k = state.others.indexOf(b);
  // FIL : un robot porté (ou qui glisse) n'est pas emporté au-delà de son fil : il est retenu, son support glisse dessous.
  // FIL (17/12/2026) : une carcasse PORTÉE non plus (toute carcasse d'un niveau à fil garde le fil de sa station, champ `tie`).
  if (level.tether && (k >= 0 || b === state.robot || b.tie !== undefined)) dx = tetherDx(state, level, b, dx, false);
  if (dx === 0) return 0;
  const x = b.x;
  if (k >= 0) asActive(state, k, () => pushMoveX(state, level, state.robot, LAYER.ROBOT, dx, 0, getChassis(state.robot.chassis).pushChain));
  else if (b === state.robot) pushMoveX(state, level, b, LAYER.ROBOT, dx, 0, getChassis(b.chassis).pushChain);
  else pushMoveX(state, level, b, LAYER.CARCASS, dx, 0);
  return b.x - x;
}

/** Écrit la vitesse portée et le drapeau de glissement : champs ABSENTS quand ils sont nuls (état inchangé sans portage). */
function setCarry(b, cv, slip) {
  if (cv) b.cv = cv; else delete b.cv;
  if (slip) b.slip = true; else delete b.slip;
}

/**
 * PORTAGE, étape 1 (AVANT les mouvements du tick) : position de chaque corps, et couples (passager, support) dont le CENTRE du
 * passager est au-dessus du support. Un corps posé au bord (centre dehors) n'est pas porté : son support glisse dessous.
 * Triés du bas vers le haut (bas du support le plus grand d'abord, puis id).
 * @param {Object} state
 * @returns {{x0:Map, pairs:Object[][]}}
 */
export function carrySnapshot(state) {
  const bodies = loadBodies(state), x0 = new Map(), pairs = [];
  for (const b of bodies) {
    x0.set(b, b.x);
    if (b.phase === "CLEANING") continue;                // tenue par un Nettoyeur
    if (b.loop) continue;                                // BOUCLES : un robot rejoué n'est jamais porté (il est sur rail)
    const s = supportOf(bodies, b, dirOf(state, b));
    if (s && centered(b, s)) pairs.push([b, s]);
  }
  pairs.sort((p, q) => (edgeKey(state, p[1]) - edgeKey(state, q[1])) || p[0].id - q[0].id);
  return { x0, pairs };
}

/**
 * PORTAGE, étape 2 (APRÈS les mouvements) : INERTIE des passagers (robots et carcasses), du bas vers le haut.
 *  - Le passager doit suivre le déplacement réel de son support pendant ce tick (`target`).
 *  - ADHÉRENCE : si l'écart avec sa vitesse portée `cv` ne dépasse pas CARRY_GRIP, il suit exactement.
 *  - Sinon il GLISSE (drapeau `slip`) : `cv` rejoint `target` d'au plus K par tick (slideOf) ; l'adhérence revient à l'égalité.
 *  - Un corps qui n'est plus porté (centre sorti du support, ou en l'air) garde `cv` : en l'air il la garde, au sol elle diminue
 *    de K par tick. Champs `cv` et `slip` absents quand ils sont nuls.
 * @param {Object} state
 * @param {Object} level
 * @param {{x0:Map, pairs:Object[][]}} snap
 */
export function stepCarry(state, level, snap) {
  const alive = new Set(loadBodies(state)), carried = new Set();
  for (const [r, s] of snap.pairs) {
    if (!alive.has(r) || !alive.has(s)) continue;
    carried.add(r);
    const target = s.x - snap.x0.get(s);
    let cv = r.cv || 0, slip = !!r.slip;
    const d = target - cv;
    if (!slip && Math.abs(d) <= CARRY_GRIP) cv = target;
    else { cv += Math.sign(d) * Math.min(Math.abs(d), slideOf(state, r)); slip = cv !== target; }
    // Un corps PASSIF (robot en veille, carcasse) déjà poussé ce tick dans le même sens (ex. poussé avec son support) ne reçoit que le
    // complément ; le robot contrôlé, lui, a marché SUR son support : le portage s'ajoute à sa marche.
    const already = r === state.robot ? 0 : r.x - snap.x0.get(r);
    const extra = already !== 0 && Math.sign(cv - already) !== Math.sign(cv) ? 0 : cv - already;
    const moved = already + moveBody(state, level, r, extra);
    setCarry(r, moved, slip && moved === cv);              // bloqué (mur) : sa vitesse portée devient ce qu'il a fait
  }
  for (const b of alive) {
    if (!b.cv || carried.has(b)) continue;
    const grounded = state.carcasses.indexOf(b) >= 0 ? !b.vy : b.onGround;
    const moved = moveBody(state, level, b, b.cv);
    const k = slideOf(state, b), cv = moved !== b.cv ? 0 : grounded ? b.cv - Math.sign(b.cv) * Math.min(Math.abs(b.cv), k) : b.cv;
    setCarry(b, cv, grounded && cv !== 0);                 // il vacille tant qu'il glisse encore au sol
  }
}

/**
 * Un tick de physique des robots en veille : la même fonction que le robot contrôlé, sans aucune entrée (ils tombent, se posent).
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function stepIdleRobots(state, level, events) {
  for (let i = 0; i < state.others.length; i++) if (!state.others[i].loop && !frozenInTransit(state, state.others[i])) asActive(state, i, () => stepRobot(state, level, 0, events));   // rejoué : sur rail ; porté dans un portail : figé
}

/**
 * Dangers des robots en veille (pointes, lasers, Warden, chute hors du monde), avec les règles du robot contrôlé.
 * Les morts sont marquées `idle: true` dans l'événement robotDied.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function checkIdleRobots(state, level, events) {
  for (let i = 0; i < state.others.length; ) {
    if (frozenInTransit(state, state.others[i])) { i++; continue; }  // porté dans un portail : invulnérable (G4)
    const n = events.length;
    const died = asActive(state, i, () => {
      checkHazards(state, level, events);
      if (state.robot) checkWardenKill(state, level, events);
      if (state.robot && isOutOfBounds(state.robot, level)) {
        if (GAME_RULES.fallLeavesCarcass) convertToCarcass(state, "FALL", events, level);
        else removeRobot(state, "FALL", events);
      }
    });
    if (died) { for (let k = n; k < events.length; k++) if (events[k].type === "robotDied") events[k].idle = true; }
    else i++;
  }
}

/**
 * ÉCRASEMENT, un tick (après la physique, avant les dangers) :
 *  - les charges de TOUS les robots vivants sont calculées sur le même instantané ;
 *  - charge >= poids + CRUSH_MARGIN : le compteur `crush` du robot avance (champ présent seulement pendant la compression) ;
 *    sinon il disparaît (annonce annulée) ;
 *  - au bout de CRUSH_TICKS ticks, le robot meurt (cause "CRUSH") et laisse une carcasse NORMALE à sa place (quota, plaques,
 *    poussée) : sa charge se pose dessus. Morts du plus bas au plus haut (bas du corps le plus grand d'abord, puis id).
 * @param {Object} state
 * @param {Object[]} events
 * @param {Object} [level] niveau (FIL : la carcasse garde son fil)
 */
export function stepCrush(state, events, level = null) {
  // Charges sur l'instantané de TOUS les corps (une carcasse portée pèse et transmet) ; seuls les robots vivants peuvent être écrasés.
  const all = loadBodies(state), bodies = liveRobots(state), loads = bodies.map((b) => loadOf(state, b, all)), dead = [];
  bodies.forEach((b, k) => {
    if (b !== state.robot && frozenInTransit(state, b)) return;      // porté dans un portail : figé, invulnérable (G4)
    if (loads[k] >= pushWeightOf(b) + CRUSH_MARGIN) {
      b.crush = (b.crush || 0) + 1;
      if (b.crush >= CRUSH_TICKS) dead.push(b);
    } else if (b.crush !== undefined) delete b.crush;
  });
  dead.sort((a, b) => (edgeKey(state, a) - edgeKey(state, b)) || a.id - b.id);
  for (const b of dead) {
    if (b === state.robot) { convertToCarcass(state, "CRUSH", events, level); continue; }
    const n = events.length;
    asActive(state, state.others.indexOf(b), () => convertToCarcass(state, "CRUSH", events, level));
    for (let k = n; k < events.length; k++) if (events[k].type === "robotDied") events[k].idle = true;
  }
}

/** Ordre « le plus près de son sol d'abord », par corps (sens par corps) : pieds les plus bas, ou tête la plus haute à l'envers. */
function edgeKey(state, b) { return dirOf(state, b) > 0 ? -(b.y + b.h) : b.y; }
