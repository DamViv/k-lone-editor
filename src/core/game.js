// Gestionnaire de partie : spawn, réimpression à ticks fixes, verrou d'autodestruction,
// quota de carcasses, compteur de morts, victoire, redémarrage.
// Pur : aucun DOM, aucun temps réel, aucun hasard. Les EFFETS VISUELS ne sont pas ici :
// on émet des événements (tableau `events`) que render/ et platform/ consomment.
//
// ÉVÉNEMENTS ÉMIS (type -> données) :
//   chassisSelected  {tick, chassis}                le joueur a choisi le prochain corps (SWAP)
//   robotSpawned     {tick, x, y, first}            nouveau clone actif (first = 1re apparition)
//   robotDied        {tick, cause, carcassId|null, x, y, w, h}   -> éjection du Noyau
//   reprintStarted   {tick, endTick}                début de la réimpression (24 ticks)
//   carcassDissolving{tick, id, endTick, reason}    début du fondu (QUOTA, PURGE...)
//   carcassDestroyed {tick, id, reason, x, y, w, h} carcasse retirée : libère un slot du quota
//                    (reason : QUOTA, FALL = tombée dans le vide, EXIT_CLEARED, SPAWN_CLEARED, PURGE...)
//   jump, gravityFlipped                            (émis par robot.js)
//   levelWon         {tick, deaths}
//   levelLost        {tick, deaths}                 équipe finie épuisée : le dernier robot est mort (phase LOST, partie figée)
//
//   printerSelected  {tick, index, x, y}            le joueur a choisi OÙ imprimer le prochain robot
//   recStarted {tick,id,max}, recCanceled {tick,id,reason}, recDenied {tick,id}, loopStarted {tick,id,ticks}, loopStopped {tick,id},
//   loopBlocked {tick,id}                           BOUCLES (loops.js, niveaux à `loops` seulement)
//   robotHung   {tick,id,x,y}                       FIL (robot.js / tether.js, niveaux à `tether` seulement) : chute arrêtée par le
//                                                    fil sans appui, robot figé pour toujours (seul ⏻ le libère)
//   carcassSwing {tick,id,x,y}                     FIL (carcasses.js) : une carcasse qui tombe est arrêtée par son fil sans appui
//   carcassHung {tick,id,x,y,swingTicks}           FIL (swing.js) : une carcasse qui se balançait (robot tué en plein balancement, ou
//                                                    chute arrêtée par son fil) a fini son arc, elle est figée au bout de son fil
//   carcassLanded {tick,id,x,y}                    FIL (swing.js) : une carcasse qui se balançait s'est POSÉE : carcasse au sol ordinaire
// Le monde (pièges, triggers, Nettoyeurs, purge) est dans stepWorld ; voir traps.js et cleaners.js.
// Événements en plus (Phase 5) : triggerFired {id, by}, trapChanged {id, trapType, state},
// cleanerState {id, state}.

import { dirOf } from "./sense.js";
import { REPRINT_TICKS, MAX_CARCASSES, QUOTA_FADE_TICKS, GAME_RULES, EXIT_INSET } from "./constants.js";
import { tetherBeginTick, tetherEndTick } from "./tether.js";
import { INPUT, SELECT_MASK, selectBit, PRINTER_MASK, printerBit, swapLeftRight } from "./input.js";
import { stepGates } from "./gates.js";
import { createInitialState } from "./state.js";
import { rectsOverlap } from "./physics.js";
import { spawnRobot, stepRobot, convertToCarcass, removeRobot, isOutOfBounds } from "./robot.js";
import { createSquad, switchRobot, carrySnapshot, stepCarry, stepIdleRobots, checkIdleRobots, stepCrush } from "./squad.js";
import { createStations, stepStations, releaseStations, afterWipe, stepWaiting } from "./stations.js";
import { pressRec, recordStep, cancelRec, stepLoops, stopLoop } from "./loops.js";
import { stepCarcasses, isCarcassOutOfBounds, destroyCarcass, startDissolve } from "./carcasses.js";
import { stepTriggers, stepCrumbles, updateTraps, checkHazards, stepPurgeZones, stepPlates, stepCheckpoints } from "./traps.js";
import { stepCleaners, checkWardenKill } from "./cleaners.js";
export { destroyCarcass, startDissolve };

