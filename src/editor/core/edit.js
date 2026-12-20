// CŒUR COMMUN DES ÉDITEURS : opérations d'édition (étape 1b ; docs/ETUDE-EDITEUR.md §7.8).
// Pur : aucun DOM. Chaque opération reçoit un niveau et RENVOIE UN NOUVEAU niveau (l'ancien n'est jamais modifié), ce qui
// donne gratuitement annuler / rétablir (createHistory) et la garantie qu'un élément non touché reste identique, champs
// inconnus compris. Une opération impossible lève une EditError au message en français (affiché tel quel).
//
// Éléments MODIFIABLES à l'étape 1b : blocs (terrain), pointes (SPIKES), portes et trappes (DOOR), boutons (plates de type
// PLATE), départ unique (entry), sortie (exit). Tout le reste est DESSINÉ (cadre étiqueté), conservé tel quel et signalé
// « non modifiable pour l'instant ».

import { ROBOT_W, ROBOT_H } from "../../core/constants.js";
import { DEFAULT_START_ON } from "../../core/loader.js";

/** Tailles par défaut (px). Robot et sortie : celles du jeu ; bouton : celle de l'éditeur du téléphone. */
export const ROBOT_SIZE = Object.freeze({ w: ROBOT_W / 16, h: ROBOT_H / 16 });
export const EXIT_SIZE = Object.freeze({ w: 40, h: 80 });
export const PLATE_SIZE = Object.freeze({ w: 30, h: 6 });
export const DEFAULT_SIZE = Object.freeze({ block: { w: 64, h: 32 }, spikes: { w: 64, h: 16 }, door: { w: 20, h: 120 } });
/** Pas de grille proposés (px) ; 1/16 px = la précision du moteur (le chargeur multiplie par 16). */
export const GRID_STEPS = Object.freeze([1 / 16, 8, 16, 32]);
export const DEFAULT_GRID = 16;
/** Pas de l'aimantation quand la grille est coupée ou qu'Alt est maintenu : la précision du moteur. */
export const FREE_STEP = 1 / 16;
/** Nombre de pas d'annulation gardés. */
export const UNDO_LIMIT = 100;
/** Pièges qu'un bouton peut commander (ceux qui ont un état actif / inactif, d'après le chargeur). */
export const POWERABLE = Object.freeze(Object.keys(DEFAULT_START_ON));
/** Modes d'un lien et leur nom affiché. */
export const LINK_MODE_LABELS = Object.freeze({ HOLD: "maintenu", TOGGLE: "bascule", SET_ON: "active", SET_OFF: "désactive" });

/** Erreur d'édition : son message est montré à l'auteur. */
export class EditError extends Error {}

/**
 * Aimante une valeur sur un pas (1/16 px exact en virgule flottante : puissance de 2).
 * @param {number} v
 * @param {number} step
 */
export const snapTo = (v, step) => Math.round(v / step) * step + 0;

const clone = (o) => JSON.parse(JSON.stringify(o));
const fail = (m) => { throw new EditError(m); };

// ---------------------------------------------------------------- éléments et références

/**
 * Référence d'un élément : {kind:"terrain", i} | {kind:"trap", id} | {kind:"plate", id} | {kind:"entry"} | {kind:"exit"}
 * | {kind:"station", id} | {kind:"squad", i} | {kind:"checkpoint", id} (étape 4d)
 * | {kind:"other", family, i} (élément non modifiable : family = champ du niveau).
 * @param {Object|null} a
 * @param {Object|null} b
 */
export const sameRef = (a, b) => !!a && !!b && a.kind === b.kind && a.i === b.i && a.id === b.id && a.family === b.family;

const TRAP_LABELS = { SPIKES: "Pointes", DOOR: "Porte", LASER: "Laser", PORTAL: "Portail", INVERTER: "Inverseur", CRUMBLE: "Bloc friable", GRAVITY_FLIP: "Inversion de gravité" };
const PLATE_LABELS = { PLATE: "Bouton", SWITCH: "Interrupteur", DETECTOR: "Détecteur" };
const CLEANER_SIZE = { JANITOR: { w: 36, h: 36 }, WARDEN: { w: 44, h: 52 } };

