// OUTIL DE CONCEPTION (niveaux à FIL) : CARCASSES QUI GARDENT LEUR FIL (règles du 17/12/2026). Une carcasse tuée figée ou en plein
// balancement reste au bout de son fil (RETENUE) ; une carcasse tuée au sol garde aussi son fil (poussée, elle s'arrête au bout).
// Elles peuvent BOUCHER un passage obligatoire, ou servir d'ÉCHELLE. Cet outil, dans le VRAI moteur :
//  1. cherche, pour chaque station, les POSITIONS DES CARCASSES après une mort, avec des plans simples : une direction (saut
//     automatique, petit ou grand, quand le robot est arrêté contre une marche), au plus deux sauts de plus à des ticks donnés
//     (petits ou grands), et une fin : « retenue » (attendre d'être figé au bout du fil, puis ⏻) ou « au sol » (⏻ au premier tick
//     posé à partir du tick donné) ; deux plans qui laissent la carcasse au même endroit n'en font qu'un ;
//  2. joue MORT APRÈS MORT des suites de 1, 2 et 3 morts : chaque plan répété (la 2e carcasse s'appuie sur la 1re, etc.), et les
//     mélanges des positions retenues, au plus MAX_RUNS suites par nombre de morts (le quota du niveau s'applique : au-delà, la
//     plus ancienne s'efface) ;
//  3. après chaque suite, imprime un robot à la station et REJOUE LA SOLUTION DÉCLARÉE : gagne-t-elle encore ? se tient-elle sur
//     une carcasse retenue (ÉCHELLE) ? Si elle perd (ou avec --starts, toujours), essaie les DÉPARTS de l'outil (mêmes plans,
//     sans ⏻ : une suite d'entrées fixe ne peut pas tout prévoir, une carcasse au sol sur son chemin la fait souvent perdre) :
//     combien gagnent, combien en passant sur une carcasse retenue ?
// Garde-fou de conception (docs/ETUDE-FIL.md §14) : après chaque suite de 1, 2 et 3 morts, le niveau reste GAGNABLE (la solution
// déclarée, sinon au moins un départ) ; les carcasses retenues ne doivent jamais être le SEUL chemin (échelle facultative).
// Limite : niveaux où un seul robot vit à la fois (après une mort, la partie attend une impression : cas d'essai-fil-02).
// Usage : node tools/hang-check.mjs <id du niveau>        (code de sortie 1 si la solution perd après une suite de morts)
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT, printerBit, selectBit } from "../src/core/input.js";
import { unrle } from "../src/core/replay.js";

const { LEFT, RIGHT, JUMP, SUICIDE } = INPUT;
const LIFE_MAX = 500, MAX_RUNS = 400, HOLDS = [4, 20];   // sauts : petit (doigt gardé 4 ticks) ou grand (20 ticks)

/** Sauts essayés : aucun, un ou deux, aux ticks 0, 8, …, 120, chacun petit ou grand : [[tick, ticks gardés], ...]. */
const JUMP_SETS = (() => {
  const ts = Array.from({ length: 16 }, (_, i) => i * 8), o = [[]];
  for (const a of ts) for (const ha of HOLDS) { o.push([[a, ha]]); for (const b of ts) if (b > a + ha + 4) for (const hb of HOLDS) o.push([[a, ha], [b, hb]]); }
  return o;
})();
/**
 * Plans de mort essayés : « retenue » (direction × saut automatique × sauts, jusqu'à être figé) et « au sol » (direction × saut
 * automatique, ⏻ au premier tick posé à partir du tick 10, 20, …, 250).
 * @type {{dir:number, auto:number, jumps:number[][], at:number|null}[]}
 */
