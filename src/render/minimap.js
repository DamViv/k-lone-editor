// MINI-CARTE de la barre du haut : géométrie PURE (aucun dessin), partagée par le DESSIN (renderer.js, drawMiniMap) et le TOUCHER
// (app.js : toucher ou glisser sur la carte déplace la caméra). Une seule source : ce qu'on voit est exactement ce qu'on touche.
//
// Choix (15/12/2026, retour du téléphone : la carte était étirée ×4 en largeur) : UNE SEULE échelle k pour les deux axes (le rapport
// du niveau est conservé), avec des marges si le cadre n'a pas le même rapport. Zone dessinée = la VUE FIXE du niveau s'il en a une
// (le reste du monde n'est jamais montré au joueur), sinon le monde entier (largeur du niveau × 720 px).
import { SCREEN_H } from "./camera.js";

const S = 1 / 16;   // unités de simulation -> px du monde
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Zone du monde montrée par la mini-carte (px du monde).
 * @param {{width:number, view?:{x:number,y:number,w:number,h:number}}} level niveau construit (width en unités de simulation, view en px)
 * @returns {{x:number,y:number,w:number,h:number}}
 */
export function miniRegion(level) {
  const v = level.view;
  return v ? { x: v.x, y: v.y, w: v.w, h: v.h } : { x: 0, y: 0, w: level.width * S, h: SCREEN_H };
}

/**
 * Cadre de la mini-carte dans un rectangle w × h (px CSS) : échelle unique k, boîte de la zone (centrée, marges si besoin) et
 * origine du MONDE (ox, oy) : un point du monde (px) est dessiné en (ox + x·k, oy + y·k).
 * @param {Object} level
 * @param {number} w
 * @param {number} h
 * @returns {{R:{x:number,y:number,w:number,h:number}, k:number, box:{x:number,y:number,w:number,h:number}, ox:number, oy:number}}
 */
export function miniFrame(level, w, h) {
  const R = miniRegion(level), k = Math.min(w / R.w, h / R.h), bw = R.w * k, bh = R.h * k, bx = (w - bw) / 2, by = (h - bh) / 2;
  return { R, k, box: { x: bx, y: by, w: bw, h: bh }, ox: bx - R.x * k, oy: by - R.y * k };
}

/**
 * Point du MONDE (px) sous le point (x, y) de la mini-carte (px CSS dans le cadre), ramené dans la zone montrée.
 * @param {ReturnType<typeof miniFrame>} f
 * @param {number} x
 * @param {number} y
 * @returns {{x:number,y:number}}
 */
export function mapToWorld(f, x, y) {
  return { x: clamp((x - f.ox) / f.k, f.R.x, f.R.x + f.R.w), y: clamp((y - f.oy) / f.k, f.R.y, f.R.y + f.R.h) };
}

/**
 * Point de la mini-carte (px CSS) où est dessiné le point (wx, wy) du monde (px). Inverse de mapToWorld dans la zone.
 * @param {ReturnType<typeof miniFrame>} f
 * @param {number} wx
 * @param {number} wy
 * @returns {{x:number,y:number}}
 */
export function worldToMap(f, wx, wy) { return { x: f.ox + wx * f.k, y: f.oy + wy * f.k }; }

/**
 * Largeur du cadre de la mini-carte (px CSS) pour une hauteur h : celle qui garde le rapport de la zone, bornée.
 * Niveaux 16:9 (1280 × 720, ou vue fixe 640 × 360) : 52 px de haut -> 92 px de large.
 * @param {Object} level
 * @param {number} h
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function miniWidth(level, h, min, max) {
  const R = miniRegion(level);
  return Math.round(clamp((h * R.w) / R.h, min, max));
}
