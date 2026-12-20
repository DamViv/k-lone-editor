import test from "node:test";
import { onScreen } from "./helpers/screen-dir.js";   // ◀ ▶ échangés en gravité inversée : touches « à l'écran »
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, canSuicide } from "../src/core/game.js";
import { createRenderer } from "../src/render/renderer.js";
import { TRANSIT_TICKS, PORTAL_TRANSIT_TICKS, GATE_CENTER_TOLERANCE } from "../src/core/gates.js";
import { portalPhase, padRole, FLASH_AT, IDLE_LIFT } from "../src/render/gateAnim.js";
import { hashState } from "../src/core/state.js";
import { px } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";

const BASE = {
  id: "g", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 }],
};
const portal = (id, x, pair, params = {}) => ({ id, type: "PORTAL", rect: { x, y: 632, w: 44, h: 8 }, params: { pair, ...params } });
const inverter = (id, x, params = {}) => ({ id, type: "INVERTER", rect: { x, y: 632, w: 44, h: 8 }, params });
const ceilingInverter = (id, x) => ({ id, type: "INVERTER", rect: { x, y: 100, w: 44, h: 8 }, params: { dir: "DOWN" } });
function make(traps, extra = {}) {
  const lv = buildLevel({ ...BASE, traps, ...extra });
  const events = [], st = createGame(lv, events);
  st.robot.x = px(900); st.robot.y = px(600);                          // à l'écart
  return { lv, st, events, run: (n = 1, inp = 0) => { for (let i = 0; i < n; i++) stepGame(st, lv, onScreen(st, inp), events); } };
}
const stand = (m, padX) => { m.st.robot.x = px(padX + 22 - 12); m.st.robot.y = px(600); m.st.robot.vx = 0; m.st.robot.vy = 0; };
const rx = (m) => Math.round(m.st.robot.x / 16);
let uid = 700;
const corpse = (m, x, w = 24, h = 40) => { const c = { id: uid++, chassis: "RUNNER", x: px(x), y: px(640 - h), w: px(w), h: px(h), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 }; m.st.carcasses.push(c); return c; };
const evs = (m, t) => m.events.filter((e) => e.type === t);

// ===================== CHARGEUR =====================
test("chargeur : un portail doit avoir un partenaire existant (et différent) ; un inverseur doit avoir une surface en face de sa colonne", () => {
  assert.throws(() => buildLevel({ ...BASE, traps: [{ id: "p", type: "PORTAL", rect: { x: 200, y: 632, w: 44, h: 8 }, params: {} }] }), /aucun partenaire/);
  assert.throws(() => buildLevel({ ...BASE, traps: [portal("p", 200, "zzz")] }), /n'existe pas/);
  assert.throws(() => buildLevel({ ...BASE, traps: [portal("p", 200, "p")] }), /lui-même/);
  assert.throws(() => buildLevel({ ...BASE, traps: [portal("a", 200, "s"), { id: "s", type: "SPIKES", rect: { x: 500, y: 620, w: 40, h: 20 } }] }), /n'existe pas/);
  assert.throws(() => buildLevel({ ...BASE, terrain: [{ x: 0, y: 640, w: 1280, h: 80 }], traps: [inverter("i", 500)] }), /aucune surface en face/);
  assert.throws(() => buildLevel({ ...BASE, traps: [portal("a", 200, "b", { facing: "LEFT" }), portal("b", 600, "a")] }), /facing/);
  const lv = buildLevel({ ...BASE, traps: [inverter("i", 500), ceilingInverter("c", 800)] });
  assert.deepEqual([lv.traps[0].gate.surfaceY / 16, lv.traps[0].gate.gravity], [100, -1], "colonne vers le plafond : arrive sous le plafond (y=100), gravité inversée");
  assert.deepEqual([lv.traps[1].gate.surfaceY / 16, lv.traps[1].gate.gravity], [640, 1], "colonne vers le sol");
  assert.equal(lv.hasGates, true);
  assert.equal(buildLevel({ ...BASE, traps: [] }).hasGates, false);
});

test("chargeur : la gravité d'une imprimante vaut 1 ou -1 (1 par défaut)", () => {
  const lv = buildLevel({ ...BASE, entry: { x: 80, y: 100, gravity: -1 }, checkpoints: [{ id: "c", rect: { x: 500, y: 100, w: 10, h: 540 }, spawn: { x: 520, y: 600 } }] });
  assert.deepEqual(lv.printers.map((p) => p.gravity), [-1, 1]);
  assert.throws(() => buildLevel({ ...BASE, entry: { x: 80, y: 600, gravity: 2 } }), /gravity/);
  assert.throws(() => buildLevel({ ...BASE, checkpoints: [{ id: "c", rect: { x: 500, y: 100, w: 10, h: 540 }, spawn: { x: 520, y: 600 }, gravity: 0 }] }), /gravity/);
});

// ===================== PORTAIL =====================
test("portail : le robot posé sur la pastille est CAPTURÉ, puis ressort sur l'autre pastille après le transit, la gravité inchangée", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]);
  stand(m, 200); m.run(1);
  assert.ok(m.st.transit, "capturé");
  assert.equal(m.st.transit.kind, "PORTAL");
  assert.equal(evs(m, "gateEnter").length, 1);
  m.run(8); assert.ok(m.st.transit);
  assert.ok(rx(m) < 300, "pendant la 1re moitié du transit il est encore à l'entrée (il s'enfonce)");
  m.run(PORTAL_TRANSIT_TICKS / 2 + 2); assert.ok(m.st.transit);
  assert.ok(rx(m) > 650, "puis il est déjà à la sortie (il remonte)");
  m.run(PORTAL_TRANSIT_TICKS);
  assert.equal(m.st.transit, null);
  assert.equal(evs(m, "gateExit").length, 1);
  assert.ok(Math.abs(rx(m) + 12 - 722) <= 2, "ressorti au centre du portail B (x=722) : " + rx(m));
  assert.equal(m.st.gravityDir, 1);
});

