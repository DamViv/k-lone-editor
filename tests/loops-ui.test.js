// BOUCLES REC / REPLAY : entrée et interface (docs/ETUDE-BOUCLES.md §4, §8, §10). Le niveau d'essai est construit EN MÉMOIRE ici
// (même géométrie que l'étude) : ces tests ne dépendent pas du fichier de niveau.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, squadOrder } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { createRenderer } from "../src/render/renderer.js";
import { drawIcon } from "../src/render/icons.js";
import { loopMark, loopEnds, weightPlate, sleepZ, MARK } from "../src/render/marker.js";
import { cloneState } from "../src/core/state.js";
import { createInput, KEY_ACTIONS, keyHint } from "../src/platform/input.js";
import { createApp } from "../src/platform/app.js";

const raw = (n) => JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8"));
const ev = (type, props = {}) => Object.assign(new Event(type), props);
function mockCtx() {
  const log = { args: {} }, target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });

/** Niveau de l'étude (§7), en mémoire : deux portes au-dessus du vide, plaques A et B, boucles autorisées. */
const LOOP_JSON = {
  id: "boucle-ui", name: "Boucle", width: 640, seed: 1, view: { x: 0, y: 360, w: 640, h: 360 }, team: { mode: "FREE", bodies: ["RUNNER"] },
  squad: [{ chassis: "RUNNER", x: 68, y: 600 }], loops: {}, maxCarcasses: 3, entry: { x: 240, y: 600 }, exit: { x: 560, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 0, w: 20, h: 720 }, { x: 620, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 600, h: 380 }, { x: 20, y: 640, w: 300, h: 80 }, { x: 440, y: 640, w: 180, h: 80 }],
  traps: [{ id: "D1", type: "DOOR", rect: { x: 300, y: 380, w: 20, h: 260 }, params: {} }, { id: "D2", type: "DOOR", rect: { x: 420, y: 380, w: 20, h: 260 }, params: {} }],
  triggers: [], plates: [{ id: "A", rect: { x: 60, y: 634, w: 40, h: 6 }, links: [{ id: "D1", mode: "HOLD" }] }, { id: "B", rect: { x: 170, y: 634, w: 40, h: 6 }, links: [{ id: "D2", mode: "HOLD" }] }],
  checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
};

test("clavier : B = REC ; l'aide du clavier l'annonce seulement dans un niveau à boucles", () => {
  assert.equal(KEY_ACTIONS.KeyB, "rec");
  const win = new EventTarget(), inp = createInput(win);
  win.dispatchEvent(ev("keydown", { code: "KeyB" }));
  assert.equal(inp.mask() & INPUT.REC, INPUT.REC);
  win.dispatchEvent(ev("keyup", { code: "KeyB" }));
  assert.equal(inp.mask() & INPUT.REC, 0);
  assert.match(keyHint(buildLevel(LOOP_JSON)), /B = enregistrer/);
  for (const id of ["trio-01", "essai-duo-01", "essai-station-02"]) assert.doesNotMatch(keyHint(buildLevel(raw(id))), /B = /, id);
});

test("icône REC : un DISQUE ; pendant l'enregistrement un CARRÉ dans un anneau rempli de la part écoulée (formes, sans clignotement)", () => {
  const g = mockCtx(); drawIcon(g, "rec", 100);
  assert.equal(g.__log.args.arc.length, 1); assert.ok(g.__log.args.fill); assert.ok(!g.__log.args.fillRect, "pas de carré");
  for (const q of [0.25, 0.5, 1]) {
    const h = mockCtx(); drawIcon(h, "recStop", 100, q);
    assert.equal(h.__log.args.fillRect.length, 1, "un carré");
    const arcs = h.__log.args.arc;
    assert.equal(arcs.length, 2, "anneau vide + part écoulée");
    const [, , , a0, a1] = arcs[1];
    assert.ok(Math.abs((a1 - a0) - q * 2 * Math.PI) < 1e-9, `anneau rempli à ${q}`);
  }
  const z = mockCtx(); drawIcon(z, "recStop", 100, 0); assert.equal(z.__log.args.arc.length, 1, "à 0 : anneau vide seulement");
});

