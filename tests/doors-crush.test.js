import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { hashState } from "../src/core/state.js";
import { DOOR_CLOSE_TICKS, doorHousing } from "../src/core/traps.js";
import { px } from "../src/core/constants.js";
import { collectTerrain } from "../src/core/physics.js";

const BASE = {
  id: "c", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }],
  traps: [{ id: "d", type: "DOOR", rect: { x: 900, y: 100, w: 20, h: 540 }, params: {} }],
  plates: [{ id: "p", rect: { x: 400, y: 634, w: 30, h: 6 }, links: [{ id: "d", mode: "HOLD" }] }],
};
let uid = 900;
function make(extra = {}) {
  const lv = buildLevel({ ...BASE, ...extra }), events = [], st = createGame(lv, events);
  st.robot.x = px(1100); st.robot.y = px(600);
  const m = { lv, st, events, run: (n = 1) => { for (let i = 0; i < n; i++) stepGame(st, lv, 0, events); } };
  const r = lv.plates[0].rect;
  m.weight = { id: uid++, chassis: "RUNNER", x: r.x, y: r.y + r.h - px(40), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  st.carcasses.push(m.weight);
  m.run(2);                                                               // la porte s'ouvre sous le poids
  assert.equal(st.traps[0].state, "OPEN");
  return m;
}
const release = (m) => { m.st.carcasses.splice(m.st.carcasses.indexOf(m.weight), 1); };      // le poids quitte la plaque : la porte doit se refermer
const ev = (m, t) => m.events.filter((e) => e.type === t);
const inDoorway = (m, y = 600) => { m.st.robot.x = px(904); m.st.robot.y = px(y); m.st.robot.vx = 0; m.st.robot.vy = 0; };

test("rien n'empêche la fermeture : la porte se met à descendre même si le robot est dans l'encadrement", () => {
  const m = make(); inDoorway(m); release(m);
  m.run(2);
  assert.equal(m.st.traps[0].state, "CLOSING");
  assert.equal(ev(m, "doorChanged").filter((e) => !e.open).length, 1);
});

test("le robot pris sous le panneau est RÉDUIT EN POUSSIÈRE : mort sans cadavre, à l'instant où le panneau atteint sa tête (pas avant)", () => {
  const m = make(); inDoorway(m); release(m);
  const tick0 = m.st.tick;
  m.run(10); assert.ok(m.st.robot, "à mi-course le panneau est encore loin de sa tête");
  let t = 10; while (m.st.robot && t < DOOR_CLOSE_TICKS + 3) { m.run(1); t++; }
  assert.ok(m.st.phase === "REPRINTING" || !m.st.robot, "il est mort");
  assert.equal(m.st.deaths, 1);
  const died = ev(m, "robotDied");
  assert.equal(died.length, 1); assert.equal(died[0].cause, "DOOR_CRUSH"); assert.equal(died[0].carcassId, null, "pas de cadavre : poussière");
  assert.equal(m.st.carcasses.length, 0);
  assert.ok(died[0].tick - tick0 >= 15 && died[0].tick - tick0 <= DOOR_CLOSE_TICKS, "tué quand le panneau touche : tick " + (died[0].tick - tick0));
  m.run(DOOR_CLOSE_TICKS);
  assert.equal(m.st.traps[0].state, "CLOSED");
  assert.equal(ev(m, "doorSlammed").length, 1);
});

test("un robot qui SAUTE dans l'encadrement est touché plus tôt : le panneau le rencontre plus haut", () => {
  const a = make(); inDoorway(a, 600); release(a);
  const b = make(); inDoorway(b, 200); release(b);
  const when = (m) => { for (let k = 0; k < 30 && m.st.robot; k++) { m.run(1); inDoorway.skip = 1; if (m.st.robot) { m.st.robot.y = px(m === b ? 200 : 600); m.st.robot.vy = 0; } } return ev(m, "robotDied")[0].tick; };
  assert.ok(when(b) < when(a), "touché plus tôt en haut");
});

test("les CARCASSES dans l'encadrement sont détruites (poussière) ; celles hors du panneau restent ; les places libérées servent au quota", () => {
  const m = make();
  const mk = (x) => { const c = { ...m.weight, id: uid++, x: px(x), y: px(640 - 40) }; m.st.carcasses.push(c); return c; };
  const under = mk(902), beside = mk(850), far = mk(1000);
  release(m); m.run(DOOR_CLOSE_TICKS + 3);
  const gone = ev(m, "carcassDestroyed").filter((e) => e.reason === "DOOR_CRUSH");
  assert.equal(gone.length, 1); assert.equal(gone[0].id, under.id);
  assert.ok(m.st.carcasses.includes(beside) && m.st.carcasses.includes(far), "les autres restent");
  assert.equal(m.st.traps[0].state, "CLOSED");
});

test("pendant la descente la porte n'est PAS solide (on ne pousse personne : on détruit) ; une fois fermée elle l'est", () => {
  const m = make(); release(m); m.run(3);
  assert.equal(m.st.traps[0].state, "CLOSING");
  const solids = (m2) => collectTerrain(m2.lv, m2.st).some((r) => r === m2.lv.traps[0].rect);        // la VRAIE collision : la porte est-elle dans le décor solide ?
  assert.equal(solids(m), false);
  m.run(DOOR_CLOSE_TICKS);
  assert.equal(solids(m), true);
  m.st.robot.x = px(870); m.st.robot.y = px(600);
  for (let i = 0; i < 40; i++) stepGame(m.st, m.lv, 4 /* DROITE */ , m.events);
  assert.ok(m.st.robot.x / 16 + 24 <= 900 + 1, "bloqué par la porte fermée : " + m.st.robot.x / 16);
});

test("rouvrir EN COURS de fermeture sauve ce qui est dessous : le panneau remonte, plus rien n'est détruit", () => {
  const m = make(); inDoorway(m); release(m);
  m.run(8);
  assert.equal(m.st.traps[0].state, "CLOSING");
  m.st.carcasses.push(m.weight); m.run(1);                               // on repose le poids sur la plaque
  assert.equal(m.st.traps[0].state, "OPEN");
  m.run(30);
  assert.ok(m.st.robot, "le robot a survécu");
  assert.equal(m.st.deaths, 0);
  assert.equal(ev(m, "doorSlammed").length, 0);
});

test("le robot capturé par un portail est invulnérable aussi sous un panneau", () => {
  const m = make({ traps: [...BASE.traps, { id: "a", type: "PORTAL", rect: { x: 896, y: 632, w: 44, h: 8 }, params: { pair: "b" } }, { id: "b", type: "PORTAL", rect: { x: 300, y: 632, w: 44, h: 8 }, params: {} }] });
  inDoorway(m); release(m); m.run(1);
  assert.ok(m.st.transit, "capturé par le portail qui est sous la porte");
  m.run(DOOR_CLOSE_TICKS + 2);
  assert.equal(m.st.deaths, 0);
});

test("la même porte, rejouée, détruit exactement les mêmes choses (déterminisme)", () => {
  const play = () => { uid = 900; const m = make(); inDoorway(m); release(m); m.run(60); return hashState({ s: m.st, e: m.events }); };
  assert.equal(play(), play());
});

test("la hauteur du caisson est la même pour le moteur et le dessin (22 px, bornée entre 10 et 30 % de la hauteur)", () => {
  assert.equal(doorHousing(540 * 16) / 16, 22);
  assert.equal(doorHousing(20 * 16) / 16, 10, "porte courte : caisson minimal");
});
