// STATIONS D'IMPRESSION (docs/ETUDE-STATIONS.md) : chargeur, partie, stock, impressions, attente, occupation, déblocage.
import test from "node:test";
import fs from "node:fs";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { STATIONS_MAX } from "../src/core/constants.js";
import { stationJson, stationLevel } from "./helpers/stations.js";
import { createGame, stepGame } from "../src/core/game.js";
import { hashState, cloneState } from "../src/core/state.js";
import { CHASSIS } from "../src/core/chassis.js";
import { stockOf, consumeStock, printableBodies, stepStations, canPrint } from "../src/core/stations.js";
import { printerBit, selectBit, INPUT } from "../src/core/input.js";
import { REPRINT_TICKS, ROBOT_W } from "../src/core/constants.js";

const SUB = 16;
const bad = (over, re) => assert.throws(() => buildLevel(stationJson(over)), re);

// ===================== commit 1 : chargeur =====================
test("chargeur : stations et budget lus ; les stations SONT les imprimantes ; roster = union des corps ; départ = 1er pré-imprimé", () => {
  const lv = stationLevel();
  assert.equal(lv.stations.length, 2);
  assert.deepEqual(lv.stations[0], { id: "A", spawn: { x: 40 * SUB, y: 600 * SUB }, bodies: ["RUNNER"], pre: "RUNNER", unlock: -1 });
  assert.deepEqual(lv.stations[1].bodies, ["RUNNER", "ATTRACTOR"]);
  assert.equal(lv.stations[1].pre, null);
  assert.deepEqual(lv.budget, { total: 2 });
  assert.deepEqual(lv.printers.map((p) => [p.id, p.spawn.x / SUB, p.gravity]), [["A", 40, 1], ["B", 200, 1]]);
  assert.deepEqual(lv.roster, ["RUNNER", "ATTRACTOR"]);
  assert.equal(lv.startChassis, "RUNNER");
  assert.deepEqual(lv.spawn, { x: 40 * SUB, y: 600 * SUB });
  const lv2 = stationLevel({ stations: [{ id: "A", x: 40, y: 600, bodies: ["SHIELD", "RUNNER"] }, { id: "B", x: 200, y: 600, bodies: ["ATTRACTOR"], pre: "ATTRACTOR" }], budget: { total: 3, per: { SHIELD: 1 } } });
  assert.equal(lv2.startChassis, "ATTRACTOR", "départ = la station du premier robot pré-imprimé");
  assert.deepEqual(lv2.spawn, { x: 200 * SUB, y: 600 * SUB });
  assert.deepEqual(lv2.budget, { total: 3, per: { SHIELD: 1 } });
  // Point de contrôle qui débloque une station.
  const lv3 = stationLevel({ checkpoints: [{ id: "cp1", rect: { x: 500, y: 560, w: 20, h: 80 }, spawn: { x: 500, y: 600 } }], stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 600, y: 600, bodies: ["RUNNER"], unlock: "cp1" }] });
  assert.equal(lv3.stations[1].unlock, 0);
  assert.equal(lv3.printers.length, 2, "les checkpoints n'ajoutent pas d'imprimante dans un niveau à stations");
});

test("chargeur : niveau SANS stations inchangé (aucun champ stations / budget)", () => {
  const lv = buildLevel({ id: "x", width: 640, entry: { x: 40, y: 600 }, exit: { x: 560, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 640, h: 80 }] });
  assert.equal("stations" in lv, false); assert.equal("budget" in lv, false);
  assert.equal(lv.printers[0].id, "start");
});

