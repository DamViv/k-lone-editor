// BOUCLES REC / REPLAY (moteur, docs/ETUDE-BOUCLES.md §8 et §10) : une règle de l'étude = au moins un test.
// Les niveaux de ce fichier sont construits EN MÉMOIRE (aucun fichier de niveau n'est lu ni modifié, sauf pour vérifier que
// les niveaux existants ne changent pas).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, restartLevel } from "../src/core/game.js";
import { INPUT, selectBit } from "../src/core/input.js";
import { cloneState, hashState } from "../src/core/state.js";
import { unrle } from "../src/core/replay.js";
import { LOOP_PAUSE_TICKS, LOOP_TICKS_DEFAULT } from "../src/core/constants.js";

const { LEFT, RIGHT, JUMP, SWAP, SUICIDE, REC } = INPUT;
const raw = (n) => JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8"));

/** Salle plate de 640 px : robot imprimé en x = 400, robots posés `squad`, boucles autorisées. */
function room(squad, extra = {}) {
  return buildLevel({
    id: "boucle-test", width: 640, seed: 1, team: { mode: "FREE", bodies: ["RUNNER"] }, squad, loops: { maxTicks: 180 }, maxCarcasses: 3,
    entry: { x: 400, y: 600 }, exit: { x: 580, y: 100, w: 40, h: 80 },
    terrain: [{ x: 0, y: 0, w: 20, h: 720 }, { x: 620, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 600, h: 80 }],
    traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [], ...extra,
  });
}
/** Joue une suite d'entrées ; renvoie les événements. */
function play(level, state, seq) { const ev = []; for (const m of seq) stepGame(state, level, m, ev); return ev; }
const bot = (s, id) => [s.robot, ...s.others].find((r) => r && r.id === id);
const rep = (n, m) => Array(n).fill(m);

/** X (-1) en x = 100 enregistre `moves` (après un E pour le prendre), puis REC : la boucle part. */
function recorded(moves, squad = [{ chassis: "RUNNER", x: 100, y: 600 }], extra) {
  const level = room(squad, extra), state = createGame(level, []);
  const ev = play(level, state, [SWAP, 0, REC | (moves[0] || 0), ...moves.slice(1), REC, 0]);
  return { level, state, ev };
}

test("chargement : loops.maxTicks 180 par défaut, réglable de 30 à 600 ; un SEUL robot permis (22/12/2026)", () => {
  const base = { id: "l", width: 640, entry: { x: 100, y: 600 }, exit: { x: 500, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 640, h: 80 }] };
  const sq = [{ chassis: "RUNNER", x: 200, y: 600 }];
  assert.equal(LOOP_TICKS_DEFAULT, 180);
  assert.deepEqual(buildLevel({ ...base, squad: sq, loops: {} }).loops, { maxTicks: 180 });
  assert.deepEqual(buildLevel({ ...base, squad: sq, loops: { maxTicks: 600 } }).loops, { maxTicks: 600 });
  assert.throws(() => buildLevel({ ...base, squad: sq, loops: { maxTicks: 601 } }), /600/);
  assert.throws(() => buildLevel({ ...base, squad: sq, loops: { maxTicks: 29 } }), /30/);
  assert.deepEqual(buildLevel({ ...base, loops: {} }).loops, { maxTicks: 180 }, "un seul robot : accepté");
  assert.equal(buildLevel({ ...base, squad: sq }).loops, undefined, "sans loops : aucun champ");
});

test("niveaux SANS loops : REC appuyé à chaque tick ne change RIEN (même hash à chaque tick), aucun champ loop / rec / prevRec", () => {
  const ids = JSON.parse(fs.readFileSync(new URL("../levels/campaign.json", import.meta.url), "utf8")).order;
  let n = 0;
  for (const id of ids) {
    const lj = raw(id);
    if (lj.loops) continue;
    const level = buildLevel(lj), a = createGame(level, []), b = createGame(level, []);
    for (const m of unrle(lj.declaredSolution)) {
      stepGame(a, level, m, []); stepGame(b, level, m | REC, []);
      if (a.phase === "WON") break;
    }
    assert.equal(hashState(b), hashState(a), `${id} : REC ignoré`);
    assert.ok(!("prevRec" in b) && !("rec" in b), `${id} : aucun champ d'état de boucle`);
    assert.ok([b.robot, ...(b.others || [])].every((r) => !r || !("loop" in r)), `${id} : aucun robot rejoué`);
    n++;
  }
  assert.ok(n >= 40, `${n} niveaux vérifiés`);
});

