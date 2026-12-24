// PORTAILS (téléporteurs) et INVERSEURS DE GRAVITÉ : deux appareils VISIBLES, qui capturent ce qui se tient sur leur pastille.
//
//  PORTAIL      : deux pastilles reliées (sens unique A -> B, ou aller-retour). Le robot vivant est capturé, s'enfonce dans le sol,
//                 réapparaît à l'autre pastille. Un CADAVRE poussé sur une pastille est téléporté aussi (instantanément).
//                 L'arrivée doit être LIBRE : un cadavre (ou un robot) resté sur la pastille d'arrivée BLOQUE les arrivées suivantes.
//  INVERSEUR    : une pastille fixée au sol (colonne vers le plafond) ou au plafond (colonne vers le sol). Le robot vivant est emporté
//                 le long de la colonne jusqu'à la première surface en face, en tournant sur lui-même, et sa gravité s'inverse.
//
// Pendant le transit (TRANSIT_TICKS) le robot est INVULNÉRABLE et n'obéit plus aux entrées. Un verrou (gateLock) empêche de
// repartir aussitôt dans l'appareil d'arrivée : il faut d'abord quitter sa pastille. Tout est déterministe (pas de hasard).

import { dirOf } from "./sense.js";
import { rectsOverlap, collectTerrain } from "./physics.js";
import { startDissolve, destroyCarcass } from "./carcasses.js";
import { ridersOn, riderTower } from "./load.js";
import { idleToCarcass } from "./squad.js";
import { afterGravityChange } from "./invert.js";
import { tetherDx, tetherDy, relayFits, tetherWarp } from "./tether.js";

/** Durée du transit d'un INVERSEUR (ticks) : 0,67 s. */
export const TRANSIT_TICKS = 40;
/** Durée du transit d'un PORTAIL : 0,8 s (les anneaux montent, le flash, les anneaux redescendent, puis la même chose à l'arrivée). */
export const PORTAL_TRANSIT_TICKS = 48;
/**
 * Un appareil ne capture que ce qui est CENTRÉ sur sa pastille (comme la porte de sortie, qui regarde le centre du robot) :
 * le centre du corps doit être à moins de 8 px du centre de la pastille. Frôler le bord ne déclenche rien.
 */
export const GATE_CENTER_TOLERANCE = 8 * 16;
/** Délai minimal entre deux événements "arrivée bloquée" (évite de répéter le son à chaque tick). */
const BLOCKED_REPEAT_TICKS = 40;

const centerX = (r) => r.x + r.w / 2;
const smooth = (p) => p * p * (3 - 2 * p);
/** Arrondi à l'entier le plus proche, moitiés loin de zéro : roundSym(-v) = -roundSym(v). */
const roundSym = (v) => Math.sign(v) * Math.round(Math.abs(v));

/** La pastille `pad` capture-t-elle `body` ? Il doit se tenir dessus ET être CENTRÉ (à GATE_CENTER_TOLERANCE près). */
function onPad(body, pad) {
  return Math.abs(centerX(body) - centerX(pad)) <= GATE_CENTER_TOLERANCE && rectsOverlap(body, pad);
}

/** Position (coin haut-gauche) d'un corps de taille w x h qui ARRIVE sur le portail `def`. */
function portalArrival(def, w, h) {
  const r = def.rect;
  return { x: centerX(r) - w / 2, y: def.params.facing === "DOWN" ? r.y : r.y + r.h - h };
}
/** Position d'arrivée du robot au bout de la colonne d'un inverseur. */
function inverterArrival(def, w, h) {
  const g = def.gate;
  return { x: centerX(def.rect) - w / 2, y: g.dir === "UP" ? g.surfaceY : g.surfaceY - h };
}

/** Un rectangle est-il libre (aucun terrain, porte fermée, cadavre ou robot) ? `ignore` : un cadavre à ne pas compter (lui-même). */
function isFree(state, level, rect, ignore = null, withRobot = false) {
  for (const t of collectTerrain(level, state)) if (rectsOverlap(rect, t)) return false;
  for (const c of state.carcasses) if (c !== ignore && rectsOverlap(rect, c)) return false;
  if (withRobot && state.robot && rectsOverlap(rect, state.robot)) return false;
  for (const o of state.others || []) if (rectsOverlap(rect, o)) return false;   // plusieurs robots : un robot en veille occupe aussi la place
  return true;
}

