// REJEU : une partie = une suite d'entrées (un masque INPUT par tick). Comme la simulation est déterministe, rejouer les mêmes
// entrées redonne exactement la même partie : c'est ce qui PROUVE qu'un niveau est faisable (sa solution enregistrée gagne)
// et ce qui permet de valider un niveau créé dans l'éditeur. Format compact : [[masque, nombre de ticks], ...] (RLE).

import { createGame, stepGame } from "./game.js";

/** Compression : [[masque, nombre de ticks], ...]. */
export function rle(inputs) {
  const out = [];
  for (const m of inputs) { const last = out[out.length - 1]; if (last && last[0] === m) last[1]++; else out.push([m, 1]); }
  return out;
}
/** Décompression. */
export function unrle(runs) { const out = []; for (const [m, n] of runs) for (let i = 0; i < n; i++) out.push(m); return out; }

/**
 * REJOUE une solution sur une simulation neuve.
 * @param {Object} level Niveau construit (buildLevel).
 * @param {number[][]} runs Solution compressée.
 * @returns {{phase:string, deaths:number, ticks:number, state:Object, events:Object[]}}
 */
export function replay(level, runs, maxTicks = 20000) {
  const events = [];
  const state = createGame(level, events);
  let ticks = 0;
  for (const m of unrle(runs)) {
    if (ticks++ >= maxTicks) break;
    stepGame(state, level, m, events);
    if (state.phase === "WON") break;
  }
  return { phase: state.phase, deaths: state.deaths, ticks: state.tick, state, events };
}

/** Une solution a-t-elle la forme attendue : une liste de [masque entier >= 0, nombre entier > 0] ? (contrôle d'un texte importé) */
export function isRunList(runs, maxRuns = 20000) {
  return Array.isArray(runs) && runs.length <= maxRuns && runs.every((r) => Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && r[0] >= 0 && r[0] < 2 ** 16 && Number.isInteger(r[1]) && r[1] > 0 && r[1] <= 100000);
}
