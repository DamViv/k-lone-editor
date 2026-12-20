// CARCASSE RETENUE : interface (render/tether.js heldRopeViews, renderer.js drawTethers). Fil GRIS, en TIRETS, plus fin, sans
// perles, petit point au bout, parti du bord de la bobine, estompé avec la carcasse. Rendu compté sur un faux canvas.
// Niveaux construits EN MÉMOIRE.
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { createRenderer } from "../src/render/renderer.js";
import { heldRopeViews, ropeView, spoolGeometry, ROPE } from "../src/render/tether.js";

const { RIGHT, SUICIDE, PRINTER0, SELECT0 } = INPUT;
const rep = (n, m) => Array(n).fill(m);
function mockCtx() {
  const log = { args: {}, calls: [] }, target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { (log.args[p] ||= []).push(a); log.calls.push([p, a, target.strokeStyle, target.globalAlpha, target.lineWidth]); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });
const frame = (state, level) => { const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas }); r.draw(state, level, 1000); return ctx.__log; };

const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }];
const room = (maxCarcasses = 3) => buildLevel({
  id: "carcasse-ui", width: 1280, seed: 1, maxCarcasses, stations: [{ id: "A", x: 100, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: 4 },
  exit: { x: 1200, y: 100, w: 40, h: 80 }, terrain: [...WALLS, { x: 20, y: 400, w: 300, h: 240 }], traps: [], triggers: [], plates: [],
  checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [], tether: { length: 380 },
});
const life = [...rep(110, RIGHT), ...rep(140, 0), SUICIDE], print = [...rep(20, 0), PRINTER0 | SELECT0, ...rep(5, 0)];
function played(seq, q) {
  const level = room(q), state = createGame(level, []), log = [];
  for (const m of seq) { stepGame(state, level, m, []); log.push({ tick: state.tick, views: heldRopeViews(state, level), carc: state.carcasses.map((c) => ({ ...c })) }); }
  return { level, state, log };
}
const near = (a, b) => Math.abs(a - b) < 1e-6;
const onEdge = (c, p) => { const l = c.x / 16, t = c.y / 16, r = l + c.w / 16, b = t + c.h / 16; return (near(p.x, l) || near(p.x, r) || near(p.y, t) || near(p.y, b)) && p.x >= l - 1e-6 && p.x <= r + 1e-6 && p.y >= t - 1e-6 && p.y <= b + 1e-6; };
const dashed = (log) => (log.args.setLineDash || []).filter((a) => a[0].length > 0).length;

test("fil d'une carcasse retenue : part du bord de la bobine, passe par le coin, finit sur le BORD de la carcasse ; une carcasse tuée au sol a AUSSI son fil", () => {
  const { level, state } = played([...life, ...print, ...rep(40, 0)]);   // le robot suivant est sorti de la station
  const [v] = heldRopeViews(state, level), c = state.carcasses[0], g = spoolGeometry(level, 0);
  assert.ok(near(Math.hypot(v.pts[0].x - g.x, v.pts[0].y - g.y), g.r), "sur le bord de la bobine");
  assert.deepEqual(v.pts.slice(1, -1).map((p) => [p.x, p.y]), [[320, 400]], "coin du bord de la plateforme");
  assert.ok(onEdge(c, v.end) && v.end === v.pts[v.pts.length - 1], "le point est sur le bord de la carcasse");
  assert.equal(v.alpha, 1);
  // même départ que le fil d'un robot vivant de cette station (bobine partagée)
  const live = ropeView(state, level, state.robot);
  assert.ok(near(Math.hypot(live.pts[0].x - g.x, live.pts[0].y - g.y), g.r));
  // carcasse tuée au sol (fil de toute carcasse, 17/12/2026) : elle a aussi un fil gris, qui finit sur son bord
  const plain = played([...rep(20, RIGHT), SUICIDE, ...rep(5, 0)]), pv = heldRopeViews(plain.state, plain.level);
  assert.deepEqual([plain.state.carcasses.length, pv.length], [1, 1]);
  assert.ok(onEdge(plain.state.carcasses[0], pv[0].end));
  // détendu (fil court), il PEND : courbe sous la corde bobine → carcasse, ligne continue jusqu'au point
  const cv = ropeView(plain.state, plain.level, plain.state.carcasses[0]);
  assert.ok(pv[0].slack && cv.curve && pv[0].pts.slice(0, -1).every((p, i) => near(p.x, cv.curve[i].x) && near(p.y, cv.curve[i].y)), "ligne = courbe qui pend (points hors de la carcasse)");
  const chordY = (x) => { const a = cv.pts[0], b = cv.pts[cv.pts.length - 1]; return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x); };
  assert.ok(pv[0].pts.slice(1, -1).some((p) => p.y > chordY(p.x) + 1), "plus bas que la corde");
  assert.ok(!v.slack, "la carcasse retenue : fil tendu, droit");
});

