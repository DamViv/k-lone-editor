// INVERSION EN COURS DE PARTIE avec plusieurs robots (étape G3, 19/12/2026, docs/ETUDE-GRAVITE-PORTAILS.md §9 b) : l'inverseur
// (à la FIN du passage du robot contrôlé) ou le piège GRAVITY_FLIP retourne tout le niveau. Une règle = un test, et chaque test
// échoue quand on réintroduit le défaut correspondant (copie de src/core). Salles construites seulement.
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";
import { SITES } from "./helpers/gravity-sites.js";

const REAL = await engine();
const rep = (n, m) => Array(n).fill(m);
const [L, R, J, SW, X, REC] = [1, 2, 4, 16, 8, 32768];
const WALLS = (w) => [{ x: 0, y: 0, w: 20, h: 720 }, { x: w - 20, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: w - 40, h: 80 }, { x: 20, y: 0, w: w - 40, h: 40 }];
const EMPTY = { traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };
const FLIP = (x, w = 40) => ({ traps: [{ id: "G", type: "GRAVITY_FLIP" }], triggers: [{ id: "T", rect: { x, y: 40, w, h: 600 }, trapIds: ["G"] }] });
const site = (n) => SITES.find((s) => s[0] === n)[1];
const NO_RELEASE = ["invert.js", "    if (b.hung || b.swing) {", "    if (false) {"];
const NO_LOOP_STOP = ["invert.js", "  cancelRec(state, events, \"GRAVITY\");\n  for (const r of state.others) if (r.loop) stopLoop(state, r, events);", ""];

/** Joue `inputs` ; renvoie l'état, les événements et `each` appelé après chaque tick. */
function play(E, json, inputs, each = () => {}) {
  const level = E.buildLevel(json), s = E.createGame(level, []), ev = [];
  inputs.forEach((m, t) => { E.stepGame(s, level, m, ev); each(s, t, level); });
  return { s, ev, level };
}
const bodies = (s) => [s.robot, ...(s.others || []), ...s.carcasses].filter(Boolean);

// ---------------------------------------------------------------- écrasement par inversion
// BLINDÉ (contrôlé) portant un ASPIRATEUR ; le GRAVITY_FLIP les fait « tomber » vers le plafond : l'ASPIRATEUR le touche le premier,
// le BLINDÉ (poids 4) se pose sur lui : charge 4 ≥ 1 + 2 → annonce de 30 ticks puis mort CRUSH.
const CRUSH_ROOM = { id: "ecrase-inversion", width: 800, seed: 1, maxCarcasses: 4, entry: { x: 100, y: 600 }, exit: { x: 720, y: 560, w: 40, h: 80 },
  terrain: WALLS(800), ...EMPTY, ...FLIP(100, 20), roster: ["SHIELD"], squad: [{ chassis: "VACUUM", x: 100, y: 552 }] };
const crushRun = (E) => play(E, CRUSH_ROOM, rep(150, 0));       // déclencheur sous le départ : inversion au 1er tick, pile immobile
test("inversion : la pile se retourne ; le léger, désormais dessous, est écrasé (annonce de 30 ticks puis CRUSH)", async () => {
  const { s, ev } = crushRun(REAL);
  const flip = ev.find((e) => e.type === "gravityFlipped"), d = ev.filter((e) => e.type === "robotDied");
  assert.ok(flip, "le piège a retourné la gravité");
  assert.deepEqual(d.map((e) => [e.cause, !!e.idle, e.w]), [["CRUSH", true, 28 * 16]], "l'ASPIRATEUR (28 px de large) meurt écrasé");
  assert.ok(d[0].tick - flip.tick >= 30, "après l'annonce");
  assert.equal(s.robot.y, s.carcasses[0].y + s.carcasses[0].h, "le BLINDÉ est posé sous la carcasse, contre le plafond retourné");
  for (const name of ["appui-supportOf"]) {             // (l'ordre d'écrasement : test miroir, plusieurs écrasements)
    const m = crushRun(await mutant(`inv-crush-${name}`, [site(name)]));
    assert.notDeepEqual(m.ev.filter((e) => e.type === "robotDied").map((e) => [e.cause, e.tick]), d.map((e) => [e.cause, e.tick]), `défaut « ${name} » vu`);
  }
});

