// FIL : géométrie du DESSIN (lecture seule de l'état ; aucun canvas ici, donc testable). Le dessin lui-même est dans renderer.js.
//
// Lisible sans la couleur seule (docs/ETUDE-FIL.md §7) :
//  - le fil PEND sous 80 % de Lmax (courbe), il est DROIT au-delà (le second trait « doublé » au-delà de 95 % a été retiré le
//    16/12/2026 à la demande de l'utilisateur : inutile) ;
//  - un robot SUSPENDU a un CROCHET au point d'attache ;
//  - la BOBINE de la station montre la longueur restante par son nombre de tours (5 à vide, 0 au bout du fil) ;
// Les PIQUETS de la carte de portée ont été retirés le 16/12/2026 (jugés inutiles et trompeurs par l'utilisateur) ; la carte de
// portée reste dans le moteur (core/tether.js, reachMap), sans dessin.
//  - CARCASSE RETENUE (17/12/2026) : son fil est GRIS, en TIRETS, plus fin, sans perles, avec un petit point là où il entre dans la
//    carcasse (heldRopeViews) : distinct du fil d'un robot vivant (ambre, continu, perles) par la forme et pas seulement la
//    couleur. Il part du bord de la bobine comme le fil vivant et s'estompe EXACTEMENT comme la carcasse (même formule).
//    Fil de TOUTE carcasse (complément du 17/12/2026) : une carcasse posée a un fil gris DÉTENDU qui PEND (même courbe que le fil
//    vivant, posée sur les blocs, sans perles), tendu et droit au bout du fil.

import { ropePath, ropeRoute, tetherLength, stationTether } from "../core/tether.js";

const S = 1 / 16;

/** Réglages du dessin du fil (px du monde). */
export const ROPE = Object.freeze({
  slackPct: 80,                         // pend / droit
  sagMax: 28, sagK: 0.35,               // flèche de la courbure : sagK × mou (px), au plus sagMax
  bead: 14,                             // perles le long du fil (forme distincte des câbles des plaques)
  spoolTurns: 5, spoolR: 7,             // bobine de la station
  capSlope: 0.5, capMargin: 4, capFar: 1, capDeep: 4, // fil qui pend : limite à côté d'un bloc (voir sagCurve)
  cornerD: 16, cornerK: 4,              // fil qui pend : la flèche unique ignore peu à peu les limites à moins de 16 px d'un coin de bloc
  deadDash: Object.freeze([5, 4]), deadWidth: 1.25, deadDot: 2.2, // fil d'une CARCASSE RETENUE : tirets, plus fin, point au bout
  fadeTicks: 30,                        // même estompage que le dessin de la carcasse (renderer.js, drawCarcasses)
});

/**
 * Aspect du fil selon sa tension : "SLACK" (pend), "STRAIGHT" (droit), "HUNG" (robot suspendu ou qui se balance).
 * @param {number} L longueur (1/16 px)
 * @param {number} Lmax
 * @param {boolean} [hung]
 * @returns {"SLACK"|"STRAIGHT"|"HUNG"}
 */
export function ropeLook(L, Lmax, hung = false) {
  if (hung) return "HUNG";
  if (L * 100 < Lmax * ROPE.slackPct) return "SLACK";
  return "STRAIGHT";
}

/**
 * Nombre de tours visibles sur la bobine : 5 quand le fil est enroulé, 0 au bout du fil.
 * @param {number} L
 * @param {number} Lmax
 * @returns {number}
 */
export function spoolTurns(L, Lmax) {
  const left = Math.max(0, Math.min(1, 1 - L / Lmax));
  return Math.max(0, Math.ceil(left * ROPE.spoolTurns - 1e-9));
}

/**
 * Fil d'un robot vivant, prêt à dessiner (px du monde) : points du chemin tendu (BOBINE -> coins -> robot), aspect, flèche de
 * courbure (px, 0 si droit), courbe échantillonnée quand il pend, proportion utilisée. null : pas de fil.
 * Le moteur accroche le fil au centre du point d'apparition ; le DESSIN part de la bobine de la station : chemin tendu calculé
 * DEPUIS LE CENTRE DE LA BOBINE (même fonction pure que le moteur), puis départ sur son bord, du côté du point suivant. Ainsi le
 * trait est continu quand le fil s'enroule ou se libère d'un coin (le coin est alors aligné avec le centre de la bobine), et il ne
 * traverse jamais le décor. La longueur, l'aspect et le ralentissement restent ceux du moteur.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} b robot vivant, ou carcasse retenue (champ `tie`)
 * PORTAIL = RELAIS (22/12/2026) : `gaps` liste les indices k de `pts` où le trait est LEVÉ entre pts[k-1] et pts[k] (le fil
 * s'arrête au centre du portail d'entrée et repart du centre du portail de sortie) ; un fil qui passe par un portail est dessiné
 * tendu (sans flèche).
 * @returns {{pts:{x:number,y:number}[], gaps:number[], look:string, sag:number, ratio:number, L:number}|null}
 */
