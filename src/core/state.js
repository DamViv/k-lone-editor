import { tempoFlip } from "./tempo.js";
// Schéma de l'état de la simulation + utilitaires (création, clonage, sérialisation, hash).
// RÈGLE : ce fichier est du JS pur, sans DOM, sans Math.random, sans Date.

/**
 * Rectangle en unités de simulation (1/16 px). Origine en haut à gauche.
 * @typedef {{x:number, y:number, w:number, h:number}} Rect
 */

/**
 * @typedef {Object} Robot
 * @property {number} id
 * @property {string} chassis      Clé de la table des châssis ("RUNNER").
 * @property {number} x @property {number} y @property {number} w @property {number} h
 * @property {number} vx @property {number} vy   Vitesses en sous-pixels/tick.
 * @property {boolean} onGround
 * @property {boolean} prevJump        Bouton saut maintenu au tick précédent (détection du front montant).
 * @property {number} coyoteTicks      Ticks restants où le saut reste permis après avoir quitté le sol.
 * @property {number} jumpBufferTicks  Ticks restants où un appui saut est mémorisé.
 * @property {number} facing           -1 gauche, 1 droite.
 * @property {boolean} alive
 */

/**
 * @typedef {Object} Carcass
 * @property {number} id
 * @property {string} chassis
 * @property {number} x @property {number} y @property {number} w @property {number} h  Rectangle physique (tombe, se pose, peut être poussé).
 * @property {number} vy                Vitesse de chute (1/16 px/tick), 0 quand posée.
 * @property {boolean} pushable         Peut être poussée par le robot (copié du châssis).
 * @property {number} bornTick          Tick de la mort.
 * @property {boolean} purgeable        Copié depuis le châssis (isPurgeable()).
 * @property {number} immuneUntilTick   Non ciblable avant ce tick.
 * @property {number|null} claimedBy    id du CleanerBot qui la vise (verrou de cible).
 * @property {"SOLID"|"CLEANING"|"DISSOLVING"} phase  Elle reste solide jusqu'à la fin de DISSOLVING.
 * @property {number} phaseEndTick      Tick de fin de la phase courante (-1 si aucune).
 */

/**
 * @typedef {Object} Trap
 * @property {string} id               Identifiant JSON (relié aux triggers).
 * @property {"CRUMBLE"|"LASER"|"GRAVITY_FLIP"} type
 * @property {Rect} rect
 * @property {"IDLE"|"ARMED"|"ACTIVE"|"DONE"} state
 * @property {number} stateEndTick     Tick du prochain changement d'état (-1 si aucun).
 * @property {Object} params           Paramètres du JSON (délais, couleur de départ...).
 */

/**
 * @typedef {Object} Trigger
 * @property {string} id
 * @property {Rect} rect               Zone invisible.
 * @property {string[]} trapIds        Pièges reliés.
 * @property {boolean} fired           Tire une seule fois.
 */

/**
 * @typedef {Object} CleanerBot
 * @property {number} id
 * @property {"JANITOR"|"WARDEN"} behavior
 * @property {"DORMANT"|"HUNTING"|"CLEANING"|"LEAVING"} state
 * @property {number} x @property {number} y @property {number} w @property {number} h
 * @property {number} vx @property {number} vy
 * @property {number|null} targetId    Carcasse (ou robot) ciblé.
 * @property {number} stateEndTick
 * @property {Object} params           speed, detectionRadius, cleanDurationTicks, targetPriority, spawnSafeRadius, activation.
 */

/**
 * @typedef {Object} PurgeZone
 * @property {string} id
 * @property {Rect} rect
 * @property {number} dissolveDelayTicks
 */

