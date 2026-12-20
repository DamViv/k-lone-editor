// STATIONS D'IMPRESSION : ce que montre chaque station dans le monde (docs/ETUDE-STATIONS.md §13-14, docs/MAQUETTE-STATIONS.md).
// Lecture seule de l'état. Géométrie PURE (testée : rien ne se chevauche) + dessin. Utilisé par le jeu (renderer.js), la barre et la
// colonne (platform/topbar.js) ET la maquette (maquette/stations.html) : ce que montre la maquette est exactement ce que dessine le jeu.
//
// Une station = le portique habituel des imprimantes (dessiné par renderer.js) +
//  - un CHAPEAU trapézoïdal COLLÉ au haut de la porte (base = haut de la porte, 90 % de sa largeur, haut plus étroit, même trait et
//    même couleur que le cadre) : les robots qu'elle imprime, DESSINÉS EN VRAI (corps et visage) à une échelle FIXE (la même pour
//    tous : les tailles se comparent), sur UNE SEULE RANGÉE, par poids croissant de gauche à droite (ASPIRATEUR, PLANEUR, COUREUR,
//    BLINDÉ), SANS AUCUN NOMBRE (le stock se lit sur la pile). S'ils ne tiennent pas, la rangée DÉFILE en continu, lentement, en
//    boucle (marqueeOffset : animation de RENDU seulement, calculée sur l'heure d'affichage, jamais dans l'état) ; « mouvement
//    réduit » : pas de défilement, les premiers robots qui tiennent. Corps sans stock : robot estompé (gris) ;
//  - un ÉTAT lisible par la FORME (stationState, STATION_LOOK) : PRÊTE = porte ouverte et lumineuse, bord éclairé, chapeau en
//    couleur ; OCCUPÉE (son robot vit ET il reste de quoi imprimer) = VOLET baissé (lattes), chapeau estompé ; SANS STOCK (rien à
//    imprimer : réserve à zéro ou corps épuisés), même si un robot vit dessus = GRISÉE : porte sombre, chapeau gris, pile vide ;
//    VERROUILLÉE = CADENAS ; IMPRESSION = BARRE de progression en haut de la porte ;
//  - une PILE de cellules le long du montant droit : cellules PLEINES = impressions encore possibles, cellules en CONTOUR =
//    consommées ; la cellule qui vient d'être consommée clignote pendant l'impression ; au-delà de 6 cellules, « ×n ».
//    Le MÊME dessin de cellules (drawCells) sert aux boutons de la colonne et à la batterie de la barre du haut (même ressource) ;
//  - station verrouillée : CADENAS dans le portique. Plus de numéro : le lien avec les boutons passe par l'ordre et le clignotement.
import { getChassis, CHASSIS } from "../core/chassis.js";
import { stockOf, stationLocked } from "../core/stations.js";
import { REPRINT_TICKS } from "../core/constants.js";
import { drawBot } from "./robots.js";
import { livePose } from "./pose.js";

/** Réglages (px du monde, 1 px = 1/16 d'unité de simulation). Le portique fait ±25 px de large et 56 px de haut. */
export const ST = Object.freeze({
  postX: 25, portalH: 56,
  cellW: 8, cellH: 7, cellGap: 2, pileDx: 29, pileBottom: 4, maxCells: 6,
  // chapeau : hauteur h (px du monde), base = ratioW × largeur de la porte, haut = topRatio × base ; marges intérieures ; écart entre
  // robots ; écart de bouclage (entre le dernier et le premier robot quand ça défile) ; vitesse CONSTANTE du défilement (px du monde
  // par seconde). L'échelle des robots découle de h : le plus grand corps (BLINDÉ, 48 px) remplit la hauteur intérieure.
  hat: Object.freeze({ h: 24, ratioW: 0.9, topRatio: 0.72, padX: 2, padTop: 3, padBottom: 2, gap: 3, loopGap: 10, speed: 8 }),
  /** Hauteurs de chapeau proposées dans la maquette (px du monde). */
  hatHeights: Object.freeze([20, 24, 28]),
  colors: Object.freeze({ on: "#6fd8ff", off: "#6b7785", fill: "#6fd8ff", empty: "#6b7785", text: "#d8f4ff", lock: "#c4cfdb", hat: "#0b1726", bolt: "#ffd54a" }),
});