test("portail : pendant le transit le robot est invulnérable, n'obéit plus aux entrées, ne peut pas s'autodétruire", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a"), { id: "l", type: "LASER", rect: { x: 210, y: 100, w: 12, h: 540 }, params: { emitter: "TOP", always: true } }]);
  stand(m, 200); m.run(1);
  assert.ok(m.st.transit, "capturé avant que le laser (juste au-dessus de la pastille) ne le touche");
  const x0 = m.st.robot.x;
  m.run(10, INPUT.RIGHT | INPUT.JUMP | INPUT.SUICIDE);
  assert.equal(m.st.deaths, 0);
  assert.equal(m.st.robot.x, x0, "il n'a pas bougé malgré les entrées");
  assert.equal(canSuicide(m.st), false);
  m.run(PORTAL_TRANSIT_TICKS);
  assert.equal(m.st.deaths, 0, "indemne, de l'autre côté");
});

test("portail : le verrou empêche de repartir aussitôt ; il faut quitter la pastille d'arrivée (aller-retour)", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]);
  stand(m, 200); m.run(PORTAL_TRANSIT_TICKS + 3);
  assert.equal(m.st.transit, null); assert.ok(m.st.gateLock);
  m.run(40); assert.equal(m.st.transit, null, "toujours sur B : pas de retour automatique");
  m.st.robot.x = px(780); m.run(3);
  assert.equal(m.st.gateLock, false, "il a quitté la pastille : le verrou est levé");
  stand(m, 700); m.run(1);
  assert.ok(m.st.transit, "il peut maintenant reprendre le portail dans l'autre sens");
  m.run(PORTAL_TRANSIT_TICKS + 2);
  assert.ok(Math.abs(rx(m) + 12 - 222) <= 2, "revenu en A");
});

test("portail de SORTIE sans partenaire déclaré : il suffit qu'un seul des deux nomme l'autre", () => {
  const lv = buildLevel({ ...BASE, traps: [portal("a", 200, "b"), { id: "b", type: "PORTAL", rect: { x: 700, y: 632, w: 44, h: 8 }, params: {} }] });
  assert.equal(lv.traps[0].gate.to, 1);
  assert.equal(lv.traps[1].gate.to, 0, "aller-retour implicite");
});

test("portail à SENS UNIQUE : A envoie vers B, mais B ne renvoie pas vers A", () => {
  const m = make([portal("a", 200, "b", { oneWay: true }), portal("b", 700, "a")]);
  stand(m, 700); m.run(5);
  assert.equal(m.st.transit, null, "B n'est qu'une sortie");
  stand(m, 200); m.run(1);
  assert.ok(m.st.transit);
});

