import test from "node:test";
import assert from "node:assert/strict";
import { px } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, restartLevel, destroyCarcass } from "../src/core/game.js";
import { laserBeam, laserMode } from "../src/core/traps.js";
import { navKey } from "../src/core/nav.js";
import { REPRINT_TICKS } from "../src/core/constants.js";

const { LEFT, RIGHT, JUMP, SUICIDE } = INPUT;
const base = {
  id: "t", width: 1280, entry: { x: 100, y: 640 }, exit: { x: 1200, y: 100, w: 20, h: 20 },
  terrain: [{ x: 0, y: 680, w: 1280, h: 40 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 0, y: 0, w: 1280, h: 100 }],
};
const mk = (extra = {}) => buildLevel({ ...base, ...extra, terrain: [...base.terrain, ...(extra.terrain || [])] });
function setup(extra) {
  const level = mk(extra);
  const events = [];
  return { level, events, state: createGame(level, events) };
}
const step = (c, i = 0) => stepGame(c.state, c.level, i, c.events);
const run = (c, n, i = 0) => { for (let k = 0; k < n; k++) step(c, i); };
const ev = (c, t) => c.events.filter((e) => e.type === t);
const place = (c, x, y) => { c.state.robot.x = px(x); c.state.robot.y = px(y); };
let nid = 3000;
const carcass = (c, x, y) => {
  const k = { id: nid++, chassis: "RUNNER", x: px(x), y: px(y), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  c.state.carcasses.push(k); return k;
};
const beam = (c, i = 0) => laserBeam(c.level, c.state, i);
const H = (r) => ({ x: r.x / 16, y: r.y / 16, w: r.w / 16, h: r.h / 16 });

// ===================== FAISCEAU LASER =====================
// Laser vertical, émetteur au sol (BOTTOM) : rect de y=100 (plafond) à y=680 (sol), x 500..512.
const floorLaser = (extra = {}) => ({ traps: [{ id: "L", type: "LASER", rect: { x: 500, y: 100, w: 12, h: 580 }, params: { emitter: "BOTTOM", ...extra } }] });

test("faisceau : libre = toute la longueur du rect", () => {
  const c = setup(floorLaser());
  assert.deepEqual(H(beam(c)), { x: 500, y: 100, w: 12, h: 580 });
});

test("faisceau : une carcasse SUR l'émetteur le couvre : longueur 0 (bouclier), et il revient si on la retire", () => {
  const c = setup(floorLaser());
  const k = carcass(c, 494, 640);                      // 494..518 : couvre la ligne centrale x=506
  assert.equal(beam(c).h, 0);
  k.x = px(540);                                        // poussée plus loin
  assert.equal(H(beam(c)).h, 580);
});

test("faisceau : une carcasse EN TRAVERS le raccourcit (il s'arrête à son bord)", () => {
  const c = setup(floorLaser());
  carcass(c, 494, 400);                                 // en l'air (sera figée dans ce test : pas de step)
  assert.deepEqual(H(beam(c)), { x: 500, y: 440, w: 12, h: 240 });   // de l'émetteur (y=680) jusqu'au dessous de la carcasse (440)
});

test("faisceau : une carcasse à côté de la ligne centrale ne bloque pas", () => {
  const c = setup(floorLaser());
  carcass(c, 470, 640);                                 // 470..494 : x=506 pas couvert
  assert.equal(H(beam(c)).h, 580);
});

test("faisceau : bloqué par le terrain, et par une PORTE fermée (pas par une porte ouverte)", () => {
  const c = setup({
    terrain: [{ x: 480, y: 300, w: 60, h: 20 }],       // une dalle au-dessus
    traps: [{ id: "L", type: "LASER", rect: { x: 500, y: 100, w: 12, h: 580 }, params: { emitter: "BOTTOM" } }],
  });
  assert.deepEqual(H(beam(c)), { x: 500, y: 320, w: 12, h: 360 });    // s'arrête sous la dalle

  const d = setup({
    traps: [{ id: "L", type: "LASER", rect: { x: 500, y: 100, w: 12, h: 580 }, params: { emitter: "BOTTOM" } },
            { id: "D", type: "DOOR", rect: { x: 480, y: 400, w: 60, h: 20 } }],
  });
  assert.equal(H(beam(d)).h, 260);                      // porte FERMÉE : bloque (680 - 420)
  d.state.traps[1].state = "OPEN";
  assert.equal(H(beam(d)).h, 580);
});

test("faisceau : les 4 orientations d'émetteur", () => {
  const vert = (em) => setup({ traps: [{ id: "L", type: "LASER", rect: { x: 600, y: 300, w: 12, h: 200 }, params: { emitter: em } }] });
  const hori = (em) => setup({ traps: [{ id: "L", type: "LASER", rect: { x: 300, y: 600, w: 200, h: 12 }, params: { emitter: em } }] });
  for (const [mkc, em, bx, by, fx, fy] of [[vert, "TOP", 600, 300, 600, 300 + 100], [vert, "BOTTOM", 600, 400, 600, 400], [hori, "LEFT", 300, 600, 300, 600], [hori, "RIGHT", 400, 600, 400, 600]]) {
    const c = mkc(em);
    assert.equal(beam(c).w > 0 && beam(c).h > 0, true, em);
  }
  // Carcasse à 100 px de l'émetteur : la longueur vaut 100, dans chaque sens.
  let c = setup({ traps: [{ id: "L", type: "LASER", rect: { x: 300, y: 600, w: 200, h: 12 }, params: { emitter: "LEFT" } }] });
  carcass(c, 400, 590);
  assert.deepEqual(H(beam(c)), { x: 300, y: 600, w: 100, h: 12 });
  c = setup({ traps: [{ id: "L", type: "LASER", rect: { x: 300, y: 600, w: 200, h: 12 }, params: { emitter: "RIGHT" } }] });
  carcass(c, 350, 590);
  assert.deepEqual(H(beam(c)), { x: 374, y: 600, w: 126, h: 12 });
});

test("laser mortel : le robot touche le faisceau -> mort ; sous un bouclier il peut se tenir sur l'émetteur", () => {
  const c = setup(floorLaser());
  c.state.traps[0].state = "ACTIVE";                     // laser rouge permanent
  place(c, 520, 640); run(c, 3);
  assert.equal(c.state.deaths, 0);                       // à côté : vivant
  place(c, 490, 640); step(c);
  assert.equal(c.state.deaths, 1);
  assert.equal(ev(c, "robotDied")[0].cause, "TRAP");

  const d = setup(floorLaser());
  d.state.traps[0].state = "ACTIVE";
  carcass(d, 494, 640);                                  // bouclier sur l'émetteur
  place(d, 480, 640); run(d, 3, RIGHT);                  // le robot se colle au bouclier, dans la zone du rect
  assert.equal(d.state.deaths, 0);
});

test("scénario réel : le cadavre du laser, poussé sur l'émetteur, neutralise le faisceau", () => {
  const c = setup({
    terrain: [{ x: 524, y: 640, w: 20, h: 40 }],         // butée : arrête la carcasse sur l'émetteur
    traps: [{ id: "L", type: "LASER", rect: { x: 498, y: 100, w: 12, h: 580 }, params: { emitter: "BOTTOM" } }],
  });
  c.state.traps[0].state = "ACTIVE";
  place(c, 460, 640);
  run(c, 40, RIGHT);                                     // marche jusqu'au faisceau : mort
  assert.equal(c.state.deaths, 1);
  const k = c.state.carcasses[0];
  run(c, 30);                                            // réimpression
  let g = 0;
  while (c.state.robot && c.state.robot.x + c.state.robot.w < k.x && g++ < 400) step(c, RIGHT);
  run(c, 80, RIGHT);                                     // il POUSSE la carcasse jusqu'à la butée
  assert.equal(k.x + k.w, px(524));
  assert.equal(beam(c).h, 0);                            // elle couvre l'émetteur
  assert.equal(c.state.deaths, 1);                       // et le robot est vivant
});

// ===================== LASER PULSÉ =====================
const pulse = (p) => setup({ traps: [{ id: "L", type: "LASER", rect: { x: 500, y: 100, w: 12, h: 580 }, params: { emitter: "BOTTOM", pulse: p } }] });

test("laser pulsé : DEADLY pendant exactement `on` ticks, WARN dans les derniers ticks avant, sinon SAFE", () => {
  const c = pulse({ period: 100, on: 30, offset: 0, warnTicks: 20 });
  const modeAt = (t) => { c.state.tick = t; return laserMode(c.level, c.state, 0); };
  assert.equal(modeAt(0), "DEADLY");
  assert.equal(modeAt(29), "DEADLY");
  assert.equal(modeAt(30), "SAFE");
  assert.equal(modeAt(79), "SAFE");
  assert.equal(modeAt(80), "WARN");                      // 20 ticks de préavis
  assert.equal(modeAt(99), "WARN");
  assert.equal(modeAt(100), "DEADLY");                   // le cycle recommence
  const d = pulse({ period: 100, on: 30, offset: 50, warnTicks: 20 });
  d.state.tick = 50; assert.equal(laserMode(d.level, d.state, 0), "DEADLY");   // décalé de 50
  d.state.tick = 10; assert.equal(laserMode(d.level, d.state, 0), "SAFE");     // modulo négatif géré
});

test("laser pulsé : tue pendant la phase rouge seulement ; événements laserMode aux changements", () => {
  const c = pulse({ period: 100, on: 30, offset: 0, warnTicks: 20 });
  place(c, 490, 640);                                    // dans le faisceau, phase rouge dès t=0
  step(c);
  assert.equal(c.state.deaths, 1);
  assert.equal(ev(c, "robotDied")[0].cause, "TRAP");

  const d = pulse({ period: 100, on: 30, offset: 0, warnTicks: 20 });
  d.state.tick = 29;                                     // juste avant la fin de la phase rouge
  d.state.traps[0].mode = "DEADLY";
  place(d, 490, 640);
  d.state.robot.y = px(640);
  run(d, 1);
  assert.equal(d.state.deaths, 0);                       // t=30 : la phase rouge dure `on`=30 ticks (t=0..29), il est sûr
});

test("laser pulsé : pas de mort pendant les phases SAFE et WARN, séquence d'événements SAFE -> WARN -> DEADLY", () => {
  const c = pulse({ period: 100, on: 30, offset: 0, warnTicks: 20 });
  c.state.tick = 30;                                     // début de la phase sûre
  c.state.traps[0].mode = "SAFE";
  place(c, 490, 640);
  run(c, 69);                                            // jusqu'au tick 99 inclus : SAFE (30..79) puis WARN (80..99)
  assert.equal(c.state.deaths, 0);
  assert.deepEqual(ev(c, "laserMode").map((e) => e.mode), ["WARN"]);
  run(c, 1);                                             // tick 100 : le faisceau s'allume
  assert.deepEqual(ev(c, "laserMode").map((e) => e.mode), ["WARN", "DEADLY"]);
  assert.equal(c.state.deaths, 1);
});

// ===================== PLAQUES ET PORTES =====================
const plateLevel = (extra = {}) => ({
  plates: [{ id: "P", rect: { x: 200, y: 674, w: 40, h: 6 }, trapIds: ["D"] }],
  traps: [{ id: "D", type: "DOOR", rect: { x: 400, y: 100, w: 20, h: 580 } }],
  ...extra,
});

test("plaque : le robot qui se tient dessus ouvre la porte ; en partant, elle se referme", () => {
  const c = setup(plateLevel());
  assert.equal(c.state.traps[0].state, "CLOSED");
  place(c, 205, 640); run(c, 3);
  assert.equal(c.state.plates[0].pressed, true);
  assert.equal(c.state.traps[0].state, "OPEN");
  assert.equal(ev(c, "doorChanged")[0].open, true);
  place(c, 100, 640); run(c, 3);
  assert.equal(c.state.plates[0].pressed, false);
  run(c, 20);                                                      // le panneau descend en 18 ticks
  assert.equal(c.state.traps[0].state, "CLOSED");
  assert.equal(ev(c, "doorChanged").at(-1).open, false);
});

test("porte fermée : le robot est arrêté contre elle", () => {
  const c = setup(plateLevel());
  place(c, 300, 640);
  run(c, 120, RIGHT);
  assert.equal(c.state.robot.x + c.state.robot.w, px(400));
});

test("porte fermée : une carcasse qui tombe ou qu'on pousse ne la traverse pas", () => {
  const c = setup(plateLevel());
  const k = carcass(c, 376, 300);                         // tombe juste contre la porte
  run(c, 80);
  assert.ok(k.x + k.w <= px(400));
  const d = setup(plateLevel());
  place(d, 300, 640);
  const kk = carcass(d, 330, 640);
  run(d, 200, RIGHT);                                     // on la pousse contre la porte
  assert.equal(kk.x + kk.w, px(400));
});

test("porte ouverte (plaque tenue par une carcasse) : le robot passe", () => {
  const c = setup(plateLevel());
  carcass(c, 208, 640);                                    // le poids tient la plaque
  place(c, 300, 640);
  run(c, 3);
  assert.equal(c.state.traps[0].state, "OPEN");
  run(c, 120, RIGHT);
  assert.ok(c.state.robot.x > px(430));
});

test("une carcasse tient la plaque (le poids compte) ; détruite, les mécanismes se RÉACTIVENT proprement", () => {
  const c = setup(plateLevel());
  const k = carcass(c, 208, 640);
  run(c, 3);
  assert.equal(c.state.plates[0].pressed, true);
  assert.equal(c.state.traps[0].state, "OPEN");
  destroyCarcass(c.state, k, "TEST", c.events);                    // Nettoyeur / purge / quota
  run(c, 3);
  assert.equal(c.state.plates[0].pressed, false);
  run(c, 20);
  assert.equal(c.state.traps[0].state, "CLOSED");
});

test("plusieurs plaques : OU logique (une seule suffit)", () => {
  const c = setup({
    plates: [{ id: "P1", rect: { x: 200, y: 674, w: 40, h: 6 }, trapIds: ["D"] }, { id: "P2", rect: { x: 300, y: 674, w: 40, h: 6 }, trapIds: ["D"] }],
    traps: [{ id: "D", type: "DOOR", rect: { x: 500, y: 100, w: 20, h: 580 } }],
  });
  carcass(c, 310, 640);
  run(c, 2);
  assert.equal(c.state.traps[0].state, "OPEN");
});

test("plaque -> laser : le laser est coupé (OFF) tant qu'elle est pressée ; plaque -> pointes : rétractées", () => {
  const c = setup({
    plates: [{ id: "P", rect: { x: 200, y: 674, w: 40, h: 6 }, trapIds: ["L", "S"] }],
    traps: [{ id: "L", type: "LASER", rect: { x: 500, y: 100, w: 12, h: 580 }, params: { emitter: "BOTTOM", pulse: { period: 60, on: 59, offset: 0 } } },
            { id: "S", type: "SPIKES", rect: { x: 700, y: 660, w: 100, h: 20 } }],
  });
  place(c, 700, 640); run(c, 2);
  assert.equal(c.state.deaths, 1);                                 // pointes sorties : mort
  const k = carcass(c, 205, 640);                                  // une carcasse tient la plaque
  run(c, REPRINT_TICKS + 6);
  assert.equal(laserMode(c.level, c.state, 0), "OFF");
  place(c, 500, 640); place(c, 700, 640);
  run(c, 5);
  assert.equal(c.state.deaths, 1);                                 // pointes rétractées : plus de mort
  destroyCarcass(c.state, k, "TEST", c.events);
  run(c, 3);
  assert.notEqual(laserMode(c.level, c.state, 0), "OFF");
});

test("navigation : l'état ouvert/fermé d'une porte change l'empreinte du décor (grille de chemin recalculée)", () => {
  const c = setup(plateLevel());
  const k1 = navKey(c.level, c.state);
  c.state.traps[0].state = "OPEN";
  assert.notEqual(navKey(c.level, c.state), k1);
});

// ===================== CHECKPOINTS =====================
const cpLevel = (extra = {}) => ({
  checkpoints: [{ id: "cp1", rect: { x: 300, y: 100, w: 20, h: 580 }, spawn: { x: 330, y: 640 } }], ...extra,
});

test("checkpoint : le toucher déplace le point d'apparition, une seule fois ; la mort réapparaît là", () => {
  const c = setup(cpLevel());
  assert.equal(c.state.spawn.x, px(100));
  place(c, 295, 640); run(c, 3);
  assert.equal(c.state.checkpoints[0].reached, true);
  assert.equal(c.state.spawn.x, px(330));
  assert.equal(ev(c, "checkpointReached").length, 1);
  step(c, SUICIDE);
  run(c, REPRINT_TICKS + 6);
  assert.equal(c.state.robot.x, px(330));
  place(c, 295, 640); run(c, 3);
  assert.equal(ev(c, "checkpointReached").length, 1);
});

test("checkpoint : recommencer le niveau remet le départ d'origine", () => {
  const c = setup(cpLevel());
  place(c, 295, 640); run(c, 3);
  const s2 = restartLevel(c.level);
  assert.equal(s2.spawn.x, px(100));
  assert.equal(s2.checkpoints[0].reached, false);
});

test("checkpoint : le périmètre de sécurité du Warden suit le point d'apparition COURANT", () => {
  const c = setup(cpLevel({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 800, y: 600 }, speed: 2, detectionRadius: 2000, targetPriority: "PLAYER_ONLY", spawnSafeRadius: 200 }] }));
  place(c, 295, 640); run(c, 3);                                   // checkpoint à x=330
  const sc = { x: px(330) + px(12), y: px(640) + px(20) };
  let minD = Infinity;
  for (let i = 0; i < 700; i++) {
    step(c);
    const cs = c.state.cleaners[0], lv = c.level.cleaners[0];
    minD = Math.min(minD, Math.hypot(cs.x + lv.w / 2 - sc.x, cs.y + lv.h / 2 - sc.y));
  }
  assert.ok(minD >= px(200), `distance min ${minD / 16}px`);
  assert.equal(c.state.deaths, 0);
});