/** Au bout de ce délai (ticks), un cadavre qui reste posé sur la pastille d'un appareil sans pouvoir être téléporté DISPARAÎT. */
export const GATE_LINGER_TICKS = 45;
/** Durée (ticks) du fondu d'un cadavre qui disparaît d'une pastille. */
export const GATE_FADE_TICKS = 30;

/** Un cadavre reste posé sur une pastille : au bout de GATE_LINGER_TICKS il DISPARAÎT (jamais de blocage). */
function lingers(state, c, events) {
  if (c.phase !== "SOLID") return;
  c.padT = (c.padT || 0) + 1;
  if (c.padT >= GATE_LINGER_TICKS) { startDissolve(state, c, GATE_FADE_TICKS, "GATE", events); delete c.padT; }
}

/** Le corps touche-t-il la pastille d'un appareil ACTIF OU NON (hors appareil traversable) ? */
function onAnyPad(level, body) {
  for (const t of level.traps) if (t.gate && !t.ghost && rectsOverlap(body, t.rect)) return true;
  return false;
}

/** Un corps recouvre-t-il encore une pastille d'appareil (quel qu'il soit) ? */
function overlapsAnyPad(level, body) {
  for (const t of level.traps) if (t.gate && rectsOverlap(body, t.rect)) return true;
  return false;
}

/**
 * PILE EMPORTÉE (niveaux à plusieurs robots) : corps portés par le robot contrôlé pendant son passage dans un PORTAIL (G4) ou un
 * INVERSEUR (19/12/2026 : « un robot emmène ce qu'il porte, jamais ce qui le porte »), [numéro, décalage x, décalage y au départ,
 * décalage y à l'arrivée] par rapport à lui ; null hors passage ou sans pile. Portail : décalages fixes. Inverseur : la pile se
 * retourne AUTOUR DU ROBOT (miroir par rapport à son milieu : dy' = h − dy − h du passager), glissement progressif en entiers.
 * Ils sont FIGÉS et INVULNÉRABLES pendant le passage (squad.js, carcasses.js, traps.js les sautent).
 * @param {Object} state
 * @returns {number[][]|null}
 */
export function transitRiders(state) { return state.transit && state.transit.riders ? state.transit.riders : null; }
/**
 * Le corps est-il porté par le robot contrôlé pendant un passage de portail ?
 * @param {Object} state
 * @param {Object} b robot en veille ou carcasse
 * @returns {boolean}
 */
export function frozenInTransit(state, b) { const r = transitRiders(state); return !!r && r.some((x) => x[0] === b.id); }

/** Le corps de numéro id (robot en veille ou carcasse). */
const bodyById = (state, id) => state.others.find((o) => o.id === id) || state.carcasses.find((c) => c.id === id);
/** Pile du robot (sans les robots rejoués, sur rail, ni ce qu'ils portent), du plus PROCHE de lui au plus loin. */
function pileOf(state, robot) {
  const out = [], g = dirOf(state, robot);
  const walk = (b) => { for (const r of ridersOn(state, b)) if (!r.loop && !out.includes(r)) { out.push(r); walk(r); } };
  walk(robot);
  return out.sort((a, b) => (g > 0 ? b.y + b.h - (a.y + a.h) : a.y - b.y) || a.id - b.id);   // pieds (ou tête à l'envers) les plus proches d'abord
}
/** Le rectangle est-il libre (décor, portes fermées, carcasses, robots en veille), sans compter les corps de `skip` ? */
function freeExcept(state, level, rect, skip) {
  for (const t of collectTerrain(level, state)) if (rectsOverlap(rect, t)) return false;
  for (const c of state.carcasses) if (!skip.has(c) && rectsOverlap(rect, c)) return false;
  for (const o of state.others) if (!skip.has(o) && rectsOverlap(rect, o)) return false;
  return true;
}
/**
 * Place de chaque passager à l'arrivée (ax, ay = robot ; décalage d'arrivée dy1), du plus proche au plus loin. Celui qui ne tient
 * pas, et ce qu'il porte, ne passe pas : un robot devient une CARCASSE à l'ENTRÉE (là où il était : décalage de départ dy0), une
 * carcasse portée DISPARAÎT. Renvoie les passagers gardés [corps, dx, dy0, dy1].
 */
