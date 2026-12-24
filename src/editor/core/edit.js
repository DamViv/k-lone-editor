// CŒUR COMMUN DES ÉDITEURS : opérations d'édition (étape 1b ; docs/ETUDE-EDITEUR.md §7.8).
// Pur : aucun DOM. Chaque opération reçoit un niveau et RENVOIE UN NOUVEAU niveau (l'ancien n'est jamais modifié), ce qui
// donne gratuitement annuler / rétablir (createHistory) et la garantie qu'un élément non touché reste identique, champs
// inconnus compris. Une opération impossible lève une EditError au message en français (affiché tel quel).
//
// Éléments MODIFIABLES à l'étape 1b : blocs (terrain), pointes (SPIKES), portes et trappes (DOOR), boutons (plates de type
// PLATE), départ unique (entry), sortie (exit). Tout le reste est DESSINÉ (cadre étiqueté), conservé tel quel et signalé
// « non modifiable pour l'instant ».

import { ROBOT_W, ROBOT_H, LOGICAL_H } from "../../core/constants.js";
import { PLATE_TARGETS, stationsCanStart, HINT_MAX, HINT_TEXT_MAX, HINT_UNTIL } from "../../core/loader.js";
import { valueState } from "./rules.js";

/** Tailles par défaut (px). Robot et sortie : celles du jeu ; bouton : celle de l'éditeur du téléphone. */
export const ROBOT_SIZE = Object.freeze({ w: ROBOT_W / 16, h: ROBOT_H / 16 });
export const EXIT_SIZE = Object.freeze({ w: 40, h: 80 });
export const PLATE_SIZE = Object.freeze({ w: 30, h: 6 });
export const DEFAULT_SIZE = Object.freeze({
  block: { w: 64, h: 32 }, spikes: { w: 64, h: 16 }, door: { w: 20, h: 120 },
  // ÉTAPES 4a à 4c (21/12/2026) : tailles au clic seul
  crumble: { w: 64, h: 16 }, laser: { w: 10, h: 160 }, gravityFlip: { w: 40, h: 80 }, portal: { w: 40, h: 80 }, inverter: { w: 44, h: 8 },
  trigger: { w: 40, h: 80 }, purge: { w: 120, h: 80 }, hint: { w: 160, h: 120 },
  detector: { w: 6, h: 120 },                                        // DÉTECTEUR (22/12/2026) : un faisceau vertical, au clic seul
});
/** Taille d'un nettoyeur (px), comme le chargeur quand w et h sont absents. */
export const CLEANER_SIZE = Object.freeze({ JANITOR: Object.freeze({ w: 36, h: 36 }), WARDEN: Object.freeze({ w: 44, h: 52 }) });
/** Pas de grille proposés (px) ; 1/16 px = la précision du moteur (le chargeur multiplie par 16). */
export const GRID_STEPS = Object.freeze([1 / 16, 8, 16, 32]);
export const DEFAULT_GRID = 16;
/** Pas de l'aimantation quand la grille est coupée ou qu'Alt est maintenu : la précision du moteur. */
export const FREE_STEP = 1 / 16;
/** Nombre de pas d'annulation gardés. */
export const UNDO_LIMIT = 100;
/** Ce qu'un bouton peut commander (d'après le chargeur) : pièges à état actif / inactif, et l'inverseur de gravité global. */
export const POWERABLE = Object.freeze(PLATE_TARGETS.slice());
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
 * | {kind:"station", id} | {kind:"squad", i} | {kind:"checkpoint", id} (étape 4d) | {kind:"view"} (la vue fixe, unique)
 * | {kind:"other", family, i} (élément non modifiable : family = champ du niveau).
 * @param {Object|null} a
 * @param {Object|null} b
 */
export const sameRef = (a, b) => !!a && !!b && a.kind === b.kind && a.i === b.i && a.id === b.id && a.family === b.family;

