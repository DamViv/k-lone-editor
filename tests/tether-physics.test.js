// VALIDATION DE LA PHYSIQUE DU FIL (18/12/2026, demande de l'utilisateur : « valide les mécanismes de jeu, la position du fil, le
// fait qu'il s'enroule, le balancement et tout ce qui est lié à la physique » ; pas de faisabilité de niveau).
// Deux familles de contrôles, dans le VRAI moteur, niveaux construits en mémoire (aucun fichier de niveau modifié) :
//  1. INVARIANTS à chaque tick sur des parties aléatoires (graine fixe) d'essai-fil-01 et essai-fil-02, fil du niveau puis fils
//     de 120, 300 et 600 px : fil réel <= Lmax, aucun tronçon dans le décor, chaque coin enroulé plié dans son sens, `wrap` à jour
//     en fin de tick, fil jamais plus court que le plus court chemin, aucun corps dans le décor, toute carcasse garde son fil,
//     balancement jamais plus long que le garde-fou, copie de l'état en cours de partie = même suite ;
//  2. BALANCEMENTS CIBLÉS (salle synthétique, robot qui quitte un bloc flottant, fils de 80 à 560 px, à droite ET en miroir) :
//     fil <= Lmax, figé ou posé à la fin, énergie qui ne remonte jamais aux demi-tours, figé immobile, symétrie gauche/droite
//     exacte, carcasse tuée en plein arc : même point de repos que le robot.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { cloneState, hashState } from "../src/core/state.js";
import { ropePath, ropeRoute, segBlocked } from "../src/core/tether.js";
import { GRAVITY_FALL, SWING_MAX_TICKS } from "../src/core/constants.js";

const { LEFT, RIGHT, JUMP, SUICIDE, PRINTER0, SELECT0 } = INPUT;
const PRINT = PRINTER0 | SELECT0;
const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const loadJson = (id) => JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8"));

/** PRNG du test (congruentiel, entiers) : la même graine donne les mêmes parties. */
function prng(seed) {
  let s = seed;
  return (n) => { s = (s * 1103515245 + 12345) % 2147483648; return s % n; };
}

/**
 * Contrôle les invariants du fil de chaque corps qui en a un (robot vivant, carcasses non dissoutes) après un tick.
 * @returns {string[]} violations (vide : tout va bien)
 */
function checkTick(s, level, swingRun) {
  const out = [], Lmax = level.tether.length, C = level.tether.corners, rects = level.tether.rects;
  if (s.carcasses.some((c) => c.tie === undefined)) out.push("carcasse sans fil");
  const bodies = (s.robot ? [s.robot] : []).concat(s.carcasses.filter((c) => c.tie !== undefined && c.phase !== "DISSOLVING"));
  for (const b of bodies) {
    const r = ropeRoute(s, level, b);
    if (!r) { out.push("corps sans fil"); continue; }
    if ((b.wrap || []).map(([i]) => i).join() !== r.wrap.map(([i]) => i).join()) out.push("wrap pas à jour en fin de tick");
    if (r.len > Lmax) out.push(`fil plus long que Lmax (${r.len / 16} > ${Lmax / 16})`);
    for (let k = 0; k + 1 < r.path.length; k++) if (segBlocked(rects, r.path[k], r.path[k + 1])) out.push("tronçon dans le décor");
    for (let k = 0; k < r.wrap.length; k++) if (r.wrap[k][1] * cross(r.path[k], C[r.wrap[k][0]], r.path[k + 2]) < 0) out.push("coin plié à l'envers");
    if (r.len < ropePath(level, r.path[0], r.path[r.path.length - 1]).len) out.push("fil plus court que le plus court chemin");
    if (rects.some((q) => b.x < q.x + q.w && b.x + b.w > q.x && b.y < q.y + q.h && b.y + b.h > q.y)) out.push("corps dans le décor");
    if (b.hung && b.swing) out.push("figé ET en balancement");
    const n = b.swing ? (swingRun.get(b.id) || 0) + 1 : 0;
    if (n) swingRun.set(b.id, n); else swingRun.delete(b.id);
    if (n > SWING_MAX_TICKS + 1) out.push("balancement plus long que le garde-fou");
  }
  return out;
}

