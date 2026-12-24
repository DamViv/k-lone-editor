// FIL (V1 + V2a, docs/ETUDE-FIL.md) : chaque robot d'un niveau à `tether` est relié à SA station par un fil de longueur fixe.
//
// Choix d'architecture :
//  - Le fil est le PLUS COURT CHEMIN TENDU (géodésique) de la station au centre du robot, autour des coins du décor FIXE
//    (`terrain`) : portes, plateformes friables, robots et corps sont ignorés (il passe sous les portes, il ignore les corps).
//    Le décor fixe ne bouge jamais : les coins et leur graphe de visibilité sont calculés UNE fois au chargement (loader.js).
//  - V2a (16/12/2026, demande de l'utilisateur : « le fil s'emmêle vraiment autour d'un bloc et il faut repasser dans l'autre
//    sens pour le dérouler ») : le fil se SOUVIENT des coins autour desquels il s'est enroulé (champ `wrap` du robot :
//    [[index du coin, sens], ...], absent quand il est vide). Le fil réel = accroche → coins enroulés → robot ; sa longueur est la
//    somme des tronçons. Un coin s'ENROULE quand le dernier tronçon, en tournant, le balaie (le tronçon direct serait bloqué) ;
//    il se DÉROULE quand le fil repart dans l'autre sens autour de lui. Passer sous un bloc puis revenir par-dessus garde donc le
//    fil autour du bloc (plus long), au lieu de le faire sauter de l'autre côté comme le plus court chemin de V1.
//  - Le plus court chemin (V1) ne sert plus qu'à la carte de portée (`reachMap`) et au dessin jusqu'au premier coin.
//  - Champs d'état : `hung: true` sur un robot SUSPENDU, `wrap` sur un fil enroulé (absents sinon) : hashes inchangés sans fil.
//  - Pendant un tick, les longueurs se calculent depuis la position du DÉBUT du tick (mémoire passagère `tickStart`, hors
//    état : jamais clonée ni hachée) ; à la fin du tick, `wrap` est mis à jour pour la position d'arrivée (tetherEndTick).
//  - Tout est ENTIER (1/16 px) : racine carrée entière exacte sans Math.sqrt, égalités départagées par l'index des coins.
//
// Règles :
//  - un mouvement qui RACCOURCIT (ou garde) le fil est toujours permis (longueur du fil RÉEL, coins enroulés compris) ;
//  - au sol, la MARCHE qui rallonge ralentit entre 80 % et 100 % de Lmax (plancher 1/4 de la vitesse, atteint vers 95 %), puis bloque ;
//  - partout ailleurs (saut, chute, poussée, portage) : ARRÊT NET au dernier sous-pixel qui tient, axe par axe, comme un mur ;
//  - une CHUTE arrêtée par le fil sans appui = robot SUSPENDU pour toujours (seul ⏻ le libère, robot.js).
//  - CARCASSE RETENUE (17/12/2026, décision de l'utilisateur après essai sur téléphone) : un robot FIGÉ ou qui se BALANCE au bout
//    de son fil laisse, quelle que soit la cause de sa mort, une carcasse qui RESTE au bout de ce fil (tieCarcass) : champs `tie`
//    (index de la station), `wrap` (coins enroulés), `hung` (figée) ou `swing` + `vx` (elle finit son arc, swing.js), sur cette
//    carcasse seulement. Elle ne tombe plus ; elle n'est ni poussée, ni portée, ni nettoyée ; elle ne disparaît que par le quota,
//    une purge, le recyclage d'une station ou le redémarrage. Son fil est mis à jour comme celui d'un robot vivant.
//  - FIL DE TOUTE CARCASSE (17/12/2026, complément de l'utilisateur) : dans un niveau à fil, TOUTE carcasse garde le fil de sa
//    station (`tie`, `wrap`), même tuée au sol. Règle MÉCANIQUE, la même que pour un robot : poussée ou portée, elle s'arrête au
//    bout de son fil comme contre un mur, axe par axe (tetherDx / tetherDy, arrêt net) ; une chute arrêtée par le fil sans appui
//    devient un balancement (`swing`), puis elle est figée (`hung`) : elle est alors RETENUE (règles ci-dessus).
//  - PORTAIL = RELAIS DU FIL (22/12/2026, décision de l'utilisateur, docs/ETUDE-FIL.md §1 point 4) : un corps à fil qui traverse
//    un portail ne coupe pas son fil. Le fil va de la station au CENTRE de la pastille d'entrée, puis repart du CENTRE de la
//    pastille de sortie jusqu'au corps ; sa longueur est la SOMME des tronçons (le saut entrée → sortie compte 0). Le relais est
//    une entrée de `wrap` à TROIS nombres [pastille d'entrée, pastille de sortie, 0] (un coin en a deux : [coin, sens ±1]).
//    Repasser en sens inverse par la même paire (retour, ou renvoi d'une arrivée bloquée) retire le relais. Un portail dont
//    l'arrivée laisserait le fil trop long ne s'ouvre pas (relayFits, gates.js).

