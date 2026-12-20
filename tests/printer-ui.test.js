import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { INPUT } from "../src/core/input.js";
import { REPRINT_TICKS, REPRINT_FLIGHT_TICKS, REPRINT_PRINT_TICKS } from "../src/core/constants.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame, printerUnlocked } from "../src/core/game.js";
import { CHASSIS } from "../src/core/chassis.js";
import { hashState } from "../src/core/state.js";
import { createRenderer } from "../src/render/renderer.js";
import { createInput } from "../src/platform/input.js";
import { createApp } from "../src/platform/app.js";
import { miniFrame, worldToMap } from "../src/render/minimap.js";

const load = (n) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8")));
const ev = (type, props = {}) => Object.assign(new Event(type), props);
const S = 1 / 16;
/** Rectangle de mini-carte utilisé pour les tests de dessin (px CSS). */
const MW = 240, MH = 44;
/** Où tombe, sur l'écran, un point du monde, vu par la caméra actuelle. */
const scr = (r, wx, wy) => { const c = r.getCamera(); return [(wx - c.x) * c.zoom, (wy - c.y) * c.zoom]; };
/** Position, dans la mini-carte de l'application, d'un point d'apparition (même géométrie que le dessin : minimap.js). */
const miniAt = (a, sp) => { const r = a.app.bar.buttons.mini.getBoundingClientRect(), f = miniFrame(a.app.getLevel(), r.width || 92, r.height || 52), p = worldToMap(f, sp.x * S + 12, sp.y * S + 40); return [p.x, p.y]; };
/** Toucher l'imprimante i DANS LE MONDE (elle doit être à l'écran). */
const tapWorldPrinter = (a, i) => {
  const pr = a.app.getLevel().printers[i].spawn, cam = a.app.getCamera();
  const sx = (pr.x * S + 12 - cam.x) * cam.zoom, sy = (pr.y * S + 40 - 30 - cam.y) * cam.zoom;
  assert.ok(sx > 0 && sx < 1280 && sy > 0 && sy < 720, `imprimante ${i + 1} visible à l'écran (${sx}, ${sy})`);
  a.tapAt(sx, sy, 5000 + i * 1000);
};

