// MODÈLE D'ÉDITION : le niveau en cours d'édition et toutes les opérations possibles dessus. PUR : aucune interface, aucun DOM.
//
// Le document édité est EXACTEMENT le format de niveau du jeu (levels/*.json, en pixels) : l'éditeur n'invente aucun format,
// donc tout ce qu'il produit se charge avec buildLevel(), se joue, et se partage tel quel.
//
// Une SÉLECTION est { kind, index } avec kind parmi : "terrain" | "trap" | "plate" | "checkpoint" | "cleaner" | "entry" | "exit".
// Toutes les opérations renvoient un NOUVEAU document (immuable) : l'annulation est un simple empilement d'anciens documents.

import { buildLevel } from "../core/loader.js";
import { ROBOT_W, ROBOT_H, px } from "../core/constants.js";
import { CHASSIS } from "../core/chassis.js";
import { LINK_MODES, DEFAULT_START_ON, padRests } from "../core/loader.js";
import { NAME_MAX } from "./core/io.js";
import { CARCASSES_MIN, CARCASSES_MAX } from "./core/options.js";
import { rosterOf } from "./core/robots.js";

/** Listes que l'éditeur suppose présentes : ajoutées VIDES si absentes (le jeu les lit pareil ; même règle que le collage, custom.js). */
const PHONE_LISTS = ["terrain", "traps", "triggers", "plates", "checkpoints", "purgeZones", "cleaners", "gravityEvents"];

/** Pas de la grille d'accrochage (px). */
export const GRID = 10;
/** Taille minimale d'un rectangle (px). */
export const MIN_SIZE = 10;
/** Taille d'une plaque de pression (px). */
export const PLATE_W = 30, PLATE_H = 6;
/** Taille de la porte de sortie. */
export const EXIT_W = 40, EXIT_H = 80;
/** Au-delà de cette distance sous un objet, il n'est PAS aimanté au sol (px). */
export const MAGNET = 60;
/** Nombre maximal de checkpoints (imprimantes en plus de celle du départ) : le jeu en accepte 4. */
export const MAX_CHECKPOINTS = 4;
/** Nombre maximal d'annulations conservées. */
export const UNDO_LIMIT = 100;

export const snap = (v, g = GRID) => Math.round(v / g) * g + 0;          // "+ 0" : évite un -0 gênant
const clone = (o) => JSON.parse(JSON.stringify(o));
const POWERABLE = ["DOOR", "LASER", "SPIKES", "PORTAL", "INVERTER", "GRAVITY_FLIP"];   // = PLATE_TARGETS du chargeur
const EMITTERS = ["TOP", "BOTTOM", "LEFT", "RIGHT"];
const RECT_KINDS = ["terrain", "trap", "exit", "plate"];
/** Noms courts des 4 modes de lien (étiquettes sur les liens) et leur explication (message au toucher). */
/** Un bouton `i` dépend-il (directement ou non) du bouton d'id `target` ? (pour refuser les boucles de prérequis) */
function dependsOn(doc, i, target) {
  const seen = new Set(), stack = [i];
  while (stack.length) {
    const q = doc.plates[stack.pop()];
    if (!q || !q.requires) continue;
    for (const id of q.requires.ids) { if (id === target) return true; if (!seen.has(id)) { seen.add(id); const k = doc.plates.findIndex((x) => x.id === id); if (k >= 0) stack.push(k); } }
  }
  return false;
}
/** Les valeurs de TEMPO proposées (secondes ; 0 = aucun) : un toucher sur le réglage passe à la suivante. */
export const TEMPO_STEPS = [0, 1, 2, 3, 4, 5, 6, 8, 10];
export const LINK_LABELS = { HOLD: "MAINTENU", SET_ON: "ACTIVE", SET_OFF: "DÉSACTIVE", TOGGLE: "BASCULE" };
export const LINK_HELP = {
  HOLD: "Maintenu : agit tant que le bouton est enfoncé.",
  SET_ON: "Active : un appui active l'objet, il le reste.",
  SET_OFF: "Désactive : un appui désactive l'objet, il le reste.",
  TOGGLE: "Bascule : chaque appui inverse l'objet.",
};
/** Ordre dans lequel un toucher répété sur un piège fait défiler les modes (un interrupteur commence par BASCULER). */
const linkOrder = (kind) => (kind === "SWITCH" || kind === "DETECTOR" ? ["TOGGLE", "SET_ON", "SET_OFF", "HOLD"] : LINK_MODES.slice());
/** État initial d'un piège commandable (porte : ouverte ? laser : allumé ? pointes : sorties ?). */
export const trapStartOn = (t) => (t && t.params && typeof t.params.startOn === "boolean" ? t.params.startOn : !!DEFAULT_START_ON[t && t.type]);
/** Libellés de l'état initial par type de piège : [si actif, si inactif]. */
const INITIAL_WORDS = { DOOR: ["OUVERTE", "FERMÉE"], LASER: ["ALLUMÉ", "ÉTEINT"], SPIKES: ["SORTIES", "RENTRÉES"], PORTAL: ["ACTIF", "INACTIF"], INVERTER: ["ACTIF", "INACTIF"] };

/**
 * Met un document au format de l'éditeur : chaque plaque a des `links` [{id, mode}] (l'ancien `trapIds` devient des liens MAINTENUS).
 * Avec une ÉQUIPE FINIE (`team`), le corps de départ est `team.bodies[0]` : un `startChassis` est retiré (le chargement le refuserait).
 * @returns {Object} le même document (modifié)
 */
export function normalizeDoc(doc) {
  if (doc.team) delete doc.startChassis;
  for (const k of PHONE_LISTS) if (!Array.isArray(doc[k])) doc[k] = [];
  for (const t of doc.traps) if (!t.params || typeof t.params !== "object") t.params = {};    // le chargeur lit « pas de params » comme {}
  for (const p of doc.plates || []) {
    if (!Array.isArray(p.links)) p.links = (p.trapIds || (p.trap ? [p.trap] : [])).map((id) => ({ id, mode: "HOLD" }));
    p.links = p.links.map((l) => ({ id: l.id, mode: LINK_MODES.includes(l.mode) ? l.mode : "HOLD" }));
    delete p.trapIds; delete p.trap;
  }
  return doc;
}
/** Rectangle tourné d'un quart de tour autour de son centre (largeur et hauteur échangées), accroché à la grille. */
export function rotatedRect(r) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return { x: snap(cx - r.h / 2), y: snap(cy - r.w / 2), w: r.h, h: r.w };
}
/** Le portail qui DÉCLARE la paire (celui qui nomme l'autre), pour un portail donné ; null s'il n'y en a pas. */
function portalOwner(doc, t) {
  if (t.params && t.params.pair) return t;
  return doc.traps.find((u) => u.type === "PORTAL" && u.params.pair === t.id) || null;
}
/** Un inverseur a-t-il une surface en face de sa colonne ? */
function surfaceExistsFor(doc, t) {
  const cx = t.rect.x + t.rect.w / 2;
  return t.params.dir === "DOWN" ? surfaceBelow(doc, cx, t.rect.y + t.rect.h) !== null : surfaceAbove(doc, cx, t.rect.y) !== null;
}
/** Nombre de boutons reliés en mode MAINTENU à un piège. */
export const holdCountOf = (doc, trap) => (doc.plates || []).filter((p) => p.links.some((l) => l.id === trap.id && l.mode === "HOLD")).length;

