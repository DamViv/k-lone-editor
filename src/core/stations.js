// STATIONS D'IMPRESSION (niveaux qui déclarent `stations`, docs/ETUDE-STATIONS.md).
// Chaque station imprime SON robot (un seul vivant à la fois). Station DÉDIÉE (un corps) : réimpression automatique à la mort
// de son robot ; station UNIVERSELLE : le joueur choisit le corps, sans présélection. Budget global d'impressions, plafond
// facultatif par corps ; les robots pré-imprimés sont offerts. Les robots vivants réutilisent la mécanique des robots
// multiples (state.robot = contrôlé, state.others = en veille, ids négatifs pour les pré-imprimés en veille).
// État (sérialisable, absent sans `stations`) : state.stations[i] = { robot: id | null, print: null | { chassis, end } },
// state.budget = { total, per? } (ce qui RESTE).
import { stationDir, setDir } from "./sense.js";
import { getChassis } from "./chassis.js";
import { ROBOT_W, ROBOT_H, REPRINT_TICKS } from "./constants.js";
import { printerBit, selectBit } from "./input.js";
import { rectsOverlap } from "./physics.js";
import { destroyCarcass } from "./carcasses.js";

/**
 * Prépare les stations d'une partie neuve : le robot imprimé au départ (state.robot) appartient à la station du premier
 * pré-imprimé ; les autres pré-imprimés sont posés EN VEILLE sur leur station.
 * @param {Object} state état créé par createGame (robot du départ déjà apparu)
 * @param {Object} level
 */
export function createStations(state, level) {
  state.stations = level.stations.map(() => ({ robot: null, print: null }));
  state.budget = level.budget.per ? { total: level.budget.total, per: { ...level.budget.per } } : { total: level.budget.total };
  const start = level.stations.findIndex((s) => s.pre !== null);
  if (start >= 0) state.stations[start].robot = state.robot.id;        // sans pré-imprimé : aucun robot au départ (WAITING)
  state.others = [];
  let k = 0;
  level.stations.forEach((s, i) => {
    if (i === start || s.pre === null) return;
    const id = -++k;
    const dir = stationDir(state, level, i), bot = makeBot(id, s.pre, s.spawn, dir);   // GRAVITÉ PAR STATION : son propre sens
    setDir(state, bot, dir);
    state.others.push(bot);
    state.stations[i].robot = id;
  });
}

/**
 * Index de la station dont le robot vivant porte l'id `id` (-1 : aucune).
 * @param {Object} state
 * @param {number} id
 * @returns {number}
 */
export const stationOfRobot = (state, id) => (state.stations ? state.stations.findIndex((s) => s.robot === id) : -1);

/**
 * STOCK d'un corps : nombre de robots de ce corps qu'on peut encore imprimer = min(reste du total, reste de son plafond).
 * Un corps sans plafond n'est limité que par le total.
 * @param {Object} state
 * @param {string} chassis
 * @returns {number}
 */
export function stockOf(state, chassis) {
  const b = state.budget;
  if (!b) return 0;
  return b.per && b.per[chassis] !== undefined ? Math.min(b.total, b.per[chassis]) : b.total;
}

/**
 * Décompte UNE impression de `chassis` (total, et plafond du corps s'il en a un). À n'appeler que si stockOf > 0.
 * @param {Object} state
 * @param {string} chassis
 */
export function consumeStock(state, chassis) {
  const b = state.budget;
  b.total--;
  if (b.per && b.per[chassis] !== undefined) b.per[chassis]--;
}

/**
 * Corps qu'une station peut imprimer MAINTENANT côté stock (ordre de `bodies`) : ceux dont le stock est > 0.
 * @param {Object} state
 * @param {Object} level
 * @param {number} i
 * @returns {string[]}
 */
export const printableBodies = (state, level, i) => level.stations[i].bodies.filter((k) => stockOf(state, k) > 0);

/** Robot neuf posé sur le point d'apparition `spawn` de sa station (bas-centre aligné, comme spawnRobot). */
function makeBot(id, chassis, spawn, dir = 1) {
  const def = getChassis(chassis);
  return {
    id, chassis,
    x: spawn.x + (ROBOT_W - def.w) / 2, y: dir === -1 ? spawn.y : spawn.y + ROBOT_H - def.h, w: def.w, h: def.h,   // orienté pour la gravité ACTUELLE
    vx: 0, vy: 0, onGround: false, coyoteTicks: 0, jumpBufferTicks: 0, prevJump: true, facing: 1, alive: true,
  };
}

