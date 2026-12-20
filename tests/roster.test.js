import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { INPUT, selectBit, SELECT_MASK } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { hashState } from "../src/core/state.js";
import { createRenderer } from "../src/render/renderer.js";
import { createGestures } from "../src/platform/gestures.js";
import { createInput } from "../src/platform/input.js";
import { createApp } from "../src/platform/app.js";
import { REPRINT_TICKS } from "../src/core/constants.js";

const { SUICIDE, SWAP } = INPUT;
const load = (n) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8")));
const ev = (type, props = {}) => Object.assign(new Event(type), props);

// ===================== CHOIX DIRECT DU CORPS (cœur) =====================
function game(name = "trio-01") {
  const level = load(name), events = [];
  return { level, events, state: createGame(level, events) };
}
const step = (g, i = 0) => stepGame(g.state, g.level, i, g.events);
const run = (g, n, i = 0) => { for (let k = 0; k < n; k++) step(g, i); };
const sel = (g) => g.events.filter((e) => e.type === "chassisSelected");

test("choix direct : les bits SELECT existent, sont distincts de tout le reste", () => {
  const all = Object.values(INPUT);
  assert.equal(new Set(all).size, all.length);
  assert.equal(selectBit(0), INPUT.SELECT0); assert.equal(selectBit(3), INPUT.SELECT3);
  assert.equal(SELECT_MASK, 32 | 64 | 128 | 256);
});

test("choix direct : SELECTn choisit le n-ième corps du roster (pas un cycle), une seule fois par appui", () => {
  const g = game();
  assert.equal(g.state.nextChassis, "RUNNER");
  step(g, INPUT.SELECT2);                                      // 3e corps : PLANEUR
  assert.equal(g.state.nextChassis, "ATTRACTOR");
  run(g, 30, INPUT.SELECT2);                                   // maintenu : rien de plus
  assert.equal(sel(g).length, 1);
  step(g, 0); step(g, INPUT.SELECT1);                          // 2e corps : ASPIRATEUR
  assert.equal(g.state.nextChassis, "VACUUM");
  step(g, 0); step(g, INPUT.SELECT0);
  assert.equal(g.state.nextChassis, "RUNNER");
  assert.deepEqual(sel(g).map((e) => e.chassis), ["ATTRACTOR", "VACUUM", "RUNNER"]);
});

test("choix direct : choisir le corps déjà choisi, ou un index qui n'existe pas, ne fait rien (pas d'événement)", () => {
  const g = game();                                            // roster de 3
  step(g, INPUT.SELECT0);                                      // déjà RUNNER
  step(g, 0); step(g, INPUT.SELECT3);                          // pas de 4e corps
  assert.equal(g.state.nextChassis, "RUNNER");
  assert.equal(sel(g).length, 0);
  const solo = game("demo-01");                                // roster d'un seul corps
  step(solo, INPUT.SELECT1);
  assert.equal(solo.state.nextChassis, "RUNNER");
});

test("choix direct : le corps choisi est bien celui imprimé à la prochaine apparition, même choisi pendant la réimpression", () => {
  const g = game();
  g.state.robot.x += 16 * 150;                                  // mourir loin du point d'apparition
  step(g, SUICIDE);
  assert.equal(g.state.phase, "REPRINTING");
  step(g, 0); step(g, INPUT.SELECT2);                           // on touche le PLANEUR pendant l'impression
  run(g, REPRINT_TICKS + 6);
  assert.equal(g.state.robot.chassis, "ATTRACTOR");
});

test("choix direct : et SWAP (cycle) continue de fonctionner avec lui", () => {
  const g = game();
  step(g, INPUT.SELECT2);
  step(g, 0); step(g, SWAP);                                   // après PLANEUR (dernier) : retour au COUREUR
  assert.equal(g.state.nextChassis, "RUNNER");
});

test("choix direct : déterministe (mêmes entrées = même état, même événements)", () => {
  const sim = () => {
    const g = game("party-01");
    for (let t = 0; t < 900; t++) step(g, (t % 90 === 10 ? INPUT.SELECT1 : t % 90 === 40 ? INPUT.SELECT2 : t % 90 === 70 ? INPUT.SELECT0 : 0) | (t % 211 === 210 ? SUICIDE : 0) | INPUT.RIGHT);
    return hashState({ s: g.state, e: g.events });
  };
  assert.equal(sim(), sim());
});