/** Tailles par défaut des Nettoyeurs (comme le chargeur). */
export const CLEANER_SIZE = { JANITOR: { w: 36, h: 36 }, WARDEN: { w: 44, h: 52 } };
/** Réglages par défaut des Nettoyeurs posés dans l'éditeur (ceux des niveaux de la campagne). */
const CLEANER_DEFAULTS = {
  JANITOR: { speed: 1.5, detectionRadius: 280, cleanDurationTicks: 300, targetPriority: "CARCASS_ONLY", spawnSafeRadius: 0, activation: { type: "ALWAYS" } },
  WARDEN: { speed: 1.8, detectionRadius: 330, cleanDurationTicks: 480, targetPriority: "CARCASS_FIRST", spawnSafeRadius: 220, activation: { type: "ALWAYS" } },
};

/**
 * Un niveau neuf : murs, plafond, sol, un départ et une sortie. Directement jouable (sans solution : il faut le tester).
 * @param {string} id Identifiant unique.
 * @param {string} [name]
 */
export function newLevelDoc(id, name = "Mon niveau") {
  return {
    id, name, version: 1, width: 1280, seed: 1,
    entry: { x: 80, y: 600 },
    exit: { x: 1180, y: 560, w: EXIT_W, h: EXIT_H },
    terrain: [
      { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 },
      { x: 20, y: 640, w: 1240, h: 80 },
    ],
    traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
    roster: ["RUNNER"], startChassis: "RUNNER", maxCarcasses: 3,
    tags: ["perso"], difficulty: 1, sacrificesRequired: 0, maxDurationS: 60, declaredSolution: [],
  };
}

/** Prochain id libre de la forme `prefix1`, `prefix2`... parmi une liste d'éléments. */
function nextId(list, prefix) {
  const used = new Set(list.map((e) => e.id));
  for (let n = 1; ; n++) if (!used.has(prefix + n)) return prefix + n;
}

/** Rectangle englobant (px) d'un élément sélectionné, ou null. */
export function boundsOf(doc, sel) {
  if (!sel) return null;
  const { kind, index } = sel;
  if (kind === "entry") return doc.entry && { x: doc.entry.x, y: doc.entry.y, w: ROBOT_W / 16, h: ROBOT_H / 16 };
  if (kind === "exit") return { ...doc.exit };
  if (kind === "terrain") return doc.terrain[index] ? { ...doc.terrain[index] } : null;
  if (kind === "trap") { const t = doc.traps[index]; return t && t.rect ? { ...t.rect } : null; }
  if (kind === "plate") return doc.plates[index] ? { ...doc.plates[index].rect } : null;
  if (kind === "checkpoint") { const c = doc.checkpoints[index]; return c ? { x: c.spawn.x, y: c.spawn.y, w: ROBOT_W / 16, h: ROBOT_H / 16 } : null; }
  if (kind === "cleaner") { const c = doc.cleaners[index]; if (!c) return null; const s = CLEANER_SIZE[c.behavior]; return { x: c.home.x, y: c.home.y, w: c.w || s.w, h: c.h || s.h }; }
  return null;
}

/** Ordonnée de la première surface (haut d'un bloc) sous le point (cx, y), ou null. `slack` tolère un léger enfoncement. */
export function surfaceBelow(doc, cx, y, slack = 8) {
  let best = null;
  for (const t of doc.terrain) {
    if (t.ghost) continue;                                                    // un bloc traversable n'est pas une surface
    if (cx < t.x || cx > t.x + t.w) continue;
    if (t.y < y - slack) continue;
    if (best === null || t.y < best) best = t.y;
  }
  return best;
}

/** Ordonnée du dessous de la première surface AU-DESSUS du point (cx, y), ou null. */
export function surfaceAbove(doc, cx, y, slack = 8) {
  let best = null;
  for (const t of doc.terrain) {
    if (t.ghost) continue;
    if (cx < t.x || cx > t.x + t.w) continue;
    const bottom = t.y + t.h;
    if (bottom > y + slack) continue;
    if (best === null || bottom > best) best = bottom;
  }
  return best;
}
/** Taille de la pastille d'un portail ou d'un inverseur. */
export const PAD_W = 44, PAD_H = 8;
/** Écart entre les deux portails d'une paire posée d'un geste. */
const PORTAL_GAP = 240;

/** Les types de pièges qu'une plaque peut commander. */
export const isPowerable = (trap) => !!trap && POWERABLE.includes(trap.type);

/**
 * Modèle d'édition avec historique.
 * @param {Object} initialDoc Document de niveau (copié).
 */
