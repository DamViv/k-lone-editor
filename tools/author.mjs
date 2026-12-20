// Enregistre dans chaque niveau sa solution VÉRIFIÉE (champ declaredSolution, compressé) et aligne ses métadonnées.
//   node tools/author.mjs            -> tous les niveaux de tools/plans.js
//   node tools/author.mjs trio-01    -> un seul
// Rien n'est écrit si le rejeu sur la vraie simulation ne donne pas la victoire.
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { solveLevel, rle, replay } from "./solver.js";
import { PLANS } from "./plans.js";

const ids = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(PLANS);

/** Remplace la valeur (tableau) d'une clé dans le TEXTE du JSON, sans toucher au reste de la mise en forme. */
function replaceArrayValue(text, key, newJson) {
  const k = text.indexOf(`"${key}"`);
  if (k < 0) throw new Error(`clé ${key} absente`);
  const start = text.indexOf("[", k);
  let depth = 0, end = start;
  for (let i = start; i < text.length; i++) { if (text[i] === "[") depth++; else if (text[i] === "]") { depth--; if (depth === 0) { end = i; break; } } }
  return text.slice(0, start) + newJson + text.slice(end + 1);
}
function setNumber(text, key, value) {
  const re = new RegExp(`("${key}"\\s*:\\s*)(\\d+)`);
  return re.test(text) ? text.replace(re, `$1${value}`) : text;
}

for (const id of ids) {
  const file = new URL(`../levels/${id}.json`, import.meta.url);
  let text = fs.readFileSync(file, "utf8");
  const level = buildLevel(JSON.parse(text));
  const t0 = Date.now();
  const res = solveLevel(level, PLANS[id](level));
  const runs = rle(res.inputs);
  const r = replay(level, runs);
  if (r.phase !== "WON") throw new Error(`${id} : le rejeu ne gagne pas (${r.phase})`);
  // Équipe finie : la solution ne peut pas utiliser plus de robots que l'équipe (le rejeu finirait en LOST ; message explicite).
  if (level.team && r.deaths + 1 > level.team.bodies.length) throw new Error(`${id} : la solution utilise ${r.deaths + 1} robots, l'équipe n'en a que ${level.team.bodies.length}`);
  const limit = (level.meta.maxDurationS || 30) * 60;
  if (r.ticks > limit) throw new Error(`${id} : solution trop longue (${(r.ticks / 60).toFixed(1)} s > ${level.meta.maxDurationS} s)`);
  text = replaceArrayValue(text, "declaredSolution", JSON.stringify(runs));
  const before = level.meta.sacrificesRequired;
  text = setNumber(text, "sacrificesRequired", r.deaths);
  fs.writeFileSync(file, text);
  console.log(id.padEnd(15), "WON |", r.deaths, "mort(s) |", (r.ticks / 60).toFixed(1) + " s |", runs.length, "segments", before !== r.deaths ? `| sacrificesRequired ${before} -> ${r.deaths}` : "", `| ${Date.now() - t0} ms`);
}
