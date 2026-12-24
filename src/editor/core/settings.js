// CŒUR COMMUN DES ÉDITEURS : RÉGLAGES (étapes 4a, 4b, 4c, 4e ; docs/ETUDE-EDITEUR.md §7.8).
// Une seule porte d'entrée pour toutes les options de la table (options.js) : `setOption(doc, ref, key, value)`.
// Le champ écrit vient de la ligne de la table (rien n'est dupliqué) ; la valeur est contrôlée par le DOMAINE de la table
// et par les RÈGLES d'exclusion (rules.js, valueState) avant d'être écrite. Valeur null = champ retiré (défaut du jeu).
// Pur : aucun DOM. Chaque opération renvoie un NOUVEAU niveau (l'ancien n'est jamais modifié) ou lève une EditError.

import { DEFAULT_START_ON } from "../../core/loader.js";
import { WORLD_H, MIN_WIDTH } from "./doc.js";
import { EditError, elementsOf, isEditable } from "./edit.js";
import { optionOf } from "./options.js";
import { valueState, toolState } from "./rules.js";
import { TAGS_MAX } from "./io.js";

/** Largeur au-delà de laquelle la mini-carte du jeu devient peu lisible (§7.7, choix 7 du §9). */
export const MINIMAP_WARN_WIDTH = 5120;
/** Taille minimale de la vue fixe (chargeur, règle view-bounds). */
export const VIEW_MIN = Object.freeze({ w: 160, h: 90 });
/** Nombre de notes de conception et longueur d'une note (texte libre, gardé tel quel). */
export const NOTES_MAX = 40, NOTE_CHARS = 2000, TAG_CHARS = 24;

