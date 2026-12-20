import test from "node:test";
import assert from "node:assert/strict";
import { px, SUB, CLEANER_RETARGET_TICKS } from "../src/core/constants.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, destroyCarcass } from "../src/core/game.js";
import { getGrid, findPath, cellOf, cellCenter, nearestPassable, NAV_CELL } from "../src/core/nav.js";

const base = {
  id: "t", width: 1280, entry: { x: 100, y: 640 }, exit: { x: 1200, y: 100, w: 20, h: 20 },
  terrain: [{ x: 0, y: 680, w: 1280, h: 40 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 0, y: 0, w: 1280, h: 20 }],
};
const mkLevel = (extra) => buildLevel({ ...base, ...extra, terrain: [...base.terrain, ...(extra.terrain || [])] });
const goalAt = (grid, idx) => { const g = new Uint8Array(grid.cols * grid.rows); g[idx] = 1; return g; };
const grid0 = (level, w = 44, h = 52, safe = null) => getGrid(level, { traps: [] }, px(w), px(h), safe);

test("grille : la taille du CORPS compte (couloir de 48 px : le Janitor passe, le Warden non)", () => {
  // Deux blocs laissent un passage de 48 px de haut à y 300..348. (La grille de 16 px est prudente :
  // un corps a besoin d'environ sa taille + 12 px de marge pour être jugé "passant".)
  const level = mkLevel({ terrain: [{ x: 500, y: 20, w: 40, h: 280 }, { x: 500, y: 348, w: 40, h: 332 }] });
  const st = { traps: [] };
  const small = getGrid(level, st, px(36), px(36), null);
  const big = getGrid(level, st, px(44), px(52), null);
  const probe = (g) => g.pass[cellOf(g, px(520), px(328))];
  assert.equal(probe(small), 1);
  assert.equal(probe(big), 0);
  const a = findPath(small, cellOf(small, px(300), px(328)), goalAt(small, cellOf(small, px(800), px(328))));
  const b = findPath(big, cellOf(big, px(300), px(328)), goalAt(big, cellOf(big, px(800), px(328))));
  assert.ok(a && a.length > 0);
  assert.equal(b, null);                              // inaccessible pour le gros corps
});

test("chemin : contourne un mur, plus long que la ligne droite, mêmes résultats à chaque appel", () => {
  const level = mkLevel({ terrain: [{ x: 600, y: 20, w: 40, h: 520 }] }); // mur du plafond jusqu'à y=540
  const g = grid0(level);
  const s = cellOf(g, px(400), px(300)), e = cellOf(g, px(800), px(300));
  const p1 = findPath(g, s, goalAt(g, e)), p2 = findPath(g, s, goalAt(g, e));
  assert.ok(p1);
  assert.deepEqual(p1, p2);
  assert.ok(p1.length > 25 + 10, `chemin de ${p1.length} cellules`);   // plus de 400 px / 16 = 25
  assert.ok(p1.some((i) => cellCenter(g, i).y > px(540)));            // passe sous le mur
  assert.equal(p1.at(-1), e);
  for (const i of p1) assert.equal(g.pass[i], 1);                      // ne traverse jamais un obstacle
});

test("chemin : pas de coin coupé en diagonale", () => {
  const g = { cols: 3, rows: 3, pass: Uint8Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]) };
  assert.equal(findPath(g, 0, goalAt(g, 8)), null);                   // 3 cellules en diagonale pure : interdit
  const g2 = { cols: 3, rows: 3, pass: Uint8Array.from([1, 1, 0, 1, 1, 0, 0, 0, 1]) };
  assert.equal(findPath(g2, 0, goalAt(g2, 4)).length, 1);             // diagonale OK si les 2 côtés sont libres
});

test("chemin : départ = but -> [], inaccessible -> null, départ bloqué -> null", () => {
  const g = { cols: 3, rows: 1, pass: Uint8Array.from([1, 0, 1]) };
  assert.deepEqual(findPath(g, 0, goalAt(g, 0)), []);
  assert.equal(findPath(g, 0, goalAt(g, 2)), null);
  assert.equal(findPath(g, 1, goalAt(g, 2)), null);
});

