// FIL V1 : interface (docs/ETUDE-FIL.md §5 et §7). Les niveaux sont construits EN MÉMOIRE : ces tests ne dépendent d'aucun fichier
// de niveau. Le rendu est compté sur un faux canvas (appels enregistrés), par DIFFÉRENCE avec le même état dessiné sans fil.
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { createRenderer } from "../src/render/renderer.js";
import { ropeLook, spoolTurns, ropeView, spoolGeometry, sagCurve, TETHER_INTRO, ROPE } from "../src/render/tether.js";
import { keyHint } from "../src/platform/input.js";
import { createApp } from "../src/platform/app.js";

const { RIGHT, LEFT, JUMP } = INPUT;
const rep = (n, m) => Array(n).fill(m);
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

const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 620, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 600, h: 340 }, { x: 20, y: 640, w: 600, h: 80 }];
/** Salle 640 × 360 (vue fixe), une station en x 60 au sol ; `platform` : station sur une plateforme (chute possible). */
function roomJson(platform = false) {
  return {
    id: platform ? "fil-ui-haut" : "fil-ui", name: "Fil", width: 640, seed: 1, view: { x: 0, y: 360, w: 640, h: 360 }, maxCarcasses: 3,
    stations: [{ id: "A", x: 60, y: platform ? 460 : 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 560, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: 2 },
    exit: { x: 580, y: 360, w: 30, h: 60 }, terrain: [...WALLS, ...(platform ? [{ x: 20, y: 500, w: 140, h: 140 }] : [])],
    traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [], tether: { length: 150 },
  };
}
function played(seq, platform = false) {
  const level = buildLevel(roomJson(platform)), state = createGame(level, []);
  for (const m of seq) stepGame(state, level, m, []);
  return { level, state };
}
/** Appels de dessin d'une image (renderer neuf). */
function frame(state, level) { const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas }); r.draw(state, level, 1000); return ctx.__log.args; }
/** Différence d'appels entre l'image avec fil et la même sans fil. */
function diff(state, level) {
  const a = frame(state, level), { tether, ...bare } = level, b = frame(state, bare);
  const n = (args, k, f = () => true) => (args[k] || []).filter(f).length;
  return (k, f) => n(a, k, f) - n(b, k, f);
}
const isBead = (a) => a[2] === 1.3, isStake = (a) => a[2] === 1.5 && a[3] === 8, isHook = (a) => a[2] === 4, isSpool = (a) => a[2] === ROPE.spoolR;

test("aspect du fil : pend sous 80 %, droit au-delà (plus de fil doublé) ; bobine 5 tours à vide, 0 au bout", () => {
  const M = 2400;
  assert.equal(ropeLook(M * 0.799, M), "SLACK");
  assert.equal(ropeLook(M * 0.8, M), "STRAIGHT");
  assert.equal(ropeLook(M * 0.949, M), "STRAIGHT");
  assert.equal(ropeLook(M * 0.95, M), "STRAIGHT");
  assert.equal(ropeLook(M, M), "STRAIGHT", "au bout : toujours droit, jamais doublé");
  assert.equal(ropeLook(M * 0.5, M, true), "HUNG");
  assert.deepEqual([0, 0.2, 0.5, 0.81, 0.99, 1].map((r) => spoolTurns(r * M, M)), [5, 4, 3, 1, 1, 0]);
});

test("dessin : fil qui PEND (courbe, sans perles), DROIT (perles), au bout UN SEUL trait ; une bobine par station", () => {
  const slack = played(rep(10, RIGHT)), straight = played(rep(36, RIGHT)), taut = played(rep(60, RIGHT));
  const v = (p) => ropeView(p.state, p.level, p.state.robot);
  assert.deepEqual([v(slack).look, v(straight).look, v(taut).look], ["SLACK", "STRAIGHT", "STRAIGHT"], "au bout du fil : droit");
  const ds = diff(slack.state, slack.level), dm = diff(straight.state, straight.level), dt = diff(taut.state, taut.level);
  // qui pend : courbe échantillonnée (abaissée sous la corde) ; le robot B, resté sur sa station, a un fil COURT qui pend aussi
  const low = (p) => { const w = v(p); return w.curve ? Math.max(...w.curve.map((q) => q.y)) - Math.max(...w.pts.map((q) => q.y)) : 0; };
  assert.ok(v(slack).curve && low(slack) > 1 && ds("arc", isBead) === 0, "qui pend : une courbe sous la corde, pas de perles");
  assert.ok(!v(straight).curve && dm("arc", isBead) > 0, "droit : pas de courbe, des perles");
  assert.ok(ds("lineTo") > dm("lineTo"), "la courbe est tracée point par point");
  assert.equal(dt("lineTo"), dm("lineTo"), "au bout : pas de second trait");
  for (const d of [ds, dm, dt]) assert.equal(d("arc", isSpool), 2, "une bobine par station");
});

