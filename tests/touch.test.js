import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createInput } from "../src/platform/input.js";
import { createGestures, DRAG_THRESHOLD } from "../src/platform/gestures.js";
import { createApp } from "../src/platform/app.js";
import { createRenderer } from "../src/render/renderer.js";
import { createCamera, updateCamera, panCamera, pinchCamera, beginGesture, endGesture, recenterCamera, viewSize, ZOOM_MIN, ZOOM_MAX, FREE_RETURN_S } from "../src/render/camera.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame } from "../src/core/game.js";

const ev = (type, props = {}) => Object.assign(new Event(type), props);
const World = { w: 1280, h: 720 };

// ===================== ZONES TACTILES TOLÉRANTES =====================
function btn(x, y, s) {
  const el = new EventTarget(), cls = new Set();
  el.classList = { toggle: (c, f) => { (f === undefined ? !cls.has(c) : f) ? cls.add(c) : cls.delete(c); }, contains: (c) => cls.has(c) };
  el.getBoundingClientRect = () => ({ left: x, top: y, width: s, height: s });
  return el;
}
function pads() {
  const win = new EventTarget();
  const input = createInput(win);
  const left = btn(20, 300, 70), right = btn(102, 300, 70);          // centres : (55,335) et (137,335)
  const swap = btn(1000, 110, 56), die = btn(1000, 190, 70), jump = btn(1000, 282, 80);   // centres : (1028,138) (1035,225) (1040,322)
  const padL = new EventTarget(), padR = new EventTarget();
  input.bindZones(padL, [{ el: left, action: "left" }, { el: right, action: "right" }]);
  input.bindZones(padR, [{ el: swap, action: "swap" }, { el: die, action: "die" }, { el: jump, action: "jump" }]);
  const down = (pad, id, x, y) => pad.dispatchEvent(ev("pointerdown", { pointerId: id, clientX: x, clientY: y }));
  const move = (pad, id, x, y) => pad.dispatchEvent(ev("pointermove", { pointerId: id, clientX: x, clientY: y }));
  const up = (pad, id) => pad.dispatchEvent(ev("pointerup", { pointerId: id }));
  return { win, input, left, right, swap, die, jump, padL, padR, down, move, up };
}

test("zones : un toucher au centre d'un bouton fonctionne", () => {
  const p = pads();
  p.down(p.padL, 1, 55, 335);
  assert.equal(p.input.mask(), INPUT.LEFT);
  p.up(p.padL, 1);
  assert.equal(p.input.mask(), 0);
});

test("zones : un toucher À CÔTÉ du bouton fonctionne aussi (zone tolérante), mais pas trop loin", () => {
  const p = pads();
  p.down(p.padL, 1, 55 - 45, 335);                 // 45 px du centre : bien au-delà du bord du bouton (35 px), mais dans la zone
  assert.equal(p.input.mask(), INPUT.LEFT);
  p.up(p.padL, 1);
  p.down(p.padL, 2, 55, 335 - 48);                 // en haut, 48 px : toujours dans la zone
  assert.equal(p.input.mask(), INPUT.LEFT);
  p.up(p.padL, 2);
  p.down(p.padL, 3, 55 - 70, 335);                 // 70 px : trop loin
  assert.equal(p.input.mask(), 0);
});

test("zones : entre ◀ et ▶ le plus proche gagne ; dans la colonne de droite, le saut (gros) l'emporte sur son voisin", () => {
  const p = pads();
  p.down(p.padL, 1, 118, 335);                     // plus près de ▶ (137) que de ◀ (55)
  assert.equal(p.input.mask(), INPUT.RIGHT);
  p.up(p.padL, 1);
  p.down(p.padR, 2, 1035, 290);                    // entre ✖ (y=225) et ▲ (y=322) : plus près de ▲
  assert.equal(p.input.mask(), INPUT.JUMP);
});

