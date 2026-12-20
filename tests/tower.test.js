// essai-duo-02 « La tour » : BLINDÉ (imprimé) + PLANEUR, COUREUR, COUREUR en veille. Corniche à 175 px derrière 350 px de pointes
// que seul le BLINDÉ traverse. Solution : tour BLINDÉ / PLANEUR / COUREUR, portée par le BLINDÉ, le COUREUR du haut saute (88 + 105 px).
// Preuves par exploration d'UNE vie (solveur) depuis des situations construites. LIMITE : la clé du solveur ignore les robots en veille,
// donc une exploration « complète » ne couvre que les mouvements du robot contrôlé (les autres restent là où le plan les a mis).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { replay } from "../src/core/replay.js";
import { stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { loadOf } from "../src/core/load.js";
import { proveImpossible } from "../tools/solver.js";
import { build, control, searchExit, standAt, goals, feet, towerRaw } from "./helpers/tower.js";

const N = 300000;                                        // budget d'exploration par cas (tous finissent bien en dessous)
const atEdge = { goal: goals.at(204, 616, 6) }, toWall = { goal: goals.at(552, 616, 6) };

test("La tour : la solution déclarée gagne, sans mort, avec la tour BLINDÉ / PLANEUR / COUREUR (charges 5, 3, 0)", () => {
  const raw = towerRaw(), lv = buildLevel(raw);
  assert.equal(replay(lv, raw.declaredSolution).phase, "WON");
  assert.equal(replay(lv, raw.declaredSolution).deaths, 0);
  const g = build([atEdge, { control: -1 }, { goal: standAt(48, 204, 4) }, { control: -2 }, { goal: standAt(88, 204, 4) }, { control: 1 }, toWall]);
  const [p, c, b] = [-1, -2, 1].map((id) => [g.state.robot, ...g.state.others].find((r) => r.id === id));
  assert.deepEqual([feet(b), feet(p), feet(c)], [0, 48, 88]);
  assert.deepEqual([loadOf(g.state, b), loadOf(g.state, p), loadOf(g.state, c)], [5, 3, 0]);
  assert.ok(b.x + b.w >= 560 * 16, "la tour est au pied de la corniche");
});

test("La tour : impossible avec UN seul robot, quel que soit son corps (tout exploré)", () => {
  for (const k of ["SHIELD", "ATTRACTOR", "RUNNER"]) {
    const raw = towerRaw(); delete raw.squad; raw.team = { mode: "FREE", bodies: [k] }; raw.roster = [k];
    const p = proveImpossible(buildLevel(raw), [{ goal: goals.exit(), search: { maxNodes: N } }]);
    assert.equal(p.impossible, true, `${k} : ${p.reason}`);
  }
});

// NON PROUVÉ (budget) : depuis le bord, le COUREUR du haut peut pousser et déplacer les robots en veille ; avec leurs positions dans la
// clé du solveur, l'exploration n'est pas épuisée même à 6 millions de nœuds (mesuré le 13/12/2026, 249 s). On vérifie seulement
// qu'AUCUNE solution n'est trouvée dans le budget.
test("La tour : le piège BLINDÉ / COUREUR / COUREUR (6 >= 4 + 2) : aucune sortie trouvée dans le budget depuis le bord ; le BLINDÉ est écrasé en route ; aucune sortie trouvée depuis sa carcasse", () => {
  const g = build([atEdge, { control: -2 }, { goal: standAt(48, 204, 4) }, { control: -3 }, { goal: standAt(88, 204, 4) }]);
  const r0 = searchExit(g, N);
  assert.equal(r0.inputs, null, "saut depuis le bord : aucune solution dans le budget (non prouvé)");
  control(g, 1);
  let d = null;
  for (let t = 0; t < 200 && !d; t++) { const n = g.events.length; stepGame(g.state, g.level, INPUT.RIGHT, g.events); d = g.events.slice(n).find((e) => e.type === "robotDied"); }
  assert.equal(d.cause, "CRUSH");
  assert.ok(d.x / 16 < 300, `écrasé à x = ${d.x / 16} px, loin de la corniche (570)`);
  control(g, -3);
  const r1 = searchExit(g, N);
  assert.equal(r1.inputs, null, "depuis la carcasse du BLINDÉ : aucune solution dans le budget");
});

test("La tour : une pile de DEUX au pied de la corniche (COUREUR ou PLANEUR sur le BLINDÉ) ne sort pas (tout exploré)", () => {
  for (const id of [-2, -1]) {
    const g = build([atEdge, { control: id }, { goal: standAt(48, 204, 4) }, { control: 1 }, toWall]);
    control(g, id);
    const r = searchExit(g, N);
    assert.equal(r.inputs, null, `robot ${id}`); assert.equal(r.exhausted, true);
  }
});

test("La tour : BLINDÉ / COUREUR / PLANEUR au pied : le PLANEUR du haut ne sort pas (88 + 76,5 < 175, tout exploré)", () => {
  const g = build([atEdge, { control: -2 }, { goal: standAt(48, 204, 4) }, { control: -1 }, { goal: standAt(80) }, { control: 1 }, toWall]);
  control(g, -1);
  assert.equal(feet(g.state.robot), 88);
  const r = searchExit(g, N);
  assert.equal(r.inputs, null); assert.equal(r.exhausted, true);
});