export const DEATH_PLANS = [RIGHT, LEFT].flatMap((dir) => HOLDS.flatMap((auto) => [
  ...JUMP_SETS.map((jumps) => ({ dir, auto, jumps, at: null })),
  ...Array.from({ length: 25 }, (_, i) => ({ dir, auto, jumps: [], at: 10 + i * 10 })),
]));
const planName = (p) => `${p.dir === RIGHT ? "droite" : "gauche"} (saut auto ${p.auto === 4 ? "petit" : "grand"})${p.jumps.length ? ` + saut(s) ${p.jumps.map(([a, h]) => `${h === 4 ? "petit" : "grand"} au tick ${a}`).join(", ")}` : ""}${p.at === null ? ", retenue" : `, ⏻ au sol dès le tick ${p.at}`}`;

/**
 * Le robot contrôlé se tient-il sur une carcasse RETENUE (échelle) ? (pieds collés à son dessus, recouvrement horizontal)
 * @param {Object} s état
 * @returns {boolean}
 */
export function onHeld(s) {
  const b = s.robot;
  return !!b && s.carcasses.some((c) => c.tie !== undefined && b.y + b.h === c.y && Math.min(b.x + b.w, c.x + c.w) > Math.max(b.x, c.x));
}

/** Avance jusqu'à ce qu'un robot vivant soit sorti de sa station (au plus `max` ticks). */
function untilRobot(s, level, max = 120) {
  for (let t = 0; t < max && !(s.robot && s.phase === "PLAYING"); t++) stepGame(s, level, 0, []);
  return !!(s.robot && s.phase === "PLAYING");
}

/** Imprime le premier corps à la station `i` (partie en attente), puis attend le robot. */
function printAt(s, level, i) {
  if (s.phase !== "WAITING") return false;
  stepGame(s, level, printerBit(i) | selectBit(0), []);
  return untilRobot(s, level);
}

/**
 * Une vie selon `plan`, puis ⏻ : « retenue » quand le robot est FIGÉ au bout du fil, « au sol » au tick `plan.at` s'il est posé.
 * false si la vie ne finit pas ainsi (jamais figé, en l'air au moment voulu, mort autrement, victoire).
 * @returns {boolean}
 */
function hangOnce(s, level, plan) {
  let stuck = 0, auto = 0, px = null;
  for (let t = 0; t < LIFE_MAX; t++) {
    const b = s.robot;
    if (!b || s.phase !== "PLAYING") return false;
    const end = plan.at === null ? b.hung : t >= plan.at && b.onGround && !b.hung && !b.swing;
    if (end) { stepGame(s, level, SUICIDE, []); stepGame(s, level, 0, []); return true; }
    // saut automatique : posé et arrêté 3 ticks contre une marche
    stuck = b.onGround && px === b.x ? stuck + 1 : 0; px = b.x;
    if (stuck >= 3 && auto <= 0) auto = plan.auto;
    const jump = auto-- > 0 || plan.jumps.some(([j, h]) => t >= j && t < j + h);
    stepGame(s, level, b.swing || b.hung ? 0 : plan.dir | (jump ? JUMP : 0), []);
  }
  return false;
}

/**
 * Joue une suite de morts à la station `i` (chaque vie : plan, ⏻, puis impression à `i`), puis laisse finir les fondus.
 * @returns {Object|null} état (robot vivant à la station `i`), null si une vie ne finit pas figée ou si la partie ne peut continuer
 */
export function afterDeaths(level, i, plans) {
  const s = createGame(level, []);
  const start = s.stations.findIndex((st) => st.robot === (s.robot && s.robot.id));
  if (start !== i) { stepGame(s, level, SUICIDE, []); stepGame(s, level, 0, []); if (!printAt(s, level, i)) return null; }   // le 1er robot laisse sa station
  for (const p of plans) {
    if (!hangOnce(s, level, p)) return null;
    for (let t = 0; t < 40 && s.phase !== "WAITING"; t++) stepGame(s, level, 0, []);
    if (!printAt(s, level, i)) return null;
  }
  for (let t = 0; t < 40; t++) stepGame(s, level, 0, []);   // fondu du quota terminé ; le robot attend sans toucher
  return s.robot && s.robot.x === s.robot.x ? s : null;
}

