import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel, LINK_MODES } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { hashState } from "../src/core/state.js";
import { px } from "../src/core/constants.js";

const BASE = {
  id: "m", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }],
};
const door = (id = "d", params = {}) => ({ id, type: "DOOR", rect: { x: 900, y: 100, w: 20, h: 540 }, params });
const laser = (id = "l", params = {}) => ({ id, type: "LASER", rect: { x: 700, y: 100, w: 12, h: 540 }, params: { emitter: "TOP", always: true, ...params } });
const spikes = (id = "s", params = {}) => ({ id, type: "SPIKES", rect: { x: 500, y: 620, w: 100, h: 20 }, params });
const plate = (id, x, links, extra = {}) => ({ id, rect: { x, y: 634, w: 30, h: 6 }, links, ...extra });
const hold = (id) => ({ id, mode: "HOLD" });
function make(traps, plates, extra = {}) {
  const lv = buildLevel({ ...BASE, traps, plates, ...extra });
  const events = [], st = createGame(lv, events);
  st.robot.x = px(1100); st.robot.y = px(600);                         // le robot est loin de tout
  return { lv, st, events, run: (n = 1) => { for (let i = 0; i < n; i++) stepGame(st, lv, 0, events); } };
}
let uid = 100;
/** Pose un cadavre sur la plaque n°i (il appuie tant qu'il y reste). */
function drop(m, i, mass = 1) {
  const r = m.lv.plates[i].rect;
  const c = { id: uid++, chassis: "RUNNER", x: r.x, y: r.y + r.h - px(40), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  m.st.carcasses.push(c); return c;
}
const lift = (m, c) => { m.st.carcasses.splice(m.st.carcasses.indexOf(c), 1); };
const doorState = (m, i = 0) => (m.st.traps[i].state === "CLOSING" ? "CLOSED" : m.st.traps[i].state);          // en cours de fermeture = "fermée" pour la logique des boutons

// ===================== ÉTAT INITIAL =====================
test("ancien comportement conservé : porte fermée, ouverte tant qu'une plaque est pressée, refermée ensuite", () => {
  const m = make([door()], [plate("p", 400, [hold("d")])]);
  m.run(2); assert.equal(doorState(m), "CLOSED");
  const c = drop(m, 0); m.run(2); assert.equal(doorState(m), "OPEN");
  lift(m, c); m.run(2); assert.equal(doorState(m), "CLOSED");
});

test("état initial : une porte peut démarrer OUVERTE ; un bouton maintenu la FERME (puzzle inversé)", () => {
  const m = make([door("d", { startOn: true })], [plate("p", 400, [hold("d")])]);
  assert.equal(doorState(m), "OPEN", "ouverte dès le premier instant");
  m.run(3); assert.equal(doorState(m), "OPEN");
  const c = drop(m, 0); m.run(2); assert.equal(doorState(m), "CLOSED");
  lift(m, c); m.run(2); assert.equal(doorState(m), "OPEN");
});

test("état initial : un laser peut démarrer ÉTEINT (un bouton maintenu l'allume), un piège à pointes RENTRÉ", () => {
  const m = make([laser("l", { startOn: false }), spikes("s", { startOn: false })], [plate("p", 400, [hold("l"), hold("s")])]);
  m.run(2);
  assert.equal(m.st.traps[0].mode, "OFF", "laser éteint au départ");
  assert.equal(m.st.traps[1].powered, true, "pointes rentrées (neutralisées) au départ");
  drop(m, 0); m.run(2);
  assert.notEqual(m.st.traps[0].mode, "OFF", "le bouton allume le laser");
  assert.equal(m.st.traps[1].powered, false, "et sort les pointes");
});

test("une pointe rentrée est inoffensive, sortie elle tue", () => {
  for (const [startOn, dies] of [[false, 0], [true, 1]]) {
    const m = make([spikes("s", { startOn })], []);
    m.st.robot.x = px(520); m.st.robot.y = px(600);
    m.run(10);
    assert.equal(m.st.deaths, dies, `startOn=${startOn}`);
  }
});

// ===================== SEUIL =====================
test("seuil : 'au moins 2 sur 3' ; 1 = un seul suffit ; ALL = tous (ancien powerMode ALL conservé)", () => {
  const mk = (params) => make([door("d", params)], [plate("a", 300, [hold("d")]), plate("b", 400, [hold("d")]), plate("c", 500, [hold("d")])]);
  const run = (params, pressed) => { const m = mk(params); pressed.forEach((i) => drop(m, i)); m.run(3); return doorState(m); };
  assert.equal(run({ threshold: 2 }, [0]), "CLOSED");
  assert.equal(run({ threshold: 2 }, [0, 2]), "OPEN");
  assert.equal(run({ threshold: 1 }, [1]), "OPEN");
  assert.equal(run({ threshold: "ALL" }, [0, 1]), "CLOSED");
  assert.equal(run({ threshold: "ALL" }, [0, 1, 2]), "OPEN");
  assert.equal(run({ powerMode: "ALL" }, [0, 1]), "CLOSED", "ancien format : ALL = tous");
  assert.equal(run({ powerMode: "ALL" }, [0, 1, 2]), "OPEN");
  assert.equal(run({ powerMode: "ANY" }, [2]), "OPEN");
  assert.equal(run({ threshold: 3 }, [0, 1]), "CLOSED");
});

test("seuil trop grand pour le nombre de boutons reliés : il se ramène au nombre de boutons (jamais une porte impossible à ouvrir)", () => {
  const m = make([door("d", { threshold: 5 })], [plate("a", 300, [hold("d")]), plate("b", 400, [hold("d")])]);
  drop(m, 0); drop(m, 1); m.run(3);
  assert.equal(doorState(m), "OPEN");
});

// ===================== LES 4 MODES =====================
test("mode ACTIVER : une impulsion ouvre la porte, qui RESTE ouverte après le relâchement ; rappuyer ne change rien", () => {
  const m = make([door()], [plate("p", 400, [{ id: "d", mode: "SET_ON" }])]);
  const c = drop(m, 0); m.run(3); assert.equal(doorState(m), "OPEN");
  lift(m, c); m.run(5); assert.equal(doorState(m), "OPEN", "reste ouverte");
  drop(m, 0); m.run(3); assert.equal(doorState(m), "OPEN");
});

test("le 1er bouton ACTIVE, le 2e DÉSACTIVE : la porte s'ouvre puis se referme, et chaque bouton fait sa part", () => {
  const m = make([door()], [plate("on", 300, [{ id: "d", mode: "SET_ON" }]), plate("off", 400, [{ id: "d", mode: "SET_OFF" }])]);
  const a = drop(m, 0); m.run(3); assert.equal(doorState(m), "OPEN");
  const b = drop(m, 1); m.run(3); assert.equal(doorState(m), "CLOSED", "le 2e bouton referme");
  lift(m, a); lift(m, b); m.run(3);
  assert.equal(doorState(m), "CLOSED");
  drop(m, 0); m.run(3); assert.equal(doorState(m), "OPEN", "on peut recommencer");
});

test("mode BASCULER : chaque enfoncement inverse l'état ; rester appuyé ne le fait qu'UNE fois", () => {
  const m = make([door()], [plate("p", 400, [{ id: "d", mode: "TOGGLE" }])]);
  const seq = [];
  let c = drop(m, 0); m.run(40); seq.push(doorState(m));                    // posé et laissé 40 ticks : une seule bascule
  lift(m, c); m.run(3); seq.push(doorState(m));
  c = drop(m, 0); m.run(3); seq.push(doorState(m));
  lift(m, c); m.run(3);
  c = drop(m, 0); m.run(3); seq.push(doorState(m));
  assert.deepEqual(seq, ["OPEN", "OPEN", "CLOSED", "OPEN"]);
});

test("mode DÉSACTIVER sur un laser allumé : il s'éteint pour de bon", () => {
  const m = make([laser()], [plate("p", 400, [{ id: "l", mode: "SET_OFF" }])]);
  m.run(2); assert.notEqual(m.st.traps[0].mode, "OFF");
  const c = drop(m, 0); m.run(3); lift(m, c); m.run(5);
  assert.equal(m.st.traps[0].mode, "OFF");
});

test("MAINTENU + mémoire sur le même objet : l'état = la mémoire INVERSÉE tant que le bouton maintenu est enfoncé", () => {
  const m = make([door()], [plate("on", 300, [{ id: "d", mode: "SET_ON" }]), plate("h", 400, [hold("d")])]);
  const a = drop(m, 0); m.run(3); assert.equal(doorState(m), "OPEN", "mémoire = ouverte");
  const h = drop(m, 1); m.run(3); assert.equal(doorState(m), "CLOSED", "le bouton maintenu l'inverse : fermée");
  lift(m, h); m.run(3); assert.equal(doorState(m), "OPEN", "relâché : retour à la mémoire");
  assert.ok(a);
});

// ===================== INTERRUPTEUR =====================
test("interrupteur : le robot qui le touche l'actionne, à chaque fois, sans rien laisser dessus ; délai anti-rebond de 20 ticks", () => {
  const m = make([door()], [plate("s", 400, [{ id: "d", mode: "TOGGLE" }], { kind: "SWITCH" })]);
  const onSwitch = () => { m.st.robot.x = px(402); m.st.robot.y = px(600); };
  const away = () => { m.st.robot.x = px(1100); m.st.robot.y = px(600); };
  onSwitch(); m.run(2); assert.equal(doorState(m), "OPEN");
  away(); m.run(3); assert.equal(doorState(m), "OPEN", "reste ouverte après son départ (mode bascule)");
  onSwitch(); m.run(2); assert.equal(doorState(m), "OPEN", "ré-enfoncé trop vite : ignoré (anti-rebond)");
  away(); m.run(25); onSwitch(); m.run(2);
  assert.equal(doorState(m), "CLOSED", "au bout de 20 ticks il répond de nouveau");
});

test("interrupteur : un cadavre qui tombe dessus l'actionne aussi, quel que soit son poids ; une plaque lourde, non", () => {
  const sw = make([door()], [plate("s", 400, [{ id: "d", mode: "SET_ON" }], { kind: "SWITCH", minMass: 9 })]);
  drop(sw, 0, 1); sw.run(3);
  assert.equal(doorState(sw), "OPEN", "un interrupteur ignore le poids");
  const heavy = make([door()], [plate("h", 400, [{ id: "d", mode: "SET_ON" }], { minMass: 9 })]);
  drop(heavy, 0, 1); heavy.run(3);
  assert.equal(doorState(heavy), "CLOSED", "une plaque lourde exige un corps lourd");
});

test("interrupteur : un Nettoyeur posé dessus ne l'actionne PAS", () => {
  const m = make([door()], [plate("s", 400, [{ id: "d", mode: "SET_ON" }], { kind: "SWITCH" })], {
    cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 395, y: 598 }, speed: 0, detectionRadius: 0, cleanDurationTicks: 100, targetPriority: "CARCASS_ONLY", spawnSafeRadius: 0 }],
  });
  m.run(30);
  assert.equal(doorState(m), "CLOSED");
});

