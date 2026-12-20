import test from "node:test";
import assert from "node:assert/strict";
import { px, ROBOT_W, ROBOT_H, WARDEN_CARCASS_IMMUNITY_TICKS } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, destroyCarcass } from "../src/core/game.js";
import { activateTrap } from "../src/core/traps.js";
import { convertToCarcass } from "../src/core/robot.js";
import { collectSolids } from "../src/core/physics.js";
import { LAYER } from "../src/core/layers.js";
import { REPRINT_TICKS } from "../src/core/constants.js";

const { LEFT, RIGHT, JUMP, SUICIDE } = INPUT;
const base = {
  id: "t", width: 1280, entry: { x: 100, y: 640 }, exit: { x: 1200, y: 100, w: 20, h: 20 },
  terrain: [{ x: 0, y: 680, w: 1280, h: 40 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }],
};
function setup(extra = {}) {
  const level = buildLevel({ ...base, ...extra });
  const events = [];
  return { level, state: createGame(level, events), events };
}
const step = (c, i = 0) => stepGame(c.state, c.level, i, c.events);
const run = (c, n, i = 0) => { for (let k = 0; k < n; k++) step(c, i); };
const ev = (c, type) => c.events.filter((e) => e.type === type);
let nid = 900;
function addCarcass(c, x, y, extra = {}) {
  const k = { id: nid++, chassis: "RUNNER", x: px(x), y: px(y), w: px(24), h: px(40), bornTick: 0, purgeable: true,
    immuneUntilTick: 0, claimedBy: null, vy: 0, pushable: true, phase: "SOLID", phaseEndTick: -1, ...extra };
  c.state.carcasses.push(k);
  return k;
}
const place = (c, x, y) => { c.state.robot.x = px(x); c.state.robot.y = px(y); };

// ===================== LOADER =====================
test("loader : pixels -> unités 1/16, valeurs par défaut des Nettoyeurs", () => {
  const { level } = setup({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 800, y: 500 } }, { id: "j", behavior: "JANITOR", home: { x: 700, y: 500 } }] });
  assert.equal(level.spawn.x, px(100));
  assert.equal(level.terrain[0].w, px(1280));
  const [w, j] = level.cleaners;
  assert.equal(w.targetPriority, "CARCASS_FIRST");
  assert.equal(j.targetPriority, "CARCASS_ONLY");
  assert.equal(w.speed, px(1.8));
  assert.equal(w.activation.type, "ALWAYS");
  assert.equal(w.uid, 1); assert.equal(j.uid, 2);
});

test("loader : rejette les niveaux invalides avec un message clair", () => {
  const bad = (extra, re) => assert.throws(() => buildLevel({ ...base, ...extra }), re);
  bad({ exit: undefined }, /exit manquant/);
  bad({ traps: [{ id: "a", type: "NOPE", rect: { x: 0, y: 0, w: 1, h: 1 } }] }, /type inconnu/);
  bad({ traps: [{ id: "a", type: "SPIKES", rect: { x: 0, y: 0, w: 1, h: 1 } }, { id: "a", type: "SPIKES", rect: { x: 5, y: 0, w: 1, h: 1 } }] }, /en double/);
  bad({ triggers: [{ id: "t", rect: { x: 0, y: 0, w: 5, h: 5 }, trapIds: ["inconnu"] }] }, /introuvable/);
  bad({ cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 700, y: 500 }, targetPriority: "PLAYER_FIRST" }] }, /JANITOR ne peut pas viser/);
  bad({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 100, y: 620 } }] }, /spawnSafeRadius/);
  bad({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 700, y: 500 }, activation: { type: "TRIGGER", triggerId: "x" } }] }, /introuvable/);
});

// ===================== PIÈGES =====================
test("SPIKES : tuent le robot (cause TRAP), la carcasse reste", () => {
  const c = setup({ traps: [{ id: "s", type: "SPIKES", rect: { x: 300, y: 660, w: 100, h: 20 } }] });
  place(c, 310, 640);
  step(c);
  assert.equal(c.state.deaths, 1);
  assert.equal(ev(c, "robotDied")[0].cause, "TRAP");
  assert.equal(c.state.carcasses.length, 1);
});

