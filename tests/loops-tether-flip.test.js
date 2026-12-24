// 22/12/2026, décisions de l'utilisateur :
//  - BOUCLES + FIL permis : le robot rejoué refait des positions qui tenaient dans son fil ; REC refusé à un robot suspendu.
//  - INVERSEUR DE GRAVITÉ GLOBAL commandé par un bouton, un interrupteur ou un détecteur : chaque enfoncement retourne la gravité.
// Règles du moteur seulement, dans des salles construites en mémoire (politique du 18/12/2026) ; défauts réintroduits.
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";
import { ropeRoute } from "../src/core/tether.js";

const REAL = await engine();
const { LEFT, RIGHT, REC } = REAL.INPUT;
const rep = (n, m) => Array(n).fill(m);
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }, { x: 20, y: 0, w: 1240, h: 40 }];
const EMPTY = { traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };

// ---------------------------------------------------------------- boucles + fil
/** Station S à fil de 300 px (x 100, robot contrôlé) ; station T sans fil (x 900). */
const loopRoom = () => ({ id: "boucle-fil", width: 1280, seed: 1, maxCarcasses: 4, exit: { x: 1200, y: 560, w: 40, h: 80 }, terrain: WALLS, ...EMPTY,
  stations: [{ id: "S", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "T", x: 900, y: 600, bodies: ["RUNNER"], pre: "RUNNER", tether: null }],
  budget: { total: 3 }, tether: { length: 300 }, loops: {} });

test("boucles + fil : le chargeur accepte ; le robot rejoué fait l'aller-retour sans dépasser son fil", async () => {
  const level = REAL.buildLevel(loopRoom()), s = REAL.createGame(level, []), ev = [], id = s.robot.id;
  let maxLen = 0, minX = Infinity, maxX = -Infinity;
  [REC, ...rep(150, RIGHT), REC, ...rep(500, 0)].forEach((m, t) => {
    REAL.stepGame(s, level, m, ev);
    const b = [s.robot, ...s.others].find((r) => r && r.id === id);
    if (t > 152) { maxLen = Math.max(maxLen, ropeRoute(s, level, b).len); minX = Math.min(minX, b.x); maxX = Math.max(maxX, b.x); }
  });
  assert.ok(ev.some((e) => e.type === "loopStarted"), "la boucle part");
  assert.ok(maxLen <= 300 * 16, `fil jamais dépassé pendant le rejeu (${maxLen / 16} px)`);
  assert.ok(maxX - minX > 150 * 16, "il fait bien l'aller-retour");
  const old = await mutant("boucle-fil-refus", [["loader.js", "    // (boucles permises depuis le 22/12/2026", "    if (loops) fail(\"tether : boucles non prises en charge avec le fil (V1)\");\n    // ("]]);
  assert.throws(() => old.buildLevel(loopRoom()), /boucles/, "défaut « refus d'avant » vu");
});

const hungRec = (E) => { const level = E.buildLevel(loopRoom()), s = E.createGame(level, []), ev = []; s.robot.hung = true; E.stepGame(s, level, REC, ev); return ev; };
test("boucles + fil : REC est refusé à un robot suspendu", async () => {
  const ev = hungRec(REAL);
  assert.ok(ev.some((e) => e.type === "recDenied") && !ev.some((e) => e.type === "recStarted"));
  const m = hungRec(await mutant("boucle-fil-suspendu", [["loops.js", "  if (!freeRobot(state, r) || r.hung || r.swing) {", "  if (!freeRobot(state, r)) {"]]));
  assert.ok(m.some((e) => e.type === "recStarted"), "défaut « suspendu accepté » vu");
});

// ---------------------------------------------------------------- inverseur de gravité global commandé
/** Un robot (x 100) ; détecteur en colonne (x 300, du plafond au sol) relié à l'inverseur de gravité global `g`. */
const flipRoom = (kind = "DETECTOR") => ({ id: "inverseur-commande", width: 1280, seed: 1, maxCarcasses: 3, entry: { x: 100, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: WALLS, ...EMPTY, traps: [{ id: "g", type: "GRAVITY_FLIP", rect: { x: 600, y: 400, w: 40, h: 80 }, params: {} }],
  plates: [{ id: "d", kind, rect: { x: 300, y: 40, w: 6, h: 600 }, links: [{ id: "g", mode: "HOLD" }] }] });
const through = (E) => { const level = E.buildLevel(flipRoom()), s = E.createGame(level, []), ev = []; for (const m of [...rep(90, RIGHT), ...rep(150, LEFT)]) E.stepGame(s, level, m, ev); return { s, ev }; };
test("inverseur de gravité global : chaque passage dans le détecteur relié retourne la gravité", async () => {
  const { s, ev } = through(REAL), flips = ev.filter((e) => e.type === "gravityFlipped");
  assert.equal(flips.length, 2, "aller : retournée ; retour : remise");
  assert.equal(s.gravityDir, 1);
  const m = through(await mutant("inverseur-une-fois", [["traps.js", "        ts.state = \"IDLE\";\n        activateTrap(state, level, t, events, \"ROBOT\");", "        activateTrap(state, level, t, events, \"ROBOT\");"]]));
  assert.equal(m.ev.filter((e) => e.type === "gravityFlipped").length, 1, "défaut « une seule fois » vu");
  assert.doesNotThrow(() => REAL.buildLevel(flipRoom("PLATE")), "un bouton peut aussi le commander");
  assert.doesNotThrow(() => REAL.buildLevel(flipRoom("SWITCH")), "un interrupteur aussi");
});

// ---------------------------------------------------------------- détecteur invisible pour toujours (`secret`)
import { createReveal } from "../src/render/reveal.js";
import { srcMutant } from "./helpers/src-mutant.js";
const detRoom = (extra) => REAL.buildLevel({ id: "detecteur-secret", width: 1280, seed: 1, maxCarcasses: 3, entry: { x: 100, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: WALLS, ...EMPTY, traps: [{ id: "p", type: "SPIKES", rect: { x: 800, y: 624, w: 40, h: 16 }, params: {} }],
  plates: [{ id: "d", kind: "DETECTOR", rect: { x: 100, y: 500, w: 6, h: 140 }, links: [{ id: "p", mode: "HOLD" }], ...extra }] });
const seen = (mod, level) => { const r = mod.createReveal(), s = REAL.createGame(level, []); return r.update(level, s); };
test("détecteur invisible pour toujours : caché comme un détecteur invisible, mais jamais révélé au toucher", async () => {
  const secret = detRoom({ secret: true }), touch = detRoom({ hidden: true });
  assert.deepEqual([secret.plates[0].hidden, secret.plates[0].secret], [true, true], "le chargeur le range comme caché");
  assert.deepEqual(seen({ createReveal }, touch), ["p0"], "l'invisible ordinaire apparaît au toucher");
  assert.deepEqual(seen({ createReveal }, secret), [], "l'invisible pour toujours, non");
  const m = await srcMutant("src/render/reveal.js", [['check("p" + i, p.hidden && !p.secret, p.rect)', 'check("p" + i, p.hidden, p.rect)']]);
  assert.deepEqual(seen(m, secret), ["p0"], "défaut « révélé au toucher » vu");
});
