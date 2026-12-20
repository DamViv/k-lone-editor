import test from "node:test";
import assert from "node:assert/strict";
import { px, RUN_SPEED, PUSH_CHAIN_MAX, GAME_RULES, ROBOT_W, ROBOT_H } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { hashState } from "../src/core/state.js";
import { createGame, stepGame } from "../src/core/game.js";
import { flipGravity } from "../src/core/robot.js";

const R = (x, y, w, h) => ({ x: px(x), y: px(y), w: px(w), h: px(h) });
const { LEFT, RIGHT, JUMP, SUICIDE } = INPUT;

function mk(terrain, spawn = { x: 100, y: 640 }) {
  return {
    width: px(1280), seed: 9, spawn: { x: px(spawn.x), y: px(spawn.y) },
    exit: R(1200, 100, 20, 20),
    terrain: terrain || [R(0, 680, 1280, 40), R(0, 0, 20, 720), R(1260, 0, 20, 720)],
  };
}
function setup(level = mk()) {
  const events = [];
  return { level, state: createGame(level, events), events };
}
const step = (c, i = 0) => stepGame(c.state, c.level, i, c.events);
const run = (c, n, i = 0) => { for (let k = 0; k < n; k++) step(c, i); };
let nid = 500;
// Carcasse posée à la main (au repos), comme celles que crée une mort.
function addCarcass(c, x, y, extra = {}) {
  const k = { id: nid++, chassis: "RUNNER", x: px(x), y: px(y), w: px(ROBOT_W / 16), h: px(ROBOT_H / 16),
    bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, pushable: true,
    phase: "SOLID", phaseEndTick: -1, ...extra };
  c.state.carcasses.push(k);
  return k;
}
const bottom = (k) => (k.y + k.h) / 16;

test("sacrifice EN L'AIR : la carcasse tombe jusqu'au sol (plus de corps suspendu)", () => {
  const c = setup();
  run(c, 2);
  step(c, JUMP);
  run(c, 10, 0);                       // en plein saut
  assert.equal(c.state.robot.onGround, false);
  step(c, SUICIDE);
  const k = c.state.carcasses[0];
  const y0 = k.y;
  run(c, 3);
  assert.ok(k.y > y0, "elle doit commencer à tomber");
  run(c, 60);
  assert.equal(bottom(k), 680);        // posée sur le sol
  assert.equal(k.vy, 0);
});

test("sacrifice en l'air au-dessus d'une plateforme : elle se pose DESSUS", () => {
  const c = setup(mk([R(0, 680, 1280, 40), R(0, 0, 20, 720), R(1260, 0, 20, 720), R(60, 560, 200, 20)]));
  c.state.robot.x = px(100); c.state.robot.y = px(300);   // robot en l'air au-dessus de la plateforme
  step(c, SUICIDE);
  run(c, 80);
  assert.equal(bottom(c.state.carcasses[0]), 560);
});

test("les carcasses s'empilent", () => {
  const c = setup();
  const a = addCarcass(c, 400, 640);
  const b = addCarcass(c, 404, 200);   // tombe sur la première
  run(c, 80);
  assert.equal(bottom(a), 680);
  assert.equal(bottom(b), 640);
});

test("une carcasse qui tombe sur le robot vivant ne le tue pas et ne le bloque pas", () => {
  const c = setup();
  run(c, 2);
  const x0 = c.state.robot.x;
  addCarcass(c, x0 / 16, 200);         // directement au-dessus de lui
  run(c, 80);
  assert.ok(c.state.robot);
  assert.equal(c.state.deaths, 0);
  run(c, 10, RIGHT);                   // il peut repartir
  assert.ok(c.state.robot.x > x0);
});

test("pousser : la carcasse avance avec le robot, collée devant lui", () => {
  const c = setup();
  const k = addCarcass(c, 200, 640);
  run(c, 2);
  const x0 = k.x;
  while (c.state.robot.x + c.state.robot.w < k.x) step(c, RIGHT);  // rejoint la carcasse
  const kx = k.x;
  run(c, 20, RIGHT);
  assert.equal(k.x, kx + 20 * RUN_SPEED);                          // poussée à la vitesse du robot
  assert.equal(c.state.robot.x + c.state.robot.w, k.x);             // reste collée
  assert.ok(k.x > x0);
});

test("pousser vers la gauche aussi", () => {
  const c = setup(mk(null, { x: 700, y: 640 }));
  const k = addCarcass(c, 500, 640);
  run(c, 2);
  run(c, 100, LEFT);
  assert.ok(k.x < px(500));
  assert.equal(c.state.robot.x, k.x + k.w);
});

test("poussée bloquée par un mur : ni la carcasse ni le robot ne traversent", () => {
  const c = setup(mk([R(0, 680, 1280, 40), R(0, 0, 20, 720), R(1260, 0, 20, 720), R(400, 500, 40, 180)]));
  const k = addCarcass(c, 300, 640);
  run(c, 2);
  run(c, 200, RIGHT);
  assert.equal(k.x + k.w, px(400));                 // collée au mur
  assert.equal(c.state.robot.x + c.state.robot.w, k.x);
});

