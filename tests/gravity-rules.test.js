// GRAVITÉ SIGNÉE (étape G1, 19/12/2026) : une règle = un test, dans un niveau à plusieurs robots TOUT À L'ENVERS (salles
// construites), et le même test avec l'ancien code non signé réintroduit doit échouer.
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";
import { mirrorLevel } from "./helpers/mirror.js";
import { PILE_SCENES } from "./helpers/gravity-rooms.js";
import { SITES } from "./helpers/gravity-sites.js";

const REAL = await engine();
const site = (n) => SITES.find((s) => s[0] === n)[1];
const scene = (n) => PILE_SCENES.find((s) => s[0] === n);
const CEIL = 80 * 16;                                    // dessous du plafond de la salle retournée (sol 640 → plafond 80)

/** Joue `inputs` sur la salle (retournée si `flip`) ; `each(state)` après chaque tick. */
/** ◀ ↔ ▶ : le miroir a toujours la gravité opposée, ses touches ◀ ▶ sont lues à l'inverse (20/12/2026) ; on les échange. */
const swapLR = (m) => (m & ~3) | (m & 1 ? 2 : 0) | (m & 2 ? 1 : 0);
function run(E, room, inputs, flip, each = () => {}) {
  const level = E.buildLevel(flip ? mirrorLevel(room) : room), s = E.createGame(level, []), ev = [];
  for (const m of inputs) { E.stepGame(s, level, flip ? swapLR(m) : m, ev); each(s); }
  return { s, ev, level };
}
const all = (s) => [s.robot, ...(s.others || [])].filter(Boolean);

/** SAUT INVERSÉ : hauteur du saut (éloignement du support) et écarts dans la pile, tick par tick, à l'endroit et à l'envers. */
function invertedJump(E) {
  const [, room, inputs] = scene("pile qui saute");
  const out = { up: 0, down: 0, gapsA: [], gapsB: [], riseGaps: 0 };
  run(E, room, inputs, false, (s) => {
    out.up = Math.max(out.up, 640 * 16 - (s.robot.y + s.robot.h));
    const [a, b] = s.others.slice().sort((p, q) => q.y - p.y);            // le plus proche du porteur d'abord
    out.gapsA.push([s.robot.y - (a.y + a.h), a.y - (b.y + b.h)]);
    if (s.robot.vy < 0 && (s.robot.y !== a.y + a.h || a.y !== b.y + b.h)) out.riseGaps++;
  });
  run(E, room, inputs, true, (s) => {
    out.down = Math.max(out.down, s.robot.y - CEIL);
    const [a, b] = s.others.slice().sort((p, q) => p.y - q.y);
    out.gapsB.push([a.y - (s.robot.y + s.robot.h), b.y - (a.y + a.h)]);
  });
  return out;
}
test("règle : saut inversé chargé : même hauteur qu'à l'endroit (charge 2 sur 4 = demi-hauteur), passagers levés avec lui", async () => {
  const r = invertedJump(REAL);
  assert.ok(r.up > 0, "le saut a eu lieu");
  assert.equal(r.down, r.up, "même hauteur de saut, à l'envers");
  assert.equal(r.riseGaps, 0, "pendant la montée, les passagers restent posés sur le porteur");
  assert.deepEqual(r.gapsB, r.gapsA, "mêmes écarts dans la pile à chaque tick (la redescente les sépare un peu, dans les deux sens)");
  const m = invertedJump(await mutant("regle-saut", [site("levee-ordre")]));
  assert.notDeepEqual(m.gapsB, m.gapsA, "ancien ordre de levée (non signé) : la pile se comporte autrement à l'envers");
});

/** INERTIE AU DEMI-TOUR sous un plafond bas : les mêmes vitesses de glissement (cv, slip) à chaque tick, à l'envers. */
function uTurn(E) {
  const [, room, inputs] = scene("demi-tour sous le plafond");
  const a = [], b = [];
  run(E, room, inputs, false, (s) => a.push(JSON.stringify(s.others.map((o) => [o.id, o.x, o.cv || 0, o.slip || 0]))));
  run(E, room, inputs, true, (s) => b.push(JSON.stringify(s.others.map((o) => [o.id, o.x, o.cv || 0, o.slip || 0]))));
  return { a, b };
}
test("règle : inertie des passagers au demi-tour sous le plafond : glissement identique à l'endroit et à l'envers", async () => {
  const r = uTurn(REAL);
  assert.ok(r.a.some((l) => JSON.parse(l).some((o) => o[2] !== 0)), "les passagers ont de l'inertie (cv non nul)");
  assert.deepEqual(r.b, r.a, "même inertie, tick par tick");
  const m = uTurn(await mutant("regle-inertie", [site("inertie-ordre")]));
  assert.notDeepEqual(m.b, m.a, "ancien ordre de l'inertie (non signé) : le glissement diffère à l'envers");
});