// ---------------------------------------------------------------- corps retenus par le fil
// A tombe du quai et reste suspendu le long de son flanc ; SWAP ; B marche jusqu'au déclencheur : GRAVITY_FLIP.
// A est LIBÉRÉ, il retombe vers le plafond et son fil le RATTRAPE ; le fil ne dépasse jamais sa longueur.
const ROPE_ROOM = { id: "fil-inversion", width: 1280, seed: 1, maxCarcasses: 3, budget: { total: 2 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  stations: [{ id: "A", x: 100, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 900, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }],
  terrain: [...WALLS(1280), { x: 20, y: 400, w: 300, h: 240 }], ...EMPTY, ...FLIP(1000), tether: { length: 300 } };
const ropeRun = (E) => {
  let over = 0, hungAfter = 0, swingAfter = 0, flipped = false;
  const r = play(E, ROPE_ROOM, [...rep(120, R), ...rep(200, 0), SW, 0, ...rep(40, R), ...rep(300, 0)], (s, t, lv) => {
    for (const b of bodies(s)) { const L0 = E.ropeLength ? E.ropeLength(s, lv, b) : null; if (L0 !== null && L0 > lv.tether.length) over++; }
    if (s.gravityDir < 0) { flipped = true; const a = bodies(s).find((b) => b.id === 1); if (a.hung) hungAfter++; if (a.swing) swingAfter++; }
  });
  return { ...r, over, hungAfter, swingAfter, flipped };
};
test("inversion : un robot suspendu par son fil est libéré, retombe vers le plafond, et le fil le rattrape", async () => {
  const E = { ...REAL, ...(await import("../src/core/tether.js")) };
  const r = ropeRun(E), a = bodies(r.s).find((b) => b.id === 1);
  assert.ok(r.flipped, "gravité retournée");
  assert.deepEqual(r.ev.filter((e) => e.type === "ropeReleased").map((e) => e.id), [1], "A libéré une fois");
  assert.ok(r.ev.some((e) => e.type === "robotHung" && e.id === 1 && e.tick > r.ev.find((x) => x.type === "ropeReleased").tick), "A rattrapé : de nouveau suspendu");
  assert.ok(a.hung && a.y + a.h < 400 * 16, "A pend AU-DESSUS du quai (vers le plafond), retenu par son fil");
  assert.equal(r.over, 0, "fil jamais au-delà de sa longueur");
  const m = ropeRun({ ...(await mutant("inv-fil", [NO_RELEASE])), ropeLength: E.ropeLength });
  assert.ok(!m.ev.some((e) => e.type === "ropeReleased") && bodies(m.s).find((b) => b.id === 1).y > 400 * 16, "défaut : A resterait figé le long du quai");
});

// ---------------------------------------------------------------- boucles
const LOOP_ROOM = { id: "boucle-inversion", width: 800, seed: 1, maxCarcasses: 4, budget: { total: 0 }, exit: { x: 720, y: 560, w: 40, h: 80 },
  stations: [{ id: "A", x: 160, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 400, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "C", x: 60, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }],
  terrain: WALLS(800), ...EMPTY, ...FLIP(560), loops: { maxTicks: 60 } };
// A enregistre 60 ticks (aller vers la droite) puis part en boucle ; B (repris) ENREGISTRE en marchant jusqu'au déclencheur
const loopRun = (E) => play(E, LOOP_ROOM, [REC, ...rep(60, R), 0, REC, ...rep(50, R), ...rep(60, 0)]);
test("inversion : les boucles en rejeu s'arrêtent (le robot redevient normal et tombe) ; un enregistrement en cours est annulé", async () => {
  const { s, ev } = loopRun(REAL);
  const flip = ev.find((e) => e.type === "gravityFlipped");
  assert.ok(flip && ev.some((e) => e.type === "loopStarted"), "une boucle tournait avant l'inversion");
  const stopped = ev.filter((e) => e.type === "loopStopped");
  assert.ok(stopped.length >= 1 && stopped.every((e) => e.tick === flip.tick), "boucle arrêtée AU tick de l'inversion");
  assert.ok(s.others.every((o) => !o.loop), "plus aucun robot rejoué");
  const canceled = ev.filter((e) => e.type === "recCanceled");
  assert.deepEqual(canceled.map((e) => [e.reason, e.tick]), [["GRAVITY", flip.tick]], "l'enregistrement de B, en cours, est annulé au tick de l'inversion");
  assert.equal(s.rec, undefined);
  const a = bodies(s).find((b) => b.id === 1);
  assert.equal(a.y, 40 * 16, "le robot qui rejouait est tombé contre le plafond");
  const m = loopRun(await mutant("inv-boucle", [NO_LOOP_STOP]));
  assert.ok(m.s.others.some((o) => o.loop) || m.s.rec, "défaut : la boucle continuerait (positions de l'autre gravité)");
});

// ---------------------------------------------------------------- inverseur : pile, arrivée occupée, impression pendant le passage
const INV_ROOM = (extra = {}) => ({ id: "inverseur-plusieurs", width: 800, seed: 1, maxCarcasses: 4, budget: { total: 2 }, exit: { x: 720, y: 560, w: 40, h: 80 },
  stations: [{ id: "A", x: 80, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 300, y: 600, bodies: ["VACUUM", "SHIELD"] }],
  terrain: WALLS(800), ...EMPTY, traps: [{ id: "I", type: "INVERTER", rect: { x: 500, y: 632, w: 44, h: 8 }, params: {} }], ...extra });
const toPad = rep(Math.ceil((510 - 80) / 3.5) + 6, R);                    // A va sur la pastille (centre 522)
test("inverseur : tout le niveau se retourne à la FIN du passage ; un robot imprimé pendant le passage apparaît orienté pour la gravité du moment", async () => {
  /** A va sur l'inverseur ; impression d'un ASPIRATEUR à B au tick `printAt` ; position du robot imprimé à son apparition. */
  const run = (E, printAt) => {
    const inputs = [...toPad, ...rep(160, 0)];
    inputs[printAt] = 1024 | 32;
    let born = null;
    const r = play(E, INV_ROOM(), inputs, (s, t) => { const v = s.others.find((o) => o.chassis === "VACUUM"); if (v && !born) born = { t, y: v.y, g: s.gravityDir, transit: !!s.transit }; });
    return { ...r, born };
  };
  const early = run(REAL, toPad.length - 10), exit = early.ev.find((e) => e.type === "gateExit");
  assert.ok(exit && exit.gravity === -1, "passage de l'inverseur : gravité retournée à l'arrivée");
  assert.ok(early.born.transit && early.born.g === 1, "imprimé PENDANT le passage, avant le retournement");
  assert.equal(early.born.y, 640 * 16 - 14 * 16, "posé au sol (gravité du moment)");
  assert.equal(early.s.others.find((o) => o.chassis === "VACUUM").y, 40 * 16, "puis tombé contre le plafond quand tout s'est retourné");
  const late = run(REAL, toPad.length + 60);
  assert.ok(!late.born.transit && late.born.g === -1, "imprimé après le retournement");
  assert.ok(late.born.y <= 600 * 16 && late.born.y >= 599 * 16, `collé au HAUT de la case de la station (gravité du moment), il tombe dès son 1er tick : ${late.born.y / 16}`);
  const m = run(await mutant("inv-impression", [site("station-pose-impression")]), toPad.length + 60);
  assert.ok(m.born.y > 620 * 16, "défaut : il apparaîtrait posé au sol, comme si la gravité était normale");
});

// INVERSEUR ET PILE (19/12/2026, choix de l'utilisateur : « un robot emmène ce qu'il porte, jamais ce qui le porte ») : le BLINDÉ
// (contrôlé, 32 × 48) porte un ASPIRATEUR (28 × 14, décalage −14 : posé sur sa tête). Il monte de y 592 à y 40 (dessous du plafond)
// en 40 ticks ; la pile se retourne AUTOUR de lui : décalage −14 → 48 − (−14) − 14 = 48, l'ASPIRATEUR finit sous lui (y 88).
const PILE_ROOM = (terrain = []) => ({ id: "inverseur-pile", width: 800, seed: 1, maxCarcasses: 4, entry: { x: 100, y: 600 }, exit: { x: 720, y: 560, w: 40, h: 80 },
  terrain: [...WALLS(800), ...terrain], ...EMPTY, traps: [{ id: "I", type: "INVERTER", rect: { x: 500, y: 632, w: 44, h: 8 }, params: {} }], roster: ["SHIELD"], squad: [{ chassis: "VACUUM", x: 100, y: 552 }] });
const toInv = [...rep(200, R)].map((m, t) => (t < 190 ? m : 0));
const pileRun = (E, terrain) => {
  let atExit = null, gap0 = null;
  const r = play(E, PILE_ROOM(terrain), [...toInv, ...rep(80, 0)], (s, t) => {
    const v = s.others[0];
    if (gap0 === null && v) gap0 = [v.x - s.robot.x, v.y - s.robot.y];
    if (!atExit && s.gravityDir < 0) atExit = { r: { ...s.robot }, v: v && { ...v } };
  });
  return { ...r, atExit, gap0 };
};
const NO_INV_PILE = ["gates.js", "const riders = pileOf(state, robot).map(", "const riders = (g.kind === \"INVERTER\" ? [] : pileOf(state, robot)).map("];
const NO_TURN = ["gates.js", "turn ? robot.h - dy - b.h : dy", "dy"];
const NO_FIT = ["gates.js", "    if (freeExcept(state, level, { x: ax + dx, y: ay + dy1, w: b.w, h: b.h }, skip)) {", "    if (true) {"];
test("inverseur avec plusieurs robots : le robot emmène ce qu'il porte, la pile retournée autour de lui", async () => {
  const { s, ev, atExit, gap0 } = pileRun(REAL);
  assert.ok(ev.some((e) => e.type === "gateEnter") && atExit, "le porteur est pris et la gravité se retourne");
  assert.equal(atExit.r.y, 40 * 16, "BLINDÉ contre le plafond");
  assert.deepEqual([atExit.v.x - atExit.r.x, atExit.v.y - atExit.r.y], [gap0[0], 48 * 16], "ASPIRATEUR juste SOUS lui, même décalage horizontal");
  assert.equal(gap0[1], -14 * 16);
  assert.equal(ev.filter((e) => e.type === "robotDied").length, 0);
  const v = s.others[0];
  assert.equal(v.y, s.robot.y + s.robot.h, "80 ticks plus tard : toujours porté (stable)");
  const m1 = pileRun(await mutant("inv-sans-pile", [NO_INV_PILE]));
  assert.ok(m1.atExit.v.y > 500 * 16, "défaut « pile laissée » vu : l'ASPIRATEUR serait encore en bas au retournement");
  const m2 = pileRun(await mutant("inv-sans-retournement", [NO_TURN]));
  assert.ok(m2.ev.some((e) => e.type === "robotDied" && e.cause === "PORTAL") || m2.s.others.length === 0, "défaut « pile non retournée » vu : elle ne tiendrait pas (dans le plafond)");
});
test("inverseur avec plusieurs robots : un passager qui ne tiendrait pas sous le robot à l'arrivée devient carcasse à l'ENTRÉE ; arrivée occupée = refus", async () => {
  // rebord fin à droite de la colonne (hors de son axe, x 530..570, y 90..100) : il recouvre la place d'arrivée de l'ASPIRATEUR
  const ledge = [{ x: 530, y: 90, w: 40, h: 10 }];
  const r = pileRun(REAL, ledge), d = r.ev.filter((e) => e.type === "robotDied"), enter = r.ev.find((e) => e.type === "gateEnter");
  assert.deepEqual(d.map((e) => [e.cause, !!e.idle, e.tick]), [["PORTAL", true, enter.tick]], "mort au départ du passage");
  assert.ok(d[0].y > 500 * 16, "carcasse laissée en bas, à l'entrée");
  assert.equal(r.atExit.r.y, 40 * 16, "le BLINDÉ, lui, est passé");
  const m = pileRun(await mutant("inv-trop-haut", [NO_FIT]), ledge);
  assert.equal(m.ev.filter((e) => e.type === "robotDied").length, 0, "défaut « pas de vérification à l'arrivée » vu");
  // arrivée occupée : plafond bas (dessous à y 300) ; un COUREUR en veille debout sur un rebord à côté de la colonne (x 540..600,
  // dessus à y 340) déborde sur la case d'arrivée (x 510..534, y 300..340)
  const busy = { ...PILE_ROOM(), id: "inverseur-occupe", squad: [{ chassis: "RUNNER", x: 528, y: 300 }], terrain: [...WALLS(800), { x: 20, y: 40, w: 760, h: 260 }, { x: 540, y: 340, w: 60, h: 20 }] };
  const occupied = (E) => play(E, busy, rep(300, R));
  const o = occupied(REAL);
  assert.ok(o.ev.some((e) => e.type === "gateBlocked") && o.s.gravityDir === 1, "arrivée occupée par un robot en veille : refusé");
  const m2 = occupied(await mutant("inv-arrivee", [["gates.js", "  for (const o of state.others || []) if (rectsOverlap(rect, o)) return false;", ""]]));
  assert.ok(m2.ev.some((e) => e.type === "gateEnter"), "défaut : le robot arriverait DANS le robot en veille");
});

test("chargeur (G3) : inverseurs et GRAVITY_FLIP acceptés avec squad, stations, fil, boucles ; portails (G4) permis sauf avec le fil et les boucles, messages clairs", () => {
  const inv = { traps: [{ id: "I", type: "INVERTER", rect: { x: 500, y: 632, w: 44, h: 8 }, params: {} }] };
  const portals = { traps: [{ id: "P", type: "PORTAL", rect: { x: 300, y: 632, w: 44, h: 8 }, params: { pair: "Q" } }, { id: "Q", type: "PORTAL", rect: { x: 600, y: 632, w: 44, h: 8 }, params: {} }] };
  const st = { id: "x", width: 800, seed: 1, maxCarcasses: 3, budget: { total: 1 }, exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: WALLS(800), ...EMPTY,
    stations: [{ id: "A", x: 80, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }] };
  const sq = { id: "y", width: 800, seed: 1, maxCarcasses: 3, entry: { x: 100, y: 600 }, exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: WALLS(800), ...EMPTY, squad: [{ chassis: "RUNNER", x: 200, y: 600 }] };
  for (const [what, json] of [["stations", st], ["squad", sq], ["fil", { ...st, tether: { length: 300 } }], ["boucles", { ...st, loops: { maxTicks: 60 } }]]) {
    assert.doesNotThrow(() => REAL.buildLevel({ ...json, ...inv }), `${what} + inverseur`);
    assert.doesNotThrow(() => REAL.buildLevel({ ...json, ...FLIP(300) }), `${what} + GRAVITY_FLIP`);
  }
  assert.doesNotThrow(() => REAL.buildLevel({ ...st, ...portals }), "stations + portails (G4)");
  assert.doesNotThrow(() => REAL.buildLevel({ ...sq, ...portals }), "squad + portails (G4)");
  assert.throws(() => REAL.buildLevel({ ...st, loops: { maxTicks: 60 }, ...portals }), /loops : portails refusés avec les boucles/);
  assert.throws(() => REAL.buildLevel({ ...st, tether: { length: 300 }, ...portals }), /un portail couperait le fil/);
  assert.throws(() => REAL.buildLevel({ ...st, tether: { length: 300 }, gravityEvents: [{ tick: 10, gravity: -1 }] }), /gravityEvents/);
});