import { TETHER_SLOW_PCT, TETHER_FLOOR_DIV, ROBOT_W, ROBOT_H } from "./constants.js";

/** Longueur « infinie » (aucun chemin) : entier, jamais stocké. */
export const TETHER_NONE = Number.MAX_SAFE_INTEGER;

/**
 * Racine carrée entière exacte (plancher), sans Math.sqrt : doublement puis Newton entier.
 * @param {number} n Entier >= 0 (< 2^53).
 * @returns {number}
 */
export function isqrt(n) {
  if (n < 2) return n;
  let x = 1;
  while (x * x <= n) x *= 2;                     // x > racine
  for (;;) {
    const y = Math.floor((x + Math.floor(n / x)) / 2);
    if (y >= x) return x;
    x = y;
  }
}

/** Distance entière entre deux points (1/16 px). */
const dist = (a, b) => isqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
const cross = (o, a, bx, by) => (a.x - o.x) * (by - o.y) - (a.y - o.y) * (bx - o.x);
const inside = (rects, x, y) => rects.some((r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h);

/**
 * Le segment a-b traverse-t-il l'INTÉRIEUR d'un rectangle ? (axes séparateurs ; frôler un bord ou un coin est permis)
 * @param {{x:number,y:number,w:number,h:number}[]} rects
 * @param {{x:number,y:number}} a
 * @param {{x:number,y:number}} b
 * @returns {boolean}
 */
export function segBlocked(rects, a, b) {
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x), minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
  for (const r of rects) {
    if (maxX <= r.x || minX >= r.x + r.w || maxY <= r.y || minY >= r.y + r.h) continue;
    let pos = false, neg = false;
    for (const [x, y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) {
      const c = cross(a, b, x, y);
      if (c > 0) pos = true; else if (c < 0) neg = true;
    }
    if (pos && neg) return true;
  }
  return false;
}

/**
 * Prépare le fil d'un niveau (appelé UNE fois par le chargeur) : coins CONVEXES de l'union des rectangles du décor fixe
 * (un seul des 4 quadrants autour du coin est plein) et graphe de visibilité entre eux, longueurs entières.
 * @param {{x:number,y:number,w:number,h:number}[]} terrain Décor fixe (1/16 px).
 * @param {number} length Lmax (1/16 px).
 * @returns {{length:number, rects:Object[], corners:{x:number,y:number}[], vis:number[][][]}}
 */
export function buildTether(terrain, length) {
  const corners = [], seen = new Set();
  for (const r of terrain) for (const [x, y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) {
    const k = x + "," + y;
    if (seen.has(k)) continue;
    seen.add(k);
    const n = [[-1, -1], [1, -1], [-1, 1], [1, 1]].filter(([dx, dy]) => inside(terrain, x + dx, y + dy)).length;
    if (n === 1) corners.push({ x, y });
  }
  const vis = corners.map(() => []);
  for (let i = 0; i < corners.length; i++) for (let j = i + 1; j < corners.length; j++) {
    if (segBlocked(terrain, corners[i], corners[j])) continue;
    const d = dist(corners[i], corners[j]);
    vis[i].push([j, d]); vis[j].push([i, d]);
  }
  return { length, rects: terrain, corners, vis };
}

/**
 * Plus court chemin tendu de A à P (Dijkstra sur les coins, entiers ; égalités départagées par l'index).
 * @param {Object} level Niveau chargé (avec `tether`).
 * @param {{x:number,y:number}} A
 * @param {{x:number,y:number}} P
 * @returns {{len:number, path:{x:number,y:number}[]}} len = TETHER_NONE s'il n'y a aucun chemin.
 */
export function ropePath(level, A, P) {
  const rects = level.tether.rects, C = level.tether.corners;
  if (!segBlocked(rects, A, P)) return { len: dist(A, P), path: [A, P] };
  const n = C.length, d = new Array(n).fill(TETHER_NONE), prev = new Array(n).fill(-1), done = new Array(n).fill(false);
  for (let i = 0; i < n; i++) if (!segBlocked(rects, A, C[i])) d[i] = dist(A, C[i]);
  const toP = C.map((c) => (segBlocked(rects, c, P) ? -1 : dist(c, P)));
  let best = TETHER_NONE, last = -1;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && d[i] < TETHER_NONE && (u < 0 || d[i] < d[u])) u = i;
    if (u < 0 || d[u] >= best) break;
    done[u] = true;
    if (toP[u] >= 0 && d[u] + toP[u] < best) { best = d[u] + toP[u]; last = u; }
    for (const [v, w] of level.tether.vis[u]) if (d[u] + w < d[v]) { d[v] = d[u] + w; prev[v] = u; }
  }
  const path = [P];
  for (let u = last; u >= 0; u = prev[u]) path.push(C[u]);
  path.push(A);
  return { len: best, path: path.reverse() };
}