/**
 * État MUTABLE de la partie. Tout ce qui change au fil des ticks est ici.
 * @typedef {Object} GameState
 * @property {number} tick
 * @property {number} rng              État du PRNG mulberry32 (entier 32 bits non signé).
 * @property {number} nextId           Compteur d'identifiants d'entités.
 * @property {"PLAYING"|"REPRINTING"|"WON"|"LOST"} phase   LOST : l'équipe finie est épuisée (partie figée, comme WON)
 * @property {{next:number}|{left:number[]}} [team]  Équipe finie : présent seulement si le niveau a un champ `team`.
 * @property {number} reprintEndTick   Fin de la réimpression (-1 si aucune).
 * @property {1|-1} gravityDir         1 = vers le bas, -1 = inversée.
 * @property {number} deaths           Compteur de morts (score).
 * @property {boolean} prevSuicide     Bouton autodestruction maintenu au tick précédent (front montant).
 * @property {number} winTick          Tick de la victoire (-1 tant que non gagné).
 * @property {Robot|null} robot        null pendant la réimpression.
 * @property {Carcass[]} carcasses     Triées de la plus ancienne à la plus récente.
 * @property {{id:string, state:"IDLE"|"ARMED"|"ACTIVE"|"DONE", stateEndTick:number}[]} traps  Alignés avec level.traps.
 * @property {{id:string, fired:boolean}[]} triggers   Alignés avec level.triggers.
 * @property {{id:string, state:"DORMANT"|"HUNTING"|"CLEANING"|"LEAVING", x:number, y:number, targetId:number|null, stateEndTick:number, facing:number}[]} cleaners  Alignés avec level.cleaners ; targetId = id de carcasse, ou -1 pour le joueur.
 * @property {{open:boolean}} exit     L'état variable de la porte (sa position est dans le niveau).
 */

/**
 * Définition STATIQUE d'un niveau (issue du JSON). Jamais modifiée par la simulation,
 * donc PARTAGÉE (non clonée) entre tous les états : c'est ce qui rend le solveur rapide.
 * @typedef {Object} Level
 * @property {string} id
 * @property {number} width                 Largeur en unités de simulation.
 * @property {{x:number,y:number}} spawn    Point d'apparition du robot.
 * @property {Rect} exit                    Porte de sortie.
 * @property {Rect[]} terrain               Rectangles statiques.
 * @property {PurgeZone[]} purgeZones
 * @property {Object[]} trapDefs @property {Object[]} triggerDefs @property {Object[]} cleanerDefs
 * @property {number} seed
 */

/**
 * Crée un état vide cohérent pour un niveau (le remplissage réel se fait en Phase 4/5).
 * @param {Level} level
 * @returns {GameState}
 */