test("zones : on peut GLISSER le pouce de ◀ à ▶ sans le lever ; trop loin = rien, et revenir réactive", () => {
  const p = pads();
  p.down(p.padL, 1, 55, 335);
  assert.equal(p.input.mask(), INPUT.LEFT);
  p.move(p.padL, 1, 80, 335);
  assert.equal(p.input.mask(), INPUT.LEFT);                                // encore plus près de ◀ (55) que de ▶ (137) : le milieu est à 96
  p.move(p.padL, 1, 112, 335);
  assert.equal(p.input.mask(), INPUT.RIGHT);                               // le doigt a changé de bouton, sans être levé
  assert.equal(p.right.classList.contains("on"), true);
  assert.equal(p.left.classList.contains("on"), false);
  p.move(p.padL, 1, 400, 335);                                             // le doigt sort de la zone
  assert.equal(p.input.mask(), 0);
  p.move(p.padL, 1, 137, 335);                                             // et revient
  assert.equal(p.input.mask(), INPUT.RIGHT);
  p.up(p.padL, 1);
  assert.equal(p.input.mask(), 0);
  assert.equal(p.right.classList.contains("on"), false);
});

test("zones : MULTITOUCH, un doigt par groupe (gauche + saut), chacun suivi séparément", () => {
  const p = pads();
  p.down(p.padL, 1, 55, 335);
  p.down(p.padR, 2, 1040, 322);
  assert.equal(p.input.mask(), INPUT.LEFT | INPUT.JUMP);
  p.up(p.padL, 1);
  assert.equal(p.input.mask(), INPUT.JUMP);
  p.padR.dispatchEvent(ev("pointercancel", { pointerId: 2 }));            // le système vole le doigt
  assert.equal(p.input.mask(), 0);
});

test("zones : un tapotement très court est mémorisé (jamais perdu), vu exactement une fois", () => {
  const p = pads();
  p.down(p.padR, 1, 1035, 225);                                            // ✖
  p.up(p.padR, 1);
  assert.equal(p.input.mask(), INPUT.SUICIDE);
  assert.equal(p.input.mask(), 0);
});

test("zones : perdre le focus relâche tout", () => {
  const p = pads();
  p.down(p.padL, 1, 55, 335);
  p.win.dispatchEvent(ev("blur"));
  assert.equal(p.input.mask(), 0);
  assert.equal(p.left.classList.contains("on"), false);
});

// ===================== GESTES (glisser / pincer / double-toucher / molette) =====================
function gest(opts = {}) {
  const el = new EventTarget();
  const log = { begin: 0, end: 0, pan: [], pinch: [], dbl: 0 };
  let t = 0;
  createGestures(el, {
    toScreen: (x, y) => ({ x: x * 2, y: y * 2 }),                           // le "téléphone" affiche à moitié de la taille logique
    now: () => t,
    onBegin: () => log.begin++, onEnd: () => log.end++, onPan: (dx, dy) => log.pan.push([dx, dy]),
    onPinch: (f, ax, ay) => log.pinch.push([f, ax, ay]), onDoubleTap: () => log.dbl++, ...opts,
  });
  const d = (id, x, y) => el.dispatchEvent(ev("pointerdown", { pointerId: id, clientX: x, clientY: y }));
  const m = (id, x, y) => el.dispatchEvent(ev("pointermove", { pointerId: id, clientX: x, clientY: y }));
  const u = (id, x = 0, y = 0) => el.dispatchEvent(ev("pointerup", { pointerId: id, clientX: x, clientY: y }));
  return { el, log, d, m, u, at: (ms) => { t = ms; }, wheel: (o) => el.dispatchEvent(ev("wheel", o)) };
}

test("gestes : un simple toucher ne déplace rien et ne passe pas en vue libre", () => {
  const g = gest();
  g.d(1, 100, 100); g.m(1, 103, 102); g.u(1, 103, 102);
  assert.equal(g.log.begin, 0); assert.deepEqual(g.log.pan, []); assert.equal(g.log.end, 0);
});

test("gestes : glisser d'un doigt déplace la vue (en pixels LOGIQUES d'écran), begin puis end une seule fois", () => {
  const g = gest();
  g.d(1, 100, 100);
  g.m(1, 112, 100); g.m(1, 140, 100); g.m(1, 160, 100);
  g.u(1, 160, 100);
  assert.equal(g.log.begin, 1);
  assert.equal(g.log.end, 1);
  const total = g.log.pan.reduce((a, [dx]) => a + dx, 0);
  assert.equal(total, (160 - 100) * 2);                                    // 60 px du téléphone = 120 px logiques
  assert.ok(DRAG_THRESHOLD > 0);
});

