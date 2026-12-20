// Niveau d'essai à BOUCLE « Deux portes au-dessus du vide » (essai-boucle-01, docs/ETUDE-BOUCLES.md §7) : ce qui fait l'intérêt du
// niveau doit rester vrai. Mesures dans le VRAI moteur (tools/author-loop.mjs fait la même chose et écrit la solution).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { replay, unrle } from "../src/core/replay.js";

const { RIGHT, JUMP, SWAP, REC } = INPUT;
const json = JSON.parse(fs.readFileSync(new URL("../levels/essai-boucle-01.json", import.meta.url), "utf8"));
const level = buildLevel(json);

/** Partie type : préfixe, attente w, course à droite, saut (doigt gardé 20 ticks) dès x >= jx. */
function attempt(prefix, w, jx) {
  const s = createGame(level, []);
  for (const m of [...prefix, ...Array(w).fill(0)]) stepGame(s, level, m, []);
  let jumpT = -1;
  for (let t = 0; t < 400 && s.phase === "PLAYING" && s.robot && s.robot.id === 1; t++) {
    if (jumpT < 0 && s.robot.x >= jx * 16) jumpT = t;
    stepGame(s, level, jumpT >= 0 && t - jumpT < 20 ? RIGHT | JUMP : RIGHT, []);
  }
  return s.phase === "WON";
}
const JX = [284, 296, 308, 319];

test("essai-boucle-01 : niveau à boucles (3 s), deux robots, aucune réimpression ; la solution déclarée GAGNE en lançant une boucle", () => {
  assert.deepEqual(level.loops, { maxTicks: 180 });
  assert.equal(level.squad.length, 1); assert.deepEqual(json.team.bodies, ["RUNNER"]);
  const r = replay(level, level.meta.declaredSolution);
  assert.equal(r.phase, "WON"); assert.equal(r.deaths, 0);
  assert.ok(r.events.some((e) => e.type === "loopStarted"), "la solution lance une boucle");
  assert.ok(unrle(level.meta.declaredSolution).some((m) => m & REC), "avec la touche REC");
  const X = r.state.others.find((o) => o.id === -1);
  assert.ok(X && X.loop, "X est encore en boucle à la victoire");
});

test("essai-boucle-01 : AUCUN appui entre les deux portes (le sol s'arrête au bord de D1 et reprend au bord de D2)", () => {
  const d1 = json.traps.find((t) => t.id === "D1").rect, d2 = json.traps.find((t) => t.id === "D2").rect;
  const floors = json.terrain.filter((t) => t.y === 640);
  assert.ok(floors.some((f) => f.x + f.w === d1.x + d1.w), "le sol de gauche finit sous D1");
  assert.ok(floors.some((f) => f.x === d2.x + d2.w), "le sol de droite commence après D2");
  assert.ok(!json.terrain.some((t) => t.x < d2.x && t.x + t.w > d1.x + d1.w && t.y > 380), "rien entre les portes");
});

test("essai-boucle-01 : avec la boucle, beaucoup de départs gagnent ; sans boucle (X immobile sur A, ou posé sur B), aucun", () => {
  const K = 34, cycle = 90;
  const loop = [SWAP, 0, REC, ...Array(K).fill(RIGHT), REC];
  const onB = [SWAP, 0, ...Array(K).fill(RIGHT), SWAP, 0];
  const count = (prefix) => { let n = 0; for (let w = 0; w < cycle; w += 2) if (JX.some((jx) => attempt(prefix, w, jx))) n++; return n; };
  const withLoop = count(loop);
  assert.ok(withLoop >= 30, `avec boucle : ${withLoop} départs gagnants sur 45`);
  assert.equal(count([]), 0, "X immobile sur A : aucun");
  assert.equal(count(onB), 0, "X posé sur B : aucun");
});
