// TEMPO : un objet commandable (porte, trappe, laser, pointes, portail, inverseur) peut S'INVERSER tout seul toutes les N secondes.
// C'est une pure fonction du TICK (aucun état à mémoriser) : l'état de l'objet = (mémoire XOR boutons maintenus) XOR battement.
// Tempo 2 s = actif 2 s, inactif 2 s, actif 2 s... `tempoShift` démarre le cycle à l'envers (pour décaler deux objets l'un par rapport à l'autre).

/** Plus longue période acceptée (secondes). */
export const TEMPO_MAX_S = 60;
/** Longueur d'une demi-période en ticks (0 = pas de tempo). */
export const tempoTicks = (params) => (params && params.tempo > 0 ? Math.max(1, Math.round(params.tempo * 60)) : 0);
/** Le battement à ce tick : vrai pendant les demi-périodes qui INVERSENT l'état. */
export function tempoFlip(params, tick) {
  const p = tempoTicks(params);
  if (!p) return false;
  return ((Math.floor(tick / p) + (params.tempoShift ? 1 : 0)) & 1) === 1;
}