const TRAP_LABELS = { SPIKES: "Pointes", DOOR: "Porte", LASER: "Laser", PORTAL: "Portail", INVERTER: "Portail antigravité", CRUMBLE: "Bloc friable", GRAVITY_FLIP: "Inverseur de gravité global" };
const PLATE_LABELS = { PLATE: "Bouton", SWITCH: "Interrupteur", DETECTOR: "Détecteur" };
/** Nom de l'élément dessiné pour chaque type de piège (clé de dessin de view.js). */
const KIND_OF_TRAP = { SPIKES: "spikes", DOOR: "door", LASER: "laser", PORTAL: "portal", INVERTER: "inverter", CRUMBLE: "crumble", GRAVITY_FLIP: "gravityFlip" };
/** Rectangle d'un nettoyeur : sa position et sa taille (écrite, sinon celle du chargeur). */
const cleanerRect = (e) => e.home && { x: e.home.x, y: e.home.y, w: typeof e.w === "number" ? e.w : (CLEANER_SIZE[e.behavior] || CLEANER_SIZE.JANITOR).w, h: typeof e.h === "number" ? e.h : (CLEANER_SIZE[e.behavior] || CLEANER_SIZE.JANITOR).h };
/** Familles repérées par id ou par rang : ÉTAPE 4d (stations, points de contrôle, robots en veille), ÉTAPES 4b-4c (déclencheurs,
 * zones de purge, nettoyeurs). */
/** BULLE D'AIDE : sa zone, ou (bulle à bouton, sans zone) une étiquette de HINT_TAG autour de son point (x, y), bas au centre. */
export const HINT_TAG = Object.freeze({ w: 120, h: 24 });
const hintRect = (e) => (isRect(e.zone) ? e.zone : typeof e.x === "number" && typeof e.y === "number" ? { x: e.x - HINT_TAG.w / 2, y: e.y - HINT_TAG.h, ...HINT_TAG } : null);
/** Texte d'une nouvelle bulle (l'auteur le change dans ses réglages). */
export const HINT_DEFAULT_TEXT = "Saute avec {saut}";
const ROBOT_FAMILIES = [
  ["triggers", "trigger", "Déclencheur", (e) => e.rect],
  ["purgeZones", "purge", "Zone de purge", (e) => e.rect],
  ["hints", "hint", "Bulle d'aide", hintRect],
  ["cleaners", "cleaner", "Nettoyeur", cleanerRect],
  ["checkpoints", "checkpoint", "Point de contrôle", (e) => e.rect],
  ["stations", "station", "Station", (e) => ({ x: e.x, y: e.y, ...ROBOT_SIZE })],
  ["squad", "squad", "Robot en veille", (e) => ({ x: e.x, y: e.y, ...ROBOT_SIZE })],
];
const refIn = (kind, e, i) => (kind === "squad" ? { kind, i } : { kind, id: e.id });
const findIn = (doc, ref) => { const fam = ROBOT_FAMILIES.find((f) => f[1] === ref.kind); if (!fam) return null; const a = doc[fam[0]]; if (!Array.isArray(a)) return null; return ref.kind === "squad" ? a[ref.i] || null : a.find((e) => e && e.id === ref.id) || null; };

/** Champs du niveau que l'éditeur ne sait pas encore modifier (affichés dans les réglages s'ils sont présents). */
export const LEVEL_FIELDS_LOCKED = Object.freeze({ gravityEvents: "gravité programmée (réservée, non lue par le moteur)" });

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
  if (ref.kind === "trap") { const t = findTrap(doc, ref.id); return !!t && !!TRAP_LABELS[t.type] && isRect(t.rect); }
  if (ref.kind === "plate") { const p = findPlate(doc, ref.id); return !!p && (p.kind === undefined || !!PLATE_LABELS[p.kind]) && isRect(p.rect); }
  if (ref.kind === "trigger" || ref.kind === "purge") { const e = findIn(doc, ref); return !!e && isRect(e.rect); }
  if (ref.kind === "hint") { const e = findIn(doc, ref); return !!e && isRect(hintRect(e)); }
  if (ref.kind === "cleaner") { const e = findIn(doc, ref); return !!e && !!e.home && typeof e.home.x === "number" && typeof e.home.y === "number" && !!CLEANER_SIZE[e.behavior]; }
  if (ref.kind === "entry") return !!doc.entry;
  if (ref.kind === "exit") return isRect(doc.exit);
  if (ref.kind === "station" || ref.kind === "squad") { const e = findIn(doc, ref); return !!e && typeof e.x === "number" && typeof e.y === "number"; }
  if (ref.kind === "checkpoint") { const e = findIn(doc, ref); return !!e && isRect(e.rect) && !!e.spawn && typeof e.spawn.x === "number" && typeof e.spawn.y === "number"; }
  if (ref.kind === "view") return isRect(doc.view);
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
    out.push({ ref, kind: editable ? KIND_OF_TRAP[t.type] : "other", rect: t.rect, label: named(label, t.id), editable });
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

// ---------------------------------------------------------------- vue fixe (sélectionnable depuis le 22/12/2026)
// La vue fixe n'est PAS dans elementsOf : c'est un cadre qui couvre souvent tout l'écran, pas un objet (les contrôles de
// design et la largeur du monde ne la comptent pas comme un élément). Elle se sélectionne par son BORD ou par son
// ÉTIQUETTE « Vue fixe » (coin haut-gauche), jamais par l'intérieur : cliquer dans le cadre atteint les objets.