/** Familles NON modifiables pour l'instant, dessinées en cadre étiqueté. */
const OTHER_FAMILIES = [
  ["triggers", "Déclencheur", (e) => e.rect],
  ["purgeZones", "Zone de purge", (e) => e.rect],
  ["cleaners", "Nettoyeur", (e) => e.home && { x: e.home.x, y: e.home.y, ...(CLEANER_SIZE[e.behavior] || { w: e.w || 36, h: e.h || 36 }) }],
];
/** ÉTAPE 4d : familles modifiables repérées par id (stations, points de contrôle) ou par rang (robots en veille). */
const ROBOT_FAMILIES = [
  ["checkpoints", "checkpoint", "Point de contrôle", (e) => e.rect],
  ["stations", "station", "Station", (e) => ({ x: e.x, y: e.y, ...ROBOT_SIZE })],
  ["squad", "squad", "Robot en veille", (e) => ({ x: e.x, y: e.y, ...ROBOT_SIZE })],
];
const refIn = (kind, e, i) => (kind === "squad" ? { kind, i } : { kind, id: e.id });
const findIn = (doc, ref) => { const fam = ROBOT_FAMILIES.find((f) => f[1] === ref.kind); if (!fam) return null; const a = doc[fam[0]]; if (!Array.isArray(a)) return null; return ref.kind === "squad" ? a[ref.i] || null : a.find((e) => e && e.id === ref.id) || null; };

/** Champs du niveau que l'éditeur ne sait pas encore modifier (affichés dans les réglages s'ils sont présents). */
export const LEVEL_FIELDS_LOCKED = Object.freeze({ view: "vue fixe", loops: "boucles", tether: "fil", gravityEvents: "gravité programmée", designNotes: "notes de conception" });

/** « Pointes p1 », mais « pointes1 » seul quand l'id contient déjà le mot (pas de « Pointes pointes1 »). */
const named = (label, id) => (!id ? label : String(id).toLowerCase().startsWith(label.toLowerCase().slice(0, 5)) ? String(id) : `${label} ${id}`);

const isRect = (r) => !!r && [r.x, r.y, r.w, r.h].every((v) => typeof v === "number" && Number.isFinite(v));

/**
 * Le niveau peut-il être modifié à cet endroit à l'étape 1b ?
 * @param {Object} doc
 * @param {Object} ref
 */
export function isEditable(doc, ref) {
  if (!ref) return false;
  if (ref.kind === "terrain") return isRect((doc.terrain || [])[ref.i]);
  if (ref.kind === "trap") { const t = findTrap(doc, ref.id); return !!t && (t.type === "SPIKES" || t.type === "DOOR") && isRect(t.rect); }
  if (ref.kind === "plate") { const p = findPlate(doc, ref.id); return !!p && (p.kind === undefined || p.kind === "PLATE") && isRect(p.rect); }
  if (ref.kind === "entry") return !!doc.entry;
  if (ref.kind === "exit") return isRect(doc.exit);
  if (ref.kind === "station" || ref.kind === "squad") { const e = findIn(doc, ref); return !!e && typeof e.x === "number" && typeof e.y === "number"; }
  if (ref.kind === "checkpoint") { const e = findIn(doc, ref); return !!e && isRect(e.rect) && !!e.spawn && typeof e.spawn.x === "number" && typeof e.spawn.y === "number"; }
  return false;
}

const findTrap = (doc, id) => (doc.traps || []).find((t) => t.id === id);
const findPlate = (doc, id) => (doc.plates || []).find((p) => p.id === id);

