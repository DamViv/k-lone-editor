// OUTIL DE MIGRATION (20/12/2026) : COMMANDES INVERSÉES EN GRAVITÉ INVERSÉE. Depuis ce jour, ◀ et ▶ sont échangés à chaque tick qui
// COMMENCE avec la gravité inversée (src/core/game.js). Pour qu'une solution déclarée donne EXACTEMENT la même partie, on échange
// ses bits GAUCHE / DROITE sur ces ticks-là. À lancer UNE fois, avec le moteur d'AVANT le changement (il lit le sens de la gravité
// de chaque tick en rejouant la solution telle quelle). Seul le champ declaredSolution est réécrit, à la même place dans le fichier.
//
// Usage (PowerShell) :
//   node tools/swap-controls.mjs           liste les niveaux concernés (ne modifie rien)
//   node tools/swap-controls.mjs --write   réécrit leurs solutions
//   node tools/swap-controls.mjs --write id1 id2   seulement ces niveaux (ne JAMAIS repasser sur un niveau déjà converti :
//                                                  il serait reconverti dans l'autre sens)
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { rle, unrle } from "../src/core/replay.js";

const DIR = new URL("../levels/", import.meta.url);
const LR = INPUT.LEFT | INPUT.RIGHT;
/** ◀ ↔ ▶ dans un masque de touches. */
const swap = (m) => (m & ~LR) | (m & INPUT.LEFT ? INPUT.RIGHT : 0) | (m & INPUT.RIGHT ? INPUT.LEFT : 0);

/**
 * La solution réécrite pour les commandes inversées, et le nombre de ticks changés (moteur d'avant : gravité lue en rejouant).
 * @param {Object} json niveau brut
 * @returns {{runs:number[][], changed:number}}
 */
export function swappedSolution(json) {
  const level = buildLevel(json), state = createGame(level, []), out = [];
  let changed = 0;
  for (const m of unrle(json.declaredSolution)) {
    const k = state.gravityDir < 0 ? swap(m) : m;
    if (k !== m) changed++;
    out.push(k);
    stepGame(state, level, m, []);
    if (state.phase === "WON") break;
  }
  return { runs: rle(out), changed };
}

if (process.argv[1] && process.argv[1].endsWith("swap-controls.mjs")) {
  const write = process.argv.includes("--write"), only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith(".json") && n !== "campaign.json" && (!only.length || only.includes(n.slice(0, -5)))).sort()) {
    const path = new URL(f, DIR), text = fs.readFileSync(path, "utf8"), json = JSON.parse(text);
    if (!Array.isArray(json.declaredSolution) || !json.declaredSolution.length) continue;
    const { runs, changed } = swappedSolution(json);
    if (!changed) continue;
    console.log(`${f} : ${changed} tick(s) en gravité inversée avec ◀ ou ▶`);
    if (!write) continue;
    const old = JSON.stringify(json.declaredSolution), at = text.indexOf(old);
    if (at >= 0 && text.indexOf(old, at + 1) < 0) { fs.writeFileSync(path, text.slice(0, at) + JSON.stringify(runs) + text.slice(at + old.length)); continue; }
    // fichier écrit par JSON.stringify(json, null, 2) (outils author-*) : réécrit de la même façon
    const eol = text.includes("\r\n") ? "\r\n" : "\n", pretty = JSON.stringify(json, null, 2);
    if (text.replace(/\r\n/g, "\n").trimEnd() !== pretty) throw new Error(`${f} : format inattendu, solution non réécrite`);
    fs.writeFileSync(path, JSON.stringify({ ...json, declaredSolution: runs }, null, 2).replace(/\n/g, eol) + (text.endsWith("\n") ? eol : ""));
  }
}
