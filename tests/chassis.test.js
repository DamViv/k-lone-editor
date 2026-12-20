import test from "node:test";
import assert from "node:assert/strict";
import { px, MAX_CARCASSES } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, destroyCarcass } from "../src/core/game.js";
import { CHASSIS } from "../src/core/chassis.js";
import { laserMode } from "../src/core/traps.js";
import { spawnRobot, convertToCarcass } from "../src/core/robot.js";
import { REPRINT_TICKS } from "../src/core/constants.js";

const { LEFT, RIGHT, JUMP, SUICIDE, SWAP } = INPUT;
const ROSTER = ["RUNNER", "SHIELD", "ATTRACTOR"];
const base = {
  id: "t", width: 1280, entry: { x: 100, y: 600 }, exit: { x: 1200, y: 100, w: 20, h: 20 }, roster: ROSTER,
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 0, y: 0, w: 1280, h: 100 }],
};
const mk = (extra = {}) => buildLevel({ ...base, ...extra, terrain: extra.floor ? extra.floor : [...base.terrain, ...(extra.terrain || [])] });
function setup(extra) {
  const level = mk(extra);
  const events = [];
  return { level, events, state: createGame(level, events) };
}
const step = (c, i = 0) => stepGame(c.state, c.level, i, c.events);
const run = (c, n, i = 0) => { for (let k = 0; k < n; k++) step(c, i); };
const ev = (c, t) => c.events.filter((e) => e.type === t);
/** Remplace le robot vivant par un robot d'un autre châssis, posé au sol à (x). */
function become(c, chassis, x = 300) {
  c.state.robot = null;
  c.state.spawn = { x: px(x), y: px(600) };
  spawnRobot(c.state, c.level, chassis);
  return c.state.robot;
}
let nid = 8000;
function corpse(c, chassis, x, y) {
  const d = CHASSIS[chassis];
  const k = { id: nid++, chassis, x: px(x), y: px(y), w: d.w, h: d.h, bornTick: 0, purgeable: d.isPurgeable(), immuneUntilTick: 0, claimedBy: null, vy: 0, mass: d.mass, pushable: d.pushable, phase: "SOLID", phaseEndTick: -1 };
  c.state.carcasses.push(k);
  return k;
}

// ===================== STATISTIQUES =====================
test("trois corps : tailles, vitesses et sauts différents", () => {
  assert.deepEqual([CHASSIS.RUNNER.w / 16, CHASSIS.RUNNER.h / 16], [24, 40]);
  assert.ok(CHASSIS.SHIELD.w > CHASSIS.RUNNER.w && CHASSIS.SHIELD.h > CHASSIS.RUNNER.h);
  assert.ok(CHASSIS.RUNNER.speed > CHASSIS.ATTRACTOR.speed && CHASSIS.ATTRACTOR.speed > CHASSIS.SHIELD.speed);
  assert.ok(CHASSIS.RUNNER.jump > CHASSIS.ATTRACTOR.jump && CHASSIS.ATTRACTOR.jump > CHASSIS.SHIELD.jump);
  assert.ok(CHASSIS.ATTRACTOR.maxFall < CHASSIS.RUNNER.maxFall / 5);        // il PLANE
  assert.equal(CHASSIS.SHIELD.spikeImmune, true);
  assert.equal(CHASSIS.SHIELD.isPurgeable(), false);
  assert.equal(CHASSIS.SHIELD.pushable, false);
  assert.ok(CHASSIS.SHIELD.mass >= 3 && CHASSIS.RUNNER.mass < 3);
});

function jumpHeightPx(chassis) {
  const c = setup();
  become(c, chassis);
  run(c, 3);
  const y0 = c.state.robot.y;
  step(c, JUMP);
  let min = c.state.robot.y;
  for (let i = 0; i < 100; i++) { step(c, JUMP); min = Math.min(min, c.state.robot.y); }   // saut COMPLET : bouton maintenu (saut variable)
  return (y0 - min) / 16;
}

