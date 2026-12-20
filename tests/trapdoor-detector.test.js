import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { DOOR_CLOSE_TICKS } from "../src/core/traps.js";
import { collectTerrain } from "../src/core/physics.js";
import { hashState } from "../src/core/state.js";
import { px } from "../src/core/constants.js";
import { newLevelDoc, createEditorModel, validateDoc, rotatedRect } from "../src/editor/model.js";
import { createEditorController } from "../src/editor/controller.js";

// Un sol coupé par une TRAPPE (x 500..700, épaisseur 20) au-dessus d'une fosse (sol à y=700).
const FLOOR = [{ x: 0, y: 640, w: 500, h: 80 }, { x: 700, y: 640, w: 580, h: 80 }, { x: 500, y: 700, w: 200, h: 20 }];
const BASE = {
  id: "t", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: [...FLOOR, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 }],
};
const trapdoor = (params = {}) => ({ id: "t", type: "DOOR", rect: { x: 500, y: 640, w: 200, h: 20 }, params });
const plateT = { id: "p", rect: { x: 300, y: 634, w: 30, h: 6 }, links: [{ id: "t", mode: "HOLD" }] };
let uid = 400;
function make(extra = {}) {
  const lv = buildLevel({ ...BASE, ...extra }), events = [], st = createGame(lv, events);
  st.robot.x = px(100); st.robot.y = px(600);
  const m = { lv, st, events, run: (n = 1, inp = 0) => { for (let i = 0; i < n; i++) stepGame(st, lv, inp, events); } };
  m.corpse = (x, y, w = 24, h = 40) => { const c = { id: uid++, chassis: "RUNNER", x: px(x), y: px(y), w: px(w), h: px(h), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 }; st.carcasses.push(c); return c; };
  return m;
}
const ev = (m, t) => m.events.filter((e) => e.type === t);
const solid = (m) => collectTerrain(m.lv, m.st).some((r) => r === m.lv.traps[0].rect);

// ===================== TRAPPE =====================
test("chargeur : une porte large et fine est une TRAPPE (orient H) ; une porte haute reste verticale ; orientation et côté se règlent et se valident", () => {
  assert.equal(buildLevel({ ...BASE, traps: [trapdoor()] }).traps[0].params.orient, "H");
  assert.equal(buildLevel({ ...BASE, traps: [{ id: "d", type: "DOOR", rect: { x: 900, y: 100, w: 20, h: 540 } }] }).traps[0].params.orient, "V");
  assert.equal(buildLevel({ ...BASE, traps: [trapdoor({ orient: "V" })] }).traps[0].params.orient, "V", "un réglage explicite l'emporte sur la forme");
  assert.equal(buildLevel({ ...BASE, traps: [trapdoor()] }).traps[0].params.side, "LEFT");
  assert.throws(() => buildLevel({ ...BASE, traps: [trapdoor({ orient: "X" })] }), /orient/);
  assert.throws(() => buildLevel({ ...BASE, traps: [trapdoor({ side: "UP" })] }), /side/);
});

test("trappe : fermée elle est un SOL (on marche dessus) ; ouverte, on TOMBE dans la fosse", () => {
  const m = make({ traps: [trapdoor()], plates: [plateT] });
  assert.equal(solid(m), true);
  m.st.robot.x = px(580); m.st.robot.y = px(600); m.run(30);
  assert.equal(Math.round(m.st.robot.y / 16) + 40, 640, "il se tient sur la trappe fermée");
  const w = m.corpse(305, 600); m.run(3);                                   // un poids sur la plaque : la trappe s'ouvre
  assert.equal(m.st.traps[0].state, "OPEN"); assert.equal(solid(m), false);
  m.run(40);
  assert.equal(Math.round(m.st.robot.y / 16) + 40, 700, "tombé au fond de la fosse");
  assert.equal(m.st.deaths, 0);
  assert.ok(w);
});