test("une plaque peut aussi commander en mode ACTIVER (verrou) : 'activable indéfiniment' n'est pas réservé à l'interrupteur", () => {
  const m = make([door()], [plate("p", 400, [{ id: "d", mode: "SET_ON" }])]);
  const c = drop(m, 0); m.run(2); lift(m, c); m.run(5);
  assert.equal(doorState(m), "OPEN");
});

// ===================== CHARGEUR =====================
test("chargeur : l'ancien format (trapIds) est lu comme des liens MAINTENUS ; les types et seuils par défaut redonnent l'ancien comportement", () => {
  const lv = buildLevel({ ...BASE, traps: [door("d", { powerMode: "ALL" }), laser("l"), spikes("s")], plates: [{ id: "p", rect: { x: 400, y: 634, w: 30, h: 6 }, trapIds: ["d", "l"] }] });
  assert.deepEqual(lv.plates[0].links, [{ id: "d", mode: "HOLD" }, { id: "l", mode: "HOLD" }]);
  assert.deepEqual(lv.plates[0].trapIds, ["d", "l"]);
  assert.equal(lv.plates[0].kind, "PLATE");
  assert.deepEqual([lv.traps[0].params.startOn, lv.traps[1].params.startOn, lv.traps[2].params.startOn], [false, true, true]);
  assert.equal(lv.traps[0].params.threshold, "ALL");
  assert.equal(lv.traps[1].params.threshold, 1);
  assert.deepEqual(LINK_MODES, ["HOLD", "SET_ON", "SET_OFF", "TOGGLE"]);
});