test("sauts : COUREUR ~105 px, PLANEUR ~81 px (la chute lente ne bride PAS le saut), BLINDÉ ~50 px", () => {
  const r = jumpHeightPx("RUNNER"), a = jumpHeightPx("ATTRACTOR"), s = jumpHeightPx("SHIELD");
  assert.ok(r >= 100 && r <= 110, `COUREUR ${r}`);
  assert.ok(a >= 75 && a <= 87, `PLANEUR ${a}`);
  assert.ok(s >= 45 && s <= 56, `BLINDÉ ${s}`);
  assert.ok(s > 40, "le BLINDÉ peut quand même monter sur un cadavre de 40 px");
});

test("apparition : tous les corps sont posés au sol (alignement bas-centre), jamais enfoncés dedans", () => {
  const c = setup();
  for (const k of ROSTER) {
    c.state.robot = null;
    c.state.spawn = { x: px(500), y: px(600) };
    const r = spawnRobot(c.state, c.level, k);
    assert.equal(r.y + r.h, px(640), k);                    // pieds exactement à la hauteur du sol
    assert.equal(r.x + r.w / 2, px(500) + px(12), k);      // même axe vertical que le COUREUR
    run(c, 20);
    assert.equal(c.state.robot.onGround, true, k);
  }
});

// ===================== PLANER =====================
function crossGap(chassis, gapPx) {
  const left = 400, right = left + gapPx;
  const c = setup({ floor: [{ x: 0, y: 640, w: left, h: 80 }, { x: right, y: 640, w: 1280 - right, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 0, y: 0, w: 1280, h: 100 }] });
  become(c, chassis, 200);
  let jumped = false;
  for (let i = 0; i < 600 && c.state.robot; i++) {
    const r = c.state.robot;
    const front = r.x + r.w;
    let inp = RIGHT;
    if (jumped || (r.onGround && front >= px(left) - px(1))) { inp |= JUMP; jumped = true; }   // saut complet : bouton maintenu
    step(c, inp);
    if (c.state.robot && c.state.robot.x > px(right) && c.state.robot.onGround) return true;
  }
  return false;
}

test("planer : un vide de 120 px passe au COUREUR ; 150 px ne passe qu'au PLANEUR ; 260 px ne passe à personne ; le BLINDÉ tombe", () => {
  assert.equal(crossGap("RUNNER", 120), true);
  assert.equal(crossGap("RUNNER", 150), false);
  assert.equal(crossGap("ATTRACTOR", 150), true);
  assert.equal(crossGap("ATTRACTOR", 260), false);
  assert.equal(crossGap("SHIELD", 120), false);
});

test("planer : la vitesse de chute du PLANEUR est plafonnée ; celle du COUREUR non", () => {
  const c = setup();
  const r = become(c, "ATTRACTOR", 300);
  r.y = px(200); r.onGround = false;
  let maxVy = 0;
  for (let i = 0; i < 60; i++) { step(c); maxVy = Math.max(maxVy, c.state.robot.vy); }
  assert.ok(maxVy <= CHASSIS.ATTRACTOR.maxFall);
  const d = setup();
  const q = become(d, "RUNNER", 300);
  q.y = px(120);
  let maxR = 0;
  for (let i = 0; i < 60 && d.state.robot && !d.state.robot.onGround; i++) { step(d); maxR = Math.max(maxR, d.state.robot.vy); }
  assert.ok(maxR > CHASSIS.ATTRACTOR.maxFall * 4);
});

// ===================== BLINDÉ =====================
const spikes = { traps: [{ id: "S", type: "SPIKES", rect: { x: 300, y: 620, w: 200, h: 20 } }] };

test("BLINDÉ : insensible aux pointes ; le COUREUR et le PLANEUR y meurent", () => {
  for (const [k, dies] of [["SHIELD", false], ["RUNNER", true], ["ATTRACTOR", true]]) {
    const c = setup(spikes);
    become(c, k, 380);
    run(c, 10);                                              // avant la réimpression : une seule mort possible
    assert.equal(c.state.deaths, dies ? 1 : 0, k);
  }
});