test("trappe : en se refermant elle BALAIE sa largeur depuis son caisson : ce qui est du côté du caisson est touché en premier", () => {
  const dieTick = (side, x) => {
    const m = make({ traps: [trapdoor({ side })], plates: [plateT] });
    const w = m.corpse(305, 600); m.run(3);
    m.st.carcasses.splice(m.st.carcasses.indexOf(w), 1);                   // on lâche la plaque : elle se referme
    const t0 = m.st.tick;
    for (let k = 0; k < DOOR_CLOSE_TICKS + 3 && m.st.robot; k++) { m.st.robot.x = px(x); m.st.robot.y = px(630); m.st.robot.vx = 0; m.st.robot.vy = 0; m.run(1); }   // pris dans l'épaisseur de la trappe
    return m.st.robot ? Infinity : ev(m, "robotDied")[0].tick - t0;
  };
  const left = dieTick("LEFT", 510), right = dieTick("LEFT", 670);
  assert.ok(left < right, `caisson à gauche : près du caisson (${left}) avant le bout (${right})`);
  assert.ok(left <= 2, "dans le caisson : immédiat");
  const l2 = dieTick("RIGHT", 510), r2 = dieTick("RIGHT", 670);
  assert.ok(r2 < l2, `caisson à droite : l'inverse (${r2} avant ${l2})`);
  assert.ok(right <= DOOR_CLOSE_TICKS + 1);
});

test("trappe : un cadavre pris dans son épaisseur est réduit en poussière ; un cadavre qui TOMBE à travers sans y être n'est pas touché", () => {
  const m = make({ traps: [trapdoor()], plates: [plateT] });
  const w = m.corpse(305, 600); m.run(3);
  const pit = m.corpse(600, 660);                                          // déjà au fond (sous la trappe)
  const caught = m.corpse(600, 630);                                       // coincé dans l'épaisseur
  m.st.carcasses.splice(m.st.carcasses.indexOf(w), 1);
  for (let k = 0; k < DOOR_CLOSE_TICKS + 2; k++) { caught.y = px(630); caught.vy = 0; m.run(1); }
  const gone = ev(m, "carcassDestroyed").filter((e) => e.reason === "DOOR_CRUSH").map((e) => e.id);
  assert.deepEqual(gone, [caught.id]);
  assert.ok(m.st.carcasses.includes(pit));
  assert.equal(m.st.traps[0].state, "CLOSED");
});

// ===================== DÉTECTEUR =====================
const detector = (extra = {}) => ({ id: "det", kind: "DETECTOR", rect: { x: 300, y: 540, w: 6, h: 100 }, links: [{ id: "d", mode: "TOGGLE" }], ...extra });
const door = { id: "d", type: "DOOR", rect: { x: 900, y: 100, w: 20, h: 540 }, params: {} };
const cut = (m, x = 290) => { m.st.robot.x = px(x); m.st.robot.y = px(600); m.st.robot.vx = 0; };

test("détecteur : le robot qui coupe le faisceau le déclenche comme un interrupteur (bascule), une seule fois même s'il y reste", () => {
  const m = make({ traps: [door], plates: [detector()] });
  cut(m); m.run(2);
  assert.equal(m.st.traps[0].state, "OPEN");
  cut(m); m.run(30);
  assert.equal(m.st.traps[0].state, "OPEN", "rester dans le faisceau ne rebascule pas");
  m.st.robot.x = px(100); m.run(25); cut(m); m.run(2);
  assert.ok(["CLOSING", "CLOSED"].includes(m.st.traps[0].state), "ressorti puis re-coupé après le délai : rebascule");
});

test("détecteur : un anti-rebond de 20 ticks évite les déclenchements en rafale", () => {
  const m = make({ traps: [door], plates: [detector()] });
  cut(m); m.run(2); assert.equal(m.st.traps[0].state, "OPEN");
  m.st.robot.x = px(100); m.run(2); cut(m); m.run(2);
  assert.equal(m.st.traps[0].state, "OPEN", "re-coupé trop vite : ignoré");
});

