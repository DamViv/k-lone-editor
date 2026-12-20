// OUTIL DE DÉVELOPPEMENT : écrit la solution déclarée des niveaux à ROBOTS MULTIPLES (squad).
// Le solveur ne sait pas encore changer de robot : on enchaîne des morceaux de vie résolus par solveLife,
// séparés par un appui sur SWAP (changer de robot). La solution n'est écrite que si son REJEU gagne.
// Usage : node tools/author-duo.mjs [id...] [--write]   (sans id : tous ; --write n'écrit QUE les niveaux nommés ou, sans id, tous)
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { solveLife, goals, rle, replay } from "./solver.js";

/** Plans : une liste d'étapes { goal } (morceau de vie du robot contrôlé) ou "SWAP". */
const PLANS = {
  // Atelier (stations) : le PLANEUR de C saute les pointes et monte sur le rebord de la sortie.
  "essai-station-04": [{ goal: goals.exit() }],
  // Vitrine (stations) : le COUREUR pré-imprimé de A saute les pointes et monte sur le rebord de la sortie.
  "essai-station-05": [{ goal: goals.exit() }],
  "essai-duo-01": [
    { goal: goals.touch(0) },              // le 1er robot monte sur la plaque A : la porte s'ouvre
    "SWAP",
    { goal: goals.touch(1) },              // le 2e passe la porte et tient la plaque B (de l'autre côté)
    "SWAP",
    { goal: goals.at(452, 620, 10) },      // le 1er quitte A (B tient la porte), passe et se poste au pied du rebord
    "SWAP",
    { goal: goals.exit() },                // le 2e quitte B, monte sur la tête du 1er (marche) puis sur le rebord : sortie
  ],
  // La tour : BLINDÉ au bord des pointes, PLANEUR sur lui, COUREUR sur le PLANEUR ; le BLINDÉ (insensible aux pointes) porte
  // la tour jusqu'au pied de la corniche ; le COUREUR du haut saute (pieds à 88 px + 105 = 193 >= 175).
  "essai-duo-02": [
    { goal: goals.at(204, 616, 6) },       // BLINDÉ au bord des pointes
    "SWAP",
    { goal: goals.at(204, 572, 8) },       // PLANEUR sur la tête du BLINDÉ
    "SWAP",
    { goal: goals.at(204, 532, 8) },       // COUREUR sur la tête du PLANEUR
    "SWAP", "SWAP",
    { goal: goals.at(552, 616, 6) },       // BLINDÉ : traverse les pointes avec la tour sur la tête
    "SWAP", "SWAP",
    { goal: goals.exit() },                // le COUREUR du haut saute sur la corniche : sortie
  ],
};

// Traductions à stations (budget 0, ou 1 pour essai-station-03) : mêmes plans que les originaux.
PLANS["essai-station-01"] = PLANS["essai-duo-01"];
// essai-station-02/-03 : stations écartées de 110 px (x 40, 150, 260, 370), pointes de 430 à 570 : même tour, montée au bord des pointes.
const TOWER_110 = [
  { goal: goals.at(412, 616, 6) },         // BLINDÉ au bord des pointes
  "SWAP",
  { goal: goals.at(412, 572, 8) },         // PLANEUR sur la tête du BLINDÉ
  "SWAP",
  { goal: goals.at(412, 532, 8) },         // COUREUR sur la tête du PLANEUR
  "SWAP", "SWAP",
  { goal: goals.at(552, 616, 6) },         // BLINDÉ : traverse les pointes avec la tour sur la tête
  "SWAP", "SWAP",
  { goal: goals.exit() },                  // le COUREUR du haut saute sur la corniche : sortie
];
PLANS["essai-station-02"] = TOWER_110;
PLANS["essai-station-03"] = TOWER_110;

const write = process.argv.includes("--write");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
for (const [id, plan] of Object.entries(PLANS)) {
  if (only.length && !only.includes(id)) continue;
  const file = new URL(`../levels/${id}.json`, import.meta.url);
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const level = buildLevel(raw);
  const events = [];
  const state = createGame(level, events);
  const inputs = [];
  const tick = (m) => { stepGame(state, level, m, events); inputs.push(m); };
  for (const [n, step] of plan.entries()) {
    if (step === "SWAP") { tick(INPUT.SWAP); tick(0); continue; }
    const r = solveLife({ state, level, goal: step.goal, maxNodes: 400000 });
    if (!r.inputs) throw new Error(`${id} étape ${n + 1} : aucune solution (${r.nodes} nœuds)`);
    for (const m of r.inputs) tick(m);
    if (state.phase === "WON") break;
  }
  const sol = rle(inputs);
  const rep = replay(level, sol);
  console.log(`${id} : ${rep.phase} en ${(rep.ticks / 60).toFixed(1)} s, ${rep.deaths} mort(s), ${sol.length} segments`);
  if (rep.phase !== "WON") { process.exitCode = 1; continue; }
  if (write) { raw.declaredSolution = sol; fs.writeFileSync(file, JSON.stringify(raw) + "\n"); console.log("  écrit."); }
}