test("CRUMBLE : solide pendant le délai exact, puis disparaît ; le robot dessus tombe", () => {
  const c = setup({
    traps: [{ id: "b", type: "CRUMBLE", rect: { x: 300, y: 500, w: 100, h: 20 }, params: { delayTicks: 15 } }],
    triggers: [{ id: "t", rect: { x: 310, y: 440, w: 40, h: 60 }, trapIds: ["b"] }],
  });
  place(c, 320, 460);                      // debout sur le bloc, dans la zone du trigger
  run(c, 1);
  const T = ev(c, "triggerFired")[0].tick;
  assert.equal(c.state.traps[0].state, "ARMED");
  while (c.state.tick < T + 14) step(c);
  assert.equal(c.state.robot.y + c.state.robot.h, px(500));        // toujours solide
  step(c);                                                           // tick T+15
  assert.equal(c.state.traps[0].state, "DONE");
  run(c, 30);
  assert.equal(c.state.robot.y + c.state.robot.h, px(680));        // tombé au sol
  assert.equal(c.state.deaths, 0);
});

test("CRUMBLE : une carcasse posée dessus tombe quand il s'effondre", () => {
  const c = setup({ traps: [{ id: "b", type: "CRUMBLE", rect: { x: 300, y: 500, w: 100, h: 20 }, params: { delayTicks: 5 } }] });
  const k = addCarcass(c, 330, 460);
  run(c, 3);
  assert.equal(k.y + k.h, px(500));
  activateTrap(c.state, c.level, 0, c.events);
  run(c, 60);
  assert.equal(k.y + k.h, px(680));
});

test("trigger : ne tire qu'UNE fois, même si on revient dessus", () => {
  const c = setup({
    traps: [{ id: "g", type: "GRAVITY_FLIP" }],
    triggers: [{ id: "t", rect: { x: 300, y: 600, w: 40, h: 80 }, trapIds: ["g"] }],
  });
  place(c, 305, 640); run(c, 5);
  place(c, 100, 640); run(c, 5);
  place(c, 305, 640); run(c, 5);
  assert.equal(ev(c, "triggerFired").length, 1);
  assert.equal(ev(c, "gravityFlipped").length, 1);
});

test("GRAVITY_FLIP : inverse la gravité du joueur au déclenchement", () => {
  const c = setup({
    terrain: [...base.terrain, { x: 0, y: 0, w: 1280, h: 40 }],
    traps: [{ id: "g", type: "GRAVITY_FLIP" }],
    triggers: [{ id: "t", rect: { x: 300, y: 380, w: 20, h: 200 }, trapIds: ["g"] }],   // invisible : on ne la touche qu'en SAUTANT
  });
  place(c, 288, 640);                             // 8 px avant la zone : à 210 px/s, on la traverse vite
  run(c, 2);
  assert.equal(c.state.gravityDir, 1);             // au sol : pas de déclenchement
  step(c, JUMP);                                  // saute
  run(c, 15, RIGHT | JUMP);                       // traverse la zone en plein saut (bouton maintenu : saut complet)
  assert.equal(c.state.gravityDir, -1);
  assert.equal(c.state.traps[0].state, "DONE");
  run(c, 120);
  assert.equal(c.state.robot.y, px(40));          // sur le plafond
});

test("LASER : bleu sûr -> clignote (ARMED) -> rouge mortel exactement à warnTicks", () => {
  const c = setup({ traps: [{ id: "l", type: "LASER", rect: { x: 300, y: 600, w: 20, h: 80 }, params: { warnTicks: 20 } }] });
  place(c, 296, 640); c.state.robot.x = px(296);
  run(c, 1);
  assert.equal(c.state.deaths, 0);                 // IDLE : bleu, sûr, même en le touchant
  const T0 = c.state.tick;
  activateTrap(c.state, c.level, 0, c.events);
  while (c.state.tick < T0 + 19) { step(c); assert.equal(c.state.deaths, 0); assert.equal(c.state.traps[0].state, "ARMED"); }
  step(c);                                          // tick T0+20
  assert.equal(c.state.traps[0].state, "ACTIVE");
  assert.equal(c.state.deaths, 1);
  assert.equal(ev(c, "robotDied")[0].cause, "TRAP");
});

test("LASER avec durationTicks : redevient bleu et sûr", () => {
  const c = setup({ traps: [{ id: "l", type: "LASER", rect: { x: 600, y: 600, w: 20, h: 80 }, params: { warnTicks: 5, durationTicks: 30 } }] });
  activateTrap(c.state, c.level, 0, c.events);
  run(c, 6);
  assert.equal(c.state.traps[0].state, "ACTIVE");
  run(c, 30);
  assert.equal(c.state.traps[0].state, "DONE");
  place(c, 596, 640); run(c, 5);
  assert.equal(c.state.deaths, 0);                  // DONE = sûr
});