test("portail inactif (état initial) ou dont l'arrivée est inactive : il ne s'ouvre pas ; un bouton peut l'activer", () => {
  const off = make([portal("a", 200, "b", { startOn: false }), portal("b", 700, "a")]);
  stand(off, 200); off.run(5); assert.equal(off.st.transit, null, "départ inactif");
  const offDest = make([portal("a", 200, "b"), portal("b", 700, "a", { startOn: false })]);
  stand(offDest, 200); offDest.run(5); assert.equal(offDest.st.transit, null, "arrivée inactive");
  const m = make([portal("a", 200, "b", { startOn: false }), portal("b", 700, "a", { startOn: false })], { plates: [{ id: "s", kind: "SWITCH", rect: { x: 400, y: 634, w: 30, h: 6 }, links: [{ id: "a", mode: "SET_ON" }, { id: "b", mode: "SET_ON" }] }] });
  m.st.robot.x = px(405); m.st.robot.y = px(600); m.run(3);                 // il appuie sur l'interrupteur
  stand(m, 200); m.run(1);
  assert.ok(m.st.transit, "les deux portails sont actifs : ça passe");
});

test("portail : une arrivée BLOQUÉE par un cadavre posé là empêche le départ (événement non répété), jusqu'à ce que le cadavre DISPARAISSE", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]);
  corpse(m, 710);
  stand(m, 200); m.run(40);
  assert.equal(m.st.transit, null, "bloqué tant que le cadavre est là");
  const n = evs(m, "gateBlocked").length;
  assert.ok(n >= 1 && n <= 2, `${n} événement(s) pour 40 ticks`);
  m.run(80);
  assert.equal(m.st.carcasses.length, 0, "le cadavre posé sur la pastille a disparu");
  assert.ok(m.st.transit || m.st.gateLock, "l'arrivée est libre : le robot a pu partir");
});

test("portail : un CADAVRE poussé sur la pastille est téléporté, bloque ensuite l'arrivée, et ne repart pas aussitôt", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]);
  const c = corpse(m, 210);
  m.run(2);
  assert.ok(Math.abs(c.x / 16 + 12 - 722) <= 2, "téléporté sur B : " + c.x / 16);
  assert.evals = null;
  assert.equal(evs(m, "gateWarp").length, 1);
  m.run(30); assert.equal(evs(m, "gateWarp").length, 1, "il ne repart pas (verrou)");
  stand(m, 200); m.run(5);
  assert.equal(m.st.transit, null, "le cadavre posé sur B bloque l'arrivée du robot");
  // un 2e cadavre ne peut pas non plus arriver tant que B est occupé
  const c2 = corpse(m, 215); m.run(3);
  assert.ok(c2.x / 16 < 300, "il reste devant A");
});

// ===================== INVERSEUR DE GRAVITÉ =====================
test("inverseur au sol : le robot est emporté jusqu'au plafond, arrive suspendu, gravité inversée ; il marche ensuite au plafond", () => {
  const m = make([inverter("i", 500)]);
  stand(m, 500); m.run(1);
  assert.equal(m.st.transit.kind, "INVERTER");
  const ys = [];
  for (let k = 0; k < TRANSIT_TICKS - 2; k++) { m.run(1); ys.push(m.st.robot.y / 16); }
  for (let k = 1; k < ys.length; k++) assert.ok(ys[k] <= ys[k - 1] + 1e-9, "il monte sans cesse");
  assert.equal(m.st.gravityDir, 1, "la gravité s'inverse à l'ARRIVÉE");
  m.run(4);
  assert.equal(m.st.transit, null);
  assert.equal(m.st.gravityDir, -1);
  assert.equal(m.st.robot.y / 16, 100, "suspendu sous le plafond (haut du corps à y=100)");
  m.run(10);
  assert.equal(m.st.robot.onGround, true, "il est debout au plafond");
  assert.equal(m.st.robot.y / 16, 100);
  const x0 = m.st.robot.x; m.run(20, INPUT.RIGHT);
  assert.ok(m.st.robot.x > x0, "il marche au plafond");
});