test("le fil PART DE LA BOBINE : premier point sur le bord de la bobine de sa station, dans les trois tensions et suspendu", () => {
  const hung = played(rep(140, RIGHT), true);
  assert.ok(hung.state.robot.hung, "suspendu");
  for (const p of [played(rep(10, RIGHT)), played(rep(36, RIGHT)), played(rep(60, RIGHT)), hung]) {
    const live = [...p.state.others, p.state.robot];
    for (const b of live) {
      const i = p.state.stations.findIndex((s) => s.robot === b.id), g = spoolGeometry(p.level, i), v = ropeView(p.state, p.level, b);
      assert.ok(Math.abs(Math.hypot(v.pts[0].x - g.x, v.pts[0].y - g.y) - g.r) < 1e-6, "sur le bord de la bobine");
      const n = v.pts[1], toward = (n.x - g.x) * (v.pts[0].x - g.x) + (n.y - g.y) * (v.pts[0].y - g.y);
      assert.ok(toward > 0, "du côté du point suivant");
      // dans l'image : un trait commence exactement là
      const moves = frame(p.state, p.level).moveTo || [];
      assert.ok(moves.some((m) => Math.abs(m[0] - v.pts[0].x) < 1e-9 && Math.abs(m[1] - v.pts[0].y) < 1e-9), "le trait part de la bobine");
    }
  }
  // fil court (robot sur sa station) : la flèche ne dépasse pas le quart du tronçon (le fil ne plonge pas dans le sol)
  const home = played([]), v = ropeView(home.state, home.level, home.state.robot);
  const d = Math.hypot(v.pts[1].x - v.pts[0].x, v.pts[1].y - v.pts[0].y);
  assert.ok(v.sag > 0 && v.sag <= d / 4 + 1e-9);
});

test("le fil qui PEND ne traverse JAMAIS un bloc (pilier et bloc suspendu) et pend encore loin des blocs", () => {
  // salle 640 × 360 : pilier P (150..190, haut 580) et bloc suspendu Q (260..300, 560..590) ; fil de 400 px
  const j = { ...roomJson(), id: "fil-ui-blocs", tether: { length: 400 }, terrain: [...WALLS, { x: 150, y: 580, w: 40, h: 60 }, { x: 260, y: 560, w: 40, h: 30 }] };
  const level = buildLevel(j), R = level.tether.rects.map((r) => ({ l: r.x / 16, t: r.y / 16, r: (r.x + r.w) / 16, b: (r.y + r.h) / 16 }));
  const inside = (p) => R.some((q) => p.x > q.l + 0.5 && p.x < q.r - 0.5 && p.y > q.t + 0.5 && p.y < q.b - 0.5);
  const dense = (pts) => pts.flatMap((c, i) => { if (!i) return []; const a = pts[i - 1], n = Math.max(1, Math.ceil(Math.hypot(c.x - a.x, c.y - a.y))); return Array.from({ length: n + 1 }, (_, k) => ({ x: a.x + ((c.x - a.x) * k) / n, y: a.y + ((c.y - a.y) * k) / n })); });
  const state = createGame(level, []);
  let held = false, jumped = false, pend = 0, ticks = 0;
  for (let t = 0; t < 110; t++) {
    const b = state.robot;
    let m = RIGHT;
    if (!jumped && b.x / 16 >= 95 && b.onGround) { m |= JUMP; jumped = held = true; } else if (held && !b.onGround && b.vy < 0) m |= JUMP; else held = false;
    stepGame(state, level, m, []);
    for (const r of [state.robot, ...state.others]) {
      const v = ropeView(state, level, r), line = v.curve || v.pts;
      assert.ok(!dense(line).some(inside), `tick ${t} : le fil dessiné entre dans un bloc`);
      if (r === state.robot && v.curve && Math.max(...v.curve.map((p) => p.y)) - Math.max(...v.pts.map((p) => p.y)) > 1) pend++;
    }
    ticks++;
  }
  assert.ok(pend >= 10, `le fil pend encore visiblement (${pend} ticks sur ${ticks})`);
});

