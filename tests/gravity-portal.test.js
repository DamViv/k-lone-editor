// PORTAILS AVEC UNE PILE (étape G4, 19/12/2026, docs/ETUDE-GRAVITE-PORTAILS.md §9 c) : dans un niveau à plusieurs robots, le
// robot contrôlé passe le portail AVEC ce qu'il porte (décalages fixes) ; un passager qui ne tiendrait pas à l'arrivée reste au
// portail d'entrée (robot → carcasse, carcasse portée → disparaît) ; arrivée prise pendant le passage = toute la pile renvoyée ;
// vitesse horizontale gardée. Une règle = un test, et chaque test échoue quand on réintroduit le défaut (copie de src/core).
// Salles construites seulement (politique du 18/12/2026).
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";

const REAL = await engine();
const rep = (n, m) => Array(n).fill(m);
const [R, SW, X] = [2, 16, 8];
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }, { x: 20, y: 0, w: 1240, h: 40 }];
const EMPTY = { traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };
const PORTALS = [{ id: "A", type: "PORTAL", rect: { x: 300, y: 632, w: 44, h: 8 }, params: { pair: "B" } }, { id: "B", type: "PORTAL", rect: { x: 900, y: 632, w: 44, h: 8 }, params: {} }];
/** BLINDÉ (départ) portant un ASPIRATEUR ; portail A (x 300) → B (x 900). */
const room = (x = {}) => ({ id: "portail-pile", width: 1280, seed: 1, maxCarcasses: 4, entry: { x: 100, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: WALLS, ...EMPTY, roster: ["SHIELD"], squad: [{ chassis: "VACUUM", x: 100, y: 552 }], traps: PORTALS, ...x });
/** Bloc au-dessus de B : le BLINDÉ tient dessous, pas l'ASPIRATEUR qu'il porte. */
const LOW = { x: 880, y: 560, w: 80, h: 25 };
const KILL_RIDER = [SW, 0, X, ...rep(30, 0)];                   // SWAP sur l'ASPIRATEUR, ⏻ : sa carcasse reste sur le BLINDÉ

const TELEPORT = ["gates.js", "      if (kept.length) state.transit.riders =", "      if (false) state.transit.riders ="];
const NO_FIT_CHECK = ["gates.js", "    if (freeExcept(state, level, { x: ax + dx, y: ay + dy1, w: b.w, h: b.h }, skip)) {", "    if (true) {"];
const NO_SEND_BACK = ["gates.js", "    for (const [b, dx, dy0] of riders) { b.x = tr.fx + dx; b.y = tr.fy + dy0; }", ""];
const NO_SPEED = ["gates.js", "    robot.vx = tr.vx; robot.vy", "    robot.vx = 0; robot.vy"];

/** Joue `inputs` ; `each(s, t)` après chaque tick. */
function play(E, json, inputs, each = () => {}) {
  const level = E.buildLevel(json), s = E.createGame(level, []), ev = [];
  inputs.forEach((m, t) => { E.stepGame(s, level, m, ev); each(s, t); });
  return { s, ev, level };
}
const at = (ev, type) => ev.find((e) => e.type === type);

// ---------------------------------------------------------------- pile téléportée
const pileRun = (E) => {
  let gap = null, exitGap = null;
  const r = play(E, room(), rep(220, R), (s) => {
    const o = s.others[0];
    if (gap === null) gap = [o.x - s.robot.x, o.y - s.robot.y];
    if (s.transit === null && exitGap === null && s.robot.x > 800 * 16) exitGap = [o.x - s.robot.x, o.y - s.robot.y];
  });
  return { ...r, gap, exitGap };
};
test("portail : la pile passe avec le robot contrôlé, décalages gardés", async () => {
  const { s, ev, gap, exitGap } = pileRun(REAL);
  assert.ok(at(ev, "gateEnter") && at(ev, "gateExit"), "le BLINDÉ a passé le portail");
  assert.deepEqual(exitGap, gap, "l'ASPIRATEUR est à la même place sur lui à la sortie");
  assert.ok(s.others[0].x > 900 * 16, "l'ASPIRATEUR est de l'autre côté");
  assert.equal(ev.filter((e) => e.type === "robotDied").length, 0);
  const m = pileRun(await mutant("portail-pile", [TELEPORT]));
  assert.ok(m.s.others[0].x < 400 * 16, "défaut « la pile ne passe pas » vu : l'ASPIRATEUR reste au départ");
});

// ---------------------------------------------------------------- passager qui ne tient pas
const noFitRun = (E, inputs) => play(E, room({ terrain: [...WALLS, LOW] }), inputs);
test("portail : un robot porté qui ne tiendrait pas à l'arrivée devient carcasse au portail d'ENTRÉE", async () => {
  const { s, ev } = noFitRun(REAL, rep(220, R));
  const enter = at(ev, "gateEnter"), d = ev.filter((e) => e.type === "robotDied");
  assert.deepEqual(d.map((e) => [e.cause, !!e.idle, e.tick]), [["PORTAL", true, enter.tick]], "mort au départ du passage");
  assert.ok(d[0].x < 350 * 16, "carcasse laissée au portail d'entrée");
  assert.equal(s.others.length, 0);
  assert.ok(s.robot.x > 900 * 16, "le BLINDÉ, lui, est passé");
  const m = noFitRun(await mutant("portail-trop-haut", [NO_FIT_CHECK]), rep(220, R));
  assert.equal(m.ev.filter((e) => e.type === "robotDied").length, 0, "défaut « pas de vérification à l'arrivée » vu");
});
test("portail : une carcasse portée passe si elle tient, DISPARAÎT sinon", async () => {
  const inputs = [...KILL_RIDER, ...rep(200, R)];
  const ok = play(REAL, room(), inputs);
  assert.equal(ok.s.carcasses.length, 1); assert.ok(ok.s.carcasses[0].x > 900 * 16, "carcasse passée avec le BLINDÉ");
  const { s, ev } = noFitRun(REAL, inputs);
  const gone = ev.filter((e) => e.type === "carcassDestroyed");
  assert.deepEqual(gone.map((e) => [e.reason || e.cause, e.tick]), [["PORTAL", at(ev, "gateEnter").tick]]);
  assert.equal(s.carcasses.length, 0);
  const m = noFitRun(await mutant("portail-carcasse-trop-haute", [NO_FIT_CHECK]), inputs);
  assert.equal(m.ev.filter((e) => e.type === "carcassDestroyed").length, 0, "défaut vu");
});

// ---------------------------------------------------------------- sortie occupée pendant le passage
// Porte à tempo (ouverte d'abord) sur B : elle se ferme pendant le passage ; la pile entière revient au portail A.
const DOOR_B = { id: "D", type: "DOOR", rect: { x: 896, y: 540, w: 52, h: 100 }, params: { tempo: 3, tempoShift: true } };
const blockedRun = (E) => {
  let before = null;
  const r = play(E, room({ traps: [...PORTALS, DOOR_B] }), [...rep(60, 0), ...rep(150, R), ...rep(60, 0)], (s) => {
    if (s.transit && !before) before = { r: [s.robot.x, s.robot.y], o: [s.others[0].x, s.others[0].y], fx: s.transit.fx };
  });
  return { ...r, before };
};
test("portail : arrivée prise pendant le passage → TOUTE la pile est renvoyée, rien n'est détruit", async () => {
  const { s, ev, before } = blockedRun(REAL);
  const blocked = ev.filter((e) => e.type === "gateBlocked");
  assert.equal(blocked.length, 1); assert.ok(!at(ev, "gateExit"));
  assert.equal(ev.filter((e) => /Died|Destroyed/.test(e.type)).length, 0);
  assert.equal(s.others.length, 1);
  const dx = before.o[0] - before.fx;
  assert.ok(Math.abs(s.others[0].x - s.robot.x - (before.o[0] - before.r[0])) <= 3 * 16, "l'ASPIRATEUR est revenu sur le BLINDÉ");
  assert.ok(s.others[0].x < 400 * 16 && dx > -100 * 16);
  const m = blockedRun(await mutant("portail-renvoi", [NO_SEND_BACK]));
  assert.ok(m.s.others[0].x > 800 * 16 || m.s.others.length === 0, "défaut « passager non renvoyé » vu");
});

// ---------------------------------------------------------------- plaque relâchée par le départ
const PLATE = { id: "K", rect: { x: 280, y: 634, w: 84, h: 6 }, links: [{ id: "D", mode: "HOLD" }] };
const plateRun = (E) => {
  const r = play(E, room({ plates: [PLATE], traps: [...PORTALS, { id: "D", type: "DOOR", rect: { x: 600, y: 300, w: 20, h: 100 }, params: {} }] }), rep(220, R));
  return { ...r, changes: r.ev.filter((e) => e.type === "plateChanged").length };
};
test("portail : la plaque sous le portail d'entrée est relâchée quand la pile part", async () => {
  const { s, changes } = plateRun(REAL);
  assert.equal(changes, 2, "appuyée à l'arrivée sur A, relâchée au départ de la pile");
  assert.equal(s.traps[2].active, false, "porte en HOLD : refermée");
  const m = plateRun(await mutant("portail-plaque", [TELEPORT]));
  assert.equal(m.s.traps[2].active, true, "défaut vu : l'ASPIRATEUR resté sur la plaque la garde appuyée");
});

// ---------------------------------------------------------------- vitesse gardée
const speedRun = (E, json = room()) => {
  let entry = null, exit = null;
  const r = play(E, json, rep(220, R), (s) => {
    if (s.transit && entry === null) entry = 1;
    if (entry && !s.transit && exit === null) exit = s.robot.vx;
  });
  return { ...r, exit };
};
test("portail : plusieurs robots = vitesse horizontale gardée ; un seul robot = arrêté comme avant", async () => {
  const multi = speedRun(REAL), vx = 34;          // BLINDÉ lancé (≈ 2,1 px/tick)
  assert.equal(multi.exit, vx);
  const solo = room(); delete solo.squad;
  assert.equal(speedRun(REAL, solo).exit, 0, "niveau à un robot : rien ne change");
  assert.equal(speedRun(await mutant("portail-vitesse", [NO_SPEED])).exit, 0, "défaut vu");
});

// ---------------------------------------------------------------- chargement
test("portail : permis avec plusieurs robots et avec le fil (relais) ; refusé avec les boucles, message clair", () => {
  assert.doesNotThrow(() => REAL.buildLevel(room()));
  const st = { stations: [{ id: "A", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: 2 } };
  const noSquad = room(st); delete noSquad.squad; delete noSquad.entry; delete noSquad.roster;
  assert.doesNotThrow(() => REAL.buildLevel(noSquad));
  assert.throws(() => REAL.buildLevel(room({ loops: { maxTicks: 120 } })), /loops : portails refusés avec les boucles/);
  assert.doesNotThrow(() => REAL.buildLevel({ ...noSquad, tether: { length: 300 } }), "fil + portails : le portail est un relais du fil");
});
