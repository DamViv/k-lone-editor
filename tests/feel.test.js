import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createAudio } from "../src/platform/audio.js";
import { createRenderer } from "../src/render/renderer.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { hashState } from "../src/core/state.js";

// ---------- faux contexte audio ----------
function fakeAudioWin(opts = {}) {
  const log = { osc: 0, noise: 0, resume: 0, created: 0 };
  let now = 0;
  const param = () => ({ value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  class AC {
    constructor() { log.created++; this.currentTime = 0; this.state = "suspended"; this.destination = {}; this.sampleRate = 8000; }
    resume() { log.resume++; this.state = "running"; }
    createGain() { return { gain: param(), connect() {} }; }
    createOscillator() { log.osc++; return { type: "", frequency: param(), connect() {}, start() {}, stop() {} }; }
    createBiquadFilter() { return { type: "", frequency: param(), connect() {} }; }
    createBufferSource() { log.noise++; return { buffer: null, connect() {}, start() {}, stop() {} }; }
    createBuffer(c, l) { return { getChannelData: () => new Float32Array(l) }; }
  }
  const win = { performance: { now: () => now }, ...(opts.noAudio ? {} : { AudioContext: AC }) };
  return { win, log, advance: (ms) => { now += ms; } };
}
const ALL_EVENTS = [
  { type: "jump" }, { type: "landed", speed: 300 }, { type: "robotDied", cause: "TRAP" }, { type: "robotDied", cause: "SELF" },
  { type: "robotSpawned" }, { type: "reprintStarted" }, { type: "carcassDestroyed", reason: "PURGE" }, { type: "carcassDestroyed", reason: "QUOTA" },
  { type: "trapChanged", trapType: "CRUMBLE", state: "ARMED" }, { type: "trapChanged", trapType: "CRUMBLE", state: "DONE" },
  { type: "trapChanged", trapType: "LASER", state: "ARMED" }, { type: "trapChanged", trapType: "LASER", state: "ACTIVE" },
  { type: "laserMode", mode: "WARN" }, { type: "laserMode", mode: "DEADLY" }, { type: "plateChanged", pressed: true }, { type: "plateChanged", pressed: false },
  { type: "doorChanged", open: true }, { type: "doorChanged", open: false }, { type: "checkpointReached" }, { type: "gravityFlipped" },
  { type: "cleanerAlert" }, { type: "cleanerState", state: "CLEANING" }, { type: "triggerFired" }, { type: "levelWon" }, { type: "inconnu" },
  { type: "chassisSelected", chassis: "VACUUM" }, { type: "printerSelected", index: 0 }, { type: "printerSelected", index: 2 }, { type: "uiDenied" }, { type: "plateLock", locked: false }, { type: "plateLock", locked: true }, { type: "gateEnter", kind: "PORTAL" }, { type: "gateEnter", kind: "INVERTER" }, { type: "gateExit", kind: "PORTAL" }, { type: "gateExit", kind: "INVERTER" }, { type: "gateWarp" }, { type: "gateBlocked" },
];

test("audio : aucun son avant le 1er geste (déblocage), puis les sons partent", () => {
  const { win, log } = fakeAudioWin();
  const a = createAudio(win);
  a.play([{ type: "robotDied", cause: "TRAP" }]);
  assert.equal(log.osc + log.noise, 0);
  assert.equal(a.isUnlocked(), false);
  a.unlock();
  assert.equal(a.isUnlocked(), true);
  assert.equal(log.resume, 1);                            // le contexte "suspended" est repris
  a.play([{ type: "robotDied", cause: "TRAP" }]);
  assert.ok(log.osc >= 2 && log.noise >= 1);
  a.unlock();
  assert.equal(log.created, 1);                           // idempotent : un seul contexte
});

test("audio : TOUS les types d'événements sont gérés sans erreur (et les inconnus ignorés)", () => {
  const { win, log, advance } = fakeAudioWin();
  const a = createAudio(win);
  a.unlock();
  for (const e of ALL_EVENTS) { a.play([e]); advance(100); }
  assert.ok(log.osc > 20);
});

test("audio : mute coupe tout, puis réactive", () => {
  const { win, log } = fakeAudioWin();
  const a = createAudio(win);
  a.unlock();
  assert.equal(a.toggleMute(), true);
  a.play([{ type: "levelWon" }]);
  assert.equal(log.osc, 0);
  assert.equal(a.toggleMute(), false);
  a.play([{ type: "levelWon" }]);
  assert.equal(log.osc, 4);                               // l'arpège : 4 notes
});

test("audio : anti-doublon (même son dans la même image) puis rejouable après 25 ms", () => {
  const { win, log, advance } = fakeAudioWin();
  const a = createAudio(win);
  a.unlock();
  a.play([{ type: "jump" }, { type: "jump" }]);
  assert.equal(log.osc, 1);
  advance(30);
  a.play([{ type: "jump" }]);
  assert.equal(log.osc, 2);
});

test("audio : sans AudioContext disponible, rien ne plante", () => {
  const { win } = fakeAudioWin({ noAudio: true });
  const a = createAudio(win);
  a.unlock();
  a.play(ALL_EVENTS);
  assert.equal(a.isUnlocked(), false);
});

// ---------- rendu : sensations ----------
function mockCtx() {
  const log = { calls: {}, sets: {}, composite: new Set() };
  const target = {};
  const ctx = new Proxy(target, {
    get(_t, prop) {
      if (prop === "__log") return log;
      if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
      if (prop === "measureText") return () => ({ width: 10 });
      if (prop in target) return target[prop];
      return (...args) => { log.calls[prop] = (log.calls[prop] || 0) + 1; };
    },
    set(_t, prop, value) {
      log.sets[prop] = (log.sets[prop] || 0) + 1;
      if (prop === "globalCompositeOperation") log.composite.add(value);
      target[prop] = value;
      return true;
    },
  });
  return ctx;
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });
const load = (n) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8")));

test("rendu : un tremblement démarre à la mort, fait translater le monde, puis s'éteint tout seul", () => {
  const level = load("demo-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const state = createGame(level, []);
  assert.equal(r.getShake(), 0);
  r.consume([{ type: "robotDied", cause: "TRAP", x: 100, y: 100, w: 384, h: 640 }]);
  assert.ok(r.getShake() >= 9);
  const t0 = ctx.__log.calls.translate || 0;
  r.draw(state, level, 0);
  assert.ok((ctx.__log.calls.translate || 0) > t0, "le monde a bougé");
  for (let i = 1; i <= 60; i++) r.draw(state, level, i * 16.7);   // 1 seconde
  assert.equal(r.getShake(), 0);
});

test("rendu : un faible atterrissage ne fait pas trembler, une grosse chute oui", () => {
  const r = createRenderer(mockCtx(), { createCanvas });
  r.consume([{ type: "landed", speed: 16 * 2, x: 0, y: 0, w: 384, h: 640 }]);
  assert.equal(r.getShake(), 0);
  r.consume([{ type: "landed", speed: 16 * 13, x: 0, y: 0, w: 384, h: 640 }]);
  assert.ok(r.getShake() > 0);
});

test("rendu : le niveau de démo (portes, plaques, lasers pulsés, checkpoints) se dessine dans tous les états, sans toucher à l'état", () => {
  const level = load("demo-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const events = [];
  const state = createGame(level, events);
  for (let t = 0; t < 2400; t++) {
    const ev = [];
    const inp = ((t >> 5) % 5 === 4 ? INPUT.LEFT : INPUT.RIGHT) | (t % 41 < 2 ? INPUT.JUMP : 0) | (t % 263 === 262 ? INPUT.SUICIDE : 0);
    stepGame(state, level, inp, ev);
    r.consume(ev);
    if (t % 6 === 0) { const h = hashState(state); r.draw(state, level, t * 16.7); assert.equal(hashState(state), h); }
  }
  assert.ok(ctx.__log.composite.has("lighter"));
  assert.equal(ctx.__log.sets.shadowBlur, undefined);
  assert.equal(ctx.__log.sets.filter, undefined);
});

test("rendu : porte fermée et ouverte, laser en tous modes, pointes rétractées : aucun plantage", () => {
  const level = load("demo-01");
  const r = createRenderer(mockCtx(), { createCanvas });
  const state = createGame(level, []);
  for (const doorState of ["CLOSED", "OPEN"]) {
    for (const mode of ["SAFE", "WARN", "DEADLY", "OFF"]) {
      level.traps.forEach((t, i) => { if (t.type === "DOOR") state.traps[i].state = doorState; if (t.type === "LASER") state.traps[i].mode = mode; if (t.type === "SPIKES") state.traps[i].powered = mode === "OFF"; });
      state.plates[0].pressed = mode === "OFF";
      r.draw(state, level, 123);
    }
  }
  assert.ok(true);
});

test("rendu : le niveau à 3 corps (silhouettes, aura du PLANEUR, plaque lourde, interface du roster) se dessine sans toucher à l'état", () => {
  const level = load("party-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const events = [];
  const state = createGame(level, events);
  for (let t = 0; t < 3000; t++) {
    const ev2 = [];
    const inp = ((t >> 5) % 5 === 4 ? INPUT.LEFT : INPUT.RIGHT) | (t % 41 < 2 ? INPUT.JUMP : 0) | (t % 263 === 262 ? INPUT.SUICIDE : 0) | (t % 97 === 0 ? INPUT.SWAP : 0);
    stepGame(state, level, inp, ev2);
    r.consume(ev2);
    if (t % 7 === 0) { const h = hashState(state); r.draw(state, level, t * 16.7); assert.equal(hashState(state), h); }
  }
  assert.ok(ctx.__log.composite.has("lighter"));
  assert.equal(ctx.__log.sets.shadowBlur, undefined);
  assert.equal(ctx.__log.sets.filter, undefined);
});

test("rendu : cadavres de chaque corps, robot qui plane, gravité inversée : aucun plantage", () => {
  const level = load("party-01");
  const r = createRenderer(mockCtx(), { createCanvas });
  const state = createGame(level, []);
  for (const k of ["RUNNER", "SHIELD", "ATTRACTOR"]) {
    state.carcasses.push({ id: 100 + state.carcasses.length, chassis: k, x: 3000 + state.carcasses.length * 500, y: 10000, w: 384, h: 640, bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 });
  }
  for (const k of ["RUNNER", "SHIELD", "ATTRACTOR"]) {
    for (const gd of [1, -1]) { state.robot.chassis = k; state.gravityDir = gd; state.robot.onGround = false; state.robot.vy = gd * 100; r.draw(state, level, 50); }
  }
  r.consume([{ type: "chassisSelected", chassis: "SHIELD" }]);
  r.draw(state, level, 100);
  assert.ok(true);
});