/**
 * Corps rangés par POIDS croissant (ASPIRATEUR, PLANEUR, COUREUR, BLINDÉ) : l'ordre affiché PARTOUT (chapeau, bulle).
 * `index` garde la place du corps dans la liste du niveau : c'est lui que lit le moteur (SELECT_index).
 * @template T
 * @param {(T & {chassis:string})[]} bodies
 * @returns {(T & {chassis:string, index:number})[]}
 */
export function byWeight(bodies) {
  const w = (c) => (CHASSIS[c] || CHASSIS.RUNNER).pushWeight;
  return bodies.map((b, index) => ({ ...b, index })).sort((a, b) => w(a.chassis) - w(b.chassis) || a.index - b.index);
}

/**
 * Cellules d'une pile ou d'une batterie (géométrie pure) : n cellules de w×h, écart gap, à partir de (x, y) : vers le HAUT
 * (y = bas de la pile) ou vers la DROITE (y = haut de la rangée).
 * @returns {{x:number,y:number,w:number,h:number}[]}
 */
export function cellsLayout(n, x, y, w, h, gap, dir = "up") {
  const out = [];
  for (let k = 0; k < n; k++) out.push(dir === "up" ? { x, y: y - h - k * (h + gap), w, h } : { x: x + k * (w + gap), y, w, h });
  return out;
}

/**
 * Dessine des cellules : les `stock` premières PLEINES, les autres en CONTOUR (la forme dit plein / vide, pas seulement la couleur) ;
 * pendant une impression, la cellule tout juste consommée (indice `stock`) clignote.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x:number,y:number,w:number,h:number}[]} cells
 * @param {number} stock
 * @param {{lit?:boolean, blink?:boolean, line?:number}} [o] lit : couleur vive (sinon grise) ; blink : la cellule « juste consommée » est pleine à cet instant
 */
export function drawCells(ctx, cells, stock, o = {}) {
  const C = ST.colors, lit = o.lit !== false, lw = o.line || 1;
  cells.forEach((c, k) => {
    if (k < stock || (o.blink && k === stock)) { ctx.fillStyle = lit ? C.fill : C.off; ctx.fillRect(c.x, c.y, c.w, c.h); }
    else { ctx.strokeStyle = C.empty; ctx.lineWidth = lw; ctx.strokeRect(c.x + lw / 2, c.y + lw / 2, c.w - lw, c.h - lw); }
  });
}

/**
 * BATTERIE (barre du haut, réserve d'impressions) : un petit ÉCLAIR puis une rangée de cellules (même dessin que les piles des
 * stations) et un téton à droite. Au-delà de 6 cellules : l'éclair, une cellule et « ×n ». Repère : (0, 0) en haut à gauche, hauteur h.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} stock impressions restantes
 * @param {number} capacity budget du niveau
 * @param {number} h hauteur (px)
 * @returns {number} largeur dessinée (px)
 */
