// OUTIL tools/hang-check.mjs (carcasses qui gardent leur fil) : briques testées sur une salle EN MÉMOIRE (rapide ; l'analyse
// complète d'un niveau est lancée à la main : node tools/hang-check.mjs <id>).
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { DEATH_PLANS, START_PLANS, afterDeaths, heldKey, onHeld, playStart } from "../tools/hang-check.mjs";

const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }];
const level = buildLevel({
  id: "outil-fil", width: 1280, seed: 1, maxCarcasses: 3, stations: [{ id: "A", x: 100, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: 6 },
  exit: { x: 1200, y: 560, w: 40, h: 80 }, terrain: [...WALLS, { x: 20, y: 400, w: 300, h: 240 }], traps: [], triggers: [], plates: [],
  checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [], tether: { length: 380 },
});
const walkRight = DEATH_PLANS.find((p) => p.dir === INPUT.RIGHT && p.auto === 4 && !p.jumps.length && p.at === null);

test("plans : « retenue » et « au sol » dans les deux sens ; départs = plans « retenue »", () => {
  assert.ok(DEATH_PLANS.some((p) => p.at === null) && DEATH_PLANS.some((p) => p.at !== null));
  assert.ok(START_PLANS.every((p) => p.at === null) && START_PLANS.length === DEATH_PLANS.filter((p) => p.at === null).length);
});

test("mort après mort : marcher hors du bord, retenue, ⏻ : trois carcasses retenues en escalier (mêmes positions que le moteur)", () => {
  assert.equal(heldKey(afterDeaths(level, 0, [walkRight])), "320 ; 550.6875 R");
  const s = afterDeaths(level, 0, [walkRight, walkRight, walkRight]);
  assert.equal(heldKey(s), "320 ; 550.6875 R | 344 ; 547.25 R | 368 ; 540.25 R");
  assert.ok(s.robot && s.phase === "PLAYING", "un robot neuf attend à la station");
});

test("carcasse au sol : ⏻ au premier tick posé ; elle garde son fil (pas « R »)", () => {
  const p = DEATH_PLANS.find((q) => q.dir === INPUT.RIGHT && q.at === 30);
  const s = afterDeaths(level, 0, [p]);
  assert.ok(/^\d+(\.\d+)? ; 360$/.test(heldKey(s)), heldKey(s));
  assert.equal(s.carcasses[0].tie, 0);
});

test("échelle : un robot posé sur une carcasse retenue est vu ; la salle sans mort se gagne en marchant (porte au sol)", () => {
  const s = afterDeaths(level, 0, [walkRight]);
  assert.equal(onHeld(s), false);
  const c = s.carcasses[0];
  s.robot.x = c.x; s.robot.y = c.y - s.robot.h;
  assert.equal(onHeld(s), true);
  const r = playStart(createGame(level, []), level, walkRight);
  assert.equal(r.won, false, "marcher à droite : retenu au bout du fil, la porte est trop loin");
});