export function createEditorModel(initialDoc) {
  let doc = normalizeDoc(clone(initialDoc));
  const undoStack = [], redoStack = [];
  let version = 0;                                   // incrémenté à chaque changement : le rendu sait qu'il doit reconstruire le niveau
  const listeners = [];
  const bump = () => { version++; for (const f of listeners) f(); };

  /**
   * Enregistre un nouveau document. Tout changement INVALIDE la solution enregistrée (le niveau doit être re-testé),
   * sauf les réglages purement décoratifs (nom, difficulté affichée) qui n'ont aucun effet sur la partie.
   */
  function commit(next, keepSolution = false) {
    if (!keepSolution) next.declaredSolution = [];
    undoStack.push(doc);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    redoStack.length = 0;
    doc = next;
    bump();
  }

  const api = {
    get doc() { return doc; },
    get version() { return version; },
    onChange(f) { listeners.push(f); },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    undo() { if (!undoStack.length) return false; redoStack.push(doc); doc = undoStack.pop(); bump(); return true; },
    redo() { if (!redoStack.length) return false; undoStack.push(doc); doc = redoStack.pop(); bump(); return true; },
    /**
     * Applique une opération du CŒUR COMMUN (src/editor/core/, la même que l'éditeur PC) : fn(doc) renvoie un nouveau document,
     * ou lève une erreur dont le message dit pourquoi c'est refusé. Rien ne change si le document rendu est le même.
     * @param {(doc:Object)=>Object} fn
     * @param {boolean} [keepSolution] true : réglage décoratif (nom, difficulté), la validation reste.
     * @returns {{ok:true}|{ok:false, error:string}}
     */
    apply(fn, keepSolution = false) {
      let next;
      try { next = fn(doc); } catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) }; }
      if (next !== doc) commit(clone(next), keepSolution);
      return { ok: true };
    },

    // ------------------------------------------------------------------ AJOUTS ------------------------------------------------------------------
    /** Ajoute un bloc de terrain. @returns {{kind,index}} la sélection du nouveau bloc */
    addTerrain(r) {
      const n = clone(doc); n.terrain.push(normRect(r)); commit(n);
      return { kind: "terrain", index: n.terrain.length - 1 };
    },
    /** Ajoute un piège rectangulaire : "SPIKES" | "LASER" | "DOOR". */
    addTrap(type, r) {
      const n = clone(doc);
      const trap = { id: nextId(n.traps, type === "SPIKES" ? "spikes" : type === "LASER" ? "laser" : "door"), type, rect: normRect(r) };
      if (type === "LASER") trap.params = { emitter: r.h >= r.w ? "TOP" : "LEFT", always: true };
      if (type === "DOOR") trap.params = { powerMode: "ANY", orient: trap.rect.w > trap.rect.h ? "H" : "V" };      // large et fine : une TRAPPE
      if (type === "SPIKES") { trap.params = {}; if (autoFacing(n, trap.rect) === "DOWN") trap.params.facing = "DOWN"; }          // des pointes dessinées contre le plafond pendent vers le bas
      n.traps.push(trap); commit(n);
      return { kind: "trap", index: n.traps.length - 1 };
    },
    /** Pose un DÉTECTEUR (barrière lumineuse verticale de 100 px posée sur le sol sous (x,y)) : on le tourne et on l'étire ensuite. */
    addDetector(x, y) {
      const n = clone(doc), W = 6, H = 100;
      const gx = snap(x - W / 2), surf = surfaceBelow(n, gx + W / 2, y);
      n.plates.push({ id: nextId(n.plates, "detector"), kind: "DETECTOR", rect: { x: gx, y: surf !== null ? surf - H : snap(y - H / 2), w: W, h: H }, links: [] });
      commit(n);
      return { kind: "plate", index: n.plates.length - 1 };
    },
    /** Pose une plaque de pression au point (x,y) : aimantée sur la surface en dessous. */
    addPlate(x, y) {
      const n = clone(doc);
      const px0 = snap(x - PLATE_W / 2);
      const spot = placeOnSurface(n, px0 + PLATE_W / 2, y, PLATE_H);                  // au plafond si on touche juste dessous, sinon au sol
      n.plates.push({ id: nextId(n.plates, "plate"), rect: { x: px0, y: spot.y, w: PLATE_W, h: PLATE_H }, ...(spot.facing ? { facing: spot.facing } : {}), links: [] });
      commit(n);
      return { kind: "plate", index: n.plates.length - 1 };
    },
    /** Déplace le départ du joueur (le robot apparaît debout sur la surface située en dessous). */
    setEntry(x, y) {
      const n = clone(doc);
      n.entry = groundPoint(n, x, y, ROBOT_W / 16, ROBOT_H / 16);
      commit(n);
      return { kind: "entry", index: 0 };
    },
    /** Déplace la porte de sortie. */
    setExit(x, y) {
      const n = clone(doc);
      const gx = snap(x - EXIT_W / 2), spot = placeOnSurface(n, gx + EXIT_W / 2, y, EXIT_H);
      n.exit = { x: gx, y: spot.y, w: EXIT_W, h: EXIT_H, ...(spot.facing ? { facing: spot.facing } : {}) };
      commit(n);
      return { kind: "exit", index: 0 };
    },
    /** Ajoute une imprimante (checkpoint) : son point d'apparition au sol, et la ligne qui la débloque 30 px avant. @returns {{kind,index}|null} null si la limite est atteinte */
    addCheckpoint(x, y) {
      if (doc.checkpoints.length >= MAX_CHECKPOINTS) return null;               // le jeu n'accepte que le départ + 4 imprimantes
      const n = clone(doc);
      const spawn = groundPoint(n, x, y, ROBOT_W / 16, ROBOT_H / 16);
      const lineX = Math.max(30, spawn.x - 30);
      n.checkpoints.push({ id: nextId(n.checkpoints, "cp"), rect: { x: lineX, y: 100, w: 12, h: Math.max(40, spawn.y + 40 - 100) }, spawn });
      commit(n);
      return { kind: "checkpoint", index: n.checkpoints.length - 1 };
    },
    /**
     * Pose une PAIRE de portails d'un geste (le 2e à 240 px du 1er) : on les déplace ensuite séparément. Aller-retour par défaut.
     * @returns {{kind,index}|null}
     */
    addPortalPair(x, y) {
      if (doc.traps.length > 100) return null;
      const n = clone(doc);
      const rectAt = (cx) => { const gx = snap(cx - PAD_W / 2); const surf = surfaceBelow(n, gx + PAD_W / 2, y - PAD_H); return { x: gx, y: surf !== null ? surf - PAD_H : snap(y - PAD_H / 2), w: PAD_W, h: PAD_H }; };
      const idA = nextId(n.traps, "portal");
      const idB = nextId([...n.traps, { id: idA }], "portal");
      n.traps.push({ id: idA, type: "PORTAL", rect: rectAt(x), params: { pair: idB } });
      n.traps.push({ id: idB, type: "PORTAL", rect: rectAt(x + PORTAL_GAP > 1200 ? x - PORTAL_GAP : x + PORTAL_GAP), params: {} });
      commit(n);
      return { kind: "trap", index: n.traps.length - 2 };
    },
    /** Pose un inverseur de gravité sur le sol sous (x,y) ; il faut une surface en face (plafond) pour sa colonne. @returns {{kind,index}|null} */
    addInverter(x, y) {
      const n = clone(doc);
      const gx = snap(x - PAD_W / 2), cx = gx + PAD_W / 2, surf = surfaceBelow(n, cx, y - PAD_H);
      if (surf === null || surfaceAbove(n, cx, surf - PAD_H) === null) return null;
      n.traps.push({ id: nextId(n.traps, "inverter"), type: "INVERTER", rect: { x: gx, y: surf - PAD_H, w: PAD_W, h: PAD_H }, params: { dir: "UP" } });
      commit(n);
      return { kind: "trap", index: n.traps.length - 1 };
    },
    /** Ajoute un Nettoyeur ("JANITOR" | "WARDEN") centré sur (x,y). */
    addCleaner(behavior, x, y) {
      const n = clone(doc);
      const s = CLEANER_SIZE[behavior];
      n.cleaners.push({ id: nextId(n.cleaners, behavior === "WARDEN" ? "warden" : "janitor"), behavior, home: { x: snap(x - s.w / 2), y: snap(y - s.h / 2) }, ...clone(CLEANER_DEFAULTS[behavior]) });
      commit(n);
      return { kind: "cleaner", index: n.cleaners.length - 1 };
    },

    // ------------------------------------------------------------------ DÉPLACER / REDIMENSIONNER ------------------------------------------------------------------
    /**
     * Déplace l'élément de (dx,dy) px (accrochés à la grille). Les éléments posés au sol (départ, sortie, plaque, imprimante)
     * sont ré-aimantés sur la surface située juste en dessous s'il y en a une à moins de MAGNET px.
     */
    move(sel, dx, dy) {
      const n = clone(doc);
      const sx = snap(dx), sy = snap(dy);
      if (sx === 0 && sy === 0) return false;
      const { kind, index } = sel;
      if (kind === "terrain") { const t = n.terrain[index]; t.x += sx; t.y += sy; }
      else if (kind === "trap") {
        const t = n.traps[index]; if (!t.rect) return false; t.rect.x += sx; t.rect.y += sy;
        if (t.type === "SPIKES") { t.params = t.params || {}; const f = autoFacing(n, t.rect); if (f === "DOWN") t.params.facing = "DOWN"; else if (f === "UP") delete t.params.facing; }
        if (t.type === "PORTAL" || t.type === "INVERTER") {                          // la pastille reste collée à sa surface (sol ou plafond)
          const cx = t.rect.x + t.rect.w / 2, ceil = (t.params.facing || t.params.dir) === "DOWN";
          if (ceil) { const b = surfaceAbove(n, cx, t.rect.y + t.rect.h); if (b !== null && t.rect.y - b <= MAGNET) t.rect.y = b; }
          else { const s2 = surfaceBelow(n, cx, t.rect.y + t.rect.h - 12, 12); if (s2 !== null && s2 - (t.rect.y + t.rect.h) <= MAGNET && s2 - (t.rect.y + t.rect.h) >= -12) t.rect.y = s2 - t.rect.h; }
          if (t.type === "INVERTER" && !padRests(n.terrain.map((b) => ({ x: px(b.x), y: px(b.y), w: px(b.w), h: px(b.h), ghost: b.ghost })), { x: px(t.rect.x), y: px(t.rect.y), w: px(t.rect.w), h: px(t.rect.h) }, !ceil)) return false;   // une pastille d'inverseur ne flotte jamais (chargeur)
        }
      }
      else if (kind === "plate") {
        const p = n.plates[index]; p.rect.x += sx; p.rect.y += sy;
        if (p.kind !== "DETECTOR") { const f = snapRect(n, p.rect); if (f === "DOWN") p.facing = "DOWN"; else if (f === "UP") delete p.facing; }
      }           // un détecteur reste où on le met
      else if (kind === "entry") { n.entry.x += sx; n.entry.y += sy; Object.assign(n.entry, magnet(n, n.entry.x, n.entry.y, ROBOT_W / 16, ROBOT_H / 16)); }
      else if (kind === "exit") { n.exit.x += sx; n.exit.y += sy; const f = snapRect(n, n.exit); if (f === "DOWN") n.exit.facing = "DOWN"; else if (f === "UP") delete n.exit.facing; }
      else if (kind === "checkpoint") {
        const c = n.checkpoints[index];
        c.spawn.x += sx; c.spawn.y += sy; Object.assign(c.spawn, magnet(n, c.spawn.x, c.spawn.y, ROBOT_W / 16, ROBOT_H / 16));
        c.rect.x += sx; c.rect.h = Math.max(40, c.spawn.y + 40 - c.rect.y);
      } else if (kind === "cleaner") { const c = n.cleaners[index]; c.home.x += sx; c.home.y += sy; }
      else return false;
      commit(n);
      return true;
    },
    /**
     * Redimensionne un rectangle par l'une de ses poignées : "n" "s" "e" "w" "ne" "nw" "se" "sw".
     * @param {{kind,index}} sel  @param {string} handle  @param {number} dx @param {number} dy Déplacement de la poignée (px)
     */
    resize(sel, handle, dx, dy) {
      const n = clone(doc);
      const r = rectRef(n, sel);
      if (!r || !(RECT_KINDS.slice(0, 2).includes(sel.kind) || (sel.kind === "plate" && n.plates[sel.index].kind === "DETECTOR"))) return false;       // terrain, pièges et détecteurs
      const next = resizedRect(r, handle, dx, dy);
      if (next.x === r.x && next.y === r.y && next.w === r.w && next.h === r.h) return false;
      Object.assign(r, next);
      commit(n);
      return true;
    },

    // ------------------------------------------------------------------ SUPPRIMER ------------------------------------------------------------------
    /** Supprime l'élément. Le départ et la sortie sont obligatoires : on les déplace, on ne les supprime pas. */
    remove(sel) {
      if (!sel || sel.kind === "entry" || sel.kind === "exit") return false;
      const n = clone(doc);
      const { kind, index } = sel;
      if (kind === "terrain") n.terrain.splice(index, 1);
      else if (kind === "trap") {
        const t0 = n.traps[index], gone = new Set([index]);
        if (t0.type === "PORTAL") n.traps.forEach((u, k) => { if (u.type === "PORTAL" && (u.params.pair === t0.id || (t0.params.pair && u.id === t0.params.pair))) gone.add(k); });      // les deux portails d'une paire disparaissent ensemble
        const ids = new Set([...gone].map((k) => n.traps[k].id));
        n.traps = n.traps.filter((_, k) => !gone.has(k));
        for (const p of n.plates) p.links = p.links.filter((l) => !ids.has(l.id));
      }
      else if (kind === "plate") {
        const [gone] = n.plates.splice(index, 1);
        for (const q of n.plates) if (q.requires) { q.requires.ids = q.requires.ids.filter((id) => id !== gone.id); if (!q.requires.ids.length) delete q.requires; }          // plus personne ne dépend d'un bouton supprimé
      }
      else if (kind === "checkpoint") n.checkpoints.splice(index, 1);
      else if (kind === "cleaner") n.cleaners.splice(index, 1);
      else return false;
      commit(n);
      return true;
    },

    // ------------------------------------------------------------------ LIENS PLAQUE -> PIÈGE ------------------------------------------------------------------
    /**
     * Un toucher sur un piège quand une plaque est en mode liaison : relie la plaque au piège (mode par défaut), puis, à chaque
     * nouveau toucher, passe au mode suivant (MAINTENU -> ACTIVE -> DÉSACTIVE -> BASCULE), puis délie.
     * @returns {string|null} le nouveau mode, "NONE" si le lien vient d'être supprimé, null si impossible (piège non commandable)
     */
    cycleLink(plateIndex, trapIndex) {
      const plate = doc.plates[plateIndex], trap = doc.traps[trapIndex];
      if (!plate || !isPowerable(trap)) return null;
      const n = clone(doc), p = n.plates[plateIndex], order = linkOrder(p.kind);
      const at = p.links.findIndex((l) => l.id === trap.id);
      let result;
      if (at < 0) { p.links.push({ id: trap.id, mode: order[0] }); result = order[0]; }
      else if (order.indexOf(p.links[at].mode) + 1 < order.length) { result = order[order.indexOf(p.links[at].mode) + 1]; p.links[at].mode = result; }
      else { p.links.splice(at, 1); result = "NONE"; }
      commit(n);
      return result;
    },
    /** Mode du lien plaque -> piège, ou null s'il n'y a pas de lien. */
    linkMode(plateIndex, trapIndex) { const p = doc.plates[plateIndex], t = doc.traps[trapIndex]; const l = p && t ? p.links.find((x) => x.id === t.id) : null; return l ? l.mode : null; },
    /**
     * Un toucher sur un AUTRE bouton quand on règle les prérequis du bouton `i` : l'ajoute comme prérequis, ou le retire s'il y est déjà.
     * Refuse un bouton qui dépendrait de lui-même, ou une boucle (A dépend de B qui dépend de A).
     * @returns {{action:"ADD"|"REMOVE"|"SELF"|"CYCLE", msg:string}|null}
     */
    toggleRequire(i, j) {
      const me = doc.plates[i], other = doc.plates[j];
      if (!me || !other) return null;
      if (i === j) return { action: "SELF", msg: "Un bouton ne peut pas dépendre de lui-même." };
      const has = me.requires && me.requires.ids.includes(other.id);
      if (!has && dependsOn(doc, j, me.id)) return { action: "CYCLE", msg: `Impossible : « ${other.id} » dépend déjà de « ${me.id} » (ce serait une boucle).` };
      const n = clone(doc), p = n.plates[i];
      if (has) { p.requires.ids = p.requires.ids.filter((id) => id !== other.id); if (!p.requires.ids.length) delete p.requires; }
      else p.requires = { ids: [...(p.requires ? p.requires.ids : []), other.id], mode: p.requires ? p.requires.mode : "ONCE" };
      commit(n);
      return has ? { action: "REMOVE", msg: "Prérequis retiré." } : { action: "ADD", msg: `« ${me.id} » ne marchera qu'après « ${other.id} ».` };
    },
    /** Plaques reliées à un piège (indices). */
    platesOfTrap(trapIndex) { const t = doc.traps[trapIndex]; return t ? doc.plates.map((p, i) => (p.links.some((l) => l.id === t.id) ? i : -1)).filter((i) => i >= 0) : []; },

    // ------------------------------------------------------------------ PROPRIÉTÉS ------------------------------------------------------------------
    /** Boutons de propriétés proposés pour l'élément sélectionné : [{ id, label }]. */
    propertyButtons(sel) {
      const out = [];
      if (!sel) return out;
      if (sel.kind === "trap") {
        const t = doc.traps[sel.index];
        if (t.type === "LASER") {
          out.push({ id: "emitter", label: "ÉMETTEUR : " + ({ TOP: "HAUT", BOTTOM: "BAS", LEFT: "GAUCHE", RIGHT: "DROITE" }[(t.params && t.params.emitter) || "TOP"]) });
          out.push({ id: "laserMode", label: "MODE : " + (t.params && t.params.pulse ? "PULSÉ" : "TOUJOURS") });
        }
        if (t.type === "DOOR") {
          out.push({ id: "doorOrient", label: "ORIENTATION : " + (t.params && t.params.orient === "H" ? "TRAPPE (HORIZ.)" : "PORTE (VERT.)") });
          if (t.params && t.params.orient === "H") out.push({ id: "doorSide", label: "COULISSE : " + (t.params.side === "RIGHT" ? "DROITE" : "GAUCHE") });
        }
        if (t.type === "PORTAL") out.push({ id: "oneWay", label: "SENS : " + (portalOwner(doc, t) && portalOwner(doc, t).params.oneWay ? "UNIQUE" : "ALLER-RETOUR") });
        if (t.type === "PORTAL" || t.type === "INVERTER" || t.type === "SPIKES") out.push({ id: "orient", label: "FIXÉ : " + ((t.params.facing || t.params.dir) === "DOWN" ? "AU PLAFOND" : "AU SOL") });
        if (INITIAL_WORDS[t.type]) {
          const tempo = (t.params && t.params.tempo) || 0;
          out.push({ id: "tempo", label: "TEMPO : " + (tempo ? "TOUTES LES " + tempo + " s" : "AUCUN") });
          if (tempo) out.push({ id: "tempoShift", label: "CYCLE : " + (t.params.tempoShift ? "COMMENCE À L'ENVERS" : "NORMAL") });
        }
        if (INITIAL_WORDS[t.type]) {
          const w = INITIAL_WORDS[t.type];
          out.push({ id: "initial", label: "ÉTAT INITIAL : " + (trapStartOn(t) ? w[0] : w[1]) });
          const m = holdCountOf(doc, t);
          if (m >= 2) { const th = t.params && t.params.threshold !== undefined ? t.params.threshold : t.params && t.params.powerMode === "ALL" ? "ALL" : 1; out.push({ id: "threshold", label: "BOUTONS REQUIS : " + (th === "ALL" || th >= m ? "TOUS" : th) + " / " + m }); }
        }
      }
      if (sel.kind === "exit") out.push({ id: "exitOrient", label: "FIXÉE : " + (doc.exit.facing === "DOWN" ? "AU PLAFOND" : "AU SOL") });
      if (sel.kind === "plate") {
        const pl = doc.plates[sel.index];
        if (pl.kind !== "DETECTOR") out.push({ id: "plateOrient", label: "FIXÉ : " + (pl.facing === "DOWN" ? "AU PLAFOND" : "AU SOL") });
        if (pl.kind === "DETECTOR") out.push({ id: "detOrient", label: "FAISCEAU : " + (pl.rect.h >= pl.rect.w ? "VERTICAL" : "HORIZONTAL") });
        else out.push({ id: "kind", label: "TYPE : " + (pl.kind === "SWITCH" ? "INTERRUPTEUR" : "PLAQUE") });
        out.push({ id: "link", label: "RELIER À UN PIÈGE" });
        out.push({ id: "require", label: "DÉPEND D'UN BOUTON" });
        if (pl.requires) out.push({ id: "requireMode", label: "DÉVERROUILLÉ : " + (pl.requires.mode === "HELD" ? "TANT QUE (puis retirer)" : "À VIE (puis TANT QUE)") });
        if (pl.kind !== "SWITCH" && pl.kind !== "DETECTOR") out.push({ id: "heavy", label: "PLAQUE " + (pl.minMass > 0 ? "LOURDE" : "NORMALE") });
      }
      if (sel.kind === "cleaner") out.push({ id: "behavior", label: "TYPE : " + doc.cleaners[sel.index].behavior });
      if (sel.kind === "terrain" || sel.kind === "trap" || sel.kind === "plate") {
        const el = sel.kind === "terrain" ? doc.terrain[sel.index] : sel.kind === "trap" ? doc.traps[sel.index] : doc.plates[sel.index];
        out.push({ id: "visible", label: "VISIBLE : " + (el.hidden ? "NON (CACHÉ)" : "OUI") });
        out.push({ id: "ghost", label: "TRAVERSABLE : " + (el.ghost ? "OUI (INTANGIBLE)" : "NON") });
      }
      if (sel.kind === "entry" || sel.kind === "checkpoint") out.push({ id: "gravity", label: "GRAVITÉ : " + (((sel.kind === "entry" ? doc.entry : doc.checkpoints[sel.index]).gravity) === -1 ? "INVERSÉE" : "NORMALE") });
      return out;
    },
    /** Applique un bouton de propriété (cycle la valeur). @returns {boolean} */
    cycleProperty(sel, id) {
      if (!sel) return false;
      const n = clone(doc);
      if (sel.kind === "trap") {
        const t = n.traps[sel.index]; t.params = t.params || {};
        if (id === "emitter" && t.type === "LASER") t.params.emitter = EMITTERS[(EMITTERS.indexOf(t.params.emitter || "TOP") + 1) % 4];
        else if (id === "laserMode" && t.type === "LASER") { if (t.params.pulse) { delete t.params.pulse; t.params.always = true; } else { delete t.params.always; t.params.pulse = { period: 180, on: 70, offset: 0, warnTicks: 25 }; } }
        else if (id === "initial" && INITIAL_WORDS[t.type]) t.params.startOn = !trapStartOn(t);
        else if (id === "threshold" && INITIAL_WORDS[t.type]) {
          // 1, 2, ... (m-1), puis TOUS ; on abandonne l'ancien powerMode au profit du seuil
          const m = Math.max(1, holdCountOf(n, t));
          const cur = t.params.threshold !== undefined ? t.params.threshold : t.params.powerMode === "ALL" ? "ALL" : 1;
          const num = cur === "ALL" || cur >= m ? m : cur;
          t.params.threshold = num >= m ? 1 : num + 1 >= m ? "ALL" : num + 1;
          delete t.params.powerMode;
        } else if (id === "tempo" && INITIAL_WORDS[t.type]) {
          const cur = t.params.tempo || 0, i = TEMPO_STEPS.indexOf(cur), next = TEMPO_STEPS[(i < 0 ? 1 : i + 1) % TEMPO_STEPS.length];
          if (next) t.params.tempo = next; else { delete t.params.tempo; delete t.params.tempoShift; }
        } else if (id === "tempoShift" && INITIAL_WORDS[t.type] && t.params.tempo) {
          if (t.params.tempoShift) delete t.params.tempoShift; else t.params.tempoShift = true;
        } else if (id === "doorOrient" && t.type === "DOOR") {
          t.rect = rotatedRect(t.rect); t.params.orient = t.params.orient === "H" ? "V" : "H";                     // porte <-> trappe : on tourne le rectangle autour de son centre
        } else if (id === "doorSide" && t.type === "DOOR" && t.params.orient === "H") {
          t.params.side = t.params.side === "RIGHT" ? "LEFT" : "RIGHT";
        } else if (id === "oneWay" && t.type === "PORTAL") {
          const owner = portalOwner(n, t); if (!owner) return false;
          owner.params.oneWay = !owner.params.oneWay;
        } else if (id === "orient" && (t.type === "PORTAL" || t.type === "INVERTER" || t.type === "SPIKES")) {
          t.params = t.params || {};
          const r = t.rect, cx = r.x + r.w / 2, toCeiling = (t.params.facing || t.params.dir) !== "DOWN";
          if (toCeiling) { const b = surfaceAbove(n, cx, r.y + r.h); if (b === null) return false; r.y = b; }
          else { const s2 = surfaceBelow(n, cx, r.y + r.h); if (s2 === null) return false; r.y = s2 - r.h; }
          if (t.type === "PORTAL" || t.type === "SPIKES") t.params.facing = toCeiling ? "DOWN" : "UP"; else t.params.dir = toCeiling ? "DOWN" : "UP";
          if (t.type === "INVERTER" && !surfaceExistsFor(n, t)) return false;          // la colonne a besoin d'une surface en face
        } else if (id === "visible") {
          if (t.hidden) delete t.hidden; else t.hidden = true;
        } else if (id === "ghost") {
          if (t.ghost) delete t.ghost; else t.ghost = true;
        } else return false;
      } else if ((sel.kind === "entry" || sel.kind === "checkpoint") && id === "gravity") {
        const holder = sel.kind === "entry" ? n.entry : n.checkpoints[sel.index], sp = sel.kind === "entry" ? n.entry : n.checkpoints[sel.index].spawn;
        const cx = sp.x + ROBOT_W / 32, h = ROBOT_H / 16, toInverted = holder.gravity !== -1;
        if (toInverted) { const b = surfaceAbove(n, cx, sp.y + h); if (b === null) return false; sp.y = b; holder.gravity = -1; }
        else { const s2 = surfaceBelow(n, cx, sp.y); if (s2 === null) return false; sp.y = s2 - h; delete holder.gravity; }
      } else if (sel.kind === "plate" && id === "heavy") {
        const p = n.plates[sel.index];
        if (p.kind === "SWITCH") return false;
        if (p.minMass > 0) delete p.minMass; else p.minMass = 3;
      } else if (sel.kind === "plate" && id === "requireMode") {
        const p = n.plates[sel.index];
        if (!p.requires) return false;
        if (p.requires.mode === "HELD") delete p.requires;                    // 3e appui : on retire tous les prérequis
        else p.requires.mode = "HELD";
      } else if (id === "plateOrient" && sel.kind === "plate") {
        const p = n.plates[sel.index];
        if (p.kind === "DETECTOR") return false;
        const r = p.rect, cx = r.x + r.w / 2, toCeiling = p.facing !== "DOWN";
        if (toCeiling) { const b = surfaceAbove(n, cx, r.y + r.h); if (b === null) return false; r.y = b; p.facing = "DOWN"; }
        else { const s2 = surfaceBelow(n, cx, r.y + r.h); if (s2 === null) return false; r.y = s2 - r.h; delete p.facing; }
      } else if (id === "exitOrient" && sel.kind === "exit") {
        const r = n.exit, cx = r.x + r.w / 2, toCeiling = r.facing !== "DOWN";
        if (toCeiling) { const b = surfaceAbove(n, cx, r.y + r.h); if (b === null) return false; r.y = b; r.facing = "DOWN"; }
        else { const s2 = surfaceBelow(n, cx, r.y + r.h); if (s2 === null) return false; r.y = s2 - r.h; delete r.facing; }
      } else if (id === "visible" && (sel.kind === "terrain" || sel.kind === "trap" || sel.kind === "plate")) {
        const el = sel.kind === "terrain" ? n.terrain[sel.index] : sel.kind === "trap" ? n.traps[sel.index] : n.plates[sel.index];
        if (el.hidden) delete el.hidden; else el.hidden = true;
      } else if (id === "ghost" && (sel.kind === "terrain" || sel.kind === "trap" || sel.kind === "plate")) {
        const el = sel.kind === "terrain" ? n.terrain[sel.index] : sel.kind === "trap" ? n.traps[sel.index] : n.plates[sel.index];
        if (el.ghost) delete el.ghost; else el.ghost = true;
      } else if (sel.kind === "plate" && id === "detOrient") {
        const p = n.plates[sel.index];
        if (p.kind !== "DETECTOR") return false;
        p.rect = rotatedRect(p.rect);
      } else if (sel.kind === "plate" && id === "kind") {
        const p = n.plates[sel.index];
        if (p.kind === "DETECTOR") return false;
        if (p.kind === "SWITCH") delete p.kind; else { p.kind = "SWITCH"; delete p.minMass; }
      } else if (sel.kind === "cleaner" && id === "behavior") {
        const c = n.cleaners[sel.index], b = c.behavior === "JANITOR" ? "WARDEN" : "JANITOR";
        Object.assign(c, { behavior: b }, clone(CLEANER_DEFAULTS[b]));
        c.id = nextId(n.cleaners.filter((_, i) => i !== sel.index), b === "WARDEN" ? "warden" : "janitor");
      } else return false;
      commit(n);
      return true;
    },

    // ------------------------------------------------------------------ RÉGLAGES DU NIVEAU ------------------------------------------------------------------
    setName(name) { const n = clone(doc); n.name = String(name).trim().slice(0, NAME_MAX) || "Mon niveau"; commit(n, true); },          // décoratif : la validation reste
    setDifficulty(d) { const n = clone(doc); n.difficulty = Math.max(1, Math.min(5, d | 0)); commit(n, true); },                // décoratif : la validation reste
    /**
     * Choisit les corps proposés (1 à 4, dans l'ordre standard) et le corps de départ.
     * Niveau à ÉQUIPE FINIE : chaque corps de l'équipe doit rester proposé (sinon refus), et il n'y a pas de `startChassis` (c'est team.bodies[0]).
     */
    setRoster(list, start) {
      const order = Object.keys(CHASSIS);
      const roster = order.filter((k) => list.includes(k));
      if (roster.length === 0) return false;
      if (doc.team && doc.team.bodies.some((b) => !roster.includes(b))) return false;
      const n = clone(doc);
      n.roster = roster;
      if (n.team) delete n.startChassis;
      else n.startChassis = roster.includes(start) ? start : roster.includes(n.startChassis) ? n.startChassis : roster[0];
      commit(n);
      return true;
    },
    /** Corps de départ ; refusé sur un niveau à équipe finie (le départ y est le premier robot de l'équipe). */
    setStartChassis(k) { if (doc.team || !rosterOf(doc).includes(k)) return false; const n = clone(doc); n.startChassis = k; commit(n); return true; },
    setMaxCarcasses(v) { const n = clone(doc); n.maxCarcasses = Math.max(CARCASSES_MIN, Math.min(CARCASSES_MAX, v | 0)); commit(n); },

    // ------------------------------------------------------------------ VALIDATION ------------------------------------------------------------------
    /**
     * Enregistre la solution jouée par l'auteur (SANS la compter comme une modification : on peut annuler jusqu'à ce niveau
     * et la solution reste valable). À appeler APRÈS avoir vérifié le rejeu.
     */
    applyValidation(runs, deaths, ticks) {
      const n = clone(doc);
      n.declaredSolution = runs;
      n.sacrificesRequired = deaths;
      n.maxDurationS = Math.max(30, Math.ceil((ticks / 60) * 1.6) + 5);
      doc = n; bump();
    },
    /** Le document porte-t-il une solution enregistrée ? (pas encore rejouée : voir validateDoc) */
    hasSolution: () => Array.isArray(doc.declaredSolution) && doc.declaredSolution.length > 0,

    // ------------------------------------------------------------------ SÉLECTION PAR TOUCHER ------------------------------------------------------------------
    /**
     * Quel élément est sous le point (x,y) ? Les petits objets (plaques, personnages) l'emportent sur les pièges, qui l'emportent sur le terrain.
     * @param {number} tol Tolérance (px du monde) : grandit quand on dézoome, pour rester touchable au doigt.
     */
    hit(x, y, tol = 12) {
      const inside = (b, t) => b && x >= b.x - t && x <= b.x + b.w + t && y >= b.y - t && y <= b.y + b.h + t;
      const dist = (b) => Math.hypot(x - (b.x + b.w / 2), y - (b.y + b.h / 2));
      const groups = [
        ["plate", doc.plates.map((_, i) => i)], ["cleaner", doc.cleaners.map((_, i) => i)], ["checkpoint", doc.checkpoints.map((_, i) => i)],
        ["entry", [0]], ["exit", [0]], ["trap", doc.traps.map((_, i) => i)], ["terrain", doc.terrain.map((_, i) => i).reverse()],
      ];
      for (const [kind, idxs] of groups) {
        let best = null, bd = Infinity;
        for (const index of idxs) {
          const b = boundsOf(doc, { kind, index });
          const t = kind === "terrain" ? 0 : tol;
          if (inside(b, t)) { const d = dist(b); if (d < bd) { bd = d; best = { kind, index }; } }
        }
        if (best) return best;
      }
      return null;
    },
    /**
     * Poignée de redimensionnement sous (x,y) pour la sélection, ou null. Rayon `r` en px du monde.
     * Pour qu'on puisse toujours DÉPLACER un petit objet en l'attrapant au milieu, le rayon est limité à un quart de sa plus
     * petite dimension, et un objet fin (laser, porte) n'offre que les poignées de son grand axe (voir availableHandles).
     */
    handleAt(sel, x, y, r = 14) {
      if (!sel || !(sel.kind === "terrain" || sel.kind === "trap" || (sel.kind === "plate" && doc.plates[sel.index] && doc.plates[sel.index].kind === "DETECTOR"))) return null;
      const b = boundsOf(doc, sel);
      if (!b) return null;
      const avail = availableHandles(b);
      const reff = avail.length === 8 ? Math.min(r, Math.max(8, Math.min(b.w, b.h) / 4)) : r;
      for (const [name, hx, hy] of handlePoints(b)) {
        if (!avail.includes(name)) continue;
        // une poignée SORTIE d'un objet étroit a une zone limitée : sinon, à fort dézoom, elle recouvrirait tout l'objet et on ne pourrait plus le déplacer
        const out = ((name === "w" || name === "e") && b.w < THIN) || ((name === "n" || name === "s") && b.h < THIN);
        if (Math.hypot(x - hx, y - hy) <= (out ? Math.min(reff, THIN_OUT + 3) : reff)) return name;
      }
      return null;
    },
  };
  return api;
}

