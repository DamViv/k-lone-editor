// ÉQUIPE FINIE (champ `team` d'un niveau) : format, règles ORDERED et FREE, fin de partie LOST, solveur.
// Les niveaux SANS équipe ne changent pas d'un octet : leurs hashes golden restent ceux des autres fichiers de tests.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { createInitialState, hashState } from "../src/core/state.js";
import { INPUT, selectBit } from "../src/core/input.js";
import { REPRINT_TICKS, TEAM_MAX } from "../src/core/constants.js";
import { solveLevel, goals, rle, replay } from "../tools/solver.js";

const { RIGHT, LEFT, JUMP, SUICIDE, SWAP } = INPUT;
const raw = (id) => JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8"));

/** Une salle simple : sol, murs, plafond, sortie à droite (porte ouverte). Sans `team` : vies illimitées. */
function room(extra = {}) {
  return {
    id: "team-test", width: 1280, seed: 5, entry: { x: 80, y: 600 }, exit: { x: 1180, y: 560, w: 40, h: 80 },
    terrain: [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 }, { x: 20, y: 640, w: 1240, h: 80 }],
    ...extra,
  };
}
const step = (g, input = 0) => stepGame(g.state, g.level, input, g.events);
const run = (g, n, input = 0) => { for (let i = 0; i < n; i++) step(g, input); };
function game(json) { const level = buildLevel(json), events = []; return { level, events, state: createGame(level, events) }; }
/** Autodestruction (front montant) puis attente de la réimpression (ou de la fin de partie). */
function die(g) { step(g, SUICIDE); step(g, 0); run(g, REPRINT_TICKS + 2); }
const ev = (g, type) => g.events.filter((e) => e.type === type);

// ===================== FORMAT =====================
test("équipe : chargement ; sans équipe, ni le niveau ni l'état n'ont de champ team", () => {
  const plain = buildLevel(room());
  assert.equal("team" in plain, false);
  assert.equal("team" in createInitialState(plain), false, "l'état d'un niveau sans équipe est inchangé");
  const lv = buildLevel(room({ team: { mode: "ORDERED", bodies: ["RUNNER", "VACUUM", "RUNNER"] } }));
  assert.deepEqual(lv.team, { mode: "ORDERED", bodies: ["RUNNER", "VACUUM", "RUNNER"] });
  assert.deepEqual(lv.roster, ["RUNNER", "VACUUM"], "roster déduit : châssis distincts, dans l'ordre d'apparition");
  assert.equal(lv.startChassis, "RUNNER", "le premier robot est bodies[0]");
  const free = buildLevel(room({ roster: ["VACUUM", "RUNNER", "SHIELD"], team: { mode: "FREE", bodies: ["RUNNER", "VACUUM", "VACUUM"] } }));
  assert.deepEqual(free.roster, ["VACUUM", "RUNNER", "SHIELD"], "un roster donné est gardé");
  assert.deepEqual(createInitialState(free).team, { left: [2, 1, 0] }, "FREE : robots par châssis du roster");
  assert.deepEqual(createInitialState(lv).team, { next: 0 });
});

