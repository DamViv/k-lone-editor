// Aides des preuves d'essai-duo-02 « La tour » : construire une situation (morceaux de vie résolus + SWAP), puis explorer.
import fs from "node:fs";
import { buildLevel } from "../../src/core/loader.js";
import { createGame, stepGame } from "../../src/core/game.js";
import { INPUT } from "../../src/core/input.js";
import { solveLife, goals } from "../../tools/solver.js";

export const towerRaw = () => JSON.parse(fs.readFileSync(new URL("../../levels/essai-duo-02.json", import.meta.url), "utf8"));
const SUB = 16;
/** Hauteur des pieds au-dessus du sol (px). */
export const feet = (r) => 640 - (r.y + r.h) / SUB;

/** But : le robot contrôlé est DEBOUT avec les pieds à au moins `h` px du sol (sur une tour), son centre à `tol` px de `x`. */
export const standAt = (h, x, tol = 10) => ({
  check: (s, ev) => (ev.some((e) => e.type === "robotDied") ? "dead" : s.robot && s.robot.onGround && feet(s.robot) >= h && (x === undefined || Math.abs((s.robot.x + s.robot.w / 2) / SUB - x) <= tol) ? "done" : null),
  h: (s) => (s.robot ? Math.max(0, h - feet(s.robot)) / 3 + (x === undefined ? 0 : Math.abs((s.robot.x + s.robot.w / 2) / SUB - x) / 3) : 1e9),
});

/**
 * Joue un plan (étapes {goal} résolues par solveLife, "SWAP", {control: id} ou {hold: masque, ticks}) et renvoie la partie.
 * Ids : BLINDÉ 1 (imprimé), PLANEUR -1, COUREURS -2 et -3.
 * @returns {{level:Object, state:Object, events:Object[]}}
 */
export function build(plan, raw = towerRaw()) {
  const level = buildLevel(raw), events = [], state = createGame(level, events);
  for (const [n, step] of plan.entries()) {
    if (step === "SWAP") { stepGame(state, level, INPUT.SWAP, events); stepGame(state, level, 0, events); continue; }
    if (step.control !== undefined) { control({ level, state, events }, step.control); continue; }
    if (step.ticks) { for (let t = 0; t < step.ticks; t++) stepGame(state, level, step.hold || 0, events); continue; }
    const r = solveLife({ state, level, goal: step.goal, maxNodes: 400000 });
    if (!r.inputs) throw new Error(`étape ${n + 1} : aucune solution (${r.nodes} nœuds)`);
    for (const m of r.inputs) stepGame(state, level, m, events);
  }
  return { level, state, events };
}

/** Prend le contrôle du robot d'id `id` (SWAP répétés). */
export function control(g, id) {
  for (let k = 0; k < 6 && g.state.robot.id !== id; k++) { stepGame(g.state, g.level, INPUT.SWAP, g.events); stepGame(g.state, g.level, 0, g.events); }
  if (g.state.robot.id !== id) throw new Error("robot " + id + " introuvable");
}

/** Cherche, dans la vie du robot contrôlé, la sortie : renvoie le résultat de solveLife (exhausted = tout exploré). */
export const searchExit = (g, maxNodes) => solveLife({ state: g.state, level: g.level, goal: goals.exit(), maxNodes });
export { goals };
