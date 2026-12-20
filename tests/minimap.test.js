// MINI-CARTE (15/12/2026) : rapport du niveau conservé (une seule échelle), zone = vue fixe ou monde entier ; toucher ou glisser
// dessus déplace la caméra (vue libre, zoom inchangé, dans le niveau ou dans sa vue) ; aucun effet sur la partie ; plus de choix
// d'imprimante par la mini-carte.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame } from "../src/core/game.js";
import { hashState } from "../src/core/state.js";
import { createRenderer } from "../src/render/renderer.js";
import { createCamera, setCameraView, centerCameraOn, viewSize } from "../src/render/camera.js";
import { miniRegion, miniFrame, mapToWorld, worldToMap, miniWidth } from "../src/render/minimap.js";
import { createApp } from "../src/platform/app.js";

const raw = (n) => JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8"));
const load = (n) => buildLevel(raw(n));
const ev = (type, props = {}) => Object.assign(new Event(type), props);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function mockCtx() {
  const log = { args: {} };
  const target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "__reset") return () => { log.args = {}; };
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });

const LEVELS = ["finale-01", "essai-station-02", "essai-porte-01"];          // 1280 × 720 ; vues fixes 640 × 360
const FRAMES = [[92, 52], [380, 52], [240, 44], [60, 52]];

// ===================== GÉOMÉTRIE =====================
test("mini-carte : UNE seule échelle (rapport conservé), zone = vue fixe sinon monde entier, centrée dans le cadre (marges)", () => {
  for (const id of LEVELS) {
    const lv = load(id), R = miniRegion(lv);
    if (lv.view) assert.deepEqual(R, { x: lv.view.x, y: lv.view.y, w: lv.view.w, h: lv.view.h }, `${id} : la vue fixe`);
    else assert.deepEqual(R, { x: 0, y: 0, w: lv.width / 16, h: 720 }, `${id} : le monde entier`);
    for (const [w, h] of FRAMES) {
      const f = miniFrame(lv, w, h);
      assert.ok(near(f.box.w / f.box.h, R.w / R.h), `${id} ${w}×${h} : rapport conservé`);
      assert.ok(near(f.box.w, w) || near(f.box.h, h), "la zone touche deux bords du cadre");
      assert.ok(f.box.x >= -1e-9 && f.box.y >= -1e-9 && f.box.x + f.box.w <= w + 1e-9 && f.box.y + f.box.h <= h + 1e-9, "dans le cadre");
      assert.ok(near(f.box.x, w - f.box.x - f.box.w) && near(f.box.y, h - f.box.y - f.box.h), "centrée (marges égales)");
    }
  }
  assert.equal(miniWidth(load("finale-01"), 52, 48, 380), 92);
  assert.equal(miniWidth(load("essai-station-02"), 52, 48, 380), 92);
});

test("mini-carte : carte -> monde et monde -> carte sont inverses dans la zone ; hors de la zone, le point est ramené au bord", () => {
  for (const id of LEVELS) {
    const lv = load(id), R = miniRegion(lv);
    for (const [w, h] of FRAMES) {
      const f = miniFrame(lv, w, h);
      for (const [u, v] of [[0, 0], [1, 1], [0.3, 0.7], [0.5, 0.5]]) {
        const wx = R.x + u * R.w, wy = R.y + v * R.h, p = worldToMap(f, wx, wy), q = mapToWorld(f, p.x, p.y);
        assert.ok(near(q.x, wx, 1e-6) && near(q.y, wy, 1e-6), `${id} ${w}×${h} (${u}, ${v})`);
        assert.ok(p.x >= f.box.x - 1e-6 && p.x <= f.box.x + f.box.w + 1e-6 && p.y >= f.box.y - 1e-6 && p.y <= f.box.y + f.box.h + 1e-6);
      }
      assert.deepEqual(mapToWorld(f, -50, -50), { x: R.x, y: R.y }, "marge en haut à gauche : coin de la zone");
      assert.deepEqual(mapToWorld(f, w + 50, h + 50), { x: R.x + R.w, y: R.y + R.h });
    }
  }
});

