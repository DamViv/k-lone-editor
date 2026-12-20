// Niveau d'essai à FIL « Fil court » (essai-fil-01, docs/ETUDE-FIL.md) : ce qui fait l'intérêt du niveau doit rester vrai.
// Mesures dans le VRAI moteur (tools/author-fil.mjs fait la même chose et écrit la solution).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { replay } from "../src/core/replay.js";
import { ropeLength } from "../src/core/tether.js";

const { LEFT, RIGHT, JUMP, SWAP } = INPUT;
const json = JSON.parse(fs.readFileSync(new URL("../levels/essai-fil-01.json", import.meta.url), "utf8"));
const level = buildLevel(json);
const F = (m, n) => Array(n).fill(m);
const FAMILIES = {
  aloneA: (w, k, s) => [...F(0, w), ...(s ? [...F(RIGHT, 20), ...F(RIGHT | JUMP, 12)] : []), ...F(RIGHT, 260)],
  aPlate: (w, k, s) => [...F(0, w), ...F(RIGHT, k), ...F(0, 10), ...(s ? F(RIGHT | JUMP, 12) : []), ...F(RIGHT, 240)],
  aloneB: (w, k, s) => [...F(0, w), SWAP, 0, ...F(LEFT, 2 * k), ...F(0, 10), ...(s ? F(RIGHT | JUMP, 12) : []), ...F(RIGHT, 200)],
  duo: (w, k, s) => [...F(0, w), ...F(RIGHT, k), ...F(0, 10), SWAP, 0, ...(s ? F(RIGHT | JUMP, 12) : []), ...F(RIGHT, 200)],
};
function wins(lv, seq) { const s = createGame(lv, []); for (const m of seq) { stepGame(s, lv, m, []); if (s.phase === "WON") return true; } return false; }
function count(lv, f, step = 2) { let n = 0; for (let w = 0; w < 10; w += step) for (let k = 10; k < 40; k += 2) for (const s of [0, 1]) if (wins(lv, f(w, k, s))) n++; return n; }

test("essai-fil-01 : fil de 150 px, deux stations, aucune réimpression, sol plat ; la solution déclarée GAGNE sans mort", () => {
  assert.equal(level.tether.length, 150 * 16);
  assert.equal(level.stations.length, 2); assert.equal(level.budget.total, 0);
  assert.ok(json.terrain.filter((t) => t.y === 640).length === 1 && json.terrain.find((t) => t.y === 640).w === 600, "un seul sol, plat, d'un mur à l'autre : aucun vide, aucun robot suspendu possible");
  const r = replay(level, level.meta.declaredSolution);
  assert.equal(r.phase, "WON"); assert.equal(r.deaths, 0);
  assert.ok(!r.events.some((e) => e.type === "robotHung"));
  assert.ok(r.state.robot.id !== 1, "c'est le robot de B qui gagne");
});

test("essai-fil-01 : la portée du fil sépare les rôles (A atteint la plaque, pas la porte ; B atteint la sortie, pas la plaque)", () => {
  const plate = json.plates[0].rect, door = json.traps[0].rect;                     // px (le moteur compte en 1/16 px)
  const far = (seq) => { const s = createGame(level, []); for (const m of seq) stepGame(s, level, m, []); return s; };
  const sa = far(F(RIGHT, 200)), a0 = sa.robot, a = { x: a0.x / 16, w: a0.w / 16 };
  assert.ok(a.x + a.w < door.x, "A s'arrête avant la porte");
  assert.ok(a.x > plate.x && sa.traps[0].state !== "CLOSED", "A est passé sur la plaque : la porte est ouverte (SET_ON)");
  const sb = far([SWAP, 0, ...F(LEFT, 200)]), b0 = sb.robot, b = { x: b0.x / 16 };
  assert.ok(b.x > plate.x + plate.w, "B ne touche pas la plaque");
  assert.equal(ropeLength(sb, level, b0), 150 * 16, "B est au bout de son fil");
});

test("essai-fil-01 : AVEC le fil, seul le duo gagne ; SANS le fil, A gagne seul (mesures de tools/author-fil.mjs, un départ sur deux)", () => {
  const { tether, ...bare } = json, noRope = buildLevel(bare);
  assert.equal(count(level, FAMILIES.aloneA), 0, "A seul : aucun");
  assert.equal(count(level, FAMILIES.aPlate), 0, "A sur P puis A : aucun");
  assert.equal(count(level, FAMILIES.aloneB), 0, "B seul : aucun");
  assert.equal(count(level, FAMILIES.duo), 110, "duo : 110 sur 150");
  assert.equal(count(noRope, FAMILIES.aloneA), 150, "sans fil, A seul gagne toujours");
});
