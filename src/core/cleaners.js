// CleanerBot : un seul module, deux comportements (JANITOR / WARDEN), une machine à états :
//   DORMANT -> HUNTING -> CLEANING -> LEAVING -> (retour au poste) HUNTING ...
//
//  - DORMANT  : attend son activation (ALWAYS / TIMER / TRIGGER).
//  - HUNTING  : choisit une cible selon targetPriority (la carcasse la plus proche PAR LE CHEMIN, ré-évaluée
//               toutes les CLEANER_RETARGET_TICKS ticks, avec hystérésis) et s'en approche par le PLUS COURT CHEMIN
//               autour du décor (voir nav.js), sans jamais entrer dans le périmètre de sécurité du spawn.
//  - CLEANING : IMMOBILE près de la carcasse ; elle reste SOLIDE (et immobilisée) jusqu'à la fin
//               de cleanDurationTicks, puis se dissout (fondu court).
//  - LEAVING  : retourne à son poste, puis recommence à chasser.
// JANITOR : ne détruit que les carcasses, aucune zone de mort. Peut déclencher un trigger à son passage.
// WARDEN  : détruit les carcasses ET tue le robot vivant au contact de sa hitbox "kill"
//           (séparée de la zone de contact avec les carcasses). Jamais dans le spawnSafeRadius.
//
// Verrou de cible : carcass.claimedBy = uid du Nettoyeur. Deux Nettoyeurs ne visent jamais la même carcasse.
// targetId : id de la carcasse visée, -1 pour le joueur, null si aucune cible.

import { rectsOverlap, collectTerrain, moveX, moveY } from "./physics.js";
import { convertToCarcass } from "./robot.js";
import { CHASSIS } from "./chassis.js";
import { startDissolve } from "./carcasses.js";
import { GAME_RULES, CLEANER_DISSOLVE_TICKS, KILL_INSET, REACH_INFLATE, ROBOT_W, ROBOT_H, CLEANER_RETARGET_TICKS, RETARGET_HYSTERESIS } from "./constants.js";
import { NAV_CELL, getGrid, navKey, cellOf, cellCenter, nearestPassable, findPath, distanceField } from "./nav.js";

/** Un chemin est recalculé au moins toutes les 20 ticks (la cible peut avoir bougé). */
const REPATH_TICKS = 20;

const PLAYER = -1;
/** Le cadavre attire-t-il les Nettoyeurs (châssis PLANEUR) ? Portée doublée et priorité absolue. */
const isLure = (c) => !!(CHASSIS[c.chassis] && CHASSIS[c.chassis].lure);
const sq = (n) => n * n;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Rectangle du corps d'un Nettoyeur. */
export const cleanerRect = (def, cs) => ({ x: cs.x, y: cs.y, w: def.w, h: def.h });
/** Hitbox "kill" (Warden) : corps réduit. Distincte de la zone de contact carcasses. */
export const killRect = (def, cs) => ({ x: cs.x + KILL_INSET, y: cs.y + KILL_INSET, w: def.w - 2 * KILL_INSET, h: def.h - 2 * KILL_INSET });
/** Zone de contact avec une carcasse : corps élargi. */
export const reachRect = (def, cs) => ({ x: cs.x - REACH_INFLATE, y: cs.y - REACH_INFLATE, w: def.w + 2 * REACH_INFLATE, h: def.h + 2 * REACH_INFLATE });

const center = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const dist2 = (a, b) => sq(a.x - b.x) + sq(a.y - b.y);

function spawnCenter(state) {
  return { x: state.spawn.x + ROBOT_W / 2, y: state.spawn.y + ROBOT_H / 2 };
}
/** Un point est-il dans le périmètre de sécurité du SpawnPoint de ce Nettoyeur ? */
function inSafeZone(def, state, pt) {
  return def.spawnSafeRadius > 0 && dist2(pt, spawnCenter(state)) < sq(def.spawnSafeRadius);
}

function isActivated(def, state) {
  const a = def.activation;
  if (a.type === "ALWAYS") return true;
  if (a.type === "TIMER") return state.tick >= a.atTick;
  const t = state.triggers.find((x) => x.id === a.triggerId);
  return !!(t && t.fired);
}

function setState(state, def, cs, next, events) {
  cs.state = next;
  events.push({ type: "cleanerState", tick: state.tick, id: def.id, state: next });
}

/** Une carcasse peut-elle être ciblée par ce Nettoyeur ? */
function eligible(state, def, c) {
  // FIL : une carcasse RETENUE par son fil (`tie`, tether.js) n'est JAMAIS nettoyable (règle explicite, 17/12/2026).
  return c.tie === undefined && c.purgeable && c.phase === "SOLID" && state.tick >= c.immuneUntilTick &&
    (c.claimedBy === null || c.claimedBy === def.uid);
}

