// OUTIL DE DÉVELOPPEMENT : écrit la solution déclarée du niveau bac à sable à FIL « Bac à fil » (essai-fil-02) et MESURE, dans le
// VRAI moteur, ce qui fait l'intérêt du niveau (docs/RAPPORT-FIL-V2.md) :
//  - « dessous » (le bon sens) : sauter le pilier P1, passer SOUS le bloc F, sauter du bord du sol sur la plateforme H ;
//  - « dessus » (le mauvais sens) : petit saut sur P1, saut sur F, saut de F vers H ;
//  - pour chaque sens : départs gagnants avec le fil du niveau, et fil minimal nécessaire (mesuré avec un fil de 2000 px) ;
//  - balancement : par-dessus F, puis marcher au bout de F : le robot tombe, se balance, est figé ; ⏻ le libère.
// Le choix du départ : une course à droite tenue, des sauts quand le robot passe des abscisses données (doigt gardé pendant
// la montée, ou `[x, ticks]` : saut gardé `ticks` ticks).
// La solution (la plus courte des parties « dessous ») n'est écrite (--write) que si son REJEU gagne.
// Usage : node tools/author-fil2.mjs [--write]
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { rle, replay } from "../src/core/replay.js";
import { ropeRoute } from "../src/core/tether.js";

const { RIGHT, JUMP, SUICIDE, PRINTER0, SELECT0 } = INPUT;
const ID = "essai-fil-02", FILE = new URL(`../levels/${ID}.json`, import.meta.url);
const json = JSON.parse(fs.readFileSync(FILE, "utf8"));
const LEN = json.tether.length;
const withRope = buildLevel(json), longRope = buildLevel({ ...json, tether: { length: 2000 } });
const F = json.terrain[6];

/**
 * Course à droite ; saut quand le robot (posé) passe chaque abscisse de `jumps` (px ; `[x, ticks]` = saut gardé `ticks` ticks).
 * @returns {{won:boolean, inputs:number[], log:Object[], state:Object, ev:Object[]}}
 */
export function play(level, jumps, ticks = 300) {
  const s = createGame(level, []), inputs = [], log = [], ev = [], todo = [...jumps];
  let hold = 0;
  for (let t = 0; t < ticks; t++) {
    const b = s.robot;
    let m = RIGHT;
    const k = todo.findIndex((v) => b && b.x / 16 >= (Array.isArray(v) ? v[0] : v));
    if (b && k >= 0 && b.onGround) { m |= JUMP; hold = Array.isArray(todo[k]) ? todo[k][1] : 99; todo.splice(k, 1); }
    else if (b && hold > 0 && !b.onGround && b.vy < 0) { m |= JUMP; hold--; }
    else hold = 0;
    inputs.push(m); stepGame(s, level, m, ev);
    const r = s.robot, route = r && ropeRoute(s, level, r);
    if (route) log.push({ t: s.tick, x: r.x / 16, y: r.y / 16, L: route.len / 16, corners: route.path.slice(1, -1).map((c) => `${c.x / 16},${c.y / 16}`) });
    if (s.phase === "WON") return { won: true, inputs, log, state: s, ev };
  }
  return { won: false, inputs, log, state: s, ev };
}

