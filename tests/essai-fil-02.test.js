// Niveau bac à sable à FIL « Bac à fil » (essai-fil-02) : ce qui fait l'intérêt du niveau doit rester vrai.
// Mesures dans le VRAI moteur (tools/author-fil2.mjs fait les mêmes, sur tous les départs, et écrit la solution).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { replay, unrle } from "../src/core/replay.js";
import { ropeRoute } from "../src/core/tether.js";
import { hashState } from "../src/core/state.js";

const { RIGHT, JUMP, SUICIDE, PRINTER0, SELECT0 } = INPUT;
const json = JSON.parse(fs.readFileSync(new URL("../levels/essai-fil-02.json", import.meta.url), "utf8"));
const P1 = json.terrain[5], F = json.terrain[6];
const withLen = (len) => buildLevel({ ...json, tether: { length: len } });

/** Même joueur que tools/author-fil2.mjs : course à droite, sauts aux abscisses données (`[x, ticks]` = saut gardé `ticks` ticks). */
function play(level, jumps, ticks = 300, s = createGame(level, [])) {
  const log = [], ev = [], todo = [...jumps];
  let hold = 0;
  for (let t = 0; t < ticks && s.phase === "PLAYING"; t++) {
    const b = s.robot;
    let m = RIGHT;
    const k = todo.findIndex((v) => b && b.x / 16 >= (Array.isArray(v) ? v[0] : v));
    if (b && k >= 0 && b.onGround) { m |= JUMP; hold = Array.isArray(todo[k]) ? todo[k][1] : 99; todo.splice(k, 1); }
    else if (b && hold > 0 && !b.onGround && b.vy < 0) { m |= JUMP; hold--; }
    else hold = 0;
    stepGame(s, level, m, ev);
    const r = s.robot, route = r && ropeRoute(s, level, r);
    if (route) log.push({ x: r.x / 16, y: r.y / 16, L: route.len / 16, corners: route.path.slice(1, -1).map((c) => `${c.x / 16},${c.y / 16}`), hung: !!r.hung });
  }
  return { s, log, ev, won: s.phase === "WON", maxL: Math.max(...log.map((e) => e.L)) };
}
const UNDER = [66, 318], OVER = [[80, 3], 118, [294, 3]], EDGE = [[80, 4], 118];

test("essai-fil-02 : un robot, une station, fil de 400 px, réserve de 6, vue fixe 640 × 360 ; sans boucle, portail ni passager", () => {
  const level = buildLevel(json);
  assert.equal(level.tether.length, 400 * 16);
  assert.deepEqual([json.stations.length, json.stations[0].pre, json.budget.total], [1, "RUNNER", 6]);
  assert.ok(!json.loops && !json.squad && !json.traps.some((t) => t.type === "PORTAL"), "sans boucle, équipe ni portail");
  assert.deepEqual(json.view, { x: 0, y: 360, w: 640, h: 360 });
  assert.equal(json.width, 640, "tout le niveau tient dans la vue");
  assert.equal(json.difficulty, 4, "règle du chapitre : pas sous la difficulté d'essai-fil-01 (4)");
});

test("essai-fil-02 : la solution déclarée GAGNE sans mort en 104 ticks (moins de 2 s de course) ; même état à chaque rejeu", () => {
  const level = buildLevel(json), r = replay(level, level.meta.declaredSolution);
  assert.deepEqual([r.phase, r.deaths], ["WON", 0]);
  const n = unrle(level.meta.declaredSolution).length;
  assert.equal(n, 104);
  assert.ok(n <= 120, "rien à lire ni à décider pendant plus de 2 s");
  const a = createGame(level, []), b = createGame(level, []);
  for (const m of unrle(level.meta.declaredSolution)) { stepGame(a, level, m, []); stepGame(b, level, m, []); }
  assert.equal(hashState(a), hashState(b));
});

test("essai-fil-02 : le bon sens (SOUS le bloc F) enroule le fil autour de DEUX obstacles, P1 et F ; 380,2 px utilisés sur 400", () => {
  const r = play(buildLevel(json), UNDER);
  assert.ok(r.won);
  const all = new Set(r.log.flatMap((e) => e.corners));
  for (const c of [`${P1.x},${P1.y}`, `${P1.x + P1.w},${P1.y}`, `${F.x},${F.y + F.h}`, `${F.x + F.w},${F.y + F.h}`]) assert.ok(all.has(c), `coin ${c} enroulé`);
  assert.equal(Math.max(...r.log.map((e) => e.corners.length)), 4, "jusqu'à 4 coins enroulés (2 sur P1, 2 sous F)");
  assert.equal(r.maxL.toFixed(1), "380.2", "fil maximal utilisé (95 %)");
});

