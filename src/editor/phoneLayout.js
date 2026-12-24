// MISE EN PAGE DE L'ÉDITEUR DU TÉLÉPHONE (pure, px CSS = dp) : barre du haut, colonne des catégories, zone de dessin, fenêtres
// (catégorie, menu), barre d'actions flottante, panneau de droite. Une seule source pour le DOM (src/platform/editorSession.js)
// et pour les tests : chaque zone tactile fait au moins 48 dp, rien ne se chevauche ni ne sort de l'écran.
//
// Maquette (paysage, 915 × 412 et 640 × 360) :
//  [☰ Menu][Annuler][Rétablir][ Outil : …               ][▶ Tester][⚙ Niveau]
//  [Décor     ]
//  [Mécanismes]   zone de dessin (le niveau)
//  [Dangers   ]
//  …

/** Plus petite zone tactile (dp). */
export const TOUCH = 48;
/** Espace entre deux zones (dp). */
export const GAP = 4;
/** Largeur d'un caractère de la police à chasse fixe (em) et marge intérieure d'un bouton (dp). */
export const CHAR_EM = 0.6, PAD_X = 8;
/** Demi-côté de la zone de toucher d'une poignée (dp) : 48 dp au total, même si elle est dessinée plus petite. */
export const HANDLE_TOUCH_HALF = 24;
/** Tolérance (dp d'écran) pour toucher un objet. */
export const HIT_TOL = 12;

/** Catégories d'outils (familles du cœur commun, options.js FAMILIES), dans l'ordre de la colonne. */
export const CATEGORIES = Object.freeze([
  { id: "decor", label: "Décor" }, { id: "mechanisms", label: "Mécanismes" }, { id: "dangers", label: "Dangers/Monstres", lines: ["Dangers/", "Monstres"] },
  { id: "robots", label: "Robots et stations", lines: ["Robots et", "stations"] }, { id: "special", label: "Spécial" },
].map(Object.freeze));

/** Grilles proposées dans le menu (comme le PC : 16, 8, 32 px ; 1/16 = placement libre ; null = grille coupée). */
export const GRID_CHOICES = Object.freeze([16, 8, 32, 1 / 16, null]);
/** Libellé d'un réglage de grille. */
export const gridLabel = (g) => (g === null ? "Grille : coupée" : g < 1 ? "Grille : libre (1/16 px)" : `Grille : ${g} px`);

/** Entrées du MENU, dans l'ordre. */
export const MENU_ITEMS = Object.freeze([
  ["file:new", "Nouveau"], ["file:open", "Ouvrir / Charger"], ["file:save", "Enregistrer"], ["file:rename", "Renommer"],
  ["file:copy", "Copier le texte"], ["file:paste", "Coller un texte"], ["file:delete", "Supprimer"], ["grid", "Grille : 16 px"], ["file:quit", "Quitter"],
].map(Object.freeze));

/** Actions de la barre flottante d'un objet sélectionné. */
export const ACTION_ITEMS = Object.freeze([["act:props", "Propriétés"], ["act:copy", "Copier"], ["act:delete", "Suppr."]].map(Object.freeze));

/** Largeur (dp) d'un bouton portant `chars` caractères (+ une icône dessinée si `icon`) à la taille de police `font`. */
export const textWidth = (chars, font, icon = false) => Math.max(TOUCH, Math.ceil(chars * font * CHAR_EM + (icon ? font * 1.3 : 0) + 2 * PAD_X));

// Boutons de la barre du haut : [id, libellé, icône dessinée ?]
const TOP_LEFT = [["menu", "Menu", true], ["undo", "Annuler", false], ["redo", "Rétablir", false]];
const TOP_RIGHT = [["test", "Tester", true], ["level", "Niveau", true]];