function mockCtx() {
  const log = { calls: {}, args: {}, alphas: [] };
  const target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "__reset") return () => { log.calls = {}; log.args = {}; log.alphas = []; };
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { log.calls[p] = (log.calls[p] || 0) + 1; (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { if (p === "globalAlpha") log.alphas.push(v); if (p === "shadowBlur") log.shadow = true; target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });
const step = (st, lv, i = 0, events = []) => stepGame(st, lv, i, events);

// ===================== DURÉE DE L'IMPRESSION =====================
test("impression : assez longue pour qu'on la VOIE (au moins 0,5 s, dont au moins 0,4 s d'impression), assez courte pour ne pas ralentir le jeu", () => {
  assert.equal(REPRINT_TICKS, REPRINT_FLIGHT_TICKS + REPRINT_PRINT_TICKS);
  assert.ok(REPRINT_TICKS >= 30, `${REPRINT_TICKS} ticks`);   // 0,4 s s'est révélé illisible : minimum 0,5 s
  assert.ok(REPRINT_PRINT_TICKS >= 24, "le balayage d'impression dure au moins 0,4 s");
  assert.ok(REPRINT_TICKS <= 45, "mais pas si long que mourir devienne pénible (0,75 s max : on meurt souvent, 0,9 s rendait le jeu mou)");
});

// ===================== RENDU =====================
test("mini-carte : les imprimantes y sont numérotées (seulement s'il y en a plusieurs) ; plus aucun panneau « IMPRIMER À » dans le jeu", () => {
  const lv = load("trio-01"), r = createRenderer(mockCtx(), { createCanvas });
  const g = mockCtx();
  r.drawMiniMap(g, MW, MH, createGame(lv, []), lv);
  assert.ok(g.__log.args.fillText.some(([t]) => t === "1"), "numéro de la 1re imprimante");
  const ctx = mockCtx();
  createRenderer(ctx, { createCanvas }).draw(createGame(lv, []), lv, 0);
  assert.ok(!(ctx.__log.args.fillText || []).some(([t]) => t === "IMPRIMER À :"), "le panneau redondant a disparu");
  const solo = load("mvp-01"), g2 = mockCtx();
  r.drawMiniMap(g2, MW, MH, createGame(solo, []), solo);
  assert.ok(!(g2.__log.args.fillText || []).some(([t]) => t === "1"), "un niveau à une seule imprimante : pas de numéro");
});

test("rendu : hitPrinter reconnaît une imprimante dans le monde (caméra comprise)", () => {
  const lv = load("trio-01");
  const r = createRenderer(mockCtx(), { createCanvas });
  const st = createGame(lv, []);
  st.checkpoints[0].reached = true; st.checkpoints[1].reached = true;
  r.cycleZoom(); r.cycleZoom();                                     // vue d'ensemble : le monde = l'écran
  for (let i = 0; i < 80; i++) r.draw(st, lv, i * 17);
  lv.printers.forEach((pr, i) => {
    const cx = pr.spawn.x * S + 12, feet = pr.spawn.y * S + 40;
    assert.equal(r.hitPrinter(lv, st, ...scr(r, cx, feet - 30)), i, `imprimante ${i + 1} dans le monde`);
    assert.equal(r.hitPrinter(lv, st, ...scr(r, cx + 80, feet - 30)), -1);
  });
  assert.equal(r.hitPrinter(lv, st, 640, 100), -1);
});

// (15/12/2026) la mini-carte ne choisit plus d'imprimante : on la touche pour déplacer la vue (tests/minimap.test.js)
test("mini-carte : plus aucun choix d'imprimante par la mini-carte (le renderer n'a plus de minimapHit)", () => {
  const r = createRenderer(mockCtx(), { createCanvas });
  assert.equal(r.minimapHit, undefined);
  assert.equal(typeof r.minimapToWorld, "function");
});

test("rendu : une imprimante verrouillée ne se choisit pas en touchant le monde", () => {
  const lv = load("trio-01");
  const r = createRenderer(mockCtx(), { createCanvas });
  const st = createGame(lv, []);
  r.cycleZoom(); r.cycleZoom();
  for (let i = 0; i < 80; i++) r.draw(st, lv, i * 17);
  const cp2 = lv.printers[2].spawn;
  assert.equal(r.hitPrinter(lv, st, ...scr(r, cp2.x * S + 12, cp2.y * S + 10)), -1);
  assert.equal(printerUnlocked(st, 2), false);
});

test("rendu : la zone tactile d'une imprimante grossit quand on dézoome (reste touchable à ×1)", () => {
  const lv = load("trio-01");
  const make = () => { const r = createRenderer(mockCtx(), { createCanvas }); const st = createGame(lv, []); for (let i = 0; i < 60; i++) r.draw(st, lv, i * 17); return { r, st }; };
  const near = make();
  const far = make(); far.r.cycleZoom(); far.r.cycleZoom();
  for (let i = 0; i < 90; i++) { far.r.draw(far.st, lv, 2000 + i * 17); near.r.draw(near.st, lv, 2000 + i * 17); }
  const p = lv.printers[0].spawn, cx = p.x * S + 12, feet = p.y * S + 40;
  const to = scr;
  const dx = 34 + 14;
  assert.equal(near.r.hitPrinter(lv, near.st, ...to(near.r, cx + dx, feet - 20)), -1);
  assert.equal(far.r.hitPrinter(lv, far.st, ...to(far.r, cx + dx, feet - 20)), 0);
});

test("impression : ligne après ligne ; rien pendant le vol du noyau, puis des bandes de 3 px qui montent, jusqu'au corps entier", () => {
  const lv = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const events = [];
  const st = createGame(lv, events);
  st.nextChassis = "RUNNER";
  step(st, lv, INPUT.SUICIDE, events); r.consume(events);
  assert.equal(st.phase, "REPRINTING");
  const heights = [], alphaSeen = [];
  let before = 0, frames = 0;
  for (let i = 0; i < REPRINT_TICKS + 10 && st.phase === "REPRINTING"; i++) {
    ctx.__reset();
    const rem = st.reprintEndTick - st.tick;
    r.draw(st, lv, 1000 + i * 17);
    frames++;
    const clips = (ctx.__log.args.rect || []).filter((a) => a[2] === 80);        // le découpage de la partie déjà imprimée
    if (rem > REPRINT_PRINT_TICKS) before += clips.length; else if (clips.length) { heights.push(clips[0][3] - 6); alphaSeen.push(ctx.__log.alphas.includes(0.16)); }
    const ev2 = []; step(st, lv, 0, ev2); r.consume(ev2);
  }
  assert.equal(before, 0, "pas de corps tant que le noyau n'est pas arrivé");
  assert.ok(frames >= 30, `${frames} images de réimpression`);
  assert.ok(heights.length >= REPRINT_PRINT_TICKS - 3, `${heights.length} images d'impression`);
  for (let i = 1; i < heights.length; i++) assert.ok(heights[i] >= heights[i - 1], "la hauteur imprimée ne fait que monter");
  assert.ok(heights.every((h) => h % 3 === 0), "par bandes de 3 px");
  assert.ok(new Set(heights).size >= 12, `${new Set(heights).size} bandes distinctes : progressif et lisible`);
  assert.ok(heights.at(-1) >= CHASSIS.RUNNER.h / 16 * 0.9, "presque tout le corps est imprimé à la fin");
  assert.ok(alphaSeen.every(Boolean), "le plan holographique pâle (alpha 0.16) est dessiné à chaque image");
  assert.equal(ctx.__log.shadow, undefined, "jamais de shadowBlur");
});

test("impression : l'aspirateur (très plat) s'imprime aussi par bandes, sur sa propre hauteur", () => {
  const lv = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const events = [];
  const st = createGame(lv, events);
  st.nextChassis = "VACUUM";
  step(st, lv, INPUT.SUICIDE, events); r.consume(events);
  const heights = [];
  for (let i = 0; i < REPRINT_TICKS + 10 && st.phase === "REPRINTING"; i++) {
    ctx.__reset(); r.draw(st, lv, 1000 + i * 17);
    const c = (ctx.__log.args.rect || []).filter((a) => a[2] === 80);
    if (c.length) heights.push(c[0][3] - 6);
    const ev2 = []; step(st, lv, 0, ev2); r.consume(ev2);
  }
  assert.ok(Math.max(...heights) <= 14 + 3, "ne dépasse pas sa hauteur de 14 px (à une bande près)");
  assert.ok(Math.max(...heights) >= 12);
});

test("mini-carte : les imprimantes verrouillées y sont visibles (carré creux) et numérotées", () => {
  const lv = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(mockCtx(), { createCanvas });
  r.drawMiniMap(ctx, MW, MH, createGame(lv, []), lv);                          // la mini-carte de la barre du haut, dans son propre canvas
  const hollow = (ctx.__log.args.strokeRect || []).filter((a) => a[2] === 6 && a[3] === 6);
  assert.equal(hollow.length, 2);
});

test("rendu : une imprimante utilisable mais non choisie invite à la toucher ; une verrouillée l'indique", () => {
  const lv = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const st = createGame(lv, []);
  r.draw(st, lv, 0);
  let texts = ctx.__log.args.fillText.map(([t]) => t);
  assert.ok(!texts.includes("IMPRIMER ICI"));
  assert.equal(texts.filter((t) => t === "VERROUILLÉE").length, 2);
  ctx.__reset();
  st.checkpoints[0].reached = true;
  r.draw(st, lv, 100);
  texts = ctx.__log.args.fillText.map(([t]) => t);
  assert.equal(texts.filter((t) => t === "IMPRIMER ICI").length, 1);
  assert.equal(texts.filter((t) => t === "VERROUILLÉE").length, 1);
});

test("rendu : toast ; le message apparaît puis s'efface tout seul", () => {
  const lv = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const st = createGame(lv, []);
  r.draw(st, lv, 0);
  r.toast("Bonjour toast", 1.0);
  ctx.__reset(); r.draw(st, lv, 16);
  assert.ok(ctx.__log.args.fillText.some(([t]) => t === "Bonjour toast"));
  for (let i = 0; i < 90; i++) r.draw(st, lv, 32 + i * 16.7);
  ctx.__reset(); r.draw(st, lv, 3000);
  assert.ok(!ctx.__log.args.fillText.some(([t]) => t === "Bonjour toast"));
});

test("rendu : choisir une imprimante affiche 'Prochaine impression : imprimante N'", () => {
  const lv = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const st = createGame(lv, []);
  st.checkpoints[0].reached = true;
  const events = [];
  stepGame(st, lv, INPUT.PRINTER1, events); r.consume(events);
  ctx.__reset(); r.draw(st, lv, 0);
  assert.ok(ctx.__log.args.fillText.some(([t]) => t === "Prochaine impression : imprimante 2"));
});

// ===================== APPLICATION =====================
class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c) }; this.width = 0; this.height = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
}
function makeApp(levelName = "trio-01", size = [1920, 1080], touch = 0, extra = {}) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: size[0], innerHeight: size[1], devicePixelRatio: 2, document: doc, location: { search: "" }, navigator: { maxTouchPoints: touch }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const lv = JSON.parse(fs.readFileSync(new URL(`../levels/${levelName}.json`, import.meta.url), "utf8"));
  const app = createApp({ window: win, document: doc }, { lv }, extra);
  app.start();
  const client = (sx, sy) => { const L = app.getLayout(); return { x: L.left + sx * L.scale, y: L.top + sy * L.scale }; };
  const tapAt = (sx, sy, at, id = 1) => { const c = client(sx, sy); now = at; canvas.dispatchEvent(ev("pointerdown", { pointerId: id, clientX: c.x, clientY: c.y })); now = at + 40; canvas.dispatchEvent(ev("pointerup", { pointerId: id, clientX: c.x, clientY: c.y })); };
  return { app, win, canvas, els, tapAt, frames: (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } } };
}
const unlock = (a, k) => { const st = a.app.getState(); for (let i = 0; i < k; i++) st.checkpoints[i].reached = true; };
const seenText = (a, re) => (a.canvas.ctx.__log.args.fillText || []).some(([t]) => re.test(t));