test("gestes : pincer = zoom ancré au centre des deux doigts ; écarter > 1, rapprocher < 1", () => {
  const g = gest();
  g.d(1, 100, 200); g.d(2, 200, 200);
  g.m(2, 300, 200);                                                         // les doigts passent de 100 px à 200 px d'écart
  const [f, ax, ay] = g.log.pinch.at(-1);
  assert.equal(f, 2);
  assert.equal(ax, ((100 + 300) / 2) * 2);                                   // le centre, converti en px logiques
  assert.equal(ay, 400);
  g.m(2, 250, 200);
  assert.ok(g.log.pinch.at(-1)[0] < 1);
  g.u(2); g.u(1);
  assert.equal(g.log.end, 1);
});

test("gestes : déplacer les deux doigts ensemble (sans changer l'écart) fait glisser la vue sans zoomer", () => {
  const g = gest();
  g.d(1, 100, 200); g.d(2, 200, 200);
  g.m(1, 140, 200); g.m(2, 240, 200);
  // Les deux doigts sont traités un par un : l'écart varie un instant puis revient. Le ZOOM NET doit rester 1.
  const net = g.log.pinch.reduce((a, [f]) => a * f, 1);
  assert.ok(Math.abs(net - 1) < 1e-9, `zoom net ${net}`);
  assert.ok(g.log.pan.reduce((a, [dx]) => a + dx, 0) > 0);
});

test("gestes : lever un doigt pendant un pincement continue en glissement avec l'autre doigt", () => {
  const g = gest();
  g.d(1, 100, 200); g.d(2, 200, 200);
  g.m(2, 220, 200);
  g.u(1);
  const before = g.log.pan.length;
  g.m(2, 260, 200);
  assert.ok(g.log.pan.length > before);
  assert.equal(g.log.end, 0);
  g.u(2);
  assert.equal(g.log.end, 1);
});

test("gestes : double-toucher = recentrer ; deux touchers trop espacés dans le temps ou dans l'espace : non", () => {
  const g = gest();
  g.at(0); g.d(1, 300, 300); g.at(60); g.u(1, 300, 300);
  g.at(200); g.d(1, 302, 301); g.at(240); g.u(1, 302, 301);
  assert.equal(g.log.dbl, 1);
  const h = gest();
  h.at(0); h.d(1, 300, 300); h.at(60); h.u(1, 300, 300);
  h.at(700); h.d(1, 300, 300); h.at(740); h.u(1, 300, 300);                  // trop tard
  assert.equal(h.log.dbl, 0);
  const k = gest();
  k.at(0); k.d(1, 300, 300); k.at(60); k.u(1, 300, 300);
  k.at(150); k.d(1, 600, 300); k.at(190); k.u(1, 600, 300);                  // trop loin
  assert.equal(k.log.dbl, 0);
});

test("gestes : la molette zoome sous le pointeur", () => {
  const g = gest();
  g.wheel({ clientX: 400, clientY: 100, deltaY: -200 });
  assert.equal(g.log.begin, 1); assert.equal(g.log.end, 1);
  const [f, ax, ay] = g.log.pinch[0];
  assert.ok(f > 1);
  assert.deepEqual([ax, ay], [800, 200]);
  g.wheel({ clientX: 400, clientY: 100, deltaY: 200 });
  assert.ok(g.log.pinch[1][0] < 1);
});

test("gestes : annulation en cours de glissement (le système reprend le doigt) = fin propre", () => {
  const g = gest();
  g.d(1, 100, 100); g.m(1, 140, 100);
  g.el.dispatchEvent(ev("pointercancel", { pointerId: 1 }));
  assert.equal(g.log.end, 1);
});