export function ropeView(state, level, b) {
  const route = ropeRoute(state, level, b);                 // fil RÉEL du moteur (V2a : coins enroulés compris)
  if (!route) return null;
  const len = route.len, mid = route.path.slice(1);          // coins enroulés…, centre du robot
  const Lmax = tetherLength(state, level, b), look = ropeLook(len, Lmax, !!(b.hung || b.swing));   // V2b : fil tendu pendant le balancement aussi
  const slack = Math.max(0, (Lmax * ROPE.slackPct) / 100 - len) * S;
  const g = spoolGeometry(level, b.tie !== undefined ? b.tie : state.stations.findIndex((s) => s.robot === b.id));   // carcasse retenue : sa station
  // dessin : de la bobine au PREMIER point du fil réel (plus court chemin, souvent droit), puis les coins enroulés et le robot
  const head = ropePath(level, { x: Math.round(g.x * 16), y: Math.round(g.y * 16) }, mid[0]).path, seen = head.concat(mid.slice(1));
  const pts = seen.map((p) => ({ x: p.x * S, y: p.y * S }));
  pts[0] = spoolExit(g, pts[1]);
  const shift = head.length - 2, gaps = route.jumps.map((k) => k + shift + 1);   // indices dans `pts` (le début est redessiné depuis la bobine)
  // flèche au plus le quart de la longueur dessinée : un fil court (robot près de sa station) ne plonge pas
  const sag = look === "SLACK" && !gaps.length ? Math.min(ROPE.sagMax, slack * ROPE.sagK, polyLength(pts) / 4) : 0;
  return { pts, gaps, look, sag, ratio: len / Lmax, L: len, curve: sag > 0 ? sagCurve(pts, sag, level.tether.rects) : null };
}

/**
 * Morceaux dessinables d'un fil : `pts` coupé aux sauts de portail (`gaps`).
 * @param {{x:number,y:number}[]} pts
 * @param {number[]} [gaps]
 * @returns {{x:number,y:number}[][]}
 */
export function ropePieces(pts, gaps = []) {
  const out = [];
  let from = 0;
  for (const k of gaps) { out.push(pts.slice(from, k)); from = k; }
  out.push(pts.slice(from));
  return out.filter((p) => p.length);
}

/** Longueur d'une polyligne (px). */
function polyLength(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return d;
}

/**
 * Courbe d'un fil qui PEND (px) : la polyligne tendue (bobine, coins, robot) échantillonnée tous les 4 px depuis le début de chaque tronçon, chaque point abaissé de
 * f × w(s), s = position le long du fil :
 *  - w(s) = 4u(1 − u) (u = s / longueur), puis AFFAISSEMENT PAR TRONÇON : près de chaque coin, w est multiplié par 1 − g × φ,
 *    φ = (1 − x²)², x = distance au coin / longueur du tronçon de ce côté ; g = hauteur du coin au-dessus de la corde de ses deux
 *    voisins / flèche du fil (au plus 1) : 0 quand le coin est aligné (il vient de s'enrouler ou va se libérer),
 *    1 quand il soulève le fil d'au moins la flèche ; une hauteur en px ne varie pas plus vite que le robot. Le fil repose sur le coin et
 *    chaque tronçon pend entre ses deux points d'attache, sans à-coup quand un coin s'ajoute ou se libère ;
 *  - le fil n'entre JAMAIS dans un bloc : la flèche f (une seule) est la plus grande qui laisse chaque point au-dessus de la
 *    limite du bloc situé sous lui : son dessus (0,5 px au-dessus), qui remonte en pente à côté du bloc (ROPE.capSlope = 0,5 px par px
 *    jusqu'à ROPE.capMargin px du bord, puis vite : entre deux points distants de 4 px, le trait ne peut pas couper le coin), et
 *    qui ne compte plus pour un point plus bas que le dessus de plus de ROPE.capMargin px (fil qui longe un flanc). La flèche unique f ne compte la limite d'un point qu'en partie
 *    s'il est à moins de ROPE.cornerD px d'un coin du dessus d'un bloc ; chaque point reste en plus sous SA limite (le fil se
 *    drape sur le coin, point par point). Toutes ces limites varient CONTINÛMENT avec la position : le dessin ne saute pas
 *    quand un point arrive près d'un bloc ou qu'un coin s'enroule (avant le 16/12/2026 : bande fixe, saut jusqu'à 23 px).
 *  - Sans coin, au-dessus d'un sol plat (essai-fil-01), le dessin est celui d'avant.
 * @param {{x:number,y:number}[]} pts
 * @param {number} sag flèche voulue au milieu (px)
 * @param {{x:number,y:number,w:number,h:number}[]} rects décor fixe solide (1/16 px)
 * @returns {{x:number,y:number}[]}
 */
