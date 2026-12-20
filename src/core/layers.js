// Couches de collision (équivalent des "Collision Layers" de Godot/Unity).
// Chaque entité appartient à UNE couche (un bit) et possède un MASQUE :
// l'ensemble des couches qu'elle "regarde". Tout est entier, donc déterministe.

/** Bits de couches. */
export const LAYER = Object.freeze({
  TERRAIN:   1 << 0,
  ROBOT:     1 << 1,
  CARCASS:   1 << 2,
  TRAP:      1 << 3,
  TRIGGER:   1 << 4,
  EXIT:      1 << 5,
  PURGE:     1 << 6,
  CLEANER:   1 << 7,
  KILL_ZONE: 1 << 8,
});

/**
 * Table "qui détecte qui" : DETECTS[A] = masque des couches que A interroge.
 * Une relation n'est PAS symétrique : le robot détecte les pièges, pas l'inverse
 * (c'est le piège qui interroge, avec son propre masque).
 */
export const DETECTS = Object.freeze({
  // Statiques et passifs : ils ne font aucune requête, les autres les interrogent.
  [LAYER.TERRAIN]:   0,
  // Une carcasse TOMBE : elle est arrêtée par le terrain et par les autres carcasses (empilement).
  // Elle ne "voit" PAS le robot : elle ne l'écrase pas et ne le pousse pas (il n'est jamais tué par elle).
  [LAYER.CARCASS]:   LAYER.TERRAIN | LAYER.CARCASS,
  // Le robot : bloqué par TERRAIN et CARCASS (solides), et "sent" les capteurs.
  [LAYER.ROBOT]:     LAYER.TERRAIN | LAYER.CARCASS | LAYER.TRAP | LAYER.TRIGGER | LAYER.EXIT,
  // Capteurs : ne réagissent qu'au robot vivant.
  [LAYER.TRAP]:      LAYER.ROBOT,
  [LAYER.TRIGGER]:   LAYER.ROBOT,
  [LAYER.EXIT]:      LAYER.ROBOT,
  // Zone de purge : ne cible QUE les carcasses.
  [LAYER.PURGE]:     LAYER.CARCASS,
  // Corps d'un Nettoyeur : détection (ciblage) des carcasses et du robot. Il ne tue pas.
  [LAYER.CLEANER]:   LAYER.CARCASS | LAYER.ROBOT,
  // Hitbox "kill" du Warden : ne cible QUE le robot vivant.
  [LAYER.KILL_ZONE]: LAYER.ROBOT,
});

/**
 * Est-ce que la couche `a` détecte la couche `b` ?
 * @param {number} a Couche (un seul bit) de l'entité qui interroge.
 * @param {number} b Couche (un seul bit) de l'entité interrogée.
 * @returns {boolean}
 */
export function detects(a, b) {
  return (DETECTS[a] & b) !== 0;
}
