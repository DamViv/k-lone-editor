// Mise à l'échelle 1280x720 avec letterboxing et safe areas (encoches).
// Fonctions PURES (nombres in, nombres out) : testables sous Node.

import { LOGICAL_W, LOGICAL_H } from "../core/constants.js";

/**
 * Calcule où placer le canvas : le plus grand rectangle 16:9 qui tient dans la fenêtre
 * MOINS les marges de sécurité (encoche, coins arrondis, barre de gestes) ET les colonnes de
 * commandes tactiles (`reserve`) : les boutons ne passent JAMAIS devant le jeu.
 *
 * Deux cas :
 *  - les bandes noires naturelles (écran plus large que 16:9) sont assez larges pour loger les
 *    commandes : le jeu garde sa taille maximale, centré ;
 *  - sinon le jeu RÉTRÉCIT juste ce qu'il faut pour tenir entre la colonne de gauche et celle de droite.
 * @param {number} winW Largeur de la fenêtre (px CSS).
 * @param {number} winH Hauteur de la fenêtre (px CSS).
 * @param {{top:number,right:number,bottom:number,left:number}} insets Safe areas (px CSS).
 * @param {{left:number,right:number}} [reserve] Largeur des colonnes de commandes (px CSS), 0 si masquées.
 * @returns {{scale:number, cssW:number, cssH:number, left:number, top:number}}
 */
export function computeLayout(winW, winH, insets, reserve = { left: 0, right: 0 }) {
  const innerW = Math.max(1, winW - insets.left - insets.right);
  const availH = Math.max(1, winH - insets.top - insets.bottom);
  const fullScale = Math.min(innerW / LOGICAL_W, availH / LOGICAL_H);
  const fullW = LOGICAL_W * fullScale;
  // Les bandes (de chaque côté du jeu centré) logent-elles les commandes ?
  const bar = (innerW - fullW) / 2;
  let scale = fullScale, cssW = fullW;
  let left = insets.left + bar;
  if (bar < reserve.left || bar < reserve.right) {
    const regionW = Math.max(1, innerW - reserve.left - reserve.right);
    scale = Math.min(regionW / LOGICAL_W, availH / LOGICAL_H);
    cssW = LOGICAL_W * scale;
    left = insets.left + reserve.left + (regionW - cssW) / 2;     // centré DANS l'espace libre entre les colonnes
  }
  const cssH = LOGICAL_H * scale;
  return { scale, cssW, cssH, left, top: insets.top + (availH - cssH) / 2, logicalH: LOGICAL_H };
}

/**
 * Géométrie des commandes tactiles (px CSS, = dp sur Android).
 *  edge      : distance au bord de l'écran (zone sûre comprise), au plateau, et entre deux blocs d'une colonne ;
 *  pad       : marge TACTILE à l'intérieur d'un groupe (le toucher y compte encore) ;
 *  gap       : espace entre ◀ et ▶ ;
 *  boutons ◀ ▶ ▲ ⏻ (et la place REC) : `btnRatio` du petit côté de l'écran, bornés entre minBtn et maxBtn ;
 *  stackGapMax : espace maximal entre ▲, REC et ⏻ (colonne de droite posée depuis le bas : ⏻ ne part pas tout en haut d'une tablette) ;
 *  counters  : hauteur du bloc des compteurs (morts + chronomètre ; corps laissés + gravité) ;
 *  robot, robotGap : boutons de corps de la colonne de gauche (deux par rangée) ;
 *  queueIcon, queueGap : icônes de la FILE d'une équipe en ordre imposé (ORDERED), autant par rangée que la colonne en loge.
 */
export const CONTROL_GEOM = Object.freeze({ edge: 8, pad: 6, gap: 12, minBtn: 60, maxBtn: 96, btnRatio: 0.17, stackGapMax: 24, counters: 48, robot: 56, robotGap: 8, queueIcon: 26, queueGap: 4 });

/**
 * Côté des boutons ◀ ▶ ▲ ⏻ (px CSS) : assez grands pour le pouce, jamais énormes.
 * @param {number} winW @param {number} winH
 * @returns {number}
 */
export function controlButtonSize(winW, winH) {
  const g = CONTROL_GEOM;
  return Math.max(g.minBtn, Math.min(g.maxBtn, Math.round(Math.min(winW, winH) * g.btnRatio)));
}

/**
 * Largeur des deux colonnes réservées aux commandes : à gauche ◀ ▶ côte à côte (et au-dessus compteurs et corps), à droite ▲ / REC / ⏻.
 * @param {number} winW @param {number} winH
 * @returns {{btn:number, left:number, right:number}}
 */
export function controlColumns(winW, winH) {
  const g = CONTROL_GEOM, b = controlButtonSize(winW, winH);
  return { btn: b, left: 2 * g.edge + 2 * g.pad + 2 * b + g.gap, right: 2 * g.edge + 2 * g.pad + b };
}