/**
 * Le robot est-il VRAIMENT dans la porte ? Son centre doit être dans l'arche (à EXIT_INSET des bords) et à sa hauteur.
 * (Avant : il suffisait que les deux rectangles se touchent, donc un robot collé à côté de la porte gagnait.)
 * @param {{x:number,y:number,w:number,h:number}} robot
 * @param {{x:number,y:number,w:number,h:number}} exit
 * @returns {boolean}
 */
export function robotAtExit(robot, exit) {
  const cx = robot.x + robot.w / 2, cy = robot.y + robot.h / 2;
  const inset = Math.min(EXIT_INSET, exit.w / 4);
  return cx >= exit.x + inset && cx <= exit.x + exit.w - inset && cy >= exit.y && cy <= exit.y + exit.h;
}

/**
 * L'imprimante n°i est-elle utilisable ? Le départ toujours ; un checkpoint dès qu'on l'a atteint.
 * @param {Object} state
 * @param {number} i
 * @returns {boolean}
 */
export function printerUnlocked(state, i) {
  return i === 0 || !!(state.checkpoints[i - 1] && state.checkpoints[i - 1].reached);
}

/**
 * Choisit l'imprimante n°i : le PROCHAIN robot sera imprimé là. Sans effet si elle n'existe pas, est encore verrouillée
 * ou est déjà choisie. Le robot vivant n'est pas touché.
 * @returns {boolean} true si le choix a changé
 */
export function selectPrinter(state, level, i, events) {
  const printers = level.printers || [];
  if (i < 0 || i >= printers.length || !printerUnlocked(state, i) || i === state.printer) return false;
  state.printer = i;
  state.spawn = { x: printers[i].spawn.x, y: printers[i].spawn.y };
  events.push({ type: "printerSelected", tick: state.tick, index: i, x: state.spawn.x, y: state.spawn.y });
  return true;
}

/**
 * Crée une partie neuve : robot déjà apparu au SpawnPoint, aucun écran de chargement.
 * @param {Object} level Niveau statique (spawn, exit, terrain, width, seed...).
 * @param {Object[]} [events] Reçoit l'événement robotSpawned.
 * @returns {Object} GameState
 */
export function createGame(level, events = []) {
  const state = createInitialState(level);
  if (level.stations) state.printer = level.stations.findIndex((s) => s.pre !== null);   // stations : on part de celle du 1er pré-imprimé
  const empty = !!level.stations && state.printer < 0;
  if (empty) {
    // DÉMARRAGE SANS ROBOT (21/12/2026) : aucun pré-imprimé ; la partie démarre FIGÉE (WAITING) jusqu'au premier ordre
    // d'impression, qui compte dans la réserve. Gravité de la première station (une seule pour tout le niveau).
    state.printer = 0;
    state.gravityDir = level.printers[0].gravity || 1;
  } else spawnAt(state, level, events, true);
  if (level.squad) createSquad(state, level);       // robots multiples : les robots en veille déjà posés dans le niveau
  if (level.stations) createStations(state, level); // stations : robot du départ relié à sa station, autres pré-imprimés en veille
  if (empty) { state.phase = "WAITING"; events.push({ type: "stationsWaiting", tick: state.tick }); }
  if (level.loops) state.prevRec = false;           // BOUCLES : front montant de REC (champ absent ailleurs : hashes inchangés)
  return state;
}

/**
 * Recommence le niveau : nouvel état, carcasses effacées, compteur de morts remis à 0.
 * (Choix de score : "recommencer" = nouvelle tentative propre, donc 0 mort.)
 * @param {Object} level
 * @param {Object[]} [events]
 * @returns {Object} nouveau GameState
 */
export function restartLevel(level, events = []) {
  return createGame(level, events);
}

/**
 * L'autodestruction est-elle utilisable ? (grise le bouton tactile pendant la réimpression)
 * @param {Object} state
 * @returns {boolean}
 */
export function canSuicide(state) {
  return state.phase === "PLAYING" && state.robot !== null && !state.transit;
}

/**
 * ROBOTS MULTIPLES : ordre STABLE des robots vivants (celui de la colonne) : le robot imprimé d'abord (id > 0, par id croissant),
 * puis les robots posés dans le niveau dans l'ordre du fichier (-1, -2, -3…). Ne dépend pas du robot contrôlé.
 * @param {Object} state
 * @returns {Object[]} robots vivants (contrôlé compris) ; vide hors des niveaux à plusieurs robots
 */
