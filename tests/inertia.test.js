// INERTIE DES PASSAGERS (robots multiples, 13/12/2026) : adhérence CARRY_GRIP, glissement K = 5 + 2 × poids (réduit par la charge),
// chute quand le centre sort du support. Départ, arrêt, mur : sûrs. Demi-tour franc : le passager glisse (drapeau slip) puis tombe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { slideOf } from "../src/core/squad.js";
import { CARRY_GRIP } from "../src/core/constants.js";

const L = INPUT.LEFT, R = INPUT.RIGHT;
function make(me, squad, extra = {}) {
  const lv = buildLevel({ id: "i", width: 1280, seed: 1, roster: [me], entry: { x: 300, y: 600 }, exit: { x: 600, y: 100, w: 40, h: 80 },   // sortie hors d'atteinte
    terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 1260, y: 0, w: 20, h: 640 }],
    squad: squad.map(([chassis, x, y]) => ({ chassis, x, y })), ...extra });
  return { lv, st: createGame(lv), ev: [] };
}
/** Joue une suite [masque, ticks] ; renvoie le nombre de ticks où un corps avait le drapeau `slip`. */
function play(g, seq) {
  let slips = 0;
  for (const [m, n] of seq) for (let t = 0; t < n; t++) {
    stepGame(g.st, g.lv, m, g.ev);
    if ([g.st.robot, ...g.st.others, ...g.st.carcasses].some((b) => b && b.slip)) slips++;
  }
  return slips;
}
const on = (p, s) => p.y + p.h === s.y && p.x < s.x + s.w && s.x < p.x + p.w;
const offset = (p, s) => (2 * p.x + p.w - (2 * s.x + s.w)) / 32;   // décalage des centres (px)

test("inertie : réglages et frottement K = 5 + 2 × poids, réduit par la charge portée (K × P / (P + C))", () => {
  assert.equal(CARRY_GRIP, 60);
  const g = make("RUNNER", [["VACUUM", 600, 600], ["ATTRACTOR", 700, 600], ["RUNNER", 800, 600], ["SHIELD", 900, 600]]);
  assert.deepEqual(g.st.others.map((b) => slideOf(g.st, b)), [7, 9, 11, 13]);
  const h = make("SHIELD", [["ATTRACTOR", 300, 552], ["RUNNER", 300, 480]]);
  play(h, [[0, 60]]);
  assert.equal(slideOf(h.st, h.st.others[0]), Math.floor((9 * 2) / (2 + 3)), "PLANEUR qui porte un COUREUR : 3");
});

test("inertie : départ, arrêt, mur et demi-tour avec un tick d'arrêt sont SÛRS (aucun glissement, passager toujours centré)", () => {
  const g = make("RUNNER", [["VACUUM", 300, 540]]);
  play(g, [[0, 40]]);
  const [p] = g.st.others, o0 = offset(p, g.st.robot);
  const slips = play(g, [[R, 30], [0, 5], [L, 20], [0, 1], [R, 20], [0, 1], [L, 5], [0, 1]]);
  assert.equal(offset(p, g.st.robot), o0, "toujours au même endroit sur sa tête");
  // Contre le mur : l'ASPIRATEUR (28 px) est plus large que le COUREUR (24 px), il touche le mur 2 px avant lui.
  assert.equal(slips + play(g, [[R, 300]]), 0, "aucun glissement");
  assert.ok(on(p, g.st.robot), "toujours sur sa tête");
  assert.ok(g.st.robot.x + g.st.robot.w >= 1259 * 16, "arrivé contre le mur");
});

test("inertie : un DEMI-TOUR FRANC fait glisser (drapeau slip, au moins un tick) puis tomber le passager d'un COUREUR", () => {
  const g = make("RUNNER", [["VACUUM", 300, 540]]);
  play(g, [[0, 40], [R, 20]]);
  const slips = play(g, [[L, 30]]);
  const p = g.st.others[0];
  assert.ok(slips >= 1, "il vacille avant de tomber");
  assert.ok(!on(p, g.st.robot), "il est tombé");
  assert.equal(p.y + p.h, 640 * 16, "au sol");
});

test("inertie : le BLINDÉ (lent, large) garde un COUREUR au demi-tour franc (il glisse et tient) mais perd un ASPIRATEUR", () => {
  const a = make("SHIELD", [["RUNNER", 300, 552]]);
  play(a, [[0, 40], [R, 20]]);
  const sa = play(a, [[L, 30]]);
  assert.ok(sa >= 1 && on(a.st.others[0], a.st.robot), "le COUREUR glisse mais reste");
  const b = make("SHIELD", [["VACUUM", 300, 552]]);
  play(b, [[0, 40], [R, 20], [L, 30]]);
  assert.ok(!on(b.st.others[0], b.st.robot), "l'ASPIRATEUR tombe");
});

test("inertie : chute au CENTRE : un passager dont le centre dépasse du support n'est pas porté (le support glisse dessous)", () => {
  const g = make("RUNNER", [["VACUUM", 300 + 20, 540]]);          // décalé de 20 px : centre hors des 24 px du COUREUR
  play(g, [[0, 40]]);
  const p = g.st.others[0];
  assert.ok(on(p, g.st.robot) && Math.abs(offset(p, g.st.robot)) > 12, "posé au bord, centre dehors");
  const x = p.x;
  play(g, [[L, 30]]);
  assert.equal(p.x, x, "pas emporté");
  assert.equal(p.y + p.h, 640 * 16, "tombé au sol");
});

test("inertie : une CARCASSE portée suit les mêmes règles (portée à la marche, tombe au demi-tour franc)", () => {
  const g = make("RUNNER", [["RUNNER", 1100, 600]]);
  play(g, [[0, 5]]);
  const r = g.st.robot;
  g.st.carcasses.push({ id: 900, chassis: "VACUUM", x: r.x + (r.w - 448) / 2, y: r.y - 224 - 1600, w: 448, h: 224, bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 });
  play(g, [[0, 60]]);
  const c = g.st.carcasses[0];
  assert.ok(on(c, r));
  play(g, [[R, 20], [0, 3]]);
  assert.ok(on(c, r) && Math.abs(offset(c, r)) < 1, "portée en marchant");
  const slips = play(g, [[R, 10], [L, 30]]);
  assert.ok(slips >= 1 && !on(c, r), "tombée au demi-tour");
});

test("inertie : pile de 3 sur un BLINDÉ (BLINDÉ / PLANEUR / COUREUR) : au demi-tour franc, le milieu (chargé) glisse et tombe avec le haut", () => {
  const g = make("SHIELD", [["ATTRACTOR", 300, 552], ["RUNNER", 300, 512]]);
  play(g, [[0, 60]]);
  const [p, c] = g.st.others;
  assert.ok(on(p, g.st.robot) && on(c, p), "la tour est montée");
  play(g, [[R, 20], [L, 40]]);
  assert.ok(!on(p, g.st.robot), "le PLANEUR a quitté le BLINDÉ");
  const two = make("SHIELD", [["ATTRACTOR", 300, 552]]);
  play(two, [[0, 60], [R, 20], [L, 40]]);
  assert.ok(on(two.st.others[0], two.st.robot), "sans charge, le même PLANEUR tient");
});
