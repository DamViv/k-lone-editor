import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { px, MAX_CARCASSES } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { collectSolids, rectsOverlap } from "../src/core/physics.js";
import { LAYER } from "../src/core/layers.js";
import { spawnRobot } from "../src/core/robot.js";
import { hashState, cloneState } from "../src/core/state.js";
import { sustainJump } from "./helpers/sustain-jump.js";

const { RIGHT, JUMP, SUICIDE, SWAP, LEFT } = INPUT;
const load = () => buildLevel(JSON.parse(fs.readFileSync(new URL("../levels/trio-01.json", import.meta.url), "utf8")));
const P = (v) => v / 16;

// Robot-joueur de test : un corps par étape (COUREUR sur l'étagère, ASPIRATEUR dans le tunnel, PLANEUR par-dessus le vide),
// puis un COUREUR traverse. `dawdle` : le dernier corps attend (le Nettoyeur aura mangé le planeur).
function playTrio(level, { dawdle = 0, maxTicks = 5000, maxDeaths = 40 } = {}) {
  const events = [];
  const st = createGame(level, events);
  let lifeId = -1, lifeStart = 0, t = 0, last = 0;
  const causes = [];
  const policy = () => {
    const hasA = st.carcasses.some((c) => c.chassis === "RUNNER" && P(c.y) < 600);
    const hasB = st.carcasses.some((c) => c.chassis === "VACUUM");
    const hasC = st.carcasses.some((c) => c.chassis === "ATTRACTOR");
    const stage = !hasA ? 0 : !hasB ? 1 : !hasC ? 2 : 3;
    const roles = ["RUNNER", "VACUUM", "ATTRACTOR", "RUNNER", "RUNNER"];
    const want = st.robot ? roles[stage + 1] : roles[stage];
    const swap = st.nextChassis !== want && st.tick % 2 === 0 ? SWAP : 0;
    const r = st.robot;
    if (!r) return swap;
    if (r.id !== lifeId) { lifeId = r.id; lifeStart = st.tick; }
    const x = P(r.x), bottom = P(r.y + r.h);
    const solids = collectSolids(level, st, LAYER.ROBOT);
    const probe = { x: r.x + r.w, y: r.y + r.h, w: px(2), h: px(2) };
    const edge = r.onGround && !solids.some((o) => rectsOverlap(probe, o));
    const ahead = st.carcasses.some((c) => c.x >= r.x + r.w - 16 && c.x - (r.x + r.w) <= px(6) && c.y < r.y + r.h && r.y < c.y + c.h);
    let inp = RIGHT;
    if (r.chassis === "RUNNER") {
      if (stage === 0) { if (bottom <= 552 && x >= 205) inp = SUICIDE; else if (r.onGround && x >= 100 && x < 125 && bottom >= 639) inp = RIGHT | JUMP; }
      else if (stage === 3) { if (st.tick - lifeStart < dawdle) inp = 0; else if (ahead && r.onGround) inp = RIGHT | JUMP; }
    } else if (r.chassis === "VACUUM") {
      if (st.plates[1].pressed) inp = SUICIDE;
    } else if (r.chassis === "ATTRACTOR") {
      if (stage === 2 && st.plates[2].pressed && x > 1040) inp = SUICIDE;
      else if (r.onGround && x >= 343 && x < 364 && bottom >= 639) inp = RIGHT | JUMP;   // décolle pile pour passer au-dessus de la dalle
      else if (edge) inp = RIGHT | JUMP;
    }
    return inp | swap;
  };
  const hold = sustainJump();   // doigt gardé sur SAUT pendant la montée (saut variable)
  while (st.phase !== "WON" && t < maxTicks && st.deaths < maxDeaths) {
    stepGame(st, level, hold(st, policy()), events); t++;
    if (st.deaths !== last) { last = st.deaths; causes.push(events.filter((e) => e.type === "robotDied").at(-1).cause); }
  }
  return { st, causes, t, events };
}
function at(chassis, spawn, level = load()) {
  const events = [];
  const st = createGame(level, events);
  st.robot = null; st.spawn = { x: px(spawn.x), y: px(spawn.y) };
  spawnRobot(st, level, chassis);
  return { st, level, events };
}
const run = (c, n, inp = 0) => { c.hold = c.hold || sustainJump(); for (let i = 0; i < n; i++) stepGame(c.st, c.level, c.hold(c.st, typeof inp === "function" ? inp(c.st) : inp), c.events); };

