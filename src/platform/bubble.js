// BULLE DE CHOIX D'UNE STATION (DOM) : quand une station peut imprimer PLUSIEURS corps, la toucher ouvre une bulle près d'elle avec
// la silhouette de chaque corps ; toucher une silhouette lance l'impression. AUCUN chiffre : corps épuisé = case grisée et barrée ;
// corps dont le PLAFOND est plus bas que la réserve restante = petites CELLULES (même dessin que les piles) sous la silhouette ;
// sinon rien (son stock est la réserve, lue sur la batterie et les piles). Tant que la bulle est ouverte, le monde est
// en PAUSE (app.js ne fait plus avancer la simulation) ; toucher ailleurs la referme sans rien imprimer.
// Pourquoi du DOM et pas le canvas : de vrais boutons, de taille fixe en px CSS (= dp sur Android), quel que soit le zoom du plateau.
// Le placement est une fonction PURE (bubbleLayout), testée sous Node sans navigateur.

/** Réglages de la bulle, en px CSS (= dp). Une case fait au moins 48 dp dans les deux sens (cible tactile recommandée). */
export const BUBBLE = { cellW: 56, cellH: 64, gap: 6, pad: 6, margin: 4, tip: 8 };

import { drawCells, cellsLayout, ST } from "../render/stations.js";

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
/** Petites cellules d'un corps plafonné (px CSS) : largeur, hauteur, écart. */
export const BUBBLE_CELLS = { w: 6, h: 8, gap: 2 };

/**
 * Place la bulle près d'une station : AU-DESSUS si la place le permet, sinon EN DESSOUS, et toujours DANS la zone donnée
 * (même quand la station est au bord de l'écran ou hors champ). La pointe reste sous/sur la station autant que possible.
 * @param {{x:number, top:number, bottom:number}} anchor Station à l'écran (px CSS) : centre x, haut du chapeau, bas de la porte.
 * @param {number} n Nombre de cases (corps de la station).
 * @param {{left:number, top:number, right:number, bottom:number}} area Zone où la bulle doit tenir (px CSS).
 * @returns {{x:number, y:number, w:number, h:number, side:"above"|"below", tipX:number, cells:{x:number,y:number,w:number,h:number}[]}}
 */
export function bubbleLayout(anchor, n, area) {
  const B = BUBBLE;
  const w = B.pad * 2 + n * B.cellW + Math.max(0, n - 1) * B.gap, h = B.pad * 2 + B.cellH;
  const minX = area.left + B.margin, maxX = area.right - B.margin - w;
  const minY = area.top + B.margin, maxY = area.bottom - B.margin - h;
  let side = "above", x = anchor.x - w / 2, y = anchor.top - B.tip - h;
  if (y < minY) { side = "below"; y = anchor.bottom + B.tip; }
  x = Math.max(minX, Math.min(maxX, x));                                 // trop étroit : on garde le bord gauche visible
  y = Math.max(minY, Math.min(maxY, y));                                 // station hors champ ou zone très basse : on reste dedans
  const tipX = clamp(anchor.x, x + 12, x + w - 12);
  const cells = [];
  for (let j = 0; j < n; j++) cells.push({ x: x + B.pad + j * (B.cellW + B.gap), y: y + B.pad, w: B.cellW, h: B.cellH });
  return { x, y, w, h, side, tipX, cells };
}

/**
 * Crée la bulle (cachée). `open` la remplit et l'affiche ; un toucher sur une case disponible appelle onPick(j) puis la ferme ;
 * un toucher ailleurs (fond transparent plein écran) la ferme sans rien choisir.
 * @param {Document} doc
 * @param {HTMLElement} parent
 * @param {{onPick:(station:number, body:number)=>void, onClose?:()=>void, paintIcon:(g:any, chassis:string, px:number, dead:boolean)=>void}} hooks
 */
