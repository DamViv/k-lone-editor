// SÉLECTION DIRECTE D'UN ROBOT (niveaux à plusieurs robots, 15/12/2026) : SWAP + SELECT_i tenus ensemble = prendre directement
// le i-ème robot vivant (ordre stable de la colonne, squadOrder), en UN changement, sans robot intermédiaire.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, squadOrder } from "../src/core/game.js";
import { INPUT, selectBit } from "../src/core/input.js";
import { cloneState, hashState } from "../src/core/state.js";
import { unrle } from "../src/core/replay.js";
import { stationLevel } from "./helpers/stations.js";

const { SWAP, RIGHT, JUMP, SUICIDE } = INPUT;
const raw = (n) => JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8"));
const load = (n) => buildLevel(raw(n));
const ids = (s) => [s.robot && s.robot.id, ...s.others.map((o) => o.id)];
/** Partie de La tour (4 robots) après quelques ticks au repos. */
function tower() {
  const level = load("essai-duo-02"), state = createGame(level, []);
  for (let t = 0; t < 40; t++) stepGame(state, level, 0, []);
  return { level, state };
}
const tick = (g, input) => { const ev = []; stepGame(g.state, g.level, input, ev); return ev; };
const switches = (ev) => ev.filter((e) => e.type === "robotSwitched");

test("squadOrder : ordre stable (imprimé d'abord, puis -1, -2, -3), indépendant du robot contrôlé ; vide sans robots multiples", () => {
  const g = tower();
  assert.deepEqual(squadOrder(g.state).map((r) => r.id), [1, -1, -2, -3]);
  tick(g, SWAP); tick(g, 0);
  assert.deepEqual(squadOrder(g.state).map((r) => r.id), [1, -1, -2, -3], "après un E : même ordre");
  assert.deepEqual(squadOrder(createGame(load("trio-01"))), []);
});

test("sélection directe : SWAP + SELECT2 prend le 3e robot de 4 en UN tick, un seul robotSwitched, aucun intermédiaire", () => {
  const g = tower();
  assert.equal(g.state.robot.id, 1);
  const next = g.state.nextChassis;
  const ev = tick(g, SWAP | selectBit(2));
  assert.equal(g.state.robot.id, -2, "le 3e robot de la colonne est contrôlé dès ce tick");
  assert.deepEqual(switches(ev).map((e) => [e.from, e.to]), [[1, -2]], "un seul changement, directement vers le visé");
  assert.equal(ev.filter((e) => e.type === "chassisSelected").length, 0, "SELECT consommé : pas de choix du prochain corps");
  assert.equal(g.state.nextChassis, next);
  // file de veille identique à celle de deux appuis sur E (le cycle E/Tab continue comme avant)
  const h = tower();
  tick(h, SWAP); tick(h, 0); tick(h, SWAP);
  assert.deepEqual(ids(g.state), ids(h.state));
  // garder la combinaison enfoncée ne refait rien ; la relâcher non plus
  assert.equal(switches(tick(g, SWAP | selectBit(2))).length, 0);
  assert.equal(switches(tick(g, 0)).length, 0);
  assert.equal(g.state.robot.id, -2);
  // front montant de SWAP : changer de SELECT en gardant SWAP enfoncé ne change pas de robot
  tick(g, SWAP | selectBit(0)); tick(g, SWAP | selectBit(1));
  assert.equal(g.state.robot.id, 1, "premier appui : robot 1");
  assert.equal(switches(tick(g, SWAP | selectBit(3))).length, 0, "SWAP toujours enfoncé : rien");
  assert.equal(g.state.robot.id, 1);
});

test("sélection directe : robot déjà contrôlé ou absent : rien, aucun événement, file inchangée", () => {
  const g = tower();
  const before = ids(g.state);
  let ev = tick(g, SWAP | selectBit(0));                       // le robot 1 est déjà contrôlé
  assert.deepEqual(ev.filter((e) => e.type === "robotSwitched" || e.type === "chassisSelected"), []);
  assert.deepEqual(ids(g.state), before);
  tick(g, 0);
  const duo = load("essai-duo-01"), s = createGame(duo, []);   // 2 robots : pas de 3e ni de 4e
  for (let t = 0; t < 10; t++) stepGame(s, duo, 0, []);
  const b2 = ids(s);
  for (const i of [2, 3]) {
    ev = []; stepGame(s, duo, SWAP | selectBit(i), ev); stepGame(s, duo, 0, ev);
    assert.deepEqual(ev.filter((e) => e.type === "robotSwitched" || e.type === "chassisSelected"), [], `SELECT${i} absent`);
  }
  assert.deepEqual(ids(s), b2);
  // pendant un transit : rien non plus (comme E)
  const t = tower();
  t.state.transit = { stub: true };
  assert.equal(switches(tick(t, SWAP | selectBit(3))).length, 0);
  assert.equal(t.state.robot.id, 1);
});

