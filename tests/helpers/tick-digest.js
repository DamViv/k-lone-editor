// Empreinte tick par tick des solutions déclarées (outil tools/tick-hashes.mjs et test tests/gravity-identity.test.js).
import fs from "node:fs";
import { buildLevel } from "../../src/core/loader.js";
import { createGame, stepGame } from "../../src/core/game.js";
import { unrle } from "../../src/core/replay.js";
import { hashState } from "../../src/core/state.js";

const DIR = new URL("../../levels/", import.meta.url);

/**
 * Rejoue la solution déclarée d'un niveau et enchaîne le hash de l'état de chaque tick (FNV-1a sur les hashes).
 * @param {Object} json Niveau brut (fichier JSON).
 * @returns {{ticks:number, phase:string, digest:number}}
 */
export function tickDigest(json) {
  const level = buildLevel(json), events = [], st = createGame(level, events);
  let h = 2166136261 >>> 0;
  const mix = (v) => { for (let k = 0; k < 4; k++) { h ^= (v >>> (8 * k)) & 255; h = Math.imul(h, 16777619) >>> 0; } };
  mix(hashState(st));
  for (const m of unrle(json.declaredSolution)) {
    stepGame(st, level, m, events);
    mix(hashState(st));
    if (st.phase === "WON") break;
  }
  return { ticks: st.tick, phase: st.phase, digest: h };
}

/** Empreintes de tous les niveaux de levels/ qui portent une solution déclarée, par identifiant. */
export function tickDigests() {
  const out = {};
  for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith(".json") && n !== "campaign.json").sort()) {
    const json = JSON.parse(fs.readFileSync(new URL(f, DIR), "utf8"));
    if (Array.isArray(json.declaredSolution)) out[f.slice(0, -5)] = tickDigest(json);
  }
  return out;
}
