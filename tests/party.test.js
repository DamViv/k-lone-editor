import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { px, MAX_CARCASSES } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { collectSolids, rectsOverlap } from "../src/core/physics.js";
import { LAYER } from "../src/core/layers.js";
import { CHASSIS } from "../src/core/chassis.js";
import { spawnRobot } from "../src/core/robot.js";
import { hashState, cloneState } from "../src/core/state.js";
import { sustainJump } from "./helpers/sustain-jump.js";

const { RIGHT, JUMP, SUICIDE, SWAP, LEFT } = INPUT;
const load = () => buildLevel(JSON.parse(fs.readFileSync(new URL("../levels/party-01.json", import.meta.url), "utf8")));
const P = (v) => v / 16;

// Robot-joueur de test : un corps par étape (COUREUR sur l'étagère, BLINDÉ sur la plaque lourde, PLANEUR sur la plaque C,
// puis un COUREUR traverse). `dawdle` : ticks d'attente du dernier corps (le Nettoyeur aura mangé le planeur).
function playParty(level, { dawdle = 0, maxTicks = 5000, maxDeaths = 40 } = {}) {
  const events = [];
  const st = createGame(level, events);
  let lifeId = -1, lifeStart = 0, t = 0, last = 0;
  const causes = [];
  const policy = () => {
    const hasA = st.carcasses.some((c) => c.chassis === "RUNNER" && P(c.y) < 600);
    const hasB = st.carcasses.some((c) => c.chassis === "SHIELD");
    const hasC = st.carcasses.some((c) => c.chassis === "ATTRACTOR");
    const stage = !hasA ? 0 : !hasB ? 1 : !hasC ? 2 : 3;
    const roles = ["RUNNER", "SHIELD", "ATTRACTOR", "RUNNER", "RUNNER"];
    const want = st.robot ? roles[stage + 1] : roles[stage];        // vivant : on prépare le corps SUIVANT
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
      else if (stage === 3) {
        if (st.tick - lifeStart < dawdle) inp = 0;
        else if (ahead && r.onGround) inp = RIGHT | JUMP;
      }
    } else if (r.chassis === "SHIELD") {
      if (bottom >= 699 && st.plates[1].pressed) inp = SUICIDE;
    } else if (r.chassis === "ATTRACTOR") {
      if (stage === 2 && st.plates[2].pressed && x > 1040) inp = SUICIDE; else if (edge) inp = RIGHT | JUMP;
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

function setupAt(chassis, spawn, level = load()) {
  const events = [];
  const st = createGame(level, events);
  st.robot = null; st.spawn = { x: px(spawn.x), y: px(spawn.y) };
  spawnRobot(st, level, chassis);
  return { st, level, events };
}
const run = (c, n, inp = 0) => { c.hold = c.hold || sustainJump(); for (let i = 0; i < n; i++) stepGame(c.st, c.level, c.hold(c.st, typeof inp === "function" ? inp(c.st) : inp), c.events); };

test("party : se charge ; 3 corps, 3 cadavres max, 3 plaques, porte 'toutes', lasers permanents, Janitor", () => {
  const lv = load();
  assert.deepEqual(lv.roster, ["RUNNER", "SHIELD", "ATTRACTOR"]);
  assert.equal(lv.maxCarcasses, 3);
  assert.equal(lv.plates.length, 3);
  assert.equal(lv.plates.find((p) => p.id === "plateB").minMass, 3);
  assert.equal(lv.traps.find((t) => t.id === "gate").params.powerMode, "ALL");
  assert.equal(lv.traps.filter((t) => t.type === "LASER" && t.params.always).length, 3);
  assert.equal(lv.meta.sacrificesRequired, 3);
});

test("party : faisable en ~13 s avec exactement 3 sacrifices, un par corps (COUREUR, BLINDÉ, PLANEUR)", () => {
  const { st, causes, t } = playParty(load());
  assert.equal(st.phase, "WON");
  assert.equal(st.deaths, 3);
  assert.deepEqual(causes, ["SELF", "SELF", "SELF"]);
  assert.deepEqual(st.carcasses.map((c) => c.chassis).sort(), ["ATTRACTOR", "RUNNER", "SHIELD"]);
  assert.ok(t / 60 <= 30, `durée ${t / 60}s`);
  assert.deepEqual(st.checkpoints.map((c) => c.reached), [true, true]);
  assert.equal(st.carcasses.length, 3);                                  // quota plein : 3 corps tiennent la porte
});

test("party : le COUREUR ne franchit ni la fosse à pointes (140 px) ni le vide (190 px)", () => {
  // fosse B : il saute au bord et retombe sur les pointes
  const a = setupAt("RUNNER", { x: 300, y: 600 });
  run(a, 60, (s) => (s.robot && s.robot.onGround && P(s.robot.x + s.robot.w) >= 338 ? RIGHT | JUMP : RIGHT));
  assert.ok(a.st.deaths >= 1);
  assert.equal(a.events.find((e) => e.type === "robotDied").cause, "TRAP");
  // vide C : il tombe hors du monde, sans cadavre
  const b = setupAt("RUNNER", { x: 700, y: 600 });
  run(b, 120, (s) => (s.robot && s.robot.onGround && P(s.robot.x + s.robot.w) >= 778 ? RIGHT | JUMP : RIGHT));
  const died = b.events.find((e) => e.type === "robotDied");
  assert.equal(died.cause, "FALL");
  assert.equal(b.st.carcasses.length, 0);
});

test("party : le PLANEUR plane au-dessus de la fosse B ET du vide C, le BLINDÉ marche dans les pointes", () => {
  const g = setupAt("ATTRACTOR", { x: 300, y: 600 });
  run(g, 90, (s) => (s.robot && s.robot.onGround && P(s.robot.x + s.robot.w) >= 338 ? RIGHT | JUMP : RIGHT));
  assert.equal(g.st.deaths, 0);
  assert.ok(P(g.st.robot.x) > 480);                                       // de l'autre côté de la fosse
  const v = setupAt("ATTRACTOR", { x: 700, y: 600 });
  let landed = false;
  run(v, 130, (s) => {
    const front = s.robot && P(s.robot.x + s.robot.w);
    if (s.robot && s.robot.onGround && P(s.robot.x) > 975) landed = true;     // posé de l'autre côté du vide
    return s.robot && s.robot.onGround && front >= 778 && front < 790 ? RIGHT | JUMP : (landed ? 0 : RIGHT);
  });
  assert.equal(v.st.deaths, 0);
  assert.equal(landed, true);
  const s = setupAt("SHIELD", { x: 300, y: 600 });
  run(s, 140, RIGHT);
  assert.equal(s.st.deaths, 0);
  assert.ok(P(s.st.robot.y + s.st.robot.h) >= 699);                       // au fond de la fosse, vivant, dans les pointes
});

test("party : ni le BLINDÉ ni le PLANEUR ne montent sur l'étagère du COUREUR", () => {
  for (const k of ["SHIELD", "ATTRACTOR"]) {
    const c = setupAt(k, { x: 60, y: 600 });
    let onShelf = false;
    run(c, 700, (s) => {
      const r = s.robot;
      if (r && r.chassis === k && P(r.x) > 160 && P(r.x) < 270 && P(r.y + r.h) <= 552) onShelf = true;   // posé SUR l'étagère
      return r && r.onGround ? RIGHT | JUMP : RIGHT;                      // il saute en permanence en avançant
    });
    assert.equal(onShelf, false, k);
  }
});

test("party : la plaque B est LOURDE : un cadavre COUREUR (masse 1) dessus n'ouvre pas la porte, un BLINDÉ oui", () => {
  const mkc = (chassis, x, y) => {
    const d = CHASSIS[chassis];
    return { id: 900 + Math.floor(x), chassis, x: px(x), y: px(y), w: d.w, h: d.h, bornTick: 0, purgeable: d.isPurgeable(), immuneUntilTick: 0, claimedBy: null, vy: 0, mass: d.mass, pushable: d.pushable, phase: "SOLID", phaseEndTick: -1 };
  };
  const lv = load();
  const gate = lv.traps.findIndex((t) => t.id === "gate");
  const state = (bChassis) => {
    const st = createGame(lv, []);
    st.carcasses.push(mkc("RUNNER", 210, 510));                          // A sur l'étagère
    st.carcasses.push(mkc(bChassis, 395, bChassis === "SHIELD" ? 652 : 660));   // B dans la fosse
    st.carcasses.push(mkc("ATTRACTOR", 1045, 660));                     // C
    for (let i = 0; i < 5; i++) stepGame(st, lv, 0, []);
    return st;
  };
  const light = state("RUNNER");
  assert.equal(light.plates[1].pressed, false);
  assert.equal(light.traps[gate].state, "CLOSED");
  const heavy = state("SHIELD");
  assert.equal(heavy.plates.every((p) => p.pressed), true);
  assert.equal(heavy.traps[gate].state, "OPEN");
});

test("party : le cadavre BLINDÉ est permanent (le Nettoyeur l'ignore), celui du PLANEUR est mangé (il l'attire)", () => {
  const r = playParty(load(), { maxTicks: 450, maxDeaths: 3 });          // A et B posés, C posé vers le tick ~680 -> on observe plus tard
  const st = r.st;
  assert.ok(st.carcasses.some((c) => c.chassis === "SHIELD"));
  // Le dernier corps attend trop longtemps : le Janitor (attiré par le PLANEUR) le mange, les lasers reviennent
  // et la porte se referme ; on ne gagne pas.
  const r2 = playParty(load(), { dawdle: 600, maxTicks: 1100 });
  assert.notEqual(r2.st.phase, "WON");
  const eaten = r2.events.filter((e) => e.type === "carcassDestroyed" && e.reason === "CLEANER");
  assert.ok(eaten.some((e) => e.chassis === "ATTRACTOR"), "le PLANEUR a été mangé (il attire le Janitor)");
  assert.ok(eaten.every((e) => e.chassis !== "SHIELD"), "le Janitor ne mange JAMAIS le BLINDÉ");
  assert.ok(r2.st.carcasses.some((c) => c.chassis === "SHIELD"), "le BLINDÉ est toujours là");
});

test("party : quota de 3 : un 4e cadavre fait disparaître le plus ancien, et la porte se referme", () => {
  const lv = load();
  const r = playParty(lv, { maxTicks: 1000, maxDeaths: 3 });            // A, B, C en place : porte ouverte
  const gate = lv.traps.findIndex((t) => t.id === "gate");
  assert.equal(r.st.traps[gate].state, "OPEN");
  const st = r.st;
  st.nextChassis = "RUNNER";
  let g = 0;
  while (!st.robot && g++ < 60) stepGame(st, lv, 0, r.events);
  st.robot.x = px(560); st.robot.y = px(600);                            // mort ailleurs : le plus ancien (A, étagère) saute
  stepGame(st, lv, SUICIDE, r.events);
  for (let i = 0; i < 60; i++) stepGame(st, lv, 0, r.events);
  assert.equal(st.carcasses.length, MAX_CARCASSES);
  assert.equal(st.carcasses.some((c) => c.chassis === "RUNNER" && P(c.y) < 600), false, "le cadavre de l'étagère a disparu");
  assert.equal(st.traps[gate].state, "CLOSED");
});

// --- Déterminisme ---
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
test("déterminisme (3 corps) : x5 identiques, clone en cours de route identique", () => {
  const hs = new Set();
  for (let i = 0; i < 5; i++) { const r = simulate(5000); hs.add(hashState({ s: r.st, e: r.events })); }
  assert.equal(hs.size, 1);
  assert.equal(hashState(simulate(5000, 2200).st), hashState(simulate(5000).st));
});
test("déterminisme (3 corps) : hash de référence (golden)", () => {
  const r = simulate(5000);
  assert.equal(hashState({ s: r.st, e: r.events }), GOLDEN);
});
// Niveau à 3 corps (roster, SWAP, plaques lourdes, brouillage de lasers, Janitor attiré) : 27 morts, 344 événements.
// événement carcassDestroyed enrichi du type de corps (vérifié : hash d'origine retrouvé sans ce champ) : 2325812179 -> 10243706.
// champ d'état prevSelect (choix direct du corps) ; vérifié : hash d'origine retrouvé sans ce champ : 10243706 -> 96731977.
// champs d'état printer/prevPrinter (choix de l'imprimante) ; vérifié : valeur d'origine retrouvée sans eux : 96731977 -> 2648479987.
// réimpression 24 -> 54 ticks (0,9 s) ; vérifié : en remettant 24 ticks, la valeur précédente réapparaît ; + Janitor du niveau : repas 130 -> 300 ticks : 2648479987 -> 1431739673.
// champs d'état traps[].mem / traps[].active / plates[].cool (mécanismes à mémoire) ; vérifié : valeur d'origine retrouvée sans eux : 1431739673 -> 460708963.
// champs d'état transit / gateLock (portails et inverseurs) ; vérifié : valeur d'origine retrouvée sans eux : 460708963 -> 547947846.
// la porte descend en 18 ticks (état CLOSING) et écrase ce qui est dessous : les 11 solutions de la campagne gagnent toujours avec les mêmes morts : 547947846 -> 1210022202.
// deux champs d'état ajoutés aux boutons (done, open) : prérequis entre boutons ; vérifié : valeur d'origine retrouvée sans eux : 1210022202 -> 2959199936.
// physique nerveuse (course 3,5 px/tick, gravité de descente 0,875, saut variable, réimpression 0,6 s) + Janitor 1,75 px/tick ; aucun champ d'état ajouté (forme de l'état comparée à l'ancienne version : identique) : 2959199936 -> 2702013323.
// poids de poussée (13/12/2026 ; aucun champ d'état ajouté) : comparé tick par tick avec l'ancien moteur (agent/equipe), le 1er état différent est au pas 1399,
// pendant une poussée modifiée ; les 61 poussées modifiées plus tôt (dès le pas 1190 : file de 2 cadavres de COUREUR) n'avaient aucun
// effet sur l'état. Poussées modifiées dans ce scénario : files de COUREURS et de PLANEURS bloquées, PLANEUR -> COUREUR bloqué,
// BLINDÉ -> cadavre de BLINDÉ désormais poussé. Aucune autre différence : 2702013323 -> 1465795422.
const GOLDEN = 1465795422;

test("party : marge CONFORTABLE : le dernier robot peut attendre 2 s après la mort du PLANEUR et gagner (impression comprise)", () => {
  const r = playParty(load(), { dawdle: 120 });
  assert.equal(r.st.phase, "WON");
});
