// Moteur physique AABB déterministe.
// - Tout en ENTIERS (1/16 px) : pas d'erreur d'arrondi, résultat identique partout.
// - Mouvement PAR AXE (X puis Y) avec balayage : on calcule la distance maximale
//   avant de toucher un solide, donc aucune traversée de mur même à grande vitesse.
// - Gravité normale (dir = 1) ou inversée (dir = -1).
// Convention : "toucher" (bords alignés) n'est PAS "chevaucher".

import { LAYER, DETECTS } from "./layers.js";

/**
 * @typedef {{x:number, y:number, w:number, h:number}} Rect
 */

/**
 * Deux rectangles se chevauchent-ils ? (bords simplement collés = non)
 * @param {Rect} a
 * @param {Rect} b
 * @returns {boolean}
 */
export function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Ajoute dans `out` le terrain fixe + les blocs CRUMBLE pas encore effondrés + les portes FERMÉES (solides). */
function pushTerrain(level, state, out) {
  for (const r of level.terrain) if (!r.ghost) out.push(r);                    // un bloc TRAVERSABLE est visible mais intangible
  if (level.traps && state.traps) {
    for (let i = 0; i < level.traps.length; i++) {
      const t = level.traps[i], ts = state.traps[i];
      if (!t.ghost && ((t.type === "CRUMBLE" && ts.state !== "DONE") || (t.type === "DOOR" && ts.state === "CLOSED"))) out.push(t.rect);
    }
  }
}

/**
 * Terrain solide seul (utilisé par les Nettoyeurs, qui ne heurtent que le décor).
 * @param {Object} level
 * @param {Object} state
 * @returns {Rect[]}
 */
export function collectTerrain(level, state) {
  const out = [];
  pushTerrain(level, state, out);
  return out;
}

/**
 * Liste les solides qu'une couche peut percuter, selon son masque.
 * Ordre déterministe : terrain puis carcasses (de la plus ancienne à la plus récente).
 * Les carcasses sont de simples rectangles statiques : c'est ce qui en fait des plateformes.
 * @param {{terrain: Rect[]}} level
 * @param {{carcasses: Rect[]}} state
 * @param {number} layer Couche de l'entité qui se déplace (ex. LAYER.ROBOT).
 * @param {Object|null} [exclude] Carcasse à ne pas inclure (celle qui se déplace elle-même).
 * @returns {Rect[]}
 */
export function collectSolids(level, state, layer, exclude = null) {
  const mask = DETECTS[layer];
  const out = [];
  if (mask & LAYER.TERRAIN) pushTerrain(level, state, out);
  if (mask & LAYER.CARCASS) for (const c of state.carcasses) if (c !== exclude) out.push(c);
  // ROBOTS MULTIPLES : les robots en veille (state.others, absent hors de ces niveaux) sont solides pour le robot qui bouge.
  // Pendant qu'un robot en veille est simulé, il occupe state.robot et le robot contrôlé est rangé dans state.others : même règle.
  if (layer === LAYER.ROBOT && state.others) for (const o of state.others) if (o !== exclude) out.push(o);
  // ...et ils ARRÊTENT les carcasses (qui tombent ou qu'on pousse) : une carcasse peut se poser sur la tête d'un robot vivant.
  // Hors de ces niveaux, une carcasse ne voit jamais le robot (layers.js) : comportement historique inchangé.
  if (layer === LAYER.CARCASS && state.others) {
    if (state.robot && state.robot !== exclude) out.push(state.robot);
    for (const o of state.others) if (o !== exclude) out.push(o);
  }
  return out;
}

/**
 * Renvoie les rectangles de `list` qui chevauchent `rect` (pour les capteurs :
 * pièges, triggers, porte, purge...). Ordre de `list` conservé.
 * @param {Rect} rect
 * @param {Rect[]} list
 * @returns {Rect[]}
 */
export function queryOverlaps(rect, list) {
  const out = [];
  for (const r of list) if (rectsOverlap(rect, r)) out.push(r);
  return out;
}

/**
 * Calcule jusqu'où le corps peut avancer sur X SANS le déplacer, et ce qui le bloque.
 * Un solide déjà chevauchant AVANT le mouvement est ignoré (pas de blocage éternel).
 * @param {Rect} body
 * @param {number} dx Entier (1/16 px).
 * @param {Rect[]} solids
 * @returns {{allowed:number, blocker:Rect|null}} distance permise (même signe que dx) et premier obstacle.
 */
