import test from "node:test";
import assert from "node:assert/strict";
import {
  px, RUN_SPEED, JUMP_SPEED, COYOTE_TICKS, JUMP_BUFFER_TICKS,
  WARDEN_CARCASS_IMMUNITY_TICKS, ROBOT_W, ROBOT_H,
} from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { CHASSIS } from "../src/core/chassis.js";
import { createInitialState, cloneState, hashState } from "../src/core/state.js";
import { spawnRobot, stepRobot, flipGravity, convertToCarcass, checkFall } from "../src/core/robot.js";

const R = (x, y, w, h) => ({ x: px(x), y: px(y), w: px(w), h: px(h) });
const { LEFT, RIGHT, JUMP, SUICIDE } = INPUT;

// Salle : sol (y=680), plafond (bas à y=40), murs.
function room(extraTerrain = []) {
  return {
    width: px(1280), seed: 7, spawn: { x: px(100), y: px(640) },
    terrain: [R(0, 680, 1280, 40), R(0, 0, 1280, 40), R(0, 0, 20, 720), R(1260, 0, 20, 720), ...extraTerrain],
  };
}
// Robot posé sur le sol de la salle : haut = 680 - 40 = 640 px.
function setup(level = room(), spawn = { x: px(100), y: px(640) }) {
  level.spawn = spawn;
  const state = createInitialState(level);
  spawnRobot(state, level);
  return { level, state, events: [] };
}
function tick(ctx, input = 0) { ctx.state.tick++; stepRobot(ctx.state, ctx.level, input, ctx.events); }
function run(ctx, n, input = 0) { for (let i = 0; i < n; i++) tick(ctx, input); }
const jumps = (ctx) => ctx.events.filter((e) => e.type === "jump").length;

test("spawn : robot vivant au point d'apparition, sans saut automatique", () => {
  const c = setup();
  assert.equal(c.state.robot.alive, true);
  assert.equal(c.state.robot.x, px(100));
  run(c, 5, JUMP); // JUMP maintenu depuis la réimpression : pas de saut
  assert.equal(jumps(c), 0);
});

test("course : droite et gauche à RUN_SPEED, orientation mise à jour", () => {
  const c = setup();
  run(c, 1); // se pose
  const x0 = c.state.robot.x;
  run(c, 10, RIGHT);
  assert.equal(c.state.robot.x, x0 + 10 * RUN_SPEED);
  assert.equal(c.state.robot.facing, 1);
  run(c, 4, LEFT);
  assert.equal(c.state.robot.x, x0 + 6 * RUN_SPEED);
  assert.equal(c.state.robot.facing, -1);
});

test("course : un mur arrête le robot (vx remis à 0)", () => {
  const c = setup();
  run(c, 400, RIGHT);
  assert.equal(c.state.robot.x + c.state.robot.w, px(1260)); // collé au mur droit
});

test("saut : hauteur ~105 px, retombe au même endroit, un seul saut", () => {
  const c = setup();
  run(c, 2);
  const yGround = c.state.robot.y;
  tick(c, JUMP); // front montant
  let minY = c.state.robot.y;
  for (let i = 0; i < 80; i++) { tick(c, JUMP); minY = Math.min(minY, c.state.robot.y); }   // bouton maintenu : saut complet, sans rebond
  const heightPx = (yGround - minY) / 16;
  assert.ok(heightPx >= 100 && heightPx <= 110, `hauteur ${heightPx}`);
  assert.equal(c.state.robot.y, yGround);
  assert.equal(c.state.robot.onGround, true);
  assert.equal(jumps(c), 1);
});

/** Saute en gardant SAUT appuyé pendant `holdTicks` ticks ; renvoie hauteur (px), ticks de montée et de descente. */
function jumpProfile(holdTicks) {
  const c = setup();
  run(c, 2);
  const yGround = c.state.robot.y;
  let minY = yGround, apexTick = 0, t = 0;
  tick(c, JUMP); t++;
  while (!c.state.robot.onGround && t < 200) {
    tick(c, t < holdTicks ? JUMP : 0); t++;
    if (c.state.robot.y < minY) { minY = c.state.robot.y; apexTick = t; }
  }
  return { height: (yGround - minY) / 16, up: apexTick, down: t - apexTick, landedY: c.state.robot.y, yGround };
}

