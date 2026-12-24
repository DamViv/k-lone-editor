// Triggers, pièges, plaques de pression, portes, checkpoints et zones de purge.
//
// Règle de game design : un piège surprend la 1re fois mais est toujours LISIBLE et
// REPRODUCTIBLE : aucun hasard, délais fixes en ticks, et l'état du monde PERSISTE d'une vie à
// l'autre (un bloc effondré reste effondré, un laser déclenché reste déclenché, un trigger ne
// tire qu'une seule fois). Le joueur peut donc planifier son sacrifice au 2e essai.
//
// Types de pièges :
//   SPIKES       : toujours mortelles (sauf pour le BLINDÉ) ; rétractées si une plaque liée est pressée.
//   CRUMBLE      : IDLE (solide) -> ARMED (tremble, delayTicks) -> DONE (disparu). Armé par un robot posé dessus (stepCrumbles) ou un trigger.
//   LASER        : un FAISCEAU parti d'un émetteur ("TOP"|"BOTTOM"|"LEFT"|"RIGHT" de son rect), arrêté par
//                  le premier solide rencontré : terrain, porte fermée ET CARCASSE. Une carcasse posée
//                  sur l'émetteur, ou en travers, le bloque donc (c'est son "bouclier").
//                  Mode : SAFE (bleu) | WARN (clignote) | DEADLY (rouge) | OFF (plaque pressée).
//                  Déclenché par un trigger (IDLE -> ARMED -> ACTIVE) ou PULSÉ (params.pulse) : cycle fixe.
//   GRAVITY_FLIP : IDLE -> DONE (inverse la gravité du joueur au déclenchement).
//   DOOR         : solide FERMÉE ; s'ouvre tant qu'une plaque liée est pressée (params.powerMode "ALL" : toutes). Elle ne se referme
//                  jamais sur un robot ou une carcasse (elle attend que son passage soit libre).
// PLAQUE (plates) : pressée tant qu'un robot OU une carcasse la touche (le poids compte).
//                  Quand la carcasse disparaît (Nettoyeur, purge, quota), la plaque se relâche et les
//                  mécanismes liés se réactivent proprement.

import { rectsOverlap, collectTerrain } from "./physics.js";
import { flipGravity, convertToCarcass, removeRobot } from "./robot.js";
import { startDissolve, destroyCarcass } from "./carcasses.js";
import { CHASSIS } from "./chassis.js";
import { tempoFlip } from "./tempo.js";
import { afterGravityChange } from "./invert.js";
import { frozenInTransit } from "./gates.js";
import { FLIP_WARN_TICKS } from "./constants.js";
import { dirOf } from "./sense.js";

// ---------------------------------------------------------------- lasers

/**
 * Mode courant d'un laser.
 * @param {Object} level
 * @param {Object} state
 * @param {number} i Index du piège.
 * @returns {"SAFE"|"WARN"|"DEADLY"|"OFF"}
 */
export function laserMode(level, state, i) {
  const def = level.traps[i];
  const ts = state.traps[i];
  if (ts.powered) return "OFF";
  // Brouillage : un cadavre de châssis à laserJamRadius (PLANEUR) éteint tout laser dont une partie est à portée.
  const r = def.rect;
  for (const c of state.carcasses) {
    const R = (CHASSIS[c.chassis] || {}).laserJamRadius;
    if (!R) continue;
    const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
    const dx = Math.max(r.x - cx, 0, cx - (r.x + r.w)), dy = Math.max(r.y - cy, 0, cy - (r.y + r.h));
    if (dx * dx + dy * dy <= R * R) return "OFF";
  }
  const p = def.params.pulse;
  if (p) {
    const t = (((state.tick - p.offset) % p.period) + p.period) % p.period;
    if (t < p.on) return "DEADLY";
    if (t >= p.period - p.warnTicks) return "WARN";   // les derniers ticks avant l'allumage : il clignote
    return "SAFE";
  }
  if (ts.state === "ACTIVE") return "DEADLY";
  if (ts.state === "ARMED") return "WARN";
  return "SAFE";
}

/**
 * Émetteur d'un laser (côté de son rect d'où part le faisceau).
 * Par défaut : "TOP" pour un laser vertical, "LEFT" pour un horizontal.
 */