export function sweepX(body, dx, solids) {
  let allowed = dx;
  let blocker = null;
  if (dx === 0) return { allowed, blocker };
  for (const s of solids) {
    if (!(body.y < s.y + s.h && s.y < body.y + body.h)) continue; // pas dans la même bande Y
    if (dx > 0) {
      const gap = s.x - (body.x + body.w); // distance bord droit -> bord gauche du solide
      if (gap >= 0 && gap < allowed) { allowed = gap; blocker = s; }
    } else {
      const gap = s.x + s.w - body.x; // <= 0 : distance bord gauche -> bord droit du solide
      if (gap <= 0 && gap > allowed) { allowed = gap; blocker = s; }
    }
  }
  return { allowed, blocker };
}

/**
 * Déplace le corps sur l'axe X.
 * @param {Rect} body Modifié en place.
 * @param {number} dx Entier (1/16 px).
 * @param {Rect[]} solids
 * @returns {number} 0 si libre, sinon le signe (-1 / 1) de la direction bloquée.
 */
export function moveX(body, dx, solids) {
  if (dx === 0) return 0;
  const { allowed } = sweepX(body, dx, solids);
  body.x += allowed;
  return allowed !== dx ? Math.sign(dx) : 0;
}

/**
 * Déplace le corps sur l'axe Y (mêmes règles que moveX).
 * @param {Rect} body
 * @param {number} dy
 * @param {Rect[]} solids
 * @returns {number} 0 si libre, sinon le signe de la direction bloquée.
 */
export function moveY(body, dy, solids) {
  if (dy === 0) return 0;
  let allowed = dy;
  for (const s of solids) {
    if (!(body.x < s.x + s.w && s.x < body.x + body.w)) continue;
    if (dy > 0) {
      const gap = s.y - (body.y + body.h);
      if (gap >= 0 && gap < allowed) allowed = gap;
    } else {
      const gap = s.y + s.h - body.y;
      if (gap <= 0 && gap > allowed) allowed = gap;
    }
  }
  body.y += allowed;
  return allowed !== dy ? Math.sign(dy) : 0;
}

/**
 * Mouvement complet : X d'abord, puis Y (ordre fixe = déterminisme).
 * @param {Rect} body
 * @param {number} dx
 * @param {number} dy
 * @param {Rect[]} solids
 * @returns {{hitX:number, hitY:number}} signes des directions bloquées (0 = libre).
 */
export function moveBody(body, dx, dy, solids) {
  const hitX = moveX(body, dx, solids);
  const hitY = moveY(body, dy, solids);
  return { hitX, hitY };
}

/**
 * Le corps est-il "posé" ? Un solide est collé juste dans le sens de la gravité,
 * et chevauche le corps horizontalement. Fonctionne pour les deux gravités :
 * avec dir = -1, le "sol" est un plafond.
 * @param {Rect} body
 * @param {1|-1} gravityDir
 * @param {Rect[]} solids
 * @returns {boolean}
 */
export function isGrounded(body, gravityDir, solids) {
  for (const s of solids) {
    if (!(body.x < s.x + s.w && s.x < body.x + body.w)) continue;
    if (gravityDir > 0 ? s.y === body.y + body.h : s.y + s.h === body.y) return true;
  }
  return false;
}

/**
 * Un tick de physique pour un corps avec vitesse : gravité, déplacement, annulation de
 * la vitesse contre les obstacles, détection du sol.
 * @param {Rect & {vx:number, vy:number}} body
 * @param {1|-1} gravityDir
 * @param {number} gravity Accélération (1/16 px par tick²), entier positif.
 * @param {number} maxFall Vitesse de chute max (1/16 px par tick), entier positif.
 * @param {Rect[]} solids
 * @returns {{hitX:number, hitY:number, grounded:boolean}}
 */
export function integrateBody(body, gravityDir, gravity, maxFall, solids) {
  body.vy += gravity * gravityDir;
  if (body.vy > maxFall) body.vy = maxFall;
  if (body.vy < -maxFall) body.vy = -maxFall;
  const { hitX, hitY } = moveBody(body, body.vx, body.vy, solids);
  if (hitX) body.vx = 0;
  if (hitY) body.vy = 0;
  return { hitX, hitY, grounded: isGrounded(body, gravityDir, solids) };
}