export function drawBattery(ctx, stock, capacity, h) {
  const C = ST.colors, lit = stock > 0, cw = Math.round(h * 0.28), ch = Math.round(h * 0.66), gap = 2, y = Math.round((h - ch) / 2);
  const b = h * 0.45, bx = 0.5, by = (h - b * 1.6) / 2;                         // éclair (énergie) : un zigzag plein
  ctx.fillStyle = lit ? C.bolt : C.off;
  ctx.beginPath(); ctx.moveTo(bx + b * 0.62, by); ctx.lineTo(bx, by + b * 0.9); ctx.lineTo(bx + b * 0.42, by + b * 0.9);
  ctx.lineTo(bx + b * 0.22, by + b * 1.6); ctx.lineTo(bx + b * 0.9, by + b * 0.62); ctx.lineTo(bx + b * 0.48, by + b * 0.62); ctx.closePath(); ctx.fill();
  const x0 = Math.ceil(bx + b + 2);
  if (capacity > ST.maxCells) {
    drawCells(ctx, cellsLayout(1, x0, y, cw, ch, gap, "right"), stock > 0 ? 1 : 0, { lit });
    const fs = Math.round(h * 0.6), txt = "×" + stock;
    ctx.fillStyle = lit ? C.text : C.off; ctx.font = "bold " + fs + "px monospace"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(txt, x0 + cw + 3, h / 2 + 1); ctx.textBaseline = "alphabetic";
    return Math.ceil(x0 + cw + 3 + fs * 0.62 * txt.length);
  }
  const cells = cellsLayout(capacity, x0, y, cw, ch, gap, "right");
  drawCells(ctx, cells, stock, { lit });
  const end = capacity ? cells[capacity - 1].x + cw : x0;
  ctx.fillStyle = lit ? C.fill : C.off; ctx.fillRect(end + 1, y + ch * 0.3, 2, ch * 0.4);       // téton de la batterie
  return end + 3;
}

/** Largeur de la batterie (px) sans la dessiner : pour la mise en page et les tests de non-chevauchement. */
export function batteryWidth(stock, capacity, h) {
  const noop = () => {};
  const g = { fillRect: noop, strokeRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, fill: noop, fillText: noop };
  return drawBattery(g, stock, capacity, h);
}

/**
 * Ce que doit montrer la station n°i (lecture seule). `bodies` est dans l'ordre du NIVEAU (celui du moteur) ; byWeight donne l'ordre affiché.
 * @param {Object} state
 * @param {Object} level
 * @param {number} i
 * @returns {{kind:"dedicated"|"universal", bodies:{chassis:string, stock:number, cap:number|null, limited:boolean}[], capacity:number, stock:number,
 *   printing:boolean, alive:boolean, locked:boolean, empty:boolean}}
 */
export function stationView(state, level, i) {
  const st = level.stations[i], b0 = level.budget, per = b0.per || {};
  const s = state.stations ? state.stations[i] : { robot: null, print: null };
  const reserve = state.budget ? state.budget.total : 0;
  // limited : le PLAFOND de ce corps est plus bas que la réserve restante (sinon son stock = la réserve : rien à montrer de plus)
  const bodies = st.bodies.map((k) => { const stock = stockOf(state, k); return { chassis: k, stock, cap: per[k] !== undefined ? per[k] : null, limited: per[k] !== undefined && stock > 0 && stock < reserve }; });
  const dedicated = st.bodies.length === 1;
  // Pile : station dédiée = son corps (min du total et de son plafond) ; universelle = le budget TOTAL restant (partagé).
  const capacity = dedicated ? Math.min(b0.total, per[st.bodies[0]] !== undefined ? per[st.bodies[0]] : b0.total) : b0.total;
  const stock = Math.min(capacity, dedicated ? bodies[0].stock : state.budget ? state.budget.total : 0);
  const locked = stationLocked(state, level, i);
  return {
    kind: dedicated ? "dedicated" : "universal", bodies, capacity, stock,
    printing: !!s.print, alive: s.robot !== null, locked, empty: bodies.every((b) => b.stock === 0),
  };
}

/**
 * ÉTAT d'une station, celui que le joueur doit lire d'un coup d'œil (chacun a sa FORME, voir STATION_LOOK et drawStationExtras) :
 * "printing" (impression en cours), "busy" (son robot vit et elle a encore de quoi imprimer : occupée), "locked" (point de contrôle
 * pas atteint), "empty" (plus rien à imprimer : réserve globale à zéro ou corps épuisés, AVEC OU SANS robot vivant dessus : toutes
 * les stations dans ce cas se ressemblent), "ready" (on peut la toucher pour imprimer).
 * @param {ReturnType<typeof stationView>} v
 * @returns {"printing"|"busy"|"locked"|"empty"|"ready"}
 */