export function squadOrder(state) {
  if (!state || !state.others) return [];
  const all = state.robot ? [state.robot, ...state.others] : state.others.slice();
  const rank = (id) => (id > 0 ? id : 1e9 - id);
  return all.sort((a, b) => rank(a.id) - rank(b.id));
}

/**
 * Prend directement le robot n°i de squadOrder (i = plus petit bit SELECT tenu). Même résultat que k appuis sur SWAP (même file
 * de veille), mais en UN changement : un seul événement robotSwitched, aucun robot intermédiaire. Comme après SWAP : le robot
 * quitté s'arrête, le nouveau ne saute pas avec un SAUT déjà enfoncé. Robot absent ou déjà contrôlé : rien.
 */
function pickRobot(state, sel, events) {
  let i = 0;
  while (i < 4 && !(sel & selectBit(i))) i++;
  const target = squadOrder(state)[i];
  if (!target || target === state.robot) return;
  const queue = [state.robot, ...state.others], k = queue.indexOf(target), prev = state.robot;
  prev.vx = 0;
  state.robot = target;
  state.others = queue.slice(k + 1).concat(queue.slice(0, k));
  target.prevJump = true;
  stopLoop(state, target, events);                 // BOUCLES : reprendre un robot rejoué arrête sa boucle
  events.push({ type: "robotSwitched", tick: state.tick, from: prev.id, to: target.id });
}

/**
 * Avance la partie d'UN tick.
 * Ordre : fin des fondus -> (réimpression | robot : entrées, mort, sortie).
 * @param {Object} state Modifié en place (cloner avant si besoin).
 * @param {Object} level
 * @param {number} input Masque INPUT.
 * @param {Object[]} events
 */
export function stepGame(state, level, input, events) {
  if (!level.tether) { stepTick(state, level, input, events); return; }
  // FIL V2a : centres du début du tick retenus (hors état), coins enroulés mis à jour à la fin du tick (src/core/tether.js).
  tetherBeginTick(state, level);
  stepTick(state, level, input, events);
  tetherEndTick(state, level);
}

