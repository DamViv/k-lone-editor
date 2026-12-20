import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { livePose, deadPose, BODY } from "../src/render/pose.js";
import { drawBot } from "../src/render/robots.js";
import { buildBackground, buildTerrain } from "../src/render/scenery.js";
import { createRenderer } from "../src/render/renderer.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { hashState } from "../src/core/state.js";

const load = (n) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8")));
function mockCtx(log = { calls: {}, total: 0, sets: {}, composite: new Set(), canvases: 0 }) {
  const target = {};
  const ctx = new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p === "measureText") return () => ({ width: 10 });
      if (p in target) return target[p];
      return () => { log.calls[p] = (log.calls[p] || 0) + 1; log.total++; };
    },
    set(_t, p, v) { log.sets[p] = (log.sets[p] || 0) + 1; if (p === "globalCompositeOperation") log.composite.add(v); target[p] = v; return true; },
  });
  return ctx;
}
const SPEED = { RUNNER: 48, SHIELD: 29, ATTRACTOR: 38, VACUUM: 42 };
const robot = (o = {}) => ({ x: 0, vx: 0, vy: 0, onGround: true, facing: 1, ...o });
const opts = (c, o = {}) => ({ now: 1000, gravityDir: 1, speed: SPEED[c], squash: 0, pushing: false, gliding: false, ...o });

// ===================== POSES =====================
test("pose : les modes dépendent de l'état (repos, marche, saut, chute, vol plané, poussée)", () => {
  for (const c of ["RUNNER", "SHIELD", "ATTRACTOR", "VACUUM"]) {
    assert.equal(livePose(c, robot(), opts(c)).mode, "idle");
    assert.equal(livePose(c, robot({ vx: SPEED[c] }), opts(c)).mode, "walk");
    assert.equal(livePose(c, robot({ vx: SPEED[c] }), opts(c, { pushing: true })).mode, "push");
    assert.equal(livePose(c, robot({ onGround: false, vy: -100 }), opts(c)).mode, "jump");
    assert.equal(livePose(c, robot({ onGround: false, vy: 100 }), opts(c)).mode, "fall");
    assert.equal(livePose(c, robot({ onGround: false, vy: 20 }), opts(c, { gliding: true })).mode, "glide");
  }
});

test("pose : gravité inversée, 'monter' veut dire aller vers le plafond", () => {
  assert.equal(livePose("RUNNER", robot({ onGround: false, vy: 100 }), opts("RUNNER", { gravityDir: -1 })).mode, "jump");
  assert.equal(livePose("RUNNER", robot({ onGround: false, vy: -100 }), opts("RUNNER", { gravityDir: -1 })).mode, "fall");
});

test("pose : chenilles et bras suivent la POSITION (pas d'horloge) : même x = même pose, périodique sur une foulée", () => {
  for (const c of ["RUNNER", "SHIELD", "ATTRACTOR", "VACUUM"]) {
    const stride = BODY[c].stride * 16;
    const a = livePose(c, robot({ x: 1234, vx: SPEED[c] }), opts(c, { now: 0 }));
    const b = livePose(c, robot({ x: 1234, vx: SPEED[c] }), opts(c, { now: 99999 }));
    assert.equal(a.shF, b.shF);
    assert.equal(a.trackPx, 1234 / 16);                                      // la chenille avance exactement comme le sol
    const p = livePose(c, robot({ x: 1234 + stride, vx: SPEED[c] }), opts(c));
    assert.ok(Math.abs(p.shF - a.shF) < 1e-9, "un cycle complet = même pose des bras");
    assert.equal(p.trackPx - a.trackPx, BODY[c].stride);
  }
});

test("pose : les bras bougent en douceur (pas de saut brutal d'une position à la suivante)", () => {
  const c = "RUNNER";
  let prev = livePose(c, robot({ x: 0, vx: SPEED[c] }), opts(c));
  for (let x = 16; x < 16 * 200; x += 16) {                 // 1 px à la fois
    const p = livePose(c, robot({ x, vx: SPEED[c] }), opts(c));
    assert.ok(Math.abs(p.shF - prev.shF) < 0.2 && Math.abs(p.elF - prev.elF) < 0.2 && Math.abs(p.bob - prev.bob) < 0.3, `x=${x / 16}`);
    prev = p;
  }
});