/** Étiquette « Limites du niveau » (px d'écran), au coin haut-gauche du cadre (dessinée par src/editor/view.js) : elle sélectionne la vue fixe. */
export const VIEW_TAG = Object.freeze({ w: 190, h: 20 });
/** Demi-épaisseur (px d'écran) de la bande du BORD de la vue fixe qui la sélectionne. */
export const VIEW_EDGE_PX = 6;
/** Taille minimale de la vue fixe (règle view-bounds du chargeur). */
const VIEW_MIN = Object.freeze({ w: 160, h: 90 });

/**
 * Éléments SÉLECTIONNABLES : ceux d'elementsOf, puis la vue fixe si elle existe (pour la sélection, son cadre, ses réglages).
 * @param {Object} doc
 */
export function selectableOf(doc) {
  const out = elementsOf(doc);
  if (isRect(doc.view)) out.push({ ref: { kind: "view" }, kind: "view", rect: doc.view, label: "Limites du niveau", editable: true });
  return out;
}

/**
 * Élément sous un point (le plus haut dans l'ordre de dessin ; à égalité de profondeur, le plus petit).
 * La vue fixe : par son étiquette (avant tout le reste), ou par son bord (après les objets, qui gardent la priorité).
 * @param {Object} doc
 * @param {number} x
 * @param {number} y
 * @param {number} [tol] marge (px du monde) pour attraper les éléments fins
 * @param {number} [px] 1 px d'écran en px du monde (1 / zoom) : taille de l'étiquette et du bord de la vue fixe
 * @returns {Object|null} référence
 */
export function hitTest(doc, x, y, tol = 0, px = 1) {
  const v = isRect(doc.view) ? doc.view : null;
  if (v && x >= v.x && x <= v.x + VIEW_TAG.w * px && y >= v.y && y <= v.y + VIEW_TAG.h * px) return { kind: "view" };
  const els = elementsOf(doc);
  for (let k = els.length - 1; k >= 0; k--) {
    const r = els[k].rect;
    if (x >= r.x - tol && x <= r.x + r.w + tol && y >= r.y - tol && y <= r.y + r.h + tol) return els[k].ref;
  }
  if (v) {
    const b = Math.max(tol, VIEW_EDGE_PX * px);
    const outer = x >= v.x - b && x <= v.x + v.w + b && y >= v.y - b && y <= v.y + v.h + b;
    const inner = x > v.x + b && x < v.x + v.w - b && y > v.y + b && y < v.y + v.h - b;
    if (outer && !inner) return { kind: "view" };
  }
  return null;
}

/**
 * Rectangle d'un élément (px), ou null.
 * @param {Object} doc
 * @param {Object} ref
 */
export function rectOf(doc, ref) {
  const e = selectableOf(doc).find((el) => sameRef(el.ref, ref));
  return e ? { ...e.rect } : null;
}

/** L'élément se redimensionne-t-il (poignées) ? Blocs, pièges, déclencheurs, zones de purge, vue fixe. */
export const isResizable = (doc, ref) => isEditable(doc, ref) && (ref.kind === "terrain" || ref.kind === "trap" || ref.kind === "trigger" || ref.kind === "purge" || ref.kind === "view" || (ref.kind === "hint" && isRect((findIn(doc, ref) || {}).zone)) || (ref.kind === "plate" && (findPlate(doc, ref.id) || {}).kind === "DETECTOR"));

/**
 * Nouvelle vue fixe : taille bornée (160 × 90 au moins, 720 de haut au plus), BAS collé à 720, dans la largeur du monde ;
 * puis la règle view-bounds du cœur commun. Le y demandé est ignoré (le chargeur exige le bas sur 720).
 */
function placeView(doc, r) {
  const h = Math.min(LOGICAL_H, Math.max(VIEW_MIN.h, r.h)), w = Math.min(doc.width || Infinity, Math.max(VIEW_MIN.w, r.w));
  const v = { x: Math.max(0, Math.min(r.x, (doc.width || Infinity) - w)), y: LOGICAL_H - h, w, h };
  const st = valueState(doc, "view", v);
  if (!st.ok) fail(st.reasons.join(" "));
  const o = doc.view;
  if (o.x === v.x && o.y === v.y && o.w === v.w && o.h === v.h) return doc;
  return { ...clone(doc), view: v };
}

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