export function laserEmitter(def) {
  if (def.params.emitter) return def.params.emitter;
  return def.rect.h >= def.rect.w ? "TOP" : "LEFT";
}

/**
 * Rectangle RÉEL du faisceau : de l'émetteur jusqu'au premier solide qui coupe sa ligne centrale
 * (terrain, porte fermée, bloc friable, carcasse). Longueur 0 si l'émetteur est couvert.
 * @param {Object} level
 * @param {Object} state
 * @param {number} i Index du piège LASER.
 * @returns {{x:number,y:number,w:number,h:number}}
 */
export function laserBeam(level, state, i) {
  const r = level.traps[i].rect;
  const em = laserEmitter(level.traps[i]);
  const solids = collectTerrain(level, state);
  for (const c of state.carcasses) solids.push(c);
  if (em === "TOP" || em === "BOTTOM") {
    const cx = r.x + r.w / 2;
    let len = r.h;
    const start = em === "TOP" ? r.y : r.y + r.h;
    const end = em === "TOP" ? r.y + r.h : r.y;
    for (const s of solids) {
      if (!(s.x <= cx && cx < s.x + s.w)) continue;                       // ne coupe pas la ligne centrale
      let d;
      if (em === "TOP") { if (s.y + s.h <= start || s.y >= end) continue; d = Math.max(0, s.y - start); }
      else { if (s.y >= start || s.y + s.h <= end) continue; d = Math.max(0, start - (s.y + s.h)); }
      if (d < len) len = d;
    }
    return em === "TOP" ? { x: r.x, y: r.y, w: r.w, h: len } : { x: r.x, y: start - len, w: r.w, h: len };
  }
  const cy = r.y + r.h / 2;
  let len = r.w;
  const start = em === "LEFT" ? r.x : r.x + r.w;
  const end = em === "LEFT" ? r.x + r.w : r.x;
  for (const s of solids) {
    if (!(s.y <= cy && cy < s.y + s.h)) continue;
    let d;
    if (em === "LEFT") { if (s.x + s.w <= start || s.x >= end) continue; d = Math.max(0, s.x - start); }
    else { if (s.x >= start || s.x + s.w <= end) continue; d = Math.max(0, start - (s.x + s.w)); }
    if (d < len) len = d;
  }
  return em === "LEFT" ? { x: r.x, y: r.y, w: len, h: r.h } : { x: start - len, y: r.y, w: len, h: r.h };
}

// ---------------------------------------------------------------- activation

/**
 * Active le piège d'index i (sans effet s'il n'est pas IDLE).
 * @param {Object} state
 * @param {Object} level
 * @param {number} i
 * @param {Object[]} events
 * @param {string} [by] qui a tiré le trigger ("ROBOT" ou "JANITOR")
 */
export function activateTrap(state, level, i, events, by = "ROBOT") {
  const def = level.traps[i];
  const ts = state.traps[i];
  if (ts.state !== "IDLE") return;
  if (def.type === "GRAVITY_FLIP" && state.others && by !== "ROBOT") {
    // PLUSIEURS ROBOTS, déclenché sans action du joueur : ANNONCE (ARMED) puis retournement dans updateTraps
    ts.state = "ARMED";
    ts.stateEndTick = state.tick + FLIP_WARN_TICKS;
  } else if (def.type === "GRAVITY_FLIP") {
    ts.state = "DONE";
    flipGravity(state, events);
    afterGravityChange(state, events);                               // plusieurs robots : tout le niveau se retourne (invert.js)
  } else if (def.type === "CRUMBLE") {
    ts.state = "ARMED";
    ts.stateEndTick = state.tick + def.params.delayTicks;
  } else if (def.type === "LASER") {
    ts.state = "ARMED";
    ts.stateEndTick = state.tick + def.params.warnTicks;
  } else {
    return;
  }
  events.push({ type: "trapChanged", tick: state.tick, id: def.id, trapType: def.type, state: ts.state });
}

