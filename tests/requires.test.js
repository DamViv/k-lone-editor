// PRÉREQUIS ENTRE BOUTONS : un bouton ne réagit que si un autre a été activé (ONCE : une fois suffit ; HELD : tant qu'il est enfoncé).
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { hashState } from "../src/core/state.js";
import { solveLevel, goals } from "../tools/solver.js";
import { px } from "../src/core/constants.js";

const BASE = {
  id: "r", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 }],
};
const door = { id: "d", type: "DOOR", rect: { x: 900, y: 100, w: 20, h: 540 }, params: {} };
const sw = (id, x, extra = {}) => ({ id, kind: "SWITCH", rect: { x, y: 634, w: 30, h: 6 }, links: [], ...extra });
function make(plates, traps = [door]) {
  const lv = buildLevel({ ...BASE, traps, plates }, { allowEmptyPlates: true }), events = [], st = createGame(lv, events);
  st.robot.x = px(1100); st.robot.y = px(600);
  return { lv, st, events, run: (n = 1) => { for (let i = 0; i < n; i++) stepGame(st, lv, 0, events); },
    on: (i) => { const r = lv.plates[i].rect; st.robot.x = px(r.x / 16 + r.w / 32 - 12); st.robot.y = px(600); st.robot.vx = 0; },
    away: () => { st.robot.x = px(1100); st.robot.y = px(600); } };
}
const A = () => sw("a", 300), B = (req) => sw("b", 500, { requires: req, links: [{ id: "d", mode: "SET_ON" }] });

