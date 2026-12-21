// Robot : déplacement, saut (coyote time + jump buffer), gravité, mort -> carcasse.
// Pur (aucun DOM, aucun temps réel, aucun hasard). Opère sur state.robot en place.
//
// Répartition des rôles :
//  - robot.js : ce qui arrive AU robot (mouvement, création de la carcasse à sa mort).
//  - game.js (Phase 4) : ce qui arrive AUTOUR (quota de carcasses, compteur, réimpression, victoire).

import { INPUT } from "./input.js";
import { LAYER } from "./layers.js";
import { collectSolids, moveY, isGrounded } from "./physics.js";
import { pushMoveX } from "./carcasses.js";
import { getChassis } from "./chassis.js";
import { loadOf, loadedFlight, liftRiders } from "./load.js";
import { tetherDx, tetherDy, tieCarcass } from "./tether.js";
import { dirOf } from "./sense.js";
import { startSwing, stepSwing, swingLanded } from "./swing.js";
import {
  GRAVITY, GRAVITY_FALL, JUMP_CUT_SPEED, MAX_FALL_SPEED, COYOTE_TICKS, JUMP_BUFFER_TICKS, FALL_MARGIN,
  LOGICAL_H, SUB, WARDEN_CARCASS_IMMUNITY_TICKS, ROBOT_W, ROBOT_H,
} from "./constants.js";

/**
 * Crée un robot vivant au point d'apparition du niveau et le place dans l'état.
 * `prevJump` démarre à true : si le joueur garde le doigt sur SAUT pendant la
 * réimpression, il n'y a pas de saut automatique ; il doit relâcher puis rappuyer.
 * @param {Object} state
 * @param {{spawn:{x:number,y:number}}} level
 * @param {string} [chassisKey="RUNNER"]
 * @returns {Object} le robot créé
 */
export function spawnRobot(state, level, chassisKey = state.nextChassis || "RUNNER") {
  const def = getChassis(chassisKey);
  state.robot = {
    id: state.nextId++,
    chassis: chassisKey,
    // Le point d'apparition désigne un corps de référence (taille COUREUR) : on aligne le BAS-CENTRE,
    // donc un corps plus grand (BLINDÉ) apparaît bien posé au sol et non enfoncé dedans.
    x: (state.spawn || level.spawn).x + (ROBOT_W - def.w) / 2,
    // gravité normale : posé sur le sol (bas aligné) ; gravité INVERSÉE (imprimante au plafond) : suspendu (haut aligné)
    y: state.gravityDir === -1 ? (state.spawn || level.spawn).y : (state.spawn || level.spawn).y + ROBOT_H - def.h, w: def.w, h: def.h,
    vx: 0, vy: 0,
    onGround: false,
    coyoteTicks: 0,
    jumpBufferTicks: 0,
    prevJump: true,
    facing: 1,
    alive: true,
  };
  return state.robot;
}

/**
 * Avance le robot d'un tick selon les entrées.
 * Ordre : suicide -> course -> saut (buffer + coyote) -> physique -> sol.
 * @param {Object} state
 * @param {Object} level
 * @param {number} input Masque de bits INPUT.
 * @param {Object[]} events Tableau où pousser les événements (pour render/audio).
 */
