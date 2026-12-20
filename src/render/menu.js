// Mise en page de l'écran de sélection des niveaux et de l'écran de victoire. Comme pour le bandeau des robots
// (render/hud.js), UNE description sert à DESSINER et à savoir ce que touche un doigt : ce qu'on voit est ce qu'on touche.
// Coordonnées en pixels LOGIQUES d'écran (0..1280 x 0..720).

/** Bouton "NIVEAUX" toujours visible pendant le jeu (sous la mini-carte) : fonctionne à la souris comme au doigt. */

export const MENU_STYLE = Object.freeze({
  cols: 4, rows: 3, cardW: 262, cardH: 128, gapX: 18, gapY: 18, top: 128,
  footerH: 56,
});
export const LEVELS_PER_PAGE = MENU_STYLE.cols * MENU_STYLE.rows;

const inside = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
/** Point dans un rectangle (utilitaire partagé par le rendu et les tests). */
export const pointIn = inside;

/**
 * Disposition de l'écran de sélection.
 * @param {number} count Nombre de niveaux.
 * @param {number} [page=0] Page affichée (12 niveaux par page).
 * @returns {{pages:number, page:number, cards:{index:number,x:number,y:number,w:number,h:number,edit:Object}[], buttons:{resume:Object, restart:Object, newLevel:Object, importLevel:Object, prev:Object|null, next:Object|null}}}
 */
export function menuLayout(count, page = 0) {
  const s = MENU_STYLE;
  const pages = Math.max(1, Math.ceil(count / LEVELS_PER_PAGE));
  const p = Math.min(Math.max(0, page | 0), pages - 1);
  const gridW = s.cols * s.cardW + (s.cols - 1) * s.gapX;
  const x0 = Math.round((1280 - gridW) / 2);
  const cards = [];
  for (let k = 0; k < LEVELS_PER_PAGE; k++) {
    const index = p * LEVELS_PER_PAGE + k;
    if (index >= count) break;
    const col = k % s.cols, row = Math.floor(k / s.cols);
    const cx = x0 + col * (s.cardW + s.gapX), cy = s.top + row * (s.cardH + s.gapY);
    // `edit` : le bouton crayon des niveaux perso (au milieu à droite de la carte)
    cards.push({ index, x: cx, y: cy, w: s.cardW, h: s.cardH, edit: { x: cx + s.cardW - 76, y: cy + 40, w: 64, h: 40 } });
  }
  const fy = s.top + s.rows * (s.cardH + s.gapY) + 4;
  const buttons = {
    resume: { x: x0, y: fy, w: 200, h: s.footerH },
    restart: { x: x0 + 212, y: fy, w: 220, h: s.footerH },
    newLevel: { x: x0 + 444, y: fy, w: 240, h: s.footerH },
    importLevel: { x: x0 + 696, y: fy, w: 170, h: s.footerH },
    prev: pages > 1 ? { x: x0 + gridW - 150, y: fy, w: 70, h: s.footerH } : null,
    next: pages > 1 ? { x: x0 + gridW - 70, y: fy, w: 70, h: s.footerH } : null,
  };
  return { pages, page: p, cards, buttons };
}

/**
 * Quel élément de l'écran de sélection est sous (x,y) ?
 * @param {(index:number)=>boolean} [isCustom] Le niveau n°index est-il un niveau perso ? (seuls ceux-là ont un crayon)
 * @returns {{type:"level"|"edit",index:number}|{type:"resume"}|{type:"restart"}|{type:"new"}|{type:"import"}|{type:"page",delta:number}|null}
 */
export function hitMenu(count, page, x, y, isCustom = () => false) {
  const lay = menuLayout(count, page);
  for (const c of lay.cards) if (inside(c, x, y)) return isCustom(c.index) && inside(c.edit, x, y) ? { type: "edit", index: c.index } : { type: "level", index: c.index };
  if (inside(lay.buttons.resume, x, y)) return { type: "resume" };
  if (inside(lay.buttons.restart, x, y)) return { type: "restart" };
  if (inside(lay.buttons.newLevel, x, y)) return { type: "new" };
  if (inside(lay.buttons.importLevel, x, y)) return { type: "import" };
  if (lay.buttons.prev && inside(lay.buttons.prev, x, y)) return { type: "page", delta: -1 };
  if (lay.buttons.next && inside(lay.buttons.next, x, y)) return { type: "page", delta: 1 };
  return null;
}

/**
 * Disposition de l'écran de victoire : un panneau central et 2 ou 3 boutons.
 * @param {boolean} hasNext Y a-t-il un niveau suivant ?
 * @returns {{panel:Object, buttons:{next:Object|null, replay:Object, menu:Object}}}
 */
export function winLayout(hasNext) {
  const panel = { x: 340, y: 190, w: 600, h: 300 };
  const by = panel.y + panel.h - 92, bh = 64;
  if (hasNext) {
    return { panel, buttons: { next: { x: panel.x + 30, y: by, w: 270, h: bh }, replay: { x: panel.x + 312, y: by, w: 124, h: bh }, menu: { x: panel.x + 448, y: by, w: 122, h: bh } } };
  }
  return { panel, buttons: { next: null, replay: { x: panel.x + 60, y: by, w: 220, h: bh }, menu: { x: panel.x + 320, y: by, w: 220, h: bh } } };
}

/** Quel bouton de l'écran de victoire est sous (x,y) ? "next" | "replay" | "menu" | null */
export function hitWin(hasNext, x, y) {
  const b = winLayout(hasNext).buttons;
  if (b.next && inside(b.next, x, y)) return "next";
  if (inside(b.replay, x, y)) return "replay";
  if (inside(b.menu, x, y)) return "menu";
  return null;
}

/** Le bouton "NIVEAUX" du jeu est-il sous (x,y) ? */