test("inverseur : il ne se redéclenche pas tant qu'on reste dessus ; et il ignore un robot déjà dans le bon sens", () => {
  const m = make([inverter("i", 500), ceilingInverter("c", 800)]);
  stand(m, 800); m.run(3);                                             // gravité normale : l'inverseur du plafond (qui remet à l'endroit) ne fait rien
  assert.equal(m.st.transit, null);
  stand(m, 500); m.run(TRANSIT_TICKS + 5);
  assert.equal(m.st.gravityDir, -1);
  m.run(30);
  assert.equal(m.st.transit, null);
  assert.equal(m.st.gravityDir, -1, "pas de rebond tout de suite (verrou), et le sol-inverseur ne reprend pas un robot déjà inversé");
});

test("inverseur au plafond : il ramène le robot au sol, gravité normale", () => {
  const m = make([inverter("i", 500), ceilingInverter("c", 800)]);
  stand(m, 500); m.run(TRANSIT_TICKS + 5);
  assert.equal(m.st.gravityDir, -1);
  m.st.robot.x = px(900); m.run(5);                                    // il quitte la pastille d'arrivée : verrou levé
  m.st.robot.x = px(800 + 22 - 12); m.st.robot.y = px(100); m.st.robot.vy = 0; m.run(1);
  assert.equal(m.st.transit && m.st.transit.kind, "INVERTER");
  m.run(TRANSIT_TICKS + 5);
  assert.equal(m.st.gravityDir, 1);
  assert.equal(m.st.robot.y / 16, 600);
});

test("inverseur : seul le robot vivant est emporté (un cadavre ne bouge pas) ; arrivée bloquée = renvoyé à son point de départ", () => {
  const m = make([inverter("i", 500)]);
  const c = corpse(m, 510); m.run(5);
  assert.ok(Math.abs(c.y / 16 - 600) < 1, "le cadavre reste au sol");
  const b = make([inverter("i", 500)], { terrain: [...BASE.terrain, { x: 480, y: 100, w: 100, h: 20 }] });      // une dalle sous le plafond : la colonne s'arrête dessous
  assert.equal(b.lv.traps[0].gate.surfaceY / 16, 120);
  stand(b, 500); b.run(1);
  assert.ok(b.st.transit);
  b.run(TRANSIT_TICKS + 3);
  assert.equal(b.st.robot.y / 16, 120, "suspendu sous la dalle (première surface en face)");
});

// ===================== GRAVITÉ DE L'IMPRIMANTE =====================
test("imprimante au plafond : le robot en sort avec la gravité inversée, suspendu, et retombe vers le plafond ; l'imprimante du départ le remet à l'endroit", () => {
  const cp = { id: "c", rect: { x: 500, y: 100, w: 10, h: 540 }, spawn: { x: 520, y: 100 }, gravity: -1 };
  const lv = buildLevel({ ...BASE, checkpoints: [cp] });
  const events = [], st = createGame(lv, events);
  assert.equal(st.gravityDir, 1);
  st.checkpoints[0].reached = true; st.printer = 1; st.spawn = { ...lv.printers[1].spawn };
  stepGame(st, lv, INPUT.SUICIDE, events);
  for (let i = 0; i < 80; i++) stepGame(st, lv, 0, events);
  assert.equal(st.phase, "PLAYING");
  assert.equal(st.gravityDir, -1, "gravité de l'imprimante 2");
  assert.equal(st.robot.y / 16, 100, "suspendu au plafond");
  for (let i = 0; i < 10; i++) stepGame(st, lv, 0, events);
  assert.equal(st.robot.onGround, true);
  stepGame(st, lv, INPUT.PRINTER0, events); stepGame(st, lv, 0, events);
  stepGame(st, lv, INPUT.SUICIDE, events);
  for (let i = 0; i < 80; i++) stepGame(st, lv, 0, events);
  assert.equal(st.gravityDir, 1, "retour à l'imprimante du départ : gravité normale");
  assert.equal(st.robot.y / 16, 600);
});

test("imprimante au plafond : un corps plat (aspirateur, 14 px) est bien suspendu au plafond, pas flottant", () => {
  const lv = buildLevel({ ...BASE, roster: ["VACUUM"], startChassis: "VACUUM", entry: { x: 80, y: 100, gravity: -1 } });
  const st = createGame(lv, []);
  assert.equal(st.robot.y / 16, 100);
  assert.equal(st.robot.h / 16, 14);
  for (let i = 0; i < 10; i++) stepGame(st, lv, 0, []);
  assert.equal(st.robot.onGround, true);
  assert.equal(st.robot.y / 16, 100);
});

