// OUTIL DE DÉVELOPPEMENT (pas dans le jeu) : cherche automatiquement une solution à un niveau, vie après vie.
//
// Une solution = une suite d'entrées (un masque INPUT par tick), enregistrée sous forme compressée (RLE) dans le champ
// `declaredSolution` du niveau. Les tests la REJOUENT sur la vraie simulation : un niveau livré est donc PROUVÉ faisable,
// et la solution sert aussi de démonstration. Comme la simulation est déterministe, un rejeu donne toujours le même résultat.
//
// Principe : pour chaque "vie" (un corps, une imprimante, un but), recherche A* pondérée sur des macro-actions de
// quelques ticks (gauche, droite, saut, combinaisons), en clonant l'état. Le but d'une vie est par exemple "tenir une plaque
// puis s'autodétruire" ou "atteindre la porte". La recherche peut être approximative (états regroupés par cases de 5 px),
// mais toute solution trouvée est ensuite rejouée pour de vrai : la preuve ne dépend pas de la recherche.

import { createGame, stepGame } from "../src/core/game.js";
import { cloneState } from "../src/core/state.js";
import { INPUT, selectBit, printerBit } from "../src/core/input.js";
import { REPRINT_TICKS } from "../src/core/constants.js";

const { LEFT, RIGHT, JUMP, SUICIDE } = INPUT;
const ACTIONS = [0, LEFT, RIGHT, JUMP, LEFT | JUMP, RIGHT | JUMP];
const px = (v) => v / 16;
const center = (r) => ({ x: px(r.x + r.w / 2), y: px(r.y + r.h / 2) });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Tas binaire minimal (file de priorité). */
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(n) { const a = this.a; a.push(n); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p].f <= a[i].f) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].f < a[m].f) m = l; if (r < a.length && a[r].f < a[m].f) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
}

/** Les buts possibles d'une vie. check() renvoie "done" (but atteint), "suicide" (but atteint en restant en vie : on s'autodétruit), "dead" (mort sans intérêt) ou null. */
export const goals = {
  /** Atteindre la porte de sortie. */
  exit: () => ({
    check: (s, ev) => (s.phase === "WON" ? "done" : ev.some((e) => e.type === "robotDied") ? "dead" : null),
    h: (s, lv) => (s.robot ? dist(center(s.robot), center(lv.exit)) / 3 : 1e9),
  }),
  /** Tenir la plaque n°i enfoncée, puis s'autodétruire dessus (le cadavre la tient). */
  plate: (i) => ({
    check: (s, ev, lv) => (ev.some((e) => e.type === "robotDied") ? "dead" : s.robot && s.plates[i].pressed && overlap(s.robot, lv.plates[i].rect) ? "suicide" : null),
    h: (s, lv) => (s.robot ? dist(center(s.robot), center(lv.plates[i].rect)) / 3 : 1e9),
  }),
  /** Mourir par un piège ou une chute dans la zone x∈[xMin,xMax] (px) : le cadavre y servira de pierre. */
  fallDeath: (xMin, xMax) => ({
    check: (s, ev) => {
      const d = ev.find((e) => e.type === "robotDied");
      if (!d) return null;
      const cx = px(d.x + (d.w || 384) / 2);
      return d.cause !== "SELF" && cx >= xMin && cx <= xMax ? "done" : "dead";
    },
    h: (s) => (s.robot ? Math.abs(px(s.robot.x + s.robot.w / 2) - (xMin + xMax) / 2) / 3 + Math.abs(px(s.robot.y) - 640) / 6 : 1e9),
  }),
  /** Faire réagir le bouton n°i (plaque, interrupteur, détecteur) sans mourir : le but est atteint dès qu'il est enfoncé. */
  touch: (i) => ({
    check: (s, ev) => (ev.some((e) => e.type === "robotDied") ? "dead" : s.plates[i].pressed ? "done" : null),
    h: (s, lv) => (s.robot ? dist(center(s.robot), center(lv.plates[i].rect)) / 3 : 1e9),
  }),
  /** Atteindre un point (centre du robot à `r` px près), vivant et libre de ses mouvements (pas en transit). */
  at: (x, y, r = 16) => ({
    check: (s, ev) => (ev.some((e) => e.type === "robotDied") ? "dead" : s.robot && !s.transit && dist(center(s.robot), { x, y }) <= r ? "done" : null),
    h: (s) => (s.robot ? dist(center(s.robot), { x, y }) / 3 : 1e9),
  }),
  /** Se tenir debout dans la zone (px) puis s'autodétruire (cadavre posé là : marchepied, escalier...). */
  dieAt: (xMin, xMax, yMax = 1e9) => ({
    check: (s, ev) => {
      if (ev.some((e) => e.type === "robotDied")) return "dead";
      if (!s.robot || !s.robot.onGround) return null;
      const cx = px(s.robot.x + s.robot.w / 2);
      return cx >= xMin && cx <= xMax && px(s.robot.y + s.robot.h) <= yMax ? "suicide" : null;
    },
    h: (s) => (s.robot ? Math.abs(px(s.robot.x + s.robot.w / 2) - (xMin + xMax) / 2) / 3 : 1e9),
  }),
};

