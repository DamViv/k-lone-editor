// CHARGE d'un robot (calcul pur, src/core/load.js) : somme des poids des robots vivants empilés au-dessus, carcasses exclues.
import test from "node:test";
import assert from "node:assert/strict";
import { loadOf, supportOf, liveRobots } from "../src/core/load.js";
import { CHASSIS } from "../src/core/chassis.js";

const SUB = 16;
/** Robot `k` posé avec ses pieds à `feetY` px, à `x` px. */
const bot = (id, k, x, feetY) => ({ id, chassis: k, x: x * SUB, y: feetY * SUB - CHASSIS[k].h, w: CHASSIS[k].w, h: CHASSIS[k].h });
const st = (robot, others, carcasses = []) => ({ robot, others, carcasses });

test("charge : 0 sans passager ; le poids du passager ; les passagers des passagers comptent (pile de 3)", () => {
  const a = bot(1, "SHIELD", 100, 640), b = bot(-1, "ATTRACTOR", 104, 640 - 48), c = bot(-2, "RUNNER", 104, 640 - 88);
  const s = st(a, [b, c]);
  assert.equal(loadOf(s, c), 0);
  assert.equal(loadOf(s, b), 3, "le PLANEUR porte un COUREUR");
  assert.equal(loadOf(s, a), 5, "le BLINDÉ porte PLANEUR + COUREUR");
  assert.equal(supportOf(liveRobots(s), b), a);
});

test("charge : toujours 0 sans robots multiples (pas de state.others)", () => {
  const a = bot(1, "RUNNER", 100, 640);
  assert.equal(loadOf({ robot: a, carcasses: [] }, a), 0);
});

test("charge : une CARCASSE portée compte et TRANSMET (robot ← carcasse ← robot : tout compte) — règle du 13/12/2026", () => {
  const a = bot(1, "RUNNER", 100, 640);
  const k = { id: 50, chassis: "RUNNER", x: 100 * SUB, y: (600 - 40) * SUB, w: 24 * SUB, h: 40 * SUB };   // carcasse sur la tête de a
  const c = bot(-1, "SHIELD", 100, 560);                                                             // BLINDÉ debout sur la carcasse
  const s = st(a, [c], [k]);
  assert.equal(loadOf(s, a), 3 + 4, "la carcasse (3) et le BLINDÉ qu'elle porte (4)");
  assert.equal(loadOf(s, k), 4, "la carcasse porte le BLINDÉ");
  assert.equal(supportOf([a, c, k].sort((p, q) => p.id - q.id), c), k);
});

test("charge : posé sur deux robots, il ne pèse que sur celui qu'il recouvre le plus ; à égalité, le plus petit id ; même résultat quel que soit le robot contrôlé", () => {
  const a = bot(-2, "RUNNER", 100, 640), b = bot(-1, "RUNNER", 124, 640);
  const r1 = bot(5, "RUNNER", 110, 600);                   // 14 px sur a, 10 px sur b
  assert.deepEqual([loadOf(st(r1, [a, b]), a), loadOf(st(r1, [a, b]), b)], [3, 0]);
  const r2 = bot(5, "RUNNER", 112, 600);                   // 12 px sur chacun : le plus petit id (-2 : a)
  assert.deepEqual([loadOf(st(r2, [a, b]), a), loadOf(st(r2, [a, b]), b)], [3, 0]);
  assert.deepEqual([loadOf(st(a, [r2, b]), a), loadOf(st(b, [a, r2]), b)], [3, 0], "ordre interne indifférent");
});

test("charge : décollé d'un sous-pixel, il n'est plus un passager", () => {
  const a = bot(1, "RUNNER", 100, 640), b = bot(-1, "RUNNER", 100, 600);
  b.y -= 1;
  assert.equal(loadOf(st(a, [b]), a), 0);
});

// ===================== SAUT ET PLANÉ AVEC CHARGE (moteur réel) =====================
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { loadedFlight } from "../src/core/load.js";
import { LOAD_SQRT_1024, JUMP_CUT_SPEED, MAX_FALL_SPEED } from "../src/core/constants.js";