test("REC : enregistre le robot contrôlé, REC à nouveau lance la boucle et passe la main au robot suivant ; REC gratuit, recommencer efface tout", () => {
  const { level, state, ev } = recorded(rep(34, RIGHT));
  const X = bot(state, -1);
  assert.ok(X.loop, "X est rejoué");
  assert.equal(state.robot.id, 1, "la main passe au robot imprimé");
  assert.equal(state.rec, undefined, "plus d'enregistrement en cours");
  assert.deepEqual(ev.filter((e) => /^(rec|loop)/.test(e.type)).map((e) => e.type), ["recStarted", "loopStarted"]);
  assert.equal(state.prevRec, false);
  const fresh = restartLevel(level, []);
  assert.ok(!fresh.rec && [fresh.robot, ...fresh.others].every((r) => !r.loop) && fresh.prevRec === false, "recommencer : aucune boucle");
});

test("rejeu des POSITIONS : aller-retour exact sur les points enregistrés, saut compris (un rejeu des entrées ne reviendrait pas au départ)", () => {
  const moves = [...rep(10, RIGHT), ...rep(18, RIGHT | JUMP), ...rep(30, RIGHT)];
  const { level, state } = recorded(moves);
  const X = bot(state, -1), pts = X.loop.p.slice(), n = pts.length >> 1;
  assert.ok(new Set(pts.filter((_, i) => i % 2)).size > 3, "le trajet monte et descend");
  const seen = [];
  for (let t = 0; t < 2 * (n + LOOP_PAUSE_TICKS) + 4; t++) { play(level, state, [0]); seen.push([X.x, X.y]); }
  // chaque position visitée est un point enregistré, et le trajet repasse EXACTEMENT par le départ puis par l'arrivée
  for (const [x, y] of seen) assert.ok(pts.some((_, i) => i % 2 === 0 && pts[i] === x && pts[i + 1] === y), `position (${x}, ${y}) hors du trajet`);
  const at0 = seen.findIndex(([x, y]) => x === pts[0] && y === pts[1]);
  assert.ok(at0 > 0, "il revient exactement au point de départ");
  assert.ok(seen.slice(at0).some(([x, y]) => x === pts[2 * n - 2] && y === pts[2 * n - 1]), "puis exactement au point d'arrivée");
});

test("pause de LOOP_PAUSE_TICKS (8) ticks à chaque bout", () => {
  assert.equal(LOOP_PAUSE_TICKS, 8);
  const { level, state } = recorded(rep(34, RIGHT));
  const X = bot(state, -1), xs = [];
  for (let t = 0; t < 120; t++) { play(level, state, [0]); xs.push(X.x); }
  // plus longue suite de positions identiques au départ (x = 100) : l'arrivée + 8 ticks de pause (+ le point immobile du tick du REC)
  const runs = []; let k = 0;
  for (let i = 1; i <= xs.length; i++) if (i === xs.length || xs[i] !== xs[k]) { runs.push([xs[k] / 16, i - k]); k = i; }
  const atStart = runs.find(([x]) => x === 100);
  assert.ok(atStart && atStart[1] >= 1 + LOOP_PAUSE_TICKS && atStart[1] <= 2 + LOOP_PAUSE_TICKS, `au départ : ${JSON.stringify(atStart)}`);
});