test("sélection directe : les touches tenues n'agissent que sur le robot visé, contrôlé dès ce tick (comme après E)", () => {
  const g = tower();
  const x0 = Object.fromEntries(squadOrder(g.state).map((r) => [r.id, r.x]));
  tick(g, SWAP | selectBit(2) | RIGHT);
  for (let k = 0; k < 4; k++) tick(g, RIGHT);
  const at = Object.fromEntries(squadOrder(g.state).map((r) => [r.id, r.x]));
  assert.ok(at[-2] > x0[-2], "le visé avance dès le tick du changement");
  // 1 et -1 sont les robots que l'ancien chemin (E, E) aurait contrôlés au passage : ils ne bougent pas (-3 peut être poussé par -2)
  for (const id of [1, -1]) assert.equal(at[id], x0[id], `robot ${id} immobile`);
  // SAUT déjà enfoncé : le visé ne saute pas (prevJump), exactement comme avec E
  const a = tower(), b = tower();
  tick(a, JUMP); tick(a, SWAP | selectBit(1) | JUMP);
  tick(b, JUMP); tick(b, SWAP | JUMP);
  assert.equal(a.state.robot.id, -1); assert.equal(b.state.robot.id, -1);
  assert.equal(a.state.robot.vy, b.state.robot.vy);
  assert.equal(a.state.robot.vy, 0, "pas de saut");
  // ⏻ enfoncé avec la combinaison : c'est le visé qui meurt, aucun autre
  const d = tower(), ev = tick(d, SWAP | selectBit(3) | SUICIDE);
  const died = ev.filter((e) => e.type === "robotDied");
  assert.equal(died.length, 1);
  assert.ok(!d.state.others.some((o) => o.id === -3) && d.state.robot?.id !== -3, "le 4e robot (visé) est mort");
  assert.ok(squadOrder(d.state).some((r) => r.id === 1), "le robot 1 vit");
});

test("sans robots multiples : SWAP + SELECT garde l'ancien sens (cycle puis choix direct du corps)", () => {
  const level = load("trio-01"), s = createGame(level, []), ev = [];
  stepGame(s, level, SWAP | selectBit(2), ev);
  assert.equal(s.nextChassis, level.roster[2]);
  assert.ok(ev.some((e) => e.type === "chassisSelected"));
});

test("sélection directe : déterministe (deux parties identiques donnent le même état)", () => {
  const play = () => { const g = tower(); tick(g, SWAP | selectBit(2)); for (let k = 0; k < 20; k++) tick(g, RIGHT); tick(g, 0); tick(g, SWAP | selectBit(0)); return hashState(g.state); };
  assert.equal(play(), play());
});

// Ensemble : les 7 niveaux à squad ou à stations. Le long de la solution déclarée (un tick sur 7 où un robot est contrôlé), chaque
// SELECT_i (avec SWAP) prend directement le i-ème robot (un seul événement) ou ne fait rien s'il n'existe pas / est déjà contrôlé.
const MULTI = ["essai-duo-01", "essai-duo-02", "essai-station-01", "essai-station-02", "essai-station-03", "essai-station-04", "essai-station-05"];
test("sélection directe : les 7 niveaux à squad ou à stations, le long de leur solution déclarée", () => {
  let checked = 0;
  const SEVERAL = ["essai-duo-01", "essai-duo-02", "essai-station-01", "essai-station-02", "essai-station-03"];   // plusieurs robots vivants le long de la solution
  for (const id of MULTI) {
    const json = raw(id), level = buildLevel(json), state = createGame(level, []);
    const inputs = unrle(json.declaredSolution);
    let here = 0, several = 0;
    for (let t = 0; t < inputs.length && state.phase !== "WON"; t++) {
      if (t % 7 === 0 && state.phase === "PLAYING" && state.robot && !state.transit) {
        if (state.others.length > 0) several++;
        for (let i = 0; i < 4; i++) {
          const c = cloneState(state), ev = [];
          c.prevSwap = false;
          const order = squadOrder(c), target = order[i];
          stepGame(c, level, SWAP | selectBit(i), ev);
          const sw = switches(ev);
          if (!target || target.id === state.robot.id) assert.equal(sw.length, 0, `${id} t=${t} SELECT${i} : rien`);
          else {
            assert.deepEqual(sw.map((e) => e.to), [target.id], `${id} t=${t} SELECT${i} : un seul changement vers ${target.id}`);
            assert.equal(c.robot && c.robot.id, target.id);
          }
          assert.equal(ev.filter((e) => e.type === "chassisSelected" || e.type === "printStarted").length, 0, `${id} t=${t} : SELECT consommé`);
          here++;
        }
      }
      stepGame(state, level, inputs[t], []);
    }
    assert.equal(state.phase, "WON", `${id} : la solution gagne encore`);
    assert.ok(here > 0, `${id} : des ticks vérifiés`);
    assert.equal(several > 0, SEVERAL.includes(id), `${id} : plusieurs robots vivants le long de la solution ?`);
    checked += here;
  }
  assert.ok(checked > 100);
});

test("sélection directe : le robot quitté s'arrête (vx = 0), comme avec E", () => {
  const a = tower(), b = tower();
  for (const g of [a, b]) for (let k = 0; k < 3; k++) tick(g, RIGHT);
  const q = a.state.robot;
  assert.ok(q.vx > 0, "le robot 1 court");
  tick(a, SWAP | selectBit(1)); tick(b, SWAP);
  assert.equal(q.vx, 0, "arrêté par la sélection directe");
  assert.equal(b.state.others.find((o) => o.id === 1).vx, 0, "arrêté par E");
});

test("sélection directe : les bits SELECT du tick sont consommés (une station n'imprime pas en même temps)", () => {
  // station B universelle (COUREUR, PLANEUR), libre : PRINTER1 tenu puis SELECT1 enfoncé = imprimer le PLANEUR à B
  const run = (extra) => {
    const level = stationLevel(), s = createGame(level, []), ev = [];
    for (let t = 0; t < 5; t++) stepGame(s, level, 0, []);
    stepGame(s, level, INPUT.PRINTER1, []);
    stepGame(s, level, INPUT.PRINTER1 | selectBit(1) | extra, ev);
    return { s, ev };
  };
  const ref = run(0);
  assert.ok(ref.s.stations[1].print, "témoin (sans SWAP) : impression");
  const got = run(SWAP);
  assert.equal(got.ev.filter((e) => e.type === "printStarted").length, 0, "avec SWAP : sélection de robot, pas d'impression");
  assert.ok(!got.s.stations[1].print);
});