export function sagCurve(pts, sag, rects) {
  const total = polyLength(pts) || 1, n = pts.length, seg = [], at = [0];
  for (let i = 1; i < n; i++) { seg.push(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)); at.push(at[i - 1] + seg[i - 1]); }
  const pins = [];                                          // coins : poids g selon l'angle (continu, 0 si aligné)
  for (let k = 1; k < n - 1; k++) {
    const ax = pts[k].x - pts[k - 1].x, ay = pts[k].y - pts[k - 1].y;
    // hauteur du coin au-dessus de la corde (voisin gauche -> voisin droit), comparée à la flèche du fil entier
    const cx = pts[k + 1].x - pts[k - 1].x, cy = pts[k + 1].y - pts[k - 1].y, h = Math.abs(ax * cy - ay * cx) / (Math.hypot(cx, cy) || 1);
    const g = sag <= 1e-9 ? 1 : Math.min(1, h / sag);
    if (g > 0) pins.push({ s: at[k], g, left: seg[k - 1] || 1, right: seg[k] || 1 });
  }
  const base = [{ x: pts[0].x, y: pts[0].y, w: 0 }];
  for (let i = 1; i < n; i++) {
    // points tous les 4 px DEPUIS LE DÉBUT du tronçon, plus son bout : quand le tronçon s'allonge, les points ne glissent pas
    const a = pts[i - 1], c = pts[i], d = seg[i - 1] || 1, fs = [];
    for (let q = 4; q < d - 1e-6; q += 4) fs.push(q / d);
    fs.push(1);
    for (const f of fs) {
      const s = at[i - 1] + d * f, u = s / total;
      let w = 4 * u * (1 - u);
      for (const p of pins) { const d = s - p.s, x = d < 0 ? -d / p.left : d / p.right; if (x < 1) w *= 1 - p.g * (1 - x * x) * (1 - x * x); }
      base.push({ x: a.x + (c.x - a.x) * f, y: a.y + (c.y - a.y) * f, w });
    }
  }
  // place sous chaque point (px) : la plus petite limite des blocs ; et flèche UNIQUE f, qui ne compte pas les limites tout près
  // d'un coin de bloc (là, le fil se drape point par point : une seule limite n'aplatit plus tout le fil)
  let f = sag;
  for (const p of base) {
    p.cap = Infinity;
    for (const r of rects) {
      const l = r.x * S, rr = (r.x + r.w) * S, top = r.y * S, bot = (r.y + r.h) * S;
      const out = p.x < l ? l - p.x : p.x > rr ? p.x - rr : 0;
      if (out === 0 && p.y > bot) continue;                // sous le bloc : il s'en éloigne en descendant
      const below = Math.max(0, p.y - top);                // plus bas que le dessus (à côté du bloc)
      const room = Math.max(0, top - 0.5 - p.y + ROPE.capSlope * out + ROPE.capFar * Math.max(0, out - ROPE.capMargin) + ROPE.capDeep * Math.max(0, below - ROPE.capMargin));
      p.cap = Math.min(p.cap, room);
      const near = Math.min(Math.hypot(p.x - l, p.y - top), Math.hypot(p.x - rr, p.y - top));   // coin du dessus le plus proche
      if (p.w > 1e-9) f = Math.min(f, (room + ROPE.cornerK * Math.max(0, ROPE.cornerD - near)) / p.w);
    }
  }
  return base.map((p) => ({ x: p.x, y: p.y + Math.min(f * p.w, p.cap) }));
}

/**
 * Point où le fil quitte la bobine (px) : sur son bord, du côté du point visé.
 * @param {{x:number,y:number,r:number}} g bobine
 * @param {{x:number,y:number}} toward
 * @returns {{x:number,y:number}}
 */
export function spoolExit(g, toward) {
  const dx = toward.x - g.x, dy = toward.y - g.y, d = Math.hypot(dx, dy);
  return d < 1e-9 ? { x: g.x, y: g.y - g.r } : { x: g.x + (dx / d) * g.r, y: g.y + (dy / d) * g.r };
}

/**
 * Positions des perles le long d'une polyligne (px), tous les `step` px.
 * @param {{x:number,y:number}[]} pts
 * @param {number} [step]
 * @returns {{x:number,y:number}[]}
 */