test("trio : se charge ; roster COUREUR, ASPIRATEUR, PLANEUR ; 3 plaques, porte 'toutes', tunnel de 22 px", () => {
  const lv = load();
  assert.deepEqual(lv.roster, ["RUNNER", "VACUUM", "ATTRACTOR"]);
  assert.equal(lv.maxCarcasses, 3);
  assert.equal(lv.plates.length, 3);
  assert.equal(lv.traps.find((t) => t.id === "gate").params.powerMode, "ALL");
  const slab = lv.terrain.find((t) => t.h === px(48));
  assert.equal((px(640) - (slab.y + slab.h)) / 16, 22);                         // 22 px de passage sous la dalle
});

test("trio : faisable en ~13 s avec exactement 3 sacrifices, un par corps", () => {
  const { st, causes, t } = playTrio(load());
  assert.equal(st.phase, "WON");
  assert.equal(st.deaths, 3);
  assert.deepEqual(causes, ["SELF", "SELF", "SELF"]);
  assert.deepEqual(st.carcasses.map((c) => c.chassis).sort(), ["ATTRACTOR", "RUNNER", "VACUUM"]);
  assert.ok(t / 60 <= 30, `durée ${t / 60}s`);
  assert.equal(st.carcasses.length, MAX_CARCASSES);
});

test("trio : seul l'ASPIRATEUR atteint la plaque B (dans le tunnel) ; le COUREUR et le PLANEUR ne peuvent que passer par-dessus", () => {
  const reachB = (k) => {
    const c = at(k, { x: 60, y: 600 });
    let pressed = false;
    run(c, 600, (s) => { if (s.plates[1].pressed) pressed = true; return s.robot && s.robot.onGround ? RIGHT | JUMP : RIGHT; });   // il saute en permanence
    return pressed;
  };
  assert.equal(reachB("VACUUM"), true);
  assert.equal(reachB("RUNNER"), false);
  assert.equal(reachB("ATTRACTOR"), false);
});

test("trio : l'ASPIRATEUR ne monte ni sur l'étagère ni sur la dalle, et ne franchit pas le vide", () => {
  const c = at("VACUUM", { x: 60, y: 600 });
  let onShelf = false, onSlab = false;
  run(c, 700, (s) => {
    const r = s.robot;
    if (r && P(r.x) > 160 && P(r.x) < 270 && P(r.y + r.h) <= 552) onShelf = true;
    if (r && P(r.x) > 430 && P(r.x) < 640 && P(r.y + r.h) <= 572) onSlab = true;
    return r && r.onGround && !s.plates[1].pressed ? RIGHT | JUMP : RIGHT;
  });
  assert.equal(onShelf, false);
  assert.equal(onSlab, false);
  const v = at("VACUUM", { x: 700, y: 600 });
  run(v, 200, (s) => (s.robot && s.robot.onGround && P(s.robot.x + s.robot.w) >= 778 ? RIGHT | JUMP : RIGHT));
  assert.equal(v.events.find((e) => e.type === "robotDied").cause, "FALL");
});

test("trio : le tunnel bloque le COUREUR (il ne peut pas y entrer) ; la dalle est franchissable par-dessus avec le bon élan", () => {
  const c = at("RUNNER", { x: 300, y: 600 });
  run(c, 200, RIGHT);                                                             // sans sauter : arrêté contre la dalle
  assert.equal(c.st.robot.x + c.st.robot.w, px(420));
  const d = at("RUNNER", { x: 250, y: 600 });
  let onSlab = false;
  run(d, 120, (s) => {
    const r = s.robot;
    if (r && P(r.x) > 430 && P(r.x) < 640 && P(r.y + r.h) <= 572) onSlab = true;     // posé SUR la dalle
    return r.onGround && P(r.x) >= 320 && P(r.x) < 340 ? RIGHT | JUMP : RIGHT;
  });
  assert.equal(onSlab, true, "il est monté sur la dalle");
});