/** Le robot imprimé `me` (au départ x=100), avec `riders` posés en pile sur sa tête ; il saute (appui long ou tap). */
function jump(me, riders, hold = 40) {
  let feet = 600 + 40 - CHASSIS[me].h / 16;                 // haut du porteur (sol à 640)
  const squad = riders.map((k) => { const s = { chassis: k, x: 100 + (CHASSIS[me].w / 16 - CHASSIS[k].w / 16) / 2 + (24 - CHASSIS[k].w / 16) / 2, y: feet - 40 }; feet -= CHASSIS[k].h / 16; return s; });
  const lv = buildLevel({ id: "j", width: 640, seed: 1, roster: [me], entry: { x: 100, y: 600 }, exit: { x: 580, y: 560, w: 40, h: 80 },
    terrain: [{ x: 0, y: 640, w: 640, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 620, y: 0, w: 20, h: 640 }], ...(squad.length ? { squad } : {}) });
  const st = createGame(lv);
  for (let t = 0; t < 40; t++) stepGame(st, lv, 0, []);
  const y0 = st.robot.y; let top = y0, riderOnHead = true;
  for (let t = 0; t < 120; t++) {
    stepGame(st, lv, t < hold ? INPUT.JUMP : 0, []);
    top = Math.min(top, st.robot.y);
    if (st.others && st.others.length && st.others.every((o) => o.y + o.h > st.robot.y)) riderOnHead = false;
  }
  return { h: (y0 - top) / SUB, riderOnHead, st };
}

test("saut chargé : la HAUTEUR est multipliée par (P − C) / P (table de racines) ; exemple COUREUR + ASPIRATEUR : 69 px au lieu de 105", () => {
  assert.equal(jump("RUNNER", []).h, 105);
  assert.equal(jump("RUNNER", ["VACUUM"]).h, 69.0625, "≈ 2/3 de 105");
  assert.equal(jump("RUNNER", ["ATTRACTOR"]).h, 33, "≈ 1/3");
  assert.equal(jump("RUNNER", ["RUNNER"]).h, 0, "charge 3 = poids 3 : pas de saut");
  assert.equal(jump("SHIELD", ["RUNNER"]).h, 10.9375, "≈ 1/4 de 48");
  assert.equal(jump("ATTRACTOR", ["VACUUM"]).h, 36.75, "≈ 1/2 de 76,5");
  assert.equal(jump("VACUUM", ["VACUUM"]).h, 0);
});

test("saut chargé : le saut variable est gardé (un tap reste plus bas qu'un appui long, dans la même proportion)", () => {
  assert.equal(jump("RUNNER", [], 1).h, 43);
  const tap = jump("RUNNER", ["VACUUM"], 1).h;
  assert.ok(tap > 25 && tap < 35, `tap chargé ${tap} px (≈ 2/3 de 43)`);
});

test("saut chargé : le passager monte AVEC le porteur et reste sur sa tête (fin de « le porteur ne peut pas sauter »)", () => {
  const r = jump("RUNNER", ["VACUUM"]);
  assert.equal(r.riderOnHead, true);
  assert.equal(r.st.others[0].y + r.st.others[0].h, r.st.robot.y, "reposé sur sa tête à l'atterrissage");
});

test("plané chargé : la PORTÉE du PLANEUR est multipliée par (P − C) / P : chute plafonnée 26 -> 52 avec un ASPIRATEUR, chute normale au-delà", () => {
  const pl = CHASSIS.ATTRACTOR;
  assert.equal(loadedFlight(pl, 0, JUMP_CUT_SPEED).maxFall, 26);
  assert.equal(loadedFlight(pl, 1, JUMP_CUT_SPEED).maxFall, 52);
  assert.equal(loadedFlight(pl, 2, JUMP_CUT_SPEED).maxFall, MAX_FALL_SPEED);
  assert.equal(loadedFlight(pl, 3, JUMP_CUT_SPEED).maxFall, MAX_FALL_SPEED);
  assert.equal(loadedFlight(CHASSIS.RUNNER, 1, JUMP_CUT_SPEED).maxFall, MAX_FALL_SPEED, "les autres corps ne planent pas : inchangé");
  assert.deepEqual(loadedFlight(CHASSIS.RUNNER, 0, JUMP_CUT_SPEED), { jump: CHASSIS.RUNNER.jump, cut: JUMP_CUT_SPEED, maxFall: CHASSIS.RUNNER.maxFall }, "sans charge : valeurs exactes du châssis");
  assert.deepEqual(LOAD_SQRT_1024[3], [1024, 836, 591, 0]);
});