test("invariants du fil à chaque tick : parties aléatoires d'essai-fil-01 et essai-fil-02, fils de 120 à 600 px", () => {
  const rnd = prng(12345), fails = new Map(), seen = { ticks: 0, wrapped: 0, maxWrap: 0, atLimit: 0, carcasses: 0, clones: 0 };
  const MOVES = [RIGHT, RIGHT | JUMP, LEFT, LEFT | JUMP, JUMP, 0, RIGHT, LEFT, RIGHT | JUMP, SUICIDE];
  for (const id of ["essai-fil-01", "essai-fil-02"]) for (const len of [null, 120, 300, 600]) for (let game = 0; game < 4; game++) {
    const json = loadJson(id);
    if (len) json.tether = { length: len };
    json.maxCarcasses = 3;
    const level = buildLevel(json), s = createGame(level, []), swingRun = new Map();
    let cur = 0, left = 0;
    for (let t = 0; t < 1200 && s.phase !== "WON"; t++) {
      if (left-- <= 0) { cur = MOVES[rnd(MOVES.length)]; left = cur === SUICIDE ? 0 : 1 + rnd(40); }
      let m = s.phase === "WAITING" ? PRINT : cur;
      if (rnd(97) === 0) m = SUICIDE;
      if (rnd(300) === 0) {                                   // copie en cours de partie : même suite de touches, même état
        const a = cloneState(s), c = cloneState(s);
        for (let i = 0; i < 60; i++) { const q = [RIGHT, LEFT, JUMP | RIGHT, 0, SUICIDE, PRINT][(t + i * 7) % 6]; stepGame(a, level, q, []); stepGame(c, level, q, []); }
        if (hashState(a) !== hashState(c)) fails.set("copie : état différent", `${id} ${len} t${t}`);
        seen.clones++;
      }
      stepGame(s, level, m, []);
      seen.ticks++;
      for (const v of checkTick(s, level, swingRun)) if (!fails.has(v)) fails.set(v, `${id} fil ${len ?? "du niveau"} partie ${game} tick ${s.tick}`);
      if (s.robot) {
        const r = ropeRoute(s, level, s.robot);
        if (r.wrap.length) seen.wrapped++;
        seen.maxWrap = Math.max(seen.maxWrap, r.wrap.length);
        if (r.len * 100 >= level.tether.length * 99) seen.atLimit++;
      }
      seen.carcasses = Math.max(seen.carcasses, s.carcasses.length);
    }
  }
  assert.deepEqual([...fails], [], "aucune violation");
  // les parties ont bien exercé ce qu'on contrôle : fil enroulé (plusieurs coins), fil au bout, carcasses, copies
  assert.ok(seen.ticks > 30000 && seen.wrapped > 1000 && seen.maxWrap >= 3 && seen.atLimit > 1000 && seen.carcasses >= 3 && seen.clones > 50, JSON.stringify(seen));
});

// --- balancements ciblés -------------------------------------------------------------------------------------------------------
const W = 1280;
const mirror = (r) => ({ ...r, x: W - r.x - r.w });
/** Salle de 1280 px, sol à y 700, un fil de `len` px ; `flip` : la même salle en miroir (station comprise, robot de 24 px). */
function swingRoom(len, scene, flip) {
  const T = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 700, w: 1240, h: 20 }, ...scene.terrain];
  return {
    id: "swing-physics", width: W, seed: 1, maxCarcasses: 3, budget: { total: 3 }, tether: { length: len },
    stations: [{ id: "A", x: flip ? W - scene.st.x - 24 : scene.st.x, y: scene.st.y, bodies: ["RUNNER"], pre: "RUNNER" }],
    exit: { x: 600, y: 20, w: 40, h: 80 }, terrain: flip ? T.map(mirror) : T, traps: [], triggers: [], plates: [], checkpoints: [],
    purgeZones: [], cleaners: [], gravityEvents: [],
  };
}
const SCENES = {
  "bloc flottant": { terrain: [{ x: 400, y: 300, w: 120, h: 20 }], st: { x: 420, y: 260 }, jump: false },
  "bloc quitté en sautant": { terrain: [{ x: 400, y: 300, w: 120, h: 20 }], st: { x: 420, y: 260 }, jump: true },
  "plafond au-dessus (deux coins)": { terrain: [{ x: 300, y: 100, w: 120, h: 40 }, { x: 260, y: 300, w: 260, h: 20 }], st: { x: 280, y: 260 }, jump: true },
};

/**
 * Le robot court vers le bord (à droite, ou à gauche en miroir), est retenu, se balance ; `killAt` : ⏻ ce nombre de ticks après
 * le début du balancement (la carcasse finit l'arc). Mesures sur le corps suivi (robot, puis sa carcasse).
 */
