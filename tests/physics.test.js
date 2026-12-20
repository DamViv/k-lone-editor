import test from "node:test";
import assert from "node:assert/strict";
import { px } from "../src/core/constants.js";
import { LAYER, DETECTS, detects } from "../src/core/layers.js";
import {
  rectsOverlap, collectSolids, queryOverlaps, moveX, moveY, moveBody, isGrounded, integrateBody,
} from "../src/core/physics.js";
import { hashState } from "../src/core/state.js";

const R = (x, y, w, h) => ({ x: px(x), y: px(y), w: px(w), h: px(h) });
const body = (x, y, w = 24, h = 40) => ({ ...R(x, y, w, h), vx: 0, vy: 0 });
const G = 8;            // gravité de test : 0,5 px/tick²
const MAXFALL = px(14); // vitesse de chute max de test

// --- Scénario déterministe réutilisé par plusieurs tests --------------------
// Salle 1280x720 : sol, plafond, un mur, une carcasse plateforme.
function makeWorld() {
  const level = { terrain: [R(0, 680, 1280, 40), R(0, 0, 1280, 40), R(900, 400, 40, 280)] };
  const state = { carcasses: [R(400, 640, 40, 40)] };
  return { level, state };
}
function runScenario(ticks) {
  const { level, state } = makeWorld();
  const b = body(100, 600);
  let dir = 1;
  for (let t = 0; t < ticks; t++) {
    if (t === 300) dir = -1;                       // inversion de gravité au tick 300
    const solids = collectSolids(level, state, LAYER.ROBOT);
    b.vx = (t % 90 < 45 ? 1 : -1) * px(2.5);       // va-et-vient
    const grounded = isGrounded(b, dir, solids);
    if (grounded && t % 50 === 0) b.vy = -dir * px(9); // saut périodique (vers "le haut" de la gravité)
    integrateBody(b, dir, G, MAXFALL, solids);
  }
  return { b, dir };
}

test("rectsOverlap : bords collés ne se chevauchent pas", () => {
  assert.equal(rectsOverlap(R(0, 0, 10, 10), R(10, 0, 10, 10)), false);
  assert.equal(rectsOverlap(R(0, 0, 10, 10), R(9.9375, 0, 10, 10)), true);
});

test("chute : se pose pile sur le sol, grounded, vy = 0", () => {
  const { level, state } = makeWorld();
  const b = body(100, 100);
  let r;
  for (let i = 0; i < 200; i++) r = integrateBody(b, 1, G, MAXFALL, collectSolids(level, state, LAYER.ROBOT));
  assert.equal(b.y + b.h, px(680));
  assert.equal(r.grounded, true);
  assert.equal(b.vy, 0);
});

test("pas de traversée : vitesse énorme contre une plateforme de 1 px", () => {
  const thin = [R(0, 500, 200, 1)];
  const b = body(50, 100);
  b.vy = px(500); // 500 px en un tick (la plateforme est à 360 px)
  const hit = moveBody(b, 0, b.vy, thin).hitY;
  assert.equal(hit, 1);
  assert.equal(b.y + b.h, px(500));
});

test("bord : avancer exactement jusqu'au mur = pas de blocage, puis blocage", () => {
  const wall = [R(100, 0, 20, 200)];
  const b = body(76, 50); // bord droit à 100 = collé au mur dans 0 px
  assert.equal(moveX(b, px(0), wall), 0);
  const b2 = body(60, 50); // bord droit à 84 : 16 px de gap
  assert.equal(moveX(b2, px(16), wall), 0);        // arrive pile, pas bloqué
  assert.equal(b2.x + b2.w, px(100));
  assert.equal(moveX(b2, px(5), wall), 1);         // maintenant bloqué
  assert.equal(b2.x + b2.w, px(100));
});

test("bord : mur à gauche, même comportement", () => {
  const wall = [R(0, 0, 20, 200)];
  const b = body(30, 50);
  assert.equal(moveX(b, -px(50), wall), -1);
  assert.equal(b.x, px(20));
});

test("coin : frôler le coin d'un bloc (bords collés en Y) ne bloque pas", () => {
  const block = [R(100, 100, 50, 50)];
  const b = body(60, 60, 24, 40); // bas à y=100 : collé au dessus du bloc, pas dedans
  assert.equal(moveX(b, px(200), block), 0);
  assert.equal(b.x, px(260));
});

test("glissement : bloqué en X, libre en Y", () => {
  const wall = [R(100, 0, 20, 200), R(0, 300, 400, 20)];
  const b = body(60, 50);
  b.vx = px(5); b.vy = px(5);
  const r = moveBody(b, b.vx, b.vy, wall);
  assert.equal(r.hitX, 0);          // 5 px : pas encore au mur
  const b2 = body(75, 50);
  const r2 = moveBody(b2, px(10), px(5), wall);
  assert.equal(r2.hitX, 1);
  assert.equal(b2.y, px(55));       // Y a continué
});

test("solide déjà chevauchant : ignoré, pas de blocage éternel", () => {
  const inside = [R(90, 40, 50, 50)];
  const b = body(100, 50);
  assert.equal(moveX(b, px(10), inside), 0);
  assert.equal(b.x, px(110));
});