test("trio : si on tarde, le Janitor mange le cadavre du PLANEUR : les lasers reviennent, la porte se referme", () => {
  const r = playTrio(load(), { dawdle: 600, maxTicks: 1100 });
  assert.notEqual(r.st.phase, "WON");
  const eaten = r.events.filter((e) => e.type === "carcassDestroyed" && e.reason === "CLEANER");
  assert.ok(eaten.some((e) => e.chassis === "ATTRACTOR"));
});

function scripted(t) {
  let i = (t >> 5) % 5 === 4 ? LEFT : RIGHT;
  if (t % 41 < 2) i |= JUMP;
  if (t % 263 === 262) i |= SUICIDE;
  if (t % 97 === 0) i |= SWAP;
  return i;
}
function simulate(ticks, split = -1) {
  const lv = load();
  const events = [];
  let st = createGame(lv, events);
  for (let t = 0; t < ticks; t++) {
    if (t === split) st = cloneState(st);
    stepGame(st, lv, scripted(t), events);
  }
  return { st, events };
}
test("déterminisme (trio) : x5 identiques, clone en cours de route identique", () => {
  const hs = new Set();
  for (let i = 0; i < 5; i++) { const r = simulate(5000); hs.add(hashState({ s: r.st, e: r.events })); }
  assert.equal(hs.size, 1);
  assert.equal(hashState(simulate(5000, 2200).st), hashState(simulate(5000).st));
});
test("déterminisme (trio) : hash de référence (golden)", () => {
  const r = simulate(5000);
  assert.equal(hashState({ s: r.st, e: r.events }), GOLDEN);
});
// Niveau trio (ASPIRATEUR, tunnel bas, 3 corps) : 19 morts, 329 événements.
// champ d'état prevSelect (choix direct du corps) ; vérifié : hash d'origine retrouvé sans ce champ : 3699134245 -> 243277086.
// champs d'état printer/prevPrinter (choix de l'imprimante) ; vérifié : valeur d'origine retrouvée sans eux : 243277086 -> 3145116425.
// réimpression 24 -> 54 ticks (0,9 s) ; vérifié : en remettant 24 ticks, la valeur précédente réapparaît ; + Janitor du niveau : repas 130 -> 300 ticks : 3145116425 -> 1116213510.
// champs d'état traps[].mem / traps[].active / plates[].cool (mécanismes à mémoire) ; vérifié : valeur d'origine retrouvée sans eux : 1116213510 -> 4101033799.
// champs d'état transit / gateLock (portails et inverseurs) ; vérifié : valeur d'origine retrouvée sans eux : 4101033799 -> 986026316.
// la porte descend en 18 ticks (état CLOSING) et écrase ce qui est dessous : les 11 solutions de la campagne gagnent toujours avec les mêmes morts : 986026316 -> 2797942624.
// deux champs d'état ajoutés aux boutons (done, open) : prérequis entre boutons ; vérifié : valeur d'origine retrouvée sans eux : 2797942624 -> 2521203142.
// physique nerveuse (course 3,5 px/tick, gravité de descente 0,875, saut variable, réimpression 0,6 s) + Janitor 1,75 px/tick ; aucun champ d'état ajouté (forme de l'état comparée à l'ancienne version : identique) : 2521203142 -> 4199709312.
// poids de poussée (13/12/2026 ; aucun champ d'état ajouté) : comparé tick par tick avec l'ancien moteur (agent/equipe), le 1er état différent est au pas 1219,
// pendant une poussée modifiée ; les 40 poussées modifiées plus tôt (dès le pas 437 : un ASPIRATEUR pousse un cadavre de COUREUR, 3 > 1)
// n'avaient aucun effet sur l'état. Aucune autre différence : 4199709312 -> 2779540360.
const GOLDEN = 2779540360;

test("trio : marge CONFORTABLE : le dernier robot peut attendre 2 s après la mort du PLANEUR et gagner (impression comprise)", () => {
  const r = playTrio(load(), { dawdle: 120 });
  assert.equal(r.st.phase, "WON");
});
