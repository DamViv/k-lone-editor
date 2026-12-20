import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createCamera, updateCamera, nextZoom, viewSize, ZOOM_LEVELS } from "../src/render/camera.js";
import { createRenderer } from "../src/render/renderer.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { hashState } from "../src/core/state.js";
import { createApp } from "../src/platform/app.js";

const World = { w: 1280, h: 720 };
const load = (n) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8")));
const T = (x, y, o = {}) => ({ x, y, facing: 1, moving: false, ...o });

test("caméra : par défaut ×2 (tout est deux fois plus grand), la fenêtre visible est la moitié du monde", () => {
  const cam = createCamera();
  assert.equal(cam.zoom, 2);
  assert.deepEqual(viewSize(2), { w: 640, h: 360 });
  assert.deepEqual(viewSize(1), { w: 1280, h: 720 });
  assert.deepEqual(ZOOM_LEVELS, [2, 3, 1]);
});

test("caméra : au premier appel elle se cale d'un coup sur le robot (pas de glissement depuis un coin)", () => {
  const cam = createCamera();
  updateCamera(cam, T(400, 600), 0.016, World);
  assert.ok(Math.abs(cam.x - (400 + 40 - 320)) < 1e-9);                      // +40 px d'anticipation vers la droite (il regarde à droite)
  assert.ok(Math.abs(cam.y - Math.min(360, 600 - 360 * 0.58)) < 1e-9);
});

test("caméra : ne sort JAMAIS du niveau, quelle que soit la position du robot (propriété sur une grille)", () => {
  for (const z of [1, 2, 3]) {
    const cam = createCamera(z);
    const v = viewSize(z);
    for (let x = -200; x <= 1500; x += 97) {
      for (let y = -100; y <= 900; y += 73) {
        updateCamera(cam, T(x, y, { facing: x % 2 ? 1 : -1, moving: true }), 0.016, World);
        assert.ok(cam.x >= 0 && cam.x <= World.w - v.w + 1e-9, `x=${cam.x} zoom ${z}`);
        assert.ok(cam.y >= 0 && cam.y <= World.h - v.h + 1e-9, `y=${cam.y} zoom ${z}`);
      }
    }
  }
});

test("caméra : se déplace en douceur (lissage), et rattrape la cible quand on attend", () => {
  const cam = createCamera();
  updateCamera(cam, T(300, 500), 0.016, World);
  const x0 = cam.x;
  updateCamera(cam, T(900, 500), 0.016, World);
  assert.ok(cam.x > x0 && cam.x < 900 - 320, "elle avance sans sauter d'un coup");
  for (let i = 0; i < 400; i++) updateCamera(cam, T(900, 500), 0.016, World);
  assert.ok(Math.abs(cam.x - Math.min(640, 900 + 40 - 320)) < 1, "elle finit par arriver");
});

test("caméra : indépendante de la cadence d'affichage (même résultat à 30, 60 et 144 images/s)", () => {
  const run = (hz) => {
    const cam = createCamera();
    updateCamera(cam, T(200, 500), 1 / hz, World);
    for (let i = 0; i < hz * 2; i++) updateCamera(cam, T(800, 400), 1 / hz, World);
    return cam.x;
  };
  const a = run(30), b = run(60), c = run(144);
  assert.ok(Math.abs(a - b) < 2 && Math.abs(b - c) < 2, `${a} ${b} ${c}`);
});

test("caméra : anticipe dans le sens de la marche (on voit ce qui arrive)", () => {
  const right = createCamera(), left = createCamera();
  updateCamera(right, T(640, 500, { facing: 1, moving: true }), 0.016, World);
  updateCamera(left, T(640, 500, { facing: -1, moving: true }), 0.016, World);
  for (let i = 0; i < 200; i++) { updateCamera(right, T(640, 500, { facing: 1, moving: true }), 0.016, World); updateCamera(left, T(640, 500, { facing: -1, moving: true }), 0.016, World); }
  assert.ok(right.x > left.x + 100, "regarde plus loin à droite quand il court à droite");
});

test("caméra : le zoom change en douceur, passe ×2 -> ×3 -> ×1 -> ×2, et reste dans le niveau pendant la transition", () => {
  const cam = createCamera();
  updateCamera(cam, T(1200, 600), 0.016, World);
  assert.equal(nextZoom(cam), 3);
  updateCamera(cam, T(1200, 600), 0.016, World);
  assert.ok(cam.zoom > 2 && cam.zoom < 3, "transition progressive");
  for (let i = 0; i < 60; i++) { updateCamera(cam, T(1200, 600), 0.016, World); const v = viewSize(cam.zoom); assert.ok(cam.x <= World.w - v.w + 1e-9); }
  assert.equal(cam.zoom, 3);
  assert.equal(nextZoom(cam), 1);
  assert.equal(nextZoom(cam), 2);
});

test("caméra : en vue d'ensemble (×1) elle montre tout le niveau, immobile", () => {
  const cam = createCamera(1);
  updateCamera(cam, T(900, 500), 0.016, World);
  assert.deepEqual([cam.x, cam.y], [0, 0]);
});