// Règle du POIDS DE POUSSÉE (13/12/2026) : un COUREUR (poids 3) pousse UN cadavre de COUREUR (3), pas deux (6).
// (Avant : jusqu'à PUSH_CHAIN_MAX = 3 carcasses. La limite de corps de front existe toujours, mais le poids bloque avant elle.)
test("poussée en chaîne : un COUREUR pousse un cadavre de COUREUR, pas deux (poids 3 + 3 > 3)", () => {
  const chain = (n) => {
    const c = setup(mk(null, { x: 100, y: 640 }));
    const ks = [];
    for (let i = 0; i < n; i++) ks.push(addCarcass(c, 200 + i * 24, 640)); // collées bout à bout
    run(c, 2);
    run(c, 150, RIGHT);
    return ks.map((k) => k.x);
  };
  const initial = (n) => Array.from({ length: n }, (_, i) => px(200 + i * 24));
  const ok = chain(1);
  assert.ok(ok[0] > initial(1)[0], "un seul cadavre : il avance");
  const tooMany = chain(2);
  assert.deepEqual(tooMany, initial(2)); // trop lourd : rien ne bouge
});

// Le champ historique `pushable` reste dans l'état (hashes) mais n'est PLUS lu : seul le poids décide (13/12/2026).
test("poussée : le champ pushable n'est plus lu ; un cadavre de BLINDÉ (poids 4) bloque un COUREUR (3)", () => {
  const c = setup();
  const k = addCarcass(c, 200, 640, { pushable: false });   // cadavre de COUREUR marqué « non poussable » : poussé quand même
  run(c, 2);
  run(c, 100, RIGHT);
  assert.ok(k.x > px(200), "poids 3 contre 3 : poussé");
  const d = setup();
  const s = addCarcass(d, 200, 640 - 8, { chassis: "SHIELD", w: px(32), h: px(48), pushable: true });
  run(d, 30);
  run(d, 100, RIGHT);
  assert.equal(s.x, px(200), "poids 4 > 3 : immobile");
  assert.equal(d.state.robot.x + d.state.robot.w, s.x);
});

test("on peut sauter sur une carcasse (plateforme) et la pousser ensuite de côté", () => {
  const c = setup();
  const k = addCarcass(c, 220, 640);
  run(c, 2);
  while (c.state.robot.x + c.state.robot.w < k.x) step(c, RIGHT);
  step(c, RIGHT | JUMP);
  run(c, 40, RIGHT);                                 // saute par-dessus / sur la carcasse
  assert.ok(c.state.robot.onGround || c.state.robot.y + c.state.robot.h <= px(640) + 1);
  assert.ok(c.state.robot);
  assert.equal(c.state.deaths, 0);
});

test("pousser une carcasse dans le vide : elle tombe, sort du monde et est détruite (FALL)", () => {
  const c = setup(mk([R(0, 680, 400, 40), R(0, 0, 20, 720), R(600, 680, 680, 40)])); // fosse 400..600
  const k = addCarcass(c, 380, 640);
  c.state.robot.x = px(350); c.state.robot.y = px(640);
  run(c, 90, RIGHT);
  assert.equal(c.state.carcasses.length, 0);
  assert.equal(c.events.filter((e) => e.type === "carcassDestroyed" && e.reason === "FALL").length, 1);
});

test("pousser une carcasse dans un trou à fond : elle se pose au fond", () => {
  // Fosse 400..520 avec un fond à y=680 -> sol plus bas : zone 400..520 est à 680 ; le reste est une marche à 600.
  const c = setup(mk([R(0, 600, 400, 120), R(400, 680, 120, 40), R(520, 600, 760, 120), R(0, 0, 20, 720), R(1260, 0, 20, 720)],
    { x: 100, y: 560 }));
  const k = addCarcass(c, 370, 560);
  run(c, 2);
  run(c, 120, RIGHT);
  assert.equal(bottom(k), 680);
  assert.ok(k.x >= px(400) && k.x + k.w <= px(520));
});

test("effet Jenga : pousser la carcasse du bas fait tomber celle du dessus", () => {
  const c = setup();
  const bas = addCarcass(c, 300, 640);
  const haut = addCarcass(c, 300, 600);
  c.state.robot.x = px(260); c.state.robot.y = px(640);
  run(c, 3);
  run(c, 40, RIGHT);                                  // pousse celle du bas
  assert.ok(bas.x > px(300));
  run(c, 60);
  assert.equal(bottom(haut), 680);                    // la haute est retombée au sol (ou sur la basse)
});

test("gravité inversée du joueur : les carcasses tombent TOUJOURS vers le bas (règle par défaut)", () => {
  const c = setup();
  const k = addCarcass(c, 400, 640);
  run(c, 2);
  flipGravity(c.state, c.events);
  run(c, 60);
  assert.equal(bottom(k), 680);
});

test("règle carcassFollowsPlayerGravity=true : elles suivent l'inversion", () => {
  GAME_RULES.carcassFollowsPlayerGravity = true;
  try {
    const c = setup(mk([R(0, 680, 1280, 40), R(0, 0, 1280, 40), R(0, 0, 20, 720), R(1260, 0, 20, 720)]));
    const k = addCarcass(c, 400, 640);
    run(c, 2);
    flipGravity(c.state, c.events);
    run(c, 120);
    assert.equal(k.y, px(40));                         // collée au plafond
  } finally { GAME_RULES.carcassFollowsPlayerGravity = false; }
});

test("déterminisme : poussées + chutes, 5 exécutions identiques", () => {
  const sim = () => {
    const c = setup();
    for (let t = 0; t < 1200; t++) {
      let i = ((t >> 4) % 4 < 2) ? RIGHT : LEFT;
      if (t % 29 === 0) i |= JUMP;
      if (t % 151 === 150) i |= SUICIDE;
      step(c, i);
    }
    return hashState({ s: c.state, e: c.events });
  };
  const hs = new Set([sim(), sim(), sim(), sim(), sim()]);
  assert.equal(hs.size, 1);
});