// ===================== MISE EN PAGE DU BANDEAU =====================
// ===================== RENDU =====================
function mockCtx() {
  const log = { calls: {}, args: {} };
  const target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { log.calls[p] = (log.calls[p] || 0) + 1; (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });

// ===================== GESTES : toucher consommé =====================
test("gestes : un toucher bref appelle onTap avec la position en pixels logiques ; consommé, il ne compte pas pour un double-toucher", () => {
  const el = new EventTarget();
  let t = 0;
  const log = { taps: [], dbl: 0, begin: 0 };
  createGestures(el, {
    toScreen: (x, y) => ({ x: x * 2, y: y * 2 }), now: () => t,
    onBegin: () => log.begin++, onEnd() {}, onPan() {}, onPinch() {}, onDoubleTap: () => log.dbl++,
    onTap: (x, y) => { log.taps.push([x, y]); return x < 400; },        // les touchers à gauche sont "consommés"
  });
  const tap = (x, y, at) => { t = at; el.dispatchEvent(ev("pointerdown", { pointerId: 1, clientX: x, clientY: y })); t = at + 40; el.dispatchEvent(ev("pointerup", { pointerId: 1, clientX: x, clientY: y })); };
  tap(100, 100, 0); tap(100, 100, 120);                                  // deux touchers consommés
  assert.equal(log.dbl, 0);
  assert.deepEqual(log.taps[0], [200, 200]);
  tap(500, 100, 1000); tap(500, 100, 1120);                              // deux touchers NON consommés : double-toucher
  assert.equal(log.dbl, 1);
});

test("gestes : un glissement n'est jamais un toucher (onTap non appelé)", () => {
  const el = new EventTarget();
  let taps = 0;
  createGestures(el, { toScreen: (x, y) => ({ x, y }), now: () => 0, onBegin() {}, onEnd() {}, onPan() {}, onPinch() {}, onDoubleTap() {}, onTap: () => { taps++; return true; } });
  el.dispatchEvent(ev("pointerdown", { pointerId: 1, clientX: 10, clientY: 10 }));
  el.dispatchEvent(ev("pointermove", { pointerId: 1, clientX: 80, clientY: 10 }));
  el.dispatchEvent(ev("pointerup", { pointerId: 1, clientX: 80, clientY: 10 }));
  assert.equal(taps, 0);
});

test("entrées : deux choix de corps dans la même image : le DERNIER toucher gagne", () => {
  const input = createInput(new EventTarget());
  input.press("select0"); input.press("select2");
  assert.equal(input.mask(), INPUT.SELECT2);
  input.press("select2"); input.press("select1");
  assert.equal(input.mask(), INPUT.SELECT1);
  input.press("select1"); input.press("swap");                     // une autre action n'annule pas le choix
  assert.equal(input.mask(), INPUT.SELECT1 | INPUT.SWAP);
});

test("entrées : press('select1') = un appui d'un tick sur SELECT1, une seule fois", () => {
  const win = new EventTarget();
  const input = createInput(win);
  input.press("select1");
  assert.equal(input.mask(), INPUT.SELECT1);
  assert.equal(input.mask(), 0);
  input.press("inconnu");
  assert.equal(input.mask(), 0);
});

// ===================== APPLICATION =====================
class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c) }; this.width = 0; this.height = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
}
function makeApp(levelName = "trio-01") {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2, document: doc, location: { search: "" }, navigator: { maxTouchPoints: 0 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const lv = JSON.parse(fs.readFileSync(new URL(`../levels/${levelName}.json`, import.meta.url), "utf8"));
  const app = createApp({ window: win, document: doc }, { lv });
  app.start();
  // fenêtre 1920x1080 = 16:9 exact : 1 px logique d'écran = 1,5 px du navigateur
  const client = (sx, sy) => { const L = app.getLayout(); return { x: L.left + sx * L.scale, y: L.top + sy * L.scale }; };
  const tapAt = (sx, sy, at, id = 1) => { const c = client(sx, sy); now = at; canvas.dispatchEvent(ev("pointerdown", { pointerId: id, clientX: c.x, clientY: c.y })); now = at + 40; canvas.dispatchEvent(ev("pointerup", { pointerId: id, clientX: c.x, clientY: c.y })); };
  return { app, win, canvas, tapAt, frames: (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } }, setNow: (v) => { now = v; } };
}
/** Toucher le i-ème bouton de robot de la barre du haut. */
const pick = (a, i) => a.app.bar.buttons.robots[i].dispatchEvent(ev("pointerdown", { pointerId: 5 }));

test("app : toucher un bouton de robot de la barre choisit CE corps (pas le suivant), avec le doigt comme avec la souris", () => {
  const a = makeApp();
  a.frames(20);
  assert.equal(a.app.getState().nextChassis, "RUNNER");
  pick(a, 2);                          // le PLANEUR, 3e icône
  a.frames(3);
  assert.equal(a.app.getState().nextChassis, "ATTRACTOR");
  pick(a, 1);                          // l'ASPIRATEUR
  a.frames(3);
  assert.equal(a.app.getState().nextChassis, "VACUUM");
  pick(a, 0);                          // retour au COUREUR
  a.frames(3);
  assert.equal(a.app.getState().nextChassis, "RUNNER");
});