test("pose : en regardant à gauche, la chenille tourne dans le bon sens (la distance croît quand on avance dans le sens du regard)", () => {
  const c = "RUNNER";
  const right = [0, 16, 32].map((x) => livePose(c, robot({ x, vx: 48, facing: 1 }), opts(c)));
  const left = [0, -16, -32].map((x) => livePose(c, robot({ x, vx: -48, facing: -1 }), opts(c)));
  for (let i = 0; i < 3; i++) {
    assert.equal(right[i].trackPx, i);
    assert.equal(left[i].trackPx, i);                                          // même mouvement, simplement en miroir
    assert.ok(Math.abs(right[i].shF - left[i].shF) < 1e-9);
  }
});

test("pose : l'atterrissage écrase le corps ; le repos étire le cou, regarde autour et cligne", () => {
  const c = "RUNNER";
  assert.equal(livePose(c, robot(), opts(c, { squash: 0 })).crouch, 0);
  assert.equal(livePose(c, robot(), opts(c, { squash: 1 })).crouch, 1);
  const necks = new Set(), blinks = new Set();
  for (let t = 0; t < 8000; t += 40) { const p = livePose(c, robot(), opts(c, { now: t })); necks.add(Math.round(p.neck * 10)); blinks.add(p.blink); }
  assert.ok(necks.size > 5, "le cou s'étire et se rétracte");
  assert.ok(blinks.has(1) && blinks.has(0.1), "il cligne de temps en temps");
});

test("pose : le saut allonge le cou et allume le propulseur ; la poussée serre les pinces et penche le corps", () => {
  const c = "RUNNER";
  const jump = livePose(c, robot({ onGround: false, vy: -100 }), opts(c));
  assert.equal(jump.neck, 1); assert.ok(jump.boost > 0);
  const push = livePose(c, robot({ vx: 48 }), opts(c, { pushing: true }));
  assert.ok(push.grip > 0.8 && push.lean > 0.15);
  assert.equal(livePose(c, robot({ vx: 48 }), opts(c)).grip < 0.5, true);
});

test("pose : cadavre = robot ÉTEINT (tête baissée), déterministe d'après l'identifiant, différent selon le corps", () => {
  const a = deadPose(7, "RUNNER"), b = deadPose(7, "RUNNER");
  assert.deepEqual(a, b);
  assert.equal(a.mode, "dead");
  assert.equal(a.glow, 0);
  assert.notEqual(deadPose(7, "RUNNER").facing, deadPose(8, "RUNNER").facing);
  assert.ok(a.headTilt > deadPose(7, "SHIELD").headTilt, "le BLINDÉ garde la tête moins penchée");
  assert.equal(a.blink, 0);                                  // paupières closes
});

// ===================== DESSIN DES ROBOTS =====================
test("robots : tous les corps, dans toutes les poses, vivants ou éteints, sans erreur ni shadowBlur", () => {
  const ctx = mockCtx();
  for (const c of ["RUNNER", "SHIELD", "ATTRACTOR", "VACUUM"]) {
    for (const o of [{}, { vx: SPEED[c] }, { onGround: false, vy: -90 }, { onGround: false, vy: 90 }]) {
      for (const flip of [false, true]) drawBot(ctx, 100, 200, c, livePose(c, robot(o), opts(c, { gliding: c === "ATTRACTOR" })), { flip, sx: 1.05, sy: 0.95, now: 500, id: 3 });
    }
    drawBot(ctx, 100, 200, c, deadPose(4, c), { now: 500, id: 4 });
  }
  assert.equal(ctx.__log.sets.shadowBlur, undefined);
  assert.equal(ctx.__log.sets.filter, undefined);
  assert.ok(ctx.__log.composite.has("lighter"));            // halo néon additif
});

test("robots : un cadavre n'émet aucune lumière (néon éteint) ; un robot vivant, si", () => {
  const dead = mockCtx(); drawBot(dead, 50, 100, "RUNNER", deadPose(1, "RUNNER"), { now: 1, id: 1 });
  assert.equal(dead.__log.composite.has("lighter"), false);
  const alive = mockCtx(); drawBot(alive, 50, 100, "RUNNER", livePose("RUNNER", robot(), opts("RUNNER")), { now: 1, id: 1 });
  assert.equal(alive.__log.composite.has("lighter"), true);
});