const clone = (o) => JSON.parse(JSON.stringify(o));
const fail = (m) => { throw new EditError(m); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const list = (d, k) => (Array.isArray(d[k]) ? d[k] : []);

/** Chemin d'écriture d'une ligne de la table : famille d'objets, type de piège exigé, champ (et sous-champ). */
function pathOf(row) {
  const f = row.field.split(" ")[0];
  let m = /^traps\[(\w*)\]\.params\.(\w+)$/.exec(f);
  if (m) return { family: "traps", type: m[1], params: true, key: m[2] };
  m = /^traps\[\]\.(\w+)$/.exec(f);
  if (m) return { family: "traps", type: "", key: m[1] };
  m = /^plates\[\]\.(\w+)(?:\.(\w+))?$/.exec(f);
  if (m) return { family: "plates", key: m[1], sub: m[2] };
  m = /^(purgeZones|cleaners|stations)\[\]\.(\w+)$/.exec(f);
  if (m) return { family: m[1], key: m[2] };
  m = /^(\w+)(?:\.(\w+))?$/.exec(f);
  if (m) return { family: null, key: m[1], sub: m[2] };
  return null;
}
/** Options qui ont leur PROPRE opération (contrôles en plus du domaine : bords du monde, boucles de prérequis…). */
const DEDICATED = new Set(["cleaner.activation", "cleaner.home", "plate.requires", "plate.requiresMode", "plate.link", "plate.linkMode", "station.pre", "station.unlock", "station.tether", "station.gravity", "station.bodies"]);
const FAMILY_OF_REF = { trap: "traps", plate: "plates", purge: "purgeZones", cleaner: "cleaners", station: "stations" };

/** Le piège `t` accepte-t-il une option réservée à `type` ("" : tous ; "commandable" : ceux qu'un bouton commande) ? */
const typeOk = (type, t) => !type || (type === "commandable" ? t.type in DEFAULT_START_ON : t.type === type);

/** Valeur qui équivaut à l'ABSENCE du champ (alors retiré, comme le jeu et l'éditeur du téléphone). */
function isDefault(row, path, obj, value) {
  if (value === null) return true;
  if (row.key === "power.startOn") return value === DEFAULT_START_ON[obj.type];
  if (row.key === "plate.kind") return value === "PLATE";
  if (row.key === "inverter.scope") return value === "TOTAL";
  return typeof row.def === typeof value && row.def === value;
}

/**
 * Change UNE option de la table pour un élément (ref) ou pour le niveau (ref null). Contrôles : la ligne existe, l'élément
 * est du bon type, la valeur est dans le domaine de la table, aucune règle d'exclusion ne la grise.
 * @param {Object} doc
 * @param {Object|null} ref {kind:"trap"|"plate"|"purge"|"cleaner"|"station", id} ; null pour un champ du niveau
 * @param {string} key clé de la table (options.js)
 * @param {*} value nouvelle valeur ; null = retirer le champ (défaut du jeu)
 * @returns {Object} nouveau niveau (le même objet si rien ne change)
 */
export function setOption(doc, ref, key, value) {
  const row = optionOf(key), path = row && pathOf(row);
  if (!row || !path) fail(`Option inconnue : ${key}.`);
  if (!ref || DEDICATED.has(key)) fail(`« ${row ? row.label : key} » se règle par sa propre opération (largeur, vue, prérequis, activation, stations…).`);
  if (["auto", "gardé"].includes(row.step)) fail(`« ${row.label} » n'est pas modifiable dans l'éditeur (${row.step === "auto" ? "calculé" : "conservé tel quel"}).`);
  if (path.family !== (ref ? FAMILY_OF_REF[ref.kind] : null)) fail(`« ${row.label} » ne se règle pas sur cet élément.`);
  if (ref && !isEditable(doc, ref)) fail("Élément non modifiable.");
  const n = clone(doc);
  const obj = ref ? n[path.family].find((e) => e && e.id === ref.id) : n;
  if (!obj) fail("Élément introuvable.");
  if (path.family === "traps" && !typeOk(path.type, obj)) fail(`« ${row.label} » ne concerne pas ce piège (${obj.type}).`);
  if (value !== null) {
    const ctx = ref ? { [ref.kind]: doc[path.family].find((e) => e && e.id === ref.id) } : {};
    const st = valueState(doc, key, value, ctx);
    if (!st.ok) fail(st.reasons.join(" "));
  }
  const holder = path.params ? (obj.params = obj.params || {}) : path.sub && path.family === "plates" ? (obj[path.key] = obj[path.key] || {}) : obj;
  const field = path.params || !path.sub ? path.key : path.sub;
  if (isDefault(row, path, obj, value)) delete holder[field]; else holder[field] = clone(value);
  if (path.sub && path.family === "plates" && !Object.keys(holder).length) delete obj[path.key];
  return same(n, doc) ? doc : n;
}

// ---------------------------------------------------------------- 4a : monde

/**
 * Largeur du monde (px) : 1 280 au moins (un écran). Rétrécir est refusé si un élément ou la vue fixe en sortirait.
 * @param {Object} doc
 * @param {number} w
 * @returns {Object} nouveau niveau
 */
export function setWidth(doc, w) {
  if (!(typeof w === "number" && Number.isFinite(w) && w >= MIN_WIDTH)) fail(`Largeur : un nombre de ${MIN_WIDTH} px au moins (un écran).`);
  if (w === doc.width) return doc;
  const out = elementsOf(doc).find((e) => e.rect.x + e.rect.w > w);
  if (out) fail(`« ${out.label} » dépasserait le bord droit (x ${out.rect.x + out.rect.w} > ${w}) : déplacez-le d'abord.`);
  if (doc.view && doc.view.x + doc.view.w > w) fail(`Les limites du niveau dépasseraient le bord droit : réduisez-les d'abord.`);
  return { ...clone(doc), width: w };
}

/**
 * VUE FIXE posée à la souris : le cadre garde sa position et sa taille, son BAS est collé à 720 (règle du chargeur).
 * null = retirer la vue fixe (la caméra suit le robot).
 * @param {Object} doc
 * @param {{x:number,y?:number,w:number,h:number}|null} r
 * @returns {Object} nouveau niveau
 */
export function setView(doc, r) {
  if (r === null) { if (doc.view === undefined) return doc; const n = clone(doc); delete n.view; return n; }
  const v = { x: Math.max(0, r.x), y: WORLD_H - r.h, w: r.w, h: r.h };
  if (v.x + v.w > doc.width) v.x = Math.max(0, doc.width - v.w);
  const st = valueState(doc, "view", v);
  if (!st.ok) fail(st.reasons.join(" "));
  return same(v, doc.view) ? doc : { ...clone(doc), view: v };
}

/** Graine du hasard : un entier (le jeu la lit telle quelle). */
export function setSeed(doc, seed) {
  if (!Number.isInteger(seed)) fail("Graine : un nombre entier.");
  return seed === doc.seed ? doc : { ...clone(doc), seed };
}

// ---------------------------------------------------------------- 4b : prérequis d'un bouton

/**
 * PRÉREQUIS d'un bouton : il ne réagit que si ces autres boutons ont été activés (ONCE) ou sont tenus (HELD).
 * ids vide ou null = aucun prérequis. Refus : bouton inconnu, lui-même, boucle de prérequis (comme le chargeur).
 * @param {Object} doc
 * @param {string} plateId
 * @param {string[]|null} ids
 * @param {"ONCE"|"HELD"} [mode]
 * @returns {Object} nouveau niveau
 */
export function setRequires(doc, plateId, ids, mode = "ONCE") {
  if (!isEditable(doc, { kind: "plate", id: plateId })) fail("Bouton non modifiable.");
  const n = clone(doc), p = n.plates.find((x) => x.id === plateId);
  if (!ids || !ids.length) { if (p.requires === undefined) return doc; delete p.requires; return n; }
  if (!["ONCE", "HELD"].includes(mode)) fail("Prérequis : une fois (ONCE) ou maintenus (HELD).");
  if (new Set(ids).size !== ids.length) fail("Un même prérequis est cité deux fois.");
  for (const id of ids) {
    if (id === plateId) fail("Un bouton ne peut pas être son propre prérequis.");
    if (!n.plates.some((x) => x.id === id)) fail(`Bouton « ${id} » introuvable.`);
  }
  p.requires = mode === "ONCE" ? { ids: ids.slice() } : { ids: ids.slice(), mode };
  const seen = new Set(), stack = [...ids];                                  // boucle : un prérequis qui revient à ce bouton
  while (stack.length) {
    const k = stack.pop();
    if (k === plateId) fail("Boucle de prérequis : ce bouton dépendrait de lui-même.");
    if (seen.has(k)) continue;
    seen.add(k);
    const q = n.plates.find((x) => x.id === k);
    if (q && q.requires && Array.isArray(q.requires.ids)) stack.push(...q.requires.ids);
  }
  return same(n, doc) ? doc : n;
}

// ---------------------------------------------------------------- 4c : activation d'un nettoyeur

/**
 * ACTIVATION d'un nettoyeur : ALWAYS (dès le départ), TIMER (au tick `atTick`), TRIGGER (par un déclencheur existant).
 * @param {Object} doc
 * @param {string} id
 * @param {{type:"ALWAYS"|"TIMER"|"TRIGGER", atTick?:number, triggerId?:string}} a
 * @returns {Object} nouveau niveau
 */
export function setActivation(doc, id, a) {
  const ref = { kind: "cleaner", id };
  if (!isEditable(doc, ref)) fail("Nettoyeur non modifiable.");
  const c = doc.cleaners.find((x) => x.id === id);
  const st = valueState(doc, "cleaner.activation", a.type, { cleaner: c, triggerId: a.triggerId });
  if (!st.ok) fail(st.reasons.join(" "));
  if (a.type === "TIMER" && !(Number.isInteger(a.atTick) && a.atTick >= 0)) fail("Activation au temps : un nombre de ticks entier ≥ 0.");
  const n = clone(doc), m = n.cleaners.find((x) => x.id === id);
  if (a.type === "ALWAYS") delete m.activation;
  else m.activation = a.type === "TIMER" ? { type: "TIMER", atTick: a.atTick } : { type: "TRIGGER", triggerId: a.triggerId };
  return same(n, doc) ? doc : n;
}

// ---------------------------------------------------------------- 4e : spéciaux

/**
 * BOUCLES : durée d'un enregistrement (ticks), ou null pour les retirer. Grisé selon la table (plusieurs robots, ni portail
 * ni fil, ni sens par corps).
 * @param {Object} doc
 * @param {number|null} maxTicks
 * @returns {Object} nouveau niveau
 */
export function setLoops(doc, maxTicks) {
  if (maxTicks === null) { if (doc.loops === undefined) return doc; const n = clone(doc); delete n.loops; return n; }
  if (doc.loops === undefined) { const st = toolStateOf(doc, "loops"); if (st) fail(st); }
  const st = valueState(doc, "loops.maxTicks", maxTicks);
  if (!st.ok) fail(st.reasons.join(" "));
  return doc.loops && doc.loops.maxTicks === maxTicks ? doc : { ...clone(doc), loops: { ...(doc.loops || {}), maxTicks } };
}

/**
 * FIL du niveau : longueur par défaut des stations (px), ou null pour le retirer (les fils propres des stations restent).
 * @param {Object} doc
 * @param {number|null} length
 * @returns {Object} nouveau niveau
 */
export function setTether(doc, length) {
  if (length === null) {
    if (doc.tether === undefined) return doc;
    const n = clone(doc); delete n.tether;
    for (const s of list(n, "stations")) if (s.tether === null) delete s.tether;      // « pas de fil » est alors le défaut
    return n;
  }
  if (doc.tether === undefined) { const st = toolStateOf(doc, "tether"); if (st) fail(st); }
  const st = valueState(doc, "tether.length", length);
  if (!st.ok) fail(st.reasons.join(" "));
  return doc.tether && doc.tether.length === length ? doc : { ...clone(doc), tether: { ...(doc.tether || {}), length } };
}

/**
 * FIL D'UNE STATION : sa longueur (px), null (pas de fil), ou undefined (celui du niveau).
 * @param {Object} doc
 * @param {string} id
 * @param {number|null|undefined} v
 * @returns {Object} nouveau niveau
 */
export function setStationTether(doc, id, v) {
  const st0 = list(doc, "stations").find((s) => s.id === id);
  if (!st0) fail(`Station « ${id} » introuvable.`);
  if (v !== undefined) {
    const st = valueState(doc, "station.tether", v, { station: st0 });
    if (!st.ok) fail(st.reasons.join(" "));
  }
  const n = clone(doc), s = n.stations.find((x) => x.id === id);
  if (v === undefined || (v === null && doc.tether === undefined)) delete s.tether; else s.tether = v;
  return same(n, doc) ? doc : n;
}

/**
 * GRAVITÉ D'UNE STATION : 1 (au sol) ou −1 (au plafond). Des stations de sens différents sont permises (gravité par
 * station), sauf avec le fil ou les boucles (règle station-gravity-mixed).
 * @param {Object} doc
 * @param {string} id
 * @param {1|-1} g
 * @returns {Object} nouveau niveau
 */
export function setStationGravity(doc, id, g) {
  const st0 = list(doc, "stations").find((s) => s.id === id);
  if (!st0) fail(`Station « ${id} » introuvable.`);
  const st = valueState(doc, "station.gravity", g, { station: st0, printer: { kind: "station", id } });
  if (!st.ok) fail(st.reasons.join(" "));
  const n = clone(doc), s = n.stations.find((x) => x.id === id);
  if (g === -1) s.gravity = -1; else delete s.gravity;
  return same(n, doc) ? doc : n;
}

/** Difficulté affichée : 1 à 5. */
export function setDifficulty(doc, v) {
  const st = valueState(doc, "difficulty", v);
  if (!st.ok) fail(st.reasons.join(" "));
  return v === doc.difficulty ? doc : { ...clone(doc), difficulty: v };
}

/**
 * Étiquettes : textes courts, sans doublon, 8 au plus (limite de l'import du téléphone).
 * @param {Object} doc
 * @param {string[]} tags
 * @returns {Object} nouveau niveau
 */
export function setTags(doc, tags) {
  const t = [...new Set(tags.map((x) => String(x).trim()).filter(Boolean))];
  if (t.length > TAGS_MAX) fail(`${TAGS_MAX} étiquettes au plus.`);
  if (t.some((x) => x.length > TAG_CHARS)) fail(`Une étiquette fait ${TAG_CHARS} caractères au plus.`);
  return same(t, doc.tags || []) ? doc : { ...clone(doc), tags: t };
}

/**
 * NOTES DE CONCEPTION : une note par ligne (gardées telles quelles à l'export comme à l'import). Vide = champ retiré.
 * Une note unique écrite en texte reste un texte (le format d'origine est gardé).
 * @param {Object} doc
 * @param {string[]} notes
 * @returns {Object} nouveau niveau
 */
export function setDesignNotes(doc, notes) {
  const t = notes.map((x) => String(x)).filter((x) => x.trim() !== "");
  if (t.length > NOTES_MAX) fail(`${NOTES_MAX} notes au plus.`);
  if (t.some((x) => x.length > NOTE_CHARS)) fail(`Une note fait ${NOTE_CHARS} caractères au plus.`);
  const v = !t.length ? undefined : typeof doc.designNotes === "string" && t.length === 1 ? t[0] : t;
  if (same(v, doc.designNotes)) return doc;
  const n = clone(doc);
  if (v === undefined) delete n.designNotes; else n.designNotes = v;
  return n;
}

/** Notes de conception lues comme une liste de lignes (texte ou liste dans le fichier). */
export const notesOf = (doc) => (Array.isArray(doc.designNotes) ? doc.designNotes.map(String) : typeof doc.designNotes === "string" ? [doc.designNotes] : []);

/** Raison (texte) pour laquelle on ne peut pas AJOUTER ce champ, ou null. */
function toolStateOf(doc, what) { const st = toolState(doc, what); return st.ok ? null : st.reasons.join(" "); }