test("l'état du monde PERSISTE d'une vie à l'autre (reproductible au 2e essai)", () => {
  const c = setup({
    traps: [{ id: "b", type: "CRUMBLE", rect: { x: 600, y: 600, w: 80, h: 40 }, params: { delayTicks: 3 } }, { id: "s", type: "SPIKES", rect: { x: 0, y: 676, w: 5, h: 4 } }],
    triggers: [{ id: "t", rect: { x: 100, y: 600, w: 40, h: 80 }, trapIds: ["b"] }],
  });
  run(c, 10);                                       // le robot au spawn touche le trigger
  assert.equal(c.state.traps[0].state, "DONE");
  step(c, SUICIDE);
  run(c, REPRINT_TICKS + 6);                                       // réimpression + nouvelle vie
  assert.ok(c.state.robot);
  assert.equal(c.state.traps[0].state, "DONE");
  assert.equal(c.state.triggers[0].fired, true);
});

// ===================== PURGE =====================
test("PurgeZone : le robot vivant n'est pas affecté ; la carcasse se dissout après le délai exact", () => {
  const c = setup({ purgeZones: [{ id: "p", rect: { x: 300, y: 600, w: 100, h: 80 }, dissolveDelayTicks: 30 }] });
  place(c, 320, 640);
  run(c, 100);
  assert.equal(c.state.deaths, 0);                   // vivant dans la zone : rien
  step(c, 0); step(c, SUICIDE);
  const k = c.state.carcasses[0];
  const T = c.state.tick;
  assert.equal(k.phase, "DISSOLVING");
  assert.equal(k.phaseEndTick, T + 30);
  while (c.state.tick < T + 29) step(c);
  assert.equal(c.state.carcasses.length, 1);          // encore solide jusqu'au bout
  step(c);
  assert.equal(c.state.carcasses.length, 0);
  const d = ev(c, "carcassDestroyed").find((e) => e.reason === "PURGE");
  assert.equal(d.tick, T + 30);
});

test("PurgeZone : carcasse immunisée (mort Warden) épargnée pendant 60 ticks ; non purgeable jamais touchée", () => {
  const c = setup({ purgeZones: [{ id: "p", rect: { x: 300, y: 600, w: 100, h: 80 }, dissolveDelayTicks: 10 }] });
  place(c, 320, 640);
  run(c, 2);
  convertToCarcass(c.state, "WARDEN", c.events);
  const T = c.state.tick;
  const k = c.state.carcasses[0];
  while (c.state.tick < T + 59) { step(c); assert.equal(k.phase, "SOLID"); }
  step(c);
  assert.equal(k.phase, "DISSOLVING");
  assert.equal(k.immuneUntilTick, T + WARDEN_CARCASS_IMMUNITY_TICKS);

  const d = setup({ purgeZones: [{ id: "p", rect: { x: 300, y: 600, w: 100, h: 80 }, dissolveDelayTicks: 10 }] });
  const k2 = addCarcass(d, 320, 640, { purgeable: false });
  run(d, 200);
  assert.equal(k2.phase, "SOLID");
});

// ===================== NETTOYEURS =====================
test("JANITOR : DORMANT -> HUNTING -> CLEANING -> LEAVING -> HUNTING ; détruit la carcasse, inoffensif pour le robot", () => {
  const c = setup({ cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 700, y: 600 }, speed: 2, detectionRadius: 500, cleanDurationTicks: 60, activation: { type: "TIMER", atTick: 30 } }] });
  const k = addCarcass(c, 400, 640);
  run(c, 29);
  assert.equal(c.state.cleaners[0].state, "DORMANT");
  let guard = 0;
  while (c.state.cleaners[0].state !== "CLEANING" && guard++ < 600) step(c);
  assert.equal(k.phase, "CLEANING");
  assert.equal(k.claimedBy, 1);
  const tClean = c.state.tick;
  assert.equal(c.state.cleaners[0].stateEndTick, tClean + 60);
  // Immobile pendant le nettoyage, carcasse solide ET immobilisée
  const pos = [c.state.cleaners[0].x, c.state.cleaners[0].y];
  run(c, 30);
  assert.deepEqual([c.state.cleaners[0].x, c.state.cleaners[0].y], pos);
  assert.equal(k.phase, "CLEANING");
  place(c, 340, 640);
  const kx = k.x;
  run(c, 20, RIGHT);
  assert.equal(k.x, kx);                              // on ne la pousse pas
  // Fin : fondu court puis destruction (raison CLEANER)
  guard = 0;
  while (c.state.cleaners[0].state !== "LEAVING" && guard++ < 200) step(c);
  assert.equal(k.phase, "DISSOLVING");
  run(c, 20);
  assert.ok(ev(c, "carcassDestroyed").some((e) => e.reason === "CLEANER"));
  guard = 0;
  while (c.state.cleaners[0].state !== "HUNTING" && guard++ < 1000) step(c);
  assert.equal(c.state.cleaners[0].x, c.level.cleaners[0].home.x);   // revenu au poste
  assert.deepEqual(ev(c, "cleanerState").map((e) => e.state), ["HUNTING", "CLEANING", "LEAVING", "HUNTING"]);
  assert.equal(c.state.deaths, 0);                    // jamais de mort causée par le Janitor
});