/** Un tick (corps de stepGame). */
function stepTick(state, level, input, events) {
  if (dirOf(state, state.robot) < 0) input = swapLeftRight(input);   // SENS PAR CORPS : celui du robot contrôlé       // gravité inversée au début du tick : ◀ ▶ échangés (input.js)
  if (state.phase === "WON" || state.phase === "LOST") return; // partie figée après la victoire, ou quand l'équipe finie est épuisée
  if (state.phase === "WAITING") {                             // STATIONS : plus aucun robot, on attend le choix (monde figé, tick inchangé)
    const prHeld = input & PRINTER_MASK, selHeld = input & SELECT_MASK;
    const keys = { prHeld, prNow: prHeld & ~state.prevPrinter, selHeld, selNow: selHeld & ~state.prevSelect };
    state.prevPrinter = prHeld; state.prevSelect = selHeld;
    stepWaiting(state, level, keys, events);
    return;
  }
  state.tick++;

  // 1. Carcasses dont le fondu est terminé : retirées (le robot dessus tombera ce tick).
  for (let i = 0; i < state.carcasses.length; ) {
    const c = state.carcasses[i];
    if (c.phase === "DISSOLVING" && state.tick >= c.phaseEndTick) destroyCarcass(state, c, c.dissolveReason || "DISSOLVE", events);
    else i++;
  }

  // 2. Verrou d'autodestruction : seulement sur FRONT MONTANT, jamais pendant la
  //    réimpression. Garder le doigt appuyé à travers la réimpression ne retue donc pas le clone.
  const suicideHeld = (input & INPUT.SUICIDE) !== 0;
  const suicideNow = suicideHeld && !state.prevSuicide;
  state.prevSuicide = suicideHeld;

  // 2b'. BOUCLES (niveaux à `loops` seulement) : front montant de REC = enregistrer le robot contrôlé, ou lancer sa boucle.
  //      AVANT le changement de robot (19/12/2026) : REC et SWAP dans le même tick = REC agit sur le robot qu'on quitte (avant,
  //      l'enregistrement se terminait sur le robot DÉJÀ changé, qui recevait le trajet de l'autre).
  if (level.loops) {
    const recHeld = (input & INPUT.REC) !== 0;
    if (recHeld && !state.prevRec) pressRec(state, level, events);
    state.prevRec = recHeld;
  }

  // 2b. Choix du PROCHAIN corps à imprimer (front montant de SWAP) : on cycle dans le roster du niveau.
  const swapHeld = (input & INPUT.SWAP) !== 0;
  const swapNow = swapHeld && !state.prevSwap;
  state.prevSwap = swapHeld;
  const roster = level.roster || ["RUNNER"];
  // ROBOTS MULTIPLES : SWAP + SELECT_i tenus ensemble (front montant de SWAP) = prendre DIRECTEMENT le i-ème robot vivant, dans
  // l'ordre stable de la colonne (squadOrder), en un seul changement. Robot absent ou déjà contrôlé : rien, aucun événement.
  // Les bits SELECT de ce tick sont alors consommés (ni choix du prochain corps, ni station).
  const robotPick = !!state.others && swapHeld && (input & SELECT_MASK) !== 0;
  if (robotPick) {
    if (swapNow && state.robot && !state.transit) pickRobot(state, input & SELECT_MASK, events);
  } else if (state.others && state.robot) {
    // ROBOTS MULTIPLES : avec un robot vivant, SWAP (E / Tab) change de robot contrôlé au lieu du prochain corps.
    if (swapNow && !state.transit) switchRobot(state, events);
  } else if (swapNow && roster.length > 1 && !state.team) {
    const i = roster.indexOf(state.nextChassis);
    state.nextChassis = roster[(i + 1) % roster.length];
    events.push({ type: "chassisSelected", tick: state.tick, chassis: state.nextChassis });
  } else if (swapNow && state.team && state.team.left && state.nextChassis !== null) {
    // Équipe FREE : on cycle parmi les châssis dont il reste au moins un robot (ORDERED : le choix est désactivé).
    const i = roster.indexOf(state.nextChassis);
    for (let j = 1; j < roster.length; j++) {
      const k = roster[(i + j) % roster.length];
      if (state.team.left[(i + j) % roster.length] > 0) { state.nextChassis = k; events.push({ type: "chassisSelected", tick: state.tick, chassis: k }); break; }
    }
  }

  // 2c. Choix DIRECT du corps n°i (toucher son icône dans le bandeau) : front montant, sans effet si l'index n'existe pas.
  const selHeld = robotPick ? 0 : input & SELECT_MASK;
  const selNow = selHeld & ~state.prevSelect;
  state.prevSelect = selHeld;
  const prHeld = input & PRINTER_MASK;
  const prNow = prHeld & ~state.prevPrinter;
  state.prevPrinter = prHeld;
  // STATIONS : PRINTER_i + SELECT_j = « imprimer le corps j à la station i » (aucun corps ni imprimante présélectionnés).
  if (level.stations) stepStations(state, level, { prHeld, prNow, selHeld, selNow }, events);
  for (let i = 0; i < 4 && selNow && !level.stations; i++) {
    if (!(selNow & selectBit(i))) continue;
    const k = roster[i];
    // Équipe : ORDERED n'accepte aucun choix ; FREE seulement un châssis dont il reste un robot.
    const allowed = !state.team || (state.team.left && state.nextChassis !== null && state.team.left[i] > 0);
    if (k && k !== state.nextChassis && allowed) {
      state.nextChassis = k;
      events.push({ type: "chassisSelected", tick: state.tick, chassis: k });
    }
    break;
  }

  // 2d. Choix de L'ENDROIT où imprimer (front montant) : l'imprimante n°i, ou la suivante parmi celles débloquées.
  if (prNow && !level.stations) {
    const printers = level.printers || [];
    if (prNow & INPUT.PRINTER_NEXT) {
      for (let k = 1; k <= printers.length; k++) {
        const j = (state.printer + k) % printers.length;
        if (printerUnlocked(state, j)) { selectPrinter(state, level, j, events); break; }
      }
    } else {
      for (let i = 0; i < 5; i++) if (prNow & printerBit(i)) { selectPrinter(state, level, i, events); break; }
    }
  }

  // 3. Réimpression : le robot n'existe pas, on attend un nombre FIXE de ticks.
  if (state.phase === "REPRINTING") {
    stepWorld(state, level, events); // le monde continue de tourner pendant l'impression (Nettoyeurs, chute...)
    if (level.stations) {            // STATIONS : le robot est sorti de sa station dans stepStations, plus haut dans ce tick
      if (state.robot) { state.phase = "PLAYING"; state.reprintEndTick = -1; }
    } else if (state.tick >= state.reprintEndTick) spawnAt(state, level, events, false);
    return;
  }

  // 4. Robot vivant.
  const start = events.length;
  if (!state.transit) {                                                                                     // capturé : le robot n'obéit plus
    const snap = state.others ? carrySnapshot(state) : null;                                              // portage : qui porte qui, AVANT
    stepRobot(state, level, suicideNow ? input : input & ~INPUT.SUICIDE, events);
    if (level.loops) stepLoops(state, level, events);                                                      // BOUCLES : rejeu (avant le portage)
    if (snap) stepCarry(state, level, snap);                                                                // PORTAGE avec inertie
  }
  if (state.others) stepIdleRobots(state, level, events);                                                   // robots en veille : gravité
  if (state.others) stepCrush(state, events, level);                                                               // ÉCRASEMENT (avant les dangers)

  // Le monde : triggers, pièges, Nettoyeurs, purge, chute des carcasses.
  // Si plusieurs causes de mort tombent dans le même tick, la PREMIÈRE gagne (convertToCarcass
  // est idempotent) : l'ordre dans stepWorld fixe la priorité (piège avant Warden).
  stepWorld(state, level, events);
  if (state.others) checkIdleRobots(state, level, events);                  // dangers des robots en veille (mêmes règles)

  // Chute hors du monde.
  if (state.robot && isOutOfBounds(state.robot, level)) {
    if (GAME_RULES.fallLeavesCarcass) convertToCarcass(state, "FALL", events, level);
    else removeRobot(state, "FALL", events);
  }

  // Robots en veille morts ce tick (dangers, Warden, chute, porte) : compteur et quota, sans réimpression.
  if (state.others) {
    let n = 0;
    for (let k = start; k < events.length; k++) if (events[k].type === "robotDied" && events[k].idle) n++;
    if (n) { state.deaths += n; enforceQuota(state, level, events); }
  }

  if (level.stations) releaseStations(state, level, events);              // STATIONS : morts de ce tick, stations libérées

  // Mort ce tick ?
  if (!state.robot) {
    if (state.rec) cancelRec(state, events, "DEATH");                    // BOUCLES : le robot enregistré est mort
    // ROBOTS MULTIPLES : s'il reste un robot vivant, on en prend le contrôle (pas de réimpression).
    if (state.others && state.others.length) {
      state.deaths++;
      enforceQuota(state, level, events);
      // BOUCLES : d'abord un robot NON rejoué ; s'il n'y a que des robots rejoués, on en prend un et sa boucle s'arrête.
      const k = Math.max(0, state.others.findIndex((o) => !o.loop));
      state.robot = state.others.splice(k, 1)[0];
      stopLoop(state, state.robot, events);
      state.robot.prevJump = true;
      events.push({ type: "robotSwitched", tick: state.tick, from: null, to: state.robot.id });
      return;
    }
    if (level.stations) {                // STATIONS : plus aucun robot vivant → attendre une impression, le choix du joueur, ou perdre
      state.deaths++;
      enforceQuota(state, level, events);
      afterWipe(state, level, events);
      return;
    }
    onRobotDied(state, level, events, start);
    return;
  }

  if (state.rec) recordStep(state, level, events);                        // BOUCLES : position de fin de tick du robot enregistré

  // Victoire : robot vivant DANS la porte (centre dans l'arche), après les contrôles de mort (la mort prime).
  // (Robots multiples : il suffit qu'UN robot vivant, contrôlé ou en veille, soit dans la porte.)
  if (!state.transit && state.exit.open && (robotAtExit(state.robot, level.exit) || (state.others && state.others.some((o) => robotAtExit(o, level.exit))))) {
    state.phase = "WON";
    state.winTick = state.tick;
    events.push({ type: "levelWon", tick: state.tick, deaths: state.deaths });
  }
}

