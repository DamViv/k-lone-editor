// Essai rapide d'un niveau : node tools/try.mjs <id>   (cherche une solution selon tools/plans.js, sans rien écrire)
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { solveLevel, rle, replay } from "./solver.js";
import { PLANS } from "./plans.js";

const id = process.argv[2];
const level = buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8")));
const t0 = Date.now();
const res = solveLevel(level, PLANS[id](level));
const runs = rle(res.inputs);
const r = replay(level, runs);
console.log(id, "->", r.phase, "| morts", r.deaths, "| ticks", r.ticks, `(${(r.ticks / 60).toFixed(1)} s)`, "| vies", res.lives.map((l) => `${l.chassis}:${l.ticks}t/${l.nodes}n`).join(" "), "|", Date.now() - t0, "ms");