function settlePile(state, level, robot, riders, ax, ay, fx, fy, events, back = null) {
  const skip = new Set(riders.map((r) => r[0])), dropped = new Set(), kept = [];
  for (const [b, dx, dy0, dy1] of riders) {
    if (dropped.has(b)) continue;
    if (freeExcept(state, level, { x: ax + dx, y: ay + dy1, w: b.w, h: b.h }, skip)) { kept.push([b, dx, dy0, dy1]); continue; }
    for (const d of [b, ...riderTower(state, b)]) if (skip.has(d)) dropped.add(d);
  }
  for (const [b, dx, dy0] of riders) {
    if (!dropped.has(b)) continue;
    b.x = fx + dx; b.y = fy + dy0;                                      // à l'ENTRÉE
    if (back) tetherWarp(state, level, b, back[0], back[1]);            // FIL : renvoyé à l'entrée, il perd le relais du portail
    if (state.carcasses.includes(b)) destroyCarcass(state, b, "PORTAL", events);
    else idleToCarcass(state, level, b, "PORTAL", events);
  }
  return kept.filter(([b]) => !dropped.has(b));                      // (un corps posé sur deux appuis peut tomber avec l'un d'eux)
}

/**
 * BOUT DE LA PILE (option A, docs/ETUDE-GRAVITE-PILE.md §2.1) : de combien la pile dépasse le robot du côté où il va.
 * Vers le plafond (`up`) : du haut de la pile à sa tête ; vers le sol : de ses pieds au bas de la pile. 0 sans passager.
 * @param {{h:number}} robot
 * @param {Array} riders [corps, dx, dy] (dy = écart vertical au robot)
 * @param {boolean} up
 * @returns {number}
 */
export function pileReach(robot, riders, up) {
  let reach = 0;
  for (const [b, , dy] of riders) reach = Math.max(reach, up ? -dy : dy + b.h - robot.h);
  return reach;
}
/**
 * INVERSEUR AVEC UNE PILE (option A, 20/12/2026) : la pile monte la colonne EN BLOC (décalages gardés) ; le corps le plus loin du
 * sol touche le plafond, le robot arrive décalé d'autant. Un corps qui ne tient pas (et ce qu'il porte) reste à l'entrée, puis
 * l'arrivée est RECALCULÉE avec la pile restante (au plus une fois par corps, ordre fixe). Rien n'est détruit ici : renvoie
 * l'arrivée, les passagers gardés et les corps laissés ; la place du robot est vérifiée par l'appelant.
 */
function planInverterPile(state, level, def, robot, riders) {
  const up = def.gate.dir === "UP", dropped = new Set();
  for (;;) {
    const kept = riders.filter(([b]) => !dropped.has(b)), skip = new Set(kept.map((r) => r[0]));
    const base = inverterArrival(def, robot.w, robot.h), reach = pileReach(robot, kept, up);
    const arr = { x: base.x, y: up ? base.y + reach : base.y - reach };
    const bad = kept.find(([b, dx, dy]) => !freeExcept(state, level, { x: arr.x + dx, y: arr.y + dy, w: b.w, h: b.h }, skip));
    if (!bad) return { arr, kept, dropped };
    for (const d of [bad[0], ...riderTower(state, bad[0])]) if (riders.some((r) => r[0] === d)) dropped.add(d);
  }
}
/** Les corps laissés à l'ENTRÉE (là où ils sont) : un robot devient une carcasse, une carcasse portée disparaît. */
function dropAtEntry(state, level, bodies, events) {
  for (const b of bodies) {
    if (state.carcasses.includes(b)) destroyCarcass(state, b, "PORTAL", events);
    else idleToCarcass(state, level, b, "PORTAL", events);
  }
}

