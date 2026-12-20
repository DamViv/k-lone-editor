// CŒUR COMMUN DES ÉDITEURS : lecture et écriture du TEXTE d'un niveau (docs/ETUDE-EDITEUR.md §7.5).
// Pur : aucun DOM, aucun fichier. Utilisé par l'éditeur PC (editor/), par le relais d'écriture du serveur de dev
// (tools/editor-relay/) et, à l'étape 3, par l'éditeur du téléphone.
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
  let doc;
  try { doc = JSON.parse(text.slice(a, b + 1)); } catch (_) { return { ok: false, error: "Texte illisible : copiez-le en entier, sans rien ajouter ni retirer." }; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { ok: false, error: "Ce texte n'est pas un niveau." };
  return { ok: true, doc };
}
