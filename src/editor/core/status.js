// CŒUR COMMUN DES ÉDITEURS : ÉTAT d'un niveau (docs/ETUDE-EDITEUR.md §7.9).
// L'état n'est jamais écrit dans le fichier : il est RECALCULÉ (chargeur + rejeu de la solution déclarée), il ne peut donc
// pas mentir. Pur : aucun DOM.

import { buildLevel } from "../../core/loader.js";
import { replay, isRunList } from "../../core/replay.js";

/** Les quatre états, en toutes lettres (affichés tels quels, jamais par la couleur seule). */
export const STATUS = Object.freeze({
  INVALID: "invalide",          // refusé par le chargeur : jamais écrit, jamais exporté
  UNVALIDATED: "non validé",    // valide, sans solution déclarée
  RECHECK: "à revérifier",      // une solution est déclarée mais ne gagne plus en rejeu
  VALIDATED: "validé",          // la solution déclarée gagne en rejeu
});

/**
 * Construit le niveau comme le jeu (mêmes options que l'import du téléphone) ; renvoie les erreurs du chargeur.
 * @param {Object} doc
 * @returns {{level:Object|null, errors:string[]}}
 */
export function checkLevel(doc) {
  try { return { level: buildLevel(doc, { allowEmptyPlates: true }), errors: [] }; }
  catch (e) { return { level: null, errors: [String(e && e.message).replace(/^Niveau "[^"]*" invalide : /, "")] }; }
}

/**
 * État d'un niveau.
 * @param {Object} doc
 * @returns {{state:string, errors:string[], ticks?:number}}
 */
export function levelStatus(doc) {
  const { level, errors } = checkLevel(doc);
  if (!level) return { state: STATUS.INVALID, errors };
  const runs = doc.declaredSolution;
  if (!Array.isArray(runs) || runs.length === 0) return { state: STATUS.UNVALIDATED, errors: [] };
  if (!isRunList(runs)) return { state: STATUS.RECHECK, errors: ["La solution déclarée est mal formée."] };
  const r = replay(level, runs);
  if (r.phase === "WON") return { state: STATUS.VALIDATED, errors: [], ticks: r.ticks };
  return { state: STATUS.RECHECK, errors: ["La solution déclarée ne gagne plus."] };
}

/**
 * Clé de ce qui compte pour la PARTIE : tout le niveau sauf son nom, ses étiquettes et ses notes. Deux niveaux de même clé
 * se jouent pareil (même solution, même résultat).
 * @param {Object} doc
 * @returns {string}
 */
export function gameplayKey(doc) {
  const { name, tags, designNotes, ...rest } = doc;   // eslint-disable-line no-unused-vars
  return JSON.stringify(rest);
}

/**
 * Vérification complète (chargeur + rejeu) : à faire à l'ouverture, à chaque enregistrement et après « Rejouer ».
 * Renvoie l'état et la clé vérifiée (seulement si la solution GAGNE).
 * @param {Object} doc
 * @returns {{state:string, errors:string[], verifiedKey:string|null}}
 */
export function verify(doc) {
  const st = levelStatus(doc);
  return { ...st, verifiedKey: st.state === STATUS.VALIDATED ? gameplayKey(doc) : null };
}

/**
 * État AFFICHÉ pendant l'édition, sans rejouer à chaque geste : une modification qui change la partie fait passer une
 * solution « validée » à « à revérifier » (elle n'est jamais effacée) ; revenir exactement en arrière (annuler) la redonne
 * « validée ».
 * @param {Object} doc
 * @param {string|null} verifiedKey clé du dernier état vérifié gagnant (verify), ou null
 * @returns {{state:string, errors:string[]}}
 */
export function displayStatus(doc, verifiedKey) {
  const { level, errors } = checkLevel(doc);
  if (!level) return { state: STATUS.INVALID, errors };
  if (!Array.isArray(doc.declaredSolution) || doc.declaredSolution.length === 0) return { state: STATUS.UNVALIDATED, errors: [] };
  if (verifiedKey && verifiedKey === gameplayKey(doc)) return { state: STATUS.VALIDATED, errors: [] };
  return { state: STATUS.RECHECK, errors: [verifiedKey === null ? "La solution déclarée ne gagne plus." : "Modifié depuis la dernière vérification : enregistrez ou rejouez la solution."] };
}

/**
 * Avertissement d'export selon l'état (choix de l'utilisateur, 20/12/2026 : avertir sans refuser).
 * @param {string} state
 */
export function exportWarning(state) {
  if (state === STATUS.UNVALIDATED) return "Niveau non validé : le téléphone l'importera sans solution, marqué non validé.";
  if (state === STATUS.RECHECK) return "La solution déclarée ne gagne plus : le téléphone la retirera à l'import.";
  return "";
}

/**
 * Contrôle avant d'ENREGISTRER ou d'EXPORTER : un niveau invalide est refusé (il reste dans le brouillon de la page) ;
 * sinon la solution est REJOUÉE et l'état recalculé.
 * @param {Object} doc
 * @returns {{ok:false, errors:string[]}|{ok:true, state:string, warning:string, verifiedKey:string|null}}
 */
export function saveCheck(doc) {
  const v = verify(doc);
  if (v.state === STATUS.INVALID) return { ok: false, errors: v.errors };
  return { ok: true, state: v.state, warning: exportWarning(v.state), verifiedKey: v.verifiedKey };
}