function tryRobot(state, level, events) {
  const robot = state.robot;
  if (state.gateLock) { if (!overlapsAnyPad(level, robot)) state.gateLock = false; return; }
  for (let i = 0; i < level.traps.length; i++) {
    const def = level.traps[i], g = def.gate;
    if (!g || def.ghost || !state.traps[i].active || !onPad(robot, def.rect)) continue;
    let arr, newGravity, to = -1;
    if (g.kind === "PORTAL") {
      to = g.to;
      if (!state.traps[to].active || level.traps[to].ghost) continue;      // l'arrivée est éteinte (ou traversable) : le portail ne s'ouvre pas
      arr = portalArrival(level.traps[to], robot.w, robot.h); newGravity = dirOf(state, robot);
    } else {
      if (dirOf(state, robot) === g.gravity) continue;                // déjà dans le bon sens (le SIEN, sens par corps) : rien à inverser
      arr = inverterArrival(def, robot.w, robot.h); newGravity = g.gravity;
    }
    // PLUSIEURS ROBOTS, inverseur : la pile monte en bloc (option A) ; place du robot vérifiée sans compter ses passagers gardés
    const plan = g.kind === "INVERTER" && state.others ? planInverterPile(state, level, def, robot, pileOf(state, robot).map((b) => [b, b.x - robot.x, b.y - robot.y])) : null;
    if (plan) arr = plan.arr;
    const robotFits = plan ? freeExcept(state, level, { x: arr.x, y: arr.y, w: robot.w, h: robot.h }, new Set(plan.kept.map((r) => r[0])))
      : isFree(state, level, { x: arr.x, y: arr.y, w: robot.w, h: robot.h }, null, false);
    // PORTAIL = RELAIS DU FIL (22/12/2026) : il ne s'ouvre pas si le fil du robot ou d'un corps qu'il porte serait trop long à l'arrivée
    const ropeShort = g.kind === "PORTAL" && level.tether && [[robot, 0, 0], ...(state.others ? pileOf(state, robot) : []).map((b) => [b, b.x - robot.x, b.y - robot.y])]
      .some(([b, dx, dy]) => !relayFits(state, level, b, i, to, arr.x + dx, arr.y + dy));
    if (!robotFits || ropeShort) {
      if (state.tick - (state.gateBlockedTick === undefined ? -1e9 : state.gateBlockedTick) >= BLOCKED_REPEAT_TICKS) {
        state.gateBlockedTick = state.tick;
        events.push({ type: "gateBlocked", tick: state.tick, id: def.id, x: robot.x, y: robot.y, w: robot.w, h: robot.h });
      }
      continue;
    }
    const duration = g.kind === "PORTAL" ? PORTAL_TRANSIT_TICKS : TRANSIT_TICKS;
    state.transit = { kind: g.kind, from: i, to, start: state.tick, end: state.tick + duration, fx: robot.x, fy: robot.y, cx: centerX(def.rect) - robot.w / 2, tx: arr.x, ty: arr.y, gravity: newGravity, ...(g.scope === "LOCAL" ? { local: true } : {}) };
    if (plan) {
      // inverseur : la pile garde sa forme (dy1 = dy0) ; les corps laissés deviennent carcasses à l'entrée (ou disparaissent)
      dropAtEntry(state, level, [...plan.dropped], events);
      // la pile arrive IMMOBILE, comme le robot : vitesse portée (inertie des passagers) oubliée
      for (const [b] of plan.kept) { delete b.cv; delete b.slip; }
      if (plan.kept.length) state.transit.riders = plan.kept.map(([b, dx, dy]) => [b.id, dx, dy, dy]);
    } else if (state.others) {
      // PLUSIEURS ROBOTS, portail : la PILE passe avec lui à décalages fixes (G4) ; qui ne tiendrait pas à l'arrivée reste au
      // départ (carcasse, ou disparaît)
      const riders = pileOf(state, robot).map((b) => { const dy = b.y - robot.y; return [b, b.x - robot.x, dy, dy]; });
      const kept = settlePile(state, level, robot, riders, arr.x, arr.y, robot.x, robot.y, events);
      if (kept.length) state.transit.riders = kept.map(([b, dx, dy0, dy1]) => [b.id, dx, dy0, dy1]);
      state.transit.vx = robot.vx; state.transit.vy = robot.vy;   // portail : vitesse gardée (rendue à la sortie)
    }
    robot.vx = 0; robot.vy = 0;
    events.push({ type: "gateEnter", tick: state.tick, kind: g.kind, id: def.id, x: robot.x, y: robot.y, w: robot.w, h: robot.h });
    return;
  }
}

/**
 * FIL ET INVERSEUR (20/12/2026) : pas (dx, dy) du passage permis par le fil au robot ET à chacun de ses passagers (arrêt net, même
 * règle que le mur de fil : tetherDx / tetherDy), le plus court l'emporte. `cut` : un fil est au bout, la montée s'arrête là.
 */
function tetherTransitStep(state, level, robot, riders, dx, dy) {
  const bodies = [robot, ...(riders || []).map(([id]) => bodyById(state, id)).filter(Boolean)];
  let ax = dx, ay = dy;
  for (const b of bodies) { const d = tetherDx(state, level, b, ax, false); if (Math.abs(d) < Math.abs(ax)) ax = d; }
  for (const b of bodies) b.x += ax;                                 // le pas vertical se mesure après l'horizontal
  for (const b of bodies) { const d = tetherDy(state, level, b, ay); if (Math.abs(d) < Math.abs(ay)) ay = d; }
  for (const b of bodies) b.x -= ax;
  return { dx: ax, dy: ay, cut: ax !== dx || ay !== dy };
}