test("nearestPassable : retrouve la cellule libre la plus proche", () => {
  const g = { cols: 5, rows: 1, pass: Uint8Array.from([0, 0, 0, 1, 0]) };
  assert.equal(nearestPassable(g, 0), 3);
  assert.equal(nearestPassable(g, 3), 3);
});

test("périmètre de sécurité : ses cellules sont interdites, le chemin le contourne", () => {
  const level = mkLevel({});
  const safe = { x: px(400), y: px(640), r: px(150) };
  const g = grid0(level, 44, 52, safe);
  assert.equal(g.pass[cellOf(g, px(400), px(600))], 0);
  assert.equal(g.pass[cellOf(g, px(400), px(300))], 1);
  const p = findPath(g, cellOf(g, px(200), px(580)), goalAt(g, cellOf(g, px(600), px(580))));
  assert.ok(p);
  for (const i of p) { const c = cellCenter(g, i); assert.ok(Math.hypot(c.x - safe.x, c.y - safe.y) >= safe.r); }
});

test("bloc friable effondré : le décor change, la grille (cache) est recalculée et un passage s'ouvre", () => {
  // Une "porte" CRUMBLE ferme entièrement un passage vertical.
  const level = mkLevel({
    terrain: [{ x: 600, y: 20, w: 40, h: 300 }, { x: 600, y: 420, w: 40, h: 260 }],
    traps: [{ id: "door", type: "CRUMBLE", rect: { x: 600, y: 320, w: 40, h: 100 } }],
  });
  const st = { traps: [{ state: "IDLE" }] };
  const closed = getGrid(level, st, px(44), px(52), null);
  const s = cellOf(closed, px(400), px(370)), e = cellOf(closed, px(800), px(370));
  assert.equal(findPath(closed, s, goalAt(closed, e)), null);
  st.traps[0].state = "DONE";
  const open = getGrid(level, st, px(44), px(52), null);
  assert.notEqual(open, closed);
  assert.ok(findPath(open, s, goalAt(open, e)));
});

// ===================== NETTOYEURS =====================
const step = (c, i = 0) => stepGame(c.state, c.level, i, c.events);
const run = (c, n, i = 0) => { for (let k = 0; k < n; k++) step(c, i); };
function setup(extra) {
  const level = mkLevel(extra);
  const events = [];
  return { level, events, state: createGame(level, events) };
}
let nid = 700;
const carcass = (c, x, y) => {
  const k = { id: nid++, chassis: "RUNNER", x: px(x), y: px(y), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  c.state.carcasses.push(k); return k;
};
// Mur du plafond jusqu'à y=560, ouverture sous le mur (hauteur 120 px).
const WALL = [{ x: 600, y: 20, w: 40, h: 540 }];

test("Warden : trouve une carcasse DERRIÈRE un mur en le contournant, la nettoie, puis rentre", () => {
  const c = setup({ terrain: WALL, cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 900, y: 300 }, speed: 3, detectionRadius: 900, cleanDurationTicks: 30 }] });
  const k = carcass(c, 300, 640);
  let guard = 0;
  while (c.state.cleaners[0].state !== "CLEANING" && guard++ < 1500) step(c);
  assert.equal(c.state.cleaners[0].state, "CLEANING", "le Warden est resté coincé contre le mur");
  assert.equal(k.phase, "CLEANING");
  guard = 0;
  while (c.state.cleaners[0].state !== "HUNTING" && guard++ < 1500) step(c);        // LEAVING -> retour au poste
  assert.equal(c.state.cleaners[0].x, c.level.cleaners[0].home.x);
  assert.equal(c.state.cleaners[0].y, c.level.cleaners[0].home.y);
  assert.ok(c.events.some((e) => e.type === "carcassDestroyed" && e.reason === "CLEANER"));
});