test("JANITOR : peut déclencher un mécanisme à son passage (firesTriggers)", () => {
  const c = setup({
    traps: [{ id: "g", type: "GRAVITY_FLIP" }],
    triggers: [{ id: "t", rect: { x: 560, y: 560, w: 30, h: 120 }, trapIds: ["g"] }],
    cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 700, y: 600 }, speed: 2, detectionRadius: 500, firesTriggers: true }],
  });
  addCarcass(c, 400, 640);
  run(c, 300);
  assert.equal(ev(c, "triggerFired")[0].by, "JANITOR");
});

test("WARDEN : tue au contact de sa hitbox 'kill' (corps réduit) ; frôler ne tue pas ; carcasse immunisée 60 ticks", () => {
  const mk = () => setup({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 600, y: 600 }, speed: 0 }] });
  const a = mk();
  place(a, 580, 636);                        // bord droit à 604 : recouvre le corps (x>=600) mais PAS la hitbox (x>=606)
  run(a, 3);
  assert.equal(a.state.deaths, 0);
  place(a, 590, 636);                        // bord droit à 614 : dans la hitbox
  step(a);
  assert.equal(a.state.deaths, 1);
  assert.equal(ev(a, "robotDied")[0].cause, "WARDEN");
  assert.equal(a.state.carcasses[0].immuneUntilTick, a.state.tick + WARDEN_CARCASS_IMMUNITY_TICKS);
});

test("WARDEN DORMANT : inoffensif", () => {
  const c = setup({
    triggers: [{ id: "t", rect: { x: 1000, y: 600, w: 10, h: 80 }, trapIds: ["g"] }],
    traps: [{ id: "g", type: "GRAVITY_FLIP" }],
    cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 600, y: 600 }, speed: 0, activation: { type: "TRIGGER", triggerId: "t" } }],
  });
  place(c, 600, 636);
  run(c, 20);
  assert.equal(c.state.deaths, 0);
  assert.equal(c.state.cleaners[0].state, "DORMANT");
});

test("WARDEN : après avoir tué, ne vise pas la carcasse avant la fin de l'immunité (60 ticks)", () => {
  const c = setup({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 600, y: 600 }, speed: 0 }] });
  place(c, 600, 636);
  step(c);                                    // tue
  const T = c.state.tick;
  const id = c.state.carcasses[0].id;
  while (c.state.tick < T + 59) { step(c); assert.notEqual(c.state.cleaners[0].targetId, id); assert.equal(c.state.cleaners[0].state, "HUNTING"); }
  step(c);
  assert.equal(c.state.cleaners[0].state, "CLEANING");
  assert.equal(c.state.cleaners[0].targetId, id);
});

test("WARDEN : immobile pendant CLEANING, le joueur passe à distance sans mourir", () => {
  const c = setup({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 600, y: 560 }, speed: 3, detectionRadius: 400, cleanDurationTicks: 300 }] });
  addCarcass(c, 700, 640);
  let guard = 0;
  while (c.state.cleaners[0].state !== "CLEANING" && guard++ < 400) step(c);
  assert.equal(c.state.cleaners[0].state, "CLEANING");
  const w = c.state.cleaners[0];
  place(c, 300, 640);
  run(c, 60, RIGHT);                           // le robot court vers lui mais s'arrête avant le contact
  assert.equal(c.state.deaths, 0);
  assert.equal(w.state, "CLEANING");
});

