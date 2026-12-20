// Navigation des Nettoyeurs : grille + plus court chemin (Dijkstra) DÉTERMINISTE.
//
// Principe :
//  - Le monde est découpé en cellules de 16 px. Une cellule est "praticable" pour un Nettoyeur
//    si SON CORPS (sa taille réelle, centré sur la cellule) ne touche aucun terrain : un Warden
//    large ne passe donc pas dans un couloir où un Janitor plus petit passe.
//  - Les cellules du périmètre de sécurité du spawn sont interdites (le chemin les CONTOURNE
//    au lieu de buter dessus).
//  - Déplacements à 8 directions ; une diagonale est interdite si elle "coupe un coin"
//    (les 2 cellules orthogonales doivent être praticables) : le corps ne frotte jamais un angle.
//  - Aucun hasard, aucune flottante : coûts entiers (10 / 14), départage par numéro de cellule.
//    Même état -> même chemin, partout (navigateur, Android, solveur sous Node).
//  - La grille ne dépend que du niveau, de la taille du corps, du rayon de sécurité et des blocs
//    friables déjà effondrés : elle est mise en cache et recalculée seulement quand ça change.

import { SUB, LOGICAL_H } from "./constants.js";
import { rectsOverlap, collectTerrain } from "./physics.js";

/** Taille d'une cellule : 16 px (en unités de simulation). */
export const NAV_CELL = 16 * SUB;
const HALF = NAV_CELL / 2;

const cache = new WeakMap();   // level -> Map(clé -> grille)

/**
 * Empreinte des blocs friables effondrés et des portes (ouvertes/fermées) : change quand le décor change (donc la grille aussi).
 * @param {Object} level
 * @param {Object} state
 * @returns {string}
 */
export function navKey(level, state) {
  let k = "";
  const traps = level.traps || [];
  for (let i = 0; i < traps.length; i++) {
    if (traps[i].type === "CRUMBLE") k += state.traps[i].state === "DONE" ? "1" : "0";
    else if (traps[i].type === "DOOR") k += state.traps[i].state === "CLOSED" ? "C" : "O";
  }
  return k;
}

/**
 * Grille de praticabilité pour un corps w x h.
 * @param {Object} level
 * @param {Object} state
 * @param {number} w Largeur du corps (unités).
 * @param {number} h Hauteur du corps (unités).
 * @param {{x:number,y:number,r:number}|null} safe Zone interdite (cercle) ou null.
 * @returns {{cols:number, rows:number, pass:Uint8Array}}
 */
export function getGrid(level, state, w, h, safe) {
  let perLevel = cache.get(level);
  if (!perLevel) { perLevel = new Map(); cache.set(level, perLevel); }
  const ck = `${w}x${h}|${safe ? safe.x + "," + safe.y + "," + safe.r : 0}|${navKey(level, state)}`;
  const hit = perLevel.get(ck);
  if (hit) return hit;
  if (perLevel.size > 64) perLevel.clear();

  const cols = Math.ceil(level.width / NAV_CELL);
  const rows = Math.ceil((LOGICAL_H * SUB) / NAV_CELL);
  const pass = new Uint8Array(cols * rows);
  const terrain = collectTerrain(level, state);
  const worldW = level.width, worldH = LOGICAL_H * SUB;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = c * NAV_CELL + HALF, cy = r * NAV_CELL + HALF;
      const body = { x: cx - w / 2, y: cy - h / 2, w, h };
      if (body.x < 0 || body.y < 0 || body.x + w > worldW || body.y + h > worldH) continue;
      if (safe) {
        const dx = cx - safe.x, dy = cy - safe.y;
        if (dx * dx + dy * dy < safe.r * safe.r) continue;
      }
      let ok = true;
      for (const t of terrain) if (rectsOverlap(body, t)) { ok = false; break; }
      if (ok) pass[r * cols + c] = 1;
    }
  }
  const grid = { cols, rows, pass };
  perLevel.set(ck, grid);
  return grid;
}

/** Cellule contenant le point (x,y). */
export function cellOf(grid, x, y) {
  const c = Math.min(grid.cols - 1, Math.max(0, Math.floor(x / NAV_CELL)));
  const r = Math.min(grid.rows - 1, Math.max(0, Math.floor(y / NAV_CELL)));
  return r * grid.cols + c;
}

