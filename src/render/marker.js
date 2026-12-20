// Géométrie des repères des niveaux à PLUSIEURS ROBOTS (pure, sans dessin) : plaque des carrés de POIDS, CHEVRON du robot
// contrôlé et petit « z » d'un robot en veille. Le rendu (renderer.js) dessine avec ces nombres ; les tests vérifient avec les
// MÊMES nombres qu'aucun repère ne cache un carré de poids, même au milieu d'une pile.
// Le reste du marquage est dans le dessin du robot (robots.js) : yeux OUVERTS (actif) / FERMÉS, deux traits (en veille).
// Toutes les mesures sont en pixels du monde (1 px = 16 unités de simulation).
import { CHASSIS } from "../core/chassis.js";
import { CRUSH_TICKS } from "../core/constants.js";
import { ridersOn } from "../core/load.js";
import { hatGeometry } from "./stations.js";

const S = 1 / 16;

/**
 * Chevron du robot contrôlé (taille, écart au corps) ; « Zzz » du robot en veille : écart au-dessus de la tête, 3 « z » de taille s
 * décalés de (dx, -dy) ; ANIMATION : chaque z monte de zRise px en apparaissant puis s'effaçant, en décalé, période zPeriodMs.
 */
export const MARK = { chevW: 14, chevH: 8, chevGap: 4, zGap: 3, zzz: [{ s: 2.5, dx: 2, dy: 0 }, { s: 3, dx: 6, dy: 5 }, { s: 3.5, dx: 10, dy: 10 }], zRise: 4, zPeriodMs: 2000 };
/** Carrés de poids : côté, écart, hauteur de la plaque sombre. */
export const WEIGHT = { dot: 3, gap: 2, plateH: 5 };

/** Tassement (0 à 1) pendant l'annonce d'écrasement. */
export const crushSquash = (b) => (b.crush ? Math.min(1, b.crush / CRUSH_TICKS) : 0);

/**
 * Rectangle dessiné d'un corps (tassé pendant l'écrasement : 75 % de la hauteur, 112 % de la largeur, pieds fixes).
 * @param {Object} b robot
 * @returns {{x:number,y:number,w:number,h:number}}
 */
export function bodyRect(b) {
  const q = crushSquash(b), h = b.h * S * (1 - 0.25 * q), w = b.w * S * (1 + 0.12 * q);
  return { x: (b.x + b.w / 2) * S - w / 2, y: (b.y + b.h) * S - h, w, h };
}

/**
 * Plaque des carrés de poids d'un robot (sur la poitrine) et position de chaque carré.
 * @param {Object} b robot
 * @returns {{n:number, plate:{x:number,y:number,w:number,h:number}, dots:{x:number,y:number,w:number,h:number}[]}}
 */
export function weightPlate(b) {
  const n = (CHASSIS[b.chassis] || CHASSIS.RUNNER).pushWeight, d = WEIGHT.dot, g = WEIGHT.gap;
  const cx = (b.x + b.w / 2) * S, h = b.h * S * (1 - 0.25 * crushSquash(b)), cy = (b.y + b.h) * S - h * 0.55, bw = n * d + (n - 1) * g;
  const dots = [];
  for (let i = 0; i < n; i++) dots.push({ x: cx - bw / 2 + i * (d + g), y: cy - d / 2, w: d, h: d });
  return { n, plate: { x: cx - bw / 2 - 1, y: cy - WEIGHT.plateH / 2, w: bw + 2, h: WEIGHT.plateH }, dots };
}

const ov = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxOf = (pts) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; };
/** La boîte touche-t-elle le CHAPEAU d'une station (niveaux à stations) ? */
function underHat(level, box) {
  return !!(level && level.stations) && level.stations.some((_, i) => ov(box, hatGeometry(level, i)));
}
/** Ce qui peut occuper un côté : les autres corps (robots vivants, carcasses) et le décor. */
function obstacles(state, b, level) {
  const out = [];
  for (const o of [state.robot, ...(state.others || []), ...(state.carcasses || [])]) if (o && o !== b) out.push(bodyRect(o));
  for (const t of (level && level.terrain) || []) if (!t.hidden) out.push({ x: t.x * S, y: t.y * S, w: t.w * S, h: t.h * S });
  return out;
}
/** La tête de `b` est-elle libre (aucun corps posé dessus) ? */
export const headFree = (state, b) => ridersOn(state, b).length === 0;

