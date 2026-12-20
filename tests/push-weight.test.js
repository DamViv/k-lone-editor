// POIDS DE POUSSÉE (décidé le 13/12/2026) : ASPIRATEUR 1 < PLANEUR 2 < COUREUR 3 < BLINDÉ 4. Un robot pousse une file
// (carcasses et robots en veille) dont le poids TOTAL ne dépasse pas le sien. Seul le poids décide : un cadavre de BLINDÉ
// n'est poussé que par un BLINDÉ. La limite de corps de front (pushChain) reste en place. `mass` (plaques lourdes) ne change pas.
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { CHASSIS } from "../src/core/chassis.js";
import { pushWeightOf } from "../src/core/carcasses.js";

const SUB = 16;
/** Un robot `chassis` à x=100, et une file de cadavres collés bout à bout devant lui (à partir de x=200). */
function line(chassis, bodies, squad) {
  const lv = buildLevel({ id: "pw", width: 1280, seed: 1, roster: [chassis], entry: { x: 100, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
    terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 1260, y: 0, w: 20, h: 640 }], ...(squad ? { squad } : {}) });
  const st = createGame(lv);
  let x = 200 * SUB;
  const ks = bodies.map((k, i) => {
    const d = CHASSIS[k], c = { id: 100 + i, chassis: k, x, y: 640 * SUB - d.h, w: d.w, h: d.h, bornTick: 0, purgeable: d.isPurgeable(), immuneUntilTick: 0,
      claimedBy: null, vy: 0, mass: d.mass, pushable: d.pushable !== false, phase: "SOLID", phaseEndTick: -1 };
    x += d.w; st.carcasses.push(c); return c;
  });
  const x0 = ks.map((c) => c.x);
  for (let t = 0; t < 120; t++) stepGame(st, lv, INPUT.RIGHT, []);
  return { st, moved: ks.map((c, i) => c.x > x0[i]) };
}
const pushes = (chassis, bodies) => line(chassis, bodies).moved.every(Boolean);

test("poids : l'échelle ASPIRATEUR 1, PLANEUR 2, COUREUR 3, BLINDÉ 4, calculée depuis le châssis ; `mass` (plaques) inchangé", () => {
  assert.deepEqual(["VACUUM", "ATTRACTOR", "RUNNER", "SHIELD"].map((k) => pushWeightOf({ chassis: k })), [1, 2, 3, 4]);
  assert.deepEqual(["VACUUM", "ATTRACTOR", "RUNNER", "SHIELD"].map((k) => CHASSIS[k].mass), [1, 1, 1, 3]);
});

test("poids : un robot pousse au plus SON poids (exemples de la règle)", () => {
  assert.equal(pushes("SHIELD", ["ATTRACTOR", "ATTRACTOR"]), true, "BLINDÉ : 2 PLANEURS (2 + 2)");
  assert.equal(pushes("SHIELD", ["RUNNER", "VACUUM"]), true, "BLINDÉ : COUREUR + ASPIRATEUR (3 + 1)");
  assert.equal(pushes("SHIELD", ["RUNNER", "ATTRACTOR"]), false, "BLINDÉ : 3 + 2 = 5 > 4");
  assert.equal(pushes("RUNNER", ["RUNNER"]), true, "COUREUR : un COUREUR (sa propre masse)");
  assert.equal(pushes("RUNNER", ["RUNNER", "VACUUM"]), false, "COUREUR : 3 + 1 > 3");
  assert.equal(pushes("RUNNER", ["ATTRACTOR", "VACUUM"]), true, "COUREUR : 2 + 1");
  assert.equal(pushes("ATTRACTOR", ["RUNNER"]), false, "PLANEUR : 3 > 2");
  assert.equal(pushes("ATTRACTOR", ["VACUUM", "VACUUM"]), true, "PLANEUR : 1 + 1");
  assert.equal(pushes("VACUUM", ["VACUUM"]), true, "ASPIRATEUR : un ASPIRATEUR");
  assert.equal(pushes("VACUUM", ["ATTRACTOR"]), false, "ASPIRATEUR : 2 > 1");
});

test("poids : un cadavre de BLINDÉ n'est poussé QUE par un BLINDÉ (plus de règle spéciale) ; trop lourd = bloqué net, rien ne bouge", () => {
  assert.equal(pushes("SHIELD", ["SHIELD"]), true);
  for (const k of ["RUNNER", "ATTRACTOR", "VACUUM"]) {
    const r = line(k, ["SHIELD"]);
    assert.deepEqual(r.moved, [false], k);
    assert.equal(r.st.robot.x + r.st.robot.w, 200 * SUB, `${k} : arrêté contre le cadavre`);
  }
  assert.deepEqual(line("RUNNER", ["VACUUM", "RUNNER"]).moved, [false, false], "file trop lourde : même le premier corps ne bouge pas");
});

test("poids : la limite de corps de front reste en place (un châssis à pushChain réduit est bloqué même sous son poids)", () => {
  const keep = CHASSIS.SHIELD.pushChain;
  CHASSIS.SHIELD.pushChain = 1;                            // réglage d'essai : la limite seule doit bloquer
  try {
    assert.equal(pushes("SHIELD", ["VACUUM"]), true);
    assert.equal(pushes("SHIELD", ["VACUUM", "VACUUM"]), false, "2 corps de front > 1, alors que 1 + 1 <= 4");
  } finally { CHASSIS.SHIELD.pushChain = keep; }
});

test("poids : robots en veille poussés selon la même règle (un COUREUR pousse un COUREUR en veille, pas un BLINDÉ)", () => {
  const go = (me, other) => {
    const lv = buildLevel({ id: "pw2", width: 1280, seed: 1, roster: [me], entry: { x: 100, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
      terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 1260, y: 0, w: 20, h: 640 }], squad: [{ chassis: other, x: 200, y: 600 }] });
    const st = createGame(lv);
    for (let t = 0; t < 30; t++) stepGame(st, lv, 0, []);
    const x0 = st.others[0].x;
    for (let t = 0; t < 100; t++) stepGame(st, lv, INPUT.RIGHT, []);
    return st.others[0].x > x0;
  };
  assert.equal(go("RUNNER", "RUNNER"), true);
  assert.equal(go("RUNNER", "SHIELD"), false);
  assert.equal(go("SHIELD", "SHIELD"), true);
  assert.equal(go("VACUUM", "RUNNER"), false);
});