test("BLINDÉ : son cadavre est une colonne immobile (non poussable), même taille que lui, masse 3", () => {
  const c = setup();
  become(c, "SHIELD", 300);
  run(c, 3);
  convertToCarcass(c.state, "SELF", c.events);
  const k = c.state.carcasses[0];
  assert.equal(k.w, CHASSIS.SHIELD.w); assert.equal(k.h, CHASSIS.SHIELD.h);
  assert.equal(k.mass, 3); assert.equal(k.pushable, false); assert.equal(k.purgeable, false);
  run(c, 60);                                              // il tombe puis se pose
  assert.equal(k.y + k.h, px(640));
  c.state.spawn = { x: px(100), y: px(600) };
  c.state.phase = "PLAYING"; spawnRobot(c.state, c.level, "RUNNER");
  const x0 = k.x;
  c.state.robot.x = k.x - px(30);
  run(c, 90, RIGHT);
  assert.equal(k.x, x0);                                   // le COUREUR ne la pousse pas
});

// Règle du POIDS DE POUSSÉE (13/12/2026, remplace « BLINDÉ 5 corps de front, COUREUR 3 ») : on pousse au plus son poids
// (ASPIRATEUR 1, PLANEUR 2, COUREUR 3, BLINDÉ 4). Ici, des cadavres d'ASPIRATEUR (poids 1) collés bout à bout.
test("poids de poussée : le BLINDÉ (4) pousse 4 ASPIRATEURS, pas 5 ; le COUREUR (3) en pousse 3, pas 4", () => {
  const push = (chassis, n) => {
    const c = setup();
    const r = become(c, chassis, 300);
    const ks = [];
    const bodyH = CHASSIS.VACUUM.h, bodyW = CHASSIS.VACUUM.w / 16;
    for (let i = 0; i < n; i++) ks.push(corpse(c, "VACUUM", 340 + i * bodyW, 640 - bodyH / 16));
    run(c, 3);
    const start = ks.map((k) => k.x);
    run(c, 120, RIGHT);
    return ks.map((k, i) => k.x > start[i]);
  };
  assert.deepEqual(push("SHIELD", 4), [true, true, true, true]);
  assert.deepEqual(push("SHIELD", 5), [false, false, false, false, false], "trop lourd : rien ne bouge");
  assert.deepEqual(push("RUNNER", 3), [true, true, true]);
  assert.deepEqual(push("RUNNER", 4), [false, false, false, false]);
});

test("cadavre BLINDÉ immunisé : la PurgeZone et le Janitor l'ignorent ; le cadavre COUREUR est détruit", () => {
  const c = setup({
    purgeZones: [{ id: "p", rect: { x: 300, y: 560, w: 400, h: 80 }, dissolveDelayTicks: 20 }],
    cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 900, y: 560 }, speed: 3, detectionRadius: 900, cleanDurationTicks: 10 }],
  });
  const heavy = corpse(c, "SHIELD", 400, 592);
  const light = corpse(c, "RUNNER", 500, 600);
  run(c, 500);
  assert.ok(c.state.carcasses.includes(heavy));
  assert.equal(heavy.phase, "SOLID");
  assert.ok(!c.state.carcasses.includes(light));
});

// ===================== PLAQUES LOURDES, PORTE "TOUTES" =====================
const heavyPlate = (minMass) => ({
  plates: [{ id: "P", rect: { x: 300, y: 634, w: 60, h: 6 }, trapIds: ["D"], minMass }],
  traps: [{ id: "D", type: "DOOR", rect: { x: 600, y: 100, w: 20, h: 540 } }],
});

test("plaque lourde : un cadavre COUREUR (masse 1) ne suffit pas, un cadavre BLINDÉ (masse 3) oui", () => {
  const light = setup(heavyPlate(3));
  corpse(light, "RUNNER", 320, 600);
  run(light, 5);
  assert.equal(light.state.plates[0].pressed, false);
  const heavy = setup(heavyPlate(3));
  corpse(heavy, "SHIELD", 320, 592);
  run(heavy, 5);
  assert.equal(heavy.state.plates[0].pressed, true);
  assert.equal(heavy.state.traps[0].state, "OPEN");
});

test("plaque lourde : le robot VIVANT compte aussi selon sa masse", () => {
  const c = setup(heavyPlate(3));
  become(c, "RUNNER", 320); run(c, 5);
  assert.equal(c.state.plates[0].pressed, false);
  become(c, "SHIELD", 320); run(c, 5);
  assert.equal(c.state.plates[0].pressed, true);
});

