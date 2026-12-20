// BOUCLES : MINUTEUR D'ENREGISTREMENT au-dessus du robot qui enregistre (aide au joueur, interface seulement).
//
// Choix d'architecture :
//  - Tout est DÉDUIT de l'état existant : `state.rec.t` (ticks enregistrés) et `level.loops.maxTicks` (durée N du niveau).
//    Aucun champ nouveau, aucun effet sur la partie ni sur les hashes.
//  - Le minuteur existe SEULEMENT pendant l'enregistrement (`state.rec`) : quand l'enregistrement se termine (durée atteinte,
//    REC ou B, changement de robot, mort, moins de 0,5 s = annulé), `state.rec` disparaît et le minuteur avec, d'un coup, sans
//    clignoter. Pendant le REJEU (robot.loop), aucun chiffre : les repères existants suffisent (marker.js).
//  - Il est dessiné en coordonnées d'ÉCRAN (taille fixe en dp, quel que soit le zoom), au-dessus de la PILE entière du robot qui
//    enregistre et des repères existants (chevron, « Zzz », flèche en boucle) : il ne cache ni le chevron, ni les carrés de
//    poids, ni le visage, et le robot du dessus ne le cache pas. Il reste dans l'écran (bords), sous la pile s'il n'y a pas la
//    place au-dessus.
//  - Le symbole REC ne repose pas sur la couleur seule : disque plein + texte « REC ».
// Fonctions PURES (aucun dessin) : le rendu (renderer.js) et les tests utilisent les MÊMES nombres.

import { ridersOn } from "../core/load.js";
import { bodyRect, chevronGeometry, sleepZ, zEnvelope, loopMark, pointsBox } from "./marker.js";
import { upsideDown, flipState, flipLevel } from "./flip.js";
import { LOGICAL_H } from "../core/constants.js";

const TICKS_PER_S = 60;

/** Réglages du minuteur, en dp (pixels indépendants de la densité de l'écran). */
export const REC_TIMER = Object.freeze({
  font: 12,                  // texte en gras, monospace
  h: 18,                     // hauteur de la pastille
  pad: 5,                    // marge intérieure
  disk: 4,                   // rayon du disque REC
  gap: 3,                    // écart au-dessus du repère le plus haut
  edge: 4,                   // écart minimal au bord de l'écran
  chars: 7,                  // largeur FIXE : « REC » + espace + 3 caractères (la pastille ne change pas de taille)
});

/**
 * Temps restant affiché (chaîne), ou null s'il n'y a pas d'enregistrement.
 * Secondes ENTIÈRES (arrondies au-dessus) tant qu'il reste plus de 3 s, puis DIXIÈMES (arrondis au-dessus) : pour N = 5 s,
 * 5 (de 5 à 4,1 s), 4 (de 4 à 3,1 s), 3 (de 3 à 2,9 s), puis 2.9 … 0.1. Le premier nombre est N. Si N ≤ 3 s, ou si N n'est pas
 * un nombre entier de secondes, seulement des dixièmes (3.0, 2.9 … ou 3.5, 3.4 …). Le nombre ne remonte jamais ; 0 n'est
 * jamais affiché (à 0, l'enregistrement est fini et le minuteur a disparu).
 * @param {number} t ticks déjà enregistrés (0 au départ)
 * @param {number} maxTicks durée N du niveau en ticks
 * @returns {string|null}
 */
export function recTimerLabel(t, maxTicks) {
  const rem = maxTicks - t;
  if (!(rem > 0)) return null;
  const tenths = Math.ceil((rem * 10) / TICKS_PER_S), full = Math.ceil((maxTicks * 10) / TICKS_PER_S);
  if (full > 30 && full % 10 === 0 && tenths >= 30) return String(Math.ceil(tenths / 10));
  return (tenths / 10).toFixed(1);
}