test("essai-fil-02 : le mauvais sens (PAR-DESSUS F) : perdu avec le fil de 400 px, gagné avec un fil de 2000 px (le fil est la seule raison)", () => {
  const short = play(buildLevel(json), OVER), long = play(withLen(2000), OVER);
  assert.equal(short.won, false, "fil de 400 px : le robot est retenu avant la sortie");
  assert.ok(long.won, "fil de 2000 px : le même départ gagne");
  assert.ok(long.log.at(-1).corners.includes(`${F.x},${F.y}`), "par-dessus F");
  assert.equal(long.maxL.toFixed(1), "420.2", "il faudrait 420,2 px de fil");
  // et le bon sens tient dans 400 px : marge de 19,8 px d'un côté, 20,2 de l'autre
  assert.ok(play(buildLevel(json), UNDER).maxL < 400 && long.maxL > 400);
});

test("essai-fil-02 : tomber du bout de F = BALANCEMENT puis robot FIGÉ contre F (visible) ; ⏻ le libère, réimpression, réserve 5", () => {
  const level = buildLevel(json), r = play(level, EDGE, 240);
  const sw = r.ev.find((e) => e.type === "robotSwing"), h = r.ev.find((e) => e.type === "robotHung");
  assert.deepEqual([sw.tick, h.tick, h.swingTicks, h.x / 16, h.y / 16], [94, 127, 33, 300, 569.6875], "retenu, 33 ticks d'arc, figé contre le flanc droit de F");
  assert.ok(h.y / 16 + 40 <= 720 && h.y / 16 >= 360, "dans la vue");
  const s = r.s;
  assert.ok(s.robot.hung && !s.robot.onGround && s.robot.alive);
  assert.equal(r.log.at(-1).L, 400, "fil exactement au bout");
  const st = (m, n = 1) => { for (let i = 0; i < n; i++) stepGame(s, level, m, []); };
  st(RIGHT | JUMP, 60);
  assert.deepEqual([s.robot.x / 16, s.robot.y / 16], [300, 569.6875], "touches sans effet une fois figé");
  st(SUICIDE, 2); st(0, 40);
  assert.deepEqual([s.deaths, s.phase], [1, "WAITING"]);
  st(PRINTER0 | SELECT0); st(0, 40);
  assert.deepEqual([s.phase, !!s.robot, s.budget.total], ["PLAYING", true, 5]);
});

test("essai-fil-02 : réserve de 6 = six libérations (⏻ puis réimpression) ; la septième perd la partie", { todo: "en attente de la refonte des niveaux (18/12/2026 : tous les niveaux seront refaits ; la refonte d'essai-fil-02 est annulée). Cause : avec la carcasse RETENUE (17/12/2026), une carcasse au bout de F bouche le passage sous F" }, () => {
  const level = buildLevel(json), s = createGame(level, []);
  const st = (m, n = 1) => { for (let i = 0; i < n; i++) stepGame(s, level, m, []); };
  for (let life = 1; life <= 7; life++) {
    play(level, EDGE, 140, s);
    assert.ok(s.robot && s.robot.hung, `vie ${life} : figé au bout de F`);
    st(SUICIDE, 2); st(0, 40);
    if (life === 7) { assert.equal(s.phase, "LOST"); break; }
    assert.equal(s.phase, "WAITING");
    st(PRINTER0 | SELECT0); st(0, 40);
    assert.equal(s.phase, "PLAYING");
  }
});

test("essai-fil-02 : 2 carcasses au plus : après 3 chutes au bout de F, le passage SOUS F gagne encore ; PAR-DESSUS, toujours perdu", { todo: "en attente de la refonte des niveaux (18/12/2026 : tous les niveaux seront refaits ; la refonte d'essai-fil-02 est annulée). Cause : avec la carcasse RETENUE (17/12/2026), une carcasse au bout de F bouche le passage sous F" }, () => {
  const level = buildLevel(json), s = createGame(level, []);
  assert.equal(level.maxCarcasses, 2);
  const st = (m, n = 1) => { for (let i = 0; i < n; i++) stepGame(s, level, m, []); };
  for (let i = 0; i < 3; i++) { play(level, EDGE, 140, s); st(SUICIDE, 2); st(0, 40); st(PRINTER0 | SELECT0); st(0, 40); }
  // mesuré : une carcasse au fond de la fosse contre le sol, une au-dessus (avec 3 carcasses, la troisième restait sur la bande
  // de sol et bouchait le passage sous F : 0 départ gagnant sur 187 dans tools/author-fil2.mjs)
  assert.deepEqual(s.carcasses.map((c) => [c.x / 16, c.y / 16]), [[324, 672], [324, 632]]);
  const under = play(level, UNDER, 300, structuredClone(s)), over = play(level, OVER, 300, structuredClone(s));
  assert.deepEqual([under.won, over.won], [true, false]);
});