/**
 * Tous les éléments dessinables, dans l'ORDRE DE DESSIN (le dernier est au-dessus).
 * @param {Object} doc
 * @returns {{ref:Object, kind:string, rect:{x:number,y:number,w:number,h:number}, label:string, editable:boolean}[]}
 */
export function elementsOf(doc) {
  const out = [];
  (doc.terrain || []).forEach((r, i) => { if (isRect(r)) out.push({ ref: { kind: "terrain", i }, kind: "block", rect: r, label: "Bloc", editable: true }); });
  for (const [family, label, rectOf] of OTHER_FAMILIES) {
    if (!Array.isArray(doc[family])) continue;
    doc[family].forEach((e, i) => { const r = e && rectOf(e); if (isRect(r)) out.push({ ref: { kind: "other", family, i }, kind: "other", rect: r, label: named(label, e.id), editable: false }); });
  }
  for (const [family, kind, label, rectOf] of ROBOT_FAMILIES) {
    if (!Array.isArray(doc[family])) continue;
    doc[family].forEach((e, i) => {
      const r = e && rectOf(e); if (!isRect(r)) return;
      const ref = refIn(kind, e, i), editable = isEditable(doc, ref);
      out.push({ ref: editable ? ref : { kind: "other", family, i }, kind: editable ? kind : "other", rect: r, label: kind === "squad" ? `${label} ${i + 1}` : named(label, e.id), editable });
    });
  }
  for (const t of doc.traps || []) {
    if (!isRect(t.rect)) continue;
    const ref = { kind: "trap", id: t.id }, editable = isEditable(doc, ref);
    const label = t.type === "DOOR" && (t.params && t.params.orient === "H") ? "Trappe" : TRAP_LABELS[t.type] || t.type;
    out.push({ ref, kind: editable ? t.type.toLowerCase() : "other", rect: t.rect, label: named(label, t.id), editable });
  }
  for (const p of doc.plates || []) {
    if (!isRect(p.rect)) continue;
    const ref = { kind: "plate", id: p.id }, editable = isEditable(doc, ref);
    out.push({ ref, kind: editable ? "plate" : "other", rect: p.rect, label: named(PLATE_LABELS[p.kind || "PLATE"] || p.kind, p.id), editable });
  }
  if (isRect(doc.exit)) out.push({ ref: { kind: "exit" }, kind: "exit", rect: doc.exit, label: "Sortie", editable: true });
  if (doc.entry && typeof doc.entry.x === "number" && typeof doc.entry.y === "number") out.push({ ref: { kind: "entry" }, kind: "entry", rect: { x: doc.entry.x, y: doc.entry.y, ...ROBOT_SIZE }, label: "Départ", editable: true });
  return out;
}

/**
 * Élément sous un point (le plus haut dans l'ordre de dessin ; à égalité de profondeur, le plus petit).
 * @param {Object} doc
 * @param {number} x
 * @param {number} y
 * @param {number} [tol] marge (px du monde) pour attraper les éléments fins
 * @returns {Object|null} référence
 */
export function hitTest(doc, x, y, tol = 0) {
  const els = elementsOf(doc);
  for (let k = els.length - 1; k >= 0; k--) {
    const r = els[k].rect;
    if (x >= r.x - tol && x <= r.x + r.w + tol && y >= r.y - tol && y <= r.y + r.h + tol) return els[k].ref;
  }
  return null;
}

/**
 * Rectangle d'un élément (px), ou null.
 * @param {Object} doc
 * @param {Object} ref
 */
export function rectOf(doc, ref) {
  const e = elementsOf(doc).find((el) => sameRef(el.ref, ref));
  return e ? { ...e.rect } : null;
}

/** L'élément se redimensionne-t-il (poignées) ? Blocs, pointes, portes. */
export const isResizable = (doc, ref) => isEditable(doc, ref) && (ref.kind === "terrain" || ref.kind === "trap");