/**
 * Mise en page de l'écran.
 * @param {number} w Largeur de la fenêtre (dp).  @param {number} h Hauteur (dp).
 * @param {{top?:number,left?:number,right?:number,bottom?:number}} [insets] Zones sûres (encoche, barre de gestes).
 * @returns {{font:number, bar:Object, top:Object<string,Object>, column:Object[], colScroll:boolean, stage:Object, L:number, R:number, B:number}}
 */
export function phoneLayout(w, h, insets = {}) {
  const L = Math.max(insets.left || 0, GAP), R = w - Math.max(insets.right || 0, GAP), T = insets.top || 0, B = h - (insets.bottom || 0);
  let font = 14, top = null;
  for (const f of [14, 13, 12]) {
    font = f;
    const lw = TOP_LEFT.map(([, t, i]) => textWidth(t.length, f, i)), rw = TOP_RIGHT.map(([, t, i]) => textWidth(t.length, f, i));
    const used = lw.reduce((a, b) => a + b, 0) + rw.reduce((a, b) => a + b, 0) + 5 * GAP;
    if (R - L - used >= TOUCH || f === 12) {
      top = {}; let x = L;
      TOP_LEFT.forEach(([id], i) => { top[id] = { x, y: T, w: lw[i], h: TOUCH }; x += lw[i] + GAP; });
      let xr = R;
      for (let i = TOP_RIGHT.length - 1; i >= 0; i--) { xr -= rw[i]; top[TOP_RIGHT[i][0]] = { x: xr, y: T, w: rw[i], h: TOUCH }; xr -= GAP; }
      top.tool = { x, y: T, w: Math.max(TOUCH, xr - x), h: TOUCH };            // l'outil actif, entre les deux groupes
      break;
    }
  }
  const colFont = 13;
  const colW = Math.max(...CATEGORIES.map((c) => textWidth(Math.max(...(c.lines || [c.label]).map((s) => s.length)), colFont)));
  const y0 = T + TOUCH + GAP, avail = B - y0 - GAP, n = CATEGORIES.length;
  // une colonne ; DEUX colonnes (3 lignes) quand la hauteur manque (640 × 360 avec une barre de gestes en bas)
  const cols = n * TOUCH > avail ? 2 : 1, rows = Math.ceil(n / cols);
  const gap = rows > 1 ? Math.min(GAP, Math.max(0, (avail - rows * TOUCH) / (rows - 1))) : 0;
  const bh = Math.max(TOUCH, Math.min(60, Math.floor((avail - (rows - 1) * gap) / rows)));
  const column = CATEGORIES.map((c, i) => ({ id: "cat:" + c.id, x: L + Math.floor(i / rows) * (colW + GAP), y: y0 + (i % rows) * (bh + gap), w: colW, h: bh }));
  const sx = L + cols * (colW + GAP);
  const stage = { x: sx, y: T + TOUCH + GAP, w: R - sx, h: B - (T + TOUCH + GAP) };
  return { font, colFont, bar: { x: 0, y: T, w, h: TOUCH }, top, column, colScroll: rows * TOUCH + (rows - 1) * gap > avail, stage, L, R, B };
}

/**
 * Fenêtre de boutons (outils d'une catégorie, menu, liste de niveaux) : grille de colonnes de boutons de 48 dp, ancrée en
 * (ax, ay), tenue dans [L..R] × [top..B]. Une colonne de plus quand la hauteur manque.
 * @param {{L:number,R:number,B:number}} lay @param {number} ax @param {number} ay @param {number} top Haut permis.
 * @param {number} n Nombre de boutons. @param {number} itemW Largeur d'un bouton.
 * @returns {{rect:Object, items:Object[]}}
 */