test("le niveau de départ lui-même peut commencer à l'envers (gravité de l'entrée)", () => {
  const lv = buildLevel({ ...BASE, entry: { x: 80, y: 100, gravity: -1 } });
  assert.equal(createGame(lv, []).gravityDir, -1);
});

test("déterminisme : portails, inverseur et cadavres téléportés donnent exactement la même partie", () => {
  const play = () => {
    uid = 700;
    const m = make([portal("a", 200, "b"), portal("b", 700, "a"), inverter("i", 500), ceilingInverter("c", 900)]);
    for (let t = 0; t < 600; t++) {
      if (t === 5) stand(m, 200);
      if (t === 100) m.st.robot.x = px(800);
      if (t === 120) corpse(m, 208);
      if (t === 200) stand(m, 500);
      m.run(1, t % 50 < 20 ? INPUT.RIGHT : 0);
    }
    return hashState({ s: m.st, e: m.events });
  };
  assert.equal(play(), play());
});

// ===================== CAPTURE CENTRÉE =====================
test("centrage : frôler la pastille ne déclenche rien ; il faut que le CENTRE du corps soit à moins de 8 px du centre (portail comme inverseur)", () => {
  assert.equal(GATE_CENTER_TOLERANCE / 16, 8);
  for (const [kind, traps, padX] of [["portail", [portal("a", 200, "b"), portal("b", 700, "a")], 200], ["inverseur", [inverter("i", 500)], 500]]) {
    const centreAt = (dx) => { const m = make(traps); m.st.robot.x = px(padX + 22 - 12 + dx); m.st.robot.y = px(600); m.run(2); return !!m.st.transit; };
    assert.equal(centreAt(0), true, kind + " : pile au centre");
    assert.equal(centreAt(7), true, kind + " : à 7 px");
    assert.equal(centreAt(-7), true, kind + " : à -7 px");
    assert.equal(centreAt(10), false, kind + " : à 10 px il touche la pastille mais n'est pas centré");
    assert.equal(centreAt(-15), false, kind + " : à -15 px");
    assert.equal(centreAt(21), false, kind + " : à la limite de la pastille : rien");
  }
});

test("centrage : un robot qui TRAVERSE la pastille en marchant est capturé quand il passe au centre (jamais au bord)", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]);
  m.st.robot.x = px(150); m.st.robot.y = px(600);
  let at = null;
  for (let t = 0; t < 80 && !m.st.transit; t++) { m.run(1, INPUT.RIGHT); if (m.st.transit) at = m.st.transit.fx / 16 + 12; }
  assert.ok(at !== null, "capturé en passant");
  assert.ok(Math.abs(at - 222) <= 8.5, "capturé à moins de 8 px du centre : " + at);
});

test("centrage : au début du transit le robot GLISSE jusqu'au centre de la pastille (là où les anneaux l'entourent)", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]);
  m.st.robot.x = px(222 - 12 + 7); m.st.robot.y = px(600); m.run(1);
  assert.ok(m.st.transit);
  const xs = []; for (let k = 0; k < 12; k++) { m.run(1); xs.push(m.st.robot.x / 16 + 12); }
  assert.ok(xs[0] > 222 && xs.at(-1) === 222, `part de 229 et finit à 222 : ${xs[0]} ... ${xs.at(-1)}`);
  for (let k = 1; k < xs.length; k++) assert.ok(xs[k] <= xs[k - 1] + 1e-9, "glissement régulier, sans à-coup");
});

test("centrage : un CADAVRE n'est téléporté que s'il est centré sur la pastille ; un cadavre posé de travers reste là", () => {
  const off = make([portal("a", 200, "b"), portal("b", 700, "a")]); const c1 = corpse(off, 214);          // centre 226 : à 4 px
  const far = make([portal("a", 200, "b"), portal("b", 700, "a")]); const c2 = corpse(far, 222);          // centre 234 : à 12 px
  off.run(3); far.run(3);
  assert.ok(c1.x / 16 > 600, "centré (4 px) : téléporté");
  assert.ok(c2.x / 16 < 300, "décentré (12 px) : reste devant le portail");
});