function releaseClaim(state, def, cs) {
  if (cs.targetId !== null && cs.targetId > 0) {
    const old = state.carcasses.find((c) => c.id === cs.targetId);
    if (old && old.claimedBy === def.uid) old.claimedBy = null;
  }
}

/** Zone interdite autour du spawn pour ce Nettoyeur (ou null). */
function safeOf(def, state) {
  if (def.spawnSafeRadius <= 0) return null;
  const sc = spawnCenter(state);
  return { x: sc.x, y: sc.y, r: def.spawnSafeRadius };
}

/** Coût approximatif à vol d'oiseau (même échelle que le chemin : 10 par cellule, 14 en diagonale). */
function crowCost(a, b) {
  const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
  return Math.floor((10 * Math.max(dx, dy) + 4 * Math.min(dx, dy)) / NAV_CELL);
}

/**
 * Parmi `cands`, la carcasse la plus proche PAR LE CHEMIN (une carcasse derrière un mur est loin,
 * même si elle est près à vol d'oiseau). Départage par id. `cur` (cible actuelle) n'est quittée que
 * si une autre est plus proche d'au moins RETARGET_HYSTERESIS (évite l'hésitation).
 */
function pickNearest(state, level, def, cs, cands, cur) {
  if (cands.length === 0) return null;
  const me = center(cleanerRect(def, cs));
  const cost = new Map();
  const BIG = 100000;                                  // inaccessible : classé après tout chemin réel
  if (def.moveAxis === "X") {
    for (const c of cands) cost.set(c, crowCost(me, center(c)));
  } else {
    const grid = getGrid(level, state, def.w, def.h, safeOf(def, state));
    const start = nearestPassable(grid, cellOf(grid, me.x, me.y));
    const dist = distanceField(grid, start);
    for (const c of cands) {
      const cc = center(c);
      const goal = goalCells(grid, def, { x: c.x - def.w, y: c.y - def.h, w: c.w + 2 * def.w, h: c.h + 2 * def.h },
        (body) => rectsOverlap(reachRect(def, { x: body.x, y: body.y }), c), cc);
      let best = -1;
      for (let i = 0; i < goal.length; i++) if (goal[i] && dist[i] >= 0 && (best < 0 || dist[i] < best)) best = dist[i];
      cost.set(c, best >= 0 ? best : BIG + crowCost(me, cc));
    }
  }
  // Un PLANEUR à portée passe avant tout le reste : le Nettoyeur s'y précipite.
  const lures = cands.filter(isLure);
  const pool = lures.length ? lures : cands;
  let best = null;
  for (const c of pool) {
    if (best === null || cost.get(c) < cost.get(best) || (cost.get(c) === cost.get(best) && c.id < best.id)) best = c;
  }
  if (cur && best !== cur && cost.has(cur) && (isLure(cur) || lures.length === 0) &&
      cost.get(best) + RETARGET_HYSTERESIS >= cost.get(cur)) return cur;
  return best;
}

/** Choisit (et verrouille) la cible selon targetPriority. Met à jour cs.targetId. */
function chooseTarget(state, level, def, cs) {
  const me = center(cleanerRect(def, cs));
  const pr = def.targetPriority;
  const canCarcass = pr !== "PLAYER_ONLY";
  const canPlayer = def.behavior === "WARDEN" && pr !== "CARCASS_ONLY";
  const r2 = sq(def.detectionRadius);

  let carcass = null;
  if (canCarcass) {
    const cur = cs.targetId > 0 ? state.carcasses.find((c) => c.id === cs.targetId) : null;
    const curOk = !!cur && eligible(state, def, cur) && pr !== "PLAYER_FIRST";
    const due = cs.targetTick < 0 || state.tick - cs.targetTick >= CLEANER_RETARGET_TICKS;
    if (curOk && !due) carcass = cur;            // on garde la cible jusqu'à la prochaine actualisation
    else {
      // ACTUALISATION : la plus proche PAR LE CHEMIN parmi les carcasses détectées.
      const cands = [];
      for (const c of state.carcasses) if (eligible(state, def, c) && (c === cur || dist2(me, center(c)) <= (isLure(c) ? 4 * r2 : r2))) cands.push(c);
      cs.targetTick = state.tick;
      carcass = pickNearest(state, level, def, cs, cands, curOk ? cur : null);
    }
  }
  let player = null;
  if (canPlayer && state.robot && dist2(me, center(state.robot)) <= r2) player = state.robot;

  let nextId = null;
  if (pr === "PLAYER_FIRST") nextId = player ? PLAYER : carcass ? carcass.id : null;
  else nextId = carcass ? carcass.id : player ? PLAYER : null;

  if (nextId !== cs.targetId) {
    releaseClaim(state, def, cs);
    cs.targetId = nextId;
  }
  if (nextId !== null && nextId > 0) carcass && (carcass.claimedBy = def.uid);
  return nextId;
}