export function stepRobot(state, level, input, events) {
  const robot = state.robot;
  if (!robot) return;

  // 1. Autodestruction : prioritaire sur tout le reste.
  if (input & INPUT.SUICIDE) {
    convertToCarcass(state, "SELF", events, level);
    return;
  }
  // FIL : un robot SUSPENDU est figé ; seul ⏻ (juste au-dessus) le libère, ou un APPUI qui arrive sous lui (V2b : les touches
  // reviennent). Champ absent sans fil.
  if (robot.hung) {
    if (!swingLanded(state, level, robot)) { robot.vx = 0; robot.vy = 0; return; }
    delete robot.hung;
    robot.onGround = true;
  }

  const def = getChassis(robot.chassis);
  // FIL V2b : BALANCEMENT (swing.js) : les touches sont sans effet (⏻ est traité plus haut).
  if (robot.swing) { stepSwing(state, level, robot, def, events); return; }
  // ROBOTS MULTIPLES : un robot CHARGÉ saute moins haut et plane moins loin (load.js). Sans state.others : valeurs du châssis.
  const fly = state.others ? loadedFlight(def, loadOf(state, robot), JUMP_CUT_SPEED) : null;
  const jumpV = fly ? fly.jump : def.jump, cutV = fly ? fly.cut : JUMP_CUT_SPEED, maxFall = fly ? fly.maxFall : def.maxFall;

  // 2. Course horizontale (vitesse instantanée).
  const dirX = ((input & INPUT.RIGHT) ? 1 : 0) - ((input & INPUT.LEFT) ? 1 : 0);
  robot.vx = dirX * def.speed;
  if (dirX !== 0) robot.facing = dirX;

  // 3. Saut. Le "buffer" mémorise un appui (front montant) pendant JUMP_BUFFER_TICKS ticks.
  const jumpHeld = (input & INPUT.JUMP) !== 0;
  if (jumpHeld && !robot.prevJump) robot.jumpBufferTicks = JUMP_BUFFER_TICKS;
  // Saut variable : relâcher le bouton PENDANT LA MONTÉE coupe l'élan (une seule fois, au relâchement).
  // On réutilise prevJump : aucun nouveau champ d'état.
  if (!jumpHeld && robot.prevJump && robot.vy * dirOf(state, robot) < -cutV) {
    robot.vy = -dirOf(state, robot) * cutV;
  }
  robot.prevJump = jumpHeld;

  // Le "coyote time" autorise le saut un court instant après avoir quitté un bord.
  const canJump = robot.onGround || robot.coyoteTicks > 0;
  if (robot.jumpBufferTicks > 0 && canJump && jumpV > 0) {             // charge trop lourde (vitesse 0) : pas de saut
    // "Haut" = à l'opposé de la gravité : le saut s'adapte tout seul à la gravité inversée.
    robot.vy = -dirOf(state, robot) * jumpV;
    robot.jumpBufferTicks = 0;
    robot.coyoteTicks = 0;   // pas de double saut
    robot.onGround = false;
    events.push({ type: "jump", tick: state.tick, x: robot.x, y: robot.y });
  } else if (robot.jumpBufferTicks > 0) {
    robot.jumpBufferTicks--;
  }
  if (robot.onGround) robot.coyoteTicks = COYOTE_TICKS;
  else if (robot.coyoteTicks > 0) robot.coyoteTicks--;

  // 4. Physique (gravité normale ou inversée : sens du robot, sense.js).
  // Gravité, puis X (avec POUSSÉE des carcasses), puis Y (même ordre fixe qu'integrateBody).
  // Gravité asymétrique : douce à la montée (hauteur du saut inchangée), plus forte à la descente (le robot ne flotte pas).
  const rising = robot.vy * dirOf(state, robot) < 0;
  robot.vy += (rising ? GRAVITY : GRAVITY_FALL) * dirOf(state, robot);
  // Vitesse de chute plafonnée DANS LE SENS DE LA GRAVITÉ seulement (un saut n'est jamais bridé) :
  // un maxFall très petit = le robot PLANE.
  if (robot.vy * dirOf(state, robot) > maxFall) robot.vy = dirOf(state, robot) * maxFall;
  // FIL (niveaux à `tether` seulement) : le pas est limité AVANT le mouvement, donc avant le portage ; au sol, la marche ralentit.
  const dx = level.tether ? tetherDx(state, level, robot, robot.vx, robot.onGround) : robot.vx;
  const movedX = pushMoveX(state, level, robot, LAYER.ROBOT, dx, 0, def.pushChain);
  if (movedX !== robot.vx) robot.vx = 0;
  const solids = collectSolids(level, state, LAYER.ROBOT);
  const wasOnGround = robot.onGround;
  const vyBefore = robot.vy;
  // FIL : arrêt net vertical, comme contre un mur (vy remise à 0) ; sans fil, dy = vy.
  const dy = level.tether ? tetherDy(state, level, robot, robot.vy) : robot.vy;
  const held = dy !== robot.vy;
  if (state.others && dy * dirOf(state, robot) < 0) liftRiders(state, level, robot, dy);   // le porteur monte : ses passagers aussi
  const hitY = moveY(robot, dy, solids);
  if (hitY || held) robot.vy = 0;
  robot.onGround = isGrounded(robot, dirOf(state, robot), solids);
  // FIL : une CHUTE arrêtée par le fil sans appui = BALANCEMENT (V2b, swing.js), puis SUSPENDU au repos (seul ⏻ le libère ;
  // il garde ses passagers).
  if (held && vyBefore * state.gravityDir > 0 && !robot.onGround) startSwing(robot, movedX, events, state.tick);
  // Atterrissage (pour le son, la poussière, le tremblement) : on touche le sol après un vol.
  if (hitY === dirOf(state, robot) && !wasOnGround) {
    events.push({ type: "landed", tick: state.tick, x: robot.x, y: robot.y, w: robot.w, h: robot.h, speed: Math.abs(vyBefore) });
  }
}