/**
 * Point d'accroche du fil d'un robot : centre d'un robot de référence posé sur le point d'apparition de SA station.
 * @param {Object} state
 * @param {Object} level
 * @param {{id:number}} body
 * @returns {{x:number,y:number}|null} null : pas de fil (niveau sans `tether`, ou robot sans station)
 */
export function anchorOf(state, level, body) {
  if (!level.tether || !state.stations) return null;
  const i = stationIndexOf(state, body);
  if (i < 0 || stationTether(level, i) === null) return null;            // FIL PAR STATION : station sans fil = corps libre
  const sp = level.stations[i].spawn;
  return { x: sp.x + ROBOT_W / 2, y: sp.y + ROBOT_H / 2 };
}

/**
 * FIL PAR STATION (docs/ETUDE-FIL-PAR-STATION.md) : longueur du fil de la station n°i (1/16 px), null : station SANS fil.
 * Le champ `tether` de la station (rangé par le chargeur) déroge à la longueur du niveau ; absent : celle du niveau.
 * @param {Object} level
 * @param {number} i
 * @returns {number|null}
 */
export function stationTether(level, i) {
  if (!level.tether) return null;
  const s = level.stations[i];
  return s && s.tether !== undefined ? s.tether : level.tether.length;
}

/** Station d'un corps : celle de son robot vivant, ou `tie` d'une carcasse retenue (-1 : aucune). */
const stationIndexOf = (state, body) => (body.tie !== undefined ? body.tie : state.stations ? state.stations.findIndex((s) => s.robot === body.id) : -1);

/**
 * Longueur du fil d'un corps (1/16 px), null : corps libre (pas de station, ou station sans fil).
 * @param {Object} state
 * @param {Object} level
 * @param {Object} body
 * @returns {number|null}
 */
export function tetherLength(state, level, body) {
  if (!level.tether || !state.stations) return null;
  const i = stationIndexOf(state, body);
  return i < 0 ? null : stationTether(level, i);
}

/** Centre du corps placé en (x, y). */
const centerAt = (b, x, y) => ({ x: x + b.w / 2, y: y + b.h / 2 });
const sgn = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);

/**
 * Coin c BALAYÉ par le tronçon q→a qui tourne jusqu'à q→b : dans le triangle (q, a, b), strictement, OU posé sur le tronçon de
 * départ q→a (le fil le frôlait au tick précédent : frôler est permis, le dépasser l'enroule).
 */
function inTri(q, a, b, c) {
  const s = sgn(cross(q, a, b.x, b.y)), e = sgn(cross(q, a, c.x, c.y));
  if (s === 0 || sgn(cross(a, b, c.x, c.y)) !== s || sgn(cross(b, q, c.x, c.y)) !== s) return false;
  if (e === s) return true;
  // sur la droite q→a : seulement ENTRE q et a
  return e === 0 && (c.x - q.x) * (a.x - q.x) + (c.y - q.y) * (a.y - q.y) > 0 && dist(q, c) <= dist(q, a);
}