export function stationState(v) {
  return v.printing ? "printing" : v.alive ? (v.empty ? "empty" : "busy") : v.locked ? "locked" : v.empty ? "empty" : "ready";
}

/**
 * Aspect du PORTIQUE selon l'état (renderer.js le dessine) : couleur et épaisseur du cadre, fond de la porte, lueur.
 * PRÊTE : cadre épais et clair, porte ÉCLAIRÉE (fond lumineux + lueur) ; OCCUPÉE : cadre fin et sombre (le volet est dessiné ici) ;
 * SANS STOCK : grise, porte sombre (chapeau gris et pile vide : drawStationExtras) ; VERROUILLÉE : gris plein (cadenas) ;
 * IMPRESSION : cadre vif (barre de progression). Plus de pointillé (15/12/2026).
 */
export const STATION_LOOK = Object.freeze({
  ready:    Object.freeze({ color: "#9beeff", width: 3.5, fill: "rgba(70,200,255,0.22)", glow: [46, 0.42], hatAlpha: 1 }),
  busy:     Object.freeze({ color: "#3d7590", width: 2, fill: "rgba(6,12,22,0.5)", glow: null, hatAlpha: 0.4 }),
  empty:    Object.freeze({ color: "#6b7785", width: 2, fill: "rgba(6,12,22,0.5)", glow: null, hatAlpha: 1 }),
  locked:   Object.freeze({ color: "#8a96a6", width: 2, fill: "rgba(6,12,22,0.5)", glow: null, hatAlpha: 1 }),
  printing: Object.freeze({ color: "#00CFFF", width: 3, fill: "rgba(6,12,22,0.5)", glow: [34, 0.3], hatAlpha: 1 }),
});

/** VOLET baissé d'une station OCCUPÉE (px du monde) : lattes horizontales dans la porte. */
export function shutterGeometry(g) {
  const x = g.portal.x + 2, w = g.portal.w - 4, top = g.portal.y + 2, bottom = g.portal.y + g.portal.h - 6, slats = [];   // au-dessus de l'anneau du plateau
  for (let y = top + 5; y < bottom; y += 6) slats.push(y);
  return { x, y: top, w, h: bottom - top, slats };
}

/** BARRE de progression d'une impression (px du monde), en haut de la porte, sous le chapeau, au-dessus du robot imprimé. */
export function progressGeometry(g) { return { x: g.cx - 18, y: g.portal.y + 2, w: 36, h: 4 }; }

/** Avancement (0 à 1) d'une impression en cours à la station i (rendu seulement). */
export function printProgress(state, i) {
  const p = state.stations && state.stations[i] && state.stations[i].print;
  if (!p) return 0;
  return Math.max(0, Math.min(1, 1 - (p.endTick - state.tick) / REPRINT_TICKS));
}

/** Hauteur du plus grand corps (px du monde) : il remplit la hauteur intérieure du chapeau. */
const TALLEST = Math.max(...Object.values(CHASSIS).map((d) => d.h / 16));

/**
 * Échelle des robots du chapeau pour une hauteur de chapeau h (px du monde) : la même pour tous les corps et toutes les stations.
 * @param {number} [h]
 */
export function hatScale(h = ST.hat.h) { return (h - ST.hat.padTop - ST.hat.padBottom) / TALLEST; }

/**
 * CHAPEAU de la station n°i (px du monde), sans l'état : trapèze collé au haut de la porte. Sert aussi à marker.js (une tête sous un
 * chapeau n'est pas libre : le chevron passe sur le flanc, pas de « Zzz »).
 * @param {Object} level
 * @param {number} i
 * @param {number} [h] hauteur du chapeau
 * @returns {{x:number,y:number,w:number,h:number,inset:number, view:{x:number,w:number}, feetY:number}} view : fenêtre des robots (largeur du haut, moins les marges)
 */