test("porte powerMode ALL : il faut TOUTES les plaques ; ANY (défaut) : une suffit", () => {
  const plates = [{ id: "P1", rect: { x: 300, y: 634, w: 40, h: 6 }, trapIds: ["D"] }, { id: "P2", rect: { x: 400, y: 634, w: 40, h: 6 }, trapIds: ["D"] }];
  const all = setup({ plates, traps: [{ id: "D", type: "DOOR", rect: { x: 600, y: 100, w: 20, h: 540 }, params: { powerMode: "ALL" } }] });
  corpse(all, "RUNNER", 310, 600);
  run(all, 3);
  assert.equal(all.state.traps[0].state, "CLOSED");
  corpse(all, "RUNNER", 410, 600);
  run(all, 3);
  assert.equal(all.state.traps[0].state, "OPEN");
  destroyCarcass(all.state, all.state.carcasses[0], "TEST", all.events);   // une plaque relâchée : la porte se referme
  run(all, 23);
  assert.equal(all.state.traps[0].state, "CLOSED");
  const any = setup({ plates, traps: [{ id: "D", type: "DOOR", rect: { x: 600, y: 100, w: 20, h: 540 } }] });
  corpse(any, "RUNNER", 310, 600);
  run(any, 3);
  assert.equal(any.state.traps[0].state, "OPEN");
});

// ===================== PLANEUR =====================
const laserAt = (x) => ({ traps: [{ id: "L", type: "LASER", rect: { x, y: 100, w: 12, h: 540 }, params: { always: true } }] });

test("laser 'always' : rouge dès le début", () => {
  const c = setup(laserAt(700));
  assert.equal(c.state.traps[0].mode, "DEADLY");
  become(c, "RUNNER", 695);
  run(c, 2);
  assert.equal(c.state.deaths, 1);
});

test("cadavre PLANEUR : éteint les lasers dans un rayon de 260 px, pas au-delà ; ils reviennent s'il disparaît", () => {
  const c = setup({ traps: [
    { id: "near", type: "LASER", rect: { x: 600, y: 100, w: 12, h: 540 }, params: { always: true } },
    { id: "far", type: "LASER", rect: { x: 900, y: 100, w: 12, h: 540 }, params: { always: true } },
  ] });
  const k = corpse(c, "ATTRACTOR", 400, 600);              // centre (412, 620)
  assert.equal(laserMode(c.level, c.state, 0), "OFF");     // 188 px : brouillé
  assert.equal(laserMode(c.level, c.state, 1), "DEADLY");  // 488 px : hors de portée
  const r = corpse(c, "RUNNER", 600, 600);                 // un cadavre COUREUR ne brouille pas
  c.state.carcasses.splice(c.state.carcasses.indexOf(k), 1);
  assert.equal(laserMode(c.level, c.state, 0), "DEADLY");
  assert.ok(r);
});

test("cadavre PLANEUR : un robot peut traverser un laser brouillé, pas un laser actif", () => {
  const c = setup(laserAt(500));
  corpse(c, "ATTRACTOR", 400, 600);
  become(c, "RUNNER", 460);
  run(c, 60, RIGHT);
  assert.equal(c.state.deaths, 0);
  assert.ok(c.state.robot.x > px(520));
  const d = setup(laserAt(500));
  become(d, "RUNNER", 460);
  run(d, 20, RIGHT);
  assert.equal(d.state.deaths, 1);
});

test("cadavre PLANEUR : attire les Nettoyeurs (portée doublée, priorité sur une carcasse plus proche)", () => {
  const cleaners = [{ id: "j", behavior: "JANITOR", home: { x: 800, y: 560 }, speed: 0, detectionRadius: 120 }];
  const only = setup({ cleaners });
  const near = corpse(only, "RUNNER", 1000, 600);          // à 200 px : hors du rayon de 120
  run(only, 3);
  assert.equal(only.state.cleaners[0].targetId, null);
  const lure = setup({ cleaners });
  const l = corpse(lure, "ATTRACTOR", 1000, 600);          // même distance, mais PLANEUR : rayon doublé (240)
  run(lure, 3);
  assert.equal(lure.state.cleaners[0].targetId, l.id);
  const both = setup({ cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 800, y: 560 }, speed: 0, detectionRadius: 400 }] });
  const closer = corpse(both, "RUNNER", 860, 600);         // plus proche
  const lure2 = corpse(both, "ATTRACTOR", 1000, 600);
  run(both, 3);
  assert.equal(both.state.cleaners[0].targetId, lure2.id); // le planeur l'emporte
  assert.ok(closer);
  assert.ok(near);
});