/** Avance vers (tx,ty) (centre visé) ; collisions avec le décor seul ; refuse d'entrer dans la zone de sécurité du spawn. */
function moveToward(state, level, def, cs, tx, ty) {
  const r = cleanerRect(def, cs);
  const c = center(r);
  const dx = clamp(tx - c.x, -def.speed, def.speed);
  const dy = def.moveAxis === "X" ? 0 : clamp(ty - c.y, -def.speed, def.speed);
  const terrain = collectTerrain(level, state);
  moveX(r, dx, terrain);
  moveY(r, dy, terrain);
  // Jamais DANS le périmètre du point d'apparition. Mais si le joueur vient de choisir une autre imprimante et que
  // le Nettoyeur s'y trouve déjà, on le laisse s'en ÉLOIGNER (sinon il resterait figé là pour toujours).
  const cNew = center(r);
  if (inSafeZone(def, state, cNew) && dist2(cNew, spawnCenter(state)) <= dist2(center(cleanerRect(def, cs)), spawnCenter(state))) return;
  if (r.x !== cs.x && r.x - cs.x !== 0) cs.facing = r.x > cs.x ? 1 : -1;
  cs.x = r.x;
  cs.y = r.y;
}

/** Cellules (praticables) d'où le corps du Nettoyeur atteint `target` ; `test(corps)` dit si une position convient. */
function goalCells(grid, def, box, test, near) {
  const goal = new Uint8Array(grid.cols * grid.rows);
  const c0 = Math.max(0, Math.floor(box.x / NAV_CELL)), c1 = Math.min(grid.cols - 1, Math.floor((box.x + box.w) / NAV_CELL));
  const r0 = Math.max(0, Math.floor(box.y / NAV_CELL)), r1 = Math.min(grid.rows - 1, Math.floor((box.y + box.h) / NAV_CELL));
  let any = false;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const i = r * grid.cols + c;
      if (!grid.pass[i]) continue;
      const cc = cellCenter(grid, i);
      if (test({ x: cc.x - def.w / 2, y: cc.y - def.h / 2, w: def.w, h: def.h })) { goal[i] = 1; any = true; }
    }
  }
  if (!any) {                                   // aucun point de contact accessible : la cellule praticable la plus proche
    const i = nearestPassable(grid, cellOf(grid, near.x, near.y));
    if (i >= 0) goal[i] = 1;
  }
  return goal;
}

/**
 * Se dirige vers un but en CONTOURNANT le décor (chemin le plus court sur la grille).
 * `spec` = { key, box, test, near } décrit le but ; `key` change quand le but change.
 * Les rails (moveAxis "X") gardent le déplacement direct.
 */
function steer(state, level, def, cs, spec) {
  if (def.moveAxis === "X") { moveToward(state, level, def, cs, spec.near.x, spec.near.y); return; }
  const nk = navKey(level, state);
  const stale = cs.path.length === 0 || cs.goalKey !== spec.key || cs.navKey !== nk || state.tick - cs.pathTick >= REPATH_TICKS;
  if (stale) {
    const grid = getGrid(level, state, def.w, def.h, safeOf(def, state));
    const me = center(cleanerRect(def, cs));
    const start = nearestPassable(grid, cellOf(grid, me.x, me.y));
    const goal = goalCells(grid, def, spec.box, spec.test, spec.near);
    const path = start >= 0 ? findPath(grid, start, goal) : null;
    cs.path = path || [];
    cs.goalKey = spec.key;
    cs.pathTick = state.tick;
    cs.navKey = nk;
    if (!path) { moveToward(state, level, def, cs, spec.near.x, spec.near.y); return; }   // inaccessible : comportement direct
  }
  if (cs.path.length === 0) { moveToward(state, level, def, cs, spec.near.x, spec.near.y); return; } // déjà au but : on finit en ligne droite
  const grid = getGrid(level, state, def.w, def.h, safeOf(def, state));
  const wp = cellCenter(grid, cs.path[0]);
  moveToward(state, level, def, cs, wp.x, wp.y);
  const me = center(cleanerRect(def, cs));
  if (me.x === wp.x && me.y === wp.y) cs.path.shift();
}