test("un arrêt d'UN tick est inséré à chaque demi-tour pendant l'enregistrement ; un passager porté ne glisse jamais", () => {
  // Z attend plus loin pendant l'enregistrement (demi-tours secs du joueur), puis on le pose sur X : le REJEU ne doit pas le secouer
  const squad = [{ chassis: "RUNNER", x: 100, y: 600 }, { chassis: "RUNNER", x: 480, y: 600 }];
  const { level, state } = recorded([...rep(20, RIGHT), ...rep(20, LEFT), ...rep(20, RIGHT)], squad);
  const X = bot(state, -1), Z = bot(state, -2), p = X.loop.p;
  Z.x = X.x + ((X.w - Z.w) >> 1); Z.y = X.y - Z.h; Z.vy = 0;
  const dxs = []; for (let i = 2; i < p.length; i += 2) dxs.push(Math.sign(p[i] - p[i - 2]));
  for (let i = 1; i < dxs.length; i++) assert.ok(!(dxs[i] && dxs[i - 1] && dxs[i] !== dxs[i - 1]), `demi-tour sans arrêt au pas ${i}`);
  assert.ok(dxs.filter((d) => d === 0).length >= 2, "deux demi-tours, deux arrêts");
  let slip = 0;
  for (let t = 0; t < 300; t++) { play(level, state, [0]); if (Z.slip) slip++; assert.equal(Z.y + Z.h, X.y, `tick ${t} : le passager reste sur le robot rejoué`); }
  assert.equal(slip, 0, "aucun glissement");
});

test("collisions : un pas bloqué = attente sur place ; le robot rejoué ne pousse pas le robot contrôlé, qui ne le pousse pas non plus", () => {
  const { level, state } = recorded(rep(60, RIGHT));          // X va de 100 à 310 px, le robot imprimé attend en 400
  const X = bot(state, -1), me = state.robot;
  play(level, state, rep(30, LEFT));                           // le robot contrôlé vient se placer sur le trajet (x ~ 295)
  const myX = me.x;
  let blocked = 0;
  for (let t = 0; t < 200; t++) {
    const ev = play(level, state, [0]);
    if (ev.some((e) => e.type === "loopBlocked")) blocked++;
    assert.ok(X.x + X.w <= me.x, `tick ${t} : il ne traverse pas le robot contrôlé`);
    assert.equal(me.x, myX, "le robot contrôlé n'est pas poussé");
  }
  assert.ok(blocked > 0, "le pas bloqué a été signalé");
  const xBefore = X.x;
  play(level, state, rep(20, LEFT));                           // on pousse contre lui : il ne bouge pas (sauf son propre trajet, à l'arrêt ici)
  assert.equal(X.x, xBefore, "non poussé");
  play(level, state, rep(60, RIGHT));                          // on libère le passage : il reprend
  const before = X.x; play(level, state, rep(40, 0));
  assert.notEqual(X.x, before, "il reprend son trajet quand c'est libre");
});

test("collisions : une carcasse sur le trajet n'est pas poussée, le robot rejoué attend", () => {
  const squad = [{ chassis: "RUNNER", x: 100, y: 600 }, { chassis: "RUNNER", x: 300, y: 600 }];
  const level = room(squad), state = createGame(level, []);
  play(level, state, [SWAP, 0, REC, ...rep(40, RIGHT), REC, 0]);          // X enregistre de 100 à ~240 px
  play(level, state, [SWAP, 0, SUICIDE, 0]);                               // on prend Z (x = 300) et il s'autodétruit : carcasse
  const c = state.carcasses[0], cx = c.x, X = bot(state, -1);
  assert.ok(c, "une carcasse sur le passage");
  for (let t = 0; t < 200; t++) { play(level, state, [0]); assert.ok(X.x + X.w <= c.x, "il ne traverse pas la carcasse"); }
  assert.equal(c.x, cx, "la carcasse n'est pas poussée");
});

test("un robot rejoué n'est jamais porté ; il peut porter (passager) et être écrasé (mort normale : carcasse, compteur)", () => {
  // n'est pas porté : X rejoué (trajet immobile) posé sur Y qui marche
  const level = room([{ chassis: "RUNNER", x: 400, y: 560 }]), state = createGame(level, []);
  const X = bot(state, -1);
  play(level, state, rep(5, 0));
  X.loop = { p: [X.x, X.y, X.x, X.y], i: 1, d: -1, w: 0 };
  const x0 = X.x; play(level, state, rep(10, RIGHT));
  assert.equal(X.x, x0, "il reste sur son rail, il ne suit pas son support");
  // écrasé : un BLINDÉ et un COUREUR empilés sur un COUREUR rejoué (charge 7 >= 3 + 2)
  const l2 = room([{ chassis: "RUNNER", x: 100, y: 600 }, { chassis: "SHIELD", x: 100, y: 552 }, { chassis: "RUNNER", x: 100, y: 504 }]);
  const s2 = createGame(l2, []); play(l2, s2, rep(3, 0));
  const B = bot(s2, -1); B.loop = { p: [B.x, B.y, B.x, B.y], i: 1, d: -1, w: 0 };
  const ev = play(l2, s2, rep(40, 0));
  const d = ev.find((e) => e.type === "robotDied");
  assert.ok(d && d.cause === "CRUSH" && d.carcassId !== null, "écrasé, avec une carcasse");
  assert.ok(!bot(s2, -1), "il n'est plus vivant");
  assert.equal(s2.deaths, 1, "mort comptée");
});