/** Les 8 poignées d'un rectangle : [nom, x, y]. */
export function handlePoints(b) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, r = b.x + b.w, bt = b.y + b.h;
  const ox = b.w < THIN ? THIN_OUT : 0, oy = b.h < THIN ? THIN_OUT : 0;                // objet étroit : les poignées de cet axe sortent de l'objet
  return [["nw", b.x, b.y], ["n", cx, b.y - oy], ["ne", r, b.y], ["e", r + ox, cy], ["se", r, bt], ["s", cx, bt + oy], ["sw", b.x, bt], ["w", b.x - ox, cy]];
}

/** Dimension en dessous de laquelle un objet est "fin" : il n'offre plus de poignée sur cette dimension (px). */
export const THIN = 24;
/**
 * Poignées proposées pour un rectangle : les 8 s'il est assez grand dans les deux sens ; sinon (mur étroit, porte, laser...) les 4 poignées
 * D'ARÊTE, sans les coins. Celles de l'axe FIN sont sorties de THIN_OUT px à l'extérieur de l'objet (voir handlePoints) : sans cela, deux
 * poignées à 20 px l'une de l'autre se recouvriraient et on ne pourrait plus régler la largeur d'une porte étroite.
 */
export function availableHandles(b) {
  if (b.w >= THIN && b.h >= THIN) return ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  return ["n", "e", "s", "w"];
}
/** Distance (px du monde) dont les poignées de l'axe fin d'un objet étroit sont sorties de l'objet. */
export const THIN_OUT = 12;

