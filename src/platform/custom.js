// NIVEAUX PERSONNALISÉS : sauvegarde locale, export et import par texte (copier/coller).
// Un texte collé vient de l'EXTÉRIEUR : on ne lui fait pas confiance. Taille bornée, champs filtrés, niveau refusé s'il est
// invalide (messages clairs), et la solution enregistrée est REJOUÉE : si elle ne gagne pas, elle est retirée (le niveau
// reste jouable mais n'est plus "validé").

import { buildLevel } from "../core/loader.js";
import { replay, isRunList } from "../core/replay.js";
import { validateDoc } from "../editor/model.js";

const KEY = "neon-sacrifice:custom:v1";
/** Limites d'un niveau importé (au-delà : refusé). */
export const LIMITS = Object.freeze({ chars: 300000, terrain: 300, traps: 120, plates: 60, cleaners: 20, checkpoints: 4 });
const ALLOWED = ["id", "name", "version", "width", "seed", "entry", "exit", "terrain", "traps", "triggers", "plates", "checkpoints", "purgeZones", "cleaners", "gravityEvents", "roster", "startChassis", "team", "view", "squad", "stations", "budget", "loops", "tether", "maxCarcasses", "tags", "difficulty", "sacrificesRequired", "maxDurationS", "declaredSolution"];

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

/** Texte d'export : le niveau en JSON compact (sans les champs vides), prêt à être copié. */
export function exportLevelText(doc) {
  return JSON.stringify(doc);
}

/** Le niveau porte-t-il une solution qui GAGNE au rejeu ? (c'est ce qui le rend "validé") */
export function isValidated(doc) {
  try {
    if (!isRunList(doc.declaredSolution) || doc.declaredSolution.length === 0) return false;
    const level = buildLevel(doc, { allowEmptyPlates: true });
    return replay(level, doc.declaredSolution).phase === "WON";
  } catch (_) { return false; }
}

/**
 * Lit un texte collé. Renvoie soit { ok: true, doc, validated, notes }, soit { ok: false, error } avec un message clair.
 * @param {string} text
 * @param {string[]} [existingIds] Ids déjà pris : un doublon reçoit un id neuf (on n'écrase jamais un niveau).
 */
export function parseLevelText(text, existingIds = []) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "Rien à importer : le texte est vide." };
  if (text.length > LIMITS.chars) return { ok: false, error: "Texte trop long pour être un niveau." };
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return { ok: false, error: "Ce texte ne ressemble pas à un niveau (aucun bloc { ... })." };
  let raw;
  try { raw = JSON.parse(text.slice(a, b + 1)); } catch (_) { return { ok: false, error: "Texte illisible : copiez-le en entier, sans rien ajouter ni retirer." }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Ce texte n'est pas un niveau." };
  const doc = {};
  for (const k of ALLOWED) if (k in raw) doc[k] = raw[k];
  for (const [k, max] of [["terrain", LIMITS.terrain], ["traps", LIMITS.traps], ["plates", LIMITS.plates], ["cleaners", LIMITS.cleaners], ["checkpoints", LIMITS.checkpoints]]) {
    if (doc[k] !== undefined && (!Array.isArray(doc[k]) || doc[k].length > max)) return { ok: false, error: `Niveau refusé : « ${k} » est invalide ou dépasse ${max} éléments.` };
  }
  const notes = [];
  if (typeof doc.id !== "string" || !doc.id || existingIds.includes(doc.id)) { doc.id = newCustomId(existingIds); if (raw.id) notes.push("Identifiant déjà utilisé : le niveau a reçu un nouvel identifiant."); }
  doc.name = typeof doc.name === "string" && doc.name.trim() ? doc.name.trim().slice(0, 22) : "Niveau importé";
  doc.tags = Array.isArray(doc.tags) ? doc.tags.filter((t) => typeof t === "string").slice(0, 8) : ["perso"];
  for (const k of ["traps", "triggers", "plates", "checkpoints", "purgeZones", "cleaners", "gravityEvents"]) if (doc[k] === undefined) doc[k] = [];
  const v = validateDoc(doc);
  if (!v.level || v.errors.length) return { ok: false, error: "Niveau invalide : " + v.errors.join(" ; ") };
  if (doc.declaredSolution !== undefined && !isRunList(doc.declaredSolution)) { doc.declaredSolution = []; notes.push("Solution illisible : retirée."); }
  doc.declaredSolution = doc.declaredSolution || [];
  const validated = isValidated(doc);
  if (doc.declaredSolution.length > 0 && !validated) { doc.declaredSolution = []; notes.push("La solution enregistrée ne gagne pas : retirée. Le niveau reste jouable mais n'est pas validé."); }
  if (typeof doc.sacrificesRequired !== "number") doc.sacrificesRequired = 0;
  return { ok: true, doc, validated, notes, warnings: v.warnings };
}