/**
 * Un élément de taille fixe POSÉ (départ, bouton, sortie) s'aimante par le BORD QUI TOUCHE son appui : le bas au sol, le haut
 * au plafond (facing DOWN). Sinon un bouton de 6 px aimanté par le haut sur une grille de 16 s'enfoncerait dans le sol.
 * Les autres éléments s'aimantent par leur coin haut-gauche.
 * @param {Object} doc
 * @param {Object} ref
 * @param {number} x coin haut-gauche voulu
 * @param {number} y
 * @param {number} step pas de la grille
 * @returns {{x:number,y:number}}
 */
export function snapPosition(doc, ref, x, y, step) {
  const r = rectOf(doc, ref);
  const ceiling = (ref.kind === "plate" && (findPlate(doc, ref.id) || {}).facing === "DOWN") || (ref.kind === "exit" && doc.exit && doc.exit.facing === "DOWN");
  const bottom = r && !ceiling && (ref.kind === "entry" || ref.kind === "plate" || ref.kind === "exit");
  return { x: snapTo(x, step), y: bottom ? snapTo(y + r.h, step) - r.h : snapTo(y, step) };
}

/**
 * Coin haut-gauche d'un élément de taille fixe posé au clic en (cx, cy) : centré en largeur, le BAS aimanté sur la grille
 * (là où on clique, il se pose dessus).
 * @param {{w:number,h:number}} size
 * @param {number} cx
 * @param {number} cy
 * @param {number} step
 */
export const placeOnGrid = (size, cx, cy, step) => ({ x: snapTo(cx - size.w / 2, step), y: snapTo(cy + size.h / 2, step) - size.h });

// ---------------------------------------------------------------- création

/** Prochain id libre « prefixN ». */
function nextId(list, prefix) {
  const used = new Set((list || []).map((e) => e && e.id));
  for (let n = 1; ; n++) if (!used.has(prefix + n)) return prefix + n;
}
const rect4 = (r) => ({ x: r.x, y: r.y, w: r.w, h: r.h });
const checkRect = (r) => { if (!isRect(r) || r.w <= 0 || r.h <= 0) fail("Rectangle vide : tracez un rectangle plus grand."); };

/** Les pointes collées SOUS un bloc pendent vers le bas (comme dans l'éditeur du téléphone). */
const touchesCeiling = (doc, r) => (doc.terrain || []).some((t) => isRect(t) && Math.abs(t.y + t.h - r.y) < 0.5 && r.x < t.x + t.w && r.x + r.w > t.x);

/**
 * Ajoute un élément rectangulaire.
 * @param {Object} doc
 * @param {"block"|"spikes"|"door"} kind
 * @param {{x:number,y:number,w:number,h:number}} r
 * @returns {{doc:Object, ref:Object}}
 */
export function addRect(doc, kind, r) {
  checkRect(r);
  const n = clone(doc);
  if (kind === "block") { n.terrain = n.terrain || []; n.terrain.push(rect4(r)); return { doc: n, ref: { kind: "terrain", i: n.terrain.length - 1 } }; }
  n.traps = n.traps || [];
  if (kind === "spikes") {
    const t = { id: nextId(n.traps, "pointes"), type: "SPIKES", rect: rect4(r), params: touchesCeiling(n, r) ? { facing: "DOWN" } : {} };
    n.traps.push(t);
    return { doc: n, ref: { kind: "trap", id: t.id } };
  }
  if (kind === "door") {
    const t = { id: nextId(n.traps, "porte"), type: "DOOR", rect: rect4(r), params: { orient: r.w > r.h ? "H" : "V" } };
    n.traps.push(t);
    return { doc: n, ref: { kind: "trap", id: t.id } };
  }
  return fail(`Élément inconnu : ${kind}`);
}

/**
 * Ajoute un bouton (plaque) dont le coin haut-gauche est (x, y).
 * @returns {{doc:Object, ref:Object}}
 */
export function addPlate(doc, x, y) {
  const n = clone(doc);
  n.plates = n.plates || [];
  const p = { id: nextId(n.plates, "bouton"), rect: { x, y, ...PLATE_SIZE }, links: [] };
  n.plates.push(p);
  return { doc: n, ref: { kind: "plate", id: p.id } };
}