export function popupLayout(lay, ax, ay, top, n, itemW) {
  const pad = GAP, availH = lay.B - top - 2 * pad, perCol = Math.max(1, Math.floor((availH + GAP) / (TOUCH + GAP)));
  const cols = Math.ceil(n / perCol), rows = Math.min(n, perCol);
  const left = lay.stage ? lay.stage.x : lay.L, maxW = lay.R - left;            // jamais sur la colonne des catégories
  const iw = Math.min(itemW, Math.floor((maxW - 2 * pad - (cols - 1) * GAP) / cols));
  const rw = cols * iw + (cols - 1) * GAP + 2 * pad, rh = rows * TOUCH + (rows - 1) * GAP + 2 * pad;
  const x = Math.max(left, Math.min(ax, lay.R - rw)), y = Math.max(top, Math.min(ay, lay.B - rh));
  const items = [];
  for (let i = 0; i < n; i++) { const c = Math.floor(i / perCol), r = i % perCol; items.push({ x: x + pad + c * (iw + GAP), y: y + pad + r * (TOUCH + GAP), w: iw, h: TOUCH }); }
  return { rect: { x, y, w: rw, h: rh }, items };
}

/** Fenêtre des outils de la catégorie i : à droite de la colonne, à la hauteur de la catégorie. */
export const categoryPopup = (lay, i, n, itemW = 220) => popupLayout(lay, lay.stage.x, lay.column[i].y, lay.stage.y, n, itemW);
/** Fenêtre du MENU : sous la barre, à droite de la colonne (elle ne couvre pas les catégories). */
export const menuPopup = (lay, n = MENU_ITEMS.length, itemW = 200) => popupLayout(lay, lay.stage.x, lay.stage.y, lay.stage.y, n, itemW);

/** Largeur (dp) du panneau de droite (propriétés, réglages du niveau). */
export function panelWidth(lay) { return Math.min(420, Math.max(240, Math.round(lay.stage.w * 0.5))); }
/** Rectangle du panneau de droite. */
export function panelRect(lay) { const pw = Math.min(panelWidth(lay), lay.R - lay.L); return { x: lay.R - pw, y: lay.stage.y, w: pw, h: lay.stage.h }; }
/** Partie VISIBLE de la zone de dessin (panneau ouvert ou non). */
export function visibleStage(lay, panelOpen) { const s = lay.stage; return panelOpen ? { ...s, w: Math.max(TOUCH, panelRect(lay).x - GAP - s.x) } : s; }

/**
 * Barre d'actions d'un objet sélectionné : juste au-dessus de lui (dessous s'il touche le haut), toujours DANS la zone visible.
 * @param {Object} area Zone visible (visibleStage).  @param {{x:number,y:number,w:number,h:number}} obj Objet à l'écran (dp).
 * @param {number} [font]
 * @returns {{rect:Object, items:Object[]}}
 */
export function actionBar(area, obj, font = 14) {
  // en ligne à la police donnée, sinon plus petite (zone étroite : panneau ouvert sur 640 dp), sinon empilée
  let f = font, ws = null, W = 0;
  for (const g of [font, 12, 11]) { f = g; ws = ACTION_ITEMS.map(([, t]) => textWidth(t.length, g)); W = ws.reduce((a, b) => a + b, 0) + (ws.length - 1) * GAP; if (W <= area.w) break; }
  const stacked = W > area.w;
  if (stacked) { const cw = Math.max(...ws); ws = ws.map(() => cw); W = cw; }
  const n = ws.length, H = stacked ? n * TOUCH + (n - 1) * GAP : TOUCH, m = 8;
  let y = obj.y - H - m;
  if (y < area.y) y = obj.y + obj.h + m;                                       // pas la place au-dessus : dessous
  y = Math.max(area.y, Math.min(y, area.y + area.h - H));                       // toujours dans la zone (objet très grand)
  const x = Math.max(area.x, Math.min(obj.x + obj.w / 2 - W / 2, area.x + area.w - W));
  const items = []; let xi = x, yi = y;
  ws.forEach((wi) => { items.push({ x: xi, y: yi, w: wi, h: TOUCH }); if (stacked) yi += TOUCH + GAP; else xi += wi + GAP; });
  return { rect: { x, y, w: W, h: H }, items, font: f, stacked };
}