/** Le robot d'id `id` est-il vivant (contrôlé ou en veille) ? */
const isAlive = (state, id) => (state.robot !== null && state.robot.id === id) || state.others.some((o) => o.id === id);

/**
 * La station n°i est-elle VERROUILLÉE ? (elle déclare `unlock` : un point de contrôle qu'aucun robot n'a encore touché)
 * @param {Object} state
 * @param {Object} level
 * @param {number} i
 * @returns {boolean}
 */
export const stationLocked = (state, level, i) => {
  const u = level.stations[i].unlock;
  return u >= 0 && !(state.checkpoints[u] && state.checkpoints[u].reached);
};

/**
 * La station n°i peut-elle imprimer le corps `chassis` MAINTENANT ? (règle 1 : débloquée, son robot ne vit pas, aucune
 * impression en cours, corps de la station, stock > 0).
 * @param {Object} state
 * @param {Object} level
 * @param {number} i
 * @param {string} chassis
 * @returns {boolean}
 */
export function canPrint(state, level, i, chassis) {
  const st = state.stations[i];
  return !stationLocked(state, level, i) && st.robot === null && st.print === null && level.stations[i].bodies.includes(chassis) && stockOf(state, chassis) > 0;
}

/**
 * Lance l'impression de `chassis` à la station n°i : le stock est décompté TOUT DE SUITE, le robot sort REPRINT_TICKS plus tard.
 * @returns {boolean} false si refusée (canPrint faux)
 */
export function startPrint(state, level, i, chassis, events) {
  if (!canPrint(state, level, i, chassis)) return false;
  consumeStock(state, chassis);
  state.stations[i].print = { chassis, endTick: state.tick + REPRINT_TICKS };
  events.push({ type: "printStarted", tick: state.tick, station: i, chassis, endTick: state.tick + REPRINT_TICKS });
  return true;
}

/**
 * Stations dont le robot vient de mourir : elles redeviennent libres. AUCUNE impression ne part toute seule (décision du
 * 14/12/2026 : le joueur touche toujours la station pour imprimer). Appelée dans le tick de la mort (game.js, avant
 * « Mort ce tick ? ») et au début de stepStations.
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function releaseStations(state, level, events) {
  state.stations.forEach((st, i) => {
    if (st.robot !== null && !isAlive(state, st.robot)) {
      st.robot = null;
      events.push({ type: "stationFreed", tick: state.tick, station: i });
    }
  });
}

/**
 * Au moins une station peut-elle imprimer un de ses corps maintenant ? (règle 1, sur toutes les stations)
 * @param {Object} state
 * @param {Object} level
 * @returns {boolean}
 */
export const anyPrintable = (state, level) => level.stations.some((s, i) => s.bodies.some((k) => canPrint(state, level, i, k)));

/**
 * PLUS AUCUN ROBOT VIVANT (règle 6) : décide de la suite, après les impressions automatiques de ce tick.
 *  - une impression est en cours → REPRINTING : on attend la plus proche (state.spawn / reprintEndTick la désignent, pour
 *    l'animation actuelle) ;
 *  - sinon, une station peut imprimer → WAITING : le jeu est FIGÉ jusqu'à un ordre d'impression valide (aucun tick consommé) ;
 *  - sinon → LOST (équipe épuisée).
 * @param {Object} state
 * @param {Object} level
 * @param {Object[]} events
 */
export function afterWipe(state, level, events) {
  if (waitNextPrint(state, level)) {
    state.phase = "REPRINTING";
    events.push({ type: "reprintStarted", tick: state.tick, endTick: state.reprintEndTick });
  } else if (anyPrintable(state, level)) {
    state.phase = "WAITING";
    events.push({ type: "stationsWaiting", tick: state.tick });
  } else {
    state.phase = "LOST";
    events.push({ type: "levelLost", tick: state.tick, deaths: state.deaths });
  }
}

