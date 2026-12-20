// GRAVITY_FLIP DÉCLENCHÉ SANS ACTION DU JOUEUR (19/12/2026, demande de l'utilisateur) : dans un niveau à plusieurs robots, un
// Nettoyeur JANITOR `firesTriggers` qui tire le déclencheur RETARDE l'inversion de FLIP_WARN_TICKS (piège ARMED), puis tout le
// niveau se retourne. Depuis le 21/12/2026, AUCUN bandeau n'est affiché pendant ce délai (choix de l'utilisateur) : seul le délai
// du moteur est vérifié ici. Tiré par le robot contrôlé : immédiat. Un seul robot : inchangé (immédiat).
// Salles construites en mémoire ; chaque règle échoue quand on réintroduit le défaut (copie de src/core).
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";
import { FLIP_WARN_TICKS } from "../src/core/constants.js";

const REAL = await engine();
const rep = (n, m) => Array(n).fill(m);
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 780, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 760, h: 80 }, { x: 20, y: 0, w: 760, h: 40 }];
/** BLINDÉ + ASPIRATEUR ; l'ASPIRATEUR se détruit (SWAP, ⏻) : le JANITOR (poste x 700) va chercher sa carcasse et passe le déclencheur. */
const ROOM = (x = {}) => ({ id: "flip-annonce", width: 800, seed: 1, maxCarcasses: 4, entry: { x: 100, y: 600 }, exit: { x: 720, y: 560, w: 40, h: 80 },
  terrain: WALLS, plates: [], checkpoints: [], purgeZones: [], gravityEvents: [], roster: ["SHIELD"], squad: [{ chassis: "VACUUM", x: 200, y: 600 }],
  traps: [{ id: "G", type: "GRAVITY_FLIP" }], triggers: [{ id: "T", rect: { x: 560, y: 560, w: 30, h: 80 }, trapIds: ["G"] }],
  cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 700, y: 600 }, speed: 2, detectionRadius: 700, firesTriggers: true }], ...x });
const KILL_VACUUM = [16, 0, 8, ...rep(300, 0)];
const NO_WARN = ["traps.js", `if (def.type === "GRAVITY_FLIP" && state.others && by !== "ROBOT") {`, `if (false) {`];
const BY_LOST = ["traps.js", "      if (idx >= 0) activateTrap(state, level, idx, events, by);", "      if (idx >= 0) activateTrap(state, level, idx, events);"];

function run(E, json, inputs) {
  const level = E.buildLevel(json), s = E.createGame(level, []), ev = [];
  let armed = 0;
  inputs.forEach((m) => { E.stepGame(s, level, m, ev); if (s.traps.some((t, i) => level.traps[i].type === "GRAVITY_FLIP" && t.state === "ARMED")) armed++; });
  const fired = ev.find((e) => e.type === "triggerFired"), flipped = ev.find((e) => e.type === "gravityFlipped");
  return { s, ev, fired, flipped, armed };
}

test("GRAVITY_FLIP tiré par un Nettoyeur (plusieurs robots) : retournement 1 s plus tard (délai du moteur, sans bandeau)", async () => {
  const r = run(REAL, ROOM(), KILL_VACUUM);
  assert.equal(r.fired.by, "JANITOR");
  assert.equal(r.flipped.tick - r.fired.tick, FLIP_WARN_TICKS, "retournement 60 ticks après le déclenchement");
  assert.equal(r.armed, FLIP_WARN_TICKS, "piège armé pendant tout le délai");
  assert.equal(r.s.gravityDir, -1);
  for (const [name, patch] of [["sans-annonce", NO_WARN], ["qui-a-tire-perdu", BY_LOST]]) {
    const m = run(await mutant(`flip-${name}`, [patch]), ROOM(), KILL_VACUUM);
    assert.equal(m.flipped.tick, m.fired.tick, `défaut « ${name} » vu : retournement immédiat, sans délai`);
  }
});

test("GRAVITY_FLIP tiré par le robot contrôlé : immédiat ; niveau à UN robot : immédiat même tiré par un Nettoyeur (comme avant)", () => {
  const mine = run(REAL, ROOM({ triggers: [{ id: "T", rect: { x: 300, y: 560, w: 30, h: 80 }, trapIds: ["G"] }], cleaners: [] }), rep(120, 2));
  assert.equal(mine.fired.by, "ROBOT"); assert.equal(mine.flipped.tick, mine.fired.tick);
  const solo = ROOM({ roster: ["RUNNER"] }); delete solo.squad;      // (le Nettoyeur ne ramasse pas une carcasse de BLINDÉ)
  const one = run(REAL, solo, [...rep(60, 2), 8, ...rep(400, 0)]);   // ⏻ loin du départ : la carcasse attire le Nettoyeur
  assert.equal(one.fired.by, "JANITOR"); assert.equal(one.flipped.tick, one.fired.tick, "un seul robot : rien ne change");
  assert.equal(one.armed, 0, "jamais armé : retournement immédiat");
});