export function createStationBubble(doc, parent, hooks) {
  const back = doc.createElement("div"); back.className = "bubble-back hidden";
  const panel = doc.createElement("div"); panel.className = "bubble";
  const tip = doc.createElement("div"); tip.className = "bubble-tip";
  back.appendChild(panel); back.appendChild(tip);
  parent.appendChild(back);
  let station = -1, cells = [];
  function close() {
    if (station < 0) return;
    station = -1; back.classList.add("hidden");
    if (hooks.onClose) hooks.onClose();
  }
  // Toucher AILLEURS que sur une case : on ferme (le toucher est absorbé, il n'agit pas sur le jeu dessous).
  back.addEventListener("pointerdown", (e) => { if (e.preventDefault) e.preventDefault(); if (e.target === back || e.target === panel || e.target === tip) close(); });
  return {
    el: back,
    /** Numéro de la station dont la bulle est ouverte, ou -1. */
    station: () => station,
    isOpen: () => station >= 0,
    /** Les cases affichées (pour les tests) : {chassis, stock, el}. */
    cells: () => cells.slice(),
    /**
     * Ouvre la bulle de la station `i`.
     * @param {number} i
     * @param {{chassis:string, stock:number, index?:number, cap?:number|null, limited?:boolean}[]} bodies Corps dans l'ordre AFFICHÉ (byWeight) ;
     *   `index` = place dans le niveau (SELECT_index) ; `limited` : plafond plus bas que la réserve (cellules), `cap` : ce plafond.
     * @param {{x:number, top:number, bottom:number}} anchor  @param {{left:number, top:number, right:number, bottom:number}} area
     * @param {number} [dpr]
     */
    open(i, bodies, anchor, area, dpr = 1) {
      const L = bubbleLayout(anchor, bodies.length, area);
      station = i;
      panel.textContent = "";
      cells = bodies.map((b, j) => {
        const c = L.cells[j], el = doc.createElement("button");
        const empty = b.stock <= 0;
        el.className = "bubble-cell" + (empty ? " empty" : "");
        const cells = !empty && b.limited ? Math.min(ST.maxCells, b.cap) : 0;
        el.setAttribute("aria-label", b.chassis + (empty ? " : plus de stock" : cells ? " : encore " + b.stock + " (plafond de ce corps)" : ""));
        for (const [k, v] of [["left", c.x - L.x], ["top", c.y - L.y], ["width", c.w], ["height", c.h]]) el.style[k] = v + "px";
        const cv = doc.createElement("canvas"); cv.className = "ico";
        const px = Math.round(36 * dpr); cv.width = px; cv.height = px;
        const g = cv.getContext && cv.getContext("2d");
        if (g) hooks.paintIcon(g, b.chassis, px, false);                    // stock nul : grisé ET barré par le CSS (forme, pas seulement couleur)
        el.appendChild(cv);
        if (cells) {                                                      // plafond plus bas que la réserve : cellules pleines / en contour
          const C = BUBBLE_CELLS, w = cells * (C.w + C.gap) - C.gap, pc = doc.createElement("canvas");
          pc.className = "bubble-cells"; pc.width = Math.round(w * dpr); pc.height = Math.round(C.h * dpr);
          pc.style.width = w + "px"; pc.style.height = C.h + "px";
          const q = pc.getContext && pc.getContext("2d");
          if (q) { if (q.scale) q.scale(dpr, dpr); drawCells(q, cellsLayout(cells, 0, 0, C.w, C.h, C.gap, "right"), Math.min(b.stock, cells)); }
          el.appendChild(pc);
        }
        el.addEventListener("pointerdown", (e) => {
          if (e.preventDefault) e.preventDefault();
          if (e.stopPropagation) e.stopPropagation();
          if (empty) return;                                              // case vide : elle reste affichée (barrée), elle ne fait rien
          const s = station; close(); hooks.onPick(s, b.index !== undefined ? b.index : j);
        });
        panel.appendChild(el);
        return { chassis: b.chassis, stock: b.stock, index: b.index !== undefined ? b.index : j, cells, el };
      });
      for (const [k, v] of [["left", L.x], ["top", L.y], ["width", L.w], ["height", L.h]]) panel.style[k] = v + "px";
      tip.className = "bubble-tip " + L.side;
      const pos = { above: [L.tipX - 8, L.y + L.h - 1], below: [L.tipX - 8, L.y - 7] }[L.side];
      tip.style.left = pos[0] + "px"; tip.style.top = pos[1] + "px";
      back.classList.remove("hidden");
      return L;
    },
    close,
  };
}
