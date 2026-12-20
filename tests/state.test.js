import test from "node:test";
import assert from "node:assert/strict";
import { createInitialState, cloneState, serializeState, hashState } from "../src/core/state.js";
import { px, SUB } from "../src/core/constants.js";

const level = { id: "t", width: px(1280), spawn: { x: px(100), y: px(500) }, seed: 12345 };

test("l'état initial est créé avec les bonnes valeurs", () => {
  const s = createInitialState(level);
  assert.equal(s.tick, 0);
  assert.equal(s.rng, 12345);
  assert.equal(s.gravityDir, 1);
  assert.deepEqual(s.carcasses, []);
});

test("cloneState produit une copie indépendante et identique", () => {
  const a = createInitialState(level);
  a.carcasses.push({ id: 1, x: 16, y: 32 });
  const b = cloneState(a);
  assert.deepEqual(a, b);
  b.carcasses[0].x = 999;
  assert.equal(a.carcasses[0].x, 16);
});

test("le hash ne dépend pas de l'ordre des clés", () => {
  const a = { tick: 1, rng: 2 };
  const b = { rng: 2, tick: 1 };
  assert.equal(serializeState(a), serializeState(b));
  assert.equal(hashState(a), hashState(b));
});

test("le hash change quand l'état change", () => {
  const a = createInitialState(level);
  const b = cloneState(a);
  b.tick++;
  assert.notEqual(hashState(a), hashState(b));
});

test("les unités tiennent dans un int32 (1280x720 px)", () => {
  assert.ok(px(1280) * 1 < 2 ** 31);
  assert.equal(px(1), SUB);
});
