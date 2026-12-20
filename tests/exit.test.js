import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { px, EXIT_INSET } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, robotAtExit } from "../src/core/game.js";
import { spawnRobot } from "../src/core/robot.js";
import { CHASSIS } from "../src/core/chassis.js";
import { onScreen } from "./helpers/screen-dir.js";

const { RIGHT, LEFT } = INPUT;
const load = (n) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8")));
const LEVELS = ["mvp-01", "demo-01", "lab-01", "party-01", "trio-01"];
const R = (x, y, w, h) => ({ x: px(x), y: px(y), w: px(w), h: px(h) });

test("porte : le CENTRE du robot doit être dans l'arche ; un robot qui n'y touche que du bord ne gagne pas", () => {
  const exit = R(1000, 520, 40, 80);
  const robot = (x, y = 560, w = 24, h = 40) => ({ x: px(x), y: px(y), w: px(w), h: px(h) });
  assert.equal(robotAtExit(robot(1008), exit), true);          // bien dans la porte
  assert.equal(robotAtExit(robot(1000 - 24 + 3), exit), false); // dépasse de 3 px seulement : centre à 9 px avant la porte
  assert.equal(robotAtExit(robot(1000 - 24 + 12), exit), false);// centre pile sur le bord de la porte : pas encore
  assert.equal(robotAtExit(robot(1000 - 24 + 16), exit), true);  // centre à 4 px dans la porte (la marge) : gagné
  assert.equal(robotAtExit(robot(1040 - 16), exit), true);       // côté droit, symétrique
  assert.equal(robotAtExit(robot(1040 - 8), exit), false);
  assert.equal(EXIT_INSET, px(4));
});

test("porte : à la bonne hauteur seulement (pas en passant au-dessus ni en dessous)", () => {
  const exit = R(1000, 520, 40, 80);
  const robot = (y) => ({ x: px(1008), y: px(y), w: px(24), h: px(40) });
  assert.equal(robotAtExit(robot(560), exit), true);
  assert.equal(robotAtExit(robot(400), exit), false);            // il saute bien au-dessus de la porte
  assert.equal(robotAtExit(robot(600), exit), false);            // en dessous
});

test("porte : tous les corps, de l'aspirateur plat au gros compacteur, peuvent y entrer (même étroite)", () => {
  const exit = R(1226, 620, 30, 80);                              // la plus étroite des portes des niveaux
  for (const k of Object.keys(CHASSIS)) {
    const d = CHASSIS[k];
    const r = { x: exit.x + (exit.w - d.w) / 2, y: exit.y + exit.h - d.h, w: d.w, h: d.h };   // posé au sol, au milieu de la porte
    assert.equal(robotAtExit(r, exit), true, k);
  }
});