/** Le robot en transit et les corps de sa pile (encore là). */
function transitBodies(state, tr) {
  return [state.robot, ...(tr.riders || []).map(([id]) => bodyById(state, id)).filter(Boolean)];
}

function advanceTransit(state, level, events) {
  const tr = state.transit, robot = state.robot;
  if (!robot) { state.transit = null; return; }
  const p = Math.min(1, (state.tick - tr.start) / (tr.end - tr.start));
  let jump = false;
  if (tr.kind === "INVERTER") {
    const e = smooth(p);
    // PLUSIEURS ROBOTS (19/12/2026) : trajet en ENTIERS (règle des positions entières : un robot en veille qui le touche n'hérite
    // d'aucune fraction), arrondi symétrique (le trajet retourné est le miroir exact) ; un seul robot : trajet d'avant, inchangé
    if (state.others) {
      let nx = tr.fx + roundSym((tr.tx - tr.fx) * e), ny = tr.fy + roundSym((tr.ty - tr.fy) * e);
      if (level.tether) {
        // FIL : la montée s'arrête au bout du fil (robot ou passager) ; le retournement a lieu À CET ENDROIT, dès ce tick
        const st = tetherTransitStep(state, level, robot, tr.riders, nx - robot.x, ny - robot.y);
        nx = robot.x + st.dx; ny = robot.y + st.dy;
        if (st.cut) { tr.tx = nx; tr.ty = ny; tr.end = state.tick; }
      }
      robot.x = nx; robot.y = ny;
    }
    else { robot.x = tr.fx + (tr.tx - tr.fx) * e; robot.y = tr.fy + (tr.ty - tr.fy) * e; }
  }
  else if (p >= 0.5) {
    jump = robot.x !== tr.tx || robot.y !== tr.ty;                   // portail : le saut a lieu à CE tick (une seule fois)
    robot.x = tr.tx; robot.y = tr.ty;
  }
  else if (state.others) robot.x = tr.fx + roundSym((tr.cx - tr.fx) * smooth(Math.min(1, p / 0.2)));   // plusieurs robots : en entiers (G4)
  else robot.x = tr.fx + (tr.cx - tr.fx) * smooth(Math.min(1, p / 0.2));            // portail : il glisse doucement jusqu'au CENTRE de la pastille, où les anneaux l'entourent
  if (tr.riders) {                                                   // la pile suit le robot à écart fixe (inverseur : en bloc, option A)
    for (const [id, dx, dy0] of tr.riders) { const b = bodyById(state, id); if (b) { b.x = robot.x + dx; b.y = robot.y + dy0; } }
  }
  // FIL : le robot et sa pile passent le portail, leur fil s'arrête au centre de l'entrée et repart du centre de la sortie
  if (jump && level.tether) for (const b of transitBodies(state, tr)) tetherWarp(state, level, b, tr.from, tr.to);
  if (state.tick < tr.end) return;
  // arrivée : l'endroit est-il toujours libre ? (un cadavre a pu s'y poser pendant le transit)
  const arrival = { x: tr.tx, y: tr.ty, w: robot.w, h: robot.h };
  const riders = (tr.riders || []).map(([id, dx, dy0, dy1]) => [bodyById(state, id), dx, dy0, dy1]).filter((r) => r[0]);
  const skip = new Set(riders.map((r) => r[0]));
  const passed = riders.length ? freeExcept(state, level, arrival, skip) : isFree(state, level, arrival);
  if (passed) {
    const flipped = dirOf(state, robot) !== tr.gravity;
    robot.x = tr.tx; robot.y = tr.ty;
    // INVERSEUR TOTAL : le NIVEAU se retourne (chaque corps garde son écart, sense.js) ; LOCAL : seuls le robot et sa pile se retournent
    if (flipped && !tr.local) state.gravityDir = -state.gravityDir;
    events.push({ type: "gateExit", tick: state.tick, kind: tr.kind, x: robot.x, y: robot.y, w: robot.w, h: robot.h, gravity: tr.gravity });
    if (flipped && !tr.local) afterGravityChange(state, events);    // plusieurs robots : tout le niveau se retourne (invert.js)
    const back = tr.kind === "PORTAL" && level.tether ? [tr.to, tr.from] : null;
    const kept = riders.length ? settlePile(state, level, robot, riders, tr.tx, tr.ty, tr.fx, tr.fy, events, back) : [];   // place prise pendant le passage : il reste au départ
    if (flipped && tr.local) for (const b of [robot, ...kept.map((k) => k[0])]) { if (b.inv) delete b.inv; else b.inv = true; if (b !== robot && !state.carcasses.includes(b)) { b.onGround = false; b.coyoteTicks = 0; } }
  } else {                                                           // bloqué : on le RENVOIE à son point de départ, sans rien changer
    robot.x = tr.fx; robot.y = tr.fy;
    for (const [b, dx, dy0] of riders) { b.x = tr.fx + dx; b.y = tr.fy + dy0; }   // TOUTE la pile est renvoyée, rien n'est détruit
    if (tr.kind === "PORTAL" && level.tether) for (const b of transitBodies(state, tr)) tetherWarp(state, level, b, tr.to, tr.from);
    events.push({ type: "gateBlocked", tick: state.tick, id: level.traps[tr.from].id, x: robot.x, y: robot.y, w: robot.w, h: robot.h });
  }
  robot.vx = 0; robot.vy = 0; robot.onGround = false;
  if (passed && tr.vy !== undefined) {
    // G4 (plusieurs robots) : vitesse GARDÉE, la verticale sortant de la pastille d'arrivée (vers le haut si elle est au sol)
    const out = level.traps[tr.to].params.facing === "DOWN" ? 1 : -1;
    robot.vx = tr.vx; robot.vy = out * Math.abs(tr.vy);
    for (const [b] of riders) if (bodyById(state, b.id)) b.vy = robot.vy;   // la pile garde sa verticale ; l'horizontale de chacun reste la sienne
  }
  state.transit = null; state.gateLock = true;
}