test("saut variable : un tap fait un PETIT saut (~1 tuile), l'appui maintenu le saut complet ; entre les deux, ça monte avec la durée", () => {
  const tap = jumpProfile(1), mid = jumpProfile(6), full = jumpProfile(99);
  assert.ok(tap.height >= 40 && tap.height <= 50, `tap ${tap.height}`);   // assez pour monter sur un cadavre (40 px)
  assert.ok(full.height >= 100 && full.height <= 110, `complet ${full.height}`);
  assert.ok(tap.height < mid.height && mid.height < full.height, `${tap.height} < ${mid.height} < ${full.height}`);
  for (const p of [tap, mid, full]) assert.equal(p.landedY, p.yGround, "retombe toujours au sol");
});

test("gravité asymétrique : on retombe plus vite qu'on ne monte (le robot ne flotte pas)", () => {
  const full = jumpProfile(99);
  assert.ok(full.down < full.up, `descente ${full.down} ticks < montée ${full.up} ticks`);
  assert.ok(full.up + full.down <= 38, `temps de vol ${full.up + full.down} ticks (0,6 s max)`);
});

test("course : 210 px/s pour le COUREUR", () => {
  assert.equal(RUN_SPEED, px(3.5));
});

test("saut : maintenir SAUT ne rebondit pas en boucle (front montant requis)", () => {
  const c = setup();
  run(c, 2);
  run(c, 300, JUMP);
  assert.equal(jumps(c), 1);
});

test("coyote time : saut permis COYOTE_TICKS ticks après le bord, pas un de plus", () => {
  const attempt = (k) => {
    // Plateforme finissant à x=300, vide ensuite (chute = mort, mais on teste juste le saut).
    const level = room();
    level.terrain = [R(0, 600, 300, 80), R(0, 0, 1280, 40)];
    const c = setup(level, { x: px(250), y: px(560) });
    run(c, 2);                              // se pose
    let guard = 0;
    while (c.state.robot.onGround && guard++ < 100) tick(c, RIGHT); // marche jusqu'à quitter le bord
    run(c, k - 1, RIGHT);                   // k-1 ticks en l'air
    const before = jumps(c);
    tick(c, RIGHT | JUMP);                  // appui au k-ième tick d'air
    return jumps(c) === before + 1;
  };
  assert.equal(attempt(1), true);
  assert.equal(attempt(COYOTE_TICKS), true);
  assert.equal(attempt(COYOTE_TICKS + 1), false);
});

test("jump buffer : un appui juste avant l'atterrissage est mémorisé (et pas trop tôt)", () => {
  // Robot lâché en l'air, vy=0. On repère le tick d'atterrissage L par une exécution à blanc.
  const make = () => setup(room(), { x: px(100), y: px(400) });
  const dry = make();
  let L = -1;
  for (let i = 0; i < 200 && L < 0; i++) { tick(dry, 0); if (dry.state.robot.onGround) L = i; }
  assert.ok(L > 10);
  const pressAt = (p) => {
    const c = make();
    for (let i = 0; i < L + 20; i++) tick(c, i === p ? JUMP : 0); // simple impulsion
    return jumps(c);
  };
  assert.equal(pressAt(L - (JUMP_BUFFER_TICKS - 2)), 1); // dans la fenêtre
  assert.equal(pressAt(L - JUMP_BUFFER_TICKS - 3), 0);   // trop tôt : oublié
});

test("pas de double saut en l'air", () => {
  const c = setup();
  run(c, 2);
  tick(c, JUMP);
  run(c, 15, 0);   // en plein vol
  tick(c, JUMP);   // 2e appui en l'air
  run(c, 3, 0);
  assert.equal(jumps(c), 1);
});

test("gravité inversée : le robot 'tombe' au plafond ; son saut part vers le bas", () => {
  const c = setup();
  run(c, 2);
  flipGravity(c.state, c.events);
  assert.equal(c.state.robot.onGround, false);
  run(c, 120, 0);
  assert.equal(c.state.robot.y, px(40));      // collé au plafond
  assert.equal(c.state.robot.onGround, true);
  tick(c, 0); tick(c, JUMP);
  assert.ok(c.state.robot.vy > 0, "le saut doit aller vers le bas à l'écran");
});

test("inversion en plein saut : vy remise à 0, pas de saut en coyote", () => {
  const c = setup();
  run(c, 2);
  tick(c, JUMP);
  run(c, 5, 0);
  assert.ok(c.state.robot.vy < 0);
  flipGravity(c.state, c.events);
  assert.equal(c.state.robot.vy, 0);
  assert.equal(c.state.robot.coyoteTicks, 0);
  assert.equal(c.state.gravityDir, -1);
});

