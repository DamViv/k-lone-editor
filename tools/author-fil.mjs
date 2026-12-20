// OUTIL DE DÉVELOPPEMENT : écrit la solution déclarée du niveau à FIL « Fil court » (essai-fil-01) et MESURE ses départs gagnants
// AVEC et SANS fil, dans le VRAI moteur (docs/ETUDE-FIL.md). Le solveur ne sait pas changer de robot : on cherche dans quatre
// familles de parties écrites à la main.
//
// Familles (300 départs chacune : attente w de 0 à 9 ticks × durée de course k de 10 à 38 ticks × avec ou sans saut) :
//  - A seul vers la sortie ;
//  - A sur la plaque P, puis A vers la sortie ;
//  - B seul (vers la plaque à gauche, puis vers la sortie) ;
//  - A sur P, puis B vers la sortie (la solution attendue).
// La solution (la plus courte de la dernière famille) n'est écrite (--write) que si son REJEU gagne.
// Usage : node tools/author-fil.mjs [--write]
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { rle, replay } from "../src/core/replay.js";
import { ropeLength } from "../src/core/tether.js";

const { LEFT, RIGHT, JUMP, SWAP } = INPUT;
const ID = "essai-fil-01", FILE = new URL(`../levels/${ID}.json`, import.meta.url);
const json = JSON.parse(fs.readFileSync(FILE, "utf8"));
const { tether, ...bare } = json;
const withRope = buildLevel(json), noRope = buildLevel(bare);
const F = (m, n) => Array(n).fill(m);

/** Familles de parties : (w, k, s) -> entrées. */
export const FAMILIES = {
  "A seul vers la sortie": (w, k, s) => [...F(0, w), ...(s ? [...F(RIGHT, 20), ...F(RIGHT | JUMP, 12)] : []), ...F(RIGHT, 260)],
  "A sur P, puis A vers la sortie": (w, k, s) => [...F(0, w), ...F(RIGHT, k), ...F(0, 10), ...(s ? F(RIGHT | JUMP, 12) : []), ...F(RIGHT, 240)],
  "B seul vers la sortie": (w, k, s) => [...F(0, w), SWAP, 0, ...F(LEFT, 2 * k), ...F(0, 10), ...(s ? F(RIGHT | JUMP, 12) : []), ...F(RIGHT, 200)],
  "A sur P, puis B vers la sortie": (w, k, s) => [...F(0, w), ...F(RIGHT, k), ...F(0, 10), SWAP, 0, ...(s ? F(RIGHT | JUMP, 12) : []), ...F(RIGHT, 200)],
};

/** Joue `seq` ; s'arrête à la victoire. Renvoie {won, inputs, ticks, hung, maxL}. */
function play(level, seq) {
  const s = createGame(level, []), inputs = [];
  let maxL = 0, hung = false;
  for (const m of seq) {
    inputs.push(m); stepGame(s, level, m, []);
    for (const b of [s.robot, ...s.others]) if (b) { const L = ropeLength(s, level, b); if (L !== null && L > maxL) maxL = L; if (b.hung) hung = true; }
    if (s.phase === "WON") return { won: true, inputs, ticks: s.tick, hung, maxL };
  }
  return { won: false, inputs, ticks: s.tick, hung, maxL };
}

let best = null;
for (const [name, f] of Object.entries(FAMILIES)) {
  let a = 0, b = 0, n = 0, hung = 0, maxL = 0;
  for (let w = 0; w < 10; w++) for (let k = 10; k < 40; k += 2) for (const s of [0, 1]) {
    const seq = f(w, k, s), r = play(withRope, seq);
    n++;
    if (r.won) { a++; if (name.endsWith("B vers la sortie") && (!best || r.ticks < best.ticks)) best = r; }
    if (r.hung) hung++;
    maxL = Math.max(maxL, r.maxL);
    if (play(noRope, seq).won) b++;
  }
  console.log(`${name} : ${n} départs ; gagnants AVEC fil (${tether.length} px) : ${a} ; SANS fil : ${b} ; robot suspendu : ${hung} ; fil le plus long : ${(maxL / 16).toFixed(1)} px`);
}
if (!best) { console.log("AUCUNE solution trouvée : rien n'est écrit."); process.exit(1); }
const runs = rle(best.inputs), check = replay(withRope, runs);
console.log(`meilleure partie : ${best.ticks} ticks ; rejeu : ${check.phase}, ${check.deaths} mort(s) ; ${JSON.stringify(runs)}`);
if (process.argv.includes("--write")) {
  if (check.phase !== "WON") { console.log("le rejeu ne gagne pas : rien n'est écrit."); process.exit(1); }
  json.declaredSolution = runs;
  fs.writeFileSync(FILE, JSON.stringify(json));
  console.log(`écrit : levels/${ID}.json (${runs.length} paliers)`);
}