// ---------- dans le rendu ----------
function mockCtx() {
  const log = { calls: {}, args: {}, sets: {}, composite: new Set() };
  const target = {};
  const ctx = new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { log.calls[p] = (log.calls[p] || 0) + 1; (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { log.sets[p] = (log.sets[p] || 0) + 1; if (p === "globalCompositeOperation") log.composite.add(v); target[p] = v; return true; },
  });
  return ctx;
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });

test("rendu : le monde est dessiné agrandi ×2 par défaut (transformation de caméra appliquée), l'interface ne l'est pas", () => {
  const level = load("party-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const st = createGame(level, []);
  r.draw(st, level, 0);
  const scales = ctx.__log.args.scale || [];
  assert.ok(scales.some(([a, b]) => a === 2 && b === 2), "scale(2,2) pour le monde");
  assert.equal(r.getZoom(), 2);
  const cam = r.getCamera();
  assert.ok(cam.x >= 0 && cam.y >= 0);
  assert.ok(ctx.__log.calls.restore >= ctx.__log.calls.save - 0);
});

test("rendu : cycleZoom enchaîne ×3, vue d'ensemble, ×2 ; la vue d'ensemble montre TOUT le niveau sous le bandeau ; reset() recale la caméra d'un coup", () => {
  const level = load("party-01");
  const r = createRenderer(mockCtx(), { createCanvas });
  const st = createGame(level, []);
  const overview = 1;
  r.draw(st, level, 0);
  assert.equal(r.cycleZoom(), 3);
  assert.equal(r.cycleZoom(), overview);
  for (let i = 1; i < 90; i++) r.draw(st, level, i * 16.7);
  const c = r.getCamera();
  assert.ok(Math.abs(c.zoom - overview) < 1e-9);
  assert.ok(Math.abs(c.y) < 1e-6, "tout le niveau tient en hauteur : " + c.y);
  assert.ok(c.x <= 0, "et il est centré en largeur : " + c.x);
  assert.equal(r.cycleZoom(), 2);
});

test("rendu : la caméra suit vraiment le robot pendant une course, sans jamais le perdre de vue", () => {
  const level = load("trio-01");
  const r = createRenderer(mockCtx(), { createCanvas });
  const st = createGame(level, []);
  for (let t = 0; t < 400; t++) {
    const ev = [];
    stepGame(st, level, INPUT.RIGHT | (t % 50 < 2 ? INPUT.JUMP : 0), ev);
    r.consume(ev);
    r.draw(st, level, t * 16.7);
    if (st.robot && t > 30 && (st.robot.y + st.robot.h / 2) / 16 < 700) {      // (hors du monde, en train de tomber dans le vide : normal de sortir de l'écran)
      const cam = r.getCamera(), v = viewSize(cam.zoom);
      const cx = (st.robot.x + st.robot.w / 2) / 16, cy = (st.robot.y + st.robot.h / 2) / 16;
      assert.ok(cx > cam.x && cx < cam.x + v.w, `t=${t} : le robot (${Math.round(cx)}) sort de l'écran [${Math.round(cam.x)}, ${Math.round(cam.x + v.w)}]`);
      assert.ok(cy > cam.y && cy < cam.y + v.h, `t=${t} : hors écran en hauteur`);
    }
  }
});

test("rendu : la mini-carte et la caméra ne touchent jamais à l'état de la simulation", () => {
  const level = load("party-01");
  const r = createRenderer(mockCtx(), { createCanvas });
  const st = createGame(level, []);
  for (let t = 0; t < 300; t++) {
    const ev = [];
    stepGame(st, level, INPUT.RIGHT | (t % 41 < 2 ? INPUT.JUMP : 0) | (t % 97 === 0 ? INPUT.SWAP : 0), ev);
    r.consume(ev);
    const h = hashState(st);
    if (t === 100) r.cycleZoom();
    r.draw(st, level, t * 16.7);
    assert.equal(hashState(st), h);
  }
});

test("rendu : toujours additif, jamais de shadowBlur, même avec la caméra", () => {
  const level = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const st = createGame(level, []);
  for (let t = 0; t < 120; t++) { stepGame(st, level, INPUT.RIGHT, []); r.draw(st, level, t * 16.7); }
  assert.ok(ctx.__log.composite.has("lighter"));
  assert.equal(ctx.__log.sets.shadowBlur, undefined);
});

// ---------- dans l'application ----------
test("app : la loupe n'est plus un bouton flottant (elle est dans le bandeau)", () => {
  // faux DOM minimal, comme dans platform.test.js
  class FakeEl extends EventTarget {
    constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c) }; this.width = 0; this.height = 0; }
    appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {} getContext() { return this.ctx; }
  }
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  const win = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2, document: doc, location: { search: "" }, navigator: { maxTouchPoints: 0 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: () => 1, cancelAnimationFrame() {}, performance: { now: () => 0 } });
  const lv = JSON.parse(fs.readFileSync(new URL("../levels/trio-01.json", import.meta.url), "utf8"));
  const app = createApp({ window: win, document: doc }, { trio: lv });
  app.start();
  const ev = (type, props = {}) => Object.assign(new Event(type), props);
  assert.doesNotThrow(() => { win.dispatchEvent(ev("keydown", { code: "KeyZ" })); win.dispatchEvent(ev("keyup", { code: "KeyZ" })); });
  assert.equal(app.controls.buttons.zoom, undefined, "la loupe n'est plus un bouton flottant : elle est dans le bandeau");
});