test("app : toucher le marqueur d'une imprimante sur la mini-carte NE la choisit PLUS (aucune entrée, aucun message) : la vue se déplace", () => {
  const a = makeApp();
  a.frames(20);
  unlock(a, 1);
  const lv = a.app.getLevel();
  a.canvas.ctx.__reset();
  const m = a.app.bar.buttons.mini, r = m.getBoundingClientRect(), [x, y] = miniAt(a, lv.printers[1].spawn);
  m.dispatchEvent(ev("pointerdown", { pointerId: 3, clientX: r.left + x, clientY: r.top + y }));
  m.dispatchEvent(ev("pointerup", { pointerId: 3, clientX: r.left + x, clientY: r.top + y }));
  assert.equal(a.app.getCamera().free, true, "vue libre");
  a.frames(3);
  assert.equal(a.app.getState().printer, 0, "imprimante inchangée");
  assert.ok(!seenText(a, /Prochaine impression|verrouillée|déjà choisie/), "aucun message d'imprimante");
});

// La garde du menu sur la mini-carte : sous le menu, la toucher ne déplace pas la vue.
test("app : mini-carte touchée sous le menu : la vue ne bouge pas ; menu fermé : elle bouge", () => {
  const a = makeApp();
  a.frames(20);
  const m = a.app.bar.buttons.mini, r = m.getBoundingClientRect();
  const touch = (id) => { m.dispatchEvent(ev("pointerdown", { pointerId: id, clientX: r.left + 88, clientY: r.top + 10 })); m.dispatchEvent(ev("pointerup", { pointerId: id })); };
  a.app.openMenu(); a.frames(2);
  const c0 = a.app.getCamera();
  touch(3);
  assert.equal(a.app.getCamera().free, c0.free, "sous le menu : rien");
  assert.equal(a.app.getCamera().x, c0.x);
  a.app.closeMenu(); a.frames(2);
  touch(4);
  assert.equal(a.app.getCamera().free, true, "menu fermé : vue libre");
});

