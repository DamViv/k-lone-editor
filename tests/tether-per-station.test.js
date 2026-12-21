// FIL PAR STATION et DÉMARRAGE SANS ROBOT (21/12/2026, docs/ETUDE-FIL-PAR-STATION.md). Règles du moteur dans des salles construites
// en mémoire (aucun fichier de niveau ouvert ni joué) ; chaque règle a son DÉFAUT RÉINTRODUIT (copie du moteur) que le test voit.
//  1. un robot d'une station SANS fil n'est pas contraint, à côté d'un robot en laisse qui l'est ;
//  2. un robot en laisse POUSSÉ par un robot libre s'arrête au bout de son fil ;
//  3. la carcasse d'une station sans fil n'a pas de fil gris (`tie`), celle d'une station à fil en a un ;
//  4. règle 3 : une longueur par station ÉGALE à celle du niveau donne exactement les mêmes hashes que le champ absent ;
//  5. sans robot pré-imprimé, la partie démarre figée, puis la première impression compte dans la réserve.
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";

const real = await engine();
const { RIGHT, SUICIDE, SWAP } = real.INPUT;
const px = (n) => n * 16;
const FLOOR = { x: 0, y: 640, w: 2000, h: 80 };

/** Salle plate de 2000 px, sortie au bout ; `stations` en px (coin haut-gauche de la case du robot). */
const room = (stations, extra = {}) => ({
  id: "fil-par-station", width: 2000, seed: 1, exit: { x: 1940, y: 560, w: 40, h: 80 }, terrain: [{ ...FLOOR }],
  stations, budget: { total: 0 }, ...extra,
});
/** Distance horizontale (1/16 px) entre le centre d'un corps et l'accroche de la station n°i. */
const reachOf = (level, b, i) => Math.abs(b.x + b.w / 2 - (level.stations[i].spawn.x + px(12)));
/** Joue `n` ticks avec l'entrée `input` ; renvoie les événements. */
function run(E, s, level, input, n) { const ev = []; for (let k = 0; k < n; k++) stepGame(E, s, level, input, ev); return ev; }
const stepGame = (E, s, level, input, ev) => E.stepGame(s, level, input, ev);
const bodyOf = (s, level, i) => [s.robot, ...s.others].find((b) => b && b.id === s.stations[i].robot);