// ===================== CAMÉRA LIBRE =====================
test("caméra libre : glisser déplace la vue DANS LE SENS OPPOSÉ au doigt, divisé par le zoom, et reste dans le niveau", () => {
  const cam = createCamera(2);
  updateCamera(cam, { x: 640, y: 540, facing: 1, moving: false }, 0.016, World);
  const x0 = cam.x;
  panCamera(cam, 100, 0, World);                                            // le doigt va à droite
  assert.equal(cam.x, x0 - 50);                                              // la vue va à gauche (zoom 2 : 100 px d'écran = 50 px du monde)
  assert.equal(cam.free, true);
  panCamera(cam, 5000, 5000, World);
  assert.deepEqual([cam.x, cam.y], [0, 0]);
  panCamera(cam, -99999, -99999, World);
  assert.ok(cam.x <= 640 && cam.y <= 360);
});

test("caméra libre : pincer garde FIXE le point du monde sous les doigts (zoom ancré)", () => {
  const cam = createCamera(2);
  cam.x = 300; cam.y = 200; cam.snap = false;
  const ax = 400, ay = 250;
  const before = { x: cam.x + ax / cam.zoom, y: cam.y + ay / cam.zoom };
  pinchCamera(cam, 1.5, ax, ay, World);
  assert.equal(cam.zoom, 3);
  assert.ok(Math.abs(cam.x + ax / cam.zoom - before.x) < 1e-9 && Math.abs(cam.y + ay / cam.zoom - before.y) < 1e-9);
});

test("caméra libre : le zoom reste entre ×1 et ×4, la vue ne sort jamais du niveau", () => {
  const cam = createCamera(2);
  for (let i = 0; i < 30; i++) pinchCamera(cam, 1.3, 640, 360, World);
  assert.equal(cam.zoom, ZOOM_MAX);
  for (let i = 0; i < 60; i++) { pinchCamera(cam, 0.7, 100, 50, World); const v = viewSize(cam.zoom); assert.ok(cam.x >= 0 && cam.x <= World.w - v.w + 1e-9 && cam.y >= 0 && cam.y <= World.h - v.h + 1e-9); }
  assert.equal(cam.zoom, ZOOM_MIN);
});

test("caméra libre : pendant un geste elle ne suit pas ; après FREE_RETURN_S de calme elle revient vers le robot", () => {
  const cam = createCamera(2);
  const target = { x: 1000, y: 540, facing: 1, moving: false };
  updateCamera(cam, target, 0.016, World);
  beginGesture(cam);
  panCamera(cam, 400, 0, World);
  const frozen = cam.x;
  for (let i = 0; i < 300; i++) updateCamera(cam, target, 0.016, World);        // 4,8 s, mais le doigt est toujours posé
  assert.equal(cam.x, frozen);
  assert.equal(cam.free, true);
  endGesture(cam);
  for (let i = 0; i < Math.round(FREE_RETURN_S / 0.016) - 5; i++) updateCamera(cam, target, 0.016, World);
  assert.equal(cam.free, true);                                                  // pas encore
  for (let i = 0; i < 20; i++) updateCamera(cam, target, 0.016, World);
  assert.equal(cam.free, false);                                                 // retour automatique
  for (let i = 0; i < 300; i++) updateCamera(cam, target, 0.016, World);
  assert.ok(Math.abs(cam.x - Math.min(640, 1000 + 40 - 320)) < 1);              // elle a retrouvé le robot
});

test("caméra libre : un nouveau geste repousse le retour ; recentrer est immédiat", () => {
  const cam = createCamera(2);
  const target = { x: 600, y: 540, facing: 1, moving: false };
  updateCamera(cam, target, 0.016, World);
  panCamera(cam, 100, 0, World);
  for (let i = 0; i < 100; i++) updateCamera(cam, target, 0.016, World);        // 1,6 s
  panCamera(cam, 10, 0, World);                                                  // nouveau geste : le compteur repart
  for (let i = 0; i < 100; i++) updateCamera(cam, target, 0.016, World);
  assert.equal(cam.free, true);
  recenterCamera(cam);
  assert.equal(cam.free, false);
});

// ===================== RENDU + APPLICATION =====================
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
const load = (n) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8")));