export function hatGeometry(level, i, h = ST.hat.h) {
  const g = hatGeometryUp(level, i, h);
  if (!stationFlipped(level, i)) return g;
  const a = stationAxis(level, i);
  return { ...g, y: 2 * a - g.y - g.h, feetY: 2 * a - g.feetY };
}

/**
 * GRAVITÉ (19/12/2026) : station AU PLAFOND (imprimante de gravité −1) : son dessin est le MIROIR vertical de la station posée,
 * autour du centre de sa case de 40 px (même axe que l'emplacement d'une imprimante au plafond, renderer.js).
 * @param {Object} level
 * @param {number} i
 * @returns {boolean}
 */
export const stationFlipped = (level, i) => ((level.printers || [])[i] || {}).gravity === -1;
/** Axe du miroir d'une station au plafond (px du monde) : le centre de sa case. */
export const stationAxis = (level, i) => level.stations[i].spawn.y / 16 + 20;
const flipBox = (b, a) => b && { ...b, y: 2 * a - b.y - b.h };

/** Chapeau de la station posée « tête en haut » (avant le miroir d'une station au plafond). */
function hatGeometryUp(level, i, h = ST.hat.h) {
  const sp = level.stations[i].spawn, cx = sp.x / 16 + 12, doorTop = sp.y / 16 + 40 - ST.portalH, H = ST.hat;
  const w = 2 * ST.postX * H.ratioW, top = w * H.topRatio, inset = (w - top) / 2;
  return { x: cx - w / 2, y: doorTop - h, w, h, inset, view: { x: cx - top / 2 + H.padX, w: top - 2 * H.padX }, feetY: doorTop - H.padBottom };
}

/**
 * Géométrie de la station n°i (px du monde) : pile, texte « ×n » de la pile, CHAPEAU et ses robots (une rangée), portique.
 * `robots` : positions AU REPOS (défilement à l'arrêt, décalage 0) ; `scroll` : la rangée ne tient pas et défile, période `period` (px).
 * @param {Object} level
 * @param {number} i
 * @param {ReturnType<typeof stationView>} view
 * @param {{hatH?:number}} [o] hauteur du chapeau (maquette : plusieurs propositions)
 */
export function stationGeometry(level, i, view, o = {}) {
  const g = stationGeometryUp(level, i, view, o);
  if (o.upright || !stationFlipped(level, i)) return g;
  const a = stationAxis(level, i), fy = (y) => 2 * a - y;
  return {
    ...g, cy: fy(g.cy), pile: g.pile.map((c) => flipBox(c, a)), pileText: flipBox(g.pileText, a), portal: flipBox(g.portal, a),
    hat: { ...flipBox(g.hat, a), feetY: fy(g.hat.feetY) },
    robots: g.robots.map((r) => ({ ...r, feetY: fy(r.feetY), box: flipBox(r.box, a) })), flipped: true,
  };
}

/** Géométrie de la station posée « tête en haut » ({upright: true} : sans le miroir d'une station au plafond, pour le dessin). */
function stationGeometryUp(level, i, view, o = {}) {
  const sp = level.stations[i].spawn, cx = sp.x / 16 + 12, cy = sp.y / 16 + 40, H = ST.hat, hh = o.hatH || H.h, k = hatScale(hh);
  const many = view.capacity > ST.maxCells;
  const pile = many ? [] : cellsLayout(view.capacity, cx + ST.pileDx, cy - ST.pileBottom, ST.cellW, ST.cellH, ST.cellGap, "up");
  const pileText = many ? { x: cx + ST.pileDx, y: cy - ST.pileBottom - 10, w: 20, h: 10 } : null;
  const hat = hatGeometryUp(level, i, hh);
  const items = byWeight(view.bodies).map((b) => {
    const d = getChassis(b.chassis), w = (d.w / 16) * k;
    return { chassis: b.chassis, index: b.index, w, h: (d.h / 16) * k, span: w };
  });
  const content = items.reduce((a, it) => a + it.span, 0) + H.gap * Math.max(0, items.length - 1);
  const scroll = content > hat.view.w + 1e-6;
  const robots = place(items, scroll ? hat.view.x : cx - content / 2, hat.feetY);
  const portal = { x: cx - ST.postX, y: cy - ST.portalH, w: 2 * ST.postX, h: ST.portalH };
  return { cx, cy, pile, pileText, hat, k, robots, scroll, period: content + H.loopGap, portal };
}