/**
 * V2a : met à jour les coins enroulés quand le centre du robot va (en ligne droite) de P0 à P1. Fonction PURE, entiers.
 * 1) DÉROULER : le dernier coin est retiré tant que le fil tourne autour de lui dans le sens INVERSE de son enroulement ;
 * 2) ENROULER : tant que le tronçon (dernier coin → P1) traverse le décor, le PREMIER coin balayé par ce tronçon (dans le
 *    triangle dernier coin, P0, P1 ; à égalité d'angle, le plus proche) est ajouté avec son sens. Au plus 8 coins par appel.
 * Inégalités strictes : un robot aligné avec le coin ne le fait ni s'enrouler ni se dérouler (pas de va-et-vient).
 * @param {Object} level Niveau chargé (avec `tether`).
 * @param {{x:number,y:number}} A Accroche.
 * @param {number[][]} wrap [[index du coin, sens ±1], ...] (non modifié).
 * @param {{x:number,y:number}} P0 Centre de départ.
 * @param {{x:number,y:number}} P1 Centre d'arrivée.
 * @returns {number[][]} Nouvelle liste.
 */
export function advanceWrap(level, A, wrap, P0, P1) {
  const C = level.tether.corners, rects = level.tether.rects, pv = wrap.slice();
  const pt = (k) => (k >= 0 ? wrapPoint(level, pv[k]) : A);
  while (pv.length) {
    const k = pv[pv.length - 1];
    if (isRelay(k)) break;                                   // un relais (portail) ne se déroule pas : il se retire en repassant le portail
    if (k[1] * cross(pt(pv.length - 2), C[k[0]], P1.x, P1.y) < 0) pv.pop(); else break;
  }
  for (let guard = 0; guard < 8; guard++) {
    const q = pt(pv.length - 1);
    if (!segBlocked(rects, q, P1)) break;
    const s = sgn(cross(q, P0, P1.x, P1.y));
    if (!s) break;
    let best = -1;
    for (let i = 0; i < C.length; i++) {
      const c = C[i];
      if ((c.x === q.x && c.y === q.y) || !inTri(q, P0, P1, c)) continue;
      if (best < 0) { best = i; continue; }
      const t = sgn(cross(q, C[best], c.x, c.y));
      if (t === -s || (t === 0 && dist(q, c) < dist(q, C[best]))) best = i;
    }
    if (best < 0) break;                                     // aucun coin balayé : le tronçon reste tel quel (cas limite)
    pv.push([best, s]);
  }
  return pv;
}

/** Entrée de `wrap` qui est un RELAIS de portail ([entrée, sortie, 0]) et non un coin ([coin, sens]). */
const isRelay = (w) => w.length === 3;
/** Centre de la pastille du piège n°i (1/16 px) : là où le fil s'arrête (entrée) et repart (sortie). */
const padCenter = (level, i) => { const r = level.traps[i].rect; return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; };
/** Point d'où repart le fil après une entrée de `wrap` : le coin, ou le centre de la pastille de SORTIE d'un relais. */
const wrapPoint = (level, w) => (isRelay(w) ? padCenter(level, w[1]) : level.tether.corners[w[0]]);

/** Longueur du fil réel : accroche → coins enroulés et relais → P (somme de tronçons entiers ; un saut de portail compte 0). */
function wrapLength(level, A, wrap, P) {
  let L = 0, q = A;
  for (const w of wrap) {
    L += dist(q, isRelay(w) ? padCenter(level, w[0]) : level.tether.corners[w[0]]);
    q = wrapPoint(level, w);
  }
  return L + dist(q, P);
}

/**
 * Points du fil réel (accroche → coins → [entrée | sortie] → … → P) et indices des SAUTS : path[k] → path[k+1] n'est pas dessiné
 * (entrée → sortie d'un portail).
 */
function wrapPath(level, A, wrap, P) {
  const path = [A], jumps = [];
  for (const w of wrap) {
    if (isRelay(w)) { path.push(padCenter(level, w[0])); jumps.push(path.length - 1); path.push(padCenter(level, w[1])); }
    else path.push(level.tether.corners[w[0]]);
  }
  path.push(P);
  return { path, jumps };
}

