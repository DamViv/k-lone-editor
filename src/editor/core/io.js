// CŒUR COMMUN DES ÉDITEURS : lecture et écriture du TEXTE d'un niveau (docs/ETUDE-EDITEUR.md §7.5).
// Pur : aucun DOM, aucun fichier. Utilisé par l'éditeur PC (editor/), par le relais d'écriture du serveur de dev
// (tools/editor-relay/) et, depuis l'étape 3, par l'import et l'export du téléphone (src/platform/custom.js).
// Le format est EXACTEMENT celui du jeu (levels/*.json) : aucun champ propre à l'éditeur. La lecture ne perd RIEN :
// designNotes et tout champ inconnu sont gardés tels quels (le chargeur ignore ce qu'il ne lit pas).

/** Taille maximale du texte d'un niveau (la même que l'import du téléphone, LIMITS.chars de platform/custom.js ; testé). */
export const MAX_LEVEL_CHARS = 300000;

/** Identifiant d'un niveau écrit par l'éditeur : « perso- » puis minuscules, chiffres et tirets (48 caractères au plus). */
export const PERSO_ID_RE = /^perso-[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/;

/**
 * L'identifiant est-il acceptable pour un fichier de levels/perso/ ?
 * @param {unknown} id
 * @returns {boolean}
 */
export const isPersoId = (id) => typeof id === "string" && PERSO_ID_RE.test(id);

/**
 * Texte d'un niveau, tel qu'il est écrit dans levels/perso/<id>.json et tel qu'on le copie vers le téléphone :
 * JSON indenté de 2 espaces, la solution déclarée sur UNE ligne (suites [touches, nombre]), fin de ligne finale.
 * @param {Object} doc Niveau (objet simple).
 * @returns {string}
 */
export function formatLevel(doc) {
  const MARK = "\u0000SOLUTION\u0000";
  const hasRuns = Array.isArray(doc.declaredSolution);
  const copy = hasRuns ? { ...doc, declaredSolution: MARK } : doc;
  let text = JSON.stringify(copy, null, 2);
  if (hasRuns) text = text.replace(JSON.stringify(MARK), JSON.stringify(doc.declaredSolution));
  return text + "\n";
}

/**
 * Lit le texte d'un niveau (fichier ouvert ou texte collé). Ne valide PAS le niveau (voir status.js) : vérifie seulement
 * que c'est un objet JSON de taille raisonnable. Aucun champ n'est retiré ni modifié.
 * @param {string} text
 * @returns {{ok:true, doc:Object}|{ok:false, error:string}}
 */
export function parseLevelFile(text) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "Rien à ouvrir : le texte est vide." };
  if (text.length > MAX_LEVEL_CHARS) return { ok: false, error: `Texte trop long pour être un niveau (plus de ${MAX_LEVEL_CHARS} caractères).` };
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return { ok: false, error: "Ce texte ne ressemble pas à un niveau (aucun bloc { ... })." };
  let doc, dropped = 0;
  // La SEULE clé retirée : « __proto__ », à toute profondeur. Ce n'est jamais un champ de niveau, et une copie faite plus
  // tard par affectation (Object.assign) pourrait en faire un changement de prototype. Tout le reste est gardé.
  const reviver = (k, v) => { if (k === "__proto__") { dropped++; return undefined; } return v; };
  try { doc = JSON.parse(text.slice(a, b + 1), reviver); } catch (_) { return { ok: false, error: "Texte illisible : copiez-le en entier, sans rien ajouter ni retirer." }; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { ok: false, error: "Ce texte n'est pas un niveau." };
  return { ok: true, doc, dropped };
}

/** Longueur maximale du nom d'un niveau (la même dans les deux éditeurs et à l'import du téléphone). */
export const NAME_MAX = 40;
/** Nombre maximal d'étiquettes gardées à l'import. */
export const TAGS_MAX = 8;

/** Nombre d'éléments au plus par famille à l'import (au-delà : refusé). La taille du texte est bornée par MAX_LEVEL_CHARS. */
export const IMPORT_LIMITS = Object.freeze({ chars: MAX_LEVEL_CHARS, terrain: 300, traps: 120, plates: 60, cleaners: 20, checkpoints: 4, hints: 10 });

/**
 * Texte COMPACT d'un niveau (une ligne), celui qu'on copie depuis le téléphone. Aucun champ ajouté, retiré ni réordonné.
 * @param {Object} doc
 * @returns {string}
 */
export const compactLevel = (doc) => JSON.stringify(doc);

/**
 * IMPORT SANS PERTE d'un texte venu de l'extérieur (fichier, texte collé, téléphone ou PC) :
 * taille et nombre d'éléments bornés ; RIEN n'est retiré ni modifié, ni `designNotes`, ni les champs inconnus,
 * ni `maxCarcasses` (1 à 12, jugé par le chargeur). Seul l'identifiant peut changer : absent ou déjà pris, il est
 * remplacé par `newId()` (on n'écrase jamais un niveau), avec une note. Ne valide PAS le niveau (status.js, chargeur).
 * Sûr : JSON.parse crée des objets simples, une clé « __proto__ » y reste une donnée (aucun prototype modifié).
 * @param {string} text
 * @param {{existingIds?:string[], newId?:()=>string}} [opts]
 * @returns {{ok:true, doc:Object, notes:string[]}|{ok:false, error:string}}
 */
export function importLevel(text, opts = {}) {
  const r = parseLevelFile(text);
  if (!r.ok) return r;
  const doc = r.doc, notes = [];
  if (r.dropped) notes.push("Clé « __proto__ » retirée (jamais un champ de niveau).");
  for (const k of ["terrain", "traps", "plates", "cleaners", "checkpoints", "hints"]) {
    const max = IMPORT_LIMITS[k];
    if (doc[k] !== undefined && (!Array.isArray(doc[k]) || doc[k].length > max)) return { ok: false, error: `Niveau refusé : « ${k} » est invalide ou dépasse ${max} éléments.` };
  }
  const taken = opts.existingIds || [];
  if (typeof doc.id !== "string" || !doc.id || taken.includes(doc.id)) {
    if (!opts.newId) return { ok: false, error: "Niveau refusé : identifiant absent ou déjà utilisé." };
    const had = typeof doc.id === "string" && doc.id;
    doc.id = opts.newId();
    if (had) notes.push("Identifiant déjà utilisé : le niveau a reçu un nouvel identifiant.");
  }
  return { ok: true, doc, notes };
}
