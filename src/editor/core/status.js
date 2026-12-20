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