// ---------------------------------------------------------------- collage au sol ou au plafond (21/12/2026)

/**
 * Côtés où un élément se COLLE à une surface, ou null s'il ne se colle pas : bouton et inverseur au sol ou au plafond ;
 * station au sol, ou au plafond si sa gravité est inversée (le collage ne change jamais la gravité).
 * @param {Object} doc
 * @param {Object} ref
 * @returns {("floor"|"ceiling")[]|null}
 */
export function surfaceSides(doc, ref) {
  if (ref.kind === "plate") return (findPlate(doc, ref.id) || {}).kind === "DETECTOR" ? null : ["floor", "ceiling"];   // un détecteur (faisceau) ne se colle pas
  if (ref.kind === "trap") { const t = findTrap(doc, ref.id); return t && t.type === "INVERTER" ? ["floor", "ceiling"] : null; }
  if (ref.kind === "station") { const st = findIn(doc, ref); return st && st.gravity === -1 ? ["ceiling"] : ["floor"]; }
  return null;
}

/**
 * Surface la plus proche d'un rectangle : le dessus d'un bloc (sol) ou son dessous (plafond), à `reach` px au plus, SOUS LE
 * CENTRE du rectangle (même règle que le chargeur pour les inverseurs, src/core/loader.js padRests) ; un bloc traversable
 * (ghost) n'en est pas une. À égalité, le sol l'emporte.
 * @param {Object} doc
 * @param {{x:number,y:number,w:number,h:number}} r
 * @param {number} reach
 * @param {("floor"|"ceiling")[]} sides
 * @returns {{side:"floor"|"ceiling", y:number}|null} y = nouveau haut du rectangle
 */
export function nearestSurface(doc, r, reach, sides) {
  const cx = r.x + r.w / 2;
  let best = null;
  for (const t of doc.terrain || []) {
    if (!isRect(t) || t.ghost === true || cx < t.x || cx > t.x + t.w) continue;
    const cands = [];
    if (sides.includes("floor")) cands.push({ side: "floor", y: t.y - r.h, d: Math.abs(t.y - (r.y + r.h)) });
    if (sides.includes("ceiling")) cands.push({ side: "ceiling", y: t.y + t.h, d: Math.abs(t.y + t.h - r.y) });
    for (const c of cands) if (c.d <= reach && (!best || c.d < best.d || (c.d === best.d && c.side === "floor"))) best = c;
  }
  return best ? { side: best.side, y: best.y } : null;
}

/**
 * Colle un élément (bouton, inverseur, station) à la surface la plus proche et l'oriente vers elle : bouton tourné vers le bas
 * sous un plafond, inverseur ↑ sur un sol et ↓ sous un plafond. Sans surface à portée (ou élément qui ne se colle pas) :
 * le niveau inchangé.
 * @param {Object} doc
 * @param {Object} ref
 * @param {number} reach portée (px du monde)
 * @returns {Object} niveau
 */
export function settleOnSurface(doc, ref, reach) {
  const sides = surfaceSides(doc, ref), r = sides && rectOf(doc, ref);
  if (!r) return doc;
  const hit = nearestSurface(doc, r, reach, sides);
  if (!hit) return doc;
  const n = clone(doc);
  boxIn(n, ref).y = hit.y;
  const down = hit.side === "ceiling";
  if (ref.kind === "plate") { const p = findPlate(n, ref.id); if (down) p.facing = "DOWN"; else delete p.facing; }
  if (ref.kind === "trap") { const t = findTrap(n, ref.id); t.params = { ...(t.params || {}), dir: down ? "DOWN" : "UP" }; }
  return JSON.stringify(n) === JSON.stringify(doc) ? doc : n;
}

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
  if (kind === "trigger") { n.triggers = n.triggers || []; const e = { id: nextId(n.triggers, "declencheur"), rect: rect4(r), trapIds: [] }; n.triggers.push(e); return { doc: n, ref: { kind: "trigger", id: e.id } }; }
  if (kind === "detector") { n.plates = n.plates || []; const p = { id: nextId(n.plates, "detecteur"), kind: "DETECTOR", rect: rect4(r), links: [] }; n.plates.push(p); return { doc: n, ref: { kind: "plate", id: p.id } }; }
  if (kind === "hint") {
    n.hints = n.hints || [];
    if (n.hints.length >= HINT_MAX) fail(`${HINT_MAX} bulles d'aide au plus par niveau.`);
    const e = { id: nextId(n.hints, "bulle"), x: r.x + r.w / 2, y: Math.max(0, r.y - 8), zone: rect4(r), text: HINT_DEFAULT_TEXT };
    n.hints.push(e);
    return { doc: n, ref: { kind: "hint", id: e.id } };
  }
  if (kind === "purge") { n.purgeZones = n.purgeZones || []; const e = { id: nextId(n.purgeZones, "purge"), rect: rect4(r) }; n.purgeZones.push(e); return { doc: n, ref: { kind: "purge", id: e.id } }; }
  const make = NEW_TRAPS[kind];
  if (!make) return fail(`Élément inconnu : ${kind}`);
  const t = { id: nextId(n.traps, make.prefix), type: make.type, rect: rect4(r), params: make.params(n, r) };
  n.traps.push(t);
  return { doc: n, ref: { kind: "trap", id: t.id } };
}

