// INTERFACE DES NIVEAUX À PLUSIEURS ROBOTS (champ `squad`) : fonctions PURES (état in, nombres out), testables sous Node.
//
// Choix d'architecture : toucher le bouton d'un robot précis envoie SWAP + SELECT_k dans le MÊME tick (app.js, takeRobot) ; le
// moteur prend alors directement ce robot, en un seul changement (core/game.js, squadOrder / pickRobot). SWAP seul (E / Tab) passe
// toujours au suivant. Ces appuis passent par l'entrée normale : une partie enregistrée se rejoue à l'identique.

import { CHASSIS } from "../core/chassis.js";
import { INPUT, selectBit } from "../core/input.js";
import { squadOrder } from "../core/game.js";
import { stationOrder, byWeight } from "../render/stations.js";

/** Nombre maximal de boutons de robot affichés (la barre et la colonne en ont 4 ; au-delà, SWAP au clavier ou à la manette). */
export const SQUAD_BUTTONS = 4;

/**
 * Robots VIVANTS d'un niveau à plusieurs robots, dans un ordre STABLE pour l'affichage : le robot imprimé d'abord (id > 0, par id
 * croissant), puis les robots posés dans le niveau dans l'ordre du fichier (-1, -2, -3…). L'ordre ne bouge pas quand on change de robot.
 * @param {Object} state
 * @returns {{id:number, chassis:string, weight:number, controlled:boolean}[]} vide hors des niveaux à `squad`
 */
export function squadRoster(state) {
  // même ordre que le moteur (squadOrder) : le rang d'un bouton est le numéro SELECT de la sélection directe
  return squadOrder(state).map((r) => ({
    id: r.id, chassis: r.chassis, weight: (CHASSIS[r.chassis] || CHASSIS.RUNNER).pushWeight, controlled: r === state.robot,
  }));
}

/**
 * SÉLECTION DIRECTE d'un robot vivant (bouton du jeu, essai de l'éditeur PC) : bits à envoyer CE tick pour prendre le robot `id`.
 * null : impossible (mort entre-temps, rang hors des 4 sélections, ou déjà contrôlé) : oublier la demande ; 0 : attendre (passage
 * dans un portail ou un inverseur, partie arrêtée).
 * @param {Object} state
 * @param {number} id
 * @returns {number|null}
 */
export function pickMask(state, id) {
  const k = squadRoster(state).findIndex((r) => r.id === id);
  if (k < 0 || k > 3 || !state.robot || state.robot.id === id) return null;
  if (state.transit || state.phase !== "PLAYING") return 0;
  return INPUT.SWAP | selectBit(k);
}

/**
 * Nombre de boutons de robot à réserver dans la mise en page pour un niveau à `squad` (robot imprimé + robots posés), plafonné.
 * @param {{squad?:Object[]}} level
 * @returns {number} 0 hors des niveaux à `squad`
 */
export function squadButtonCount(level) {
  if (level && level.stations) return level.stations.length >= 2 ? Math.min(SQUAD_BUTTONS, level.stations.length) : 0;   // STATIONS : une case fixe par station (robots vivants seulement)
  return level && level.squad ? Math.min(SQUAD_BUTTONS, 1 + level.squad.length) : 0;
}

/**
 * STATIONS : la colonne ne montre QUE les robots vivants, dans des CASES FIXES : une case par station, rangées comme les stations
 * dans le monde (de gauche à droite). Chaque robot vivant appartient à une station (une station n'a qu'un robot à la fois) : il
 * occupe la case de SA station. Une case vide (robot mort, impression en cours, rien) est invisible mais garde sa place : quand un
 * robot disparaît ou arrive, les autres boutons ne bougent pas.
 * @param {Object} state
 * @param {Object} level
 * @returns {({id:number, chassis:string, weight:number, controlled:boolean, station:number}|null)[]} une entrée par case
 */
export function stationSlots(state, level) {
  if (!level || !level.stations || !state || !state.stations) return [];
  const all = state.robot ? [state.robot, ...(state.others || [])] : (state.others || []).slice();
  return stationOrder(level).slice(0, SQUAD_BUTTONS).map((i) => {
    const id = state.stations[i].robot, bot = id === null ? null : all.find((r) => r.id === id);
    if (!bot) return null;
    return { id: bot.id, chassis: bot.chassis, weight: (CHASSIS[bot.chassis] || CHASSIS.RUNNER).pushWeight, controlled: bot === state.robot, station: i };
  });
}

const PRINTER_BITS = [INPUT.PRINTER0, INPUT.PRINTER1, INPUT.PRINTER2, INPUT.PRINTER3];
const SELECT_BITS = [INPUT.SELECT0, INPUT.SELECT1, INPUT.SELECT2, INPUT.SELECT3];

/**
 * CLAVIER des niveaux à stations : renumérote les bits venus des touches. F G H J (PRINTER_0..3) = k-ième station DE GAUCHE À
 * DROITE (stationOrder) ; K L ; ' (SELECT_0..3) = k-ième corps de cette station PAR POIDS CROISSANT (byWeight, comme le chapeau
 * et la bulle) -> numéros du moteur. Sans station tenue (ou plusieurs), les touches de corps gardent leur numéro.
 * Hors niveau à stations : masque inchangé.
 * @param {number} mask bits du clavier
 * @param {Object} level
 * @returns {number}
 */
export function stationKeyMask(mask, level) {
  if (!level || !level.stations) return mask;
  const order = stationOrder(level);
  let out = mask;
  for (const b of [...PRINTER_BITS, ...SELECT_BITS]) out &= ~b;
  const held = [];
  PRINTER_BITS.forEach((b, k) => { if (mask & b && order[k] !== undefined) { out |= PRINTER_BITS[order[k]]; held.push(order[k]); } });
  const bodies = held.length === 1 ? byWeight(level.stations[held[0]].bodies.map((chassis) => ({ chassis }))) : null;
  SELECT_BITS.forEach((b, k) => {
    if (!(mask & b)) return;
    if (!bodies) out |= b;
    else if (bodies[k]) out |= SELECT_BITS[bodies[k].index];
  });
  return out;
}