/**
 * Pose (ou déplace) le départ unique. Refusé dans un niveau à stations (le chargeur l'interdit).
 * @returns {{doc:Object, ref:Object}}
 */
export function setEntry(doc, x, y) {
  if (doc.stations !== undefined) fail("Niveau à stations : le départ est remplacé par les stations (mode de départ : réglages du niveau).");
  const n = clone(doc);
  n.entry = n.entry ? Object.assign(n.entry, { x, y }) : { x, y };
  return { doc: n, ref: { kind: "entry" } };
}

/**
 * Pose (ou déplace) la sortie.
 * @returns {{doc:Object, ref:Object}}
 */
export function setExit(doc, x, y) {
  const n = clone(doc);
  n.exit = isRect(n.exit) ? Object.assign(n.exit, { x, y }) : { x, y, ...EXIT_SIZE };
  return { doc: n, ref: { kind: "exit" } };
}

// ---------------------------------------------------------------- modification

const requireEditable = (doc, ref) => { if (!isEditable(doc, ref)) fail("Élément non modifiable pour l'instant."); };

/** Objet (dans `n`) qui porte la position de l'élément : le rectangle, ou entry. */
function boxIn(n, ref) {
  if (ref.kind === "terrain") return n.terrain[ref.i];
  if (ref.kind === "trap") return findTrap(n, ref.id).rect;
  if (ref.kind === "plate") return findPlate(n, ref.id).rect;
  if (ref.kind === "entry") return n.entry;
  if (ref.kind === "exit") return n.exit;
  if (ref.kind === "station" || ref.kind === "squad") return findIn(n, ref);
  if (ref.kind === "checkpoint") return findIn(n, ref).rect;
  return null;
}

/**
 * Place le coin haut-gauche d'un élément en (x, y).
 * @returns {Object} nouveau niveau
 */
export function moveTo(doc, ref, x, y) {
  requireEditable(doc, ref);
  const n = clone(doc), b = boxIn(n, ref);
  if (b.x === x && b.y === y) return doc;
  if (ref.kind === "checkpoint") { const c = findIn(n, ref); c.spawn.x += x - b.x; c.spawn.y += y - b.y; }   // le robot réimprimé suit sa zone
  b.x = x; b.y = y;
  return n;
}

/**
 * Change le rectangle d'un bloc, de pointes ou d'une porte.
 * @returns {Object} nouveau niveau
 */
export function resizeTo(doc, ref, r) {
  requireEditable(doc, ref);
  if (!isResizable(doc, ref)) fail("Cet élément garde sa taille.");
  checkRect(r);
  const n = clone(doc), b = boxIn(n, ref);
  if (b.x === r.x && b.y === r.y && b.w === r.w && b.h === r.h) return doc;
  Object.assign(b, rect4(r));
  return n;
}

/**
 * Rectangle obtenu en tirant une POIGNÉE (nw, n, ne, e, se, s, sw, w) jusqu'au point (x, y) : seuls les bords de la poignée
 * bougent ; taille minimale `min` ; un bord tiré au-delà du bord opposé s'y arrête.
 * @param {{x:number,y:number,w:number,h:number}} r rectangle de départ
 * @param {string} handle
 * @param {number} x
 * @param {number} y
 * @param {number} min
 */
export function resizeRect(r, handle, x, y, min) {
  let L = r.x, T = r.y, R = r.x + r.w, B = r.y + r.h;
  if (handle.includes("w")) L = Math.min(x, R - min);
  if (handle.includes("e")) R = Math.max(x, L + min);
  if (handle.includes("n")) T = Math.min(y, B - min);
  if (handle.includes("s")) B = Math.max(y, T + min);
  return { x: L, y: T, w: R - L, h: B - T };
}