test("chargeur : erreurs claires (nombre, corps, pré-imprimé, budget, déblocage, champs remplacés, limites des robots multiples)", () => {
  const st = (n) => Array.from({ length: n }, (_, i) => ({ id: "S" + i, x: 40 + 60 * i, y: 600, bodies: ["RUNNER"], ...(i === 0 ? { pre: "RUNNER" } : {}) }));
  bad({ stations: [] }, /de 1 à 4 stations/);
  bad({ stations: st(STATIONS_MAX + 1) }, /de 1 à 4 stations/);
  assert.equal(STATIONS_MAX, 4);
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: [], pre: "RUNNER" }] }, /bodies doit contenir de 1 à 4/);
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "TANK"], pre: "RUNNER" }] }, /châssis inconnu "TANK"/);
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "RUNNER"], pre: "RUNNER" }] }, /en double/);
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "SHIELD" }] }, /pas dans bodies/);
  // démarrage sans robot (21/12/2026) : permis s'il reste une impression possible au départ, refusé sinon
  assert.ok(buildLevel(stationJson({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"] }] })));
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"] }], budget: { total: 0 } }, /aucune impression possible au départ/);
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"] }], budget: { total: 2, per: { RUNNER: 0 } } }, /aucune impression possible au départ/);
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], unlock: "c1" }], checkpoints: [{ id: "c1", rect: { x: 600, y: 560, w: 40, h: 80 }, spawn: { x: 608, y: 600 } }] }, /aucune impression possible au départ/);
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "A", x: 90, y: 600, bodies: ["RUNNER"] }] }, /en double/);
  bad({ stations: [{ id: "A", x: 1270, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }] }, /hors du monde/);
  bad({ budget: undefined }, /budget \{ total, per\? \} obligatoire/);
  bad({ budget: { total: -1 } }, /budget.total/);
  bad({ budget: { total: 1.5 } }, /budget.total/);
  bad({ budget: { total: 1, per: { SHIELD: 1 } } }, /aucune station n'imprime "SHIELD"/);
  bad({ budget: { total: 1, per: { RUNNER: -1 } } }, /budget.per.RUNNER/);
  bad({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 90, y: 600, bodies: ["RUNNER"], unlock: "cpX" }] }, /point de contrôle "cpX" n'existe pas/);
  bad({ checkpoints: [{ id: "cp1", rect: { x: 500, y: 560, w: 20, h: 80 }, spawn: { x: 500, y: 600 } }], stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER", unlock: "cp1" }] }, /pré-imprimé ne peut pas être sur une station verrouillée/);
  for (const k of ["entry", "roster", "startChassis", "team", "squad"]) {
    const v = { entry: { x: 40, y: 600 }, roster: ["RUNNER"], startChassis: "RUNNER", team: { mode: "FREE", bodies: ["RUNNER"] }, squad: [{ chassis: "RUNNER", x: 90, y: 600 }] }[k];
    bad({ [k]: v }, new RegExp(`le champ ${k} est interdit`));
  }
  // 19/12/2026 (G3) : GRAVITY_FLIP permis avec des stations (tout le niveau se retourne)
  assert.doesNotThrow(() => buildLevel(stationJson({ traps: [{ id: "G", type: "GRAVITY_FLIP", rect: { x: 300, y: 560, w: 40, h: 80 } }] })));
  assert.throws(() => buildLevel({ id: "x", width: 640, entry: { x: 40, y: 600 }, budget: { total: 1 }, exit: { x: 560, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 640, h: 80 }] }), /budget n'a de sens qu'avec stations/);
});

// ===================== commit 2 : création de la partie =====================

test("partie : robot du départ relié à sa station, autres pré-imprimés EN VEILLE sur leur station (ids -1, -2…), stations sans robot vides, budget recopié", () => {
  const lv = stationLevel({
    stations: [
      { id: "A", x: 40, y: 600, bodies: ["RUNNER"] },
      { id: "B", x: 120, y: 600, bodies: ["SHIELD", "RUNNER"], pre: "SHIELD" },
      { id: "C", x: 200, y: 600, bodies: ["ATTRACTOR"], pre: "ATTRACTOR" },
      { id: "D", x: 280, y: 600, bodies: ["VACUUM"], pre: "VACUUM" },
    ],
    budget: { total: 3, per: { RUNNER: 1 } },
  });
  const s = createGame(lv);
  assert.equal(s.printer, 1, "départ : station du premier pré-imprimé");
  assert.equal(s.robot.id, 1); assert.equal(s.robot.chassis, "SHIELD");
  assert.equal(s.robot.x, 120 * SUB + (24 * SUB - CHASSIS.SHIELD.w) / 2, "centré sur sa station");
  assert.deepEqual(s.others.map((o) => [o.id, o.chassis]), [[-1, "ATTRACTOR"], [-2, "VACUUM"]]);
  assert.equal(s.others[1].y + s.others[1].h, (600 + 40) * SUB, "posé (pieds sur le sol de la station)");
  assert.deepEqual(s.stations, [{ robot: null, print: null }, { robot: 1, print: null }, { robot: -1, print: null }, { robot: -2, print: null }]);
  assert.deepEqual(s.budget, { total: 3, per: { RUNNER: 1 } });
  assert.notEqual(s.budget.per, lv.budget.per, "copie (l'état ne partage rien avec le niveau)");
  const one = createGame(stationLevel());
  assert.deepEqual(one.others, [], "un seul pré-imprimé : mécanique des robots multiples quand même active (liste vide)");
  assert.deepEqual(one.stations, [{ robot: 1, print: null }, { robot: null, print: null }]);
});

test("partie à stations : déterministe (même partie = même état, clone indépendant) ; un niveau SANS stations n'a aucun champ nouveau", () => {
  const lv = stationLevel(), a = createGame(lv), b = createGame(lv);
  assert.equal(hashState(a), hashState(b));
  const c = cloneState(a);
  for (let t = 0; t < 120; t++) { stepGame(a, lv, t % 30 < 20 ? 2 : 0, []); stepGame(c, lv, t % 30 < 20 ? 2 : 0, []); }
  assert.equal(hashState(a), hashState(c));
  const plain = createGame(buildLevel({ id: "x", width: 640, entry: { x: 40, y: 600 }, exit: { x: 560, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 640, h: 80 }] }));
  assert.equal("stations" in plain, false); assert.equal("budget" in plain, false); assert.equal("others" in plain, false);
});