/**
 * SOL FRIABLE SOUS LES PIEDS (22/12/2026) : un bloc CRUMBLE au repos s'ARME dès qu'un robot VIVANT (contrôlé ou en veille)
 * est posé dessus, dans le sens de SA gravité (sur le dessus au sol, sur le dessous au plafond) ; puis il tremble pendant
 * delayTicks et disparaît (updateTraps). Les carcasses ne l'arment pas (« sous les pieds » d'un robot). Un bloc traversable
 * n'est pas solide : jamais armé ainsi. Un déclencheur peut toujours l'armer aussi.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function stepCrumbles(state, level, events) {
  const traps = level.traps || [];
  for (let i = 0; i < traps.length; i++) {
    const def = traps[i];
    if (def.type !== "CRUMBLE" || def.ghost || state.traps[i].state !== "IDLE") continue;
    const r = def.rect, bodies = state.robot ? [state.robot, ...(state.others || [])] : (state.others || []);
    for (const b of bodies) {
      if (frozenInTransit(state, b) || !(b.x < r.x + r.w && r.x < b.x + b.w)) continue;
      if (dirOf(state, b) > 0 ? r.y === b.y + b.h : r.y + r.h === b.y) { activateTrap(state, level, i, events, "ROBOT"); break; }
    }
  }
}

/**
 * Tire les triggers touchés par le robot (ou par un Janitor `firesTriggers`). Une seule fois.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function stepTriggers(state, level, events) {
  const robot = state.robot;
  const cleaners = level.cleaners || [];
  for (let i = 0; i < (level.triggers || []).length; i++) {
    const ts = state.triggers[i];
    if (ts.fired) continue;
    const def = level.triggers[i];
    let by = null;
    if (robot && rectsOverlap(robot, def.rect)) by = "ROBOT";
    else {
      for (let k = 0; k < cleaners.length; k++) {
        const cd = cleaners[k], cs = state.cleaners[k];
        if (cd.behavior === "JANITOR" && cd.firesTriggers && cs.state !== "DORMANT" &&
            rectsOverlap({ x: cs.x, y: cs.y, w: cd.w, h: cd.h }, def.rect)) { by = "JANITOR"; break; }
      }
    }
    if (!by) continue;
    ts.fired = true;
    events.push({ type: "triggerFired", tick: state.tick, id: def.id, by });
    for (const trapId of def.trapIds) {
      const idx = level.traps.findIndex((t) => t.id === trapId);
      if (idx >= 0) activateTrap(state, level, idx, events, by);
    }
  }
}

/** Durée (ticks) de la descente d'une porte qui se ferme : 0,3 s. Tout ce que le panneau touche pendant cette descente est détruit. */
export const DOOR_CLOSE_TICKS = 18;
/** Hauteur du caisson d'une porte (sous-unités) : le panneau n'existe qu'en dessous. Même formule que le dessin (22 px, entre 10 et 30 % de la hauteur). */
export const doorHousing = (hSub) => Math.min(22, Math.max(10, (hSub / 16) * 0.3)) * 16;

/** Délai (ticks) pendant lequel un interrupteur ignore un nouvel enfoncement : anti-rebond (un cadavre poussé d'avant en arrière ne le fait pas clignoter). */
export const SWITCH_COOLDOWN_TICKS = 20;