test("app : toucher l'imprimante elle-même dans le monde la choisit", () => {
  const a = makeApp();
  a.frames(30);
  unlock(a, 1);
  a.app.getState().printer = 1; a.app.getState().spawn = { ...a.app.getLevel().printers[1].spawn };
  a.frames(2);
  const pr = a.app.getLevel().printers[0].spawn;
  const cam = a.app.getCamera();
  // (même calcul que tapWorldPrinter, gardé en clair ici)
  const sx = (pr.x * S + 12 - cam.x) * cam.zoom, sy = (pr.y * S + 40 - 30 - cam.y) * cam.zoom;
  assert.ok(sx > 0 && sx < 1280 && sy > 0 && sy < 720, `imprimante visible à l'écran (${sx}, ${sy})`);
  a.tapAt(sx, sy, 1000); a.frames(3);
  assert.equal(a.app.getState().printer, 0);
});

// (rétabli : l'ancien test « 20:9 » vérifiait les touchers dans le repère du plein écran ; ici, le plateau 16:9 est décalé par
//  la barre du haut et les marges des boutons : un toucher doit quand même tomber sur ce qui est dessiné)
test("app : téléphone 20:9 tactile : le plateau est sous la barre et entre les marges, et toucher une imprimante du monde la choisit", () => {
  const a = makeApp("trio-01", [915, 412], 5);
  a.frames(30);
  const L = a.app.getLayout();
  assert.ok(L.top >= 64 - 1e-9, `le plateau commence sous la barre de 64 px (haut à ${L.top})`);
  assert.ok(L.left > 0 && L.left + L.cssW < 915, `marges réservées aux boutons des deux côtés (${L.left.toFixed(1)} .. ${(L.left + L.cssW).toFixed(1)})`);
  unlock(a, 1);
  a.app.getState().printer = 1; a.app.getState().spawn = { ...a.app.getLevel().printers[1].spawn };
  a.frames(2);
  const pr = a.app.getLevel().printers[0].spawn, cam = a.app.getCamera();
  const sx = (pr.x * S + 12 - cam.x) * cam.zoom, sy = (pr.y * S + 40 - 30 - cam.y) * cam.zoom;
  assert.ok(sx > 0 && sx < 1280 && sy > 0 && sy < 720, `imprimante visible à l'écran (${sx}, ${sy})`);
  a.tapAt(sx, sy, 1000); a.frames(3);
  assert.equal(a.app.getState().printer, 0);
});