// ===================== commit 3 : stock =====================

test("stock : min(reste du total, reste du plafond du corps) ; sans plafond, le total ; une impression décompte les deux ; pré-imprimés offerts", () => {
  const lv = stationLevel({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "ATTRACTOR", "SHIELD"], pre: "RUNNER" }], budget: { total: 3, per: { ATTRACTOR: 1, SHIELD: 0 } } });
  const s = createGame(lv);
  assert.deepEqual(s.budget, { total: 3, per: { ATTRACTOR: 1, SHIELD: 0 } }, "le robot pré-imprimé ne coûte rien");
  assert.deepEqual(["RUNNER", "ATTRACTOR", "SHIELD"].map((k) => stockOf(s, k)), [3, 1, 0]);
  assert.deepEqual(printableBodies(s, lv, 0), ["RUNNER", "ATTRACTOR"]);
  consumeStock(s, "ATTRACTOR");
  assert.deepEqual(s.budget, { total: 2, per: { ATTRACTOR: 0, SHIELD: 0 } });
  assert.deepEqual(["RUNNER", "ATTRACTOR", "SHIELD"].map((k) => stockOf(s, k)), [2, 0, 0], "plafond atteint");
  consumeStock(s, "RUNNER"); consumeStock(s, "RUNNER");
  assert.deepEqual(printableBodies(s, lv, 0), [], "total épuisé : plus rien, même sans plafond");
  const big = createGame(stationLevel({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "ATTRACTOR"], pre: "RUNNER" }], budget: { total: 1, per: { ATTRACTOR: 5 } } }));
  assert.equal(stockOf(big, "ATTRACTOR"), 1, "le total prime sur un plafond plus grand");
});

// ===================== commit 4 : impression universelle =====================
/** Avance d'un tick avec le masque `input` ; renvoie les événements du tick. */
const tick = (s, lv, input = 0) => { const ev = []; stepGame(s, lv, input, ev); return ev; };
const P = (i) => printerBit(i), S = (j) => selectBit(j);
const started = (ev) => ev.filter((e) => e.type === "printStarted").map((e) => [e.station, e.chassis]);

test("impression : PRINTER_i + SELECT_j dans le même tick imprime le j-ième corps de la station i, 36 ticks plus tard, en veille si un robot vit", () => {
  const lv = stationLevel(), s = createGame(lv);
  assert.deepEqual(started(tick(s, lv, P(1))), [], "station universelle, deux corps en stock : toucher seul ne choisit rien (aucune présélection)");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(1) | S(1))), [[1, "ATTRACTOR"]]);
  const t0 = s.tick;
  assert.deepEqual(s.budget, { total: 1 }, "stock décompté au lancement");
  assert.deepEqual(s.stations[1].print, { chassis: "ATTRACTOR", endTick: t0 + REPRINT_TICKS });
  let out = [];
  while (s.tick < t0 + REPRINT_TICKS - 1) out.push(...tick(s, lv, P(1) | S(1)));
  assert.equal(out.filter((e) => e.type === "stationPrinted" || e.type === "printStarted").length, 0, "rien avant 36 ticks, combinaison tenue sans effet");
  out = tick(s, lv, 0);
  const p = out.find((e) => e.type === "stationPrinted");
  assert.ok(p && p.station === 1 && p.chassis === "ATTRACTOR" && s.tick === t0 + REPRINT_TICKS);
  assert.equal(s.robot.chassis, "RUNNER", "le robot contrôlé ne change pas");
  const bot = s.others.find((o) => o.id === p.id);
  assert.ok(bot && bot.x === lv.stations[1].spawn.x + (ROBOT_W - CHASSIS.ATTRACTOR.w) / 2, "le robot imprimé attend en veille sur SA station");
  assert.equal(s.stations[1].robot, p.id);
  assert.equal(s.stations[1].print, null);
  assert.equal(s.nextChassis, "RUNNER", "l'ancien choix de corps n'est pas touché");
});