/** Le bas du rectangle repose-t-il sur le dessus d'un bloc (± 2 px, comme le chargeur pour les pastilles) ? */
const restsOnFloor = (doc, r) => (doc.terrain || []).some((t) => isRect(t) && Math.abs(t.y - (r.y + r.h)) <= 2 && r.x < t.x + t.w && r.x + r.w > t.x);
/** Portail encore SEUL (ni partenaire déclaré, ni désigné par un autre) : le prochain portail posé s'y relie. */
function lonePortal(doc) {
  const ps = (doc.traps || []).filter((t) => t.type === "PORTAL");
  return ps.find((p) => !(p.params && p.params.pair) && !ps.some((q) => q.params && q.params.pair === p.id)) || null;
}
/** Pièges posés par un rectangle (ÉTAPES 4a à 4c) : préfixe de l'identifiant, type, réglages de départ. */
const NEW_TRAPS = {
  crumble: { prefix: "friable", type: "CRUMBLE", params: () => ({}) },
  laser: { prefix: "laser", type: "LASER", params: (n, r) => (r.w > r.h ? { emitter: "LEFT" } : {}) },
  gravityFlip: { prefix: "inversion", type: "GRAVITY_FLIP", params: () => ({}) },
  portal: { prefix: "portail", type: "PORTAL", params: (n) => { const lone = lonePortal(n); return lone ? { pair: lone.id } : {}; } },
  inverter: { prefix: "inverseur", type: "INVERTER", params: (n, r) => (restsOnFloor(n, r) || !touchesCeiling(n, r) ? { dir: "UP" } : { dir: "DOWN" }) },
};

/**
 * Pose un nettoyeur (JANITOR ou WARDEN), coin haut-gauche en (x, y).
 * @param {Object} doc
 * @param {"JANITOR"|"WARDEN"} behavior
 * @param {number} x
 * @param {number} y
 * @returns {{doc:Object, ref:Object}}
 */
export function addCleaner(doc, behavior, x, y) {
  if (!CLEANER_SIZE[behavior]) fail(`Nettoyeur inconnu : ${behavior}`);
  const n = clone(doc);
  n.cleaners = n.cleaners || [];
  const c = { id: nextId(n.cleaners, behavior === "WARDEN" ? "gardien" : "nettoyeur"), behavior, home: { x, y } };
  n.cleaners.push(c);
  return { doc: n, ref: { kind: "cleaner", id: c.id } };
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
  if (ref.kind === "checkpoint" || ref.kind === "trigger" || ref.kind === "purge") return findIn(n, ref).rect;
  if (ref.kind === "hint") return findIn(n, ref).zone;                           // (redimensionnement : seulement une bulle à zone)
  if (ref.kind === "cleaner") return findIn(n, ref).home;
  return null;
}

/**
 * Place le coin haut-gauche d'un élément en (x, y).
 * @returns {Object} nouveau niveau
 */