export function createInitialState(level) {
  return {
    tick: 0,
    rng: level.seed >>> 0,
    nextId: 1,
    phase: "PLAYING",
    reprintEndTick: -1,
    gravityDir: 1,
    deaths: 0,
    prevSuicide: false,
    winTick: -1,
    robot: null,
    carcasses: [],
    // Les tableaux ci-dessous sont ALIGNÉS par index avec level.traps / level.triggers / level.cleaners :
    // la définition statique (rect, paramètres) est dans le niveau, seul ce qui change est ici.
    traps: (level.traps || []).map((t) => ({
      id: t.id,
      state: t.type === "SPIKES" || (t.type === "LASER" && t.params.always) ? "ACTIVE" : t.type === "DOOR" ? (t.params.startOn !== tempoFlip(t.params, 0) ? "OPEN" : "CLOSED") : "IDLE",
      stateEndTick: -1,
      // `mem` : la mémoire de l'objet (changée par les boutons ACTIVER / DÉSACTIVER / BASCULER) ; `active` : son état logique courant
      // (porte OUVERTE, laser ALLUMÉ, pointes SORTIES) = mémoire inversée tant que le seuil de boutons MAINTENUS est atteint.
      ...(t.type === "DOOR" ? { closeStart: -1 } : {}),          // tick où la porte a commencé à se fermer (état CLOSING)
      mem: !!t.params.startOn,
      active: !!t.params.startOn !== tempoFlip(t.params, 0),
      // `powered` : ancien nom, conservé car beaucoup de code le lit : vrai quand la porte est ouverte, ou quand le laser / les pointes sont NEUTRALISÉS.
      powered: t.type === "DOOR" ? !!t.params.startOn !== tempoFlip(t.params, 0) : (t.type === "LASER" || t.type === "SPIKES") ? !t.params.startOn !== tempoFlip(t.params, 0) : false,
      ...(t.type === "LASER" ? { mode: t.params.always ? "DEADLY" : "SAFE" } : {}),  // SAFE | WARN | DEADLY | OFF (pour détecter les changements)
    })),
    plates: (level.plates || []).map((p) => ({ id: p.id, pressed: false, cool: 0, done: false, open: !p.requires })),         // done : activé au moins une fois ; open : déverrouillé (un bouton sans prérequis l'est toujours)         // cool : délai anti-rebond d'un interrupteur (ticks)
    checkpoints: (level.checkpoints || []).map((c) => ({ id: c.id, reached: false })),
    // Roster : le corps qui sera imprimé à la PROCHAINE apparition (choisi par le joueur avec SWAP).
    nextChassis: level.startChassis || "RUNNER",
    // Équipe finie (SEULEMENT si le niveau en a une : sans équipe, l'état reste identique à l'historique, hashes compris).
    //  ORDERED : `next` = index dans level.team.bodies du prochain robot à imprimer ;
    //  FREE    : `left` = robots restants par châssis, aligné sur level.roster.
    ...(level.team ? { team: level.team.mode === "ORDERED" ? { next: 0 } : { left: level.roster.map((k) => level.team.bodies.filter((b) => b === k).length) } } : {}),
    prevSwap: false,
    prevSelect: 0,                                  // bits SELECT tenus au tick précédent (front montant)
    transit: null,                                  // robot capturé par un portail / inverseur : { kind, from, to, start, end, fx, fy, tx, ty, gravity }
    gateLock: false,                                // vrai tant que le robot d'arrivée n'a pas quitté la pastille de l'appareil
    printer: 0,                                     // imprimante CHOISIE (0 = le départ) : c'est là que le prochain robot est imprimé
    prevPrinter: 0,                                 // bits PRINTER tenus au tick précédent (front montant)
    // Point d'apparition COURANT : celui du niveau, puis celui du dernier checkpoint atteint.
    spawn: { x: level.spawn.x, y: level.spawn.y },
    triggers: (level.triggers || []).map((t) => ({ id: t.id, fired: false })),
    cleaners: (level.cleaners || []).map((c) => ({
      id: c.id, state: "DORMANT", x: c.home.x, y: c.home.y, targetId: null, targetTick: -1, stateEndTick: -1, facing: 1,
      // navigation : chemin (indices de cellules) en cours, sa cible, son âge et l'empreinte du décor utilisé
      path: [], goalKey: "", pathTick: -1, navKey: "",
    })),
    exit: { open: true },
  };
}

/**
 * Clone profond d'un état. Possible car l'état ne contient QUE des nombres,
 * chaînes, booléens, null, tableaux et objets simples (pas de classes, pas de fonctions).
 * @param {GameState} state
 * @returns {GameState}
 */
export function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

/**
 * Sérialisation canonique (clés triées) : deux états identiques donnent
 * toujours exactement la même chaîne, quel que soit l'ordre de création des clés.
 * @param {GameState} state
 * @returns {string}
 */
export function serializeState(state) {
  const sortKeys = (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
      : v;
  return JSON.stringify(state, sortKeys);
}

/**
 * Hash FNV-1a 32 bits de l'état (rapide, suffisant pour déduplication et tests).
 * @param {GameState} state
 * @returns {number} entier non signé 32 bits
 */
export function hashState(state) {
  const s = serializeState(state);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