/** Corps de la pile du robot : lui et tout ce qui est empilé dessus (récursif). */
function stackOf(state, b) {
  const out = [b];
  for (let i = 0; i < out.length; i++) for (const r of ridersOn(state, out[i])) if (!out.includes(r)) out.push(r);
  return out;
}

/**
 * Place du minuteur à l'écran (px LOGIQUES du canvas 1280 × 720), ou null s'il n'y a rien à afficher.
 * @param {Object} state
 * @param {Object} level
 * @param {{x:number,y:number,zoom:number}} cam caméra (coin haut gauche du monde visible, en px du monde, et zoom)
 * @param {number} pxPerDp px logiques par dp (1280 / largeur du plateau en dp)
 * @param {{w:number,h:number}} [screen] taille logique (1280 × 720)
 * @returns {{label:string, x:number, y:number, w:number, h:number, font:number, disk:{cx:number,cy:number,r:number}, textX:number, textY:number, below:boolean, avoid:{x:number,y:number,w:number,h:number}}|null}
 */
export function recTimerLayout(state, level, cam, pxPerDp, screen = { w: 1280, h: 720 }) {
  if (!level.loops || !state.rec || !state.robot || state.robot.id !== state.rec.id || state.transit) return null;
  const label = recTimerLabel(state.rec.t, level.loops.maxTicks);
  if (!label) return null;
  // GRAVITÉ INVERSÉE (niveau à plusieurs robots) : la pile et ses repères se calculent dans le monde retourné (flip.js), puis on
  // les remet à l'endroit ; la pilule va alors SOUS la pile (le côté libre), au-dessus seulement faute de place
  const inv = upsideDown(state), st = inv ? flipState(state) : state, lv = inv ? flipLevel(level) : level;
  const k = cam.zoom < 1 ? 1 / cam.zoom : 1, b = st.robot, stack = stackOf(st, b);
  // ce qu'il ne faut pas cacher (px du monde) : les corps de la pile et leurs repères
  let boxes = stack.map(bodyRect);
  boxes.push(pointsBox(chevronGeometry(st, b, k, lv).tri));
  for (const o of stack) {
    if (o === b) continue;
    if (o.loop) { boxes.push(loopMark(o, k).box); continue; }
    const zs = sleepZ(st, o, k, lv);
    if (zs) boxes.push(zEnvelope(zs, k));
  }
  if (inv) boxes = boxes.map((q) => ({ ...q, y: LOGICAL_H - q.y - q.h }));
  const top = Math.min(...boxes.map((q) => q.y)), bottom = Math.max(...boxes.map((q) => q.y + q.h));
  const left = Math.min(...boxes.map((q) => q.x)), right = Math.max(...boxes.map((q) => q.x + q.w));
  const toS = (wx, wy) => ({ x: (wx - cam.x) * cam.zoom, y: (wy - cam.y) * cam.zoom });
  const D = REC_TIMER, u = pxPerDp, h = D.h * u, font = D.font * u, w = (D.pad * 3 + D.disk * 2) * u + D.chars * font * 0.6, e = D.edge * u;
  const c = toS((b.x + b.w / 2) / 16, 0).x, sTop = toS(0, top).y, sBot = toS(0, bottom).y;
  let y = sTop - D.gap * u - h, below = false;
  if (inv) { y = sBot + D.gap * u; below = true; if (y > screen.h - e - h) { y = sTop - D.gap * u - h; below = false; } }   // à l'envers : sous la pile d'abord
  else if (y < e) { y = sBot + D.gap * u; below = true; }                 // pas la place au-dessus : sous la pile
  y = Math.max(e, Math.min(screen.h - e - h, y));
  const x = Math.max(e, Math.min(screen.w - e - w, c - w / 2));
  const a = toS(left, top), z = toS(right, bottom);
  return {
    label, x, y, w, h, font, below,
    disk: { cx: x + (D.pad + D.disk) * u, cy: y + h / 2, r: D.disk * u },
    textX: x + (D.pad * 2 + D.disk * 2) * u, textY: y + h / 2,
    avoid: { x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y },
  };
}