// ===================== LOADER =====================
test("loader : valide plaques, lasers pulsés et checkpoints", () => {
  const bad = (extra, re) => assert.throws(() => mk(extra), re);
  bad({ plates: [{ id: "P", rect: { x: 0, y: 0, w: 5, h: 5 }, trapIds: ["zz"] }] }, /introuvable/);
  // un bouton peut commander l'inverseur de gravité global depuis le 22/12/2026 (tests/loops-tether-flip.test.js) ; pas un bloc friable
  bad({ traps: [{ id: "g", type: "CRUMBLE", rect: { x: 0, y: 0, w: 5, h: 5 } }], plates: [{ id: "P", rect: { x: 0, y: 0, w: 5, h: 5 }, trapIds: ["g"] }] }, /ne peut pas être commandé/);
  bad({ traps: [{ id: "L", type: "LASER", rect: { x: 0, y: 0, w: 5, h: 50 }, params: { emitter: "NORD" } }] }, /emitter inconnu/);
  bad({ traps: [{ id: "L", type: "LASER", rect: { x: 0, y: 0, w: 5, h: 50 }, params: { pulse: { period: 50, on: 60 } } }] }, /pulse invalide/);
  bad({ checkpoints: [{ id: "c", rect: { x: 300, y: 100, w: 20, h: 500 }, spawn: { x: 700, y: 640 } }],
        cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 700, y: 600 } }] }, /point d'apparition/);
  const lv = mk({ traps: [{ id: "L", type: "LASER", rect: { x: 0, y: 0, w: 5, h: 50 }, params: { pulse: { period: 100, on: 30 } } }] });
  assert.deepEqual(lv.traps[0].params.pulse, { period: 100, on: 30, offset: 0, warnTicks: 25 });
});

// ===================== ÉVÉNEMENTS =====================
test("événement landed : émis à l'atterrissage avec la vitesse d'impact, pas quand on reste au sol", () => {
  const c = setup();
  place(c, 300, 300);
  run(c, 80);
  const l = ev(c, "landed");
  assert.equal(l.length, 1);
  assert.ok(l[0].speed > px(8), `vitesse ${l[0].speed / 16}px/tick`);
  run(c, 60);
  assert.equal(ev(c, "landed").length, 1);
});

test("événement cleanerAlert : émis quand un Warden repère le joueur, une seule fois", () => {
  const c = setup({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 600, y: 560 }, speed: 0, detectionRadius: 900, targetPriority: "PLAYER_ONLY" }] });
  place(c, 700, 640);
  run(c, 20);
  assert.equal(ev(c, "cleanerAlert").length, 1);
});