/**
 * Chevron du robot contrôlé, du CÔTÉ LIBRE : ▼ au-dessus de la tête si elle est libre ; sinon (pile) sur le flanc, à mi-hauteur :
 * ◀ à droite, ou ▶ à gauche si la droite est occupée (autre corps, mur).
 * @param {Object} state
 * @param {Object} b le robot contrôlé
 * @param {number} [k] agrandissement (1, ou 1 / zoom en vue d'ensemble)
 * @param {Object} [level] pour éviter les murs
 * @returns {{where:"top"|"right"|"left", tri:number[][]}}
 */
export function chevronGeometry(state, b, k = 1, level = null) {
  const r = bodyRect(b), cw = MARK.chevW * k, ch = MARK.chevH * k, g = MARK.chevGap * k;
  if (headFree(state, b)) {
    const cx = r.x + r.w / 2, ty = r.y - g, tri = [[cx - cw / 2, ty - ch], [cx + cw / 2, ty - ch], [cx, ty]];
    if (!underHat(level, boxOf(tri))) return { where: "top", tri };             // sous le CHAPEAU d'une station : sur le flanc, comme dans une pile
  }
  const my = r.y + r.h / 2, rx = r.x + r.w + g, lx = r.x - g;
  const right = [[rx + ch, my - cw / 2], [rx + ch, my + cw / 2], [rx, my]], left = [[lx - ch, my - cw / 2], [lx - ch, my + cw / 2], [lx, my]];
  const busy = (t) => obstacles(state, b, level).some((o) => ov(boxOf(t), o));
  return busy(right) && !busy(left) ? { where: "left", tri: left } : { where: "right", tri: right };
}

/**
 * « Zzz » d'un robot EN VEILLE, au-dessus de sa tête, SEULEMENT si elle est libre (dans une pile, les yeux fermés suffisent) :
 * trois « z » de plus en plus grands qui montent en diagonale. Chaque « z » = 4 points (haut gauche, haut droit, bas gauche, bas droit).
 * Côté LIBRE : vers la droite, ou en miroir vers la gauche si la droite touche un mur ou un autre corps. Aucune animation.
 * Renvoie null si la tête n'est pas libre.
 * @param {Object} state
 * @param {Object} b robot en veille
 * @param {number} [k]
 * @param {Object} [level] pour éviter les murs
 * @returns {number[][][]|null}
 */
export function sleepZ(state, b, k = 1, level = null) {
  if (!headFree(state, b)) return null;
  const r = bodyRect(b), x0 = r.x + r.w / 2, y0 = r.y - MARK.zGap * k;
  const build = (dir) => MARK.zzz.map(({ s, dx, dy }) => { const z = s * k, x = dir > 0 ? x0 + dx * k : x0 - dx * k - z, y = y0 - dy * k - z; return [[x, y], [x + z, y], [x, y + z], [x + z, y + z]]; });
  const right = build(1), left = build(-1);
  if (underHat(level, zEnvelope(right, k)) && underHat(level, zEnvelope(left, k))) return null;   // tête sous un CHAPEAU : les yeux fermés suffisent
  const busy = (zs) => { const bx = zEnvelope(zs, k); return underHat(level, bx) || obstacles(state, b, level).some((o) => ov(bx, o)); };
  return busy(right) && !busy(left) ? left : right;
}

/**
 * Ordre de tracé d'un « z » (4 points de sleepZ). Dans le monde RETOURNÉ (niveau à l'envers, dessiné sous scale(1, -1)), le haut et
 * le bas du « z » sont échangés pour qu'il se LISE à l'endroit à l'écran (19/12/2026) ; sa place et sa montée (loin de la tête) ne
 * changent pas.
 * @param {number[][]} z [haut gauche, haut droit, bas gauche, bas droit]
 * @param {boolean} [flipped]
 * @returns {number[][]}
 */