function swingRun(len, scene, flip, killAt = null) {
  const level = buildLevel(swingRoom(len, scene, flip)), s = createGame(level, []), ev = [], dir = flip ? LEFT : RIGHT;
  let start = -1, end = null, landed = false, killed = false, over = 0, frozenMoves = 0, frozen = null, rises = 0, lastE = null, prevVx = 0;
  for (let t = 0; t < 700; t++) {
    const b = s.robot;
    let m = b && !b.swing && !b.hung ? dir | (scene.jump && t < 14 ? JUMP : 0) : 0;
    if (killAt !== null && start >= 0 && t === start + killAt && !killed) { m = SUICIDE; killed = true; }
    if (s.phase === "WAITING") m = PRINT;                    // monde figé tant qu'aucune impression : l'arc ne finirait pas
    const n0 = ev.length;
    stepGame(s, level, m, ev);
    for (const e of ev.slice(n0)) {
      if ((e.type === "robotSwing" || e.type === "carcassSwing") && start < 0) start = t;
      if (e.type === "robotHung" || e.type === "carcassHung") end = e;
      if (e.type === "swingLanded" || e.type === "carcassLanded") landed = true;
    }
    const body = killed ? s.carcasses.find((c) => c.tie !== undefined) : s.robot;
    if (!body) continue;
    if (ropeRoute(s, level, body).len > level.tether.length) over++;
    if (body.hung) { if (frozen && (frozen[0] !== body.x || frozen[1] !== body.y)) frozenMoves++; frozen = [body.x, body.y]; }
    if (body.swing && body.vx) {
      // énergie (unités entières) à chaque demi-tour (vx change de signe) : elle ne doit jamais remonter de plus d'1 px de hauteur
      if (prevVx && Math.sign(body.vx) !== Math.sign(prevVx)) {
        const E = (body.vx * body.vx + body.vy * body.vy) / 2 - GRAVITY_FALL * body.y;
        if (lastE !== null && E - lastE > GRAVITY_FALL * 16) rises++;
        lastE = E;
      }
      prevVx = body.vx;
    }
    if (end && t > end.tick + 30) break;
  }
  const body = killed ? s.carcasses.find((c) => c.tie !== undefined) : s.robot;
  return { start, hung: !!end, ended: !!end || landed, over, frozenMoves, rises, x: body.x, y: body.y, w: body.w };
}

test("balancements ciblés : fil <= Lmax, fin garantie, énergie qui ne remonte pas, symétrie gauche/droite, carcasse = robot", () => {
  const fails = [];
  let swings = 0;
  for (const [name, scene] of Object.entries(SCENES)) for (let len = 80; len <= 560; len += 40) {
    const a = swingRun(len, scene, false);
    if (a.start < 0) continue;                               // fil trop court pour quitter le bloc, ou assez long pour le sol
    swings++;
    const b = swingRun(len, scene, true), k = swingRun(len, scene, false, 3), kb = swingRun(len, scene, true, 3);
    for (const [tag, v] of [["robot", a], ["miroir", b], ["carcasse", k], ["carcasse miroir", kb]]) {
      if (v.over) fails.push(`${name} ${len} ${tag} : fil > Lmax pendant ${v.over} ticks`);
      if (v.frozenMoves) fails.push(`${name} ${len} ${tag} : bouge une fois figé`);
      if (v.rises) fails.push(`${name} ${len} ${tag} : énergie qui remonte ${v.rises} fois`);
      if (!v.ended) fails.push(`${name} ${len} ${tag} : ni figé ni posé`);
    }
    if (b.x !== W * 16 - a.x - a.w || b.y !== a.y) fails.push(`${name} ${len} : robot non symétrique`);
    if (kb.x !== W * 16 - k.x - k.w || kb.y !== k.y) fails.push(`${name} ${len} : carcasse non symétrique`);
    // figés tous les deux : même point de repos (posé au sol, un robot garde sa vitesse, une carcasse non : arrêts différents)
    if (a.hung && k.hung && (k.x !== a.x || k.y !== a.y)) fails.push(`${name} ${len} : la carcasse ne se fige pas au point de repos du robot`);
  }
  assert.deepEqual(fails, []);
  assert.ok(swings >= 20, `${swings} configurations avec balancement`);
});

test("repos d'un balancement libre : centre EXACTEMENT sous le coin pivot, quelle que soit la longueur du fil", () => {
  // bloc flottant x 400..520 : pivot = coin x 520 ; le robot (24 px) se fige centré dessous (x 508), pour chaque longueur
  const xs = [];
  for (let len = 160; len <= 440; len += 40) xs.push(swingRun(len, SCENES["bloc flottant"], false).x / 16);
  assert.deepEqual([...new Set(xs)], [508]);
});