test("mini-carte : le DESSIN et le TOUCHER utilisent la même conversion (robot, imprimantes, cadre de la vue)", () => {
  for (const id of LEVELS) {
    const lv = load(id), s = createGame(lv), r = createRenderer(mockCtx(), { createCanvas });
    r.draw(s, lv, 0);
    for (const [w, h] of FRAMES) {
      const g = mockCtx(), f = miniFrame(lv, w, h);
      r.drawMiniMap(g, w, h, s, lv);
      // robot : disque plein à son centre
      const rc = { x: (s.robot.x + s.robot.w / 2) / 16, y: (s.robot.y + s.robot.h / 2) / 16 }, p = worldToMap(f, rc.x, rc.y);
      assert.ok((g.__log.args.arc || []).some((a) => near(a[0], p.x, 1e-6) && near(a[1], p.y, 1e-6) && a[2] === 2.6), `${id} ${w}×${h} : robot dessiné en worldToMap`);
      const back = r.minimapToWorld(lv, p.x, p.y, w, h);
      assert.ok(near(back.x, rc.x, 1e-6) && near(back.y, rc.y, 1e-6), "toucher le robot sur la carte = son centre dans le monde");
      // cadre de la vue actuelle : rectangle blanc à (caméra) dans la même géométrie
      const c = r.getCamera(), o = worldToMap(f, c.x, c.y);
      assert.ok((g.__log.args.strokeRect || []).some((a) => near(a[0], o.x, 1e-6) && near(a[1], o.y, 1e-6)), `${id} ${w}×${h} : cadre de la vue`);
      // fond et contour : la zone (box), pas le cadre entier
      assert.ok((g.__log.args.arcTo || g.__log.args.roundRect || g.__log.args.moveTo || []).length > 0);
    }
  }
});

// ===================== CAMÉRA =====================
test("caméra : centrer sur un point = vue libre, zoom inchangé, limitée au niveau (sans vue) ou à la vue fixe", () => {
  const world = { w: 1280, h: 720 };
  for (const z of [1, 2, 3, 4]) {
    const cam = createCamera(z), v = viewSize(z, cam.viewH);
    centerCameraOn(cam, -500, -500, world);
    assert.equal(cam.free, true); assert.equal(cam.zoom, z);
    assert.ok(cam.x >= Math.min(0, (world.w - v.w) / 2) - 1e-9 && cam.y >= Math.min(0, (world.h - v.h) / 2) - 1e-9, `×${z} : pas avant le bord`);
    centerCameraOn(cam, 9999, 9999, world);
    assert.ok(cam.x + v.w <= Math.max(world.w, v.w) + 1e-9 && cam.y + v.h <= Math.max(world.h, v.h) + 1e-9, `×${z} : pas après le bord`);
    centerCameraOn(cam, 640, 360, world);
    if (z >= 2) assert.ok(near(cam.x + v.w / 2, 640) && near(cam.y + v.h / 2, 360), `×${z} : centrée sur le point`);
  }
  const view = { x: 0, y: 360, w: 640, h: 360 };
  for (const step of [0, 1, 2]) {
    const cam = createCamera(2);
    setCameraView(cam, view, step);
    const z = cam.zoom, v = viewSize(z, cam.viewH);
    for (const [x, y] of [[-999, -999], [9999, 9999], [0, 0], [320, 540]]) {
      centerCameraOn(cam, x, y, world);
      assert.equal(cam.zoom, z, "zoom inchangé");
      if (v.w <= view.w) assert.ok(cam.x >= view.x - 1e-9 && cam.x + v.w <= view.x + view.w + 1e-9, `vue fixe ×${z} : x dans la vue`);
      if (v.h <= view.h) assert.ok(cam.y >= view.y - 1e-9 && cam.y + v.h <= view.y + view.h + 1e-9, `vue fixe ×${z} : y dans la vue`);
    }
  }
});

// ===================== APPLICATION =====================
class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c), add: (c) => this._cls.add(c), remove: (c) => this._cls.delete(c) }; this.width = 0; this.height = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
}
function makeApp(id) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (k) => els[k], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: 915, innerHeight: 412, devicePixelRatio: 2, document: doc, location: { search: "" }, navigator: { maxTouchPoints: 5 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const app = createApp({ window: win, document: doc }, { [id]: raw(id) }, { order: [id], storage: null });
  app.start();
  const m = app.bar.buttons.mini, W = 92, H = 52;                     // faux DOM : la barre retombe sur le cadre 92 × 52
  const at = (phase, x, y, id2 = 7) => m.dispatchEvent(ev(phase === "begin" ? "pointerdown" : phase === "move" ? "pointermove" : "pointerup", { pointerId: id2, clientX: x, clientY: y }));
  return { app, win, W, H, at, frames: (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } } };
}
const camCenter = (a) => { const c = a.app.getCamera(), v = viewSize(c.zoom); return { x: c.x + v.w / 2, y: c.y + v.h / 2 }; };