/** IMPRESSION à l'envers : le corps imprimé apparaît orienté pour la gravité ACTUELLE (collé au plafond de la station). */
function printed(E) {
  const [, room, inputs] = scene("impressions");
  const out = [];
  run(E, room, inputs, true, (s) => { for (const b of all(s)) if (b.id > 0 && !out.some((o) => o[0] === b.id)) out.push([b.id, b.chassis, b.y, b.h]); });
  return out;
}
test("règle : une impression à l'envers fait apparaître le robot orienté pour la gravité actuelle", async () => {
  const p = printed(REAL);
  assert.ok(p.some((x) => x[1] === "VACUUM") && p.some((x) => x[1] === "SHIELD"), `corps imprimés : ${p.map((x) => x[1])}`);
  for (const [id, ch, y] of p) assert.equal(y, CEIL, `robot ${id} (${ch}) collé au plafond`);
  const m = printed(await mutant("regle-impression", [site("station-pose-impression")]));
  assert.ok(m.some((x) => x[2] !== CEIL), "ancien code : l'ASPIRATEUR apparaît décollé du plafond");
});

const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 780, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 760, h: 80 }, { x: 20, y: 0, w: 760, h: 80 }];
const BASE = { width: 800, seed: 1, maxCarcasses: 4, exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: WALLS, traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };

test("règle : un seul robot, imprimante au plafond : sa carcasse tombe toujours VERS LE BAS (écart documenté) ; plusieurs robots : vers le plafond", async () => {
  const solo = { ...BASE, id: "solo", entry: { x: 100, y: 80, gravity: -1 }, terrain: [...WALLS, { x: 20, y: 300, w: 760, h: 340 }], exit: { x: 720, y: 220, w: 40, h: 80 } };   // sol à y 300
  const duo = { ...solo, id: "duo", squad: [{ chassis: "RUNNER", x: 400, y: 80 }] };
  // 25 ticks après la mort : avant la réimpression (36 ticks), qui effacerait une carcasse restée sur l'imprimante
  const fall = (E, room) => { const { s } = run(E, room, [0, 0, 8, ...Array(25).fill(0)], false); return s.carcasses[0]; };
  assert.equal(fall(REAL, solo).y + fall(REAL, solo).h, 300 * 16, "un seul robot : la carcasse est tombée sur le sol");
  assert.equal(fall(REAL, duo).y, 80 * 16, "plusieurs robots : la carcasse reste collée au plafond (gravité du niveau)");
  const m = await mutant("regle-carcasse-solo", [["carcasses.js", "GAME_RULES.carcassFollowsPlayerGravity || state.others ? dirOf(state, c) : 1", "dirOf(state, c)"]]);
  assert.equal(fall(m, solo).y, 80 * 16, "défaut (carcasses toujours à la gravité du joueur) : le niveau à un robot changerait");
  const m2 = await mutant("regle-carcasse-duo", [site("carcasses-sens")]);
  assert.equal(fall(m2, duo).y + fall(m2, duo).h, 300 * 16, "ancien code : la carcasse d'un niveau à plusieurs robots tomberait vers le bas");
});

test("chargeur : robots en veille = UNE seule gravité ; stations au sol ET au plafond permises (gravité par station, 21/12/2026) ; refusées avec le fil", () => {
  const st = (id, x, gravity) => ({ id, x, y: 80, bodies: ["RUNNER"], pre: "RUNNER", ...(gravity ? { gravity } : {}) });
  const room = (stations) => ({ ...BASE, id: "st", stations, budget: { total: 2 } });
  assert.deepEqual(REAL.buildLevel(room([st("A", 100, -1), st("B", 300, -1)])).printers.map((p) => p.gravity), [-1, -1]);
  assert.deepEqual(REAL.buildLevel(room([st("A", 100, -1), st("B", 300)])).printers.map((p) => p.gravity), [-1, 1], "gravité par station");
  assert.throws(() => REAL.buildLevel({ ...room([st("A", 100, -1), st("B", 300)]), tether: { length: 400 } }), /pas encore avec le fil/);
  assert.throws(() => REAL.buildLevel(room([st("A", 100, 2)])), /gravity doit être 1/);
  const sq = { ...BASE, id: "sq", entry: { x: 100, y: 80, gravity: -1 }, squad: [{ chassis: "RUNNER", x: 400, y: 80 }],
    checkpoints: [{ id: "c", rect: { x: 300, y: 80, w: 40, h: 80 }, spawn: { x: 300, y: 600 } }] };
  assert.throws(() => REAL.buildLevel(sq), /même gravité/, "départ au plafond, point de contrôle au sol");
  assert.equal(REAL.buildLevel({ ...sq, checkpoints: [{ ...sq.checkpoints[0], gravity: -1 }] }).printers[1].gravity, -1);
  // un seul robot : départ et points de contrôle peuvent toujours différer (règle d'avant, inchangée)
  assert.doesNotThrow(() => REAL.buildLevel({ ...sq, squad: undefined }));
});