test("SWAP seul SAUTE les robots rejoués ; la sélection directe d'un robot rejoué ARRÊTE sa boucle", () => {
  const squad = [{ chassis: "RUNNER", x: 100, y: 600 }, { chassis: "RUNNER", x: 250, y: 600 }];
  const { level, state } = recorded(rep(34, RIGHT), squad);
  assert.equal(state.robot.id, -2, "après la boucle de X, la main passe au suivant non rejoué (Z)");
  play(level, state, [SWAP, 0]); assert.equal(state.robot.id, 1, "E : Z -> robot imprimé");
  play(level, state, [SWAP, 0]); assert.equal(state.robot.id, -2, "E : robot imprimé -> Z (X est sauté)");
  play(level, state, [SWAP, 0]); assert.equal(state.robot.id, 1);
  const ev = play(level, state, [SWAP | selectBit(1), 0]);                // 2e de la colonne (ordre 1, -1, -2) : X
  const X = state.robot;
  assert.equal(X.id, -1, "sélection directe : X");
  assert.ok(!X.loop, "sa boucle est arrêtée");
  assert.ok(ev.some((e) => e.type === "loopStopped"));
  const x0 = X.x; play(level, state, rep(10, LEFT));
  assert.ok(X.x < x0, "il obéit au joueur");
  play(level, state, rep(30, 0)); const x1 = X.x; play(level, state, rep(30, 0));
  assert.equal(X.x, x1, "plus aucun rejeu");
});

test("mort du joueur : d'abord un robot NON rejoué ; s'il n'y a que des robots rejoués, on en prend un et sa boucle s'arrête", () => {
  const squad = [{ chassis: "RUNNER", x: 100, y: 600 }, { chassis: "RUNNER", x: 250, y: 600 }];
  const { level, state } = recorded(rep(34, RIGHT), squad);
  play(level, state, [SWAP, 0]);                                          // on contrôle le robot imprimé (1) ; X rejoué, Z libre
  play(level, state, [SUICIDE, 0]);
  assert.equal(state.robot.id, -2, "Z (non rejoué) prend la main");
  assert.ok(bot(state, -1).loop, "X continue sa boucle");
  const ev = play(level, state, [SUICIDE, 0]);                            // Z meurt : il ne reste que X, rejoué
  assert.equal(state.robot.id, -1, "X prend la main");
  assert.ok(!state.robot.loop && ev.some((e) => e.type === "loopStopped"), "sa boucle s'arrête");
});

test("un robot rejoué dans la porte fait gagner", () => {
  const level = room([{ chassis: "RUNNER", x: 100, y: 600 }], { exit: { x: 200, y: 560, w: 40, h: 80 } }), state = createGame(level, []);
  const X = bot(state, -1), pts = [];
  for (let x = X.x; x <= 208 * 16; x += 56) pts.push(x, X.y);
  X.loop = { p: pts, i: 0, d: 1, w: 0 };
  const ev = play(level, state, rep(40, 0));
  assert.equal(state.phase, "WON");
  assert.ok(ev.some((e) => e.type === "levelWon"));
});