// ===================== DÉCOR =====================
const canvasFactory = (counter) => (w, h) => { counter.n++; const log = { calls: {}, total: 0, sets: {}, composite: new Set() }; return { width: w, height: h, getContext: () => mockCtx(log), __log: log }; };

test("décor : fond et terrain sont des canvas haute résolution (2x), déterministes pour un niveau donné, différents d'un niveau à l'autre", () => {
  const cnt = { n: 0 };
  const f = canvasFactory(cnt);
  const a1 = buildBackground(f, load("party-01")), a2 = buildBackground(f, load("party-01")), b = buildBackground(f, load("lab-01"));
  assert.deepEqual([a1.width, a1.height], [2560, 1440]);                  // 2x : net même quand la caméra zoome
  assert.deepEqual([buildBackground(f, load("party-01"), 1).width], [1280]); // l'échelle est réglable
  assert.deepEqual(a1.__log.calls, a2.__log.calls);                       // même niveau : mêmes dessins
  assert.notDeepEqual(a1.__log.calls, b.__log.calls);                     // autre niveau : autre skyline
  const t = buildTerrain(f, load("party-01"));
  assert.deepEqual([t.width, t.height], [2560, 1440]);
  assert.ok(t.__log.total > 100);
});

test("décor : dessiné UNE fois par niveau (mis en cache), pas à chaque image", () => {
  const cnt = { n: 0 };
  const r = createRenderer(mockCtx(), { createCanvas: canvasFactory(cnt) });
  const level = load("party-01");
  const st = createGame(level, []);
  const afterInit = cnt.n;
  r.draw(st, level, 0);
  const afterFirst = cnt.n;
  assert.ok(afterFirst - afterInit >= 2);                                // fond + terrain (+ icônes de l'interface, pré-rendues)
  for (let i = 1; i < 30; i++) r.draw(st, level, i * 16.7);
  assert.equal(cnt.n, afterFirst);                                        // plus aucune création
  const other = load("demo-01");
  r.draw(createGame(other, []), other, 0);
  assert.equal(cnt.n, afterFirst + 2);                                    // un autre niveau a son propre décor
});

// ===================== BUDGET DE DESSIN =====================
test("performance : le nombre d'appels de dessin par image reste raisonnable pour un téléphone milieu de gamme", () => {
  const log = { calls: {}, total: 0, sets: {}, composite: new Set() };
  const cnt = { n: 0 };
  const r = createRenderer(mockCtx(log), { createCanvas: canvasFactory(cnt) });
  const level = load("party-01");
  const st = createGame(level, []);
  for (let t = 0; t < 120; t++) {
    const ev = [];
    stepGame(st, level, INPUT.RIGHT | (t % 40 < 2 ? INPUT.JUMP : 0), ev);
    r.consume(ev);
    r.draw(st, level, t * 16.7);
  }
  log.total = 0; log.calls = {};
  const N = 60;
  for (let t = 0; t < N; t++) { const ev = []; stepGame(st, level, INPUT.RIGHT, ev); r.consume(ev); r.draw(st, level, 3000 + t * 16.7); }
  const perFrame = log.total / N;
  assert.ok(perFrame < 1500, `${Math.round(perFrame)} appels par image`);
  assert.ok((log.calls.drawImage || 0) / N < 80, `${(log.calls.drawImage || 0) / N} drawImage/image`);
});

test("rendu : tous les niveaux se dessinent dans tous les états sans toucher à l'état", () => {
  for (const name of ["trio-01", "party-01", "demo-01", "mvp-01", "lab-01"]) {
    const level = load(name);
    const r = createRenderer(mockCtx(), { createCanvas: canvasFactory({ n: 0 }) });
    const st = createGame(level, []);
    for (let t = 0; t < 900; t++) {
      const ev = [];
      stepGame(st, level, ((t >> 5) % 5 === 4 ? INPUT.LEFT : INPUT.RIGHT) | (t % 41 < 2 ? INPUT.JUMP : 0) | (t % 263 === 262 ? INPUT.SUICIDE : 0) | (t % 97 === 0 ? INPUT.SWAP : 0), ev);
      r.consume(ev);
      if (t % 9 === 0) { const h = hashState(st); r.draw(st, level, t * 16.7); assert.equal(hashState(st), h, name); }
    }
  }
});