test("inversion alors que le robot est sur une carcasse : il la quitte, carcasse inchangée", () => {
  const c = setup(room([R(400, 640, 40, 40)])); // bloc sur le sol (équivalent carcasse)
  c.state.robot.x = px(404); c.state.robot.y = px(300);
  c.state.carcasses.push({ id: 99, x: px(400), y: px(640), w: px(40), h: px(40) });
  c.level.terrain.pop(); // le bloc ci-dessus est remplacé par la vraie carcasse
  run(c, 150, 0);
  assert.equal(c.state.robot.y + c.state.robot.h, px(640)); // posé sur la carcasse
  const before = JSON.stringify(c.state.carcasses[0]);
  flipGravity(c.state, c.events);
  run(c, 150, 0);
  assert.equal(c.state.robot.y, px(40));
  assert.equal(JSON.stringify(c.state.carcasses[0]), before);
});

test("mort (SUICIDE) : carcasse figée à la place du robot, événement émis", () => {
  const c = setup();
  run(c, 20, RIGHT);
  const { x, y } = c.state.robot;
  tick(c, SUICIDE);
  assert.equal(c.state.robot, null);
  assert.equal(c.state.carcasses.length, 1);
  const k = c.state.carcasses[0];
  assert.deepEqual([k.x, k.y, k.w, k.h], [x, y, ROBOT_W, ROBOT_H]);
  assert.equal(k.purgeable, true);
  assert.equal(k.immuneUntilTick, 0);
  assert.equal(k.claimedBy, null);
  assert.equal(k.phase, "SOLID");
  const ev = c.events.find((e) => e.type === "robotDied");
  assert.equal(ev.cause, "SELF");
  assert.equal(ev.carcassId, k.id);
});

test("la carcasse est solide : un nouveau robot peut se tenir dessus", () => {
  const c = setup();
  run(c, 20, RIGHT);
  tick(c, SUICIDE);
  const k = c.state.carcasses[0];
  c.state.spawn = { x: k.x, y: px(300) };   // le point d'apparition vient de l'état (checkpoints)
  spawnRobot(c.state, c.level);
  run(c, 150, 0);
  assert.equal(c.state.robot.y + c.state.robot.h, k.y);
  assert.equal(c.state.robot.onGround, true);
});

test("mort par Warden : 60 ticks d'immunité pour la carcasse", () => {
  const c = setup();
  run(c, 3);
  c.state.tick = 200;
  const k = convertToCarcass(c.state, "WARDEN", c.events);
  assert.equal(k.immuneUntilTick, 200 + WARDEN_CARCASS_IMMUNITY_TICKS);
});

test("plusieurs morts dans le même tick : une seule carcasse, la 1re cause gagne", () => {
  const c = setup();
  run(c, 3);
  const a = convertToCarcass(c.state, "TRAP", c.events);
  const b = convertToCarcass(c.state, "WARDEN", c.events);
  assert.ok(a);
  assert.equal(b, null);
  assert.equal(c.state.carcasses.length, 1);
  assert.equal(c.events.filter((e) => e.type === "robotDied").length, 1);
  assert.equal(c.events.find((e) => e.type === "robotDied").cause, "TRAP");
});

test("mort par chute : trou dans le sol, puis en gravité inversée vers le haut", () => {
  const level = room();
  level.terrain = [R(0, 680, 200, 40), R(400, 680, 880, 40)]; // trou de 200 à 400, pas de plafond
  const c = setup(level, { x: px(150), y: px(640) });
  let fell = null;
  for (let i = 0; i < 300 && !fell; i++) { tick(c, RIGHT); fell = checkFall(c.state, c.level, c.events); }
  assert.ok(fell);
  assert.equal(c.events.find((e) => e.type === "robotDied").cause, "FALL");

  const level2 = room(); level2.terrain = [R(0, 680, 1280, 40)]; // pas de plafond
  const d = setup(level2);
  run(d, 2);
  flipGravity(d.state, d.events);
  let fell2 = null;
  for (let i = 0; i < 300 && !fell2; i++) { tick(d, 0); fell2 = checkFall(d.state, d.level, d.events); }
  assert.ok(fell2, "chute vers le haut");
});