test("durées : un portail dure 48 ticks (0,8 s), un inverseur 40", () => {
  const p = make([portal("a", 200, "b"), portal("b", 700, "a")]); stand(p, 200); p.run(1);
  assert.equal(p.st.transit.end - p.st.transit.start, PORTAL_TRANSIT_TICKS); assert.equal(PORTAL_TRANSIT_TICKS, 48);
  const i = make([inverter("i", 500)]); stand(i, 500); i.run(1);
  assert.equal(i.st.transit.end - i.st.transit.start, TRANSIT_TICKS); assert.equal(TRANSIT_TICKS, 40);
});

// ===================== CHRONOLOGIE DE L'ANIMATION D'UN PORTAIL =====================
test("animation : les anneaux MONTENT, restent autour du robot, puis REDESCENDENT dans le sol (hauteur régulière, jamais de saut)", () => {
  const lifts = []; for (let k = 0; k <= 100; k++) lifts.push(portalPhase(k / 100, true).lift);
  assert.equal(lifts[0], IDLE_LIFT); assert.ok(Math.abs(lifts.at(-1) - IDLE_LIFT) < 1e-9, "retour au repos à la fin");
  assert.equal(Math.max(...lifts), 1);
  const peak = lifts.indexOf(1), lastPeak = lifts.lastIndexOf(1);
  for (let k = 1; k <= peak; k++) assert.ok(lifts[k] >= lifts[k - 1] - 1e-9, "ça monte");
  for (let k = lastPeak + 1; k < lifts.length; k++) assert.ok(lifts[k] <= lifts[k - 1] + 1e-9, "puis ça redescend");
  assert.ok(peak / 100 <= 0.31 && lastPeak / 100 >= 0.6, "ils restent à fond tant que le robot est enveloppé");
  for (let k = 1; k < lifts.length; k++) assert.ok(Math.abs(lifts[k] - lifts[k - 1]) < 0.12, "pas de saut brutal");
});

test("animation : le FLASH est maximal à FLASH_AT ; à l'ENTRÉE le robot a disparu juste après, à la SORTIE il n'apparaît qu'avec le flash", () => {
  assert.ok(portalPhase(FLASH_AT, true).flash > 0.99);
  assert.ok(portalPhase(0.1, true).flash < 0.01 && portalPhase(0.9, true).flash < 0.01, "pas de flash hors du moment fort");
  assert.equal(portalPhase(0.2, true).robotAlpha, 1, "avant : visible");
  assert.equal(portalPhase(FLASH_AT + 0.02, true).robotAlpha, 0, "après le flash : disparu");
  assert.equal(portalPhase(0.9, true).robotAlpha, 0);
  assert.equal(portalPhase(0.2, false).robotAlpha, 0, "à la sortie : pas encore là");
  assert.equal(portalPhase(FLASH_AT + 0.1, false).robotAlpha, 1, "après le flash : visible");
  const a = []; for (let k = 0; k <= 100; k++) a.push(portalPhase(k / 100, true).robotAlpha);
  for (let k = 1; k < a.length; k++) assert.ok(a[k] <= a[k - 1] + 1e-9, "à l'entrée il ne fait que s'effacer");
});

test("animation : chaque pastille joue SA séquence (entrée puis sortie) et reste au repos le reste du temps", () => {
  assert.deepEqual(padRole(0.25, 3, 3, 7), { role: "in", t: 0.5 });
  assert.deepEqual(padRole(0.25, 7, 3, 7), { role: null, t: 0 });
  assert.deepEqual(padRole(0.75, 7, 3, 7), { role: "out", t: 0.5 });
  assert.deepEqual(padRole(0.75, 3, 3, 7), { role: null, t: 1 });
  assert.equal(padRole(0.5, 3, 3, 7).role, null); assert.equal(padRole(0.5, 7, 3, 7).role, "out");
});

// ===================== LES CADAVRES DISPARAISSENT DES PASTILLES =====================
import { GATE_LINGER_TICKS, GATE_FADE_TICKS } from "../src/core/gates.js";

test("un cadavre qui reste posé sur un portail sans pouvoir être téléporté (mal centré) DISPARAÎT après 0,75 s, avec un fondu", () => {
  assert.equal(GATE_LINGER_TICKS, 45); assert.equal(GATE_FADE_TICKS, 30);
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]);
  const c = corpse(m, 222);                                              // à cheval sur le bord de la pastille : centre à 12 px de celui de la pastille, jamais capturé
  m.run(GATE_LINGER_TICKS - 5); assert.equal(c.phase, "SOLID", "pas encore");
  m.run(10); assert.equal(c.phase, "DISSOLVING", "il fond");
  m.run(GATE_FADE_TICKS + 2); assert.equal(m.st.carcasses.length, 0, "disparu");
  const ev = evs(m, "carcassDestroyed"); assert.equal(ev.length, 1); assert.equal(ev[0].reason, "GATE");
});