/**
 * Supprime un élément. Un piège supprimé disparaît aussi des liens des boutons. Refusé si un élément non modifiable en
 * dépend (déclencheur, prérequis d'un autre bouton) : le niveau deviendrait invalide sans qu'on puisse le réparer ici.
 * @returns {Object} nouveau niveau
 */
export function removeRef(doc, ref) {
  requireEditable(doc, ref);
  const n = clone(doc);
  if (ref.kind === "terrain") n.terrain.splice(ref.i, 1);
  else if (ref.kind === "trap") {
    if ((n.triggers || []).some((t) => (t.trapIds || (t.trap ? [t.trap] : [])).includes(ref.id))) fail(`« ${ref.id} » est commandé par un déclencheur (non modifiable pour l'instant) : suppression refusée.`);
    n.traps = n.traps.filter((t) => t.id !== ref.id);
    for (const p of n.plates || []) {
      if (Array.isArray(p.links)) p.links = p.links.filter((l) => l.id !== ref.id);
      if (Array.isArray(p.trapIds)) p.trapIds = p.trapIds.filter((id) => id !== ref.id);
    }
  } else if (ref.kind === "plate") {
    if ((n.plates || []).some((p) => p.requires && Array.isArray(p.requires.ids) && p.requires.ids.includes(ref.id))) fail(`« ${ref.id} » est le prérequis d'un autre bouton : suppression refusée.`);
    n.plates = n.plates.filter((p) => p.id !== ref.id);
  } else if (ref.kind === "entry") delete n.entry;
  else if (ref.kind === "exit") delete n.exit;
  else if (ref.kind === "station") {
    const rest = n.stations.filter((s) => s.id !== ref.id);
    if (!rest.length) fail("Il reste au moins une station : pour revenir au départ unique, changez le mode de départ (réglages du niveau).");
    if (!rest.some((s) => s.pre !== undefined)) fail("Au moins une station doit garder un robot pré-imprimé : donnez-en un à une autre station d'abord.");
    const per = n.budget && n.budget.per ? Object.keys(n.budget.per) : [];
    const orphan = per.find((k) => !rest.some((s) => Array.isArray(s.bodies) && s.bodies.includes(k)));
    if (orphan) fail(`La réserve plafonne « ${orphan} », que plus aucune station n'imprimerait : retirez d'abord ce plafond.`);
    n.stations = rest;
  } else if (ref.kind === "squad") { n.squad.splice(ref.i, 1); if (!n.squad.length) delete n.squad; }
  else if (ref.kind === "checkpoint") {
    const by = (n.stations || []).find((s) => s.unlock === ref.id);
    if (by) fail(`La station « ${by.id} » est verrouillée par ce point de contrôle : retirez d'abord son verrou.`);
    n.checkpoints = n.checkpoints.filter((c) => c.id !== ref.id);
  }
  return n;
}

/**
 * Duplique un bloc, des pointes, une porte ou un bouton, décalé de (dx, dy). Un bouton dupliqué garde ses liens.
 * @returns {{doc:Object, ref:Object}}
 */
export function duplicateRef(doc, ref, dx, dy) {
  requireEditable(doc, ref);
  if (ref.kind === "entry" || ref.kind === "exit") fail("Le départ et la sortie sont uniques.");
  if (ref.kind === "station" || ref.kind === "squad" || ref.kind === "checkpoint") fail("Posez-en un nouveau avec son outil (ses réglages dépendent du reste du niveau).");
  const n = clone(doc);
  if (ref.kind === "terrain") { const r = { ...n.terrain[ref.i] }; r.x += dx; r.y += dy; n.terrain.push(r); return { doc: n, ref: { kind: "terrain", i: n.terrain.length - 1 } }; }
  if (ref.kind === "trap") {
    const t = clone(findTrap(n, ref.id));
    t.id = nextId(n.traps, t.type === "DOOR" ? "porte" : "pointes"); t.rect.x += dx; t.rect.y += dy;
    n.traps.push(t);
    return { doc: n, ref: { kind: "trap", id: t.id } };
  }
  const p = clone(findPlate(n, ref.id));
  p.id = nextId(n.plates, "bouton"); p.rect.x += dx; p.rect.y += dy;
  n.plates.push(p);
  return { doc: n, ref: { kind: "plate", id: p.id } };
}