export function moveTo(doc, ref, x, y) {
  requireEditable(doc, ref);
  if (ref.kind === "view") return placeView(doc, { ...doc.view, x });             // bas toujours collé à 720
  if (ref.kind === "hint") {                                                     // la bulle suit sa zone (ou son étiquette)
    const n = clone(doc), e = findIn(n, ref), r = hintRect(e), dx = x - r.x, dy = y - r.y;
    if (!dx && !dy) return doc;
    e.x += dx; e.y += dy;
    if (isRect(e.zone)) { e.zone.x += dx; e.zone.y += dy; }
    return n;
  }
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
  if (ref.kind === "view") return placeView(doc, r);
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
/** En deçà de ce déplacement (px d'écran), un appui reste un CLIC : il sélectionne sans rien déplacer ni redimensionner. */
export const DRAG_SLOP_PX = 3;
/** Le pointeur a-t-il assez bougé (px d'écran) depuis l'appui pour que ce soit un glissé ? */
export const isDrag = (s0, s) => Math.hypot(s.x - s0.x, s.y - s0.y) >= DRAG_SLOP_PX;

/**
 * Redimensionnement par une poignée : la poignée suit l'ÉCART du pointeur depuis l'appui (pas sa position : on peut saisir
 * la poignée un peu à côté de son centre sans que le bord saute), puis son bord est aimanté sur la grille (step ; 1/16 = libre).
 * @param {{x:number,y:number,w:number,h:number}} orig Rectangle au moment de l'appui.
 * @param {string} handle "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"
 * @param {{x:number,y:number}} start Point du monde à l'appui.
 * @param {{x:number,y:number}} now Point du monde actuel.
 * @param {number} step Pas de la grille.
 * @param {number} min Taille minimale.
 */
export function dragHandle(orig, handle, start, now, step, min) {
  const hx = handle.includes("w") ? orig.x : handle.includes("e") ? orig.x + orig.w : orig.x + orig.w / 2;
  const hy = handle.includes("n") ? orig.y : handle.includes("s") ? orig.y + orig.h : orig.y + orig.h / 2;
  return resizeRect(orig, handle, snapTo(hx + now.x - start.x, step), snapTo(hy + now.y - start.y, step), min);
}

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
    const alone = (n.triggers || []).find((t) => { const ids = t.trapIds || (t.trap ? [t.trap] : []); return ids.length === 1 && ids[0] === ref.id; });
    if (alone) fail(`« ${ref.id} » est le seul piège du déclencheur « ${alone.id} » : supprimez d'abord le déclencheur (ou reliez-lui un autre piège).`);
    for (const t of n.triggers || []) { const ids = t.trapIds || (t.trap ? [t.trap] : []); if (ids.includes(ref.id)) { t.trapIds = ids.filter((id) => id !== ref.id); delete t.trap; } }
    for (const t of n.traps) if (t.type === "PORTAL" && t.params && t.params.pair === ref.id) delete t.params.pair;   // son partenaire redevient seul
    n.traps = n.traps.filter((t) => t.id !== ref.id);
    for (const p of n.plates || []) {
      if (Array.isArray(p.links)) p.links = p.links.filter((l) => l.id !== ref.id);
      if (Array.isArray(p.trapIds)) p.trapIds = p.trapIds.filter((id) => id !== ref.id);
    }
  } else if (ref.kind === "plate") {
    if ((n.plates || []).some((p) => p.requires && Array.isArray(p.requires.ids) && p.requires.ids.includes(ref.id))) fail(`« ${ref.id} » est le prérequis d'un autre bouton : suppression refusée.`);
    n.plates = n.plates.filter((p) => p.id !== ref.id);
    for (const h of n.hints || []) if (h.when === "button" && h.button === ref.id) unlinkHint(h);   // ses bulles reviennent à une zone
  } else if (ref.kind === "hint") { n.hints = n.hints.filter((h) => h.id !== ref.id); if (!n.hints.length) delete n.hints; }
  else if (ref.kind === "entry") delete n.entry;
  else if (ref.kind === "exit") delete n.exit;
  else if (ref.kind === "view") delete n.view;                                     // la caméra suit de nouveau le robot
  else if (ref.kind === "station") {
    const rest = n.stations.filter((s) => s.id !== ref.id);
    if (!rest.length) fail("Il reste au moins une station : pour revenir au départ unique, changez le mode de départ (réglages du niveau).");
    if (!stationsCanStart(rest, n.budget)) fail("Sans cette station, le niveau ne pourrait plus commencer (aucun robot pré-imprimé ni impression possible au départ) : donnez un robot pré-imprimé à une autre station, ou ouvrez-en une.");
    const per = n.budget && n.budget.per ? Object.keys(n.budget.per) : [];
    const orphan = per.find((k) => !rest.some((s) => Array.isArray(s.bodies) && s.bodies.includes(k)));
    if (orphan) fail(`La réserve plafonne « ${orphan} », que plus aucune station n'imprimerait : retirez d'abord ce plafond.`);
    n.stations = rest;
  } else if (ref.kind === "squad") { n.squad.splice(ref.i, 1); if (!n.squad.length) delete n.squad; }
  else if (ref.kind === "trigger") {
    const by = (n.cleaners || []).find((c) => c.activation && c.activation.type === "TRIGGER" && c.activation.triggerId === ref.id);
    if (by) fail(`Le nettoyeur « ${by.id} » s'active par ce déclencheur : changez d'abord son activation.`);
    n.triggers = n.triggers.filter((t) => t.id !== ref.id);
  } else if (ref.kind === "purge") n.purgeZones = n.purgeZones.filter((z) => z.id !== ref.id);
  else if (ref.kind === "cleaner") n.cleaners = n.cleaners.filter((c) => c.id !== ref.id);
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
  if (ref.kind === "view") fail("Les limites du niveau sont uniques.");
  if (ref.kind === "station" || ref.kind === "squad" || ref.kind === "checkpoint") fail("Posez-en un nouveau avec son outil (ses réglages dépendent du reste du niveau).");
  const n = clone(doc);
  if (ref.kind === "terrain") { const r = { ...n.terrain[ref.i] }; r.x += dx; r.y += dy; n.terrain.push(r); return { doc: n, ref: { kind: "terrain", i: n.terrain.length - 1 } }; }
  if (ref.kind === "hint") {
    if (n.hints.length >= HINT_MAX) fail(`${HINT_MAX} bulles d'aide au plus par niveau.`);
    const e = clone(findIn(n, ref));
    e.id = nextId(n.hints, "bulle"); e.x += dx; e.y += dy;
    if (isRect(e.zone)) { e.zone.x += dx; e.zone.y += dy; }
    n.hints.push(e);
    return { doc: n, ref: { kind: "hint", id: e.id } };
  }
  if (ref.kind === "trigger" || ref.kind === "purge" || ref.kind === "cleaner") {
    const fam = { trigger: ["triggers", "declencheur"], purge: ["purgeZones", "purge"], cleaner: ["cleaners", null] }[ref.kind];
    const e = clone(findIn(n, ref)), box = ref.kind === "cleaner" ? e.home : e.rect;
    e.id = nextId(n[fam[0]], fam[1] || (e.behavior === "WARDEN" ? "gardien" : "nettoyeur")); box.x += dx; box.y += dy;
    n[fam[0]].push(e);
    return { doc: n, ref: { kind: ref.kind, id: e.id } };
  }
  if (ref.kind === "trap") {
    const t = clone(findTrap(n, ref.id));
    if (t.type === "PORTAL") fail("Un portail va par paire : posez-en un nouveau avec l'outil Portails (il se relie au portail resté seul).");
    const prefix = { DOOR: "porte", SPIKES: "pointes" }[t.type] || Object.values(NEW_TRAPS).find((m) => m.type === t.type).prefix;
    t.id = nextId(n.traps, prefix); t.rect.x += dx; t.rect.y += dy;
    n.traps.push(t);
    return { doc: n, ref: { kind: "trap", id: t.id } };
  }
  const p = clone(findPlate(n, ref.id));
  p.id = nextId(n.plates, p.kind === "DETECTOR" ? "detecteur" : "bouton"); p.rect.x += dx; p.rect.y += dy;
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
  if ((doc.hints || []).some((h) => h && h.id === trapId)) return toggleHintLink(doc, plateId, trapId);
  const t = findTrap(doc, trapId);
  if (!t) fail(`Piège « ${trapId} » introuvable.`);
  if (!POWERABLE.includes(t.type)) fail(`Un bouton ne peut pas commander « ${TRAP_LABELS[t.type] || t.type} ».`);
  const n = clone(doc), p = findPlate(n, plateId), links = linksOf(p);
  const has = links.some((l) => l.id === trapId);
  p.links = has ? links.filter((l) => l.id !== trapId) : [...links, { id: trapId, mode: "HOLD" }];
  delete p.trapIds; delete p.trap;
  return { doc: n, linked: !has };
}

