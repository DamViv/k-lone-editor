import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { px } from "../src/core/constants.js";
import { INPUT, printerBit, PRINTER_MASK, MAX_PRINTERS } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, restartLevel, printerUnlocked, selectPrinter } from "../src/core/game.js";
import { spawnRobot } from "../src/core/robot.js";
import { hashState } from "../src/core/state.js";
import { REPRINT_TICKS } from "../src/core/constants.js";
import { sustainJump } from "./helpers/sustain-jump.js";

const { SUICIDE, RIGHT, LEFT, JUMP } = INPUT;
const raw = (n) => JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8"));
const load = (n) => buildLevel(raw(n));
const P = (v) => v / 16;
function game(name = "trio-01") { const level = load(name), events = []; return { level, events, state: createGame(level, events) }; }
const step = (g, i = 0) => { g.hold = g.hold || sustainJump(); return stepGame(g.state, g.level, g.hold(g.state, i), g.events); };   // doigt gardé sur SAUT pendant la montée
const run = (g, n, i = 0) => { for (let k = 0; k < n; k++) step(g, i); };
const evs = (g, t) => g.events.filter((e) => e.type === t);
/** Fait comme si le joueur avait atteint les checkpoints 1..k. */
function reach(g, k) { for (let i = 0; i < k; i++) g.state.checkpoints[i].reached = true; if (k) { g.state.printer = k; g.state.spawn = { ...g.level.printers[k].spawn }; } }

test("imprimantes : les bits existent, sont distincts, 5 imprimantes au plus", () => {
  const all = Object.values(INPUT);
  assert.equal(new Set(all).size, all.length);
  assert.equal(printerBit(0), INPUT.PRINTER0); assert.equal(printerBit(4), INPUT.PRINTER4);
  assert.equal(MAX_PRINTERS, 5);
  assert.equal(PRINTER_MASK & (INPUT.SELECT0 | INPUT.JUMP | INPUT.SWAP), 0);
});

test("imprimantes : le départ + un par checkpoint, positions fidèles au niveau", () => {
  const trio = load("trio-01");
  assert.deepEqual(trio.printers.map((p) => p.id), ["start", "cp1", "cp2"]);
  assert.deepEqual(trio.printers[0].spawn, trio.spawn);
  assert.equal(trio.printers[2].spawn.x, px(975));
  assert.equal(load("mvp-01").printers.length, 1);                 // pas de checkpoint : une seule imprimante
  const bad = raw("trio-01");
  bad.checkpoints = Array.from({ length: 5 }, (_, i) => ({ id: "c" + i, rect: { x: 300 + i * 30, y: 100, w: 10, h: 540 }, spawn: { x: 305 + i * 30, y: 600 } }));
  assert.throws(() => buildLevel(bad), /imprimantes/);
});

test("imprimantes : au début seul le départ est utilisable ; un checkpoint se débloque en l'atteignant", () => {
  const g = game();
  assert.equal(g.state.printer, 0);
  assert.deepEqual([0, 1, 2].map((i) => printerUnlocked(g.state, i)), [true, false, false]);
  step(g, INPUT.PRINTER2);                                          // verrouillée : ignorée
  step(g, 0); step(g, INPUT.PRINTER1);
  assert.equal(g.state.printer, 0);
  assert.equal(evs(g, "printerSelected").length, 0);
  // le COUREUR traverse la ligne du checkpoint 1
  g.state.robot.x = px(690); g.state.robot.y = px(560);
  run(g, 4);
  assert.equal(g.state.checkpoints[0].reached, true);
  assert.equal(g.state.printer, 1, "atteindre un checkpoint sélectionne son imprimante");
  assert.deepEqual(g.state.spawn, g.level.printers[1].spawn);
  assert.deepEqual([0, 1, 2].map((i) => printerUnlocked(g.state, i)), [true, true, false]);
});