/**
 * Plaques de pression -> alimentation des pièges liés -> portes.
 * Appelé au DÉBUT du monde de chaque tick : l'état des plaques suit les positions courantes
 * (aucun verrou mémorisé), donc une carcasse détruite relâche proprement ses mécanismes.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function stepPlates(state, level, events) {
  const plates = level.plates || [];
  const traps = level.traps || [];
  const robot = state.robot;
  const prevDone = state.plates.map((p) => p.done), prevPressed = state.plates.map((p) => p.pressed);        // l'état du tick PRÉCÉDENT : l'ordre des boutons ne compte pas
  const rose = new Array(plates.length).fill(false);        // "ce bouton vient d'être enfoncé" (front montant) : déclenche les liens à impulsion
  for (let i = 0; i < plates.length; i++) {
    const def = plates[i], ps = state.plates[i];
    let pressed = false;
    if (def.kind === "SWITCH" || def.kind === "DETECTOR") {
      // Interrupteur (et détecteur : même règle, sur la zone du faisceau) : TOUT ce qui entre dessus l'actionne (robot, cadavre qui tombe ou poussé), quel que soit son poids. Pas les Nettoyeurs.
      pressed = !!(robot && rectsOverlap(robot, def.rect));
      if (!pressed && state.others) for (const o of state.others) if (rectsOverlap(o, def.rect)) { pressed = true; break; }   // robots en veille
      if (!pressed) for (const c of state.carcasses) if (rectsOverlap(c, def.rect)) { pressed = true; break; }
    } else {
      // Plaque : le POIDS compte : une plaque lourde (minMass) exige un corps assez lourd (vivant ou cadavre).
      pressed = !!(robot && (CHASSIS[robot.chassis] || {}).mass >= def.minMass && rectsOverlap(robot, def.rect));
      if (!pressed && state.others) for (const o of state.others) if ((CHASSIS[o.chassis] || {}).mass >= def.minMass && rectsOverlap(o, def.rect)) { pressed = true; break; }
      if (!pressed) for (const c of state.carcasses) if ((c.mass || 1) >= def.minMass && rectsOverlap(c, def.rect)) { pressed = true; break; }
    }
    if (def.ghost) pressed = false;                                         // un bouton TRAVERSABLE ne s'enfonce jamais
    let open = true;                                                        // PRÉREQUIS : verrouillé tant que les boutons exigés n'ont pas été activés (ONCE) / ne sont pas enfoncés (HELD)
    if (def.requires) open = def.requires.mode === "HELD" ? def.requires.idx.every((j) => prevPressed[j]) : def.requires.idx.every((j) => prevDone[j]);
    if (open !== ps.open) { ps.open = open; events.push({ type: "plateLock", tick: state.tick, id: def.id, locked: !open, x: def.rect.x, y: def.rect.y, w: def.rect.w, h: def.rect.h }); }
    if (!open) pressed = false;                                             // un bouton verrouillé ne réagit à rien
    if (ps.cool > 0) ps.cool--;
    if (pressed !== ps.pressed) {
      ps.pressed = pressed;
      events.push({ type: "plateChanged", tick: state.tick, id: def.id, pressed });
      if (pressed && ps.cool === 0) { rose[i] = true; ps.done = true; if (def.kind !== "PLATE") ps.cool = SWITCH_COOLDOWN_TICKS; }
    }
  }
  // État de chaque objet commandable. Chaque lien d'un bouton vers l'objet a un MODE :
  //   MAINTENU : compte tant que le bouton est enfoncé ; il faut au moins `threshold` boutons maintenus ("ALL" : tous) pour INVERSER l'état.
  //   ACTIVER / DÉSACTIVER / BASCULER : à l'enfoncement (front montant), modifient la MÉMOIRE de l'objet.
  //   état = mémoire inversée si le seuil de boutons maintenus est atteint. Sans bouton à impulsion, la mémoire ne bouge jamais : c'est l'ancien comportement.
  for (let t = 0; t < traps.length; t++) {
    const def = traps[t], ts = state.traps[t];
    if (def.type === "GRAVITY_FLIP") {
      // INVERSEUR DE GRAVITÉ GLOBAL commandé (22/12/2026) : CHAQUE enfoncement d'une commande reliée (quel que soit le mode du
      // lien) retourne la gravité de tout le niveau ; pendant l'annonce (plusieurs robots, sans action du joueur), rien de plus
      if (plates.some((p, i) => rose[i] && p.links.some((l) => l.id === def.id)) && ts.state !== "ARMED") {
        ts.state = "IDLE";
        activateTrap(state, level, t, events, "ROBOT");
      }
    }
    let holdCount = 0, holdPressed = 0;
    for (let i = 0; i < plates.length; i++) {
      for (const l of plates[i].links) {
        if (l.id !== def.id) continue;
        if (l.mode === "HOLD") { holdCount++; if (state.plates[i].pressed) holdPressed++; }
        else if (rose[i]) {
          if (l.mode === "SET_ON") ts.mem = true;
          else if (l.mode === "SET_OFF") ts.mem = false;
          else ts.mem = !ts.mem;
        }
      }
    }
    const th = def.params.threshold === undefined ? 1 : def.params.threshold;
    const need = th === "ALL" ? Math.max(1, holdCount) : Math.min(th, Math.max(1, holdCount));
    const held = holdCount > 0 && holdPressed >= need;
    ts.active = (ts.mem !== held) !== tempoFlip(def.params, state.tick);            // + le TEMPO : l'objet s'inverse tout seul toutes les N secondes
    ts.powered = def.type === "LASER" || def.type === "SPIKES" ? !ts.active : ts.active;
  }
  for (let t = 0; t < traps.length; t++) {
    if (traps[t].type !== "DOOR") continue;
    const ts = state.traps[t], r = traps[t].rect;
    if (ts.powered && (ts.state === "CLOSED" || ts.state === "CLOSING")) {      // (ré)ouverte : même en pleine fermeture, le panneau remonte
      ts.state = "OPEN"; ts.closeStart = -1;
      events.push({ type: "doorChanged", tick: state.tick, id: traps[t].id, open: true, ...r });
    } else if (!ts.powered && ts.state === "OPEN") {                            // RIEN n'empêche la fermeture : elle commence, que le passage soit libre ou non
      ts.state = "CLOSING"; ts.closeStart = state.tick;
      events.push({ type: "doorChanged", tick: state.tick, id: traps[t].id, open: false, ...r });
    }
    if (ts.state === "CLOSING") {
      // Le panneau DESCEND du caisson : tout ce qu'il touche est RÉDUIT EN POUSSIÈRE (robot sans cadavre, cadavres détruits).
      // Pendant la descente la porte n'est pas solide : on ne repousse personne, on détruit.
      const p = Math.min(1, (state.tick - ts.closeStart) / DOOR_CLOSE_TICKS), horiz = traps[t].params.orient === "H";
      const len = horiz ? r.w : r.h, hh = doorHousing(len), ext = Math.floor(hh + (len - hh) * p);       // longueur déjà couverte par le panneau (depuis son caisson)
      if (traps[t].ghost) { /* une porte traversable n'écrase personne */ }
      else if (!horiz && traps[t].params.closeFrom === "BOTTOM") crushUnder(state, { x: r.x, y: r.y + r.h - ext, w: r.w, h: ext }, events);   // porte qui MONTE du sol
      else if (!horiz) crushUnder(state, { x: r.x, y: r.y, w: r.w, h: ext }, events);                          // porte : le panneau descend du plafond
      else if (traps[t].params.side === "RIGHT") crushUnder(state, { x: r.x + r.w - ext, y: r.y, w: ext, h: r.h }, events);   // trappe : il coulisse depuis le côté de son caisson
      else crushUnder(state, { x: r.x, y: r.y, w: ext, h: r.h }, events);
      if (p >= 1) {
        ts.state = "CLOSED"; ts.closeStart = -1;
        events.push({ type: "doorSlammed", tick: state.tick, id: traps[t].id, ...r });
      }
    }
  }
}