/** Range les robots d'une rangée à partir de x (bord gauche du premier), pieds sur feetY. */
function place(items, x, feetY) {
  return items.map((it) => {
    const r = { chassis: it.chassis, index: it.index, cx: x + it.w / 2, feetY, box: { x, y: feetY - it.h, w: it.w, h: it.h }, span: it.span };
    x += it.span + ST.hat.gap;
    return r;
  });
}

/**
 * DÉFILEMENT du chapeau (rendu seulement, jamais dans l'état) : décalage vers la gauche (px) à l'instant `now` (ms). CONTINU, à
 * vitesse constante (ST.hat.speed), en boucle : une période = la rangée + l'écart de bouclage ; décalage dans [0, période).
 * @param {{span:number}[]} robots robots de stationGeometry (ordre affiché)
 * @param {number} now ms
 * @returns {number}
 */
export function marqueeOffset(robots, now) {
  const H = ST.hat, period = robots.reduce((a, r) => a + r.span, 0) + H.gap * Math.max(0, robots.length - 1) + H.loopGap;
  const d = (now / 1000) * H.speed;
  return ((d % period) + period) % period;
}

/**
 * Robots à dessiner dans le chapeau à l'instant `now` : rangée statique si elle tient ; sinon défilement (deux copies de la rangée
 * pour boucler) ; `reduced` (prefers-reduced-motion) : pas de défilement, seulement les premiers robots qui tiennent dans la fenêtre.
 * @param {ReturnType<typeof stationGeometry>} g
 * @param {number} now
 * @param {boolean} [reduced]
 */
export function hatRobotsAt(g, now, reduced = false) {
  if (!g.scroll) return g.robots;
  const v = g.hat.view;
  if (reduced) return g.robots.filter((r) => r.box.x + r.span <= v.x + v.w + 1e-6);
  const off = marqueeOffset(g.robots, now), out = [];
  for (const m of [0, 1]) for (const r of g.robots) {
    const dx = m * g.period - off, x = r.box.x + dx;
    if (x + r.span < g.hat.x || x > g.hat.x + g.hat.w) continue;           // hors du chapeau
    out.push({ ...r, cx: r.cx + dx, box: { ...r.box, x } });
  }
  return out;
}

/**
 * Fabrique de ROBOTS EN IMAGE : chaque corps est dessiné une fois sur un canvas hors écran et mis en cache (par corps et couleur).
 * color = null : le robot EN VRAI (corps et visage, néon allumé) ; "dim" : le robot en vrai ESTOMPÉ (voilé de gris : sans stock) ;
 * sinon une SILHOUETTE teintée d'une seule couleur (source-in).
 * @param {(w:number,h:number)=>any} createCanvas
 * @returns {(ctx:CanvasRenderingContext2D, chassis:string, cx:number, feetY:number, k:number, color:string|null, alpha?:number) => void}
 *   dessine le robot (ou sa silhouette) à l'échelle k (bas-centre en cx, feetY)
 */