/**
 * Coins enroulés et relais d'un corps qui va de son centre actuel (celui du début du tick) au centre de la pastille `from`, puis
 * saute à celle de `to` : le relais est AJOUTÉ, ou RETIRÉ s'il est le dernier et que c'est le même portail pris en sens inverse.
 */
function relayWrap(state, level, A, b, from, to) {
  const w = advanceWrap(level, A, b.wrap || [], startOf(state, b), padCenter(level, from)), last = w[w.length - 1];
  if (last && isRelay(last) && last[0] === to && last[1] === from) w.pop(); else w.push([from, to, 0]);
  return w;
}

/**
 * PORTAIL = RELAIS : le fil d'un corps qui passerait du portail `from` au portail `to` et arriverait en (x, y) tiendrait-il dans
 * sa longueur ? Corps sans fil : oui.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} b
 * @param {number} from Index du piège d'entrée.
 * @param {number} to Index du piège de sortie.
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
export function relayFits(state, level, b, from, to, x, y) {
  const A = anchorOf(state, level, b);
  if (!A) return true;
  const w = relayWrap(state, level, A, b, from, to), P = centerAt(b, x, y);
  const out = advanceWrap(level, A, w, padCenter(level, to), P);
  return wrapLength(level, A, out, P) <= tetherLength(state, level, b);
}

/**
 * PORTAIL = RELAIS : à appeler JUSTE APRÈS avoir déplacé un corps de la pastille `from` à celle de `to` (téléportation, ou renvoi
 * d'une arrivée bloquée avec from/to inversés) : son fil gagne (ou perd) le relais, et le reste du tick part du centre de la
 * pastille de sortie. Corps sans fil : rien.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} b
 * @param {number} from
 * @param {number} to
 */
export function tetherWarp(state, level, b, from, to) {
  const A = anchorOf(state, level, b);
  if (!A) return;
  const w = relayWrap(state, level, A, b, from, to);
  if (w.length) b.wrap = w; else delete b.wrap;
  let m = tickStart.get(state);
  if (!m) { m = new Map(); tickStart.set(state, m); }
  m.set(b.id, padCenter(level, to));
}

// Mémoire PASSAGÈRE du tick en cours (hors état, jamais clonée ni hachée) : centre de chaque robot au DÉBUT du tick, pour
// lequel son champ `wrap` est valable. Clé = l'objet état ; valeur = Map id du corps → centre (ids uniques : robots en veille
// négatifs, robot imprimé et carcasses tirés de state.nextId).
const tickStart = new WeakMap();
/** Corps qui ont un fil : robots vivants, puis carcasses (champ `tie`, niveaux à fil). */
const tethered = (state) => (state.robot ? [state.robot] : []).concat(state.others || [], state.carcasses.filter((c) => c.tie !== undefined));

/**
 * Appelé par convertToCarcass (robot.js) pour TOUTE mort dans un niveau à FIL : la carcasse garde le fil de la station du robot
 * (`tie` = index de la station, copie de `wrap`). Si le robot était FIGÉ (`hung`) ou se BALANÇAIT (`swing`), elle est RETENUE :
 * `hung`, ou `swing` + vitesse (`vx`, `vy`) pour finir son arc (swing.js). Niveau sans fil (ou robot sans station) : rien.
 * Le centre du début du tick du robot devient celui de la carcasse (son `wrap` y est valable).
 * @param {Object} state
 * @param {Object|null} level
 * @param {Object} robot Robot qui meurt (encore state.robot).
 * @param {Object} carcass Carcasse qui vient d'être créée, modifiée en place.
 */
export function tieCarcass(state, level, robot, carcass) {
  if (!level || !level.tether || !state.stations) return;
  const i = state.stations.findIndex((s) => s.robot === robot.id);
  if (i < 0 || stationTether(level, i) === null) return;               // station sans fil : carcasse libre, sans fil gris
  carcass.tie = i;
  if (robot.wrap) carcass.wrap = robot.wrap.map((w) => w.slice());
  if (robot.hung) carcass.hung = true;
  else if (robot.swing) { carcass.swing = robot.swing.slice(); carcass.vx = robot.vx; carcass.vy = robot.vy; }
  const m = tickStart.get(state), p = m && m.get(robot.id);
  if (p) m.set(carcass.id, p);
}