test("app : toucher la mini-carte centre la vue sur ce point (vue libre, zoom inchangé) ; glisser la déplace ; lâcher = comme un glissement du plateau", () => {
  const a = makeApp("finale-01");
  a.frames(30);
  const z0 = a.app.getCamera().zoom, f = miniFrame(a.app.getLevel(), a.W, a.H);
  const p = worldToMap(f, 700, 400);
  a.at("begin", p.x, p.y);
  let c = camCenter(a);
  assert.equal(a.app.getCamera().free, true);
  assert.ok(near(c.x, 700, 1e-6) && near(c.y, 400, 1e-6), `centrée sur (700, 400) : ${c.x}, ${c.y}`);
  const q = worldToMap(f, 900, 300);
  a.at("move", q.x, q.y);
  c = camCenter(a);
  assert.ok(near(c.x, 900, 1e-6) && near(c.y, 300, 1e-6), "suit le doigt");
  a.frames(5);
  assert.equal(a.app.getCamera().zoom, z0, "zoom inchangé");
  assert.ok(near(camCenter(a).x, 900, 1e-6), "doigt posé : la vue ne revient pas au robot");
  a.at("end");
  a.frames(30);
  assert.equal(a.app.getCamera().free, true, "juste après : toujours libre");
  a.frames(60 * 4);
  assert.equal(a.app.getCamera().free, false, "puis retour au robot, comme après un glissement du plateau");
});

test("app : vue fixe (essai-station-02) au zoom ×3 et ×4 : glisser sur la mini-carte jusqu'aux coins garde la vue dans le cadre du niveau", () => {
  for (const clicks of [1, 2]) {
    const a = makeApp("essai-station-02");
    a.frames(20);
    for (let k = 0; k < clicks; k++) { a.app.bar.buttons.zoom.dispatchEvent(ev("pointerdown", { pointerId: 9 })); a.frames(150); }
    const c0 = a.app.getCamera(), view = a.app.getLevel().view, v = viewSize(c0.zoom);
    assert.ok(near(c0.zoom, clicks === 1 ? 3 : 4, 1e-3), `zoom ×${c0.zoom}`);
    a.at("begin", 0, 0);
    for (const [x, y] of [[0, 0], [a.W, 0], [a.W, a.H], [0, a.H], [-40, 90], [200, -10]]) {
      a.at("move", x, y);
      const c = a.app.getCamera();
      assert.ok(c.x >= view.x - 1e-6 && c.x + v.w <= view.x + view.w + 1e-6 && c.y >= view.y - 1e-6 && c.y + v.h <= view.y + view.h + 1e-6, `×${c.zoom} (${x}, ${y}) : dans la vue`);
      assert.equal(c.zoom, c0.zoom);
    }
    a.at("move", a.W, a.H);
    const c = a.app.getCamera();
    assert.ok(near(c.x + v.w, view.x + view.w, 1e-6) && near(c.y + v.h, view.y + view.h, 1e-6), "coin bas-droit atteint");
    a.at("end");
  }
});

test("app : toucher et glisser sur la mini-carte n'ont AUCUN effet sur la partie (robots, imprimantes, stations, choix de corps)", () => {
  for (const id of ["finale-01", "trio-01", "essai-station-02", "essai-station-04"]) {
    const play = (withMap) => {
      const a = makeApp(id);
      a.frames(20);
      for (let k = 0; k < 6; k++) {
        if (withMap) { a.at("begin", 10 + 12 * k, 40); a.at("move", 80 - 10 * k, 8 + 6 * k); a.at("move", 46, 26); a.at("end"); }
        a.frames(15);
      }
      return { hash: hashState(a.app.getState()), bubble: a.app.bubble.isOpen(), st: a.app.getState() };
    };
    const base = play(false), touched = play(true);
    assert.equal(touched.hash, base.hash, `${id} : même état de partie, avec ou sans la mini-carte`);
    assert.equal(touched.bubble, false, `${id} : aucune bulle`);
    if (touched.st.stations) assert.ok(touched.st.stations.every((x) => !x.print), `${id} : aucune impression`);
  }
});

test("app : la mini-carte ne choisit plus d'imprimante, même sur le marqueur d'une imprimante débloquée", () => {
  const a = makeApp("trio-01");
  a.frames(20);
  const st = a.app.getState(), lv = a.app.getLevel();
  st.checkpoints[0].reached = true; st.checkpoints[1].reached = true;
  const f = miniFrame(lv, a.W, a.H);
  for (const i of [1, 2, 0, 2]) {
    const sp = lv.printers[i].spawn, p = worldToMap(f, sp.x / 16 + 12, sp.y / 16 + 40);
    a.at("begin", p.x, p.y); a.at("end"); a.frames(3);
    assert.equal(a.app.getState().printer, 0, `marqueur ${i + 1} : imprimante inchangée`);
  }
});
