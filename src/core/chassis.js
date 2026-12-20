// Table des châssis (types de robots). Un châssis = un objet de DONNÉES + 2 hooks.
// Quatre sont implémentés : RUNNER, SHIELD, VACUUM, ATTRACTOR (chaque niveau choisit les 3 de son roster). Pour en ajouter un : une entrée ici, rien d'autre.
//
// COMMENT LE MOTEUR LIT UN CHÂSSIS (jamais "chassis === 'RUNNER'" : toujours la définition) :
//  - robot.js    : speed, jump, maxFall (planer), w/h (taille), pushChain (corps poussés de front)
//  - traps.js    : spikeImmune (pointes), laserJamRadius (cadavre qui éteint les lasers), mass (plaques lourdes)
//  - cleaners.js : lure (le cadavre attire), isPurgeable -> carcass.purgeable (cadavre immunisé)
//  - carcasses.js: pushable (cadavre poussable ou colonne immobile)
// Un 4e type = une entrée ici, rien d'autre.

import { ROBOT_W, ROBOT_H, RUN_SPEED, JUMP_SPEED, MAX_FALL_SPEED, PUSH_CHAIN_MAX, px } from "./constants.js";

/**
 * @typedef {Object} ChassisDef
 * @property {string} id
 * @property {string} label                    Nom affiché (HUD).
 * @property {number} w @property {number} h   Taille (1/16 px) du corps vivant ET du cadavre.
 * @property {number} speed                    Vitesse de course (1/16 px/tick).
 * @property {number} jump                     Vitesse initiale de saut (1/16 px/tick).
 * @property {number} maxFall                  Vitesse de chute maximale : petite = le robot PLANE.
 * @property {number} mass                     Masse : une plaque lourde exige une masse minimale (cadavre ou vivant).
 * @property {boolean} pushable                Historique (copié dans l'état des carcasses, hashes inchangés) : la poussée ne le lit PLUS, seul le poids décide.
 * @property {number} pushWeight              POIDS DE POUSSÉE (décidé le 13/12/2026) : un robot pousse une file (carcasses et robots en veille)
 *                                             dont le poids total ne dépasse pas le sien. ASPIRATEUR 1 < PLANEUR 2 < COUREUR 3 < BLINDÉ 4.
 *                                             Distinct de `mass` (plaques lourdes), qui ne change pas.
 * @property {number} pushChain                Combien de corps le robot VIVANT pousse de front.
 * @property {boolean} spikeImmune             Le robot vivant ignore les pointes.
 * @property {number} laserJamRadius           Rayon (unités) dans lequel le CADAVRE éteint les lasers (0 = aucun).
 * @property {boolean} lure                    Le CADAVRE attire les Nettoyeurs (portée doublée, prioritaire).
 * @property {(state:Object, robot:Object, cause:string, carcass:Object) => void} onDeath
 *   Appelé à la mort, APRÈS création de la carcasse (peut modifier l'état et la carcasse).
 * @property {() => boolean} isPurgeable       Les carcasses de ce châssis sont-elles dissolubles ?
 */

/** @type {Record<string, ChassisDef>} */
export const CHASSIS = {
  // COUREUR : le standard. Rapide, saute le plus haut. Devient un bloc léger.
  RUNNER: {
    id: "RUNNER", label: "COUREUR",
    w: ROBOT_W, h: ROBOT_H,
    speed: RUN_SPEED, jump: JUMP_SPEED, maxFall: MAX_FALL_SPEED,
    mass: 1, pushable: true, pushChain: PUSH_CHAIN_MAX, pushWeight: 3,
    spikeImmune: false, laserJamRadius: 0, lure: false,
    onDeath() {},
    isPurgeable: () => true,
  },
  // BLINDÉ : lent et lourd. Marche sur les pointes. Son corps est une colonne immobile, indestructible
  // (ni purge, ni Nettoyeur) et assez lourde pour les plaques lourdes.
  SHIELD: {
    id: "SHIELD", label: "BLINDÉ",
    w: px(32), h: px(48),
    speed: px(2.1), jump: px(7.2), maxFall: MAX_FALL_SPEED,
    mass: 3, pushable: false, pushChain: 5, pushWeight: 4,          // son cadavre (poids 4) : seul un BLINDÉ vivant le pousse
    spikeImmune: true, laserJamRadius: 0, lure: false,
    onDeath() {},
    isPurgeable: () => false,
  },
  // ASPIRATEUR : un disque très plat (14 px). Il se glisse dans les TUNNELS BAS où personne d'autre ne passe,
  // et glisse SOUS les lasers horizontaux à hauteur de poitrine. Il ne saute presque pas (27 px). Son cadavre est
  // une dalle plate : léger, poussable, purgeable.
  VACUUM: {
    id: "VACUUM", label: "ASPIRATEUR",
    w: px(28), h: px(14),
    speed: px(3), jump: px(5.2), maxFall: MAX_FALL_SPEED,
    mass: 1, pushable: true, pushChain: 2, pushWeight: 1,
    spikeImmune: false, laserJamRadius: 0, lure: false,
    onDeath() {},
    isPurgeable: () => true,
  },
  // PLANEUR : plane (chute très lente) pour franchir de grands vides. Son corps brouille les lasers
  // alentour et attire les Nettoyeurs de loin.
  ATTRACTOR: {
    id: "ATTRACTOR", label: "PLANEUR",
    w: ROBOT_W, h: ROBOT_H,
    speed: px(2.8), jump: px(9), maxFall: px(1.6),
    mass: 1, pushable: true, pushChain: PUSH_CHAIN_MAX, pushWeight: 2,
    spikeImmune: false, laserJamRadius: px(260), lure: true,
    onDeath() {},
    isPurgeable: () => true,
  },
};

/**
 * Récupère la définition d'un châssis (erreur claire si inconnu).
 * @param {string} key
 * @returns {ChassisDef}
 */
export function getChassis(key) {
  const def = CHASSIS[key];
  if (!def) throw new Error(`Châssis inconnu : ${key}`);
  return def;
}