test("impression refusée : robot de la station vivant, impression déjà en cours, corps hors station, stock nul ; plusieurs stations en parallèle", () => {
  const lv = stationLevel({ stations: [
    { id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" },
    { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"] },
    { id: "C", x: 400, y: 600, bodies: ["ATTRACTOR", "RUNNER"] }], budget: { total: 3, per: { ATTRACTOR: 1 } } });
  const s = createGame(lv);
  assert.deepEqual(started(tick(s, lv, P(0) | S(0))), [], "le robot de A vit");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(1) | S(0))), [[1, "RUNNER"]]);
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(1) | S(1))), [], "une impression déjà en cours à B");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(2) | S(3))), [], "C n'a pas de 4e corps");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(2) | S(0))), [[2, "ATTRACTOR"]], "deux impressions en parallèle");
  assert.ok(s.stations[1].print && s.stations[2].print);
  tick(s, lv, 0);
  while (s.stations[2].print) tick(s, lv, 0);
  assert.equal(s.others.length, 2, "les deux robots sont sortis");
  // plafond de PLANEUR atteint : à la mort du robot de C, toucher C seul imprime le seul corps restant (COUREUR)
  s.others = s.others.filter((o) => o.id !== s.stations[2].robot);
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(2))), [[2, "RUNNER"]], "un seul corps en stock : toucher la station suffit");
});

test("impression : front montant de la COMBINAISON (garder les deux touches ne relance rien) ; sans robot vivant, le robot imprimé est contrôlé ; déterminisme", () => {
  const lv = stationLevel({ budget: { total: 5 } }), s = createGame(lv);
  tick(s, lv, P(1) | S(0));
  while (s.stations[1].print) tick(s, lv, P(1) | S(0));
  s.others = [];                                           // le robot de B « meurt » pendant qu'on garde les touches
  assert.deepEqual(started(tick(s, lv, P(1) | S(0))), [], "touches gardées : pas de nouvelle impression");
  assert.deepEqual(started(tick(s, lv, P(1) | S(0) | S(1))), [], "SELECT_1 enfoncé avec SELECT_0 tenu : SELECT_0 (le plus petit) prime et n'est pas neuf");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, S(1))), []);
  assert.deepEqual(started(tick(s, lv, S(1) | P(1))), [[1, "ATTRACTOR"]], "SELECT d'abord, puis PRINTER : la combinaison compte");
  // PRINTER tenu (bande de choix ouverte), puis SELECT sans relâcher : la combinaison compte aussi
  const w = createGame(lv);
  assert.deepEqual(started(tick(w, lv, P(1))), []);
  assert.deepEqual(started(tick(w, lv, P(1))), []);
  assert.deepEqual(started(tick(w, lv, P(1) | S(1))), [[1, "ATTRACTOR"]], "PRINTER d'abord, puis SELECT");
  const fresh = createGame(lv);
  assert.equal(canPrint(fresh, lv, 1, "RUNNER"), true);
  assert.equal(canPrint(fresh, lv, 1, "SHIELD"), false, "corps que la station n'imprime pas");
  const a = cloneState(s), b = cloneState(s);
  for (let k = 0; k < 40; k++) { tick(a, lv, 0); tick(b, lv, 0); }
  assert.equal(hashState(a), hashState(b));
  // unité : plus aucun robot vivant à la sortie de l'impression → il devient le robot contrôlé
  const u = createGame(lv), ev = [];
  u.robot = null; u.stations[0].robot = null;
  u.stations[1].print = { chassis: "ATTRACTOR", endTick: u.tick };
  stepStations(u, lv, { prHeld: 0, prNow: 0, selHeld: 0, selNow: 0 }, ev);
  assert.equal(u.robot.chassis, "ATTRACTOR");
  assert.equal(u.others.length, 0);
  assert.equal(u.stations[1].robot, u.robot.id);
});

// ===================== commit 5 (révisé le 14/12/2026) : PLUS d'impression automatique =====================
test("station dédiée : la mort de son robot ne lance RIEN (stationFreed) ; toucher la station (un seul corps possible) imprime ; stock nul : refus", () => {
  const lv = stationLevel({ budget: { total: 2 } }), s = createGame(lv);
  tick(s, lv, P(1) | S(0));                                          // B imprime un COUREUR (reste 1)
  for (let k = 0; k < 40; k++) tick(s, lv, INPUT.RIGHT);             // le robot de A s'éloigne de sa station
  const idA = s.robot.id;
  const ev = tick(s, lv, INPUT.SUICIDE);
  assert.ok(ev.some((e) => e.type === "robotDied"), "le robot de A meurt");
  assert.equal(started(ev).length, 0, "aucune impression automatique");
  assert.ok(ev.some((e) => e.type === "stationFreed" && e.station === 0), "la station A est libre");
  assert.deepEqual(s.budget, { total: 1 }, "budget intact");
  assert.equal(s.robot.id, s.stations[1].robot, "on contrôle le robot de B");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(0))), [[0, "RUNNER"]], "toucher A : un seul corps, il part");
  const t0 = s.tick;
  while (s.tick < t0 + REPRINT_TICKS) tick(s, lv, 0);
  const a = s.others.find((o) => o.id === s.stations[0].robot);
  assert.ok(a && a.id !== idA && a.chassis === "RUNNER", "le nouveau robot de A attend sur sa station");
  tick(s, lv, INPUT.SWAP); tick(s, lv, 0);
  tick(s, lv, INPUT.SUICIDE);
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(0))), [], "stock épuisé : refus");
  assert.equal(s.stations[0].print, null);
});