test("Warden : poursuit le joueur derrière un mur et le rattrape", () => {
  const c = setup({ terrain: WALL, cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 900, y: 300 }, speed: 3, detectionRadius: 900, targetPriority: "PLAYER_ONLY" }] });
  c.state.robot.x = px(300); c.state.robot.y = px(640);
  let guard = 0;
  while (c.state.deaths === 0 && guard++ < 1500) step(c);
  assert.equal(c.state.deaths, 1);
  assert.equal(c.events.find((e) => e.type === "robotDied").cause, "WARDEN");
});

test("Warden : se déplace sans traverser le décor, jamais, sur toute une poursuite", () => {
  const c = setup({ terrain: WALL, cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 900, y: 300 }, speed: 3, detectionRadius: 900, targetPriority: "PLAYER_ONLY" }] });
  c.state.robot.x = px(300); c.state.robot.y = px(640);
  const def = c.level.cleaners[0];
  for (let i = 0; i < 600; i++) {
    step(c);
    const cs = c.state.cleaners[0];
    for (const t of c.level.terrain) {
      const overlap = cs.x < t.x + t.w && t.x < cs.x + def.w && cs.y < t.y + t.h && t.y < cs.y + def.h;
      assert.equal(overlap, false, `tick ${i} : le Warden est dans un mur`);
    }
  }
});

test("Janitor : rentre au poste en contournant un mur après le nettoyage", () => {
  const c = setup({ terrain: WALL, cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 900, y: 300 }, speed: 3, detectionRadius: 900, cleanDurationTicks: 20 }] });
  carcass(c, 300, 640);
  let guard = 0, sawLeaving = false;
  while (guard++ < 3000) { step(c); const s = c.state.cleaners[0].state; if (s === "LEAVING") sawLeaving = true; if (sawLeaving && s === "HUNTING") break; }
  assert.equal(sawLeaving, true);
  assert.equal(c.state.cleaners[0].x, c.level.cleaners[0].home.x);
});

test("Nettoyeur : carcasse inaccessible (emmurée) -> pas de plantage, il reste utilisable", () => {
  const c = setup({
    terrain: [{ x: 400, y: 560, w: 20, h: 120 }, { x: 520, y: 560, w: 20, h: 120 }, { x: 400, y: 540, w: 140, h: 20 }],
    cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 900, y: 300 }, speed: 3, detectionRadius: 900 }],
  });
  carcass(c, 440, 640);                                          // dans une niche fermée
  run(c, 600);
  assert.ok(c.state.cleaners[0].state === "HUNTING" || c.state.cleaners[0].state === "CLEANING");
});

test("cible déplacée : le chemin est recalculé", () => {
  const c = setup({ terrain: WALL, cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 900, y: 300 }, speed: 3, detectionRadius: 900, targetPriority: "PLAYER_ONLY" }] });
  c.state.robot.x = px(300); c.state.robot.y = px(640);
  run(c, 60);
  const key1 = c.state.cleaners[0].goalKey;
  c.state.robot.x = px(1100);                                    // le joueur "saute" à l'autre bout
  run(c, 30);
  assert.notEqual(c.state.cleaners[0].goalKey, key1);
});

test("performance : un calcul de chemin sur toute la grille reste très rapide", () => {
  const level = mkLevel({ terrain: WALL });
  const g = grid0(level);
  const s = cellOf(g, px(400), px(300)), e = cellOf(g, px(800), px(300));
  const t0 = Date.now();
  for (let i = 0; i < 200; i++) findPath(g, s, goalAt(g, e));
  const avg = (Date.now() - t0) / 200;
  assert.ok(avg < 5, `${avg} ms par chemin`);
});

// ===================== ACTUALISATION DE LA CIBLE =====================
const parked = (extra = {}) => ({ id: "w", behavior: "WARDEN", home: { x: 600, y: 560 }, speed: 0, detectionRadius: 900, ...extra }); // immobile : on teste le CHOIX seul