/** Détruit ce qui se trouve dans `rect` : le robot vivant (sans laisser de cadavre) et tous les cadavres. Le robot en transit est invulnérable. */
function crushUnder(state, rect, events) {
  if (state.robot && !state.transit && rectsOverlap(state.robot, rect)) removeRobot(state, "DOOR_CRUSH", events);
  // Robots en veille écrasés : retirés sans cadavre, comme le robot contrôlé (le compteur de morts est tenu par game.js).
  if (state.others) for (const o of state.others.slice()) if (rectsOverlap(o, rect) && !frozenInTransit(state, o)) {
    state.others.splice(state.others.indexOf(o), 1);
    events.push({ type: "robotDied", tick: state.tick, cause: "DOOR_CRUSH", carcassId: null, idle: true, x: o.x, y: o.y, w: o.w, h: o.h });
  }
  for (const c of state.carcasses.slice()) if (rectsOverlap(c, rect) && !frozenInTransit(state, c)) destroyCarcass(state, c, "DOOR_CRUSH", events);
}

/**
 * Checkpoints : toucher la zone d'un checkpoint déplace le point d'apparition (une seule fois).
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function stepCheckpoints(state, level, events) {
  // STATIONS : n'importe quel robot vivant (contrôlé ou en veille) débloque le point de contrôle ; il ne déplace PAS la réapparition
  // (chaque station est indépendante). Sinon : le robot contrôlé, et l'imprimante du point de contrôle devient la choisie.
  const bots = level.stations ? [state.robot, ...(state.others || [])].filter(Boolean) : state.robot ? [state.robot] : [];
  if (!bots.length) return;
  const cps = level.checkpoints || [];
  for (let i = 0; i < cps.length; i++) {
    if (state.checkpoints[i].reached || !bots.some((b) => rectsOverlap(b, cps[i].rect))) continue;
    state.checkpoints[i].reached = true;
    if (!level.stations) {
      state.spawn = { x: cps[i].spawn.x, y: cps[i].spawn.y };
      state.printer = i + 1;                                 // l'imprimante du checkpoint (débloquée) devient la choisie
    }
    events.push({ type: "checkpointReached", tick: state.tick, id: cps[i].id, x: cps[i].rect.x, y: cps[i].rect.y, w: cps[i].rect.w, h: cps[i].rect.h });
  }
}

// ---------------------------------------------------------------- minuteries, dangers, purge

/**
 * Fait avancer les minuteries des pièges et détecte les changements de mode des lasers.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function updateTraps(state, level, events) {
  for (let i = 0; i < (level.traps || []).length; i++) {
    const def = level.traps[i];
    const ts = state.traps[i];
    if (ts.state === "ARMED" && state.tick >= ts.stateEndTick) {
      if (def.type === "CRUMBLE") { ts.state = "DONE"; ts.stateEndTick = -1; }
      else if (def.type === "GRAVITY_FLIP") {                           // fin de l'annonce : tout le niveau se retourne
        ts.state = "DONE"; ts.stateEndTick = -1;
        flipGravity(state, events);
        afterGravityChange(state, events);
      }
      else if (def.type === "LASER") {
        ts.state = "ACTIVE";
        ts.stateEndTick = def.params.durationTicks > 0 ? state.tick + def.params.durationTicks : -1;
      }
      events.push({ type: "trapChanged", tick: state.tick, id: def.id, trapType: def.type, state: ts.state });
    } else if (def.type === "LASER" && ts.state === "ACTIVE" && ts.stateEndTick >= 0 && state.tick >= ts.stateEndTick) {
      ts.state = "DONE"; ts.stateEndTick = -1;
      events.push({ type: "trapChanged", tick: state.tick, id: def.id, trapType: def.type, state: ts.state });
    }
    if (def.type === "LASER") {
      const m = laserMode(level, state, i);
      if (m !== ts.mode) {
        ts.mode = m;
        events.push({ type: "laserMode", tick: state.tick, id: def.id, mode: m });
      }
    }
  }
}

/**
 * Tue le robot s'il touche des pointes sorties ou un faisceau laser ROUGE. Cause : "TRAP".
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function checkHazards(state, level, events) {
  const robot = state.robot;
  if (!robot) return;
  for (let i = 0; i < (level.traps || []).length; i++) {
    const def = level.traps[i];
    if (def.ghost) continue;                                                // pointes et lasers TRAVERSABLES : inoffensifs
    if (def.type === "SPIKES") {
      if ((CHASSIS[robot.chassis] || {}).spikeImmune) continue;
      if (!state.traps[i].powered && rectsOverlap(robot, def.rect)) { convertToCarcass(state, "TRAP", events, level); return; }
    } else if (def.type === "LASER" && state.traps[i].mode === "DEADLY") {
      if (rectsOverlap(robot, laserBeam(level, state, i))) { convertToCarcass(state, "TRAP", events, level); return; }
    }
  }
}

/**
 * PurgeZone : toute carcasse purgeable qui y entre (et n'est plus immunisée) commence à se
 * dissoudre après `dissolveDelayTicks`. Le robot vivant n'est jamais affecté (masque PURGE -> CARCASS).
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function stepPurgeZones(state, level, events) {
  for (const z of level.purgeZones || []) {
    for (const c of state.carcasses) {
      if (c.purgeable && c.phase === "SOLID" && state.tick >= c.immuneUntilTick && rectsOverlap(c, z.rect)) {
        startDissolve(state, c, z.dissolveDelayTicks, "PURGE", events);
      }
    }
  }
}