/**
 * Inverse la gravité (appelé par le piège GRAVITY_FLIP).
 * Choix de design : le robot perd son appui, sa vitesse verticale est remise à 0 et son
 * coyote time est annulé. Ainsi la trajectoire après une inversion ne dépend pas du moment
 * exact de l'inversion dans le saut : c'est lisible et reproductible au 2e essai.
 * Les carcasses sont figées : elles ne sont pas affectées.
 * Cas "robot debout sur une carcasse" : il la quitte en "tombant" vers le haut.
 * @param {Object} state
 * @param {Object[]} events
 */
export function flipGravity(state, events) {
  state.gravityDir = state.gravityDir === 1 ? -1 : 1;
  const robot = state.robot;
  if (robot) {
    robot.onGround = false;
    robot.coyoteTicks = 0;
    robot.vy = 0;
  }
  events.push({ type: "gravityFlipped", tick: state.tick, dir: state.gravityDir });
}

/**
 * Transforme le robot vivant en carcasse (rectangle physique) et le retire du jeu.
 * La carcasse naît à l'arrêt (vy = 0) puis TOMBE sous l'effet de la gravité (voir carcasses.js).
 * Idempotent : si le robot est déjà mort (ex. plusieurs causes dans le même tick),
 * ne fait rien et renvoie null ; la PREMIÈRE cause appelée gagne.
 * Le quota, le compteur de morts et la réimpression sont gérés par game.js.
 * @param {Object} state
 * @param {"SELF"|"TRAP"|"WARDEN"|"FALL"} cause
 * @param {Object[]} events
 * @param {Object} [level] niveau : dans un niveau à FIL, la carcasse garde le fil de sa station (tether.js, tieCarcass)
 * @returns {Object|null} la carcasse créée
 */
export function convertToCarcass(state, cause, events, level = null) {
  const robot = state.robot;
  if (!robot) return null;
  const def = getChassis(robot.chassis);
  const carcass = {
    id: state.nextId++,
    chassis: robot.chassis,
    x: robot.x, y: robot.y, w: robot.w, h: robot.h,
    bornTick: state.tick,
    purgeable: def.isPurgeable(),
    // Mort au contact d'un Warden : 60 ticks d'immunité avant d'être ciblable.
    immuneUntilTick: cause === "WARDEN" ? state.tick + WARDEN_CARCASS_IMMUNITY_TICKS : 0,
    claimedBy: null,
    vy: 0,                       // vitesse de chute (la carcasse tombe jusqu'à se poser)
    mass: def.mass,
    pushable: def.pushable !== false,
    phase: "SOLID",
    phaseEndTick: -1,
    ...(robot.inv ? { inv: true } : {}),   // SENS PAR CORPS : la carcasse garde le sens du robot mort
  };
  tieCarcass(state, level, robot, carcass);  // FIL : la carcasse garde le fil de sa station (niveaux à fil seulement)
  state.robot = null;
  state.carcasses.push(carcass);
  def.onDeath(state, robot, cause, carcass);
  events.push({
    type: "robotDied", tick: state.tick, cause, carcassId: carcass.id,
    x: carcass.x, y: carcass.y, w: carcass.w, h: carcass.h,
  });
  return carcass;
}

/**
 * Retire le robot vivant SANS créer de carcasse (ex. chute hors écran, voir GAME_RULES).
 * Idempotent comme convertToCarcass. L'événement robotDied a carcassId = null.
 * @param {Object} state
 * @param {"FALL"|string} cause
 * @param {Object[]} events
 * @returns {boolean} true si un robot a été retiré
 */
export function removeRobot(state, cause, events) {
  const robot = state.robot;
  if (!robot) return false;
  state.robot = null;
  events.push({
    type: "robotDied", tick: state.tick, cause, carcassId: null,
    x: robot.x, y: robot.y, w: robot.w, h: robot.h,
  });
  return true;
}

/**
 * Le robot est-il sorti du monde (chute, ou "chute vers le haut" en gravité inversée) ?
 * @param {Object} robot
 * @param {{width:number}} level
 * @returns {boolean}
 */
export function isOutOfBounds(robot, level) {
  return (
    robot.y > LOGICAL_H * SUB + FALL_MARGIN ||
    robot.y + robot.h < -FALL_MARGIN ||
    robot.x + robot.w < -FALL_MARGIN ||
    robot.x > level.width + FALL_MARGIN
  );
}

/**
 * Tue le robot par "chute" s'il est hors du monde.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 * @returns {Object|null} la carcasse créée, ou null
 */
export function checkFall(state, level, events) {
  if (state.robot && isOutOfBounds(state.robot, level)) {
    return convertToCarcass(state, "FALL", events, level);
  }
  return null;
}
