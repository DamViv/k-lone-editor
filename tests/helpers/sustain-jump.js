// Aide pour les tests qui pilotent le robot avec une « politique » (une fonction qui choisit les touches à chaque tick).
// Depuis le SAUT VARIABLE (relâcher SAUT pendant la montée coupe l'élan), une politique qui appuie sur SAUT pendant
// un seul tick ne fait plus qu'un petit saut. Un vrai joueur, lui, garde le doigt sur le bouton pendant la montée :
// cette aide reproduit ce geste, sans rien changer d'autre aux décisions de la politique.
// (Fichier hors du motif *.test.js : node --test ne le lance pas comme un test.)

import { INPUT } from "../../src/core/input.js";

/**
 * Crée un filtre d'entrées « doigt gardé sur SAUT » : si SAUT était appuyé au tick précédent et que le robot
 * MONTE encore (en l'air, vitesse opposée à la gravité), SAUT reste appuyé.
 * Un appui maintenu n'est jamais un nouveau front montant : cela ne déclenche aucun saut supplémentaire.
 * @returns {(state:Object, input:number) => number} filtre à appliquer à chaque tick, dans l'ordre
 */
export function sustainJump() {
  let prev = 0;
  return (state, input) => {
    const r = state.robot;
    if (r && (prev & INPUT.JUMP) && !r.onGround && r.vy * state.gravityDir < 0) input |= INPUT.JUMP;
    prev = input;
    return input;
  };
}