export function createSilhouettes(createCanvas) {
  const cache = new Map(), R = 3;                      // R px de canvas par px du monde
  return (ctx, chassis, cx, feetY, k, color, alpha = 1) => {
    const key = chassis + (color || "vrai");
    let c = cache.get(key);
    if (!c) {
      const d = getChassis(chassis), W = Math.ceil((d.w / 16 + 16) * R), H = Math.ceil((d.h / 16 + 16) * R);
      c = createCanvas(W, H);
      const g = c.getContext("2d");
      g.save(); g.scale(R, R);
      drawBot(g, W / R / 2, H / R - 2, chassis, livePose(chassis, { x: 0, vx: 0, vy: 0, onGround: true, facing: 1 }, { now: 1000, gravityDir: 1, speed: 48, squash: 0 }), { now: 1000, id: 1, sleep: !!color && color !== "dim" });
      g.restore();
      if (color === "dim") { g.globalCompositeOperation = "source-atop"; g.fillStyle = "rgba(96,106,118,0.72)"; g.fillRect(0, 0, W, H); }
      else if (color) { g.globalCompositeOperation = "source-in"; g.fillStyle = color; g.fillRect(0, 0, W, H); }
      cache.set(key, c);
    }
    const w = (c.width / R) * k, h = (c.height / R) * k;
    const old = ctx.globalAlpha; ctx.globalAlpha = old * alpha;
    ctx.drawImage(c, cx - w / 2, feetY - h + 2 * k, w, h);
    ctx.globalAlpha = old;
  };
}

/**
 * Dessine le CHAPEAU (robots en vrai, une rangée, défilement si besoin), la pile et le cadenas de la station n°i (le portique est
 * dessiné avant, par renderer.js).
 * @param {CanvasRenderingContext2D} ctx repère : px du monde
 * @param {Object} state
 * @param {Object} level
 * @param {number} i
 * @param {number} now ms (clignotement, défilement)
 * @param {ReturnType<typeof createSilhouettes>} drawRobotImg robots en image (createSilhouettes)
 * @param {{frame?:{color:string,width:number}, reduced?:boolean, hatH?:number}} [o] frame : trait du cadre de la porte (le chapeau
 *   prend le même) ; reduced : mouvement réduit (pas de défilement) ; hatH : hauteur du chapeau (maquette)
 */
export function drawStationExtras(ctx, state, level, i, now, drawRobotImg, o = {}) {
  // station au plafond : la station posée, dessinée sous un miroir vertical (textes et cadenas remis à l'endroit)
  const flip = stationFlipped(level, i), a = flip ? stationAxis(level, i) : 0;
  if (flip) { ctx.save(); ctx.translate(0, 2 * a); ctx.scale(1, -1); }
  const v = stationView(state, level, i), g = stationGeometry(level, i, v, { ...o, upright: true }), C = ST.colors, st = stationState(v), look = STATION_LOOK[st];
  const lit = !v.empty && !v.locked, hat = g.hat, frame = o.frame || { color: look.color, width: look.width };
  // OCCUPÉE : VOLET baissé dans la porte (le robot, dessiné APRÈS, reste visible devant)
  if (st === "busy") {
    const sh = shutterGeometry(g);
    ctx.fillStyle = "rgba(14,24,36,0.92)"; ctx.fillRect(sh.x, sh.y, sh.w, sh.h);
    ctx.strokeStyle = "#2b4a5c"; ctx.lineWidth = 1.5;
    ctx.beginPath(); for (const y of sh.slats) { ctx.moveTo(sh.x + 1, y); ctx.lineTo(sh.x + sh.w - 1, y); } ctx.stroke();
  }
  // IMPRESSION : barre de progression (contour + remplissage)
  if (st === "printing") {
    const pb = progressGeometry(g), p = printProgress(state, i);
    ctx.fillStyle = "rgba(4,10,18,0.9)"; ctx.fillRect(pb.x, pb.y, pb.w, pb.h);
    ctx.fillStyle = C.on; ctx.fillRect(pb.x, pb.y, pb.w * p, pb.h);
    ctx.strokeStyle = C.on; ctx.lineWidth = 1; ctx.strokeRect(pb.x - 0.5, pb.y - 0.5, pb.w + 1, pb.h + 1);
  }
  const path = () => { ctx.beginPath(); ctx.moveTo(hat.x, hat.y + hat.h); ctx.lineTo(hat.x + hat.inset, hat.y); ctx.lineTo(hat.x + hat.w - hat.inset, hat.y); ctx.lineTo(hat.x + hat.w, hat.y + hat.h); ctx.closePath(); };
  // CHAPEAU : trapèze sombre, robots DEDANS (découpés par le trapèze quand ils défilent), puis le trait du cadre par-dessus
  ctx.fillStyle = C.hat; path(); ctx.fill();
  ctx.save(); path(); ctx.clip();
  for (const r of hatRobotsAt(g, now, !!o.reduced)) {
    const b = v.bodies[r.index], ok = b.stock > 0 && !v.locked;
    drawRobotImg(ctx, r.chassis, r.cx, r.feetY, g.k, ok ? null : "dim", ok ? look.hatAlpha : 0.6);   // OCCUPÉE : chapeau estompé
  }
  ctx.restore();
  ctx.strokeStyle = frame.color; ctx.lineWidth = frame.width; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(hat.x, hat.y + hat.h); ctx.lineTo(hat.x + hat.inset, hat.y); ctx.lineTo(hat.x + hat.w - hat.inset, hat.y); ctx.lineTo(hat.x + hat.w, hat.y + hat.h); ctx.stroke();
  // PILE du stock
  drawCells(ctx, g.pile, v.stock, { lit, blink: v.printing && Math.floor(now / 250) % 2 === 0 });
  const unflip = (y, fn) => { if (!flip) { fn(); return; } ctx.save(); ctx.translate(0, 2 * y); ctx.scale(1, -1); fn(); ctx.restore(); };
  if (g.pileText) unflip(g.pileText.y + g.pileText.h / 2, () => {
    ctx.fillStyle = lit ? C.text : C.off; ctx.font = "bold 10px monospace"; ctx.textAlign = "left";
    ctx.fillText("×" + v.stock, g.pileText.x, g.pileText.y + 9);
  });
  if (v.locked && !v.alive) unflip(g.cy - 30 + 2, () => drawLock(ctx, g.cx, g.cy - 30, C.lock, 1.5));   // VERROUILLÉE : grand cadenas au milieu de la porte vide
  ctx.textAlign = "left";
  if (flip) ctx.restore();
}