/**
 * Un tick du monde (indépendant du robot : il tourne aussi pendant la réimpression).
 * Ordre FIXE (déterminisme) : plaques/portes -> checkpoints -> triggers -> sol friable sous les pieds -> pièges (minuteries) -> dangers -> Nettoyeurs ->
 * contact Warden -> zones de purge -> carcasses (chute, vide, porte).
 */
function stepWorld(state, level, events) {
  stepPlates(state, level, events);
  stepCheckpoints(state, level, events);
  stepTriggers(state, level, events);
  stepCrumbles(state, level, events);              // sol friable : armé par un robot posé dessus
  updateTraps(state, level, events);
  stepGates(state, level, events);                 // portails / inverseurs : capture, transit, arrivée
  if (!state.transit) checkHazards(state, level, events);               // en transit, le robot est INVULNÉRABLE
  stepCleaners(state, level, events);
  if (!state.transit) checkWardenKill(state, level, events);
  stepPurgeZones(state, level, events);
  updateCarcasses(state, level, events);
}

/**
 * Un tick de dynamique des carcasses : chute, retrait de celles sorties du monde
 * (poussées dans le vide) et de celles qui entrent dans la porte.
 */
function updateCarcasses(state, level, events) {
  stepCarcasses(state, level, events);
  for (const c of state.carcasses.slice()) {
    if (isCarcassOutOfBounds(c, level)) destroyCarcass(state, c, "FALL", events);
    else if (rectsOverlap(c, level.exit)) destroyCarcass(state, c, "EXIT_CLEARED", events);
  }
}

