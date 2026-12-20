// COMMANDES INVERSÉES EN GRAVITÉ INVERSÉE (20/12/2026) : ◀ et ▶ sont échangés quand un tick commence avec la gravité inversée
// (src/core/input.js swapLeftRight). Les tests qui veulent faire aller le robot d'un côté DE L'ÉCRAN passent par onScreen.
import { swapLeftRight } from "../../src/core/input.js";

/**
 * Touches qui font aller le robot du côté voulu de l'écran, selon la gravité de l'état AVANT le tick.
 * @param {Object} state
 * @param {number} m masque voulu « à l'écran » (RIGHT = vers la droite de l'écran)
 * @returns {number}
 */
export const onScreen = (state, m) => (state.gravityDir < 0 ? swapLeftRight(m) : m);