test("chargeur : les prérequis doivent exister, ne pas se citer eux-mêmes, ne pas se répéter, ne pas boucler ; le mode est ONCE ou HELD", () => {
  const ok = (plates) => buildLevel({ ...BASE, traps: [door], plates }, { allowEmptyPlates: true });
  const lv = ok([A(), B({ ids: ["a"] })]);
  assert.deepEqual([lv.plates[1].requires.ids, lv.plates[1].requires.mode, lv.plates[1].requires.idx], [["a"], "ONCE", [0]]);
  assert.equal(lv.plates[0].requires, undefined);
  assert.equal(ok([A(), B({ ids: ["a"], mode: "HELD" })]).plates[1].requires.mode, "HELD");
  assert.throws(() => ok([A(), B({ ids: ["zzz"] })]), /n'existe pas/);
  assert.throws(() => ok([A(), sw("b", 500, { requires: { ids: ["b"] } })]), /propre prérequis/);
  assert.throws(() => ok([A(), B({ ids: ["a", "a"] })]), /deux fois/);
  assert.throws(() => ok([A(), B({ ids: ["a"], mode: "TOUJOURS" })]), /ONCE ou HELD/);
  assert.throws(() => ok([A(), B({ ids: [] })]), /liste d'identifiants/);
  assert.throws(() => ok([sw("a", 300, { requires: { ids: ["b"] } }), sw("b", 500, { requires: { ids: ["a"] } })]), /boucle de prérequis/);
  assert.throws(() => ok([sw("a", 300, { requires: { ids: ["c"] } }), sw("b", 500, { requires: { ids: ["a"] } }), sw("c", 700, { requires: { ids: ["b"] } })]), /boucle de prérequis/);
  assert.doesNotThrow(() => ok([sw("a", 300), sw("b", 500, { requires: { ids: ["a"] } }), sw("c", 700, { requires: { ids: ["a", "b"] } })]), "une chaîne et un prérequis partagé sont permis");
});

test("ONCE : tant que A n'a jamais été activé, B ne réagit à RIEN ; après, B marche pour toujours (même si A est relâché)", () => {
  const m = make([A(), B({ ids: ["a"] })]);
  assert.equal(m.st.plates[1].open, false); assert.equal(m.st.plates[0].open, true);
  m.on(1); m.run(5);
  assert.equal(m.st.plates[1].pressed, false, "verrouillé : le robot dessus ne l'enfonce pas");
  assert.equal(m.st.traps[0].state, "CLOSED");
  m.away(); m.on(0); m.run(3); m.away(); m.run(5);                      // on active A, puis on s'en va
  assert.equal(m.st.plates[0].done, true); assert.equal(m.st.plates[1].open, true, "B est déverrouillé pour de bon");
  m.on(1); m.run(3);
  assert.equal(m.st.plates[1].pressed, true); assert.equal(m.st.traps[0].state, "OPEN");
});

test("ONCE : si on se tient déjà sur B quand il se déverrouille, il s'enfonce aussitôt", () => {
  const m = make([A(), B({ ids: ["a"] })]);
  m.on(1); m.run(5); assert.equal(m.st.traps[0].state, "CLOSED");
  m.st.carcasses.push({ id: 1, chassis: "RUNNER", x: px(300), y: px(600), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 });
  m.run(4);
  assert.equal(m.st.plates[1].pressed, true, "le robot qui attendait sur B l'active dès que A est activé par le cadavre");
  assert.equal(m.st.traps[0].state, "OPEN");
});

test("HELD : B ne marche que TANT QUE A est enfoncé (un cadavre le tient) ; il se reverrouille quand A est relâché", () => {
  const m = make([sw("a", 300), B({ ids: ["a"], mode: "HELD" })].map((p, i) => (i === 1 ? { ...p, links: [{ id: "d", mode: "HOLD" }] } : p)));
  const c = { id: 1, chassis: "RUNNER", x: px(300), y: px(600), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  m.on(1); m.run(4); assert.equal(m.st.plates[1].pressed, false);
  m.st.carcasses.push(c); m.run(4);
  assert.equal(m.st.plates[1].open, true); assert.equal(m.st.plates[1].pressed, true); assert.equal(m.st.traps[0].state, "OPEN");
  m.st.carcasses.length = 0; m.run(4);
  assert.equal(m.st.plates[1].open, false, "A relâché : B se reverrouille"); assert.equal(m.st.plates[1].pressed, false);
  m.run(30); assert.equal(m.st.traps[0].state, "CLOSED");
});

test("plusieurs prérequis : il faut TOUS les activer ; une chaîne A -> B -> C se débloque dans l'ordre", () => {
  const m = make([sw("a", 300), sw("b", 400, { requires: { ids: ["a"] } }), sw("c", 500, { requires: { ids: ["b"] } }), sw("x", 600), sw("y", 700), sw("z", 800, { requires: { ids: ["x", "y"] } })]);
  const hit = (i) => { m.on(i); m.run(3); m.away(); m.run(25); };
  hit(2); assert.equal(m.st.plates[2].done, false, "C est verrouillé tant que B n'a pas été activé");
  hit(1); assert.equal(m.st.plates[1].done, false, "B est verrouillé tant que A n'a pas été activé");
  hit(0); hit(1); assert.equal(m.st.plates[1].done, true); hit(2); assert.equal(m.st.plates[2].done, true, "l'ordre A, B, C marche");
  hit(3); assert.equal(m.st.plates[5].open, false, "il manque Y"); hit(4); assert.equal(m.st.plates[5].open, true, "X et Y activés : Z se déverrouille");
});

test("événements : plateLock est émis au déverrouillage (avec la position du bouton), une seule fois", () => {
  const m = make([A(), B({ ids: ["a"] })]);
  m.on(0); m.run(3); m.away(); m.run(10);
  const ev = m.events.filter((e) => e.type === "plateLock");
  assert.equal(ev.length, 1); assert.deepEqual([ev[0].id, ev[0].locked, ev[0].x], ["b", false, 500 * 16]);
});

test("un prérequis TRAVERSABLE n'est jamais activé : le bouton qui en dépend reste verrouillé à jamais", () => {
  const m = make([sw("a", 300, { ghost: true }), B({ ids: ["a"] })]);
  m.on(0); m.run(5); m.away(); m.run(5); m.on(1); m.run(5);
  assert.equal(m.st.plates[1].open, false); assert.equal(m.st.plates[1].pressed, false);
});

test("un prérequis dans l'état initial : un bouton avec prérequis démarre verrouillé (open=false), les autres déverrouillés", () => {
  const st = createGame(buildLevel({ ...BASE, traps: [door], plates: [A(), B({ ids: ["a"] })] }, { allowEmptyPlates: true }), []);
  assert.deepEqual(st.plates.map((p) => [p.done, p.open]), [[false, true], [false, false]]);
});

test("déterminisme : les prérequis donnent exactement la même partie", () => {
  const play = () => { const m = make([A(), B({ ids: ["a"] })]); for (let t = 0; t < 300; t++) { if (t === 20) m.on(1); if (t === 60) m.on(0); if (t === 90) m.away(); if (t === 120) m.on(1); m.run(1); } return hashState({ s: m.st, e: m.events }); };
  assert.equal(play(), play());
});

test("le SOLVEUR comprend les prérequis : il active A puis B avant d'aller à la porte (et prouve qu'on ne peut pas passer sinon)", () => {
  const lv = buildLevel({ ...BASE, traps: [door], plates: [A(), B({ ids: ["a"] })] }, { allowEmptyPlates: true });
  const r = solveLevel(lv, [{ goal: goals.exit(), search: { maxNodes: 200000 } }]);
  assert.equal(r.state.phase, "WON");
  assert.equal(r.state.plates[0].done, true, "A a bien été activé en chemin");
  assert.equal(r.state.plates[1].done, true);
});