/** Départs de l'outil : les plans « retenue », joués sans ⏻ (direction, saut automatique, sauts). */
export const START_PLANS = DEATH_PLANS.filter((p) => p.at === null);

/**
 * Joue un départ `plan` à partir de l'état `s0` (cloné), sans ⏻ : gagne-t-il ? se tient-il sur une carcasse retenue ?
 * @returns {{won:boolean, ladder:boolean}}
 */
export function playStart(s0, level, plan) {
  const s = structuredClone(s0);
  let stuck = 0, auto = 0, px = null, ladder = false;
  for (let t = 0; t < LIFE_MAX && s.phase === "PLAYING" && s.robot; t++) {
    const b = s.robot;
    if (b.hung) break;
    stuck = b.onGround && px === b.x ? stuck + 1 : 0; px = b.x;
    if (stuck >= 3 && auto <= 0) auto = plan.auto;
    const jump = auto-- > 0 || plan.jumps.some(([j, h]) => t >= j && t < j + h);
    stepGame(s, level, b.swing ? 0 : plan.dir | (jump ? JUMP : 0), []);
    if (onHeld(s)) ladder = true;
  }
  return { won: s.phase === "WON", ladder };
}

/**
 * Départs gagnants à partir de `s0` : nombre, et combien passent par une carcasse retenue (échelle). `first` : s'arrêter au
 * premier départ gagnant SANS échelle (il suffit pour dire « gagnable sans échelle » ; `tried` = départs réellement joués).
 * @returns {{tried:number, wins:number, ladderWins:number}}
 */
export function winningStarts(s0, level, plans = START_PLANS, first = false) {
  let wins = 0, ladderWins = 0, tried = 0;
  for (const p of plans) {
    tried++;
    const r = playStart(s0, level, p);
    if (r.won) { wins++; if (r.ladder) ladderWins++; else if (first) break; }
  }
  return { tried, wins, ladderWins };
}

/** Carcasses présentes (hors fondu) : « x ; y » en px, suivi de « R » si elle est retenue (figée au bout de son fil), triées. */
export const heldKey = (s) => s.carcasses.filter((c) => c.phase !== "DISSOLVING").map((c) => `${c.x / 16} ; ${c.y / 16}${c.hung || c.swing ? " R" : ""}`).sort().join(" | ");

/**
 * Rejoue les entrées `inputs` à partir de l'état `s0` (cloné) : gagne-t-il ? se tient-il sur une carcasse retenue ?
 * @returns {{won:boolean, ladder:boolean, ticks:number}}
 */
export function replayFrom(s0, level, inputs) {
  const s = structuredClone(s0);
  let ladder = false, t = 0;
  for (const m of inputs) { stepGame(s, level, m, []); t++; if (onHeld(s)) ladder = true; if (s.phase === "WON" || s.phase === "LOST") break; }
  return { won: s.phase === "WON", ladder, ticks: t };
}

/**
 * Analyse complète d'un niveau à fil : positions de repos par station, suites de 1 à 3 morts, solution déclarée rejouée.
 * @param {Object} json niveau (fichier JSON)
 * @param {number} [maxDeaths=3]
 * @returns {{stations:Object[]}}
 */