/**
 * Un tick pour tous les Nettoyeurs.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function stepCleaners(state, level, events) {
  for (let i = 0; i < (level.cleaners || []).length; i++) {
    const def = level.cleaners[i];
    const cs = state.cleaners[i];

    if (cs.state === "DORMANT") {
      if (isActivated(def, state)) setState(state, def, cs, "HUNTING", events);
      continue;
    }

    if (cs.state === "HUNTING") {
      const prevTarget = cs.targetId;
      const targetId = chooseTarget(state, level, def, cs);
      // Alerte : il vient de repérer le joueur (son, œil rouge).
      if (targetId === PLAYER && prevTarget !== PLAYER) events.push({ type: "cleanerAlert", tick: state.tick, id: def.id });
      if (targetId === null) continue;                       // rien à chasser : il attend
      if (targetId === PLAYER) {
        // INTERCEPTION : on vise où le joueur SERA à notre arrivée (sa vitesse x par le temps de trajet,
        // plafonné à GAME_RULES.wardenLeadTicks), pas où il est. Sinon un joueur plus rapide nous double toujours.
        const rb = state.robot;
        const me = center(cleanerRect(def, cs));
        const here = center(rb);
        const eta = def.speed > 0 ? Math.floor((Math.abs(here.x - me.x) + Math.abs(here.y - me.y)) / (2 * def.speed)) : 0;
        const lead = Math.min(GAME_RULES.wardenLeadTicks, eta);
        const aim = { x: rb.x + rb.vx * lead, y: rb.y, w: rb.w, h: rb.h };
        const ac = center(aim);
        const grid = getGrid(level, state, def.w, def.h, null);
        steer(state, level, def, cs, {
          key: "p" + cellOf(grid, ac.x, ac.y),
          box: { x: aim.x - def.w, y: aim.y - def.h, w: aim.w + 2 * def.w, h: aim.h + 2 * def.h },
          test: (body) => rectsOverlap(killRect(def, { x: body.x, y: body.y }), aim),
          near: ac,
        });
        continue;
      }
      const carcass = state.carcasses.find((k) => k.id === targetId);
      if (rectsOverlap(reachRect(def, cs), carcass)) {         // au contact : on nettoie
        carcass.phase = "CLEANING";
        carcass.phaseEndTick = state.tick + def.cleanDurationTicks;
        carcass.claimedBy = def.uid;
        cs.stateEndTick = carcass.phaseEndTick;
        setState(state, def, cs, "CLEANING", events);
      } else {
        const c = center(carcass);
        steer(state, level, def, cs, {
          key: "c" + carcass.id + ":" + cellOf(getGrid(level, state, def.w, def.h, null), c.x, c.y),
          box: { x: carcass.x - def.w, y: carcass.y - def.h, w: carcass.w + 2 * def.w, h: carcass.h + 2 * def.h },
          test: (body) => rectsOverlap(reachRect(def, { x: body.x, y: body.y }), carcass),
          near: c,
        });
      }
      continue;
    }

    if (cs.state === "CLEANING") {
      // Immobile. Si la carcasse a disparu (ou a changé de phase), on repart chasser.
      const carcass = state.carcasses.find((k) => k.id === cs.targetId);
      if (!carcass || carcass.phase !== "CLEANING") {
        cs.targetId = null;
        setState(state, def, cs, "HUNTING", events);
      } else if (state.tick >= cs.stateEndTick) {
        startDissolve(state, carcass, CLEANER_DISSOLVE_TICKS, "CLEANER", events);
        cs.targetId = null;
        setState(state, def, cs, "LEAVING", events);
      }
      continue;
    }

    if (cs.state === "LEAVING") {
      const hc = { x: def.home.x + def.w / 2, y: def.home.y + def.h / 2 };
      steer(state, level, def, cs, {
        key: "home",
        box: { x: def.home.x - def.w, y: def.home.y - def.h, w: 3 * def.w, h: 3 * def.h },
        test: (body) => body.x === def.home.x && body.y === def.home.y || (Math.abs(body.x + def.w / 2 - hc.x) < NAV_CELL / 2 && Math.abs(body.y + def.h / 2 - hc.y) < NAV_CELL / 2),
        near: hc,
      });
      if (cs.x === def.home.x && cs.y === def.home.y) setState(state, def, cs, "HUNTING", events);
    }
  }
}

/**
 * Le Warden tue le robot vivant au contact de sa hitbox "kill" (états actifs seulement :
 * un Warden DORMANT est inoffensif). Pas de mort dans le périmètre de sécurité du spawn.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function checkWardenKill(state, level, events) {
  const robot = state.robot;
  if (!robot) return;
  for (let i = 0; i < (level.cleaners || []).length; i++) {
    const def = level.cleaners[i];
    const cs = state.cleaners[i];
    if (def.behavior !== "WARDEN" || cs.state === "DORMANT") continue;
    if (inSafeZone(def, state, center(robot))) continue;
    if (rectsOverlap(killRect(def, cs), robot)) { convertToCarcass(state, "WARDEN", events, level); return; }
  }
}