test("chargeur : refuse un mode inconnu, un piège inconnu, un lien en double, un seuil ou un état initial invalide, un type de bouton inconnu", () => {
  const p = (links, extra = {}) => ({ ...BASE, traps: [door("d", extra.tp || {})], plates: [{ id: "p", rect: { x: 400, y: 634, w: 30, h: 6 }, links, ...(extra.pl || {}) }] });
  assert.throws(() => buildLevel(p([{ id: "d", mode: "VOLER" }])), /mode de lien inconnu/);
  assert.throws(() => buildLevel(p([{ id: "zzz", mode: "HOLD" }])), /introuvable/);
  assert.throws(() => buildLevel(p([{ id: "d" }, { id: "d", mode: "TOGGLE" }])), /deux fois/);
  assert.throws(() => buildLevel(p([hold("d")], { tp: { threshold: 0 } })), /threshold/);
  assert.throws(() => buildLevel(p([hold("d")], { tp: { threshold: "TOUS" } })), /threshold/);
  assert.throws(() => buildLevel(p([hold("d")], { tp: { startOn: "oui" } })), /startOn/);
  assert.throws(() => buildLevel(p([hold("d")], { pl: { kind: "LEVIER" } })), /kind inconnu/);
  assert.doesNotThrow(() => buildLevel(p([{ id: "d" }])), "un lien sans mode est MAINTENU");
});

test("déterminisme : la même suite d'actions sur des boutons à mémoire donne exactement le même état", () => {
  const play = () => {
    uid = 100;                                                            // mêmes identifiants de cadavres dans les deux parties
    const m = make([door("d1"), laser("l1", { startOn: false })], [plate("a", 300, [{ id: "d1", mode: "TOGGLE" }, { id: "l1", mode: "SET_ON" }], { kind: "SWITCH" }), plate("b", 400, [hold("d1"), { id: "l1", mode: "SET_OFF" }])]);
    for (let t = 0; t < 300; t++) {
      if (t % 40 === 5) drop(m, t % 80 === 5 ? 0 : 1);
      if (t % 40 === 25) m.st.carcasses.length = 0;
      m.run(1);
    }
    return hashState({ s: m.st, e: m.events });
  };
  assert.equal(play(), play());
});