test("un cadavre sur la pastille d'un INVERSEUR disparaît aussi (rien ne l'emporte : il ne doit pas encombrer l'appareil)", () => {
  const m = make([inverter("i", 500)]);
  const c = corpse(m, 510);
  m.run(GATE_LINGER_TICKS + GATE_FADE_TICKS + 3);
  assert.equal(m.st.carcasses.includes(c), false); assert.equal(m.st.deaths, 0);
});

test("un cadavre sur un portail ÉTEINT disparaît (il ne restera pas coincé en attendant qu'on l'allume)", () => {
  const m = make([portal("a", 200, "b", { startOn: false }), portal("b", 700, "a")]);
  corpse(m, 210); m.run(GATE_LINGER_TICKS + GATE_FADE_TICKS + 3);
  assert.equal(m.st.carcasses.length, 0);
});

test("un cadavre POUSSÉ à travers un portail est téléporté avant la fin du délai ; arrivé, il disparaît à son tour (l'arrivée ne reste jamais bloquée)", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]);
  const c = corpse(m, 150);
  m.st.robot.x = px(120); m.st.robot.y = px(600);
  for (let t = 0; t < 120 && c.x / 16 < 600; t++) m.run(1, INPUT.RIGHT);
  assert.ok(c.x / 16 > 600, "le cadavre a traversé : " + c.x / 16);
  m.st.robot.x = px(900); m.run(GATE_LINGER_TICKS + GATE_FADE_TICKS + 20);
  assert.equal(m.st.carcasses.includes(c), false, "arrivé sur la pastille, il disparaît aussi");
});

test("les cadavres loin des pastilles et les pastilles TRAVERSABLES ne font rien disparaître", () => {
  const m = make([portal("a", 200, "b"), portal("b", 700, "a")]); const far = corpse(m, 400); m.run(200);
  assert.ok(m.st.carcasses.includes(far));
  const g = make([{ ...portal("a", 200, "b"), ghost: true }, portal("b", 700, "a")]); const c = corpse(g, 203); g.run(200);
  assert.equal(c.x / 16, 203, "pas téléporté : le portail traversable n'est pas un appareil");
  assert.ok(g.st.carcasses.includes(c), "un portail traversable n'est pas un appareil");
});

test("inverseur : le robot reste VISIBLE pendant tout le trajet et se retourne seul (échelle verticale de 1 à -1)", () => {
  const lv = buildLevel({ ...BASE, traps: [inverter("i", 500)] }), st = createGame(lv, []);
  const seen = [], alphas = [];
  const ctx = new Proxy({}, { get(t, k) { if (k === "createRadialGradient" || k === "createLinearGradient") return () => ({ addColorStop() {} }); if (k in t) return t[k]; if (k === "scale") return (x, y) => { seen.push(y); }; return () => {}; }, set(t, k, v) { if (k === "globalAlpha") alphas.push(v); t[k] = v; return true; } });
  const r = createRenderer(ctx, { createCanvas: (w, h) => ({ width: w, height: h, getContext: () => ctx }) });
  r.setHudVisible(false);
  st.robot.x = px(510); st.robot.y = px(600);
  let flips = [];
  for (let i = 0; i < 70; i++) { stepGame(st, lv, 0, []); seen.length = 0; alphas.length = 0; r.draw(st, lv, 1000 + i * 17); if (st.transit) { flips.push(seen.filter((v) => Math.abs(v) <= 1 && v !== 1)); } }
  assert.ok(flips.length >= 30, "un vrai trajet : " + flips.length + " images");
  const ys = flips.map((f) => f[f.length - 1]).filter((v) => v !== undefined);
  assert.ok(ys[0] > 0.9 && ys[ys.length - 1] < -0.9, `il se retourne : ${ys[0]} -> ${ys[ys.length - 1]}`);
  assert.ok(ys.some((v) => Math.abs(v) < 0.2), "il passe de profil au milieu du trajet");
});