const span = (a, b, d) => { const o = []; for (let v = a; v <= b; v += d) o.push(v); return o; };
const UNDER = [], OVER = [];
for (const a of span(66, 96, 3)) for (const b of span(290, 322, 2)) UNDER.push([a, b]);
for (const a of span(80, 96, 2)) for (const h of [3, 4, 5, 6]) for (const b of span(118, 140, 4)) for (const c of span(270, 298, 4)) for (const hc of [3, 6, 10, 99]) OVER.push([[a, h], b, [c, hc]]);
/** Sens réellement pris : le fil final passe-t-il SOUS F (coin bas gauche) ou PAR-DESSUS (coin haut gauche) ? */
const side = (r) => { const c = r.log[r.log.length - 1].corners; return c.includes(`${F.x},${F.y + F.h}`) ? "dessous" : c.includes(`${F.x},${F.y}`) ? "dessus" : "autre"; };
/** Parties gagnantes par sens : nombre, fil maximal utilisé le plus petit, partie la plus courte. */
export function measure(level, plans) {
  const out = {};
  for (const j of plans) {
    const r = play(level, j);
    if (!r.won) continue;
    const k = side(r), o = (out[k] ||= { wins: 0, minL: Infinity, best: null }), maxL = Math.max(...r.log.map((e) => e.L));
    o.wins++; o.minL = Math.min(o.minL, maxL);
    if (!o.best || r.inputs.length < o.best.r.inputs.length) o.best = { r, j, maxL };
  }
  return out;
}
const plans = [...UNDER, ...OVER];
const at = measure(withRope, plans), free = measure(longRope, plans);
const show = (k) => `${k} : avec le fil de ${LEN} px ${at[k] ? at[k].wins : 0} départs gagnants ; fil nécessaire (fil de 2000 px) ${free[k] ? free[k].minL.toFixed(1) + " px" : "jamais gagnant"}`;
console.log(`${plans.length} départs (${UNDER.length} « dessous », ${OVER.length} « dessus »)`);
console.log(show("dessous")); console.log(show("dessus"));
if (at.autre) console.log(`autre chemin gagnant : ${at.autre.wins}`);

// balancement : par-dessus F, puis marcher au bout de F (aucun saut vers H)
const sw = play(withRope, [[80, 4], 118], 240), swing = sw.ev.find((e) => e.type === "robotSwing"), hung = sw.ev.find((e) => e.type === "robotHung");
console.log(`balancement : retenu au tick ${swing && swing.tick} (x ${swing && swing.x / 16}, y ${swing && swing.y / 16}), figé au tick ${hung && hung.tick} après ${hung && hung.swingTicks} ticks d'arc (x ${hung && hung.x / 16}, y ${hung && hung.y / 16}), fil ${sw.log[sw.log.length - 1].L.toFixed(1)} px, coins ${sw.log[sw.log.length - 1].corners.join(" ")}`);
{
  const s = sw.state, lv = withRope, st = (m, k = 1) => { for (let i = 0; i < k; i++) stepGame(s, lv, m, []); };
  st(SUICIDE, 2); st(0, 40);
  const phase = s.phase; st(PRINTER0 | SELECT0); st(0, 40);
  console.log(`⏻ : morts ${s.deaths}, phase après ⏻ ${phase}, après impression ${s.phase}, robot ${s.robot ? "vivant" : "absent"}, réserve ${s.budget.total}`);
}

const best = at.dessous && at.dessous.best;
if (!best) { console.log("AUCUNE solution « dessous » : rien n'est écrit."); process.exit(1); }
const lg = best.r.log, maxC = lg.reduce((m, e) => (e.corners.length > m.corners.length ? e : m), lg[0]);
console.log(`solution : sauts à x ${best.j.join(", ")} ; ${best.r.inputs.length} ticks ; fil maximal ${best.maxL.toFixed(1)} px (${((best.maxL / LEN) * 100).toFixed(1)} %)`);
console.log(`  plus de coins enroulés : tick ${maxC.t}, fil ${maxC.L.toFixed(1)} px, coins ${maxC.corners.join(" ")}`);
const sol = rle(best.r.inputs), rep = replay(withRope, sol);
console.log(`rejeu : ${rep.phase}, ${rep.deaths} mort(s)`);
if (process.argv.includes("--write")) {
  if (rep.phase !== "WON") { console.log("le rejeu ne gagne pas : rien n'est écrit."); process.exit(1); }
  json.declaredSolution = sol;
  fs.writeFileSync(FILE, JSON.stringify(json));
  console.log(`écrit : ${ID}.declaredSolution (${sol.length} segments)`);
}