/** Une bulle à bouton redevient une bulle à ZONE (zone par défaut sous son point). */
function unlinkHint(h) {
  delete h.when; delete h.button;
  if (!isRect(h.zone)) h.zone = { x: h.x - DEFAULT_SIZE.hint.w / 2, y: h.y + 8, ...DEFAULT_SIZE.hint };
}

/**
 * BULLE D'AIDE ↔ BOUTON (outil Relier) : la bulle apparaît quand ce bouton (plaque, interrupteur ou détecteur) est enfoncé
 * (`when: "button"`, sa zone est retirée) ; relier de nouveau le même bouton la remet sur une zone. Affichage seulement : le bouton
 * ne commande rien de plus dans la partie.
 * @returns {{doc:Object, linked:boolean}}
 */
export function toggleHintLink(doc, plateId, hintId) {
  const n = clone(doc), h = findIn(n, { kind: "hint", id: hintId });
  if (!h) fail(`Bulle « ${hintId} » introuvable.`);
  if (h.when === "button" && h.button === plateId) { unlinkHint(h); return { doc: n, linked: false }; }
  h.when = "button"; h.button = plateId; delete h.zone;
  return { doc: n, linked: true };
}

/**
 * Réglages d'une bulle d'aide : `text` (1 à 80 caractères, gardé tel quel : il est affiché comme texte seul), `until`
 * ("move", "jump", "off" ; null : aucun).
 * @param {Object} doc
 * @param {string} id
 * @param {{text?:string, until?:string|null}} f
 * @returns {Object} nouveau niveau
 */