/**
 * Propriété d'un élément. Valeur par défaut = champ ABSENT (comme le jeu et l'éditeur du téléphone).
 * Propriétés : pointes facing ; porte orient, closeFrom (verticale), side (trappe), startOn ; bouton facing ; sortie facing.
 * @param {Object} doc
 * @param {Object} ref
 * @param {string} key
 * @param {string|boolean} value
 * @returns {Object} nouveau niveau
 */
export function setProp(doc, ref, key, value) {
  requireEditable(doc, ref);
  const n = clone(doc);
  const setOrDrop = (o, k, v, dflt) => { if (v === dflt) delete o[k]; else o[k] = v; };
  if (ref.kind === "trap") {
    const t = findTrap(n, ref.id);
    t.params = t.params || {};
    if (t.type === "SPIKES" && key === "facing" && ["UP", "DOWN"].includes(value)) setOrDrop(t.params, "facing", value, "UP");
    else if (t.type === "DOOR" && key === "orient" && ["V", "H"].includes(value)) {
      t.params.orient = value;
      if (value === "H") delete t.params.closeFrom; else delete t.params.side;   // closeFrom : porte verticale seulement ; side : trappe seulement
    } else if (t.type === "DOOR" && key === "closeFrom" && ["TOP", "BOTTOM"].includes(value)) {
      if (t.params.orient === "H") fail("Une trappe se règle avec le côté du caisson, pas avec « depuis le haut / le bas ».");
      setOrDrop(t.params, "closeFrom", value, "TOP");
    } else if (t.type === "DOOR" && key === "side" && ["LEFT", "RIGHT"].includes(value)) {
      if (t.params.orient !== "H") fail("Le côté du caisson ne concerne que les trappes.");
      setOrDrop(t.params, "side", value, "LEFT");
    } else if (t.type === "DOOR" && key === "startOn" && typeof value === "boolean") setOrDrop(t.params, "startOn", value, false);
    else fail(`Propriété inconnue : ${key}`);
  } else if (ref.kind === "plate" && key === "facing" && ["UP", "DOWN"].includes(value)) setOrDrop(findPlate(n, ref.id), "facing", value, "UP");
  else if (ref.kind === "exit" && key === "facing" && ["UP", "DOWN"].includes(value)) setOrDrop(n.exit, "facing", value, "UP");
  else fail(`Propriété inconnue : ${key}`);
  return JSON.stringify(n) === JSON.stringify(doc) ? doc : n;
}

/**
 * Nom du niveau (ne change pas la partie).
 * @returns {Object} nouveau niveau
 */
export function setName(doc, name) {
  const v = String(name || "").trim().slice(0, 40);
  if (!v) fail("Le nom ne peut pas être vide.");
  if (v === doc.name) return doc;
  return { ...clone(doc), name: v };
}

/**
 * Déclare la solution (suites [touches, nombre]) : à n'appeler qu'après un rejeu gagnant.
 * @returns {Object} nouveau niveau
 */
export function setSolution(doc, runs) {
  const n = clone(doc);
  n.declaredSolution = clone(runs);
  return n;
}

// ---------------------------------------------------------------- liens bouton → piège

/** Liens d'un bouton au format `links` (l'ancien `trapIds` est lu comme des liens MAINTENUS). */
const linksOf = (p) => (Array.isArray(p.links) ? p.links : (p.trapIds || (p.trap ? [p.trap] : [])).map((id) => ({ id, mode: "HOLD" })));

/**
 * Ajoute le lien bouton → piège s'il n'existe pas, le retire sinon.
 * @returns {{doc:Object, linked:boolean}}
 */