/** Impression en cours la plus proche de sa fin (à égalité : la première station) → state.spawn, reprintEndTick. false : aucune. */
function waitNextPrint(state, level) {
  let best = -1;
  state.stations.forEach((st, i) => { if (st.print && (best < 0 || st.print.endTick < state.stations[best].print.endTick)) best = i; });
  if (best < 0) return false;
  const sp = level.stations[best].spawn;
  state.spawn = { x: sp.x, y: sp.y };
  state.reprintEndTick = state.stations[best].print.endTick;
  return true;
}

/**
 * Phase WAITING (aucun robot vivant, rien en cours) : le monde est figé et le tick n'avance pas. Seuls les ordres d'impression
 * sont lus ; le premier valide lance l'impression et la partie repart (REPRINTING) au tick suivant.
 * @param {Object} state
 * @param {Object} level
 * @param {{prHeld:number, prNow:number, selHeld:number, selNow:number}} keys
 * @param {Object[]} events
 */
export function stepWaiting(state, level, keys, events) {
  stepStations(state, level, keys, events);
  if (waitNextPrint(state, level)) {
    state.phase = "REPRINTING";
    events.push({ type: "reprintStarted", tick: state.tick, endTick: state.reprintEndTick });
  }
}

/**
 * Un tick des stations (niveaux à `stations` seulement), après la lecture des entrées :
 *  1. les stations dont le robot est mort redeviennent libres (releaseStations, filet de sécurité) ;
 *  2. ordre d'impression : PRINTER_i et SELECT_j tenus ENSEMBLE, l'un des deux venant d'être enfoncé (front montant de la
 *     combinaison) = imprimer le j-ième corps de la station i ; PRINTER_i seul suffit s'il ne reste du stock que pour un
 *     seul de ses corps. Aucune présélection ;
 *  3. impressions terminées : le robot sort sur sa station (une carcasse qui s'y trouve est recyclée ; un robot vivant qui
 *     occupe la place la fait ATTENDRE). Il est contrôlé s'il n'y a plus aucun robot vivant, sinon il attend en veille.
 * @param {Object} state
 * @param {Object} level
 * @param {{prHeld:number, prNow:number, selHeld:number, selNow:number}} keys bits PRINTER/SELECT tenus et enfoncés ce tick
 * @param {Object[]} events
 */
export function stepStations(state, level, keys, events) {
  const n = level.stations.length;
  releaseStations(state, level, events);

  for (let i = 0; i < n; i++) {
    if (!(keys.prHeld & printerBit(i))) continue;
    const bodies = level.stations[i].bodies;
    let j = -1;
    for (let b = 0; b < bodies.length; b++) if (keys.selHeld & selectBit(b)) { j = b; break; }
    if (j >= 0) {
      if ((keys.prNow & printerBit(i)) || (keys.selNow & selectBit(j))) startPrint(state, level, i, bodies[j], events);
    } else if (keys.prNow & printerBit(i)) {
      const ok = printableBodies(state, level, i);
      if (ok.length === 1) startPrint(state, level, i, ok[0], events);
    }
    break;                                                   // une seule station par tick (la première tenue)
  }

  for (let i = 0; i < n; i++) {
    const st = state.stations[i];
    if (st.print === null || state.tick < st.print.endTick) continue;
    const dir = stationDir(state, level, i), bot = makeBot(state.nextId, st.print.chassis, level.stations[i].spawn, dir);   // GRAVITÉ PAR STATION
    setDir(state, bot, dir);
    // Un robot VIVANT (d'une autre station) occupe la place : l'impression ATTEND qu'il s'en aille (jamais de robot vivant détruit).
    if ((state.robot && rectsOverlap(state.robot, bot)) || state.others.some((o) => rectsOverlap(o, bot))) {
      if (state.tick === st.print.endTick) events.push({ type: "printBlocked", tick: state.tick, station: i });
      continue;
    }
    state.nextId++;
    // Une carcasse sur la station est recyclée (comme au point d'apparition habituel) : sinon le robot naîtrait dans un solide.
    for (const c of state.carcasses.slice()) if (rectsOverlap(bot, c)) destroyCarcass(state, c, "SPAWN_CLEARED", events);
    st.print = null;
    st.robot = bot.id;
    if (state.robot === null) state.robot = bot;
    else state.others.push(bot);
    events.push({ type: "stationPrinted", tick: state.tick, station: i, id: bot.id, chassis: bot.chassis, x: bot.x, y: bot.y });
  }
}