test("REC refusé sans autre robot libre ; annulé si trop court, si l'on change de robot ou s'il meurt ; durée maximale = départ automatique", () => {
  const one = room([{ chassis: "RUNNER", x: 100, y: 600 }]);
  // seul robot libre : X rejoué, puis REC sur le robot imprimé = refusé
  const s = createGame(one, []); play(one, s, [SWAP, 0, REC, ...rep(34, RIGHT), REC, 0]);
  const ev = play(one, s, [REC, 0]);
  assert.ok(ev.some((e) => e.type === "recDenied") && !s.rec, "personne à qui laisser la main : refusé");
  // trop court
  const s2 = createGame(one, []); const e2 = play(one, s2, [REC, ...rep(10, RIGHT), REC, 0]);
  assert.ok(e2.some((e) => e.type === "recCanceled" && e.reason === "SHORT") && !bot(s2, 1).loop, "moins de 0,5 s : annulé");
  // changement de robot pendant l'enregistrement
  const s3 = createGame(one, []); const e3 = play(one, s3, [REC, ...rep(10, RIGHT), SWAP, 0]);
  assert.ok(e3.some((e) => e.type === "recCanceled" && e.reason === "SWITCH") && !s3.rec);
  // mort pendant l'enregistrement
  const s4 = createGame(one, []); const e4 = play(one, s4, [REC, ...rep(5, RIGHT), SUICIDE, 0]);
  assert.ok(e4.some((e) => e.type === "recCanceled" && e.reason === "DEATH") && !s4.rec);
  // durée maximale réglable : 40 ticks, la boucle part toute seule
  const l5 = room([{ chassis: "RUNNER", x: 100, y: 600 }], { loops: { maxTicks: 40 } }), s5 = createGame(l5, []);
  const e5 = play(l5, s5, [REC, ...rep(45, LEFT)]);
  assert.ok(e5.some((e) => e.type === "loopStarted" && e.ticks === 40), "départ automatique à 40 ticks");
  assert.equal(s5.robot.id, -1, "la main passe à X");
});

test("stations : REC gratuit (réserve inchangée) et la station du robot rejoué reste occupée", () => {
  const lj = { ...raw("essai-station-02"), loops: {} };
  const level = buildLevel(lj), state = createGame(level, []);
  play(level, state, rep(5, 0));
  const budget = JSON.stringify(state.budget), me = state.robot.id, st = state.stations.findIndex((s) => s.robot === me);
  play(level, state, [REC, ...rep(40, 0), REC, 0]);
  const X = bot(state, me);
  assert.ok(X.loop, "rejoué");
  assert.equal(JSON.stringify(state.budget), budget, "aucune unité de réserve");
  assert.equal(state.stations[st].robot, me, "station toujours occupée par lui");
});

test("déterminisme : même partie, même état ; un clone en pleine boucle continue à l'identique", () => {
  const seq = [SWAP, 0, REC, ...rep(20, RIGHT), ...rep(18, RIGHT | JUMP), ...rep(10, LEFT), REC, ...rep(150, 0)];
  const run = () => { const l = room([{ chassis: "RUNNER", x: 100, y: 600 }]), s = createGame(l, []); play(l, s, seq); return { l, s }; };
  const a = run(), b = run();
  assert.equal(hashState(a.s), hashState(b.s));
  const c = cloneState(a.s);
  play(a.l, a.s, rep(77, 0)); play(a.l, c, rep(77, 0));
  assert.equal(hashState(c), hashState(a.s));
});

test("UN SEUL robot avec boucles (22/12/2026) : REC est refusé (recDenied), rien ne casse, le robot reste jouable ; même partie, même état", () => {
  const solo = () => buildLevel({ id: "solo", width: 640, seed: 1, loops: {}, entry: { x: 100, y: 600 }, exit: { x: 580, y: 100, w: 40, h: 80 },
    terrain: [{ x: 0, y: 0, w: 20, h: 720 }, { x: 620, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 600, h: 80 }] });
  const seq = [REC, 0, ...rep(40, RIGHT), REC, REC | RIGHT, ...rep(20, RIGHT)];
  const lv = solo(), s = createGame(lv, []), ev = play(lv, s, seq);
  assert.ok(ev.filter((e) => e.type === "recDenied").length >= 2, "chaque REC est refusé");
  assert.equal(ev.some((e) => e.type === "recStarted" || e.type === "loopStarted"), false);
  assert.equal(s.rec, undefined);
  assert.ok(s.robot.x > 100 * 16 + 40 * 16, "le robot a avancé (toujours jouable)");
  const lv2 = solo(), s2 = createGame(lv2, []); play(lv2, s2, seq);
  assert.equal(hashState(s2), hashState(s), "déterministe");
});