export function setHint(doc, id, f) {
  requireEditable(doc, { kind: "hint", id });
  const n = clone(doc), h = findIn(n, { kind: "hint", id });
  if (f.text !== undefined) {
    if (typeof f.text !== "string" || !f.text.trim()) fail("Le texte de la bulle est vide.");
    if (Array.from(f.text).length > HINT_TEXT_MAX) fail(`Texte trop long : ${HINT_TEXT_MAX} caractères au plus.`);
    h.text = f.text;
  }
  if (f.until !== undefined) {
    if (f.until !== null && !HINT_UNTIL.includes(f.until)) fail(`« until » : ${HINT_UNTIL.join(", ")} ou rien.`);
    if (f.until === null) delete h.until; else h.until = f.until;
  }
  return JSON.stringify(n) === JSON.stringify(doc) ? doc : n;
}

/** Pièges d'un déclencheur (l'ancien `trap` seul est lu comme une liste d'un piège). */
const trapsOfTrigger = (t) => t.trapIds || (t.trap ? [t.trap] : []);

/**
 * DÉCLENCHEUR (étape 4b) : ajoute le piège à ceux que le déclencheur actionne, ou le retire s'il y est. Un déclencheur sans
 * aucun piège est refusé par le chargeur : le retrait du dernier est refusé ici, avec la raison.
 * @returns {{doc:Object, linked:boolean}}
 */
export function toggleTriggerLink(doc, triggerId, trapId) {
  requireEditable(doc, { kind: "trigger", id: triggerId });
  if (!findTrap(doc, trapId)) fail(`Piège « ${trapId} » introuvable.`);
  const n = clone(doc), t = findIn(n, { kind: "trigger", id: triggerId }), ids = trapsOfTrigger(t), has = ids.includes(trapId);
  if (has && ids.length === 1 && ids[0] === trapId) fail("Un déclencheur actionne au moins un piège : reliez-en d'abord un autre, ou supprimez le déclencheur.");
  t.trapIds = has ? ids.filter((id) => id !== trapId) : [...ids, trapId];
  delete t.trap;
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
  for (const t of doc.triggers || []) for (const id of trapsOfTrigger(t)) targets.add(id);       // DÉCLENCHEURS : même badge que les boutons
  const traps = {};
  let k = 0;
  for (const t of doc.traps || []) if (targets.has(t.id) && !(t.id in traps)) traps[t.id] = badgeLetter(k++);
  const hints = {};                                                            // BULLES D'AIDE reliées à un bouton : lettres suivantes
  for (const h of doc.hints || []) if (h && h.when === "button" && findPlate(doc, h.button) && !(h.id in hints)) hints[h.id] = badgeLetter(k++);
  const plates = {}, triggers = {};
  for (const p of doc.plates || []) {
    const ls = linksOf(p).map((l) => traps[l.id]).filter(Boolean).concat((doc.hints || []).filter((h) => h && hints[h.id] && h.button === p.id).map((h) => hints[h.id]));
    if (ls.length) plates[p.id] = ls;
  }
  for (const t of doc.triggers || []) { const ls = trapsOfTrigger(t).map((id) => traps[id]).filter(Boolean); if (ls.length) triggers[t.id] = ls; }
  return { traps, plates, triggers, hints };
}

/**
 * Paires liées (pour dessiner les traits) : [{plate, trap, mode}] et [{trigger, trap, mode: "TRIGGER"}].
 * @param {Object} doc
 */
export function linkPairs(doc) {
  const out = [];
  for (const p of doc.plates || []) for (const l of linksOf(p)) if (findTrap(doc, l.id)) out.push({ plate: p.id, trap: l.id, mode: l.mode || "HOLD" });
  for (const t of doc.triggers || []) for (const id of trapsOfTrigger(t)) if (findTrap(doc, id)) out.push({ trigger: t.id, trap: id, mode: "TRIGGER" });
  for (const h of doc.hints || []) if (h && h.when === "button" && findPlate(doc, h.button)) out.push({ plate: h.button, hint: h.id, mode: "HINT" });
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
