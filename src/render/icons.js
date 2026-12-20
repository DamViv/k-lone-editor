// Icônes dessinées en canvas pour les boutons (commandes tactiles, barre du haut) : nettes à toute taille, sans dépendre d'une police.
// Chaque icône tient dans le carré [0, size] x [0, size].
const CYAN = "#00CFFF", ICE = "#cfefff", REC_COL = "#ff4d6a";

const rr = (g, x, y, w, h, r) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); };

/** Triangle plein (flèche) : "left" | "right" | "jump". */
function arrow(g, s, dir, col) {
  g.fillStyle = col; g.beginPath();
  if (dir === "left") { g.moveTo(s * 0.7, s * 0.2); g.lineTo(s * 0.26, s * 0.5); g.lineTo(s * 0.7, s * 0.8); }
  else if (dir === "right") { g.moveTo(s * 0.3, s * 0.2); g.lineTo(s * 0.74, s * 0.5); g.lineTo(s * 0.3, s * 0.8); }
  else { g.moveTo(s * 0.18, s * 0.74); g.lineTo(s * 0.5, s * 0.22); g.lineTo(s * 0.82, s * 0.74); }
  g.closePath(); g.fill();
}

/**
 * @param {any} g contexte 2D
 * @param {"left"|"right"|"jump"|"burger"|"zoom"|"recenter"|"power"|"rec"|"recStop"} kind  power : le bouton de mort (⏻ : cercle ouvert en haut + barre) ;
 *   rec : BOUCLES, un DISQUE plein (enregistrer) ; recStop : un CARRÉ (arrêter et lancer la boucle) dans un anneau qui se REMPLIT
 * @param {number} size côté du carré (px du contexte)
 * @param {number} [progress] recStop : part écoulée de la durée maximale (0 à 1), sans clignotement
 */
export function drawIcon(g, kind, size, progress = 0) {
  const s = size;
  g.save(); g.lineCap = "round"; g.lineJoin = "round";
  if (kind === "left" || kind === "right" || kind === "jump") arrow(g, s, kind, CYAN);
  else if (kind === "burger") { g.strokeStyle = ICE; g.lineWidth = Math.max(2, s * 0.1); for (const k of [-1, 0, 1]) { g.beginPath(); g.moveTo(s * 0.2, s * (0.5 + k * 0.22)); g.lineTo(s * 0.8, s * (0.5 + k * 0.22)); g.stroke(); } }
  else if (kind === "zoom") { g.strokeStyle = ICE; g.lineWidth = Math.max(2, s * 0.09); g.beginPath(); g.arc(s * 0.43, s * 0.43, s * 0.24, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(s * 0.61, s * 0.61); g.lineTo(s * 0.8, s * 0.8); g.stroke(); }
  else if (kind === "power") {                                     // sobre : trait orange fin, aucune explosion ; silhouette unique parmi les boutons
    g.strokeStyle = "#FF8A5C"; g.lineWidth = Math.max(2, s * 0.09);
    g.beginPath(); g.arc(s / 2, s * 0.54, s * 0.3, -Math.PI / 2 + 0.75, -Math.PI / 2 - 0.75 + Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(s / 2, s * 0.14); g.lineTo(s / 2, s * 0.5); g.stroke();
  }
  else if (kind === "rec") { g.fillStyle = REC_COL; g.beginPath(); g.arc(s / 2, s / 2, s * 0.24, 0, Math.PI * 2); g.fill(); }
  else if (kind === "recStop") {
    const r = s * 0.4, lw = Math.max(2, s * 0.08), q = Math.max(0, Math.min(1, progress));
    g.lineWidth = lw; g.strokeStyle = "rgba(255,255,255,0.22)"; g.beginPath(); g.arc(s / 2, s / 2, r, 0, Math.PI * 2); g.stroke();   // anneau vide
    if (q > 0) { g.strokeStyle = REC_COL; g.beginPath(); g.arc(s / 2, s / 2, r, -Math.PI / 2, -Math.PI / 2 + q * Math.PI * 2); g.stroke(); }   // part écoulée
    g.fillStyle = REC_COL; g.fillRect(s * 0.34, s * 0.34, s * 0.32, s * 0.32);
  }
  else if (kind === "recenter") {
    g.strokeStyle = ICE; g.fillStyle = ICE; g.lineWidth = Math.max(2, s * 0.09);
    g.beginPath(); g.arc(s / 2, s / 2, s * 0.24, 0, Math.PI * 2); g.stroke();
    g.beginPath(); for (const [x1, y1, x2, y2] of [[0.1, 0.5, 0.26, 0.5], [0.74, 0.5, 0.9, 0.5], [0.5, 0.1, 0.5, 0.26], [0.5, 0.74, 0.5, 0.9]]) { g.moveTo(s * x1, s * y1); g.lineTo(s * x2, s * y2); } g.stroke();
    g.beginPath(); g.arc(s / 2, s / 2, s * 0.06, 0, Math.PI * 2); g.fill();
  }
  g.restore();
}