/**
 * Début d'un tick (game.js) : retient le centre de chaque robot vivant et de chaque carcasse retenue. Sans fil : rien.
 * @param {Object} state
 * @param {Object} level
 */
export function tetherBeginTick(state, level) {
  if (!level.tether) return;
  const m = new Map();
  for (const b of tethered(state)) m.set(b.id, centerAt(b, b.x, b.y));
  tickStart.set(state, m);
}

/**
 * Fin d'un tick (game.js) : met à jour `wrap` de chaque robot vivant et de chaque carcasse retenue pour sa position d'arrivée
 * (absent s'il est vide).
 * Sans fil : rien.
 * @param {Object} state
 * @param {Object} level
 */
export function tetherEndTick(state, level) {
  if (!level.tether) return;
  for (const b of tethered(state)) {
    const A = anchorOf(state, level, b);
    const w = A ? advanceWrap(level, A, b.wrap || [], startOf(state, b), centerAt(b, b.x, b.y)) : [];
    if (w.length) b.wrap = w; else delete b.wrap;
  }
  tickStart.delete(state);
}

/** Centre pour lequel `wrap` est valable : début du tick en cours, sinon la position actuelle (entre deux ticks). */
function startOf(state, b) {
  const m = tickStart.get(state), p = m && m.get(b.id);
  return p || centerAt(b, b.x, b.y);
}

/**
 * Fil RÉEL d'un corps s'il était en (x, y) : coins enroulés mis à jour pour ce déplacement, longueur.
 * @param {Object} state
 * @param {Object} level
 * @param {{x:number,y:number}} A Accroche.
 * @param {Object} b
 * @param {number} x
 * @param {number} y
 * @returns {{len:number, wrap:number[][]}}
 */
function routeAt(state, level, A, b, x, y) {
  const P = centerAt(b, x, y), wrap = advanceWrap(level, A, b.wrap || [], startOf(state, b), P);
  return { len: wrapLength(level, A, wrap, P), wrap };
}

/** Longueur du fil réel d'un corps s'il était en (x, y) (1/16 px). */
const lenAt = (state, level, A, b, x, y) => routeAt(state, level, A, b, x, y).len;

/**
 * V2b (balancement) : fil réel d'un corps s'il était en (x, y) : longueur, DERNIER point d'attache (dernier coin enroulé, sinon
 * l'accroche) et longueur FIXE jusqu'à ce point. null : pas de fil.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} b
 * @param {number} x
 * @param {number} y
 * @returns {{len:number, pivot:{x:number,y:number}, fixed:number}|null}
 */
export function swingRoute(state, level, b, x, y) {
  const A = anchorOf(state, level, b);
  if (!A) return null;
  const r = routeAt(state, level, A, b, x, y), pivot = r.wrap.length ? wrapPoint(level, r.wrap[r.wrap.length - 1]) : A;
  return { len: r.len, pivot, fixed: r.len - dist(pivot, centerAt(b, x, y)) };
}

/**
 * Fil réel actuel d'un robot : points accroche → coins enroulés (et centres des portails traversés) → centre, longueur, et
 * `jumps` : indices k où path[k] → path[k+1] est un SAUT de portail (non dessiné). null : pas de fil. Rendu et tests.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} body
 * @returns {{len:number, path:{x:number,y:number}[], jumps:number[], wrap:number[][]}|null}
 */
export function ropeRoute(state, level, body) {
  const A = anchorOf(state, level, body);
  if (!A) return null;
  const r = routeAt(state, level, A, body, body.x, body.y), p = wrapPath(level, A, r.wrap, centerAt(body, body.x, body.y));
  return { len: r.len, wrap: r.wrap, path: p.path, jumps: p.jumps };
}

/**
 * Longueur actuelle du fil réel d'un robot (null : pas de fil). Pour le rendu et les tests.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} body
 * @returns {number|null}
 */
export function ropeLength(state, level, body) {
  const r = ropeRoute(state, level, body);
  return r ? r.len : null;
}

/**
 * Plus grand pas (même signe que `d`, |pas| <= |d|) dont la position d'arrivée tient dans Lmax : recherche dichotomique entière.
 * Hypothèse : la longueur croît le long du pas (vrai sur un pas d'au plus 14 px ; sinon le pas trouvé tient quand même).
 */