test("rendu : la vue libre affiche l'indicateur, la touche/le double-toucher recentre, et le retour est automatique", () => {
  const level = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const st = createGame(level, []);
  r.draw(st, level, 0);
  assert.equal(r.view.isFree(), false);
  r.view.begin(); r.view.pan(300, 0); r.view.end();
  r.draw(st, level, 16);
  assert.equal(r.view.isFree(), true);
  assert.ok(ctx.__log.args.fillText.some(([t]) => /VUE LIBRE/.test(t)), "l'indicateur est affiché");
  r.view.recenter();
  assert.equal(r.view.isFree(), false);
  r.view.pan(50, 0); r.view.end();
  let t = 32;
  for (let i = 0; i < 260; i++) { t += 16.7; r.draw(st, level, t); }               // ~4,3 s sans geste
  assert.equal(r.view.isFree(), false);
});

class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c) }; this.width = 0; this.height = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
}
function makeApp() {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2, document: doc, location: { search: "" }, navigator: { maxTouchPoints: 0 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const lv = JSON.parse(fs.readFileSync(new URL("../levels/trio-01.json", import.meta.url), "utf8"));
  const app = createApp({ window: win, document: doc }, { trio: lv });
  app.start();
  return { app, win, canvas, frames: (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } }, setNow: (v) => { now = v; } };
}

test("app : glisser sur le jeu déplace la vue, pincer zoome, double-toucher recentre ; rien de tout ça ne commande le robot", () => {
  const a = makeApp();
  a.frames(60);
  const cam0 = a.app.getCamera();
  assert.equal(cam0.free, false);
  const px = (type, id, x, y) => a.canvas.dispatchEvent(ev(type, { pointerId: id, clientX: x, clientY: y }));
  // au départ la caméra est collée au bord gauche : on glisse le doigt vers la GAUCHE (la vue part vers la droite du niveau)
  px("pointerdown", 1, 700, 500); px("pointermove", 1, 640, 500); px("pointermove", 1, 500, 500); px("pointerup", 1, 500, 500);
  a.frames(2);
  const cam1 = a.app.getCamera();
  assert.equal(cam1.free, true);
  assert.ok(cam1.x > cam0.x, "glisser le doigt vers la gauche fait voir ce qui est à droite");
  // le robot n'a reçu aucune commande de ces gestes
  assert.equal(a.app.input.mask(), 0);
  // pincement : on écarte deux doigts
  px("pointerdown", 2, 600, 400); px("pointerdown", 3, 700, 400); px("pointermove", 3, 900, 400);
  px("pointerup", 3, 900, 400); px("pointerup", 2, 600, 400);
  a.frames(2);
  assert.ok(a.app.getCamera().zoom > cam1.zoom, "le pincement a zoomé");
  // double-toucher : recentrer
  a.setNow(5000);
  px("pointerdown", 4, 300, 300); a.setNow(5040); px("pointerup", 4, 300, 300);
  a.setNow(5150);
  px("pointerdown", 4, 301, 300); a.setNow(5190); px("pointerup", 4, 301, 300);
  assert.equal(a.app.getCamera().free, false);
});

test("app : le clavier commande toujours le robot pendant qu'on explore la vue", () => {
  const a = makeApp();
  a.frames(30);
  const x0 = a.app.getState().robot.x;
  const px = (type, id, x, y) => a.canvas.dispatchEvent(ev(type, { pointerId: id, clientX: x, clientY: y }));
  px("pointerdown", 1, 500, 500); px("pointermove", 1, 600, 500);        // la vue est libre, le doigt est posé
  a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" }));
  a.frames(40);
  assert.ok(a.app.getState().robot.x > x0, "le robot avance");
  assert.equal(a.app.getCamera().free, true);
});

test("app : la touche C recentre la vue", () => {
  const a = makeApp();
  a.frames(10);
  a.app.view.begin(); a.app.view.pan(100, 0); a.app.view.end();
  assert.equal(a.app.getCamera().free, true);
  a.win.dispatchEvent(ev("keydown", { code: "KeyC" }));
  assert.equal(a.app.getCamera().free, false);
});
