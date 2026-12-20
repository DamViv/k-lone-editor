// NIVEAUX PERSONNALISÉS : sauvegarde locale, export et import par texte (copier/coller).
// Un texte collé vient de l'EXTÉRIEUR : on ne lui fait pas confiance. Taille bornée, aucun champ perdu (cœur commun), niveau refusé s'il est
// invalide (messages clairs), et la solution enregistrée est REJOUÉE : si elle ne gagne pas, elle est retirée (le niveau
// reste jouable mais n'est plus "validé").

import { buildLevel } from "../core/loader.js";
import { replay, isRunList } from "../core/replay.js";
import { validateDoc } from "../editor/model.js";
import { importLevel, compactLevel, IMPORT_LIMITS, NAME_MAX, TAGS_MAX } from "../editor/core/io.js";

const KEY = "neon-sacrifice:custom:v1";
/** Limites d'un niveau importé (au-delà : refusé) : celles du cœur commun. */
export const LIMITS = IMPORT_LIMITS;

/** Identifiant neuf et unique pour un niveau perso. */
export function newCustomId(existing = [], now = Date.now()) {
  const used = new Set(existing);
  let n = 0, id;
  do { id = "perso-" + (now + n).toString(36); n++; } while (used.has(id));
  return id;
}

/**
 * @param {{getItem:(k:string)=>string|null, setItem:(k:string,v:string)=>void}|null} storage
 */
export function createCustomStore(storage) {
  let data = { order: [], levels: {} };
  if (storage) {
    try {
      const raw = storage.getItem(KEY);
      const p = raw ? JSON.parse(raw) : null;
      if (p && typeof p === "object" && p.levels && typeof p.levels === "object" && Array.isArray(p.order)) {
        data = { order: p.order.filter((id) => typeof id === "string" && p.levels[id] && typeof p.levels[id] === "object"), levels: p.levels };
      }
    } catch (_) { /* illisible : on repart de zéro plutôt que de planter */ }
  }
  const persist = () => { if (storage) { try { storage.setItem(KEY, JSON.stringify(data)); } catch (_) { /* disque plein, mode privé : tant pis */ } } };
  return {
    /** Niveaux, dans l'ordre de création. */
    list: () => data.order.map((id) => data.levels[id]),
    ids: () => data.order.slice(),
    has: (id) => !!data.levels[id],
    get: (id) => (data.levels[id] ? JSON.parse(JSON.stringify(data.levels[id])) : null),
    count: () => data.order.length,
    /** Crée ou remplace un niveau (le document est copié). */
    put(doc) {
      if (!doc || typeof doc.id !== "string") return false;
      if (!data.levels[doc.id]) data.order.push(doc.id);
      data.levels[doc.id] = JSON.parse(JSON.stringify(doc));
      persist();
      return true;
    },
    remove(id) {
      if (!data.levels[id]) return false;
      delete data.levels[id]; data.order = data.order.filter((x) => x !== id);
      persist();
      return true;
    },
  };
}

/** Texte d'export : le niveau en JSON compact, prêt à être copié (cœur commun : aucun champ ajouté, retiré ni réordonné). */
export function exportLevelText(doc) {
  return compactLevel(doc);
}

/** Le niveau porte-t-il une solution qui GAGNE au rejeu ? (c'est ce qui le rend "validé") */
export function isValidated(doc) {
  try {
    if (!isRunList(doc.declaredSolution) || doc.declaredSolution.length === 0) return false;
    const level = buildLevel(doc, { allowEmptyPlates: true });
    return replay(level, doc.declaredSolution).phase === "WON";
  } catch (_) { return false; }
}

/** Listes que l'éditeur du téléphone suppose présentes (src/editor/model.js) : ajoutées VIDES si absentes (le jeu les lit pareil). */
const PHONE_LISTS = ["traps", "triggers", "plates", "checkpoints", "purgeZones", "cleaners", "gravityEvents"];

/**
 * Lit un texte collé. Renvoie soit { ok: true, doc, validated, notes }, soit { ok: false, error } avec un message clair.
 * L'import passe par le cœur commun (src/editor/core/io.js, importLevel) : RIEN n'est perdu, ni designNotes, ni les champs
 * inconnus, ni maxCarcasses (1 à 12). Le téléphone n'AJOUTE que ce qui manque (listes vides, nom, étiquette « perso »,
 * sacrifices 0), coupe un nom trop long ou des étiquettes en trop (avec une note), et retire une solution qui ne gagne pas
 * (avec une note, décision du 20/12/2026).
 * @param {string} text
 * @param {string[]} [existingIds] Ids déjà pris : un doublon reçoit un id neuf (on n'écrase jamais un niveau).
 */
export function parseLevelText(text, existingIds = []) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "Rien à importer : le texte est vide." };
  if (text.length > LIMITS.chars) return { ok: false, error: "Texte trop long pour être un niveau." };
  const r = importLevel(text, { existingIds, newId: () => newCustomId(existingIds) });
  if (!r.ok) return r;
  const doc = r.doc, notes = r.notes.slice();
  if (typeof doc.name !== "string" || !doc.name.trim()) doc.name = "Niveau importé";
  else if (doc.name.length > NAME_MAX) { doc.name = doc.name.slice(0, NAME_MAX); notes.push(`Nom trop long : coupé à ${NAME_MAX} caractères.`); }
  if (doc.tags === undefined) doc.tags = ["perso"];
  else if (!Array.isArray(doc.tags) || doc.tags.length > TAGS_MAX || doc.tags.some((t) => typeof t !== "string")) {
    doc.tags = Array.isArray(doc.tags) ? doc.tags.filter((t) => typeof t === "string").slice(0, TAGS_MAX) : ["perso"];
    notes.push(`Étiquettes : ${TAGS_MAX} textes au plus, le reste est retiré.`);
  }
  for (const k of PHONE_LISTS) if (doc[k] === undefined) doc[k] = [];
  const v = validateDoc(doc);
  if (!v.level || v.errors.length) return { ok: false, error: "Niveau invalide : " + v.errors.join(" ; ") };
  if (doc.declaredSolution !== undefined && !isRunList(doc.declaredSolution)) { doc.declaredSolution = []; notes.push("Solution illisible : retirée."); }
  doc.declaredSolution = doc.declaredSolution || [];
  const validated = isValidated(doc);
  if (doc.declaredSolution.length > 0 && !validated) { doc.declaredSolution = []; notes.push("La solution enregistrée ne gagne pas : retirée. Le niveau reste jouable mais n'est pas validé."); }
  if (typeof doc.sacrificesRequired !== "number") doc.sacrificesRequired = 0;
  return { ok: true, doc, validated, notes, warnings: v.warnings };
}