test("imprimantes : on peut REVENIR à une imprimante précédente (c'est tout l'intérêt), une seule fois par appui", () => {
  const g = game();
  reach(g, 2);
  assert.equal(g.state.printer, 2);
  step(g, INPUT.PRINTER0);
  assert.equal(g.state.printer, 0);
  assert.deepEqual(g.state.spawn, g.level.printers[0].spawn);
  assert.deepEqual(evs(g, "printerSelected").map((e) => e.index), [0]);
  run(g, 30, INPUT.PRINTER0);                                       // maintenu, ou déjà choisie : rien de plus
  assert.equal(evs(g, "printerSelected").length, 1);
  step(g, 0); step(g, INPUT.PRINTER1);
  assert.equal(g.state.printer, 1);
  assert.equal(g.state.robot !== null, true, "le robot vivant n'est pas touché");
});

test("imprimantes : 'suivante' fait le tour des imprimantes débloquées, en sautant les verrouillées", () => {
  const g = game();
  reach(g, 1);                                                      // départ + cp1 débloqués, cp2 verrouillée ; choisie : 1
  const seq = [];
  for (let i = 0; i < 5; i++) { step(g, INPUT.PRINTER_NEXT); step(g, 0); seq.push(g.state.printer); }
  assert.deepEqual(seq, [0, 1, 0, 1, 0]);
  const solo = game("mvp-01");
  step(solo, INPUT.PRINTER_NEXT);
  assert.equal(solo.state.printer, 0);
});

test("imprimantes : le prochain robot est imprimé là où on a choisi, même choisi PENDANT l'impression", () => {
  const g = game();
  reach(g, 2);
  g.state.robot.x += px(30);
  step(g, SUICIDE);
  assert.equal(g.state.phase, "REPRINTING");
  step(g, 0); step(g, INPUT.PRINTER0);                              // on change d'avis en plein milieu
  run(g, REPRINT_TICKS + 6);
  assert.equal(g.state.phase, "PLAYING");
  const r = g.state.robot;
  assert.ok(Math.abs(P(r.x + r.w / 2) - (P(g.level.printers[0].spawn.x) + 12)) < 1, `x=${P(r.x)}`);
  assert.ok(P(r.x) < 200, "il est apparu au départ, pas au checkpoint 2");
});

test("imprimantes : restartLevel remet tout à zéro (départ choisi, checkpoints reverrouillés)", () => {
  const g = game();
  reach(g, 2);
  const fresh = restartLevel(g.level, []);                          // recommencer = un état tout neuf
  assert.equal(fresh.printer, 0);
  assert.deepEqual([0, 1, 2].map((i) => printerUnlocked(fresh, i)), [true, false, false]);
  assert.deepEqual(fresh.spawn, g.level.printers[0].spawn);
});

test("imprimantes : selectPrinter ignore un index hors limites, négatif, verrouillé ou déjà choisi", () => {
  const g = game();
  assert.equal(selectPrinter(g.state, g.level, 9, g.events), false);
  assert.equal(selectPrinter(g.state, g.level, -1, g.events), false);
  assert.equal(selectPrinter(g.state, g.level, 1, g.events), false);
  assert.equal(selectPrinter(g.state, g.level, 0, g.events), false);
  assert.equal(evs(g, "printerSelected").length, 0);
});

test("imprimantes : déterministe (mêmes entrées = même état)", () => {
  const sim = () => {
    const g = game("party-01");
    for (let t = 0; t < 900; t++) step(g, RIGHT | (t % 61 < 2 ? JUMP : 0) | (t % 150 === 100 ? SUICIDE : 0) | (t % 97 === 5 ? INPUT.PRINTER_NEXT : 0) | (t % 131 === 7 ? INPUT.PRINTER0 : 0));
    return hashState({ s: g.state, e: g.events });
  };
  assert.equal(sim(), sim());
});