test("station universelle : la mort de son robot ne lance rien (le joueur choisit) ; dédiée avec plafond de son corps à 0 : rien", () => {
  const lv = stationLevel({ budget: { total: 4, per: { RUNNER: 1 } } }), s = createGame(lv);
  tick(s, lv, P(1) | S(1));                                          // B : PLANEUR
  while (s.stations[1].print) tick(s, lv, 0);
  tick(s, lv, INPUT.SWAP); tick(s, lv, 0);
  assert.equal(s.robot.chassis, "ATTRACTOR");
  const ev = tick(s, lv, INPUT.SUICIDE);
  assert.ok(ev.some((e) => e.type === "robotDied"));
  assert.equal(started(ev).length, 0, "universelle : aucune impression automatique");
  assert.equal(s.stations[1].robot, null);
  // A : plafond COUREUR 1 ; une impression manuelle de COUREUR à B l'épuise, la mort de A ne relance rien
  tick(s, lv, P(1) | S(0));
  for (let k = 0; k < 40; k++) tick(s, lv, INPUT.RIGHT);
  while (s.stations[1].print) tick(s, lv, 0);
  assert.equal(stockOf(s, "RUNNER"), 0);
  const ev2 = tick(s, lv, INPUT.SUICIDE);
  assert.ok(ev2.some((e) => e.type === "robotDied"));
  assert.equal(started(ev2).length, 0);
});

// ===================== commit 6 : plus aucun robot vivant =====================
/** Fait mourir le robot contrôlé loin de sa station (il marche d'abord vers la droite). Renvoie les événements de la mort. */
const dieAway = (s, lv, steps = 40) => { for (let k = 0; k < steps; k++) tick(s, lv, INPUT.RIGHT); return tick(s, lv, INPUT.SUICIDE); };

test("plus personne, impression en cours (lancée par le joueur) : REPRINTING vers cette station, le robot sort contrôlé ; d'autres ordres restent possibles", () => {
  const lv = stationLevel({ budget: { total: 3 } }), s = createGame(lv);
  for (let k = 0; k < 40; k++) tick(s, lv, INPUT.RIGHT);
  tick(s, lv, P(1) | S(0));                                          // B : COUREUR, lancé AVANT la mort
  const end = s.stations[1].print.endTick;
  const ev = tick(s, lv, INPUT.SUICIDE);
  assert.equal(started(ev).length, 0, "la mort de A ne lance rien");
  assert.equal(s.phase, "REPRINTING");
  assert.ok(ev.some((e) => e.type === "reprintStarted" && e.endTick === end));
  assert.deepEqual(s.spawn, lv.stations[1].spawn);
  assert.equal(s.reprintEndTick, end);
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(0))), [[0, "RUNNER"]], "on peut lancer une autre impression pendant l'attente");
  while (s.tick < end - 1) { tick(s, lv, 0); assert.equal(s.robot, null); }
  tick(s, lv, 0);
  assert.equal(s.phase, "PLAYING");
  assert.equal(s.robot.id, s.stations[1].robot, "le robot de B, contrôlé");
  assert.equal(s.reprintEndTick, -1);
  for (let k = 0; k < 5; k++) tick(s, lv, 0);
  assert.equal(s.others.length, 1, "le COUREUR de A sort ensuite, en veille");
});

test("plus personne, rien en cours mais du stock : WAITING, monde FIGÉ et tick inchangé jusqu'à un ordre valide ; sans stock : LOST", () => {
  const stations = [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "ATTRACTOR"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }];
  const lv = stationLevel({ stations, budget: { total: 1 } });
  const run = () => {
    const s = createGame(lv);
    const ev = dieAway(s, lv);
    assert.equal(s.phase, "WAITING");
    assert.ok(ev.some((e) => e.type === "stationsWaiting"));
    assert.ok(!ev.some((e) => e.type === "levelLost"), "pas de défaite alors qu'il reste du stock");
    const t = s.tick, h = hashState(s);
    for (let k = 0; k < 50; k++) tick(s, lv, 0);
    assert.equal(s.tick, t, "aucun tick consommé pendant le choix");
    assert.equal(hashState(s), h, "monde figé");
    assert.deepEqual(started(tick(s, lv, P(1))), [], "deux corps en stock : il faut choisir");
    assert.equal(s.phase, "WAITING");
    tick(s, lv, 0);
    assert.deepEqual(started(tick(s, lv, P(1) | S(1))), [[1, "ATTRACTOR"]]);
    assert.equal(s.tick, t, "l'ordre lui-même ne consomme pas de tick");
    assert.equal(s.phase, "REPRINTING");
    for (let k = 0; k < REPRINT_TICKS; k++) tick(s, lv, 0);
    assert.equal(s.tick, t + REPRINT_TICKS);
    assert.equal(s.phase, "PLAYING");
    assert.equal(s.robot.chassis, "ATTRACTOR");
    assert.ok(s.robot.x > lv.stations[1].spawn.x - ROBOT_W && s.robot.x < lv.stations[1].spawn.x + ROBOT_W, "sorti à B");
    // budget épuisé : la mort suivante est une défaite
    const ev2 = tick(s, lv, INPUT.SUICIDE);
    assert.equal(s.phase, "LOST");
    assert.ok(ev2.some((e) => e.type === "levelLost"));
    return hashState(s);
  };
  assert.equal(run(), run(), "déterminisme");
});