// ---- Fil qui pend PAR TRONÇON (16/12/2026) ------------------------------------------------------------------------------------
/** Polyligne rééchantillonnée en k+1 points à fractions égales de longueur (pour comparer deux dessins). */
function resample(line, k = 64) {
  const seg = [0];
  for (let i = 1; i < line.length; i++) seg.push(seg[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
  const T = seg.at(-1) || 1, out = [];
  for (let j = 0; j <= k; j++) {
    const d = (T * j) / k; let i = 1;
    while (i < line.length - 1 && seg[i] < d) i++;
    const f = seg[i] - seg[i - 1] ? (d - seg[i - 1]) / (seg[i] - seg[i - 1]) : 0;
    out.push({ x: line[i - 1].x + (line[i].x - line[i - 1].x) * f, y: line[i - 1].y + (line[i].y - line[i - 1].y) * f });
  }
  return out;
}
/** Joue `seq` dans la salle au bloc SUSPENDU (150..190, 560..590) ; par tick : dessin dans un bloc ? saut du dessin − pas du robot. */
function hangingBlockTrip(seq) {
  const j = { ...roomJson(), id: "fil-ui-p1", stations: [{ id: "A", x: 60, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], tether: { length: 400 }, terrain: [...WALLS, { x: 150, y: 560, w: 40, h: 30 }] };
  const level = buildLevel(j), s = createGame(level, []), R = level.tether.rects.map((r) => ({ l: r.x / 16, t: r.y / 16, r: (r.x + r.w) / 16, b: (r.y + r.h) / 16 }));
  const inside = (p) => R.some((q) => p.x > q.l + 0.5 && p.x < q.r - 0.5 && p.y > q.t + 0.5 && p.y < q.b - 0.5);
  let blocked = 0, worst = 0, corners = 0, slack = 0, prev = null;
  for (const m of seq) {
    stepGame(s, level, m, []);
    const b = s.robot, v = ropeView(s, level, b), line = v.curve || v.pts, d = resample(line), bot = { x: b.x / 16, y: b.y / 16 };
    for (let i = 1; i < line.length; i++) for (let k = 0; k <= 16; k++) if (inside({ x: line[i - 1].x + ((line[i].x - line[i - 1].x) * k) / 16, y: line[i - 1].y + ((line[i].y - line[i - 1].y) * k) / 16 })) { blocked++; i = line.length; break; }
    if (prev) worst = Math.max(worst, Math.max(...d.map((p, i) => Math.hypot(p.x - prev.d[i].x, p.y - prev.d[i].y))) - Math.hypot(bot.x - prev.bot.x, bot.y - prev.bot.y));
    corners = Math.max(corners, (b.wrap || []).length); if (v.curve) slack++;
    prev = { d, bot };
  }
  return { blocked, worst, corners, slack };
}
const F = (m, n) => Array(n).fill(m);

test("fil qui pend PAR TRONÇON, bloc suspendu : jamais dans le bloc, le dessin ne bouge jamais plus que le robot (avant : 22 px)", () => {
  for (const [name, seq] of [["sous le bloc puis par-dessus", [...F(RIGHT, 50), ...F(0, 10), ...F(LEFT | JUMP, 22), ...F(LEFT, 30), ...F(0, 20)]],
                             ["sous le bloc, dessus, puis à droite", [...F(RIGHT, 50), ...F(0, 6), ...F(LEFT, 8), ...F(LEFT | JUMP, 16), ...F(0, 30), ...F(RIGHT | JUMP, 20), ...F(RIGHT, 100)]]]) {
    const r = hangingBlockTrip(seq);
    assert.ok(r.corners >= 2 && r.slack > 60, `${name} : le fil s'enroule (${r.corners} coins) et pend (${r.slack} ticks)`);
    assert.equal(r.blocked, 0, `${name} : aucun tick où le fil dessiné entre dans le bloc`);
    assert.ok(r.worst <= 0.05, `${name} : saut du dessin au-delà du pas du robot = ${r.worst.toFixed(2)} px`);
  }
});

test("fil qui pend PAR TRONÇON : un coin où le fil tourne l'attache (affaissement nul au coin), un coin aligné ne change rien", () => {
  const P = (x, y) => ({ x, y }), dy = (a, b) => Math.max(...a.map((p, i) => Math.abs(p.y - b[i].y)));
  const straight = sagCurve([P(0, 0), P(200, 0)], 20, []), withAligned = sagCurve([P(0, 0), P(100, 0), P(200, 0)], 20, []);
  assert.ok(dy(resample(straight), resample(withAligned)) < 0.01, "un coin ALIGNÉ (il vient de s'enrouler) : même courbe");
  const bent = sagCurve([P(0, 0), P(100, 40), P(200, 0)], 20, []), corner = bent.find((p) => Math.abs(p.x - 100) < 1e-6);
  assert.ok(corner && Math.abs(corner.y - 40) < 1e-6, "coin qui soulève le fil d'au moins la flèche : attaché, pas abaissé");
  const mid = bent.reduce((m, p) => (Math.abs(p.x - 50) < Math.abs(m.x - 50) ? p : m));
  assert.ok(mid.y - 0.4 * mid.x > 1, "chaque tronçon pend entre ses deux points d'attache");
});

test("fil qui pend PAR TRONÇON : sans coin au-dessus d'un sol plat, même courbe qu'avant (flèche unique 4u(1−u), au plus 0,2 px)", () => {
  const floor = [{ x: 0, y: 640 * 16, w: 640 * 16, h: 80 * 16 }];
  for (const [a, b, sag] of [[{ x: 72, y: 620 }, { x: 300, y: 620 }, 28], [{ x: 72, y: 620 }, { x: 160, y: 600 }, 10], [{ x: 72, y: 630 }, { x: 400, y: 625 }, 28]]) {
    const total = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(total / 4), old = [];
    let f = sag;                                                   // l'ancienne formule : flèche unique réduite par le sol
    for (let k = 0; k <= n; k++) { const u = k / n, y = a.y + (b.y - a.y) * u, w = 4 * u * (1 - u); if (w > 0) f = Math.min(f, Math.max(0, (640 - y - 0.5) / w)); }
    for (let k = 0; k <= n; k++) { const u = k / n; old.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u + f * 4 * u * (1 - u) }); }
    const now = sagCurve([a, b], sag, floor), A = resample(old), B = resample(now);
    assert.ok(Math.max(...A.map((p, i) => Math.hypot(p.x - B[i].x, p.y - B[i].y))) <= 0.2, "même dessin qu'avant");
  }
});

test("AUCUN piquet de portée (retirés le 16/12/2026) : au-delà de 80 %, en l'air, au bout du fil", () => {
  const far = played(rep(40, RIGHT)), taut = played(rep(60, RIGHT)), air = played([...rep(4, RIGHT), ...rep(6, RIGHT | JUMP)]);
  assert.ok(!air.state.robot.onGround, "en l'air");
  for (const p of [far, taut, air]) {
    const d = diff(p.state, p.level);
    assert.equal(d("fillRect", isStake), 0, "aucun piquet");
    assert.equal(d("fillRect"), 2, "seuls rectangles du fil : le centre des 2 bobines");
  }
});

test("robot SUSPENDU : crochet dessiné, fil droit, message BLOQUÉ (une fois, à la suspension)", () => {
  const level = buildLevel(roomJson(true)), state = createGame(level, []), events = [];
  let hungTick = -1;
  for (let t = 0; t < 120 && hungTick < 0; t++) { const e = []; stepGame(state, level, RIGHT, e); events.push(...e); if (e.some((x) => x.type === "robotHung")) hungTick = t; }
  assert.ok(state.robot.hung, "le robot pend sous le bord de la plateforme");
  const d = diff(state, level);
  assert.equal(d("arc", isHook), 2, "crochet (contour + trait)");
  assert.equal(ropeView(state, level, state.robot).look, "HUNG");
  const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
  r.consume(events); r.draw(state, level, 1000);
  assert.ok((ctx.__log.args.fillText || []).some((a) => /BLOQUÉ : ⏻ pour libérer/.test(a[0])), "message BLOQUÉ");
  const ok = played(rep(10, RIGHT), true);
  assert.equal(diff(ok.state, ok.level)("arc", isHook), 0, "robot libre : pas de crochet");
});

test("V2b : PENDANT le balancement : crochet dessiné, fil tendu, AUCUN message BLOQUÉ ; le message vient au repos", () => {
  const level = buildLevel(roomJson(true)), state = createGame(level, []), events = [];
  let swings = 0;
  for (let t = 0; t < 200 && !state.robot.swing; t++) { const e = []; stepGame(state, level, RIGHT, e); events.push(...e); }
  assert.ok(state.robot.swing && !state.robot.hung, "le robot se balance");
  for (let k = 0; k < 4 && state.robot.swing; k++) {
    assert.equal(diff(state, level)("arc", isHook), 2, "crochet pendant l'arc");
    assert.equal(ropeView(state, level, state.robot).look, "HUNG", "fil tendu pendant l'arc");
    const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
    r.consume(events); r.draw(state, level, 1000);
    assert.ok(!(ctx.__log.args.fillText || []).some((a) => /BLOQUÉ/.test(a[0])), "pas de BLOQUÉ pendant l'arc");
    swings++;
    for (let i = 0; i < 4; i++) { const e = []; stepGame(state, level, 0, e); events.push(...e); }
  }
  assert.equal(swings, 4);
  for (let i = 0; i < 300 && !state.robot.hung; i++) { const e = []; stepGame(state, level, 0, e); events.push(...e); }
  assert.ok(state.robot.hung, "au repos : figé");
  const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
  r.consume(events); r.draw(state, level, 1000);
  assert.ok((ctx.__log.args.fillText || []).some((a) => /BLOQUÉ : ⏻ pour libérer/.test(a[0])), "BLOQUÉ au repos");
});

// ===================== APPLICATION =====================
class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c), add: (c) => this._cls.add(c), remove: (c) => this._cls.delete(c) }; this.width = 0; this.height = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
}
function makeApp(levels, id) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const hint = new FakeEl("div");
  const els = { game: canvas, controls: new FakeEl("div"), hint };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (k) => els[k], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: 915, innerHeight: 412, devicePixelRatio: 2, document: doc, location: { search: "" }, navigator: { maxTouchPoints: 5 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const app = createApp({ window: win, document: doc }, levels, { order: [id], storage: null });
  app.start();
  const key = (code, down) => win.dispatchEvent(ev(down ? "keydown" : "keyup", { code }));
  const texts = () => (canvas.ctx.__log.args.fillText || []).map((a) => String(a[0]));
  return { app, hint, texts, key, frames: (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } } };
}