test("app : le corps touché est celui qui apparaît après la mort", () => {
  const a = makeApp();
  a.frames(20);
  a.app.getState().robot.x += 16 * 150;
  pick(a, 1);
  a.frames(3);
  a.win.dispatchEvent(ev("keydown", { code: "KeyX" }));
  a.frames(3);
  a.win.dispatchEvent(ev("keyup", { code: "KeyX" }));
  a.frames(REPRINT_TICKS + 8);
  assert.equal(a.app.getState().robot.chassis, "VACUUM");
});

// (rétabli après la récupération de l'interface : l'ancien test visait les icônes du bandeau dessiné dans le jeu)
test("app : toucher le jeu ailleurs que sur un bouton de robot ne change pas le corps", () => {
  const a = makeApp();
  a.frames(20);
  pick(a, 1); a.frames(3);
  assert.equal(a.app.getState().nextChassis, "VACUUM");
  for (const [x, y, t] of [[640, 360, 1000], [100, 100, 2000], [1200, 650, 3000]]) { a.tapAt(x, y, t); a.frames(3); }
  assert.equal(a.app.getState().nextChassis, "VACUUM", "le choix n'a pas bougé");
});

// (rétabli : l'ancien test visait deux icônes du bandeau ; ce sont maintenant deux boutons de la barre)
test("app : enchaîner deux touchers rapides sur deux boutons de robot ne recentre PAS la vue (ce n'est pas un double-toucher)", () => {
  const a = makeApp();
  a.frames(20);
  a.app.view.begin(); a.app.view.pan(120, 0); a.app.view.end();
  assert.equal(a.app.getCamera().free, true);
  pick(a, 1); a.frames(1); pick(a, 2); a.frames(3);
  assert.equal(a.app.getState().nextChassis, "ATTRACTOR", "le dernier bouton touché gagne");
  assert.equal(a.app.getCamera().free, true, "la vue n'a pas été recentrée");
});

test("app : un double-toucher en plein jeu recentre toujours la vue", () => {
  const a = makeApp();
  a.frames(20);
  a.app.view.begin(); a.app.view.pan(120, 0); a.app.view.end();
  a.tapAt(640, 500, 1000); a.tapAt(641, 500, 1150, 2);
  assert.equal(a.app.getCamera().free, false);
});

test("app : le choix par toucher est rejouable : il passe par le flux d'entrées (deux parties identiques donnent le même état)", () => {
  const play = () => {
    const a = makeApp();
    a.frames(20);
      pick(a, 2); a.frames(10);
    a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" })); a.frames(40);
    return hashState(a.app.getState());
  };
  assert.equal(play(), play());
});

// ===================== ROBOTS MULTIPLES : toucher un robot = le prendre en main =====================
test("app (robots multiples, La tour) : toucher le bouton d'un robot fait passer À CE ROBOT (SWAP injectés), mis en évidence, sans choix de corps", async () => {
  const { squadRoster } = await import("../src/platform/squadui.js");
  const a = makeApp("essai-duo-02");
  a.frames(10);
  const st = () => a.app.getState(), ids = squadRoster(st()).map((s) => s.id);
  assert.deepEqual(ids, [1, -1, -2, -3], "ordre STABLE des boutons : imprimé, puis robots en veille");
  for (const i of [3, 1, 0, 2, 2]) {
    pick(a, i);
    a.frames(12);
    assert.equal(st().robot.id, ids[i], `bouton ${i}`);
    a.app.bar.update(st(), a.app.getLevel ? a.app.getLevel() : null, 2);
    assert.deepEqual(a.app.bar.buttons.robots.map((b) => b.classList.contains("sel")), ids.map((_, k) => k === i), "le bouton du robot contrôlé est surligné");
  }
  assert.deepEqual(squadRoster(st()).map((s) => s.id), ids, "l'ordre des boutons ne bouge pas quand on change de robot");
});

test("app (robots multiples) : un toucher pendant que le moteur refuse SWAP (transit) attend, puis aboutit ; rechanger de niveau oublie la demande", async () => {
  const a = makeApp("essai-duo-02");
  a.frames(10);
  const st = () => a.app.getState();
  st().transit = { fake: true };                   // l'application attend : aucun SWAP envoyé
  pick(a, 2);
  a.frames(1);
  const id0 = st().robot.id;
  delete st().transit;
  a.frames(12);
  assert.notEqual(st().robot.id, id0);
  assert.equal(st().robot.id, -2);
  pick(a, 3);
  a.app.loadLevel(a.app.getNames()[0]);             // nouvelle partie (le niveau est enregistré sous la clé « lv ») : la demande est oubliée
  assert.equal(st().tick, 0, "nouvelle partie");
  a.frames(12);
  assert.equal(st().robot.id, 1, "le robot imprimé reste contrôlé");
});