test("WAITING : un seul corps en stock, toucher la station suffit ; LOST d'emblée si aucune station ne peut imprimer", () => {
  const stations = [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "ATTRACTOR"], pre: "RUNNER" }];
  const lv = stationLevel({ stations, budget: { total: 2, per: { RUNNER: 0 } } }), s = createGame(lv);
  dieAway(s, lv);
  assert.equal(s.phase, "WAITING");
  assert.deepEqual(started(tick(s, lv, P(0))), [[0, "ATTRACTOR"]]);
  const z = createGame(stationLevel({ stations, budget: { total: 0 } }));
  dieAway(z, stationLevel({ stations, budget: { total: 0 } }));
  assert.equal(z.phase, "LOST");
});

test("WAITING : une carcasse morte en plein saut reste suspendue (monde figé) ; REPRINTING désigne l'impression la plus proche de sa fin", () => {
  const stations = [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "ATTRACTOR"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }];
  const lv = stationLevel({ stations, budget: { total: 1 } }), s = createGame(lv);
  for (let k = 0; k < 30; k++) tick(s, lv, INPUT.RIGHT);
  for (let k = 0; k < 6; k++) tick(s, lv, INPUT.JUMP);
  assert.equal(s.robot.onGround, false);
  tick(s, lv, INPUT.SUICIDE);
  assert.equal(s.phase, "WAITING");
  const c = s.carcasses[s.carcasses.length - 1], y = c.y;
  for (let k = 0; k < 20; k++) tick(s, lv, 0);
  assert.equal(s.carcasses[s.carcasses.length - 1].y, y, "la carcasse ne tombe pas pendant le choix");
  tick(s, lv, P(0) | S(0));
  for (let k = 0; k < 5; k++) tick(s, lv, 0);
  assert.ok(s.carcasses[s.carcasses.length - 1].y > y, "elle tombe dès que la partie repart");

  // deux impressions en cours quand le dernier robot meurt : on attend celle qui finit la première (C, lancée avant B)
  const lv2 = stationLevel({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }, { id: "C", x: 400, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }], budget: { total: 3 } }), u = createGame(lv2);
  tick(u, lv2, P(2) | S(1));
  const endC = u.stations[2].print.endTick;
  for (let k = 0; k < 5; k++) tick(u, lv2, INPUT.RIGHT);
  tick(u, lv2, P(1) | S(1));
  for (let k = 0; k < 3; k++) tick(u, lv2, INPUT.RIGHT);
  tick(u, lv2, INPUT.SUICIDE);
  assert.ok(u.stations[1].print.endTick > endC, "B finit après C");
  assert.equal(u.phase, "REPRINTING");
  assert.equal(u.reprintEndTick, endC);
  assert.deepEqual(u.spawn, lv2.stations[2].spawn);
});

// ===================== commit 7 : station occupée =====================
/** Amène le robot contrôlé sur la station B (x 200) et l'arrête. */
const walkOnto = (s, lv, x = 196) => { while (s.robot.x < x * 16) tick(s, lv, INPUT.RIGHT); for (let k = 0; k < 20; k++) tick(s, lv, 0); };

test("station occupée par un robot VIVANT : l'impression attend (événement printBlocked), le robot sort dès que la place se libère ; personne n'est détruit", () => {
  const lv = stationLevel({ budget: { total: 3 } }), s = createGame(lv);
  walkOnto(s, lv);
  const me = s.robot.id;
  tick(s, lv, P(1) | S(0));
  const end = s.stations[1].print.endTick;
  const ev = [];
  while (s.tick < end + 20) ev.push(...tick(s, lv, 0));
  assert.ok(ev.some((e) => e.type === "printBlocked" && e.station === 1 && e.tick === end), "annoncé une fois, à la fin prévue");
  assert.equal(ev.filter((e) => e.type === "printBlocked").length, 1);
  assert.ok(!ev.some((e) => e.type === "stationPrinted"));
  assert.ok(s.stations[1].print, "l'impression attend");
  assert.equal(s.robot.id, me, "le robot qui gêne est intact");
  const out = [];
  for (let k = 0; k < 30 && s.stations[1].print; k++) out.push(...tick(s, lv, INPUT.RIGHT));
  assert.ok(out.some((e) => e.type === "stationPrinted" && e.station === 1), "il s'en va : le robot sort");
});