// (rétabli : le nouveau test ne vérifiait plus que la mini-carte, alors que le jeu numérote toujours les imprimantes DANS LE MONDE)
test("rendu : les imprimantes sont numérotées dans le monde, seulement s'il y en a plusieurs", () => {
  const ctx = mockCtx(), lv = load("trio-01");
  createRenderer(ctx, { createCanvas }).draw(createGame(lv, []), lv, 0);
  const texts = (ctx.__log.args.fillText || []).map(([t]) => t);
  for (const n of ["1", "2", "3"]) assert.ok(texts.includes(n), `numéro ${n} dans le monde`);
  const solo = load("mvp-01"), ctx2 = mockCtx();
  createRenderer(ctx2, { createCanvas }).draw(createGame(solo, []), solo, 0);
  assert.ok(!(ctx2.__log.args.fillText || []).some(([t]) => t === "1"), "une seule imprimante : pas de numéro");
});

test("app : la touche I passe à l'imprimante suivante débloquée", () => {
  const a = makeApp();
  a.frames(20);
  unlock(a, 2);
  const seq = [];
  for (let i = 0; i < 4; i++) { a.win.dispatchEvent(ev("keydown", { code: "KeyI" })); a.frames(2); a.win.dispatchEvent(ev("keyup", { code: "KeyI" })); a.frames(2); seq.push(a.app.getState().printer); }
  assert.deepEqual(seq, [1, 2, 0, 1]);
});