/** Un niveau avec un objet à TEMPO dépend du temps : la clé de regroupement doit inclure l'instant. */
export const needsTimeKey = (level) => level.traps.some((t) => t.params && t.params.tempo > 0);

/**
 * Clé de regroupement des états : position (x à `xGrid` unités près, 80 = 5 px ; y à 5 px), vitesses grossières, plaques, état des pièges et cadavres.
 * Un `xGrid` plus fin (32 = 2 px) distingue des élans proches : utile quand la fenêtre de décollage d'un saut fait quelques pixels.
 */
export function keyOf(s, timeKey, xGrid = 80) {
  const r = s.robot;
  const pl = s.plates.map((p) => (p.pressed ? 1 : 0) + (p.cool > 0 ? "c" : "") + (p.done ? "d" : "")).join("");
  // pièges : état, mémoire, et PROGRESSION d'une porte qui se ferme (elle détruit ce qu'elle touche : le moment compte)
  const tr = s.traps.map((t) => (t.state || t.mode || "") + (t.mem ? "1" : "0") + (t.state === "CLOSING" ? (s.tick - t.closeStart) >> 2 : "")).join(",");
  const cs = s.carcasses.map((c) => `${(c.x / 80) | 0}:${(c.y / 80) | 0}${c.portalLock ? "p" : ""}`).join(";");
  // Robots multiples : la position (et le sens de la vitesse portée) des robots en veille fait partie de l'état exploré ;
  // sans elle, deux situations qui ne diffèrent que par un robot en veille seraient confondues (exploration fausse).
  const ot = s.others ? "|" + s.others.map((o) => `${(o.x / 80) | 0}:${(o.y / 80) | 0}${o.cv ? Math.sign(o.cv) : ""}${o.slip ? "s" : ""}`).join(";") : "";
  // STATIONS : qui a un robot vivant, l'impression en cours (corps, temps restant à 4 ticks près) et le budget restant.
  const st = s.stations ? "|S" + s.stations.map((x) => (x.robot === null ? "_" : "r") + (x.print ? x.print.chassis[0] + ((x.print.endTick - s.tick) >> 2) : "")).join(",") + ":" + s.budget.total + (s.budget.per ? Object.values(s.budget.per).join(".") : "") : "";
  const tx = s.transit ? `T${s.transit.from}:${(s.tick - s.transit.start) >> 2}` : s.gateLock ? "L" : "";
  return `${Math.round(r.x / xGrid)}|${Math.round(r.y / 80)}|${Math.sign(r.vx)}|${r.vy < -8 ? -1 : r.vy > 8 ? 1 : 0}|${r.onGround ? 1 : 0}|${s.gravityDir}|${tx}|${pl}|${tr}|${cs}|${s.cleaners.length ? s.cleaners.map((c) => `${(c.x / 1600) | 0}`).join(",") : ""}${timeKey ? "|" + ((s.tick / 8) | 0) : ""}${ot}${st}`;
}

/**
 * Cherche les entrées qui mènent la vie courante au but.
 * @returns {{inputs:number[]|null, nodes:number, exhausted:boolean}} `inputs` null = pas de solution ; `exhausted` true = tous les états
 *   atteignables (au regroupement près) ont été explorés : c'est une PREUVE qu'il n'y en a pas (dans les macro-actions testées).
 */
export function solveLife({ state, level, goal, hold = 4, maxNodes = 40000, timeKey = false, weight = 2, xGrid = 80 }) {
  if (needsTimeKey(level)) timeKey = true;            // un objet à tempo change avec le temps : deux situations identiques à des instants différents ne sont pas équivalentes
  const start = { state: cloneState(state), g: 0, parent: null, mask: 0 };
  const heap = new Heap();
  start.f = goal.h(start.state, level) * weight;
  heap.push(start);
  const seen = new Set([keyOf(start.state, timeKey, xGrid)]);
  let nodes = 0;
  const path = (n) => { const out = []; for (let c = n; c.parent; c = c.parent) for (let k = 0; k < hold; k++) out.push(c.mask); out.reverse(); return out; };
  while (heap.size && nodes < maxNodes) {
    const cur = heap.pop();
    for (const mask of ACTIONS) {
      nodes++;
      const s = cloneState(cur.state);
      const ev = [];
      let ended = false;
      for (let t = 0; t < hold && s.robot; t++) {
        ev.length = 0;
        stepGame(s, level, mask, ev);
        const verdict = goal.check(s, ev, level);                      // le but est vérifié à CHAQUE tick (une zone étroite ne peut pas être "sautée")
        if (verdict === "done") return { inputs: path(cur).concat(new Array(t + 1).fill(mask)), nodes };
        if (verdict === "suicide") {
          const ev2 = [];
          stepGame(s, level, SUICIDE, ev2);
          if (ev2.some((e) => e.type === "robotDied" && e.cause === "SELF")) return { inputs: path(cur).concat(new Array(t + 1).fill(mask), [SUICIDE]), nodes };
          ended = true; break;
        }
        if (verdict === "dead") { ended = true; break; }
        if (s.phase === "WON") break;
      }
      if (ended || !s.robot) continue;
      const k = keyOf(s, timeKey, xGrid);
      if (seen.has(k)) continue;
      seen.add(k);
      const node = { state: s, g: cur.g + hold, parent: cur, mask };
      node.f = node.g * 0.5 + goal.h(s, level) * weight;
      heap.push(node);
    }
  }
  return { inputs: null, nodes, exhausted: heap.size === 0 };
}

