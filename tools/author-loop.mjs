// OUTIL DE DÉVELOPPEMENT : écrit la solution déclarée du niveau à BOUCLE « Deux portes au-dessus du vide » (essai-boucle-01) et
// MESURE ses départs gagnants avec et sans boucle (docs/ETUDE-BOUCLES.md §7). Le solveur ne sait ni changer de robot ni
// enregistrer : on cherche dans une petite famille de parties écrites à la main, rejouées sur le VRAI moteur.
//
// Partie type : E (prendre X, posé sur la plaque A) ; REC ; X marche à droite k ticks (jusqu'à la plaque B) ; REC (la boucle part,
// la main revient au robot imprimé) ; on attend w ticks ; on court à droite et on saute (doigt gardé 20 ticks) dès que x >= jx.
// La solution n'est écrite (--write) que si son REJEU gagne.
// Usage : node tools/author-loop.mjs [--write]
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { rle, replay } from "../src/core/replay.js";

const { RIGHT, JUMP, SWAP, REC } = INPUT;
const ID = "essai-boucle-01", FILE = new URL(`../levels/${ID}.json`, import.meta.url);
const json = JSON.parse(fs.readFileSync(FILE, "utf8")), level = buildLevel(json);
const K = 34;                                  // ticks de marche de X : de la plaque A (x 68) à la plaque B (x 187)
const JX = [284, 290, 296, 302, 308, 314, 319];

/**
 * Joue une partie : préfixe (enregistrement ou non), puis attente w, course et saut à x >= jx. Renvoie les entrées et l'issue.
 * @param {number[]} prefix entrées du début (E, REC…)
 * @param {number} w
 * @param {number} jx
 */
function attempt(prefix, w, jx) {
  const s = createGame(level, []), inputs = [];
  const tick = (m) => { inputs.push(m); stepGame(s, level, m, []); };
  for (const m of prefix) tick(m);
  for (let t = 0; t < w; t++) tick(0);
  let jumpT = -1;
  for (let t = 0; t < 400 && s.phase === "PLAYING"; t++) {
    const r = s.robot;
    if (!r || r.id !== 1) break;                 // le robot imprimé est mort : on n'essaie pas de rattraper
    let m = RIGHT;
    if (jumpT < 0 && r.x >= jx * 16) jumpT = t;
    if (jumpT >= 0 && t - jumpT < 20) m |= JUMP;
    tick(m);
  }
  return { won: s.phase === "WON", inputs, ticks: s.tick };
}

const withLoop = [SWAP, 0, REC, ...Array(K).fill(RIGHT), REC];
const cycle = 2 * (K + 1) + 2 * 8 + 4;          // un tour d'aller-retour (marche, points immobiles et pauses), arrondi au-dessus
const prefixes = {
  "avec boucle": withLoop,
  "sans boucle, X immobile sur A": [],
  "sans boucle, X posé sur B": [SWAP, 0, ...Array(K).fill(RIGHT), SWAP, 0],
};
let best = null;
for (const [name, prefix] of Object.entries(prefixes)) {
  let wins = 0, tries = 0, waits = 0;
  for (let w = 0; w < cycle; w++) {
    let ok = false;
    for (const jx of JX) {
      tries++;
      const r = attempt(prefix, w, jx);
      if (r.won) { wins++; ok = true; if (name === "avec boucle" && (!best || r.ticks < best.ticks)) best = r; }
    }
    if (ok) waits++;
  }
  console.log(`${name} : ${wins} parties gagnantes sur ${tries} (attente 0 à ${cycle - 1} ticks × ${JX.length} points de saut) ; départs gagnants : ${waits}/${cycle}`);
}
if (!best) { console.log("AUCUNE solution trouvée : rien n'est écrit."); process.exit(1); }
const runs = rle(best.inputs), check = replay(level, runs);
console.log(`meilleure partie : ${best.ticks} ticks ; rejeu : ${check.phase}, ${check.deaths} mort(s)`);
if (process.argv.includes("--write")) {
  if (check.phase !== "WON") { console.log("le rejeu ne gagne pas : rien n'est écrit."); process.exit(1); }
  json.declaredSolution = runs;
  fs.writeFileSync(FILE, JSON.stringify(json));
  console.log(`écrit : levels/${ID}.json (${runs.length} paliers)`);
}
