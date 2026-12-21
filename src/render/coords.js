// CONVERSIONS ÉCRAN ↔ MONDE, partagées par la caméra du jeu, l'éditeur du téléphone (src/platform/app.js) et l'éditeur PC
// (editor/view.js). Pures (aucun DOM) : on leur passe les mesures.
//
// Trois repères :
//  - CLIENT  : px CSS de la page (clientX, clientY d'un évènement) ;
//  - SURFACE : unités dans lesquelles on dessine avant le zoom (jeu : 1280 × 720 px logiques ; éditeur PC : px CSS de la zone,
//              tels qu'au DERNIER dessin) ; la surface est étirée sur la boîte de CONTENU du canvas (sans bordure ni marge
//              intérieure) : c'est ce que fait le navigateur avec l'image d'un canvas ;
//  - MONDE   : px du niveau ; surface = (monde − coin) × zoom.

/**
 * Boîte de CONTENU d'un canvas à l'écran (px CSS) : getBoundingClientRect() compte la bordure et la marge intérieure,
 * l'image du canvas ne les couvre pas.
 * @param {{left:number, top:number, width:number, height:number}} rect getBoundingClientRect()
 * @param {{left?:number, top?:number, right?:number, bottom?:number}} [border] épaisseurs de bordure (px CSS)
 * @param {{left?:number, top?:number, right?:number, bottom?:number}} [pad] marges intérieures (px CSS)
 * @returns {{left:number, top:number, width:number, height:number}}
 */
export function contentBox(rect, border = {}, pad = {}) {
  const l = (border.left || 0) + (pad.left || 0), t = (border.top || 0) + (pad.top || 0);
  const r = (border.right || 0) + (pad.right || 0), b = (border.bottom || 0) + (pad.bottom || 0);
  return { left: rect.left + l, top: rect.top + t, width: Math.max(1e-9, rect.width - l - r), height: Math.max(1e-9, rect.height - t - b) };
}

/** Point CLIENT → SURFACE (la surface de taille `surface` est étirée sur `box`). */
export function clientToSurface(box, surface, cx, cy) {
  return { x: ((cx - box.left) * surface.w) / box.width, y: ((cy - box.top) * surface.h) / box.height };
}
/** Point SURFACE → CLIENT (inverse de clientToSurface). */
export function surfaceToClient(box, surface, sx, sy) {
  return { x: box.left + (sx * box.width) / surface.w, y: box.top + (sy * box.height) / surface.h };
}
/** Point SURFACE → MONDE. cam = { x, y } coin haut-gauche (monde), zoom = unités de surface par px du monde. */
export function surfaceToWorld(cam, sx, sy) { return { x: cam.x + sx / cam.zoom, y: cam.y + sy / cam.zoom }; }
/** Point MONDE → SURFACE (exactement la transformation du dessin : scale(zoom) puis translate(−x, −y)). */
export function worldToSurface(cam, wx, wy) { return { x: (wx - cam.x) * cam.zoom, y: (wy - cam.y) * cam.zoom }; }
/** Point CLIENT → MONDE. */
export function clientToWorld(box, surface, cam, cx, cy) { const s = clientToSurface(box, surface, cx, cy); return surfaceToWorld(cam, s.x, s.y); }

/**
 * Le point (sx, sy) est-il dans le carré de demi-côté `half` centré en (px, py) ? Tout en unités de SURFACE : une tolérance
 * donnée en px d'écran reste la même à tous les zooms.
 */
export const inSquare = (px, py, sx, sy, half) => Math.abs(sx - px) <= half && Math.abs(sy - py) <= half;