// ===================== ROSTER =====================
test("SWAP : cycle COUREUR -> BLINDÉ -> PLANEUR -> COUREUR, une fois par appui (front montant)", () => {
  const c = setup();
  assert.equal(c.state.nextChassis, "RUNNER");
  step(c, SWAP); assert.equal(c.state.nextChassis, "SHIELD");
  run(c, 20, SWAP);                                         // maintenu : pas de répétition
  assert.equal(c.state.nextChassis, "SHIELD");
  step(c, 0); step(c, SWAP); assert.equal(c.state.nextChassis, "ATTRACTOR");
  step(c, 0); step(c, SWAP); assert.equal(c.state.nextChassis, "RUNNER");
  assert.deepEqual(ev(c, "chassisSelected").map((e) => e.chassis), ["SHIELD", "ATTRACTOR", "RUNNER"]);
});

test("SWAP : n'affecte pas le robot vivant ; le PROCHAIN corps est celui choisi, et le choix persiste", () => {
  const c = setup();
  assert.equal(c.state.robot.chassis, "RUNNER");
  step(c, SWAP);                                            // prochain = BLINDÉ
  assert.equal(c.state.robot.chassis, "RUNNER");
  c.state.robot.x += px(150);                               // on meurt LOIN du point d'apparition (sinon le corps y est recyclé)
  step(c, 0); step(c, SUICIDE);
  run(c, REPRINT_TICKS + 6);
  assert.equal(c.state.robot.chassis, "SHIELD");
  c.state.robot.x += px(150);
  step(c, 0); step(c, SUICIDE);                             // sans rechoisir : le même corps revient
  run(c, REPRINT_TICKS + 6);
  assert.equal(c.state.robot.chassis, "SHIELD");
  assert.equal(c.state.carcasses[0].chassis, "RUNNER");
  assert.equal(c.state.carcasses[1].chassis, "SHIELD");
});

test("SWAP : possible pendant la réimpression ; sans effet si le roster n'a qu'un corps", () => {
  const c = setup();
  step(c, SUICIDE);
  assert.equal(c.state.phase, "REPRINTING");
  step(c, 0); step(c, SWAP);
  run(c, REPRINT_TICKS + 6);
  assert.equal(c.state.robot.chassis, "SHIELD");
  const solo = setup({ roster: ["RUNNER"] });
  step(solo, SWAP);
  assert.equal(solo.state.nextChassis, "RUNNER");
  assert.equal(ev(solo, "chassisSelected").length, 0);
});

test("startChassis : le premier corps du niveau", () => {
  const c = setup({ startChassis: "ATTRACTOR" });
  assert.equal(c.state.robot.chassis, "ATTRACTOR");
});

// ===================== QUOTA DE CADAVRES =====================
test("quota : 3 cadavres par défaut ; le 4e fait disparaître le plus ancien", () => {
  assert.equal(MAX_CARCASSES, 3);
  const c = setup();
  for (let i = 0; i < 4; i++) { run(c, REPRINT_TICKS + 6); c.state.robot.x = px(300 + i * 60); step(c, SUICIDE); step(c, 0); }
  run(c, 60);
  assert.equal(c.state.carcasses.length, 3);
  assert.ok(ev(c, "carcassDestroyed").some((e) => e.reason === "QUOTA"));
});

test("quota par niveau : maxCarcasses = 2", () => {
  const c = setup({ maxCarcasses: 2 });
  for (let i = 0; i < 3; i++) { run(c, REPRINT_TICKS + 6); c.state.robot.x = px(300 + i * 60); step(c, SUICIDE); step(c, 0); }
  run(c, 60);
  assert.equal(c.state.carcasses.length, 2);
});