function furthest(state, level, A, b, d, axisX, Lmax) {
  const s = Math.sign(d), at = (m) => (axisX ? lenAt(state, level, A, b, b.x + s * m, b.y) : lenAt(state, level, A, b, b.x, b.y + s * m));
  let lo = 0, hi = Math.abs(d);
  while (hi - lo > 1) { const m = Math.floor((lo + hi) / 2); if (at(m) <= Lmax) lo = m; else hi = m; }
  return s * lo;
}

/**
 * Pas HORIZONTAL permis par le fil. `walk` : marche au sol (ralentissement 80-100 %, plancher 1/4) ; sinon arrêt net.
 * Sans fil (niveau sans `tether`, corps sans station) : renvoie `dx` tel quel, sans aucun calcul.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} b Robot (contrôlé ou en veille), non modifié.
 * @param {number} dx
 * @param {boolean} walk
 * @returns {number}
 */
export function tetherDx(state, level, b, dx, walk) {
  if (!dx || !level.tether) return dx;
  const A = anchorOf(state, level, b);
  if (!A) return dx;
  const Lmax = tetherLength(state, level, b), L0 = lenAt(state, level, A, b, b.x, b.y);
  let d = dx;
  if (lenAt(state, level, A, b, b.x + d, b.y) <= L0) return d;             // raccourcit ou garde : toujours permis
  if (walk && L0 * 100 >= Lmax * TETHER_SLOW_PCT) {
    // zone de ralentissement : pas × (Lmax − L) / (20 % de Lmax), au moins 1/4 du pas
    const zone = Math.floor((Lmax * (100 - TETHER_SLOW_PCT)) / 100);
    const k = Math.max(0, Lmax - L0);
    const slow = Math.floor((Math.abs(dx) * k) / zone);
    d = Math.sign(dx) * Math.max(Math.floor(Math.abs(dx) / TETHER_FLOOR_DIV), Math.min(Math.abs(dx), slow));
  }
  if (lenAt(state, level, A, b, b.x + d, b.y) <= Lmax) return d;
  return furthest(state, level, A, b, d, true, Lmax);
}

/**
 * Pas VERTICAL permis par le fil (arrêt net, comme un mur). Sans fil : `dy` tel quel.
 * @param {Object} state
 * @param {Object} level
 * @param {Object} b
 * @param {number} dy
 * @returns {number}
 */
export function tetherDy(state, level, b, dy) {
  if (!dy || !level.tether) return dy;
  const A = anchorOf(state, level, b);
  if (!A) return dy;
  const Lmax = tetherLength(state, level, b);
  if (lenAt(state, level, A, b, b.x, b.y + dy) <= Math.max(Lmax, lenAt(state, level, A, b, b.x, b.y))) return dy;
  return furthest(state, level, A, b, dy, false, Lmax);
}

/**
 * CARTE DE PORTÉE d'une station (pour le rendu, calculée UNE fois au chargement : elle ne dépend que du décor fixe) :
 * grille de `step` px sur la zone donnée ; reach[j][i] = un robot centré là a-t-il assez de fil ?
 * @param {Object} level
 * @param {number} stationIndex
 * @param {{x:number,y:number,w:number,h:number}} area Zone en px (vue fixe ou monde).
 * @param {number} [step=16] Pas de la grille en px.
 * @returns {{x0:number, y0:number, step:number, cols:number, rows:number, reach:Uint8Array}}
 */
export function reachMap(level, stationIndex, area, step = 16) {
  const sp = level.stations[stationIndex].spawn, A = { x: sp.x + ROBOT_W / 2, y: sp.y + ROBOT_H / 2 }, L = stationTether(level, stationIndex);
  const cols = Math.floor(area.w / step), rows = Math.floor(area.h / step), reach = new Uint8Array(cols * rows);
  const S = 16;                                           // 1/16 px
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const P = { x: (area.x + i * step + step / 2) * S, y: (area.y + j * step + step / 2) * S };
    if (inside(level.tether.rects, P.x, P.y)) continue;
    if (L !== null && ropePath(level, A, P).len <= L) reach[j * cols + i] = 1;
  }
  return { x0: area.x, y0: area.y, step, cols, rows, reach };
}