test("app : phrase d'aide au début d'un niveau à fil ; aide du clavier ; anneau autour de ⏻ tant que le robot contrôlé est suspendu", () => {
  const a = makeApp({ "fil-ui-haut": roomJson(true) }, "fil-ui-haut");
  a.frames(3);
  assert.ok(a.texts().includes(TETHER_INTRO), "phrase d'aide au début du niveau");
  assert.match(a.hint.textContent, /station à bobine est relié à elle par un fil/);
  assert.equal(a.app.controls.isDieRing(), false, "robot libre : pas d'anneau");
  a.key("KeyD", true);
  let n = 0; while (!a.app.getState().robot.swing && n++ < 200) a.frames(1);
  assert.ok(a.app.getState().robot.swing, "V2b : il se balance");
  assert.equal(a.app.controls.isDieRing(), true, "anneau autour de ⏻ dès le balancement");
  assert.ok(!a.texts().some((t) => /BLOQUÉ/.test(t)), "pas de BLOQUÉ pendant l'arc");
  a.frames(140); a.key("KeyD", false); a.frames(2);
  assert.ok(a.app.getState().robot.hung, "suspendu");
  assert.equal(a.app.controls.isDieRing(), true, "anneau autour de ⏻");
  assert.ok(a.texts().some((t) => /BLOQUÉ/.test(t)), "message BLOQUÉ");
  a.key("KeyE", true); a.frames(2); a.key("KeyE", false); a.frames(2);
  assert.equal(a.app.getState().robot.hung, undefined, "SWAP : l'autre robot, libre");
  assert.equal(a.app.controls.isDieRing(), false, "pas d'anneau pour un robot libre");
  a.key("KeyE", true); a.frames(2); a.key("KeyE", false); a.frames(2);
  assert.equal(a.app.controls.isDieRing(), true, "de retour sur le robot suspendu : l'anneau revient");
  a.key("KeyX", true); a.frames(2); a.key("KeyX", false); a.frames(4);
  assert.equal(a.app.getState().deaths, 1, "⏻ (X) le libère : un corps");
  assert.equal(a.app.controls.isDieRing(), false);
});

test("niveau SANS fil : ni phrase d'aide, ni ligne d'aide du fil, ni anneau", () => {
  const { tether, ...plain } = roomJson(true);
  const a = makeApp({ "fil-ui-haut": plain }, "fil-ui-haut");
  a.frames(3);
  assert.ok(!a.texts().includes(TETHER_INTRO));
  assert.doesNotMatch(a.hint.textContent, /fil/);
  a.key("KeyD", true); a.frames(140); a.key("KeyD", false); a.frames(2);
  assert.equal(a.app.controls.isDieRing(), false);
  assert.doesNotMatch(keyHint(buildLevel(plain)), /fil/);
});
