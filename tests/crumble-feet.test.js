// SOL FRIABLE SOUS LES PIEDS (22/12/2026, src/core/traps.js stepCrumbles) : un robot vivant posé dessus l'arme, il reste
// solide pendant son délai puis disparaît. Salles construites EN MÉMOIRE (aucun niveau du dépôt). Défaut réintroduit : vu.
import test from "node:test";
import assert from "node:assert/strict";
import { px } from "../src/core/constants.js";
import { engine, mutant } from "./helpers/mutant.js";

const REAL = await engine();
const FLOOR = { x: 0, y: 680, w: 1280, h: 40 }, CEIL = { x: 0, y: 0, w: 1280, h: 40 }, WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }];
const CRUMBLE = (extra = {}) => ({ id: "f", type: "CRUMBLE", rect: { x: 300, y: 500, w: 100, h: 20 }, params: { delayTicks: 15 }, ...extra });

function room(E, extra = {}) {
  const level = E.buildLevel({ id: "t", width: 1280, entry: { x: 100, y: 640 }, exit: { x: 1200, y: 100, w: 20, h: 20 }, terrain: [FLOOR, CEIL, ...WALLS], traps: [CRUMBLE()], ...extra });
  const events = [];
  const c = { E, level, events, state: E.createGame(level, events) };
  c.step = (n = 1) => { for (let k = 0; k < n; k++) E.stepGame(c.state, c.level, 0, c.events); };
  c.trap = () => c.state.traps[0].state;
  return c;
}
const put = (body, x, y) => { body.x = px(x); body.y = px(y); body.vx = 0; body.vy = 0; };

/** Robot posé sur le sol friable : armé au premier tick, solide pendant le délai, puis disparu ; le robot tombe au sol. */
function standsAndFalls(E) {
  const c = room(E);
  put(c.state.robot, 320, 500 - 40);
  c.step();
  const armed = c.trap() === "ARMED";
  c.step(13);
  const solid = c.state.robot.y + c.state.robot.h === px(500);
  c.step(2);
  const done = c.trap() === "DONE";
  c.step(40);
  return { armed, solid, done, fell: c.state.robot.y + c.state.robot.h === px(680) };
}

test("sol friable : un robot posé dessus l'arme ; solide pendant le délai ; puis il disparaît et le robot tombe", () => {
  assert.deepEqual(standsAndFalls(REAL), { armed: true, solid: true, done: true, fell: true });
});

test("sol friable : NON armé par un robot qui le touche par le côté, ni par une carcasse posée dessus, ni s'il est traversable", () => {
  const side = room(REAL, { traps: [CRUMBLE({ rect: { x: 300, y: 600, w: 100, h: 80 } })] });   // bloc posé sur le sol : on le longe
  put(side.state.robot, 276, 640); side.step(30);
  assert.equal(side.trap(), "IDLE", "contre le côté");
  const carc = room(REAL);
  put(carc.state.robot, 900, 640);
  carc.state.carcasses.push({ id: 901, chassis: "RUNNER", x: px(330), y: px(460), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, pushable: true, phase: "SOLID", phaseEndTick: -1 });
  carc.step(30);
  assert.equal(carc.trap(), "IDLE", "carcasse dessus");
  const ghost = room(REAL, { traps: [CRUMBLE({ ghost: true })] });
  put(ghost.state.robot, 320, 460); ghost.step(30);
  assert.equal(ghost.trap(), "IDLE", "traversable");
});

test("sol friable et gravité : au plafond, le robot l'arme par DESSOUS ; au sol, une tête qui touche le dessous ne l'arme pas", () => {
  const ceil = room(REAL, { entry: { x: 100, y: 100, gravity: -1 } });
  put(ceil.state.robot, 320, 520); ceil.step();
  assert.equal(ceil.trap(), "ARMED", "robot au plafond, collé sous le bloc");
  const head = room(REAL);
  put(head.state.robot, 320, 520); head.state.robot.vy = -px(1); head.step(3);   // tête contre le dessous, gravité normale
  assert.equal(head.trap(), "IDLE");
});

test("sol friable : un robot EN VEILLE posé dessus l'arme aussi ; un déclencheur l'arme toujours", () => {
  const sq = room(REAL, { squad: [{ chassis: "RUNNER", x: 320, y: 460 }] });
  put(sq.state.robot, 900, 640); sq.step(3);
  assert.equal(sq.trap(), "ARMED");
  const trig = room(REAL, { triggers: [{ id: "t", rect: { x: 600, y: 600, w: 40, h: 80 }, trapIds: ["f"] }] });
  put(trig.state.robot, 605, 640); trig.step(2);
  assert.equal(trig.trap(), "ARMED");
});

test("défaut réintroduit : sans l'armement sous les pieds (le moteur d'avant), le sol friable ne bouge jamais : vu", async () => {
  const M = await mutant("friable-muet", [["game.js", "  stepCrumbles(state, level, events);", "  // (défaut)"]]);
  assert.deepEqual(standsAndFalls(M), { armed: false, solid: true, done: false, fell: false });
});
