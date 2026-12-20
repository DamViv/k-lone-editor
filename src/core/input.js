// Entrées logiques d'un tick, sous forme de masque de bits (entier : compact, rejouable, hachable).
// Le clavier, le tactile, le solveur et les tests produisent TOUS ce même masque.

/** Bits d'entrée. */
export const INPUT = Object.freeze({
  LEFT: 1,
  RIGHT: 2,
  JUMP: 4,      // état "maintenu" ; le front montant est détecté dans core/robot.js
  SUICIDE: 8,   // autodestruction (état maintenu ; sans effet sans robot vivant)
  SWAP: 16,     // passe au corps SUIVANT du roster (front montant, voir core/game.js)
  // Choisit DIRECTEMENT le corps n°i du roster (front montant) : un toucher sur son icône dans le bandeau du haut.
  SELECT0: 32, SELECT1: 64, SELECT2: 128, SELECT3: 256,
  // Choisit l'IMPRIMANTE (point d'apparition) n°i, ou la suivante : on choisit OÙ imprimer le prochain robot.
  PRINTER0: 512, PRINTER1: 1024, PRINTER2: 2048, PRINTER3: 4096, PRINTER4: 8192, PRINTER_NEXT: 16384,
  // BOUCLES (niveaux à `loops` seulement, ignoré ailleurs) : front montant = enregistrer le robot contrôlé, puis lancer sa boucle.
  REC: 32768,
});

/**
 * ◀ et ▶ échangés (les autres bits intacts). COMMANDES INVERSÉES EN GRAVITÉ INVERSÉE (20/12/2026, demande de l'utilisateur, TOUS
 * les niveaux) : un tick qui commence avec la gravité inversée lit ◀ comme ▶ et inversement (core/game.js) ; l'échange s'applique
 * aussitôt, même doigt gardé.
 * @param {number} m masque de touches
 * @returns {number}
 */
export const swapLeftRight = (m) => (m & ~(INPUT.LEFT | INPUT.RIGHT)) | (m & INPUT.LEFT ? INPUT.RIGHT : 0) | (m & INPUT.RIGHT ? INPUT.LEFT : 0);

/** Bit "choisir le corps n°i du roster" (i de 0 à 3). */
export const selectBit = (i) => INPUT.SELECT0 << i;
/** Masque de tous les bits de sélection directe. */
export const SELECT_MASK = INPUT.SELECT0 | INPUT.SELECT1 | INPUT.SELECT2 | INPUT.SELECT3;

/** Bit "imprimer à l'imprimante n°i" (i de 0 à 4 ; 0 = le départ). */
export const printerBit = (i) => INPUT.PRINTER0 << i;
/** Masque de tous les bits de choix d'imprimante (y compris "suivante"). */
export const PRINTER_MASK = INPUT.PRINTER0 | INPUT.PRINTER1 | INPUT.PRINTER2 | INPUT.PRINTER3 | INPUT.PRINTER4 | INPUT.PRINTER_NEXT;
/** Nombre maximal d'imprimantes par niveau (le départ + 4 checkpoints). */
export const MAX_PRINTERS = 5;