/**
 * LA mise en page de l'écran de jeu, en un seul calcul : le plateau ET chaque élément des deux colonnes. Tout est en px CSS de la fenêtre.
 * Rien ne se chevauche par construction : les colonnes sont des bandes que le plateau n'occupe jamais (il rétrécit, bandes noires,
 * plutôt que de passer dessous), sous la barre du haut.
 *   colonne de gauche, de haut en bas : compteurs (morts, chrono, corps laissés, gravité), boutons de corps, ◀ ▶ (en bas) ;
 *   colonne de droite, posée depuis le bas : ▲ (en bas, même rangée que ◀ ▶), la place réservée REC, ⏻ (espaces plafonnés).
 * Équipe en ORDRE IMPOSÉ : à la place des boutons de corps, la FILE des robots (`queue` icônes, non touchables).
 * RÈGLES DE REPLI : si la colonne de gauche n'a pas la hauteur pour les boutons de corps (ou la file), ils restent dans la barre du haut
 * (`robotsInColumn` / `queueInColumn` faux) ; si elle n'a même pas la hauteur des compteurs, ceux-ci aussi (`countersInColumn` faux).
 * Un « groupe » est la zone qui reçoit les touchers (bouton + marge tactile) ; un « bouton » est ce qui est dessiné.
 * @param {number} winW @param {number} winH
 * @param {{top:number,right:number,bottom:number,left:number}} insets Zones sûres (encoche, coins, barre de gestes).
 * @param {{barH?:number, controls?:boolean, robots?:number, queue?:number}} [opts] barH : hauteur de la barre (0 = pas de barre) ;
 *   controls : commandes affichées ; robots : nombre de corps du niveau (des boutons seulement à partir de 2) ;
 *   queue : nombre de robots de la file (équipe ORDERED ; remplace les boutons de corps).
 * @returns {{board:Object, bar:null|Object, btn:number, groups:null|Object, buttons:null|Object, countersInColumn:boolean, robotsInColumn:boolean}}
 *   groups : left (◀ ▶), jump, rec, die, counters, robots (null si dans la barre) ; buttons : left, right, jump, rec, die, robots[] ;
 *   chaque rectangle : {x, y, w, h}.
 */
export function computeScreenLayout(winW, winH, insets, { barH = 0, controls = false, robots = 0, queue = 0 } = {}) {
  const g = CONTROL_GEOM;
  const cols = controls ? controlColumns(winW, winH) : { btn: 0, left: 0, right: 0 };
  const board = computeLayout(winW, winH, { ...insets, top: insets.top + barH }, { left: cols.left, right: cols.right });
  const out = { board, bar: barH ? { x: 0, y: insets.top, w: winW, h: barH } : null, btn: cols.btn, groups: null, buttons: null, countersInColumn: false, robotsInColumn: false, queueInColumn: false };
  if (!controls) return out;
  const b = cols.btn, gh = b + 2 * g.pad, rowY = winH - insets.bottom - g.edge - gh, colTop = insets.top + barH + g.edge;
  const inner = (r, i, size) => ({ x: r.x + g.pad + i * (size + g.gap), y: r.y + g.pad, w: size, h: size });
  // --- colonne de gauche
  const left = { x: insets.left + g.edge, y: rowY, w: 2 * b + g.gap + 2 * g.pad, h: gh };
  const counters = { x: left.x, y: colTop, w: left.w, h: g.counters };
  out.countersInColumn = counters.y + counters.h + g.edge <= left.y;
  let robotsGroup = null, robotBtns = [], queueGroup = null, queueIcons = [];
  if (out.countersInColumn && queue > 0) {                                    // équipe ORDERED : la file, en petites icônes
    const per = Math.max(1, Math.floor((left.w - 2 * g.pad + g.queueGap) / (g.queueIcon + g.queueGap))), rows = Math.ceil(queue / per);
    const r = { x: left.x, y: counters.y + counters.h + g.edge, w: left.w, h: rows * g.queueIcon + (rows - 1) * g.queueGap + 2 * g.pad };
    if (r.y + r.h + g.edge <= left.y) {
      queueGroup = r; out.queueInColumn = true;
      for (let i = 0; i < queue; i++) queueIcons.push({ x: r.x + g.pad + (i % per) * (g.queueIcon + g.queueGap), y: r.y + g.pad + Math.floor(i / per) * (g.queueIcon + g.queueGap), w: g.queueIcon, h: g.queueIcon });
    }
  } else if (out.countersInColumn && robots >= 2) {
    const rows = Math.ceil(robots / 2), rh = rows * g.robot + (rows - 1) * g.robotGap + 2 * g.pad;
    const r = { x: left.x, y: counters.y + counters.h + g.edge, w: left.w, h: rh };
    if (r.y + r.h + g.edge <= left.y) {
      robotsGroup = r; out.robotsInColumn = true;
      for (let i = 0; i < robots; i++) robotBtns.push({ x: i % 2 ? r.x + r.w - g.pad - g.robot : r.x + g.pad, y: r.y + g.pad + Math.floor(i / 2) * (g.robot + g.robotGap), w: g.robot, h: g.robot });
    }
  }
  // --- colonne de droite, depuis le bas : ▲, REC (réservé), ⏻ ; espaces égaux, plafonnés à stackGapMax
  const jump = { x: winW - insets.right - g.edge - gh, y: rowY, w: gh, h: gh };
  const space = Math.min(g.stackGapMax, Math.max(0, (rowY - colTop - 2 * gh) / 2));
  const rec = { ...jump, y: rowY - space - gh }, die = { ...jump, y: rec.y - space - gh };
  out.groups = { left, jump, rec, die, counters: out.countersInColumn ? counters : null, robots: robotsGroup, queue: queueGroup };
  out.buttons = { left: inner(left, 0, b), right: inner(left, 1, b), jump: inner(jump, 0, b), rec: inner(rec, 0, b), die: inner(die, 0, b), robots: robotBtns, queue: queueIcons };
  return out;
}


/**
 * Taille de la surface de dessin (en pixels réels). Limitée à `dprCap` pour rester fluide
 * sur téléphone milieu de gamme (un écran 3x dessine 2x au maximum).
 * @param {{cssW:number, cssH:number}} layout
 * @param {number} dpr devicePixelRatio
 * @param {number} [dprCap=2]
 * @returns {{width:number, height:number}}
 */
export function backingSize(layout, dpr, dprCap = 2) {
  const d = Math.max(1, Math.min(dpr || 1, dprCap));
  return { width: Math.round(layout.cssW * d), height: Math.round(layout.cssH * d) };
}