test("WARDEN : spawnSafeRadius, il n'entre jamais dans le périmètre du spawn et ne tue pas dedans", () => {
  const c = setup({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 400, y: 550 }, speed: 2, detectionRadius: 2000, targetPriority: "PLAYER_ONLY", spawnSafeRadius: 200 }] });
  const sc = { x: px(100) + px(24) / 2, y: px(640) + px(40) / 2 };
  const R = px(200);
  let minD = Infinity;
  for (let i = 0; i < 700; i++) {
    step(c);
    const cs = c.state.cleaners[0], lv = c.level.cleaners[0];
    const d = Math.hypot(cs.x + lv.w / 2 - sc.x, cs.y + lv.h / 2 - sc.y);
    minD = Math.min(minD, d);
  }
  assert.ok(minD >= R, `distance min ${minD / 16}px < 200px`);
  assert.equal(c.state.deaths, 0);
  // Et même si on force un chevauchement dans la zone de sécurité : pas de mort injuste.
  c.state.cleaners[0].x = c.state.robot.x; c.state.cleaners[0].y = c.state.robot.y;
  run(c, 3);
  assert.equal(c.state.deaths, 0);
});

test("priorités de cible : CARCASS_FIRST / PLAYER_FIRST / PLAYER_ONLY / CARCASS_ONLY", () => {
  const target = (priority, withCarcass = true) => {
    const c = setup({ cleaners: [{ id: "w", behavior: "WARDEN", home: { x: 600, y: 560 }, speed: 0, detectionRadius: 300, targetPriority: priority }] });
    place(c, 560, 640);                                    // joueur à ~89 px
    const k = withCarcass ? addCarcass(c, 700, 640) : null; // carcasse à ~116 px (plus loin)
    run(c, 2);
    return { id: c.state.cleaners[0].targetId, k };
  };
  let r = target("CARCASS_FIRST");   assert.equal(r.id, r.k.id);
  r = target("PLAYER_FIRST");        assert.equal(r.id, -1);
  r = target("PLAYER_ONLY");         assert.equal(r.id, -1);
  r = target("CARCASS_ONLY");        assert.equal(r.id, r.k.id);
  r = target("CARCASS_ONLY", false); assert.equal(r.id, null);   // ignore le joueur
});

test("verrou de cible : deux Nettoyeurs ne visent jamais la même carcasse", () => {
  const c = setup({ cleaners: [
    { id: "j1", behavior: "JANITOR", home: { x: 500, y: 600 }, speed: 0, detectionRadius: 400 },
    { id: "j2", behavior: "JANITOR", home: { x: 540, y: 600 }, speed: 0, detectionRadius: 400 },
  ] });
  const k = addCarcass(c, 600, 640);
  run(c, 5);
  const ids = c.state.cleaners.map((s) => s.targetId);
  assert.equal(ids.filter((x) => x === k.id).length, 1);
  assert.equal(ids.filter((x) => x === null).length, 1);
  assert.equal(k.claimedBy, 1);
});

test("cible disparue : retour en chasse (pendant HUNTING comme pendant CLEANING)", () => {
  const c = setup({ cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 700, y: 600 }, speed: 1, detectionRadius: 600, cleanDurationTicks: 100 }] });
  const k = addCarcass(c, 400, 640);
  run(c, 5);
  assert.equal(c.state.cleaners[0].targetId, k.id);
  destroyCarcass(c.state, k, "TEST", c.events);          // détruite en route (quota, purge...)
  run(c, 2);
  assert.equal(c.state.cleaners[0].targetId, null);
  assert.equal(c.state.cleaners[0].state, "HUNTING");
  const k2 = addCarcass(c, 740, 640);
  let guard = 0;
  while (c.state.cleaners[0].state !== "CLEANING" && guard++ < 300) step(c);
  assert.equal(c.state.cleaners[0].state, "CLEANING");
  destroyCarcass(c.state, k2, "TEST", c.events);         // détruite pendant le nettoyage
  run(c, 2);
  assert.equal(c.state.cleaners[0].state, "HUNTING");
});

test("le monde tourne pendant la réimpression (le Nettoyeur continue de travailler)", () => {
  const c = setup({ cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 700, y: 600 }, speed: 2, detectionRadius: 600 }] });
  const x0 = c.state.cleaners[0].x;
  addCarcass(c, 300, 640);
  step(c, SUICIDE);                                     // début de réimpression
  assert.equal(c.state.phase, "REPRINTING");
  run(c, 10);
  assert.notEqual(c.state.cleaners[0].x, x0);
});
