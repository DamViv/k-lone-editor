// REC ET SWAP DANS LE MÊME TICK (correction du 19/12/2026) : REC agit sur le robot qu'on QUITTE, avant le changement de robot.
// Défaut ancien : l'enregistrement se terminait sur le robot déjà changé, qui recevait le trajet de l'autre.
// Salle construite en mémoire ; le test échoue quand on remet l'ancien ordre (copie de src/core).
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";

const REAL = await engine();
const rep = (n, m) => Array(n).fill(m);
const ROOM = {
  id: "rec-swap", width: 640, seed: 1, team: { mode: "FREE", bodies: ["RUNNER"] }, loops: { maxTicks: 180 }, maxCarcasses: 3,
  squad: [{ chassis: "RUNNER", x: 100, y: 600 }, { chassis: "RUNNER", x: 500, y: 600 }],
  entry: { x: 300, y: 600 }, exit: { x: 580, y: 100, w: 40, h: 80 },
  terrain: [{ x: 0, y: 0, w: 20, h: 720 }, { x: 620, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 600, h: 80 }],
  traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
};
const REC_BLOCK = `  // 2b'. BOUCLES (niveaux à \`loops\` seulement) : front montant de REC = enregistrer le robot contrôlé, ou lancer sa boucle.
  //      AVANT le changement de robot (19/12/2026) : REC et SWAP dans le même tick = REC agit sur le robot qu'on quitte (avant,
  //      l'enregistrement se terminait sur le robot DÉJÀ changé, qui recevait le trajet de l'autre).
  if (level.loops) {
    const recHeld = (input & INPUT.REC) !== 0;
    if (recHeld && !state.prevRec) pressRec(state, level, events);
    state.prevRec = recHeld;
  }

`;
const OLD_ORDER = [["game.js", REC_BLOCK, ""], ["game.js", "  // 2c. Choix DIRECT du corps n°i", REC_BLOCK + "  // 2c. Choix DIRECT du corps n°i"]];

/** Le robot imprimé enregistre 40 ticks vers la droite, puis REC et SWAP ENSEMBLE. */
function run(E) {
  const { INPUT: I } = E, level = E.buildLevel(ROOM), s = E.createGame(level, []), ev = [];
  const id = s.robot.id, x0 = s.robot.x;
  for (const m of [I.REC, ...rep(40, I.RIGHT), I.REC | I.SWAP, ...rep(20, 0)]) E.stepGame(s, level, m, ev);
  const looped = [s.robot, ...s.others].filter((r) => r.loop);
  return { id, x0, looped, s, ev };
}

test("REC + SWAP dans le même tick : la boucle part sur le robot ENREGISTRÉ, avec SON trajet", async () => {
  const { id, x0, looped, s } = run(REAL);
  assert.equal(looped.length, 1, "une boucle");
  assert.equal(looped[0].id, id, "sur le robot qui a enregistré");
  assert.equal(looped[0].loop.p[0], x0, "son trajet commence à son point de départ");
  assert.notEqual(s.robot.id, id, "la main est passée à un autre robot");
  const m = run(await mutant("rec-swap-ancien-ordre", OLD_ORDER));
  assert.ok(m.looped.length !== 1 || m.looped[0].id !== m.id, "défaut ancien vu : la boucle part sur le mauvais robot");
});