/** Centre (x,y) d'une cellule. */
export function cellCenter(grid, idx) {
  return { x: (idx % grid.cols) * NAV_CELL + HALF, y: Math.floor(idx / grid.cols) * NAV_CELL + HALF };
}

/** Cellule praticable la plus proche de `idx` (elle-même si elle l'est). -1 si aucune. */
export function nearestPassable(grid, idx) {
  if (grid.pass[idx]) return idx;
  const c0 = idx % grid.cols, r0 = Math.floor(idx / grid.cols);
  const maxR = Math.max(grid.cols, grid.rows);
  for (let rad = 1; rad <= maxR; rad++) {
    let best = -1, bestD = Infinity;
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || c < 0 || r >= grid.rows || c >= grid.cols) continue;
        const i = r * grid.cols + c;
        if (!grid.pass[i]) continue;
        const d = dr * dr + dc * dc;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

const DIRS = [[-1, 0, 10], [1, 0, 10], [0, -1, 10], [0, 1, 10], [-1, -1, 14], [1, -1, 14], [-1, 1, 14], [1, 1, 14]];
const KEY = 1048576; // 2^20 : clé de tas = coût * KEY + index (tout en entiers exacts)

/**
 * Dijkstra interne. Sans `goal` : calcule la distance vers TOUTES les cellules accessibles.
 * @returns {{dist:Int32Array, prev:Int32Array, end:number}} end = cellule-but atteinte, ou -1.
 */
function dijkstra(grid, start, goal) {
  const n = grid.cols * grid.rows;
  const dist = new Int32Array(n).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const heap = [];   // tas binaire de clés numériques
  const push = (k) => { heap.push(k); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p] <= heap[i]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last; let i = 0;
      for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && heap[l] < heap[m]) m = l; if (r < heap.length && heap[r] < heap[m]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; }
    }
    return top;
  };
  dist[start] = 0;
  push(start);
  while (heap.length) {
    const cur = pop() % KEY;
    if (done[cur]) continue;
    done[cur] = 1;
    if (goal && goal[cur]) return { dist, prev, end: cur };
    const c0 = cur % grid.cols, r0 = (cur - c0) / grid.cols;
    for (const [dc, dr, cost] of DIRS) {
      const c = c0 + dc, r = r0 + dr;
      if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) continue;
      const ni = r * grid.cols + c;
      if (!grid.pass[ni] || done[ni]) continue;
      if (dc !== 0 && dr !== 0 && (!grid.pass[r0 * grid.cols + c] || !grid.pass[r * grid.cols + c0])) continue; // pas de coin coupé
      const nd = dist[cur] + cost;
      if (dist[ni] === -1 || nd < dist[ni]) { dist[ni] = nd; prev[ni] = cur; push(nd * KEY + ni); }
    }
  }
  return { dist, prev, end: -1 };
}

/**
 * Plus court chemin (Dijkstra) depuis `start` jusqu'à la première cellule de `goal`.
 * @param {{cols:number, rows:number, pass:Uint8Array}} grid
 * @param {number} start Cellule de départ (praticable).
 * @param {Uint8Array} goal Marqueur (1 = but) par cellule.
 * @returns {number[]|null} cellules à parcourir (départ exclu, but inclus), [] si déjà au but, null si inaccessible.
 */
export function findPath(grid, start, goal) {
  if (start < 0 || !grid.pass[start]) return null;
  if (goal[start]) return [];
  const { prev, end } = dijkstra(grid, start, goal);
  if (end < 0) return null;
  const path = [];
  for (let i = end; i !== start; i = prev[i]) path.push(i);
  return path.reverse();
}

/**
 * Distance (coût 10/14 par cellule) depuis `start` vers chaque cellule ; -1 = inaccessible.
 * Sert à choisir la cible la plus proche PAR LE CHEMIN en un seul calcul.
 * @param {{cols:number, rows:number, pass:Uint8Array}} grid
 * @param {number} start
 * @returns {Int32Array}
 */
export function distanceField(grid, start) {
  if (start < 0 || !grid.pass[start]) return new Int32Array(grid.cols * grid.rows).fill(-1);
  return dijkstra(grid, start, null).dist;
}