test("châssis : hooks onDeath / isPurgeable branchables sans toucher au moteur", () => {
  CHASSIS.TEST_SHIELD = {
    id: "TEST_SHIELD", w: ROBOT_W, h: ROBOT_H, speed: RUN_SPEED, jump: JUMP_SPEED, mass: 9,
    onDeath(state, robot, cause, carcass) { state.deaths += 100; carcass.h *= 2; },
    isPurgeable: () => false,
  };
  try {
    const level = room();
    level.spawn = { x: px(100), y: px(300) };
    const state = createInitialState(level);
    spawnRobot(state, level, "TEST_SHIELD");
    const k = convertToCarcass(state, "SELF", []);
    assert.equal(k.purgeable, false);
    assert.equal(k.h, ROBOT_H * 2);
    assert.equal(state.deaths, 100);
  } finally { delete CHASSIS.TEST_SHIELD; }
});

// --- Déterminisme -----------------------------------------------------------
// Entrées scriptées (formule entière sur le tick) : course, sauts, suicides, inversions.
function scriptedInput(t) {
  let i = 0;
  if ((t >> 5) % 3 === 0) i |= RIGHT; else if ((t >> 5) % 3 === 1) i |= LEFT;
  if (t % 37 === 0 || t % 37 === 1) i |= JUMP;
  if (t % 211 === 210) i |= SUICIDE;
  return i;
}
function simulate(ticks, split = -1) {
  const level = room([R(300, 560, 120, 20), R(600, 440, 120, 20)]);
  level.spawn = { x: px(100), y: px(640) };
  let state = createInitialState(level);
  const events = [];
  spawnRobot(state, level);
  for (let t = 0; t < ticks; t++) {
    if (t === split) state = cloneState(state);           // on clone en cours de route
    state.tick++;
    if (t === 400) flipGravity(state, events);
    if (t === 520) flipGravity(state, events);
    if (!state.robot) spawnRobot(state, level);            // réimpression instantanée (test)
    stepRobot(state, level, scriptedInput(t), events);
    checkFall(state, level, events);
  }
  return { state, events };
}

test("déterminisme : 1500 ticks x5 = même hash", () => {
  const hs = new Set();
  for (let i = 0; i < 5; i++) hs.add(hashState(simulate(1500).state));
  assert.equal(hs.size, 1);
});

test("clone en cours de partie : la suite donne le même résultat", () => {
  assert.equal(hashState(simulate(1500, 700).state), hashState(simulate(1500).state));
});

test("déterminisme : hash de référence (golden)", () => {
  const h = hashState(simulate(1500).state);
  assert.equal(h, GOLDEN);
});
// Si cette valeur change, le comportement du robot a changé (voulu ou non).
// Phase 4 : 680807544 -> 156515387 UNIQUEMENT parce que l'état a gagné 2 champs (prevSuicide, winTick) ;
// sans ces champs le hash est resté 680807544 (vérifié) : le robot n'a pas changé.
// Phase 4 bis : 156515387 -> 180345051, changement VOULU (le robot POUSSE désormais les carcasses).
// Brique "mécaniques réactives" : 180345051 -> 3223095705 UNIQUEMENT car l'état a gagné des champs
// (spawn, plates, checkpoints...) ; sans eux le hash est resté 180345051 (vérifié).
// Corps multiples : 3223095705 -> 58665990 UNIQUEMENT car l'état a gagné des champs (nextChassis, prevSwap,
// carcass.mass) ; sans eux le hash est resté 3223095705 (vérifié).
// champ d'état prevSelect (choix direct du corps) ; vérifié : hash d'origine retrouvé sans ce champ : 58665990 -> 3651646289.
// champs d'état printer/prevPrinter (choix de l'imprimante) ; vérifié : valeur d'origine retrouvée sans eux : 3651646289 -> 1495670644.
// champs d'état transit / gateLock (portails et inverseurs) ; vérifié : valeur d'origine retrouvée sans eux : 1495670644 -> 834011641.
// physique nerveuse (course 3,5 px/tick, gravité de descente 0,875, saut variable, réimpression 0,6 s) ; aucun champ d'état ajouté (forme de l'état comparée à l'ancienne version : identique) : 834011641 -> 2063202151.
// poids de poussée (13/12/2026 ; aucun champ d'état ajouté) : comparé tick par tick avec l'ancien moteur (agent/equipe), le 1er état différent est au pas 1296,
// pendant la 1re poussée modifiée (un COUREUR pousse 2 cadavres de COUREUR : le 2e est bloqué). Aucune autre différence : 2063202151 -> 347073563.
const GOLDEN = 347073563;