/** Fait apparaître le clone au SpawnPoint (efface les carcasses qui le bloquent). */
function spawnAt(state, level, events, first) {
  // Le robot reprend la gravité de l'IMPRIMANTE d'où il sort (normale, ou inversée si elle est fixée au plafond).
  // Plusieurs robots (squad ou stations) : UN seul sens de gravité pour tout le niveau, pris à la première impression ;
  // les impressions suivantes gardent la gravité ACTUELLE (docs/ETUDE-GRAVITE-PORTAILS.md §9).
  if (first || !(level.squad || level.stations)) state.gravityDir = ((level.printers || [])[state.printer] || {}).gravity || 1;
  state.transit = null; state.gateLock = false;
  const robot = spawnRobot(state, level, state.nextChassis);
  if (state.team) consumeTeamBody(state, level);
  // Cas limite "spawn bloqué" : une carcasse qui chevauche le clone est recyclée.
  // Sinon le robot apparaîtrait coincé DANS un solide.
  for (const c of state.carcasses.slice()) {
    if (rectsOverlap(robot, c)) destroyCarcass(state, c, "SPAWN_CLEARED", events);
  }
  state.phase = "PLAYING";
  state.reprintEndTick = -1;
  events.push({ type: "robotSpawned", tick: state.tick, x: robot.x, y: robot.y, first });
}

/**
 * Équipe finie : le robot qui vient d'être imprimé quitte la réserve, et `nextChassis` désigne le suivant (null : plus personne).
 * ORDERED : le suivant est imposé par l'ordre de la liste. FREE : on garde le choix du joueur s'il en reste, sinon le premier disponible.
 * @param {Object} state
 * @param {Object} level
 */
function consumeTeamBody(state, level) {
  const team = state.team, roster = level.roster;
  if (team.left) {
    const i = roster.indexOf(state.nextChassis);
    team.left[i]--;
    if (team.left[i] <= 0) {
      const j = team.left.findIndex((n) => n > 0);
      state.nextChassis = j >= 0 ? roster[j] : null;
    }
  } else {
    team.next++;
    state.nextChassis = team.next < level.team.bodies.length ? level.team.bodies[team.next] : null;
  }
}

/** Après une mort : compteur, nettoyage de la porte, quota, lancement de la réimpression (ou fin de partie si l'équipe est épuisée). */
function onRobotDied(state, level, events, start) {
  state.deaths++;
  enforceQuota(state, level, events);
  if (state.team && state.nextChassis === null) {      // le dernier robot de l'équipe est mort (chute comprise) : pas de réimpression
    state.phase = "LOST";
    events.push({ type: "levelLost", tick: state.tick, deaths: state.deaths });
    return;
  }
  state.phase = "REPRINTING";
  state.reprintEndTick = state.tick + REPRINT_TICKS;
  events.push({ type: "reprintStarted", tick: state.tick, endTick: state.reprintEndTick });
}

/**
 * Quota : au plus MAX_CARCASSES carcasses ACTIVES (celles en fondu ne comptent plus).
 * Règle : la plus ancienne est évincée, mais on préfère une carcasse que PERSONNE ne vise
 * (claimedBy === null) : un Nettoyeur au travail ne perd pas sa cible à cause du quota.
 */
function enforceQuota(state, level, events) {
  const max = level.maxCarcasses === undefined ? MAX_CARCASSES : level.maxCarcasses;
  for (;;) {
    const active = state.carcasses.filter((c) => c.phase !== "DISSOLVING");
    if (active.length <= max) return;
    const victim = active.find((c) => c.claimedBy === null) || active[0];
    startDissolve(state, victim, QUOTA_FADE_TICKS, "QUOTA", events);
  }
}