export function zStroke(z, flipped = false) { return flipped ? [z[2], z[3], z[0], z[1]] : z; }

/**
 * Place occupée par les « Zzz » pendant TOUTE l'animation (positions de repos étendues de la montée) : c'est elle qui ne doit rien cacher.
 * @param {number[][][]} zs résultat de sleepZ
 * @param {number} [k]
 * @returns {{x:number,y:number,w:number,h:number}}
 */
export function zEnvelope(zs, k = 1) {
  const bx = boxOf(zs.flat()), rise = MARK.zRise * k;
  return { x: bx.x, y: bx.y - rise, w: bx.w, h: bx.h + rise };
}

/**
 * Animation du z n° i d'un robot en veille à l'instant `now` (ms, rendu seulement) : montée (0 à zRise px, à multiplier par k) et
 * opacité (apparition, palier, effacement). Les trois z sont décalés d'un tiers de période ; chaque robot a son propre décalage (id).
 * @param {number} now
 * @param {number} i 0, 1 ou 2
 * @param {number} [id]
 * @returns {{rise:number, alpha:number}}
 */
export function zAnim(now, i, id = 0) {
  const t = (((now / MARK.zPeriodMs - i / 3 + id * 0.37) % 1) + 1) % 1;
  const alpha = t < 0.2 ? t / 0.2 : t > 0.65 ? Math.max(0, (1 - t) / 0.35) : 1;
  return { rise: t * MARK.zRise, alpha };
}

/** Rectangle englobant d'une liste de points (tests et rendu). */
export const pointsBox = boxOf;

/**
 * BOUCLES : flèche EN BOUCLE (fixe, aucune animation) au-dessus de la tête d'un robot rejoué. Cercle ouvert sur la droite et pointe
 * de flèche au bout : une silhouette distincte du chevron (robot contrôlé) et des « Zzz » (robot en veille).
 * @param {Object} b robot rejoué
 * @param {number} [k] échelle (vue d'ensemble : 1 / zoom)
 * @returns {{cx:number, cy:number, r:number, a0:number, a1:number, head:number[][], box:{x:number,y:number,w:number,h:number}}}
 */
export function loopMark(b, k = 1) {
  const r = 4.5 * k, rb = bodyRect(b), cx = rb.x + rb.w / 2, cy = rb.y - MARK.zGap * k - r - 1.5 * k;
  const a0 = 0.35 * Math.PI, a1 = 1.85 * Math.PI, ex = cx + r * Math.cos(a1), ey = cy + r * Math.sin(a1);
  const tx = -Math.sin(a1), ty = Math.cos(a1), nx = Math.cos(a1), ny = Math.sin(a1), L = 3.2 * k;      // tangente (sens de parcours) et normale
  const head = [[ex + tx * L, ey + ty * L], [ex + nx * L * 0.8, ey + ny * L * 0.8], [ex - nx * L * 0.8, ey - ny * L * 0.8]];
  return { cx, cy, r, a0, a1, head, box: { x: cx - r - 2 * k, y: cy - r - 2 * k, w: 2 * r + 4 * k, h: 2 * r + 4 * k } };
}

/**
 * BOUCLES : les deux BORNES au sol aux bouts du trajet d'un robot rejoué (bas-centre du robot au premier et au dernier point).
 * @param {Object} b robot rejoué (champ loop)
 * @returns {{x:number, y:number}[]} deux points (px du monde) ; vide si le robot n'est pas rejoué
 */
export function loopEnds(b) {
  if (!b.loop) return [];
  const p = b.loop.p, n = p.length;
  return [[p[0], p[1]], [p[n - 2], p[n - 1]]].map(([x, y]) => ({ x: (x + b.w / 2) * S, y: (y + b.h) * S }));
}
