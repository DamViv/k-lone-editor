// PORTE QUI MONTE DU SOL (19/12/2026, docs/ETUDE-GRAVITE-PORTAILS.md §9) : params.closeFrom "TOP" (défaut, champ absent) ou
// "BOTTOM" pour une porte VERTICALE ; refusé sur une trappe (elle a side). Salles construites.
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";

const REAL = await engine();
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 780, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 760, h: 80 }];
/** Robot debout au sol DANS la zone d'une porte de 340 px (tempo 3 s, ouverte d'abord : elle se ferme au tick 180). */
const room = (params = {}, rect = { x: 296, y: 300, w: 32, h: 340 }) => ({
  id: "porte", width: 800, seed: 1, maxCarcasses: 4, entry: { x: 300, y: 600 }, exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: WALLS,
  triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
  traps: [{ id: "D", type: "DOOR", rect, params: { tempo: 3, tempoShift: true, ...params } }],
});
const deathTick = (E, params) => {
  const L = E.buildLevel(room(params)), s = E.createGame(L), ev = [];
  for (let t = 0; t < 220; t++) E.stepGame(s, L, 0, ev);
  const d = ev.find((e) => e.type === "robotDied");
  return d && [d.tick, d.cause];
};

test("porte closeFrom BOTTOM : le panneau part du sol (robot au sol écrasé dès le 1er tick) ; TOP / absent : il part du plafond", async () => {
  assert.deepEqual(deathTick(REAL, {}), [196, "DOOR_CRUSH"], "du plafond : le panneau atteint le robot à 16 ticks sur 18");
  assert.deepEqual(deathTick(REAL, { closeFrom: "TOP" }), [196, "DOOR_CRUSH"]);
  assert.deepEqual(deathTick(REAL, { closeFrom: "BOTTOM" }), [180, "DOOR_CRUSH"], "du sol : le caisson du bas le touche tout de suite");
  const m = await mutant("porte-bas", [["traps.js", 'traps[t].params.closeFrom === "BOTTOM"', "false"]]);
  assert.deepEqual(deathTick(m, { closeFrom: "BOTTOM" }), [196, "DOOR_CRUSH"], "défaut : la porte ignore closeFrom");
});

test("porte closeFrom : valeurs refusées ; refusé sur une trappe ; champ absent par défaut (niveaux existants inchangés)", () => {
  assert.throws(() => REAL.buildLevel(room({ closeFrom: "LEFT" })), /closeFrom doit être TOP .* ou BOTTOM/);
  assert.throws(() => REAL.buildLevel(room({ closeFrom: "BOTTOM" }, { x: 296, y: 600, w: 200, h: 20 })), /closeFrom est réservé aux portes verticales/);
  assert.equal(REAL.buildLevel(room()).traps[0].params.closeFrom, undefined);
  assert.equal(REAL.buildLevel(room({ closeFrom: "BOTTOM" })).traps[0].params.closeFrom, "BOTTOM");
});