/** Un cadavre poussé sur une pastille de PORTAIL est téléporté (sans animation), si l'arrivée est libre. */
function stepCarcassGates(state, level, events) {
  for (const c of state.carcasses) {
    if (c.portalLock) {                                                       // il vient d'ARRIVER : pas re-téléporté, mais il ne bloquera pas l'arrivée pour toujours
      if (!overlapsAnyPad(level, c)) { delete c.portalLock; delete c.padT; } else lingers(state, c, events);
      continue;
    }
    if (c.phase !== "SOLID" || frozenInTransit(state, c)) continue;     // portée par le robot dans un portail : elle suit la pile
    for (let i = 0; i < level.traps.length; i++) {
      const def = level.traps[i], g = def.gate;
      if (!g || def.ghost || g.kind !== "PORTAL" || !state.traps[i].active || !onPad(c, def.rect) || !state.traps[g.to].active || level.traps[g.to].ghost) continue;
      const dest = level.traps[g.to], arr = portalArrival(dest, c.w, c.h);
      const rect = { x: arr.x, y: arr.y, w: c.w, h: c.h };
      if (!isFree(state, level, rect, c, true)) continue;             // arrivée occupée : le cadavre reste là (il bloquerait l'arrivée de toute façon)
      if (level.tether && !relayFits(state, level, c, i, g.to, arr.x, arr.y)) continue;   // FIL : trop court pour arriver là
      events.push({ type: "gateWarp", tick: state.tick, from: def.id, to: dest.id, x: c.x, y: c.y, w: c.w, h: c.h, tx: arr.x, ty: arr.y });
      c.x = arr.x; c.y = arr.y; c.vy = 0; c.portalLock = true; delete c.padT;
      if (level.tether) tetherWarp(state, level, c, i, g.to);
      break;
    }
    // Un cadavre qui RESTE posé sur une pastille (portail éteint ou à l'arrivée bloquée, mal centré, inverseur...) ne doit pas encombrer l'appareil : il DISPARAÎT.
    // (Un cadavre qu'on POUSSE à travers un portail est téléporté avant la fin du délai ; celui qui vient d'ARRIVER disparaît de la même façon.)
    if (onAnyPad(level, c)) lingers(state, c, events); else if (c.padT) delete c.padT;
  }
}

/** À appeler à chaque tick du monde (après les mécanismes : l'état actif/inactif des appareils est à jour). */
export function stepGates(state, level, events) {
  if (!level.hasGates) return;
  if (state.transit) advanceTransit(state, level, events);
  else if (state.robot) tryRobot(state, level, events);
  stepCarcassGates(state, level, events);
}

/** Progression (0..1) du transit en cours, ou null : utile au rendu. */
export function transitProgress(state) {
  const tr = state.transit;
  return tr ? Math.min(1, (state.tick - tr.start) / (tr.end - tr.start)) : null;
}
