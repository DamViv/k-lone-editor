// PORTAIL = RELAIS DU FIL (22/12/2026, décision de l'utilisateur) : un robot à fil qui traverse un portail garde son fil ; le fil
// va de la station au CENTRE du portail d'entrée, puis repart du CENTRE du portail de sortie ; sa longueur est la somme des deux
// tronçons. Un portail dont l'arrivée laisserait le fil trop long ne s'ouvre pas ; repasser en sens inverse retire le relais.
// Règles du moteur seulement, dans une salle construite en mémoire (politique du 18/12/2026) ; chaque test voit son défaut
// réintroduit (copie de src/core).
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";
import { ropeRoute } from "../src/core/tether.js";
import { ropeView, ropePieces } from "../src/render/tether.js";

const REAL = await engine();
const rep = (n, m) => Array(n).fill(m);
const [L, R] = [1, 2];
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }, { x: 20, y: 0, w: 1240, h: 40 }];
const EMPTY = { traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };
/** Portail A (x 300) ↔ B (x 900), aller-retour. */
const PORTALS = [{ id: "A", type: "PORTAL", rect: { x: 300, y: 632, w: 44, h: 8 }, params: { pair: "B" } }, { id: "B", type: "PORTAL", rect: { x: 900, y: 632, w: 44, h: 8 }, params: {} }];
/** Une station à fil (x 100) ; fil de `len` px. */
const room = (len) => ({ id: "fil-portail", width: 1280, seed: 1, maxCarcasses: 4, exit: { x: 1200, y: 560, w: 40, h: 80 }, terrain: WALLS, ...EMPTY,
  traps: PORTALS, stations: [{ id: "S", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: 2 }, tether: { length: len } });

function play(E, json, inputs) {
  const level = E.buildLevel(json), s = E.createGame(level, []), ev = [];
  for (const m of inputs) E.stepGame(s, level, m, ev);
  return { s, ev, level };
}
const has = (ev, type) => ev.some((e) => e.type === type);
const NO_RELAY = ["gates.js", "  if (jump && level.tether) for (const b of transitBodies(state, tr)) tetherWarp(state, level, b, tr.from, tr.to);", ""];
const NO_SHORT = ["gates.js", "    if (!robotFits || ropeShort) {", "    if (!robotFits) {"];
const NO_UNDO = ["tether.js", "  if (last && isRelay(last) && last[0] === to && last[1] === from) w.pop(); else w.push([from, to, 0]);", "  w.push([from, to, 0]);"];

// ---------------------------------------------------------------- le fil passe par le portail
const across = (E) => play(E, room(400), rep(260, R));
test("fil + portail : le robot passe, son fil va de la station au portail A puis de B au robot (somme bornée)", async () => {
  const { s, ev, level } = across(REAL), b = s.robot;
  assert.ok(has(ev, "gateEnter") && has(ev, "gateExit"), "le robot a passé le portail");
  assert.deepEqual(b.wrap, [[0, 1, 0]], "relais A → B dans le fil");
  const r = ropeRoute(s, level, b), A = level.traps[0].rect, B = level.traps[1].rect;
  assert.deepEqual(r.path[1], { x: A.x + A.w / 2, y: A.y + A.h / 2 }, "le fil s'arrête au centre du portail A");
  assert.deepEqual(r.path[2], { x: B.x + B.w / 2, y: B.y + B.h / 2 }, "il repart du centre du portail B");
  assert.deepEqual(r.jumps, [1], "le saut A → B n'est pas un tronçon");
  assert.ok(r.len <= 400 * 16 && r.len > 380 * 16, `fil au bout (${r.len / 16} px)`);
  assert.ok(b.x > 1000 * 16 && b.x < 1150 * 16, `le robot s'arrête au bout du fil, au-delà de B (x ${b.x / 16})`);
  const m = across(await mutant("fil-portail-relais", [NO_RELAY]));
  assert.ok(!m.s.robot.wrap && m.s.robot.x < 960 * 16, `défaut « pas de relais » vu : fil mesuré en ligne droite, robot bloqué à la sortie (x ${m.s.robot.x / 16})`);
});

test("fil + portail : le dessin s'arrête au centre de A et repart du centre de B (trait levé entre les deux)", () => {
  const { s, level } = across(REAL), v = ropeView(s, level, s.robot), parts = ropePieces(v.pts, v.gaps);
  const A = level.traps[0].rect, B = level.traps[1].rect;
  assert.equal(parts.length, 2, "deux morceaux");
  assert.deepEqual(parts[0].at(-1), { x: (A.x + A.w / 2) / 16, y: (A.y + A.h / 2) / 16 });
  assert.deepEqual(parts[1][0], { x: (B.x + B.w / 2) / 16, y: (B.y + B.h / 2) / 16 });
});

// ---------------------------------------------------------------- fil trop court pour l'arrivée
const short = (E) => play(E, room(208), rep(200, R));
test("fil + portail : un fil trop court pour arriver de l'autre côté laisse le portail fermé", async () => {
  const { s, ev } = short(REAL);
  assert.ok(!has(ev, "gateEnter") && has(ev, "gateBlocked"), "portail refusé (arrivée bloquée)");
  assert.ok(s.robot.x < 400 * 16, "le robot reste du côté de sa station");
  const m = short(await mutant("fil-portail-court", [NO_SHORT]));
  assert.ok(has(m.ev, "gateEnter"), "défaut « pas de contrôle du fil à l'arrivée » vu : le portail s'ouvre");
});

// ---------------------------------------------------------------- retour par le même portail
const back = (E) => play(E, room(400), [...rep(200, R), ...rep(400, L)]);
test("fil + portail : revenir par B → A retire le relais", async () => {
  const { s, ev } = back(REAL);
  assert.equal(ev.filter((e) => e.type === "gateExit").length, 2, "aller puis retour");
  assert.ok(s.robot.x < 300 * 16, "le robot est revenu du côté de sa station");
  assert.equal(s.robot.wrap, undefined, "fil direct de nouveau (aucun relais)");
  const m = back(await mutant("fil-portail-retour", [NO_UNDO]));
  assert.ok(m.s.robot.wrap && m.s.robot.wrap.length === 2, "défaut « relais jamais retiré » vu : deux relais empilés");
});

test("fil + portail : même partie, même état", () => {
  const a = across(REAL), b = across(REAL);
  assert.equal(REAL.hashState(a.s), REAL.hashState(b.s));
});
