// CŒUR COMMUN DES ÉDITEURS : modèle de niveau (début, étape 1a ; docs/ETUDE-EDITEUR.md §7.2).
// Pur : aucun DOM. Les dimensions du monde viennent du moteur, jamais recopiées.

import { LOGICAL_H } from "../../core/constants.js";

/** Hauteur du monde : FIXE (720 px), le moteur, la caméra et la vue fixe la supposent (ETUDE-EDITEUR §7.7). */
export const WORLD_H = LOGICAL_H;
/** Largeur minimale d'un niveau créé par l'éditeur : un écran (choix de l'utilisateur, 20/12/2026). */
export const MIN_WIDTH = 1280;

/**
 * Mot tiré d'un nom pour fabriquer un identifiant : minuscules sans accents, chiffres, tirets.
 * @param {string} name
 * @returns {string} jamais vide (« niveau » par défaut)
 */
export function slugify(name) {
  const s = String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/g, "");
  return s || "niveau";
}

/**
 * Identifiant neuf « perso-<mot>-NN », absent de `existing`.
 * @param {string} name
 * @param {string[]} existing
 * @returns {string}
 */
export function newLevelId(name, existing = []) {
  const used = new Set(existing), base = "perso-" + slugify(name);
  for (let n = 1; ; n++) { const id = `${base}-${String(n).padStart(2, "0")}`; if (!used.has(id)) return id; }
}

/**
 * Niveau neuf : VIDE (le cadre du monde, rien d'autre ; choix de l'utilisateur). Il est INVALIDE tant qu'il n'a ni départ
 * ni sortie : il reste alors dans le brouillon de la page, jamais écrit dans levels/perso/.
 * @param {string} id
 * @param {string} [name]
 * @returns {Object}
 */
export function emptyLevel(id, name = "Nouveau niveau") {
  return { id, name, version: 1, width: MIN_WIDTH, seed: 1, terrain: [], traps: [], plates: [], checkpoints: [], cleaners: [], declaredSolution: [] };
}