test("détecteur : un cadavre qui traverse le faisceau le déclenche aussi, quel que soit son poids ; un Nettoyeur non", () => {
  const m = make({ traps: [door], plates: [detector({ links: [{ id: "d", mode: "SET_ON" }] })] });
  m.corpse(296, 600); m.run(3);
  assert.equal(m.st.traps[0].state, "OPEN");
  const c = make({ traps: [door], plates: [detector({ links: [{ id: "d", mode: "SET_ON" }] })],
    cleaners: [{ id: "j", behavior: "JANITOR", home: { x: 296, y: 580 }, speed: 0, detectionRadius: 0, cleanDurationTicks: 100, targetPriority: "CARCASS_ONLY", spawnSafeRadius: 0 }] });
  c.run(30); assert.equal(c.st.traps[0].state, "CLOSED");
});

test("détecteur en mode MAINTENU : c'est une présence (la porte reste ouverte tant que quelque chose coupe le faisceau)", () => {
  const m = make({ traps: [door], plates: [detector({ links: [{ id: "d", mode: "HOLD" }] })] });
  cut(m); m.run(5); assert.equal(m.st.traps[0].state, "OPEN");
  m.st.robot.x = px(100); m.run(DOOR_CLOSE_TICKS + 5);
  assert.equal(m.st.traps[0].state, "CLOSED");
});

test("détecteur horizontal (un fil tendu) : il détecte aussi, par le dessus", () => {
  const m = make({ traps: [door], plates: [detector({ rect: { x: 250, y: 620, w: 100, h: 6 }, links: [{ id: "d", mode: "SET_ON" }] })] });
  m.st.robot.x = px(280); m.st.robot.y = px(560); m.run(40);                  // il tombe sur le fil
  assert.equal(m.st.traps[0].state, "OPEN");
});

test("déterminisme : trappe, détecteur et portes donnent exactement la même partie", () => {
  const play = () => {
    uid = 400;
    const m = make({ traps: [door, trapdoor()], plates: [detector({ links: [{ id: "d", mode: "TOGGLE" }, { id: "t", mode: "SET_ON" }] })] });
    for (let t = 0; t < 400; t++) { if (t === 5 || t === 200) cut(m); if (t === 100) m.st.robot.x = px(560); m.run(1, t % 40 < 15 ? 4 : 0); }
    return hashState({ s: m.st, e: m.events });
  };
  assert.equal(play(), play());
});

// ===================== ÉDITEUR =====================
const fresh = () => createEditorModel(newLevelDoc("t"));
const loads = (d) => { try { buildLevel(d, { allowEmptyPlates: true }); return true; } catch (_) { return false; } };
const lbl = (m, sel, id) => (m.propertyButtons(sel).find((b) => b.id === id) || {}).label;

test("éditeur : une porte dessinée large et fine devient une TRAPPE ; ORIENTATION la tourne autour de son centre ; COULISSE choisit le côté du caisson", () => {
  const m = fresh();
  m.addTrap("DOOR", { x: 400, y: 640, w: 200, h: 20 });
  m.addTrap("DOOR", { x: 900, y: 100, w: 20, h: 540 });
  assert.equal(m.doc.traps[0].params.orient, "H"); assert.equal(m.doc.traps[1].params.orient, "V");
  const T = { kind: "trap", index: 0 }, P = { kind: "trap", index: 1 };
  assert.equal(lbl(m, T, "doorOrient"), "ORIENTATION : TRAPPE (HORIZ.)");
  assert.equal(lbl(m, P, "doorOrient"), "ORIENTATION : PORTE (VERT.)");
  assert.equal(lbl(m, P, "doorSide"), undefined, "le côté du caisson n'a de sens que pour une trappe");
  assert.equal(lbl(m, T, "doorSide"), "COULISSE : GAUCHE");
  m.cycleProperty(T, "doorSide"); assert.equal(m.doc.traps[0].params.side, "RIGHT"); assert.equal(lbl(m, T, "doorSide"), "COULISSE : DROITE");
  m.cycleProperty(P, "doorOrient");
  assert.deepEqual([m.doc.traps[1].rect.w, m.doc.traps[1].rect.h, m.doc.traps[1].params.orient], [540, 20, "H"]);
  assert.deepEqual(rotatedRect({ x: 100, y: 100, w: 40, h: 20 }), { x: 110, y: 90, w: 20, h: 40 });
  m.cycleProperty(P, "doorOrient");
  assert.equal(m.doc.traps[1].params.orient, "V");
  assert.ok(loads(m.doc));
});