test("robot rejoué : flèche en boucle FIXE au-dessus de la tête (ne cache pas les carrés de poids) ; deux bornes aux bouts du trajet", () => {
  const lv = buildLevel(LOOP_JSON), s = createGame(lv, []);
  for (const m of [INPUT.SWAP, 0, INPUT.REC, ...Array(34).fill(INPUT.RIGHT), INPUT.REC, 0]) stepGame(s, lv, m, []);
  const X = s.others.find((o) => o.id === -1);
  assert.ok(X.loop);
  const m = loopMark(X), wp = weightPlate(X);
  assert.ok(m.box.y + m.box.h <= X.y / 16, "au-dessus de la tête");
  assert.ok(!(m.box.x < wp.plate.x + wp.plate.w && wp.plate.x < m.box.x + m.box.w && m.box.y < wp.plate.y + wp.plate.h && wp.plate.y < m.box.y + m.box.h), "ne cache pas la plaque de poids");
  const ends = loopEnds(X);
  assert.equal(ends.length, 2);
  assert.deepEqual(ends.map((e) => [e.x, e.y]), [[(X.loop.p[0] + X.w / 2) / 16, 640], [(X.loop.p[X.loop.p.length - 2] + X.w / 2) / 16, 640]], "au sol, aux deux bouts");
  assert.deepEqual(loopEnds({ ...X, loop: undefined }), [], "robot non rejoué : pas de bornes");
  // dessin : l'arc de la flèche et les bornes sont tracés ; la flèche est la MÊME à deux instants (aucune animation)
  const draw = (now) => { const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas }); r.draw(s, lv, now); return ctx.__log.args; };
  const a = draw(0), b = draw(777);
  const isMark = (c) => Math.abs(c[0] - m.cx) < 1e-6 && Math.abs(c[1] - m.cy) < 1e-6 && Math.abs(c[2] - m.r) < 1e-6;
  assert.ok(a.arc.some(isMark), "flèche en boucle dessinée");
  assert.deepEqual(a.arc.filter(isMark), b.arc.filter(isMark), "fixe : identique à deux instants");
  for (const e of ends) assert.ok(a.arc.some((c) => Math.abs(c[0] - e.x) < 1e-6 && Math.abs(c[1] - (e.y - 9)) < 1e-6), "tête de borne");
  // pas de « Zzz » au-dessus d'un robot rejoué, à aucun instant de leur animation
  const zs = sleepZ(s, X, 1, lv);
  assert.ok(zs, "sa tête est libre : un robot en veille aurait des « Zzz » ici");
  for (const now of [0, 250, 500, 777, 1000, 1500]) {
    const moves = draw(now).moveTo || [];
    for (const z of zs) assert.ok(!moves.some(([x, y]) => Math.abs(x - z[0][0]) < 1e-6 && y <= z[0][1] + 1e-6 && y >= z[0][1] - MARK.zRise - 1e-6), `aucun z à ${now} ms`);
  }
  // néon allumé, yeux OUVERTS : le même robot NON rejoué (en veille) a des paupières fermées en plus
  const lids = (st) => { const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas }); r.draw(st, lv, 0); return (ctx.__log.args.quadraticCurveTo || []).length; };
  const asleep = cloneState(s); delete asleep.others.find((o) => o.id === -1).loop;
  assert.ok(lids(s) < lids(asleep), "yeux ouverts quand il est rejoué");
});

// ===================== APPLICATION =====================
class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c), add: (c) => this._cls.add(c), remove: (c) => this._cls.delete(c) }; this.width = 0; this.height = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
}
function makeApp(levels, id) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (k) => els[k], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: 915, innerHeight: 412, devicePixelRatio: 2, document: doc, location: { search: "" }, navigator: { maxTouchPoints: 5 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const app = createApp({ window: win, document: doc }, levels, { order: [id], storage: null });
  app.start();
  const tapRec = () => { const g = app.controls.groups.rec; g.dispatchEvent(ev("pointerdown", { pointerId: 3, clientX: 0, clientY: 0 })); g.dispatchEvent(ev("pointerup", { pointerId: 3, clientX: 0, clientY: 0 })); };
  const key = (code, down) => win.dispatchEvent(ev(down ? "keydown" : "keyup", { code }));
  return { app, win, tapRec, key, frames: (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } } };
}

test("app : REC visible seulement dans un niveau à boucles ; toucher REC enregistre (carré + anneau qui se remplit), toucher encore lance la boucle", () => {
  const plain = makeApp({ "trio-01": raw("trio-01") }, "trio-01"); plain.frames(5);
  assert.equal(plain.app.controls.isRecVisible(), false, "trio-01 : pas de REC");
  const a = makeApp({ "boucle-ui": LOOP_JSON }, "boucle-ui");
  a.frames(5);
  assert.equal(a.app.controls.isRecVisible(), true, "niveau à boucles : REC visible");
  assert.equal(a.app.controls.recStep(), -1, "disque au repos");
  a.key("KeyE", true); a.frames(2); a.key("KeyE", false); a.frames(2);         // on prend X (sur la plaque A)
  assert.equal(a.app.getState().robot.id, -1);
  a.tapRec(); a.frames(2);
  assert.ok(a.app.getState().rec, "enregistrement en cours");
  a.key("KeyD", true); a.frames(40); a.key("KeyD", false);
  const step = a.app.controls.recStep();
  assert.ok(step > 0 && step < 60, `anneau partiellement rempli (${step}/60)`);
  a.tapRec(); a.frames(2);
  const s = a.app.getState();
  assert.equal(s.rec, undefined); assert.equal(a.app.controls.recStep(), -1, "retour au disque");
  assert.ok(s.others.find((o) => o.id === -1).loop, "X est rejoué");
  assert.equal(s.robot.id, 1, "la main passe au robot imprimé");
});

test("app : en pause (menu), la boucle est figée ; la colonne garde le robot rejoué", () => {
  const a = makeApp({ "boucle-ui": LOOP_JSON }, "boucle-ui");
  a.frames(5);
  a.key("KeyE", true); a.frames(2); a.key("KeyE", false);
  a.key("KeyB", true); a.frames(2); a.key("KeyB", false);
  a.key("KeyD", true); a.frames(40); a.key("KeyD", false);
  a.key("KeyB", true); a.frames(2); a.key("KeyB", false); a.frames(20);
  const X = () => a.app.getState().others.find((o) => o.id === -1);
  assert.ok(X().loop, "boucle lancée au clavier (B)");
  a.key("Escape", true); a.key("Escape", false);
  assert.equal(a.app.isMenuOpen(), true);
  const x0 = X().x, t0 = a.app.getState().tick;
  a.frames(60);
  assert.equal(X().x, x0, "menu ouvert : immobile");
  assert.equal(a.app.getState().tick, t0, "aucun tick");
  assert.equal(a.app.controls.isRecVisible(), false, "REC caché sous le menu");
  a.key("Escape", true); a.key("Escape", false); a.frames(60);
  assert.notEqual(X().x, x0, "menu fermé : la boucle reprend");
  assert.deepEqual(squadOrder(a.app.getState()).map((r) => r.id), [1, -1], "la colonne (ordre stable) garde le robot rejoué");
});