export function toggleLink(doc, plateId, trapId) {
  requireEditable(doc, { kind: "plate", id: plateId });
  const t = findTrap(doc, trapId);
  if (!t) fail(`Piège « ${trapId} » introuvable.`);
  if (!POWERABLE.includes(t.type)) fail(`Un bouton ne peut pas commander « ${TRAP_LABELS[t.type] || t.type} ».`);
  const n = clone(doc), p = findPlate(n, plateId), links = linksOf(p);
  const has = links.some((l) => l.id === trapId);
  p.links = has ? links.filter((l) => l.id !== trapId) : [...links, { id: trapId, mode: "HOLD" }];
  delete p.trapIds; delete p.trap;
  return { doc: n, linked: !has };
}

/**
 * Mode d'un lien existant.
 * @returns {Object} nouveau niveau
 */
export function setLinkMode(doc, plateId, trapId, mode) {
  requireEditable(doc, { kind: "plate", id: plateId });
  if (!LINK_MODE_LABELS[mode]) fail(`Mode de lien inconnu : ${mode}`);
  const n = clone(doc), p = findPlate(n, plateId), links = linksOf(p);
  const l = links.find((x) => x.id === trapId);
  if (!l) fail("Ce lien n'existe pas.");
  if (l.mode === mode) return doc;
  l.mode = mode;
  p.links = links; delete p.trapIds; delete p.trap;
  return n;
}

/**
 * Lettre du n-ième badge : A … Z, puis A2 … Z2, A3 …
 * @param {number} k (0 = A)
 */
export const badgeLetter = (k) => String.fromCharCode(65 + (k % 26)) + (k >= 26 ? String(Math.floor(k / 26) + 1) : "");

/**
 * BADGES DES LIENS : une lettre par piège commandé par au moins un bouton (dans l'ordre des pièges du niveau), reprise
 * sur chaque bouton qui le commande. Le même badge est donc dessiné sur les deux éléments liés.
 * @param {Object} doc
 * @returns {{traps:Object<string,string>, plates:Object<string,string[]>}}
 */
export function linkBadges(doc) {
  const targets = new Set();
  for (const p of doc.plates || []) for (const l of linksOf(p)) targets.add(l.id);
  const traps = {};
  let k = 0;
  for (const t of doc.traps || []) if (targets.has(t.id) && !(t.id in traps)) traps[t.id] = badgeLetter(k++);
  const plates = {};
  for (const p of doc.plates || []) { const ls = linksOf(p).map((l) => traps[l.id]).filter(Boolean); if (ls.length) plates[p.id] = ls; }
  return { traps, plates };
}

/**
 * Paires liées (pour dessiner les traits) : [{plate, trap, mode}].
 * @param {Object} doc
 */
export function linkPairs(doc) {
  const out = [];
  for (const p of doc.plates || []) for (const l of linksOf(p)) if (findTrap(doc, l.id)) out.push({ plate: p.id, trap: l.id, mode: l.mode || "HOLD" });
  return out;
}

// ---------------------------------------------------------------- annuler / rétablir

/**
 * Historique d'édition (100 pas). Les niveaux sont des valeurs (jamais modifiés en place) : on garde les références.
 * @param {Object} doc
 * @param {number} [limit]
 */
export function createHistory(doc, limit = UNDO_LIMIT) {
  let past = [], future = [], cur = doc;
  return {
    get doc() { return cur; },
    /** Nouvel état (ignoré s'il est identique). */
    apply(next) { if (next === cur) return false; past.push(cur); if (past.length > limit) past.shift(); cur = next; future = []; return true; },
    undo() { if (!past.length) return false; future.push(cur); cur = past.pop(); return true; },
    redo() { if (!future.length) return false; past.push(cur); cur = future.pop(); return true; },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    /** Repart d'un niveau (ouverture) : l'historique est vidé. */
    reset(next) { past = []; future = []; cur = next; },
  };
}
