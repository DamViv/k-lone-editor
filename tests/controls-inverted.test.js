// COMMANDES INVERSÉES EN GRAVITÉ INVERSÉE (20/12/2026, demande de l'utilisateur, TOUS les niveaux) : un tick qui commence avec la
// gravité inversée lit ◀ comme ▶ et ▶ comme ◀ ; l'échange s'applique AUSSITÔT au retournement, même doigt gardé. Le saut et les
// autres touches ne changent pas. Salles construites en mémoire ; le test échoue quand on retire l'échange (copie de src/core).
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";

const REAL = await engine();
const rep = (n, m) => Array(n).fill(m);
const [L, R] = [1, 2];
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }, { x: 20, y: 0, w: 1240, h: 100 }];
const EMPTY = { traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };
const room = (x = {}) => ({ id: "commandes", width: 1280, seed: 1, maxCarcasses: 3, entry: { x: 600, y: 600 }, exit: { x: 1180, y: 560, w: 40, h: 80 }, terrain: WALLS, ...EMPTY, ...x });
const NO_SWAP = ["game.js", "  if (dirOf(state, state.robot) < 0) input = swapLeftRight(input);", ""];

/** Déplacement horizontal (px) du robot contrôlé après `inputs`, et le sens de la gravité à la fin. */
function moved(E, json, inputs) {
  const level = E.buildLevel(json), s = E.createGame(level, []), ev = [];
  E.stepGame(s, level, 0, ev);
  const x0 = s.robot.x, xs = [], gs = [];
  for (const m of inputs) { E.stepGame(s, level, m, ev); xs.push(s.robot.x); gs.push(s.gravityDir); }
  return { dx: (s.robot.x - x0) / 16, xs, gs, g: s.gravityDir, ev };
}

test("commandes : gravité normale ◀ = gauche ; gravité inversée (un robot, imprimante au plafond) ◀ = DROITE de l'écran", async () => {
  assert.ok(moved(REAL, room(), rep(30, L)).dx < 0, "à l'endroit : ◀ va à gauche");
  const ceil = room({ entry: { x: 600, y: 100, gravity: -1 } });
  const a = moved(REAL, ceil, rep(30, L)), b = moved(REAL, ceil, rep(30, R));
  assert.equal(a.g, -1);
  assert.ok(a.dx > 0, "au plafond : ◀ va à droite de l'écran");
  assert.ok(b.dx < 0, "au plafond : ▶ va à gauche de l'écran");
  const m = await mutant("commandes-sans-echange", [NO_SWAP]);
  assert.ok(moved(m, ceil, rep(30, L)).dx < 0, "défaut vu : sans l'échange, ◀ irait à gauche au plafond");
});

test("commandes : plusieurs robots à l'envers : même échange ; le saut ne change pas", () => {
  const sq = room({ entry: { x: 600, y: 100, gravity: -1 }, squad: [{ chassis: "RUNNER", x: 300, y: 100 }] });
  assert.ok(moved(REAL, sq, rep(30, L)).dx > 0, "◀ va à droite de l'écran");
  const jump = moved(REAL, sq, [...rep(3, 4), ...rep(20, 0)]);
  assert.equal(jump.dx, 0, "le saut seul ne fait pas bouger de côté");
});

test("commandes : au retournement (GRAVITY_FLIP), le doigt gardé sur ◀ change de sens AUSSITÔT", async () => {
  // déclencheur sur le chemin vers la gauche : à son passage, la gravité se retourne ; ◀ reste enfoncé
  const flip = room({ traps: [{ id: "G", type: "GRAVITY_FLIP" }], triggers: [{ id: "T", rect: { x: 500, y: 100, w: 20, h: 540 }, trapIds: ["G"] }] });
  const run = (E) => {
    const r = moved(E, flip, rep(120, L));
    const k = r.gs.indexOf(-1);                                          // 1er tick terminé avec la gravité retournée
    return { ...r, before: r.xs[k - 1] - r.xs[k - 2], after: r.xs[k + 1] - r.xs[k] };
  };
  const r = run(REAL);
  assert.ok(r.before < 0, "avant : vers la gauche");
  assert.ok(r.after > 0, "dès le tick suivant le retournement : vers la droite, doigt toujours sur ◀");
  const m = run(await mutant("commandes-retournement", [NO_SWAP]));
  assert.ok(m.after < 0 || m.after === 0, "défaut vu : sans l'échange, il continuerait vers la gauche");
});