test("une carcasse est une plateforme pour le robot vivant", () => {
  const { level, state } = makeWorld(); // carcasse en (400,640) 40x40, sommet à y=640
  const b = body(404, 300);
  for (let i = 0; i < 200; i++) integrateBody(b, 1, G, MAXFALL, collectSolids(level, state, LAYER.ROBOT));
  assert.equal(b.y + b.h, px(640));
  assert.equal(isGrounded(b, 1, collectSolids(level, state, LAYER.ROBOT)), true);
});

test("gravité inversée : le robot tombe vers le plafond et s'y 'pose'", () => {
  const { level, state } = makeWorld();
  const b = body(600, 300);
  let r;
  for (let i = 0; i < 200; i++) r = integrateBody(b, -1, G, MAXFALL, collectSolids(level, state, LAYER.ROBOT));
  assert.equal(b.y, px(40)); // sous le plafond (bas du plafond = 40)
  assert.equal(r.grounded, true);
});

test("inversion alors que le robot est SUR une carcasse : il la quitte, la carcasse ne bouge pas", () => {
  const { level, state } = makeWorld();
  const solids = () => collectSolids(level, state, LAYER.ROBOT);
  const b = body(404, 300);
  for (let i = 0; i < 200; i++) integrateBody(b, 1, G, MAXFALL, solids());
  assert.equal(b.y + b.h, px(640));                 // posé sur la carcasse
  const carcassBefore = JSON.stringify(state.carcasses[0]);
  let r;
  for (let i = 0; i < 200; i++) r = integrateBody(b, -1, G, MAXFALL, solids()); // gravité inversée
  assert.equal(b.y, px(40));                        // arrivé au plafond
  assert.equal(r.grounded, true);
  assert.equal(JSON.stringify(state.carcasses[0]), carcassBefore); // carcasse figée
});

test("inversion : robot SOUS une carcasse la voit comme un sol (dessous de la carcasse)", () => {
  const level = { terrain: [R(0, 680, 1280, 40)] };
  const state = { carcasses: [R(400, 300, 40, 40)] };
  const b = body(404, 400); // sous la carcasse
  let r;
  for (let i = 0; i < 100; i++) r = integrateBody(b, -1, G, MAXFALL, collectSolids(level, state, LAYER.ROBOT));
  assert.equal(b.y, px(340)); // collé sous la carcasse (300 + 40)
  assert.equal(r.grounded, true);
});

test("masques : carcasses = solides pour le robot ; une carcasse tombante est arrêtée par terrain et carcasses, pas par le robot", () => {
  assert.equal(detects(LAYER.ROBOT, LAYER.CARCASS), true);
  assert.equal(detects(LAYER.ROBOT, LAYER.TERRAIN), true);
  assert.equal(detects(LAYER.CARCASS, LAYER.TERRAIN), true);
  assert.equal(detects(LAYER.CARCASS, LAYER.CARCASS), true);   // empilement
  assert.equal(detects(LAYER.CARCASS, LAYER.ROBOT), false);    // ni écrasement ni blocage du robot
  const { level, state } = makeWorld();
  const self = state.carcasses[0];
  const solids = collectSolids(level, state, LAYER.CARCASS, self); // soi-même exclu
  assert.equal(solids.length, level.terrain.length);
});

test("masques : un robot vivant n'est jamais tué par une carcasse", () => {
  // Seules les couches TRAP et KILL_ZONE infligent des dégâts (elles interrogent ROBOT).
  // Aucune d'elles ne regarde CARCASS, et CARCASS ne regarde rien.
  assert.equal(detects(LAYER.TRAP, LAYER.CARCASS), false);
  assert.equal(detects(LAYER.KILL_ZONE, LAYER.CARCASS), false);
  assert.equal(detects(LAYER.CARCASS, LAYER.ROBOT), false);
});

test("masques : PurgeZone ne cible que les carcasses ; KillZone que le robot", () => {
  assert.equal(DETECTS[LAYER.PURGE], LAYER.CARCASS);
  assert.equal(DETECTS[LAYER.KILL_ZONE], LAYER.ROBOT);
  assert.equal(detects(LAYER.PURGE, LAYER.ROBOT), false);
  assert.equal(detects(LAYER.KILL_ZONE, LAYER.CARCASS), false);
});

test("queryOverlaps : trouve les capteurs qui chevauchent", () => {
  const zones = [R(0, 0, 50, 50), R(200, 0, 50, 50)];
  assert.equal(queryOverlaps(R(40, 10, 20, 20), zones).length, 1);
  assert.equal(queryOverlaps(R(50, 10, 20, 20), zones).length, 0); // collé = non
});

test("déterminisme : même scénario x5 = même hash", () => {
  const hashes = [];
  for (let i = 0; i < 5; i++) {
    const { b, dir } = runScenario(900);
    hashes.push(hashState({ b, dir }));
  }
  assert.equal(new Set(hashes).size, 1);
});

test("déterminisme : hash final identique à la valeur de référence (golden)", () => {
  const { b, dir } = runScenario(900);
  assert.equal(hashState({ b, dir }), GOLDEN);
});

// Valeur de référence : si elle change, la physique a changé (voulu ou non).
const GOLDEN = 2089740184;