test("carcasse sur une station : recyclée (SPAWN_CLEARED) quand le robot sort ; le robot n'est jamais imprimé dans un solide", () => {
  const lv = stationLevel({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "ATTRACTOR"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }], budget: { total: 3 } });
  const s = createGame(lv);
  walkOnto(s, lv);
  tick(s, lv, P(1) | S(1));
  tick(s, lv, INPUT.SUICIDE);                                    // il meurt SUR la station B qui imprime
  assert.equal(s.phase, "REPRINTING");
  const c = s.carcasses[0], ev = [];
  while (s.phase !== "PLAYING") ev.push(...tick(s, lv, 0));
  assert.ok(ev.some((e) => e.type === "carcassDestroyed" && e.id === c.id && e.reason === "SPAWN_CLEARED"));
  assert.equal(s.carcasses.length, 0);
  assert.equal(s.robot.chassis, "ATTRACTOR");
  assert.equal(s.stations[1].robot, s.robot.id);
});

test("station occupée par un robot EN VEILLE : l'impression attend aussi ; chaque robot imprimé reçoit un id neuf", () => {
  const lv = stationLevel({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }, { id: "C", x: 500, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: 3 } });
  const s = createGame(lv);
  walkOnto(s, lv);
  tick(s, lv, INPUT.SWAP); tick(s, lv, 0);                         // on prend le robot de C : celui de A reste EN VEILLE sur B
  assert.equal(s.robot.id, s.stations[2].robot);
  tick(s, lv, P(1) | S(0));
  const end = s.stations[1].print.endTick;
  while (s.tick < end + 5) tick(s, lv, 0);
  assert.ok(s.stations[1].print, "le robot en veille bloque la sortie");
  const ids = () => [s.robot, ...s.others].map((r) => r.id);
  const before = new Set(ids());
  tick(s, lv, INPUT.SWAP); tick(s, lv, 0);
  for (let k = 0; k < 40 && s.stations[1].print; k++) tick(s, lv, INPUT.RIGHT);
  assert.equal(s.stations[1].print, null);
  const all = ids();
  assert.equal(new Set(all).size, all.length, "ids distincts");
  assert.ok(!before.has(s.stations[1].robot), "id neuf pour le robot imprimé");
  tick(s, lv, P(1) | S(1));                                         // B est reprise : refus (son robot vit), aucun id gaspillé
  assert.equal(s.stations[1].print, null);
  const first = s.stations[1].robot;
  while (s.robot.id !== first) { tick(s, lv, INPUT.SWAP); tick(s, lv, 0); }
  tick(s, lv, INPUT.SUICIDE);                                      // le robot de B meurt : B se libère
  tick(s, lv, 0);
  for (let k = 0; k < 30 && s.robot && s.robot.x < 300 * 16; k++) tick(s, lv, INPUT.RIGHT);
  tick(s, lv, P(1) | S(1));
  while (s.stations[1].print) tick(s, lv, 0);
  assert.notEqual(s.stations[1].robot, first, "deux impressions : deux ids différents");
});

test("deux impressions qui finissent ensemble, sans mort entre elles : deux ids différents", () => {
  const lv = stationLevel({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }, { id: "C", x: 400, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }], budget: { total: 3 } });
  const s = createGame(lv);
  tick(s, lv, P(1) | P(2) | S(0));                                 // une seule station par tick : B
  tick(s, lv, 0);
  tick(s, lv, P(2) | S(1));                                        // puis C
  while (s.stations[1].print || s.stations[2].print) tick(s, lv, 0);
  const ids = [s.robot, ...s.others].map((r) => r.id);
  assert.equal(ids.length, 3);
  assert.equal(new Set(ids).size, 3);
});

// ===================== commit 8 : déblocage par point de contrôle =====================
const CP = { id: "K", rect: { x: 400, y: 500, w: 20, h: 140 }, spawn: { x: 400, y: 600 } };
const lockedLevel = (over = {}) => stationLevel({ checkpoints: [CP], stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"], unlock: "K" }], budget: { total: 3 }, ...over });

test("station verrouillée : aucune impression tant qu'aucun robot n'a touché son point de contrôle ; ensuite oui ; la réapparition ne bouge PAS", () => {
  const lv = lockedLevel(), s = createGame(lv);
  assert.deepEqual(started(tick(s, lv, P(1) | S(0))), [], "verrouillée");
  assert.equal(canPrint(s, lv, 1, "RUNNER"), false);
  const spawn = { ...s.spawn }, printer = s.printer, ev = [];
  while (!s.checkpoints[0].reached) ev.push(...tick(s, lv, INPUT.RIGHT));
  assert.ok(ev.some((e) => e.type === "checkpointReached"));
  assert.deepEqual(s.spawn, spawn, "pas de déplacement de la réapparition");
  assert.equal(s.printer, printer, "pas d'imprimante « choisie »");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(1) | S(0))), [[1, "RUNNER"]], "débloquée");
});