test("cible : une carcasse plus proche qui apparaît devient la cible en moins de 30 ticks (les verrous suivent)", () => {
  const c = setup({ cleaners: [parked()] });
  const a = carcass(c, 200, 640);
  run(c, 2);
  assert.equal(c.state.cleaners[0].targetId, a.id);
  const b = carcass(c, 700, 640);                      // plus proche du Warden
  let n = 0;
  while (c.state.cleaners[0].targetId !== b.id && n++ < 100) run(c, 1);
  assert.equal(c.state.cleaners[0].targetId, b.id);
  assert.ok(n <= CLEANER_RETARGET_TICKS + 1, `changement après ${n} ticks`);
  assert.equal(a.claimedBy, null);                     // l'ancienne est libérée
  assert.equal(b.claimedBy, 1);                        // la nouvelle est verrouillée
});

test("cible : pas d'hésitation entre deux carcasses à égale distance (hystérésis)", () => {
  const c = setup({ cleaners: [parked()] });
  carcass(c, 410, 640); carcass(c, 810, 640);          // distances égales de part et d'autre du Warden
  run(c, 3);
  let changes = 0, last = c.state.cleaners[0].targetId;
  for (let i = 0; i < 400; i++) { run(c, 1); const t = c.state.cleaners[0].targetId; if (t !== last) { changes++; last = t; } }
  assert.equal(changes, 0);
});

test("cible : 'la plus proche' se mesure PAR LE CHEMIN, pas à vol d'oiseau", () => {
  // Un mur plein (sauf en haut) sépare le Warden de la carcasse A, pourtant très proche à vol d'oiseau.
  const c = setup({
    terrain: [{ x: 600, y: 140, w: 40, h: 540 }],
    cleaners: [parked({ home: { x: 520, y: 560 } })],
  });
  const a = carcass(c, 650, 640);                      // juste derrière le mur (~120 px à vol d'oiseau)
  const b = carcass(c, 250, 640);                      // du bon côté (~280 px)
  run(c, 3);
  assert.equal(c.state.cleaners[0].targetId, b.id, "il a visé la carcasse derrière le mur");
  destroyCarcass(c.state, b, "TEST", c.events);        // plus d'autre choix : A reste atteignable en contournant par le haut
  let n = 0;
  while (c.state.cleaners[0].targetId !== a.id && n++ < 100) run(c, 1);
  assert.equal(c.state.cleaners[0].targetId, a.id);
});

test("cible : un Warden en mouvement bifurque vers une carcasse plus proche apparue en chemin", () => {
  const c = setup({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 1000, y: 560 }, speed: 2, detectionRadius: 1200, cleanDurationTicks: 50 }] });
  const far = carcass(c, 150, 640);
  run(c, 90);                                          // il a fait route vers la lointaine
  assert.equal(c.state.cleaners[0].targetId, far.id);
  const near = carcass(c, 760, 640);                   // apparaît devant lui
  run(c, CLEANER_RETARGET_TICKS + 2);
  assert.equal(c.state.cleaners[0].targetId, near.id);
});

test("cible : jamais une carcasse déjà verrouillée par un autre Nettoyeur ni une carcasse immunisée", () => {
  const c = setup({ cleaners: [
    { id: "j", behavior: "JANITOR", home: { x: 400, y: 600 }, speed: 0, detectionRadius: 120 },
    parked({ home: { x: 500, y: 560 } }),
  ] });
  const a = carcass(c, 420, 640);                      // proche des deux ; le Janitor (1er) la verrouille
  const b = carcass(c, 900, 640);
  run(c, 3);
  assert.equal(a.claimedBy, 1);
  assert.equal(c.state.cleaners[1].targetId, b.id);    // le Warden prend l'autre
  b.immuneUntilTick = c.state.tick + 100;              // immunisée : plus ciblable
  run(c, CLEANER_RETARGET_TICKS + 1);
  const t = c.state.cleaners[1].targetId;               // plus de carcasse éligible : CARCASS_FIRST se rabat sur le joueur
  assert.notEqual(t, a.id);
  assert.notEqual(t, b.id);
  assert.equal(t, -1);
});