test("éditeur : le DÉTECTEUR se pose sur le sol (faisceau vertical de 100 px), se tourne, s'étire dans le sens du faisceau (sans s'épaissir), et reste où on le met", () => {
  const m = fresh();
  const s = m.addDetector(400, 640);
  const d = m.doc.plates[0];
  assert.equal(d.kind, "DETECTOR"); assert.equal(d.id, "detector1");
  assert.deepEqual([d.rect.w, d.rect.h, d.rect.y + d.rect.h], [6, 100, 640], "posé sur le sol");
  assert.equal(lbl(m, s, "detOrient"), "FAISCEAU : VERTICAL");
  assert.equal(lbl(m, s, "kind"), undefined, "pas de changement de type pour un détecteur");
  assert.equal(lbl(m, s, "heavy"), undefined);
  assert.ok(lbl(m, s, "link"));
  assert.equal(m.resize(s, "n", 0, -40), true);
  assert.deepEqual([m.doc.plates[0].rect.w, m.doc.plates[0].rect.h], [6, 140], "plus long, toujours aussi fin");
  m.move(s, 30, -200); assert.equal(m.doc.plates[0].rect.y, 540 - 40 - 200 < 0 ? m.doc.plates[0].rect.y : 300, "pas d'aimantation au sol");
  m.cycleProperty(s, "detOrient");
  assert.deepEqual([m.doc.plates[0].rect.w, m.doc.plates[0].rect.h], [140, 6]);
  assert.equal(lbl(m, s, "detOrient"), "FAISCEAU : HORIZONTAL");
  assert.equal(m.resize(s, "e", 40, 0), true);
  assert.deepEqual([m.doc.plates[0].rect.w, m.doc.plates[0].rect.h], [180, 6], "un faisceau horizontal s'allonge sans s'épaissir non plus");
  assert.equal(m.cycleProperty(s, "kind"), false);
  assert.ok(loads(m.doc));
  assert.ok(!validateDoc(m.doc).warnings.some((w) => /repose sur aucun bloc/.test(w)), "un détecteur n'a pas à reposer sur un bloc");
  assert.ok(validateDoc(m.doc).warnings.some((w) => /detector1 n'est relié à rien/.test(w)));
});

test("éditeur : un détecteur se relie comme un interrupteur (BASCULE par défaut), et l'outil DÉTECT. le pose au toucher", () => {
  const model = fresh(), ctl = createEditorController(model, { toast() {} });
  const door2 = model.addTrap("DOOR", { x: 900, y: 100, w: 20, h: 540 });
  ctl.setTool("detector"); ctl.down(400, 640, 1); ctl.up(400, 640, 1);
  assert.equal(model.doc.plates.length, 1);
  assert.deepEqual(ctl.selection, { kind: "plate", index: 0 });
  const seq = []; for (let i = 0; i < 6; i++) seq.push(model.cycleLink(0, door2.index));
  assert.deepEqual(seq, ["TOGGLE", "SET_ON", "SET_OFF", "HOLD", "NONE", "TOGGLE"]);
});

test("DE L'ÉDITEUR AU MOTEUR : un détecteur et une trappe posés dans l'éditeur fonctionnent dans le jeu", () => {
  const m = fresh();
  m.addTrap("DOOR", { x: 900, y: 100, w: 20, h: 540 });
  m.addDetector(400, 640);
  m.cycleLink(0, 0);                                                         // BASCULE
  const lv = buildLevel(m.doc), st = createGame(lv, []);
  st.robot.x = px(396); st.robot.y = px(600);
  for (let i = 0; i < 3; i++) stepGame(st, lv, 0, []);
  assert.equal(st.traps[0].state, "OPEN", "le robot coupe le faisceau posé dans l'éditeur");
});
