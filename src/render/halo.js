// Halos néon PRÉ-RENDUS : un petit sprite (dégradé radial) dessiné UNE fois dans un canvas hors
// écran, puis recopié en mode additif ("lighter") à chaque image.
// Pourquoi : ctx.shadowBlur et les filtres CSS sont très lents sur un téléphone milieu de gamme
// quand on les utilise à chaque image ; drawImage d'un sprite est quasi gratuit.

/**
 * Crée un sprite de halo de la couleur donnée.
 * @param {(w:number,h:number)=>any} createCanvas Fabrique de canvas (hors écran).
 * @param {string} color Couleur CSS "#rrggbb".
 * @param {number} [size=64] Taille du sprite en pixels.
 * @returns {any} canvas du sprite
 */
export function createHalo(createCanvas, color, size = 64) {
  const c = createCanvas(size, size);
  const g = c.getContext("2d");
  const r = size / 2;
  const rgb = hexToRgb(color);
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, `rgba(255,255,255,0.95)`);
  grad.addColorStop(0.2, `rgba(${rgb},0.6)`);
  grad.addColorStop(0.55, `rgba(${rgb},0.18)`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** "#rrggbb" -> "r,g,b" */
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}