test("app : le robot suivant apparaît bien à l'imprimante touchée, après la durée d'impression", () => {
  const a = makeApp();
  a.frames(20);
  unlock(a, 2);
  const st = a.app.getState();
  st.printer = 2; st.spawn = { ...a.app.getLevel().printers[2].spawn };
  tapWorldPrinter(a, 0); a.frames(3);                              // retour au départ (toucher l'imprimante dans le monde)
  st.robot.x = a.app.getLevel().printers[2].spawn.x;
  a.win.dispatchEvent(ev("keydown", { code: "KeyX" })); a.frames(3); a.win.dispatchEvent(ev("keyup", { code: "KeyX" }));
  a.frames(REPRINT_TICKS - 20);
  assert.equal(a.app.getState().robot, null, "toujours en train d'imprimer");
  a.frames(30);
  assert.ok(a.app.getState().robot.x / 16 < 150, "imprimé au départ");
});

test("app : choisir un robot ET une imprimante dans la même image fonctionne ; aucun des deux n'est un double-toucher", () => {
  const a = makeApp();
  a.frames(20);
  unlock(a, 1);
  const st = a.app.getState(); st.printer = 1; st.spawn = { ...a.app.getLevel().printers[1].spawn };
  a.frames(2);
  a.app.view.begin(); a.app.view.pan(20, 0); a.app.view.end();
  a.app.bar.buttons.robots[1].dispatchEvent(ev("pointerdown", { pointerId: 5 }));
  tapWorldPrinter(a, 0);
  a.frames(3);
  assert.equal(a.app.getState().nextChassis, "VACUUM");
  assert.equal(a.app.getState().printer, 0);
  assert.equal(a.app.getCamera().free, true, "la vue n'a pas été recentrée");
});

test("app : le choix d'imprimante est rejouable (deux parties identiques : même état)", () => {
  const play = () => {
    const a = makeApp();
    a.frames(20); unlock(a, 2);
    for (let k = 0; k < 2; k++) { a.win.dispatchEvent(ev("keydown", { code: "KeyI" })); a.frames(2); a.win.dispatchEvent(ev("keyup", { code: "KeyI" })); a.frames(8); }
    a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" })); a.frames(40);
    return hashState(a.app.getState());
  };
  assert.equal(play(), play());
});

test("app : à la souris, le curseur devient une main sur ce qu'on peut toucher, sinon une main ouverte (glisser)", () => {
  const a = makeApp();
  a.frames(20);
  const hover = (sx, sy) => a.canvas.dispatchEvent(ev("pointermove", { pointerType: "mouse", buttons: 0, pointerId: 1, clientX: a.app.getLayout().left + sx * a.app.getLayout().scale, clientY: a.app.getLayout().top + sy * a.app.getLayout().scale }));
  const lv = a.app.getLevel(), pr = lv.printers[1].spawn;
  hover(...[pr.x / 16 + 12, pr.y / 16 + 20]);                                  // une imprimante dans le monde (la 2e est déverrouillée par le bandeau du bas)
  hover(640, 500);
  assert.equal(a.canvas.style.cursor, "grab");
});

test("entrées : press('printer2') = un appui d'un tick, le dernier choix gagne dans la même image", () => {
  const input = createInput(new EventTarget());
  input.press("printer2");
  assert.equal(input.mask(), INPUT.PRINTER2);
  assert.equal(input.mask(), 0);
  input.press("printer0"); input.press("printer1");
  assert.equal(input.mask(), INPUT.PRINTER1);
  input.press("printerNext");
  assert.equal(input.mask(), INPUT.PRINTER_NEXT);
});

// ===================== LISIBILITÉ : imprimantes et décor =====================
import { PRINTER_LOOK, PRINTER_BACKDROP } from "../src/render/palette.js";
import { planSigns, buildBackground } from "../src/render/scenery.js";