test("dessin : un trait en TIRETS gris par carcasse retenue (sans perles, plus fin que le fil vivant), point au bout ; le fil vivant reste continu", () => {
  const one = played([...life, ...print]), two = played([...life, ...print, ...life, ...print]);
  const a = frame(one.state, one.level), b = frame(two.state, two.level);
  assert.deepEqual([dashed(a), dashed(b)], [1, 2], "un trait en tirets par carcasse retenue");
  assert.deepEqual((b.args.setLineDash || []).filter((x) => x[0].length)[0][0], [5, 4]);
  const dots = (log) => (log.args.arc || []).filter((x) => x[2] === ROPE.deadDot).length;
  assert.deepEqual([dots(a), dots(b)], [1, 2], "un point au bout de chaque fil gris");
  // les traits gris sont plus fins, et le fil vivant (ambre) n'a pas de tirets
  const strokes = b.calls.filter((c) => c[0] === "stroke"), grey = strokes.filter((c) => c[2] === "#8a93a3"), amber = strokes.filter((c) => c[2] === "#ffcf6e" && c[4] >= 1.5);
  assert.ok(grey.length >= 2 && grey.every((c) => c[4] === ROPE.deadWidth) && ROPE.deadWidth < 1.5);
  assert.ok(amber.length > 0, "le fil vivant est dessiné");
  // sans carcasse retenue : aucun tiret gris
  const none = frame(createGame(one.level, []), one.level);
  assert.equal(dashed(none), 0);
});

test("éviction : le fil s'estompe EXACTEMENT comme la carcasse et disparaît au même tick qu'elle (pas de saut de dessin)", () => {
  const { log } = played([...life, ...print, ...life, ...print, ...life, ...print, ...rep(40, 0)], 2);
  const seen = log.filter((l) => l.carc.some((c) => c.id === 2 && c.phase === "DISSOLVING"));
  assert.ok(seen.length >= 30);
  let prev = 1;
  for (const l of seen) {
    const c = l.carc.find((k) => k.id === 2), v = l.views.find((k) => k.id === 2);
    const carcAlpha = Math.max(0.12, Math.min(1, Math.max(0, c.phaseEndTick - l.tick) / 30));   // formule de drawCarcasses (renderer.js)
    assert.ok(v && near(v.alpha, carcAlpha) && v.alpha <= prev, "même opacité que la carcasse, jamais plus forte");
    prev = v.alpha;
  }
  const gone = log.findIndex((l) => !l.carc.some((c) => c.id === 2) && l.tick > seen[0].tick);
  assert.ok(gone > 0 && !log[gone].views.some((v) => v.id === 2) && log[gone - 1].views.some((v) => v.id === 2), "fil et carcasse partent au même tick");
});

test("carcasse au sol poussée au bout de son fil : le fil gris passe de la courbe qui pend au trait droit, sans saut du point", () => {
  const level = buildLevel({ id: "c-ui-sol", width: 1280, seed: 1, maxCarcasses: 3, stations: [{ id: "A", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], budget: { total: 4 },
    exit: { x: 1200, y: 100, w: 40, h: 80 }, terrain: WALLS, traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [], tether: { length: 200 } });
  const s = createGame(level, []), looks = [], ends = [];
  for (const m of [...rep(14, RIGHT), ...rep(6, 0), SUICIDE, ...rep(10, 0), PRINTER0 | SELECT0, ...rep(40, 0), ...rep(120, RIGHT)]) {
    stepGame(s, level, m, []);
    const v = heldRopeViews(s, level)[0];
    if (v) { looks.push(v.slack); ends.push(v.end); }
  }
  assert.ok(looks[0] === true && looks[looks.length - 1] === false, "détendu au début, tendu au bout du fil");
  const jumps = ends.slice(1).map((e, i) => Math.hypot(e.x - ends[i].x, e.y - ends[i].y));
  assert.ok(Math.max(...jumps) <= 4, `le point suit la carcasse (au plus ${Math.max(...jumps).toFixed(2)} px par tick)`);
});

test("deux carcasses pendues + robot vivant de la même station : trois fils distincts depuis la même bobine", () => {
  const { level, state } = played([...life, ...print, ...life, ...print, ...rep(60, RIGHT)]);
  const views = heldRopeViews(state, level), g = spoolGeometry(level, 0), live = ropeView(state, level, state.robot);
  assert.equal(views.length, 2);
  for (const v of [...views, live]) assert.ok(near(Math.hypot(v.pts[0].x - g.x, v.pts[0].y - g.y), g.r));
  const ends = views.map((v) => `${v.end.x},${v.end.y}`);
  assert.equal(new Set(ends).size, 2, "chaque fil gris finit sur SA carcasse");
});