/**
 * Résout un niveau vie après vie.
 * @param {Object} level Niveau construit (buildLevel).
 * @param {{chassis?:string, printer?:number, goal:Object, search?:Object}[]} steps Une entrée par vie.
 * @returns {{inputs:number[], lives:Object[]}}
 */
export function solveLevel(level, steps) {
  const events = [];
  const state = createGame(level, events);
  const inputs = [];
  const lives = [];
  const tick = (m) => { stepGame(state, level, m, events); inputs.push(m); };
  steps.forEach((step, n) => {
    if (!state.robot) {                                             // entre deux vies : on choisit le corps et l'imprimante, puis on attend l'impression
      if (state.phase === "LOST") throw new Error(`vie ${n + 1} : équipe épuisée (le plan demande plus de robots que l'équipe n'en a)`);
      let m = 0;
      if (step.chassis) {
        const ci = level.roster.indexOf(step.chassis);
        if (ci < 0) throw new Error(`vie ${n + 1} : le corps ${step.chassis} n'est pas dans le roster`);
        // Équipe ORDERED : aucun choix possible, le plan doit suivre l'ordre de l'équipe.
        if (state.team && !state.team.left && step.chassis !== state.nextChassis) throw new Error(`vie ${n + 1} : l'équipe (ordre imposé) donne ${state.nextChassis}, le plan demande ${step.chassis}`);
        if (state.team && state.team.left && !(state.team.left[ci] > 0)) throw new Error(`vie ${n + 1} : l'équipe n'a plus de ${step.chassis}`);
        if (level.roster[ci] !== state.nextChassis) m |= selectBit(ci);
      }
      if (step.printer !== undefined && step.printer !== state.printer) m |= printerBit(step.printer);
      tick(m);
      for (let k = 0; k < REPRINT_TICKS + 8 && !state.robot; k++) tick(0);
      if (!state.robot) throw new Error(`vie ${n + 1} : le robot n'a pas été imprimé`);
    }
    if (step.chassis && state.robot.chassis !== step.chassis) throw new Error(`vie ${n + 1} : corps ${state.robot.chassis} au lieu de ${step.chassis}`);
    const lifeChassis = state.robot.chassis;                        // (avec une équipe, nextChassis désigne déjà le robot SUIVANT)
    const t0 = inputs.length;
    const res = solveLife({ state, level, goal: step.goal, ...(step.search || {}) });
    if (!res.inputs) {
      const err = new Error(`vie ${n + 1} (${state.robot.chassis}) : aucune solution trouvée (${res.nodes} nœuds, ${res.exhausted ? "tout exploré : impossible" : "recherche interrompue"})`);
      err.exhausted = res.exhausted; err.life = n + 1;
      throw err;
    }
    for (const m of res.inputs) tick(m);
    lives.push({ chassis: lifeChassis, ticks: inputs.length - t0, nodes: res.nodes });
  });
  return { inputs, lives, state };
}

// rle / unrle / replay vivent dans le cœur du jeu (src/core/replay.js) : l'éditeur s'en sert aussi. Ré-exportés ici.
export { rle, unrle, replay } from "../src/core/replay.js";

/**
 * Prouve qu'un plan est IMPOSSIBLE : essaie de le résoudre et vérifie que la recherche échoue en ayant TOUT exploré.
 * @returns {{impossible:boolean, life?:number, reason:string}} impossible=true seulement si tous les états ont été explorés.
 */
export function proveImpossible(level, steps) {
  try { solveLevel(level, steps); return { impossible: false, reason: "une solution existe" }; }
  catch (e) {
    if (e.exhausted === true) return { impossible: true, life: e.life, reason: e.message };
    return { impossible: false, reason: e.message };
  }
}