test("verrouillée et plus personne : elle ne compte pas pour l'attente (LOST) ; un robot EN VEILLE sur le point de contrôle le débloque aussi", () => {
  const lv = lockedLevel({ budget: { total: 3, per: { RUNNER: 0 } } }), s = createGame(lv);
  for (let k = 0; k < 10; k++) tick(s, lv, INPUT.RIGHT);
  tick(s, lv, INPUT.SUICIDE);
  assert.equal(s.phase, "LOST", "A sans stock, B verrouillée : rien ne peut imprimer");
  const lv2 = stationLevel({ checkpoints: [CP], stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" },
    { id: "B", x: 200, y: 600, bodies: ["RUNNER"], unlock: "K" }, { id: "C", x: 400, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: 3 } });
  const u = createGame(lv2);
  tick(u, lv2, 0);
  assert.equal(u.checkpoints[0].reached, true, "le robot en veille de C, posé dans le point de contrôle, le débloque");
  assert.equal(canPrint(u, lv2, 1, "RUNNER"), true);
});

// ===================== commit 9 : niveaux à stations =====================
test("Atelier (démonstration) : tuer le PLANEUR = ATTENTE ; toucher A = COUREUR ; le tuer = ATTENTE de nouveau, toucher A le réimprime ; universelle : il faut choisir", () => {
  const lv = buildLevel(JSON.parse(fs.readFileSync(new URL("../levels/essai-station-04.json", import.meta.url), "utf8")));
  const s = createGame(lv);
  assert.equal(s.robot.chassis, "ATTRACTOR");
  tick(s, lv, INPUT.SUICIDE);
  assert.equal(s.phase, "WAITING");
  assert.deepEqual(started(tick(s, lv, P(0))), [[0, "RUNNER"]], "A, dédiée : la touche de la station suffit");
  while (s.phase !== "PLAYING") tick(s, lv, 0);
  for (let k = 0; k < 15; k++) tick(s, lv, INPUT.RIGHT);
  const ev = tick(s, lv, INPUT.SUICIDE);
  assert.equal(started(ev).length, 0, "aucune impression automatique");
  assert.equal(s.phase, "WAITING", "plus personne : on attend le toucher");
  assert.deepEqual(started(tick(s, lv, P(0))), [[0, "RUNNER"]], "toucher A : réimpression");
  while (s.phase !== "PLAYING") tick(s, lv, 0);
  assert.equal(s.robot.chassis, "RUNNER");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(2))), [], "C universelle, deux corps : il faut choisir");
  tick(s, lv, 0);
  assert.deepEqual(started(tick(s, lv, P(2) | S(1))), [[2, "ATTRACTOR"]]);
  assert.equal(s.budget.total, 1);
});

test("niveaux à stations : la solution déclarée gagne ; essai-station-01/02 ont un budget de 0 (traductions fidèles d'essai-duo-01/02)", () => {
  for (const id of ["essai-station-01", "essai-station-02", "essai-station-03", "essai-station-04"]) {
    const raw = JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8")), lv = buildLevel(raw);
    const s = createGame(lv);
    for (const [m, n] of raw.declaredSolution) for (let k = 0; k < n && s.phase !== "WON"; k++) stepGame(s, lv, m, []);
    assert.equal(s.phase, "WON", id);
  }
  assert.equal(buildLevel(JSON.parse(fs.readFileSync(new URL("../levels/essai-station-01.json", import.meta.url), "utf8"))).budget.total, 0);
  assert.equal(buildLevel(JSON.parse(fs.readFileSync(new URL("../levels/essai-station-02.json", import.meta.url), "utf8"))).budget.total, 0);
});

// ===================== commit 10 : clé du solveur =====================
test("solveur : la clé distingue une impression en cours et le budget ; niveau sans stations : clé sans partie « stations »", async () => {
  const { keyOf } = await import("../tools/solver.js");
  const lv = stationLevel({ budget: { total: 3 } }), a = createGame(lv), b = createGame(lv);
  assert.equal(keyOf(a, false), keyOf(b, false));
  tick(b, lv, P(1) | S(1)); tick(a, lv, 0);
  assert.notEqual(keyOf(a, false), keyOf(b, false), "impression en cours + budget");
  const c = cloneState(a); c.budget.total = 1;
  assert.notEqual(keyOf(a, false), keyOf(c, false), "budget seul");
  const solo = buildLevel(JSON.parse(fs.readFileSync(new URL("../levels/mvp-01.json", import.meta.url), "utf8")));
  assert.ok(!keyOf(createGame(solo), false).includes("|S"));
});