// ------------------------------------------------------------------ 1. libre à côté d'un robot en laisse
function freeBesideTied(E) {
  const level = E.buildLevel(room([{ id: "lib", x: 1000, y: 600, bodies: ["RUNNER"], pre: "RUNNER", tether: null }, { id: "fil", x: 300, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], { tether: { length: 120 } }));
  const s = E.createGame(level);
  run(E, s, level, RIGHT, 240);
  const free = bodyOf(s, level, 0);
  assert.ok(reachOf(level, free, 0) > px(400), `robot libre contraint : ${reachOf(level, free, 0) / 16} px de sa station`);
  run(E, s, level, SWAP, 1); run(E, s, level, 0, 1);
  assert.equal(s.robot.id, s.stations[1].robot, "SWAP : le robot en laisse est pris en main");
  run(E, s, level, RIGHT, 240);
  assert.ok(reachOf(level, s.robot, 1) <= px(120), `robot en laisse au-delà de son fil : ${reachOf(level, s.robot, 1) / 16} px`);
  assert.ok(reachOf(level, s.robot, 1) > px(100), "robot en laisse : il va jusqu'au bout de son fil");
}
test("fil par station : un robot d'une station sans fil n'est pas contraint, celui d'une station à fil l'est", () => freeBesideTied(real));
test("fil par station : défaut réintroduit (station sans fil traitée comme à fil) vu", async () => {
  const M = await mutant("fps-libre-contraint", [["tether.js", "  if (i < 0 || stationTether(level, i) === null) return null;            // FIL PAR STATION : station sans fil = corps libre\n", "  if (i < 0) return null;\n"],
    ["tether.js", "  return s && s.tether !== undefined ? s.tether : level.tether.length;", "  return level.tether.length || 120 * 16;"]]);
  assert.throws(() => freeBesideTied(M));
});

// ------------------------------------------------------------------ 2. robot en laisse poussé par un robot libre
function pushedTied(E) {
  const level = E.buildLevel(room([{ id: "lib", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER", tether: null }, { id: "fil", x: 200, y: 600, bodies: ["RUNNER"], pre: "RUNNER", tether: 120 }]));
  const s = E.createGame(level);
  let most = 0;
  for (let k = 0; k < 300; k++) { run(E, s, level, RIGHT, 1); most = Math.max(most, reachOf(level, bodyOf(s, level, 1), 1)); }
  assert.ok(most <= px(120), `robot en laisse poussé au-delà de son fil : ${most / 16} px`);
  assert.ok(most > px(60), "le robot libre l'a bien poussé");
  assert.ok(s.robot.x < bodyOf(s, level, 1).x, "le robot libre reste derrière, bloqué comme contre un mur");
}
test("fil par station : un robot en laisse poussé par un robot libre s'arrête au bout de son fil", () => pushedTied(real));
test("fil par station : défaut réintroduit (poussée sans limite du fil) vu", async () => {
  const M = await mutant("fps-poussee", [["carcasses.js", "(isIdle || (isCarcass && blocker.tie !== undefined)) && level.tether ?", "false ?"]]);
  assert.throws(() => pushedTied(M));
});

// ------------------------------------------------------------------ 3. carcasses : fil gris seulement pour une station à fil
function carcassRopes(E) {
  const level = E.buildLevel(room([{ id: "lib", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER", tether: null }, { id: "fil", x: 600, y: 600, bodies: ["RUNNER"], pre: "RUNNER", tether: 300 }]));
  const s = E.createGame(level);
  run(E, s, level, RIGHT, 20); run(E, s, level, SUICIDE, 1); run(E, s, level, 0, 2);
  assert.equal(s.carcasses.length, 1);
  assert.equal(s.carcasses[0].tie, undefined, "carcasse d'une station sans fil : pas de fil gris");
  assert.equal(s.carcasses[0].wrap, undefined);
  run(E, s, level, SWAP, 1); run(E, s, level, 0, 1);
  run(E, s, level, RIGHT, 10); run(E, s, level, SUICIDE, 1); run(E, s, level, 0, 2);
  const tied = s.carcasses.filter((c) => c.tie !== undefined);
  assert.equal(tied.length, 1, "carcasse d'une station à fil : elle garde son fil");
  assert.equal(tied[0].tie, 1);
}
test("fil par station : carcasse d'une station sans fil sans fil gris, d'une station à fil avec", () => carcassRopes(real));
test("fil par station : défaut réintroduit (toute carcasse reçoit un fil) vu", async () => {
  const M = await mutant("fps-carcasse", [["tether.js", "  if (i < 0 || stationTether(level, i) === null) return;               // station sans fil : carcasse libre, sans fil gris\n", "  if (i < 0) return;\n"]]);
  assert.throws(() => carcassRopes(M));
});

// ------------------------------------------------------------------ 4. règle 3 : champ par station égal au niveau = mêmes hashes
function sameHashes(E) {
  const st = (t) => [{ id: "a", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER", ...t }, { id: "b", x: 400, y: 600, bodies: ["RUNNER", "SHIELD"], ...t }];
  const without = E.buildLevel(room(st({}), { tether: { length: 300 }, budget: { total: 2 } }));
  const explicit = E.buildLevel(room(st({ tether: 300 }), { tether: { length: 300 }, budget: { total: 2 } }));
  const script = [[RIGHT, 200], [SUICIDE, 1], [0, 40], [real.printerBit(1) | real.selectBit(1), 1], [0, 60], [RIGHT, 120]];
  const play = (level) => { const s = E.createGame(level), out = []; for (const [inp, n] of script) for (let k = 0; k < n; k++) { E.stepGame(s, level, inp, []); out.push(E.hashState(s)); } return out; };
  const a = play(without), b = play(explicit);
  assert.equal(a.length, b.length);
  for (let k = 0; k < a.length; k++) assert.equal(b[k], a[k], `tick ${k + 1} : hash différent`);
}
test("fil par station (règle 3) : une longueur par station égale à celle du niveau redonne exactement les mêmes hashes", () => sameHashes(real));
test("fil par station : défaut réintroduit (longueur par station lue en px au lieu de 1/16 px) vu", async () => {
  const M = await mutant("fps-unite", [["loader.js", "tether: s.tether === null ? null : px(s.tether)", "tether: s.tether === null ? null : s.tether"]]);
  assert.throws(() => sameHashes(M));
});

// ------------------------------------------------------------------ 5. démarrage sans robot pré-imprimé
function emptyStart(E) {
  const level = E.buildLevel(room([{ id: "a", x: 100, y: 600, bodies: ["RUNNER", "SHIELD"] }, { id: "b", x: 400, y: 600, bodies: ["VACUUM"] }], { budget: { total: 2 } }));
  const s = E.createGame(level);
  assert.equal(s.phase, "WAITING", "partie figée au départ");
  assert.equal(s.robot, null, "aucun robot au départ");
  const h0 = E.hashState(s);
  run(E, s, level, RIGHT, 30);
  assert.equal(s.tick, 0, "figée : aucun tick consommé sans ordre d'impression");
  assert.equal(E.hashState(s), h0, "figée : état inchangé");
  run(E, s, level, E.printerBit(0) | E.selectBit(1), 1);
  assert.deepEqual(s.budget, { total: 1 }, "la première impression compte dans la réserve");
  run(E, s, level, 0, 80);
  assert.equal(s.phase, "PLAYING");
  assert.equal(s.robot && s.robot.chassis, "SHIELD", "le corps choisi sort de la station");
  assert.equal(s.stations[0].robot, s.robot.id, "il appartient à sa station");
  const c = E.cloneState(s);
  run(E, s, level, RIGHT, 20); run(E, c, level, RIGHT, 20);
  assert.equal(E.hashState(c), E.hashState(s), "déterminisme : la copie suit la même partie");
}
test("démarrage sans robot : partie figée, puis première impression décomptée et robot à sa station", () => emptyStart(real));
test("démarrage sans robot : défaut réintroduit (robot imprimé d'office au départ) vu", async () => {
  const M = await mutant("fps-depart", [["game.js", "const empty = !!level.stations && state.printer < 0;", "const empty = false; if (state.printer < 0) state.printer = 0;"]]);
  await assert.rejects(async () => emptyStart(M));
});