// ===================== LE PROBLÈME QUI MOTIVE TOUT ÇA =====================
test("SANS le choix : un COUREUR imprimé après le vide ne peut plus jamais atteindre la plaque A (impasse)", () => {
  const g = game();
  reach(g, 2);                                                      // on a franchi le vide : le point d'apparition est après
  g.state.robot = null; g.state.spawn = { ...g.level.printers[2].spawn };
  spawnRobot(g.state, g.level, "RUNNER");
  let pressed = false;
  for (let i = 0; i < 900; i++) {
    step(g, LEFT | (g.state.robot && g.state.robot.onGround ? JUMP : 0));
    if (g.state.plates[0].pressed) pressed = true;
    if (!g.state.robot && g.state.phase === "REPRINTING") { run(g, REPRINT_TICKS + 6); }   // il retombe dans le vide, meurt, et recommence au même endroit
  }
  assert.equal(pressed, false);
  assert.ok(g.state.deaths >= 1, "il tombe dans le vide");
});

test("AVEC le choix : on revient au départ, un COUREUR y est imprimé et atteint la plaque A", () => {
  const g = game();
  reach(g, 2);
  g.state.robot.x = px(1100); g.state.robot.y = px(660);
  step(g, INPUT.PRINTER0);                                          // on choisit le départ
  step(g, 0); step(g, SUICIDE);
  run(g, REPRINT_TICKS + 6);                                                       // impression
  assert.equal(g.state.phase, "PLAYING");
  assert.ok(P(g.state.robot.x) < 120, "imprimé au départ");
  let pressed = false;
  for (let i = 0; i < 200 && !pressed; i++) {
    const r = g.state.robot;
    const x = P(r.x), bottom = P(r.y + r.h);
    step(g, RIGHT | (r.onGround && x >= 100 && x < 125 && bottom >= 639 ? JUMP : 0));
    if (g.state.plates[0].pressed) pressed = true;
  }
  assert.equal(pressed, true, "la plaque A est pressée");
});

// ===================== Nettoyeur dans la zone du NOUVEAU point d'apparition =====================
test("Warden : s'il se trouve dans la zone du point d'apparition qu'on vient de choisir, il peut en sortir (il ne reste pas figé)", () => {
  const lv = buildLevel({
    id: "w", width: 1280, entry: { x: 100, y: 640 }, exit: { x: 1200, y: 600, w: 40, h: 80 },
    terrain: [{ x: 0, y: 680, w: 1280, h: 40 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }],
    checkpoints: [{ id: "cp1", rect: { x: 600, y: 100, w: 10, h: 580 }, spawn: { x: 620, y: 640 } }],
    cleaners: [{ id: "wd", behavior: "WARDEN", home: { x: 1000, y: 640 }, speed: 2, detectionRadius: 900, cleanDurationTicks: 90, targetPriority: "CARCASS_FIRST", spawnSafeRadius: 120, activation: { type: "ALWAYS" } }],
  });
  const ev = [];
  const st = createGame(lv, ev);
  st.checkpoints[0].reached = true;                                  // débloqué sans y passer
  st.cleaners[0].x = px(620); st.cleaners[0].y = px(640);             // le Warden attend juste là
  stepGame(st, lv, INPUT.PRINTER1, ev);
  assert.equal(st.printer, 1);
  const x0 = st.cleaners[0].x;
  for (let i = 0; i < 90; i++) stepGame(st, lv, 0, ev);
  assert.notEqual(st.cleaners[0].x, x0, "le Warden s'est déplacé : il n'est pas figé dans la zone");
});

test("imprimantes : repasser sur la ligne d'un checkpoint déjà atteint ne reprend PAS le choix du joueur", () => {
  const g = game();
  g.state.robot.x = px(690); g.state.robot.y = px(560);
  run(g, 4);
  assert.equal(g.state.printer, 1);
  step(g, INPUT.PRINTER0);                                          // le joueur revient volontairement au départ
  assert.equal(g.state.printer, 0);
  for (let k = 0; k < 3; k++) {                                     // il repasse plusieurs fois sur la ligne du checkpoint 1
    g.state.robot.x = px(690); g.state.robot.y = px(560); run(g, 4);
    g.state.robot.x = px(500); g.state.robot.y = px(560); run(g, 4);
  }
  assert.equal(g.state.printer, 0);
  assert.equal(evs(g, "checkpointReached").length, 1);
});