// ===================== LOADER =====================
test("loader : valide roster, startChassis, maxCarcasses, plaques lourdes, portes", () => {
  const bad = (extra, re) => assert.throws(() => mk(extra), re);
  bad({ roster: ["RUNNER", "ROBOCOP"] }, /châssis inconnu/);
  bad({ roster: [] }, /liste non vide/);
  bad({ startChassis: "SHIELD", roster: ["RUNNER"] }, /absent du roster/);
  bad({ maxCarcasses: 0 }, /maxCarcasses/);
  bad({ maxCarcasses: 2.5 }, /maxCarcasses/);
  bad({ traps: [{ id: "D", type: "DOOR", rect: { x: 0, y: 0, w: 5, h: 50 }, params: { powerMode: "SOME" } }] }, /powerMode inconnu/);
  const lv = mk({ plates: [{ id: "P", rect: { x: 0, y: 0, w: 5, h: 5 }, trapIds: ["D"], minMass: 3 }], traps: [{ id: "D", type: "DOOR", rect: { x: 10, y: 0, w: 5, h: 50 } }] });
  assert.equal(lv.plates[0].minMass, 3);
  assert.equal(lv.traps[0].params.powerMode, "ANY");
  const legacy = buildLevel({ ...base, roster: undefined, terrain: base.terrain });
  assert.deepEqual(legacy.roster, ["RUNNER"]);
  assert.equal(legacy.maxCarcasses, 3);
});

// ===================== ASPIRATEUR (corps plat) =====================
test("ASPIRATEUR : disque très plat (28x14), saute à peine, cadavre = dalle légère poussable et purgeable", () => {
  const v = CHASSIS.VACUUM;
  assert.deepEqual([v.w / 16, v.h / 16], [28, 14]);
  assert.ok(v.h < CHASSIS.RUNNER.h / 2);
  const c = setup({ roster: ["RUNNER", "SHIELD", "ATTRACTOR", "VACUUM"] });
  const hop = jumpHeightPx("VACUUM");
  assert.ok(hop >= 22 && hop <= 32, `saut ${hop}`);
  become(c, "VACUUM", 300);
  run(c, 3);
  convertToCarcass(c.state, "SELF", c.events);
  const k = c.state.carcasses[0];
  assert.deepEqual([k.w / 16, k.h / 16], [28, 14]);
  assert.equal(k.pushable, true); assert.equal(k.purgeable, true); assert.equal(k.mass, 1);
});

test("ASPIRATEUR : se glisse sous une dalle à 22 px du sol ; le COUREUR, le BLINDÉ et le PLANEUR sont arrêtés", () => {
  const slab = { terrain: [{ x: 400, y: 100, w: 200, h: 518 }] };   // bas de la dalle à y=618 : 22 px de passage
  const through = (k) => {
    const c = setup({ roster: ["RUNNER", "SHIELD", "ATTRACTOR", "VACUUM"], ...slab });
    become(c, k, 300);
    run(c, 220, RIGHT);
    return c.state.robot.x > px(620);
  };
  assert.equal(through("VACUUM"), true);
  for (const k of ["RUNNER", "SHIELD", "ATTRACTOR"]) assert.equal(through(k), false, k);
});

test("ASPIRATEUR : passe SOUS un laser horizontal à hauteur de poitrine ; le COUREUR y meurt", () => {
  const lvl = { roster: ["RUNNER", "VACUUM"], traps: [{ id: "L", type: "LASER", rect: { x: 400, y: 603, w: 200, h: 12 }, params: { emitter: "LEFT", always: true } }] };
  const cross = (k) => { const c = setup(lvl); become(c, k, 300); run(c, 40, RIGHT); return c.state.deaths; };
  assert.equal(cross("VACUUM"), 0);
  assert.equal(cross("RUNNER"), 1);
});

test("ASPIRATEUR : ne pousse que 2 corps de front (il est petit)", () => {
  assert.equal(CHASSIS.VACUUM.pushChain, 2);
  assert.ok(CHASSIS.VACUUM.pushChain < CHASSIS.RUNNER.pushChain);
});