/** Rectangle après déplacement d'une poignée (accroché à la grille, taille minimale respectée). */
export function resizedRect(r, handle, dx, dy) {
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (handle.includes("w")) x0 = snap(r.x + dx);
  if (handle.includes("e")) x1 = snap(r.x + r.w + dx);
  if (handle.includes("n")) y0 = snap(r.y + dy);
  if (handle.includes("s")) y1 = snap(r.y + r.h + dy);
  if ((handle.includes("w") || handle.includes("e")) && x1 - x0 < MIN_SIZE) { if (handle.includes("w")) x0 = x1 - MIN_SIZE; else x1 = x0 + MIN_SIZE; }
  if ((handle.includes("n") || handle.includes("s")) && y1 - y0 < MIN_SIZE) { if (handle.includes("n")) y0 = y1 - MIN_SIZE; else y1 = y0 + MIN_SIZE; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Rectangle normalisé : coordonnées accrochées à la grille, largeur et hauteur positives et au moins MIN_SIZE. */
export function normRect(r) {
  const x0 = snap(Math.min(r.x, r.x + r.w)), x1 = snap(Math.max(r.x, r.x + r.w));
  const y0 = snap(Math.min(r.y, r.y + r.h)), y1 = snap(Math.max(r.y, r.y + r.h));
  return { x: x0, y: y0, w: Math.max(MIN_SIZE, x1 - x0), h: Math.max(MIN_SIZE, y1 - y0) };
}

function rectRef(doc, sel) {
  if (sel.kind === "terrain") return doc.terrain[sel.index];
  if (sel.kind === "trap") return doc.traps[sel.index] && doc.traps[sel.index].rect;
  if (sel.kind === "plate") return doc.plates[sel.index] && doc.plates[sel.index].rect;      // (seuls les détecteurs sont redimensionnables : voir resize)
  return null;
}

/** Position (coin haut-gauche) d'un objet de taille w x h posé au sol sous (x,y) : centré sur x, debout sur la surface la plus proche en dessous. */
function groundPoint(doc, x, y, w, h) {
  const gx = snap(x - w / 2);
  const surf = surfaceBelow(doc, gx + w / 2, y);
  return { x: gx, y: surf !== null ? surf - h : snap(y - h / 2) };
}
/** Comme groundPoint mais sans recentrer : n'aimante que si une surface est à moins de MAGNET px sous le BAS de l'objet. */
function magnet(doc, x, y, w, h) {
  const surf = surfaceBelow(doc, x + w / 2, y + h - 12, 12);
  if (surf !== null && surf - (y + h) >= -12 && surf - (y + h) <= MAGNET) return { x, y: surf - h };
  return { x, y };
}
/**
 * Colle un rectangle à la surface la plus PROCHE, sol ou plafond (à MAGNET px près) : modifie rect.y.
 * @returns {"UP"|"DOWN"|null} "DOWN" = accroché au plafond, "UP" = posé au sol, null = aucune surface assez proche (rien n'est changé)
 */
function snapRect(doc, rect) {
  const cx = rect.x + rect.w / 2, bottom = rect.y + rect.h;
  const below = surfaceBelow(doc, cx, bottom - 12, 12), above = surfaceAbove(doc, cx, rect.y + 12, 12);
  const dB = below === null ? Infinity : below - bottom, dA = above === null ? Infinity : rect.y - above;
  const okB = dB >= -12 && dB <= MAGNET, okA = dA >= -12 && dA <= MAGNET;
  if (okA && (!okB || dA < dB)) { rect.y = above; return "DOWN"; }
  if (okB) { rect.y = below - rect.h; return "UP"; }
  return null;
}
/** Où poser un objet de hauteur h quand on TOUCHE (cx, y) : au PLAFOND si le toucher est à moins de MAGNET sous un plafond, sinon au sol en dessous. */
function placeOnSurface(doc, cx, y, h) {
  const above = surfaceAbove(doc, cx, y, 8);
  if (above !== null && y - above <= MAGNET) return { y: above, facing: "DOWN" };
  const below = surfaceBelow(doc, cx, y, 8);
  return { y: below !== null ? below - h : snap(y - h / 2), facing: null };
}
/** Un rectangle collé à un plafond ("DOWN") ou à un sol ("UP") ? null s'il ne touche ni l'un ni l'autre (à 8 px près). */
function autoFacing(doc, rect) {
  const cx = rect.x + rect.w / 2, above = surfaceAbove(doc, cx, rect.y + 8, 8), below = surfaceBelow(doc, cx, rect.y + rect.h - 8, 8);
  if (above !== null && Math.abs(rect.y - above) <= 8) return "DOWN";
  if (below !== null && Math.abs(below - (rect.y + rect.h)) <= 8) return "UP";
  return null;
}

// ====================================================================================================================
// VALIDATION
// ====================================================================================================================

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Vérifie un document de niveau. `errors` empêche de jouer ; `warnings` signale un niveau suspect (mais jouable).
 * @returns {{errors:string[], warnings:string[], level:Object|null}}
 */
export function validateDoc(rawDoc) {
  const errors = [], warnings = [];
  const doc = rawDoc && typeof rawDoc === "object" && Array.isArray(rawDoc.plates || []) ? normalizeDoc(clone(rawDoc)) : rawDoc;
  let level = null;
  try { level = buildLevel(doc, { allowEmptyPlates: true }); } catch (e) { errors.push(String(e.message).replace(/^Niveau "[^"]*" invalide : /, "")); }
  if (!level) return { errors, warnings, level };           // document mal formé : les contrôles suivants supposent un niveau déjà structurellement valide
  const robot = { w: ROBOT_W / 16, h: ROBOT_H / 16 };
  // Départ : l'entrée, ou CHAQUE station d'un niveau à stations (même contrôle).
  const starts = doc.stations ? doc.stations.map((s) => ({ box: { x: s.x, y: s.y, ...robot }, name: `La station ${s.id}` })) : [{ box: { x: doc.entry.x, y: doc.entry.y, ...robot }, name: "Le départ" }];
  for (const { box, name } of starts) {
    if (doc.terrain.some((t) => overlaps(box, t))) errors.push(`${name} est dans un bloc.`);
    if ((doc.traps || []).some((t) => t.type === "SPIKES" && t.rect && overlaps(box, t.rect))) errors.push(`${name} est sur des pointes.`);
  }
  if (doc.terrain.some((t) => overlaps(doc.exit, t))) warnings.push("La sortie touche un bloc.");
  for (const c of doc.checkpoints || []) {
    const box = { x: c.spawn.x, y: c.spawn.y, ...robot };
    if (doc.terrain.some((t) => overlaps(box, t))) errors.push(`L'imprimante ${c.id} est dans un bloc.`);
  }
  for (const p of doc.plates || []) {
    if (p.links.length === 0) warnings.push(`Le bouton ${p.id} n'est relié à rien.`);
    if (p.facing === "DOWN" && !p.kind && p.links.some((l) => l.mode === "HOLD")) warnings.push(`Le bouton ${p.id} est au plafond : un cadavre ne peut pas le tenir (il tombe), seul un robot vivant l'enfoncera.`);
    if (p.kind !== "DETECTOR" && p.facing === "DOWN" && !doc.terrain.some((t) => !t.ghost && p.rect.x + p.rect.w / 2 >= t.x && p.rect.x + p.rect.w / 2 <= t.x + t.w && Math.abs(t.y + t.h - p.rect.y) <= 12)) warnings.push(`Le bouton ${p.id} n'est accroché à aucun bloc.`);
    else if (p.kind !== "DETECTOR" && p.facing !== "DOWN" && !doc.terrain.some((t) => p.rect.x + p.rect.w / 2 >= t.x && p.rect.x + p.rect.w / 2 <= t.x + t.w && Math.abs(t.y - (p.rect.y + p.rect.h)) <= 12)) warnings.push(`Le bouton ${p.id} ne repose sur aucun bloc.`);
  }
  for (const p of doc.plates || []) if (p.requires && p.requires.ids.some((id) => (doc.plates.find((q) => q.id === id) || {}).ghost)) warnings.push(`Le bouton ${p.id} dépend d'un bouton traversable : il restera verrouillé pour toujours.`);
  for (const p of doc.plates || []) if (p.ghost && p.links.length) warnings.push(`Le bouton ${p.id} est traversable : il ne s'enfoncera jamais.`);
  for (const t of doc.traps || []) if (t.type === "DOOR" && !trapStartOn(t) && !(doc.plates || []).some((p) => p.links.some((l) => l.id === t.id))) warnings.push(`La porte ${t.id} n'a aucun bouton : elle restera fermée.`);
  {
    const e = doc.exit, ceil = e.facing === "DOWN", cx = e.x + e.w / 2;
    if (!doc.terrain.some((t) => !t.ghost && cx >= t.x && cx <= t.x + t.w && Math.abs(ceil ? t.y + t.h - e.y : t.y - (e.y + e.h)) <= 12)) warnings.push(ceil ? "La sortie n'est accrochée à aucun bloc." : "La sortie ne repose sur aucun bloc.");
  }
  return { errors, warnings, level };
}