test("équipe : formats refusés (mode, liste vide ou trop longue, châssis inconnu, startChassis, corps hors du roster)", () => {
  const bad = [
    [{ mode: "RANDOM", bodies: ["RUNNER"] }, /team.mode/],
    [{ mode: "ORDERED", bodies: [] }, /1 à 8/],
    [{ mode: "ORDERED", bodies: new Array(TEAM_MAX + 1).fill("RUNNER") }, /1 à 8/],
    [{ mode: "FREE", bodies: ["RUNNER", "DRAGON"] }, /châssis inconnu "DRAGON"/],
    [["RUNNER"], /objet/],
  ];
  for (const [team, re] of bad) assert.throws(() => buildLevel(room({ team })), re, JSON.stringify(team));
  assert.throws(() => buildLevel(room({ startChassis: "RUNNER", team: { mode: "ORDERED", bodies: ["RUNNER"] } })), /startChassis est interdit/);
  assert.throws(() => buildLevel(room({ roster: ["RUNNER"], team: { mode: "FREE", bodies: ["RUNNER", "VACUUM"] } })), /"VACUUM" n'est pas dans le roster/);
  assert.equal(buildLevel(room({ team: { mode: "ORDERED", bodies: new Array(TEAM_MAX).fill("RUNNER") } })).team.bodies.length, 8, "8 robots : accepté");
});

// ===================== ORDRE IMPOSÉ =====================
test("équipe ORDERED : les robots sortent dans l'ordre de la liste ; SWAP et SELECT sont sans effet", () => {
  const g = game(room({ team: { mode: "ORDERED", bodies: ["RUNNER", "VACUUM", "SHIELD"] } }));
  assert.equal(g.state.robot.chassis, "RUNNER");
  assert.equal(g.state.nextChassis, "VACUUM", "le suivant est annoncé dès l'apparition");
  step(g, SWAP); step(g, 0); step(g, selectBit(2)); step(g, 0);
  assert.equal(g.state.nextChassis, "VACUUM", "aucun choix possible");
  assert.equal(ev(g, "chassisSelected").length, 0);
  die(g);
  assert.equal(g.state.robot.chassis, "VACUUM");
  assert.equal(g.state.nextChassis, "SHIELD");
  die(g);
  assert.equal(g.state.robot.chassis, "SHIELD");
  assert.equal(g.state.nextChassis, null, "dernier robot : plus personne derrière");
});

// ===================== ÉQUIPE IMPOSÉE, ORDRE LIBRE =====================
test("équipe FREE : on choisit parmi les robots qui restent ; un châssis épuisé ne se choisit plus ; SWAP le saute", () => {
  const g = game(room({ roster: ["RUNNER", "VACUUM", "SHIELD"], team: { mode: "FREE", bodies: ["RUNNER", "VACUUM", "SHIELD", "SHIELD"] } }));
  assert.equal(g.state.robot.chassis, "RUNNER");
  assert.deepEqual(g.state.team.left, [0, 1, 2], "le premier COUREUR est sorti");
  assert.equal(g.state.nextChassis, "VACUUM", "plus de COUREUR : le premier disponible est proposé");
  step(g, selectBit(0)); step(g, 0);
  assert.equal(g.state.nextChassis, "VACUUM", "COUREUR épuisé : choix refusé");
  step(g, selectBit(2)); step(g, 0);
  assert.equal(g.state.nextChassis, "SHIELD", "BLINDÉ disponible : choisi");
  step(g, SWAP); step(g, 0);
  assert.equal(g.state.nextChassis, "VACUUM", "SWAP passe au suivant disponible (saute le COUREUR épuisé)");
  step(g, SWAP); step(g, 0);
  assert.equal(g.state.nextChassis, "SHIELD");
  die(g);
  assert.equal(g.state.robot.chassis, "SHIELD");
  assert.deepEqual(g.state.team.left, [0, 1, 1]);
  assert.equal(g.state.nextChassis, "SHIELD", "le choix du joueur est gardé tant qu'il en reste");
  die(g); die(g);
  assert.equal(g.state.robot.chassis, "VACUUM", "il ne reste que l'ASPIRATEUR");
  assert.equal(g.state.nextChassis, null);
});

// ===================== FIN DE PARTIE =====================
test("équipe épuisée : à la mort du dernier robot, phase LOST, événement levelLost, plus de réimpression, partie figée", () => {
  const g = game(room({ team: { mode: "ORDERED", bodies: ["RUNNER", "RUNNER"] } }));
  die(g);
  assert.equal(g.state.phase, "PLAYING");
  step(g, SUICIDE);
  assert.equal(g.state.phase, "LOST");
  assert.equal(g.state.robot, null);
  assert.equal(ev(g, "reprintStarted").length, 1, "une seule réimpression (après la 1re mort)");
  assert.deepEqual(ev(g, "levelLost").map((e) => e.deaths), [2]);
  const tick = g.state.tick, h = hashState(g.state);
  run(g, 200, RIGHT | JUMP);
  assert.equal(g.state.tick, tick, "plus rien ne bouge");
  assert.equal(hashState(g.state), h);
  const again = createGame(g.level, []);                                     // RECOMMENCER = nouvelle partie : l'équipe est complète
  assert.equal(again.phase, "PLAYING"); assert.deepEqual(again.team, { next: 1 }); assert.equal(again.nextChassis, "RUNNER");
});

test("équipe : une chute hors du monde consomme un robot (une vie est une vie)", () => {
  const json = room({ team: { mode: "ORDERED", bodies: ["RUNNER"] } });
  json.terrain[3] = { x: 20, y: 640, w: 200, h: 80 };                         // le sol s'arrête à x = 220 : un vide
  const g = game(json);
  run(g, 300, RIGHT);
  assert.equal(ev(g, "robotDied")[0].cause, "FALL");
  assert.equal(g.state.phase, "LOST", "le seul robot est tombé : partie perdue");
});

test("équipe : la victoire reste possible avec le dernier robot", () => {
  const g = game(room({ team: { mode: "ORDERED", bodies: ["RUNNER"] } }));
  run(g, 600, RIGHT);
  assert.equal(g.state.phase, "WON");
});

// ===================== DÉTERMINISME =====================
function scripted(json) {
  const g = game(json);
  for (let t = 0; t < 1500 && g.state.phase !== "LOST" && g.state.phase !== "WON"; t++) {
    let i = (t >> 5) % 4 === 3 ? LEFT : RIGHT;
    if (t % 37 < 6) i |= JUMP;
    if (t % 211 === 210) i |= SUICIDE;
    if (t % 97 === 40) i |= SWAP;
    if (t % 131 === 60) i |= selectBit(t % 3);
    step(g, i);
  }
  return hashState({ s: g.state, e: g.events });
}
const ORDERED_JSON = () => room({ team: { mode: "ORDERED", bodies: ["RUNNER", "VACUUM", "RUNNER", "SHIELD", "VACUUM", "RUNNER"] } });
const FREE_JSON = () => room({ roster: ["RUNNER", "VACUUM", "SHIELD"], team: { mode: "FREE", bodies: ["RUNNER", "VACUUM", "SHIELD", "VACUUM", "RUNNER", "SHIELD"] } });

test("équipe : déterminisme (même partie scriptée = même hash, 5 fois)", () => {
  for (const mk of [ORDERED_JSON, FREE_JSON]) assert.equal(new Set([1, 2, 3, 4, 5].map(() => scripted(mk()))).size, 1);
});

// Nouveaux hashes de référence (golden), un par mode. Figés le 12/12/2026 à la création de l'équipe finie.
// poids de poussée (13/12/2026 ; aucun champ d'état ajouté) : comparé tick par tick avec l'ancien moteur (agent/equipe), 1er état différent au pas 977 (ORDERED) et 832 (FREE),
// chaque fois pendant la 1re poussée modifiée : un ASPIRATEUR (1) ne pousse plus un cadavre de COUREUR (3). Aucune autre différence.
// ORDERED : 1116041975 -> 502169659 ; FREE : 2738443626 -> 1892395985.
const GOLDEN_ORDERED = 502169659;   // partie scriptée : 6 robots imprimés, 0 choix accepté, fin LOST au tick 1266
const GOLDEN_FREE = 1892395985;      // partie scriptée : 6 robots imprimés, 9 choix de corps, fin LOST au tick 1266
test("équipe ORDERED : hash de référence (golden)", () => { assert.equal(scripted(ORDERED_JSON()), GOLDEN_ORDERED); });
test("équipe FREE : hash de référence (golden)", () => { assert.equal(scripted(FREE_JSON()), GOLDEN_FREE); });

// ===================== SOLVEUR =====================
const plaque = (team) => { const j = raw("plaque-01"); j.team = team; return buildLevel(j); };
const plan = [{ chassis: "RUNNER", goal: goals.plate(0) }, { chassis: "RUNNER", goal: goals.exit() }];

test("solveur : résout un niveau avec équipe, dans les deux modes, et le rejeu gagne", () => {
  for (const mode of ["ORDERED", "FREE"]) {
    const lv = plaque({ mode, bodies: ["RUNNER", "RUNNER"] });
    const res = solveLevel(lv, plan);
    const r = replay(lv, rle(res.inputs));
    assert.equal(r.phase, "WON", mode); assert.equal(r.deaths, 1, mode);
  }
});

test("solveur : refuse un plan qui demande plus de robots que l'équipe, ou un corps hors de l'ordre imposé", () => {
  assert.throws(() => solveLevel(plaque({ mode: "ORDERED", bodies: ["RUNNER"] }), plan), /équipe épuisée/);
  const lv = buildLevel({ ...raw("plaque-01"), team: { mode: "ORDERED", bodies: ["RUNNER", "VACUUM"] } });
  assert.throws(() => solveLevel(lv, plan), /ordre imposé\) donne VACUUM, le plan demande RUNNER/);
});