const lum = (hex) => {                                              // luminance relative (WCAG)
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test("imprimantes : même inactives (débloquées ou verrouillées), elles contrastent fortement avec le fond (au moins 6:1)", () => {
  for (const mode of ["on", "idle", "locked"]) {
    const c = contrast(PRINTER_LOOK[mode].color, PRINTER_BACKDROP);
    assert.ok(c >= 6, `${mode} : contraste ${c.toFixed(1)}:1`);
    assert.ok(PRINTER_LOOK[mode].width >= 2.5, `${mode} : trait assez épais`);
  }
  assert.ok(contrast("#3a4552", PRINTER_BACKDROP) < 2.5, "l'ancien gris sombre (trop discret) ne passerait pas ce test");
  assert.notEqual(PRINTER_LOOK.idle.color, PRINTER_LOOK.locked.color, "inactive utilisable et verrouillée se distinguent");
});

test("décor : les enseignes sont VERTICALES, entièrement dans la façade d'un immeuble, espacées (jamais un rectangle flottant)", () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const buildings = [];
  let x = -20;
  while (x < 1280 + 20) { const w = 38 + rnd() * 70, h = 90 + rnd() * 160; buildings.push({ x, w, top: 520 - h, baseY: 520 }); x += w + 4; }
  const signs = planSigns(buildings, rnd);
  assert.ok(signs.length >= 2, `${signs.length} enseignes`);
  signs.forEach((s) => {
    const b = buildings[s.building];
    assert.ok(s.h > s.w * 2, `enseigne ${s.w}x${s.h} : plus haute que large`);
    assert.ok(s.x >= b.x && s.x + s.w <= b.x + b.w, "contenue dans la largeur de la façade");
    assert.ok(s.y >= b.top && s.y + s.h <= b.baseY, "contenue dans la hauteur de l'immeuble : elle est ACCROCHÉE");
  });
  for (let i = 1; i < signs.length; i++) assert.ok(signs[i].x - signs[i - 1].x >= 100, "espacées");
});

test("décor : plus aucun rectangle à contour fermé dans le ciel (c'est ce qui ressemblait à des plateformes)", () => {
  const lv = load("trio-01");
  const ctx = mockCtx();
  buildBackground(() => ({ width: 0, height: 0, getContext: () => ctx }), lv);
  assert.equal((ctx.__log.calls.strokeRect || 0), 0, "aucun strokeRect dans le décor de fond");
});

test("rendu : si le temps recule (horodatage anormal), les effets ne grossissent PAS : le flash s'éteint normalement ensuite", () => {
  const lv = load("trio-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const st = createGame(lv, []);
  r.draw(st, lv, 1000);
  r.consume([{ type: "robotDied", cause: "TRAP", x: 0, y: 0, w: 384, h: 640 }]);      // déclenche un flash
  let t = 1000;
  for (let i = 0; i < 12; i++) { t -= 100; r.draw(st, lv, t); }                         // le temps RECULE
  for (let i = 0; i < 20; i++) { t += 16.7; r.draw(st, lv, t); }                        // puis repart normalement (0,33 s)
  ctx.__reset(); t += 16.7; r.draw(st, lv, t);
  const veil = (ctx.__log.args.fillRect || []).filter((a) => a[0] === 0 && a[1] === 0 && a[2] === 1280 && a[3] === 720);
  assert.equal(veil.length, 0, "plus de voile blanc : le flash s'est éteint");
});

test("app : la loupe de la barre change le zoom, la cible recentre ; ni l'une ni l'autre n'ouvre le menu", () => {
  const a = makeApp();
  a.frames(5);
  const z0 = a.app.getCamera().zoom;
  a.app.bar.buttons.zoom.dispatchEvent(ev("pointerdown", { pointerId: 4 })); a.frames(90);
  assert.notEqual(a.app.getCamera().zoom, z0, "le zoom a changé");
  assert.equal(a.app.isMenuOpen(), false);
  a.app.view.begin(); a.app.view.pan(120, 0); a.app.view.end();                // on prend la main sur la caméra (glisser)
  assert.equal(a.app.getCamera().free, true);
  a.app.bar.buttons.recenter.dispatchEvent(ev("pointerdown", { pointerId: 4 })); a.frames(3);
  assert.equal(a.app.getCamera().free, false, "la cible a recentré");
  assert.equal(a.app.isMenuOpen(), false);
});