test("porte : un robot arrêté juste au bord de la porte (il y dépasse de 8 px mais son centre est dehors) ne gagne pas ; libre d'avancer, il gagne", () => {
  const mk = (extraWall) => buildLevel({
    id: "t", width: 1280, entry: { x: 100, y: 640 }, exit: { x: 800, y: 600, w: 40, h: 80 },
    terrain: [{ x: 0, y: 680, w: 1280, h: 40 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, ...(extraWall ? [{ x: 808, y: 560, w: 20, h: 120 }] : [])],
  });
  // avec un mur à x=808 : le robot (24 px) est arrêté, son bord droit à 808, il dépasse de 8 px dans la porte (800..840)
  const walled = mk(true);
  const ev1 = [];
  const st = createGame(walled, ev1);
  st.robot.x = px(770); st.robot.y = px(640);
  for (let i = 0; i < 120; i++) stepGame(st, walled, RIGHT, ev1);
  assert.equal(st.robot.x + st.robot.w, px(808));                  // bien arrêté contre le mur
  assert.ok(st.robot.x + st.robot.w > walled.exit.x, "il chevauche bien la porte");
  assert.equal(st.phase, "PLAYING");                               // ... mais ne gagne pas : son centre est à 4 px avant la porte
  // sans mur : en avançant, le centre entre dans l'arche
  const open = mk(false);
  const ev2 = [];
  const free = createGame(open, ev2);
  free.robot.x = px(770); free.robot.y = px(640);
  for (let i = 0; i < 30; i++) stepGame(free, open, RIGHT, ev2);
  assert.equal(free.phase, "WON");
});

test("porte : à l'instant de la victoire le centre du robot est dans l'arche (propriété sur tous les niveaux et tous les corps)", () => {
  for (const name of LEVELS) {
    const lv = load(name);
    for (const k of lv.roster) {
      const ev = [];
      const st = createGame(lv, ev);
      st.robot = null;
      // on pose le robot juste AVANT la porte, au sol (ou au plafond pour le labo), après la grille/porte d'accès s'il y en a une
      const d = CHASSIS[k];
      const ceiling = name === "lab-01";
      const gate = lv.traps.find((t) => t.id === "gate");
      const startX = gate ? gate.rect.x + gate.rect.w + px(2) : lv.exit.x - px(70);
      st.spawn = { x: startX - (d.w - px(24)) / 2, y: lv.exit.y + lv.exit.h - px(40) };
      if (ceiling) { st.gravityDir = -1; st.spawn.y = lv.exit.y; }
      spawnRobot(st, lv, k);
      if (gate) { st.traps.forEach((t, i) => { if (lv.traps[i].type === "LASER") t.mode = "OFF", t.powered = true; }); }
      let won = false;
      for (let i = 0; i < 300 && !won && st.robot; i++) {
        stepGame(st, lv, onScreen(st, RIGHT), ev);                   // vers la droite de l'écran (au plafond : touche ◀)
        if (st.phase === "WON") won = true;
      }
      assert.ok(won, `${name} / ${k} : n'atteint pas la victoire en marchant dans la porte`);
      assert.equal(robotAtExit(st.robot, lv.exit), true, `${name} / ${k}`);
    }
  }
});

test("porte : le robot est bien DANS la porte (jamais plus d'un demi-robot à côté) à la victoire sur tous les niveaux", () => {
  for (const name of LEVELS) {
    const lv = load(name);
    const ev = [];
    const st = createGame(lv, ev);
    st.robot = null;
    const gate = lv.traps.find((t) => t.id === "gate");
    st.spawn = { x: gate ? gate.rect.x + gate.rect.w + px(2) : lv.exit.x - px(70), y: lv.exit.y + lv.exit.h - px(40) };
    if (name === "lab-01") { st.gravityDir = -1; st.spawn.y = lv.exit.y; }
    spawnRobot(st, lv, "RUNNER");
    if (gate) st.traps.forEach((t, i) => { if (lv.traps[i].type === "LASER") { t.mode = "OFF"; t.powered = true; } });
    for (let i = 0; i < 300 && st.phase !== "WON"; i++) stepGame(st, lv, onScreen(st, RIGHT), ev);
    assert.equal(st.phase, "WON", name);
    const r = st.robot;
    const insideBy = Math.min(r.x + r.w, lv.exit.x + lv.exit.w) - Math.max(r.x, lv.exit.x);     // largeur du robot réellement dans l'arche
    assert.ok(insideBy / r.w >= 0.5, `${name} : seulement ${(insideBy / r.w * 100).toFixed(0)} % du robot dans la porte`);
  }
});

test("porte : un cadavre collé à côté de la porte ne la déclenche pas (seul le robot vivant gagne)", () => {
  const lv = load("mvp-01");
  const ev = [];
  const st = createGame(lv, ev);
  st.carcasses.push({ id: 90, chassis: "RUNNER", x: lv.exit.x - px(24), y: px(560), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 });
  for (let i = 0; i < 60; i++) stepGame(st, lv, 0, ev);
  assert.equal(st.phase, "PLAYING");
  assert.ok(st.carcasses.some((c) => c.id === 90), "le cadavre voisin n'est pas détruit");
});