/**
 * Cadenas (anse + corps + trou de serrure), le haut du corps en (x, y), agrandi s fois, avec un liseré sombre (lisible sur le décor).
 * @returns {{x:number,y:number,w:number,h:number}} sa boîte (tests)
 */
export function drawLock(ctx, x, y, col, s = 1) {
  const r = 5 * s, bw = 8 * s, bh = 12 * s;
  ctx.lineCap = "butt";
  for (const [c, lw] of [["#06151f", 2.5 * s + 2], [col, 2.5 * s]]) {
    ctx.strokeStyle = c; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.arc(x, y - 4 * s, r, Math.PI, 0); ctx.lineTo(x + r, y); ctx.moveTo(x - r, y - 4 * s); ctx.lineTo(x - r, y); ctx.stroke();
  }
  ctx.fillStyle = "#06151f"; ctx.fillRect(x - bw - 1, y - 1, 2 * bw + 2, bh + 2);
  ctx.fillStyle = col; ctx.fillRect(x - bw, y, 2 * bw, bh);
  ctx.fillStyle = "#06151f"; ctx.fillRect(x - 1.5 * s, y + 3 * s, 3 * s, 6 * s);
  return { x: x - bw - 1, y: y - 4 * s - r - lw0(s), w: 2 * bw + 2, h: bh + 4 * s + r + lw0(s) + 1 };
}
const lw0 = (s) => (2.5 * s + 2) / 2;

/**
 * Ordre d'AFFICHAGE des stations : de gauche à droite dans le monde (x croissant). Les boutons de la colonne suivent cet ordre :
 * le k-ième bouton = la k-ième station en partant de la gauche (lien sans numéro).
 * @param {{stations?:{spawn:{x:number}}[]}} level
 * @returns {number[]} indices des stations
 */
export function stationOrder(level) {
  return (level.stations || []).map((s, i) => i).sort((a, b) => level.stations[a].spawn.x - level.stations[b].spawn.x || a - b);
}