export function hangCheck(json, maxDeaths = 3, { starts = false } = {}) {
  const level = buildLevel(json), solution = unrle(json.declaredSolution || []), out = [];
  level.stations.forEach((_st, i) => {
    const rests = new Map();
    for (const p of DEATH_PLANS) { const s = afterDeaths(level, i, [p]); if (s) { const k = heldKey(s); if (k && !rests.has(k)) rests.set(k, p); } }
    const reps = [...rests.values()], held = reps.filter((p) => p.at === null), runs = [];
    const mixes = (k) => (k === 0 ? [[]] : mixes(k - 1).flatMap((q) => held.map((p) => [...q, p])));
    for (let k = 1; k <= maxDeaths; k++) {
      const seen = new Set(), seqs = [...reps.map((p) => Array(k).fill(p)), ...(k > 1 ? mixes(k) : [])].slice(0, MAX_RUNS);
      for (const q of seqs) {
        const s = afterDeaths(level, i, q);
        if (!s) continue;
        const key = heldKey(s);
        if (seen.has(key)) continue;
        seen.add(key);
        const sol = replayFrom(s, level, solution), st = starts || !sol.won ? winningStarts(s, level, START_PLANS, !starts) : null;
        runs.push({ deaths: k, plans: q.map(planName), held: key, budget: s.budget ? s.budget.total : null, ...sol, starts: st, winnable: sol.won || !!(st && st.wins) });
      }
    }
    out.push({ station: json.stations[i].id, rests: [...rests.entries()].map(([k, p]) => ({ at: k, plan: planName(p), held: p.at === null })), runs });
  });
  return { stations: out };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const id = process.argv[2];
  if (!id) { console.log("usage : node tools/hang-check.mjs <id du niveau>"); process.exit(2); }
  const json = JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8"));
  if (!json.tether) { console.log(`${id} : pas de fil, rien à vérifier.`); process.exit(0); }
  const r = hangCheck(json, 3, { starts: process.argv.includes("--starts") });
  const s0 = createGame(buildLevel(json), []), base = winningStarts(s0, buildLevel(json));
  console.log(`sans mort : ${base.wins}/${base.tried} départs de l'outil gagnent`);
  let bad = 0;
  for (const st of r.stations) {
    const hr = st.rests.filter((x) => x.held), gr = st.rests.filter((x) => !x.held);
    console.log(`station ${st.station} : après une mort, ${hr.length} position(s) RETENUE(S) au bout du fil, ${gr.length} position(s) au sol`);
    for (const x of hr) console.log(`  retenue ${x.at}   (${x.plan})`);
    if (gr.length) console.log(`  au sol : x de ${Math.min(...gr.map((x) => parseFloat(x.at)))} à ${Math.max(...gr.map((x) => parseFloat(x.at)))} px`);
    for (let k = 1; k <= 3; k++) {
      const runs = st.runs.filter((x) => x.deaths === k), lost = runs.filter((x) => !x.won), lad = runs.filter((x) => x.won && x.ladder);
      const dead = runs.filter((x) => !x.winnable);
      bad += dead.length;
      const nh = runs.filter((x) => x.held.includes(" R")).length;
      console.log(`  ${k} mort(s) : ${runs.length} situation(s) (${nh} avec au moins une carcasse retenue) ; solution gagnante ${runs.length - lost.length}/${runs.length} ; sur une carcasse (échelle) ${lad.length}`);
      for (const x of lost) console.log(`    solution perdue : carcasses ${x.held} ; départs gagnants ${x.starts.wins}/${x.starts.tried} (échelle ${x.starts.ladderWins})${x.winnable ? "" : "   ← BLOQUÉ"} (${x.plans[0]}${x.plans.length > 1 ? `, ${x.plans.length} morts` : ""})`);
      if (process.argv.includes("--starts")) { const w = runs.map((x) => x.starts.wins), lw = runs.map((x) => x.starts.ladderWins); console.log(`    départs gagnants : ${Math.min(...w)} à ${Math.max(...w)} par situation ; par l'échelle : ${Math.min(...lw)} à ${Math.max(...lw)}`); }
    }
  }
  console.log(bad ? `${bad} situation(s) BLOQUÉE(S) : ni la solution déclarée ni aucun départ ne gagne.` : "Après chaque suite de 1, 2 et 3 morts, le niveau reste gagnable.");
  process.exit(bad ? 1 : 0);
}