export function beads(pts, step = ROPE.bead) {
  const out = [];
  let carry = step / 2;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], d = Math.hypot(b.x - a.x, b.y - a.y);
    for (let t = carry; t < d; t += step) out.push({ x: a.x + ((b.x - a.x) * t) / d, y: a.y + ((b.y - a.y) * t) / d });
    carry = (carry - d) % step; if (carry < 0) carry += step;
  }
  return out;
}

/**
 * Géométrie du CROCHET d'un robot suspendu (px) : posé là où le fil entre dans la silhouette du robot (bord du rectangle, sur la
 * droite qui va du centre vers le point précédent du fil) ; tige de 6 px et J de rayon 4. Il ne gêne pas le chevron au-dessus de la tête
 * sauf si le fil arrive par le haut.
 * @param {Object} b robot
 * @param {{x:number,y:number}} toward point précédent du fil (px)
 * @returns {{x:number, top:number, bottom:number, r:number}}
 */
export function hookGeometry(b, toward) {
  const { x, y } = entryPoint(b, toward);
  return { x, top: y - 6, bottom: y + 4, r: 4 };
}

/**
 * Point où le fil ENTRE dans la silhouette d'un corps (px) : bord de son rectangle, sur la droite qui va du centre vers `toward`.
 * @param {{x:number,y:number,w:number,h:number}} b
 * @param {{x:number,y:number}} toward point précédent du fil (px)
 * @returns {{x:number,y:number}}
 */
export function entryPoint(b, toward) {
  const cx = (b.x + b.w / 2) * S, cy = (b.y + b.h / 2) * S, hw = (b.w * S) / 2, hh = (b.h * S) / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity, 1);
  return { x: cx + dx * t, y: cy + dy * t };
}

/**
 * Fils des CARCASSES qui ont un fil (champ `tie` : toute carcasse d'un niveau à fil), prêts à dessiner (px), dans l'ordre des
 * carcasses : ligne bobine → coins → bord de la carcasse (`end`, où le petit point est dessiné) ; quand le fil est détendu, la ligne
 * est la COURBE qui pend (`slack` vrai) ; opacité `alpha` (1, puis la même que la carcasse pendant son fondu : le fil disparaît avec
 * elle, au même tick). Aucune entrée pour une carcasse sans fil.
 * @param {Object} state
 * @param {Object} level
 * `gaps` : sauts de portail (trait levé, voir ropeView).
 * @returns {{id:number, pts:{x:number,y:number}[], gaps:number[], end:{x:number,y:number}, alpha:number, slack:boolean}[]}
 */
export function heldRopeViews(state, level) {
  const out = [];
  for (const c of state.carcasses) {
    if (c.tie === undefined) continue;
    const v = ropeView(state, level, c);
    if (!v) continue;
    // la courbe est échantillonnée tous les 4 px : ses derniers points sont DANS la carcasse ; on les retire, et le trait finit
    // là où il entre dans sa silhouette
    const line = v.curve || v.pts, l = c.x * S, t = c.y * S, rr = l + c.w * S, b = t + c.h * S;
    let k = line.length - 2;
    while (k > 0 && line[k].x >= l && line[k].x <= rr && line[k].y >= t && line[k].y <= b) k--;
    const end = entryPoint(c, line[k]), pts = line.slice(0, k + 1).concat([end]);
    const alpha = c.phase === "DISSOLVING" ? Math.max(0.12, Math.min(1, Math.max(0, c.phaseEndTick - state.tick) / ROPE.fadeTicks)) : 1;
    out.push({ id: c.id, pts, gaps: v.curve ? [] : v.gaps, end, alpha, slack: !!v.curve });
  }
  return out;
}

/**
 * Bobine de la station n°i (px) : à gauche du portique, posée au sol.
 * @param {Object} level
 * @param {number} i
 * @returns {{x:number,y:number,r:number}}
 */
export function spoolGeometry(level, i) {
  const sp = level.stations[i].spawn;
  return { x: sp.x * S - 14, y: sp.y * S + 40 - ROPE.spoolR - 1, r: ROPE.spoolR };
}

/** FIL : phrase d'aide affichée au début d'un niveau à fil (app.js). */
export const TETHER_INTRO = "Fil : chaque robot reste relié à sa station";
/** Fil par station : phrase d'aide quand certaines stations n'ont pas de fil (seules celles à bobine en ont un). */
export const TETHER_INTRO_MIXED = "Fil : un robot d'une station à bobine reste relié à elle ; les autres sont libres";
/**
 * Phrase d'aide du début d'un niveau à fil : toutes les stations ont un fil, ou seulement certaines.
 * @param {Object} level
 * @returns {string}
 */
export const tetherIntro = (level) => (level.stations.every((s, i) => stationTether(level, i) !== null) ? TETHER_INTRO : TETHER_INTRO_MIXED);
