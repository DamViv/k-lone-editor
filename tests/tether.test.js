// FIL V1 (moteur, docs/ETUDE-FIL.md) : une mesure de l'étude = au moins un test.
// Les niveaux de ce fichier sont construits EN MÉMOIRE (aucun fichier de niveau n'est lu ni modifié).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { cloneState, hashState } from "../src/core/state.js";
import { unrle } from "../src/core/replay.js";
import { ropeView } from "../src/render/tether.js";
import { isqrt, ropeLength, ropePath, ropeRoute, reachMap, advanceWrap, segBlocked } from "../src/core/tether.js";

const { LEFT, RIGHT, JUMP, SWAP, SUICIDE } = INPUT;
const rep = (n, m) => Array(n).fill(m);
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }];
const PLATFORM = { x: 20, y: 400, w: 300, h: 240 };

/** Salle de 1280 px à stations ; `len` = longueur du fil en px (absent : niveau SANS fil). */
function json({ len, stations, terrain = [], budget = 2 } = {}) {
  return {
    id: "fil-test", width: 1280, seed: 1, maxCarcasses: 3,
    stations: stations || [{ id: "A", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: budget },
    exit: { x: 1200, y: 100, w: 40, h: 80 }, terrain: [...WALLS, ...terrain],
    traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
    ...(len ? { tether: { length: len } } : {}),
  };
}
/** Joue `seq` ; journal par tick du robot contrôlé (px) et événements. */
function run(opts, seq, watch = (s) => s.robot) {
  const level = buildLevel(json(opts)), state = createGame(level, []), log = [], ev = [];
  for (const m of seq) {
    stepGame(state, level, m, ev);
    const r = watch(state);
    log.push(r ? { x: r.x / 16, y: r.y / 16, g: r.onGround, hung: !!r.hung, L: ropeLength(state, level, r) } : null);
  }
  return { level, state, log, ev };
}
const bot = (s, id) => [s.robot, ...s.others].find((r) => r && r.id === id);
const moves = (a) => a.reduce((n, e, i) => n + (i > 0 && (e.x !== a[i - 1].x || e.y !== a[i - 1].y) ? 1 : 0), 0);
const fmt = (v) => v.toFixed(2);

test("racine carrée entière exacte sans Math.sqrt (plancher), jusqu'aux distances d'un monde de 2000 px", () => {
  for (const n of [0, 1, 2, 3, 4, 15, 16, 17, 99, 100, 101, 4800 * 4800, 4800 * 4800 - 1, 32000 * 32000 * 2 + 12345]) {
    const r = isqrt(n);
    assert.ok(r * r <= n && (r + 1) * (r + 1) > n, `isqrt(${n}) = ${r}`);
  }
});

test("chargement : tether {length} en px (40 à 2000), exige des stations ; refuse la gravité programmée ; permet portails et boucles ; absent = aucun champ", () => {
  const lv = buildLevel(json({ len: 150 }));
  assert.equal(lv.tether.length, 150 * 16);
  assert.ok(Array.isArray(lv.tether.corners) && Array.isArray(lv.tether.vis), "coins et graphe calculés au chargement");
  assert.equal(buildLevel(json()).tether, undefined, "sans tether : aucun champ");
  const bad = (o, re) => assert.throws(() => buildLevel(o), re);
  for (const length of [39, 2001, 150.5, "150"]) bad({ ...json(), tether: { length } }, /tether/);
  assert.doesNotThrow(() => buildLevel({ ...json({ len: 150 }), loops: { maxTicks: 180 } }), "boucles permises (22/12/2026)");
  bad({ ...json({ len: 150 }), gravityEvents: [{ tick: 10, gravity: -1 }] }, /gravité/);
  bad({ id: "x", width: 640, entry: { x: 100, y: 600 }, exit: { x: 500, y: 560, w: 40, h: 80 }, terrain: WALLS, tether: { length: 150 } }, /stations/);
  // portails permis depuis le 22/12/2026 (relais du fil, tests/tether-portal.test.js)
  assert.doesNotThrow(() => buildLevel({ ...json({ len: 150 }), traps: [{ id: "a", type: "PORTAL", rect: { x: 300, y: 632, w: 44, h: 8 }, params: { pair: "b" } }, { id: "b", type: "PORTAL", rect: { x: 900, y: 632, w: 44, h: 8 }, params: {} }] }));
});

test("niveau SANS fil : le robot court librement sur 1000 px, aucun champ hung ; un fil jamais tendu donne le MÊME hash à chaque tick", () => {
  const free = run({}, rep(320, RIGHT));
  assert.ok(free.log.at(-1).x > 1100, `sans fil, le robot n'est pas limité (x final ${free.log.at(-1).x})`);
  assert.ok(!JSON.stringify(free.state).includes("hung"), "aucun champ hung");
  // fil de 300 px, partie qui reste sous 80 % (course, saut, retour) : retirer le fil redonne exactement les mêmes états
  const seq = [...rep(30, RIGHT), ...rep(20, RIGHT | JUMP), ...rep(30, 0), ...rep(40, LEFT), ...rep(10, JUMP), ...rep(20, 0)];
  const a = buildLevel(json({ len: 300 })), b = buildLevel(json()), sa = createGame(a, []), sb = createGame(b, []);
  for (const m of seq) {
    stepGame(sa, a, m, []); stepGame(sb, b, m, []);
    assert.ok(ropeLength(sa, a, sa.robot) * 100 < a.tether.length * 80, "la partie reste sous 80 % (début du ralenti)");
    assert.equal(hashState(sa), hashState(sb));
  }
});

test("au sol : ralentissement entre 80 % et 100 % (plancher 1/4 atteint vers 95 %), puis blocage EXACTEMENT à Lmax (300 px)", () => {
  // 80 % depuis le 16/12/2026 (95 % avant : ralenti imperceptible sur téléphone) ; pas mesurés dans le vrai moteur
  const { log, level } = run({ len: 300 }, rep(150, RIGHT));
  const i = log.findIndex((e) => e.L * 100 >= level.tether.length * 80), end = log.findIndex((e) => e.L === 300 * 16);
  assert.deepEqual([i, end], [68, 109], "entrée dans la zone au tick 68, au bout au tick 109 (41 ticks de ralenti)");
  const steps = log.slice(i, i + 9).map((e, k, a) => (k ? fmt(e.x - a[k - 1].x) : "")).slice(1);
  assert.deepEqual(steps, ["3.38", "3.19", "3.00", "2.81", "2.69", "2.50", "2.38", "2.19"], "le pas décroît dès 80 %");
  assert.equal(fmt(log[end - 1].x - log[end - 2].x), "0.88", "plancher 1/4 (0,875 px) avant le bout");
  assert.equal(log.at(-1).L, 300 * 16, "le robot atteint exactement la limite (sans plancher : 299,8 px)");
  assert.ok(log.at(-1).g && !log.at(-1).hung);
});

test("saut au bout du fil : arrêt net axe par axe, la gravité ramène au sol, aucune oscillation (hauteurs mesurées de 80 à 100 %)", () => {
  const want = { 80: [87.6, 26, 1], 90: [52.8, 17, 1], 95: [28.7, 11, 1], 98: [10.6, 6, 1], 100: [6.1, 4, 0] };
  const walk = run({ len: 300 }, rep(200, RIGHT)).log;
  for (const pct of [80, 90, 95, 98, 100]) {
    const pre = walk.findIndex((e) => e.L >= 3 * pct * 16 - 1);
    const { log } = run({ len: 300 }, [...rep(pre + 1, RIGHT), ...rep(25, RIGHT | JUMP), ...rep(60, RIGHT)]);
    const seg = log.slice(pre + 1), top = Math.min(...seg.map((e) => e.y)), land = seg.findIndex((e, i) => i > 1 && e.g);
    let flips = 0;
    for (let i = 2; i < seg.length; i++) { const a = seg[i - 1].y - seg[i - 2].y, b = seg[i].y - seg[i - 1].y; if (a * b < 0) flips++; }
    assert.deepEqual([+(600 - top).toFixed(1), land, flips], want[pct], `saut depuis ${pct} %`);
    assert.ok(seg.every((e) => !e.hung && e.L <= 300 * 16), `${pct} % : jamais suspendu, jamais au-delà de Lmax`);
  }
});

test("chute depuis une station en hauteur : retenu (V1 : même instant, même point), BALANCEMENT (V2b) jusqu'au bord, puis SUSPENDU, figé 200 ticks malgré droite / saut / gauche", () => {
  const stations = [{ id: "A", x: 100, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }];
  // [fil, tick et hauteur où le fil retient (V1 : le robot y était figé), tick et hauteur du repos (V2b), ticks d'arc]
  for (const [len, t0, y0, tick, y, arc] of [[260, 73, 403.3125, 98, 429.6875, 25], [300, 76, 450.25, 106, 470.3125, 30], [380, 82, 531.75, 121, 550.6875, 39]]) {
    const seq = [...rep(120, RIGHT), ...rep(70, RIGHT | JUMP), ...rep(70, JUMP), ...rep(70, LEFT)];
    const r = run({ len, stations, terrain: [PLATFORM] }, seq);
    const sw = r.ev.filter((e) => e.type === "robotSwing"), hung = r.ev.filter((e) => e.type === "robotHung");
    assert.equal(sw.length, 1, `fil ${len} : un seul balancement`);
    assert.deepEqual([sw[0].tick, sw[0].y / 16], [t0, y0], `fil ${len} : retenu au même instant et au même point que V1`);
    assert.equal(hung.length, 1, `fil ${len} : un seul événement`);
    assert.deepEqual([hung[0].tick, hung[0].x / 16, hung[0].y / 16, hung[0].swingTicks], [tick, 320, y, arc], `fil ${len} : repos mesuré, contre le bord de la plateforme`);
    // les touches sont SANS EFFET pendant le balancement : même trajectoire sans aucune touche après la prise du fil
    const quiet = run({ len, stations, terrain: [PLATFORM] }, seq.map((m, i) => (i >= t0 ? 0 : m)));
    assert.deepEqual(quiet.log, r.log, `fil ${len} : touches ignorées pendant le balancement et une fois figé`);
    const after = r.log.slice(tick, tick + 200);
    assert.equal(moves(after), 0, `fil ${len} : aucun mouvement en 200 ticks`);
    assert.ok(r.state.robot.hung === true && r.state.robot.vx === 0 && r.state.robot.vy === 0 && !r.state.robot.onGround);
    assert.equal(r.state.robot.alive, true, "toujours vivant : la partie n'est pas perdue d'elle-même");
  }
});

test("robot SUSPENDU qui porte un passager : le passager reste porté (fil appliqué AVANT le portage) ; SWAP le reprend ; ⏻ coûte un corps, sa carcasse reste RETENUE et le passager reste dessus", () => {
  // P (passager, station sur une étagère) se laisse tomber sur C (porteur) ; on reprend C, qui quitte le bord de la plateforme.
  const stations = [{ id: "P", x: 220, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "C", x: 120, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }];
  const opts = { len: 300, stations, terrain: [PLATFORM, { x: 200, y: 300, w: 80, h: 20 }] };
  const level = buildLevel(json(opts)), s = createGame(level, []), ev = [];
  const play = (seq) => { for (const m of seq) stepGame(s, level, m, ev); };
  play([...rep(26, LEFT), ...rep(40, 0)]);
  const p = s.robot, c = s.others[0];
  assert.equal(p.y + p.h, c.y, "le passager est posé sur le porteur");
  play([SWAP, 0, ...rep(120, RIGHT)]);
  assert.equal(s.robot.id, c.id);
  const h = ev.find((e) => e.type === "robotHung");
  assert.ok(h && h.id === c.id, "le porteur est suspendu");
  const pos = () => [p.x, p.y, c.x, c.y].join();
  const ref = pos();
  play(rep(200, RIGHT | JUMP));
  assert.equal(pos(), ref, "porteur ET passager immobiles 200 ticks");
  assert.deepEqual([h.tick, c.x / 16, c.y / 16, h.swingTicks], [174, 320, 490.375, 33], "V2b : repos mesuré (retenu au tick 141, balancement de 33 ticks)");
  assert.equal(p.y + p.h, c.y, "le passager est toujours porté");
  // SWAP : le passager, puis à nouveau le robot suspendu (il faut pouvoir le reprendre pour ⏻)
  play([SWAP, 0]);
  assert.equal(s.robot.id, p.id);
  play([SWAP, 0]);
  assert.equal(s.robot.id, c.id, "SWAP choisit le robot suspendu");
  const deaths = s.deaths;
  play([SUICIDE, ...rep(80, 0)]);
  assert.equal(s.deaths, deaths + 1, "⏻ coûte un corps");
  assert.equal(s.stations[1].robot, null, "sa station est libérée");
  assert.equal(s.carcasses.length, 1);
  // CARCASSE RETENUE (17/12/2026) : le porteur était figé au bout de son fil : sa carcasse RESTE là, avec son fil et ses coins
  const k = s.carcasses[0];
  assert.deepEqual([k.x / 16, k.y / 16, k.tie, k.hung, k.wrap, k.swing, k.vx], [320, 490.375, 1, true, [[6, 1]], undefined, undefined], "carcasse figée au bout du fil de C");
  assert.equal(ropeRoute(s, level, k).len, 300 * 16, "son fil : 300 px, tendu");
  // le passager reste posé sur elle : il n'est pas lâché, il n'est pas suspendu ; c'est le robot contrôlé
  assert.deepEqual([p.y + p.h, !!p.hung, !!p.swing, s.robot.id], [k.y, false, false, p.id], "le passager se tient sur la carcasse retenue");
  assert.equal(ev.filter((e) => e.type === "robotHung" && e.id === p.id).length, 0, "le passager n'est plus lâché (avant le 17/12/2026 : suspendu à y 477,4375)");
  // V2a : le passager a quitté l'étagère par la GAUCHE puis a été PORTÉ dessous vers la droite : son fil fait le tour par les deux
  // coins de gauche de l'étagère, puis le bord de la plateforme (V1 le faisait sauter à droite de l'étagère)
  const corners = ropeRoute(s, level, p).path.slice(1, -1).map((c) => [c.x / 16, c.y / 16]);
  assert.deepEqual(corners, [[200, 300], [200, 320], [320, 400]], "fil du passager : coins enroulés pendant le portage");
});

test("écrasement : un robot suspendu reste un support ; une charge >= poids + 2 l'écrase (mort CRUSH)", () => {
  // V2b : l'ASPIRATEUR se balance jusqu'au bord de la plateforme (x 320) ; l'étagère du COUREUR finit au-dessus de lui (x 326)
  const stations = [{ id: "C", x: 100, y: 360, bodies: ["VACUUM"], pre: "VACUUM" }, { id: "P", x: 290, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }];
  const r = run({ len: 300, stations, terrain: [PLATFORM, { x: 286, y: 300, w: 40, h: 20 }] }, [...rep(120, RIGHT), SWAP, 0, ...rep(11, RIGHT), ...rep(80, 0)]);
  const h = r.ev.find((e) => e.type === "robotHung"), d = r.ev.find((e) => e.type === "robotDied");
  assert.ok(h && h.tick === 116 && h.x === 320 * 16, "l'ASPIRATEUR est suspendu au tick 116 (retenu au tick 87, puis balancement)");
  assert.equal(d && d.tick, 182, "écrasé au tick 182");
  assert.ok(d && d.cause === "CRUSH" && d.tick > h.tick, "puis écrasé par le COUREUR tombé sur lui");
});

test("poussée : un robot en veille n'est pas poussé au-delà de son fil (arrêt net, comme contre un mur)", () => {
  // le COUREUR (station à droite) saute par-dessus le BLINDÉ, puis le BLINDÉ le pousse vers la gauche
  const stations = [{ id: "B", x: 600, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "A", x: 520, y: 600, bodies: ["SHIELD"], pre: "SHIELD" }];
  const level = buildLevel(json({ len: 300, stations })), s = createGame(level, []);
  for (const m of [...rep(4, LEFT), ...rep(30, LEFT | JUMP), ...rep(20, LEFT), ...rep(20, 0), SWAP, 0, ...rep(200, LEFT)]) stepGame(s, level, m, []);
  assert.equal(s.robot.chassis, "SHIELD");
  const runner = s.others[0], L = ropeLength(s, level, runner);
  assert.equal(L, 300 * 16, "le COUREUR poussé s'arrête exactement au bout de son fil");
  assert.equal(s.robot.x, runner.x + runner.w, "le BLINDÉ est bloqué contre lui");
  assert.ok(ropeLength(s, level, s.robot) < 300 * 16, "le BLINDÉ n'est pas au bout de son propre fil");
});

test("fil récupéré : il contourne un coin puis le libère ; même position = même longueur, aucun coin retenu au retour", () => {
  const stations = [{ id: "A", x: 60, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }];
  const block = { x: 200, y: 560, w: 40, h: 80 };          // bloc au sol : on saute par-dessus, le fil s'y enroule
  const { level, state, log } = run({ len: 2000, stations, terrain: [block] }, [...rep(25, RIGHT), ...rep(30, RIGHT | JUMP), ...rep(40, RIGHT), ...rep(40, 0)]);
  const far = ropePath(level, { x: (60 + 12) * 16, y: 620 * 16 }, { x: state.robot.x + state.robot.w / 2, y: state.robot.y + state.robot.h / 2 });
  assert.ok(far.path.length >= 3, "derrière le bloc, le fil passe par un coin");
  const back = run({ len: 2000, stations, terrain: [block] }, [...rep(25, RIGHT), ...rep(30, RIGHT | JUMP), ...rep(40, RIGHT), ...rep(40, 0), ...rep(40, LEFT), ...rep(30, LEFT | JUMP), ...rep(120, LEFT)]);
  // retour jusqu'au mur de gauche : même position (x 20) qu'un robot qui n'est jamais parti, même longueur
  const home = run({ len: 2000, stations, terrain: [block] }, rep(40, LEFT)).log.at(-1), end = back.log.at(-1);
  assert.deepEqual([end.x, end.y, end.g], [home.x, home.y, true], "revenu au même endroit");
  assert.equal(end.L, home.L, "même position, même longueur : le fil est récupéré, le coin libéré");
  const extra = (r) => Object.keys(r).filter((k) => !["id", "chassis", "x", "y", "w", "h", "vx", "vy", "onGround", "coyoteTicks", "jumpBufferTicks", "prevJump", "facing", "alive"].includes(k));
  assert.deepEqual(extra(state.robot), ["wrap"], "derrière le bloc : seul champ de route, les coins enroulés (V2a)");
  assert.deepEqual(extra(back.state.robot), [], "revenu : plus aucun coin retenu, le champ disparaît");
});

// ---- V2a : mémoire des coins enroulés -------------------------------------------------------------------------------------
const FLOAT = { x: 150, y: 560, w: 40, h: 30 };                   // bloc SUSPENDU : on passe dessous (50 px), on monte dessus
const ST60 = [{ id: "A", x: 60, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }];
const seqOf = (a) => a.flatMap(([n, m]) => rep(n, m));
// dessous vers la droite, saut sur le bloc par la droite, traversée vers la gauche, descente à gauche, retour vers la station
const LOOP = seqOf([[40, RIGHT], [12, JUMP], [8, JUMP | LEFT], [10, LEFT], [30, LEFT], [10, 0]]);
// puis le chemin INVERSE : saut sur le bloc par la gauche, descente à droite, retour par-dessous
const UNLOOP = seqOf([[20, RIGHT], [12, JUMP], [8, JUMP | RIGHT], [10, RIGHT], [30, RIGHT], [10, 0], [60, LEFT]]);
/** Nombre de (tick, robot) où un tronçon du fil réel traverse le décor fixe. */
function crossings(opts, seq) {
  const level = buildLevel(json(opts)), s = createGame(level, []);
  let n = 0;
  for (const m of seq) {
    stepGame(s, level, m, []);
    for (const b of [s.robot, ...s.others]) {
      const r = b && ropeRoute(s, level, b);
      if (r) for (let k = 1; k < r.path.length; k++) if (segBlocked(level.tether.rects, r.path[k - 1], r.path[k])) n++;
    }
  }
  return n;
}

test("V2a : passer SOUS un bloc puis revenir PAR-DESSUS enroule le fil autour du bloc (3 coins, plus long que le plus court chemin)", () => {
  const opts = { len: 2000, stations: ST60, terrain: [FLOAT] };
  const r = run(opts, LOOP), end = r.log.at(-1), b = r.state.robot;
  const corners = ropeRoute(r.state, r.level, b).path.slice(1, -1).map((c) => [c.x / 16, c.y / 16]);
  assert.deepEqual(corners, [[190, 590], [190, 560], [150, 560]], "bas-droit, haut-droit, haut-gauche : le fil fait le tour du bloc");
  const A = ropeRoute(r.state, r.level, b).path[0], P = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  assert.deepEqual([end.x, end.y, end.g], [32, 600, true], "revenu à côté de sa station");
  assert.equal(fmt(end.L / 16), "313.50", "fil enroulé : 313,5 px");
  assert.equal(fmt(ropePath(r.level, A, P).len / 16), "28.00", "le plus court chemin (V1) serait de 28 px");
  assert.equal(crossings(opts, LOOP), 0, "aucun tick où le fil traverse le bloc");
  const drawn = ropeView(r.state, r.level, b).pts.slice(1, -1).map((c) => [c.x, c.y]);
  assert.deepEqual(drawn, corners, "le DESSIN suit le fil réel : bobine → les 3 coins enroulés → robot");
});

test("V2a : le chemin INVERSE déroule le fil coin par coin (dernier enroulé, premier libéré), puis plus aucun champ", () => {
  const opts = { len: 2000, stations: ST60, terrain: [FLOAT] }, level = buildLevel(json(opts)), s = createGame(level, []), seen = [];
  for (const m of [...LOOP, ...UNLOOP]) { stepGame(s, level, m, []); const n = (s.robot.wrap || []).length; if (seen.at(-1) !== n) seen.push(n); }
  assert.deepEqual(seen, [0, 1, 2, 3, 2, 1, 0], "enroulé 1, 2, 3 coins puis déroulé 2, 1, 0");
  assert.equal(s.robot.wrap, undefined);
  assert.equal(ropeLength(s, level, s.robot), 0, "revenu sur sa station : fil nul");
  assert.equal(crossings(opts, [...LOOP, ...UNLOOP]), 0);
});

test("V2a : le fil ENROULÉ arrête le robot (au bout exact) là où le plus court chemin l'aurait laissé passer", () => {
  const opts = { len: 280, stations: ST60, terrain: [FLOAT] };
  const r = run(opts, LOOP), end = r.log.at(-1), b = r.state.robot;
  assert.equal(end.L, 280 * 16, "au bout exact de son fil");
  assert.ok(end.x > 32 + 10, "bloqué avant sa station");
  const A = ropeRoute(r.state, r.level, b).path[0];
  assert.ok(ropePath(r.level, A, { x: b.x + b.w / 2, y: b.y + b.h / 2 }).len < 280 * 16 / 2, "V1 l'aurait cru à moins de la moitié de son fil");
});

test("V2a (fonction pure) : coins ALIGNÉS avec le fil : tous enroulés, du plus proche au plus loin ; déroulés ensemble", () => {
  const level = buildLevel(json({ len: 2000, terrain: [{ x: 100, y: 300, w: 20, h: 40 }, { x: 200, y: 300, w: 20, h: 40 }] }));
  const P = (x, y) => ({ x: x * 16, y: y * 16 }), A = P(40, 300), at = (w) => w.map(([i]) => [level.tether.corners[i].x / 16, level.tether.corners[i].y / 16]);
  const w = advanceWrap(level, A, [], P(300, 295), P(300, 305));
  assert.deepEqual(at(w), [[100, 300], [120, 300], [200, 300], [220, 300]], "posé sur le dessus des deux blocs, dans l'ordre");
  assert.deepEqual(advanceWrap(level, A, w, P(300, 305), P(300, 305)), w, "sans mouvement : inchangé");
  assert.deepEqual(advanceWrap(level, A, w, P(300, 305), P(300, 295)), [], "remonté au-dessus de la ligne : tout déroulé");
  assert.deepEqual(advanceWrap(level, A, w, P(300, 305), P(300, 300)), w, "exactement aligné : ni enroulé ni déroulé (pas de va-et-vient)");
});

test("V2a : niveau à fil où le fil ne touche aucun coin (essai-fil-01) : jamais de champ wrap, longueur = plus court chemin à chaque tick", () => {
  const lj = JSON.parse(fs.readFileSync(new URL("../levels/essai-fil-01.json", import.meta.url), "utf8")), level = buildLevel(lj);
  const s = createGame(level, []);
  for (const m of unrle(level.meta.declaredSolution)) {
    stepGame(s, level, m, []);
    for (const b of [s.robot, ...s.others]) {
      if (!b) continue;
      assert.equal(b.wrap, undefined);
      const r = ropeRoute(s, level, b);
      if (r) assert.equal(r.len, ropePath(level, r.path[0], r.path.at(-1)).len);
    }
  }
  assert.equal(s.phase, "WON");
});

test("carte de portée : calculée sans état, cohérente avec la longueur du fil", () => {
  const level = buildLevel(json({ len: 150, stations: [{ id: "A", x: 60, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }] }));
  const m = reachMap(level, 0, { x: 0, y: 360, w: 640, h: 360 });
  assert.equal(m.cols * m.rows, 40 * 22);
  const cell = (x, y) => m.reach[Math.floor((y - m.y0) / m.step) * m.cols + Math.floor((x - m.x0) / m.step)];
  assert.equal(cell(72 + 136, 620), 1, "à 136 px de la station : à portée");
  assert.equal(cell(72 + 168, 620), 0, "à 168 px : hors de portée");
  assert.equal(cell(10, 620), 0, "dans un mur : jamais");
});

test("déterminisme : même partie, même état ; un clone pris EN PLEIN BALANCEMENT continue à l'identique", () => {
  const stations = [{ id: "A", x: 100, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 500, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }];
  const seq = [...rep(120, RIGHT), SWAP, 0, ...rep(40, LEFT), SWAP, 0, ...rep(10, RIGHT), SUICIDE, ...rep(20, 0)];
  const a = run({ len: 300, stations, terrain: [PLATFORM] }, seq), b = run({ len: 300, stations, terrain: [PLATFORM] }, seq);
  assert.equal(hashState(a.state), hashState(b.state));
  const level = buildLevel(json({ len: 300, stations, terrain: [PLATFORM] })), s = createGame(level, []);
  for (const m of seq.slice(0, 90)) stepGame(s, level, m, []);
  assert.ok(s.robot.swing && !s.robot.hung, "V2b : EN PLEIN balancement au tick 90 (retenu au tick 76, figé au tick 106)");
  const c = cloneState(s);
  for (const m of seq.slice(90)) { stepGame(s, level, m, []); stepGame(c, level, m, []); }
  assert.equal(hashState(c), hashState(s));
  assert.equal(hashState(s), hashState(a.state));
});
