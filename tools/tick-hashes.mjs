// OUTIL DE DÉVELOPPEMENT : empreinte, tick par tick, de la solution déclarée de chaque niveau (étape gravité, 19/12/2026).
// Pour chaque niveau : on rejoue `declaredSolution` et on enchaîne hashState(état) de CHAQUE tick dans une seule empreinte
// FNV-1a. Une empreinte identique = les états sont identiques à chaque tick (au hash près).
//
// Usage (PowerShell) :
//   node tools/tick-hashes.mjs            compare au fichier tests/fixtures/tick-hashes.json (ne modifie rien)
//   node tools/tick-hashes.mjs --write    réécrit le fichier (À FAIRE seulement avec le moteur de référence)
import fs from "node:fs";
import { tickDigests } from "../tests/helpers/tick-digest.js";

const FILE = new URL("../tests/fixtures/tick-hashes.json", import.meta.url);
const now = tickDigests();
if (process.argv.includes("--write")) {
  fs.writeFileSync(FILE, JSON.stringify(now, null, 1) + "\n");
  console.log(`${Object.keys(now).length} niveaux écrits.`);
} else {
  const ref = JSON.parse(fs.readFileSync(FILE, "utf8"));
  let bad = 0;
  for (const id of Object.keys({ ...ref, ...now })) {
    const a = JSON.stringify(ref[id]), b = JSON.stringify(now[id]);
    if (ref[id] === undefined) { console.log(`${id} : nouveau niveau (absent de la référence, non comparé)`); continue; }
    if (a !== b) { bad++; console.log(`${id} : ${a} -> ${b}`); }
  }
  console.log(bad ? `${bad} niveau(x) différent(s).` : "Tous les niveaux identiques tick par tick.");
  process.exitCode = bad ? 1 : 0;
}
