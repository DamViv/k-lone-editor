import test from "node:test";
import assert from "node:assert/strict";
import { computeLayout, backingSize } from "../src/platform/scale.js";
import { controlsReserve, buttonSize } from "../src/platform/controls.js";
import { createStepper, startLoop, TICK_MS } from "../src/platform/loop.js";
import { createInput, KEY_ACTIONS } from "../src/platform/input.js";
import { createApp } from "../src/platform/app.js";
import { INPUT } from "../src/core/input.js";
import { hashState } from "../src/core/state.js";
import demo from "../levels/demo-01.json" with { type: "json" };
import mvp from "../levels/mvp-01.json" with { type: "json" };
import fs from "node:fs";
import lab from "../levels/lab-01.json" with { type: "json" };
import { REPRINT_TICKS } from "../src/core/constants.js";
import { BAR_H } from "../src/platform/topbar.js";
import { stationJson } from "./helpers/stations.js";

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

// ===================== MISE À L'ÉCHELLE =====================
test("échelle : écran 16:9 -> pas de bandes ; écran large -> bandes latérales centrées", () => {
  let l = computeLayout(1280, 720, NO_INSETS);
  assert.deepEqual([l.scale, l.cssW, l.cssH, l.left, l.top], [1, 1280, 720, 0, 0]);
  l = computeLayout(2560, 1440, NO_INSETS);
  assert.equal(l.scale, 2);
  l = computeLayout(2000, 720, NO_INSETS);                 // plus large que 16:9
  assert.equal(l.cssH, 720);
  assert.equal(l.left, (2000 - 1280) / 2);
  l = computeLayout(1280, 1000, NO_INSETS);                // plus haut que 16:9
  assert.equal(l.top, (1000 - 720) / 2);
});

test("échelle : les safe areas (encoche) sont respectées", () => {
  const l = computeLayout(2400, 1080, { top: 0, right: 48, bottom: 20, left: 90 }); // téléphone avec encoche à gauche
  assert.ok(l.left >= 90, "le jeu ne passe pas sous l'encoche");
  assert.ok(l.left + l.cssW <= 2400 - 48 + 1e-9);
  assert.ok(l.top + l.cssH <= 1080 - 20 + 1e-9);
  assert.ok(Math.abs(l.cssW / l.cssH - 16 / 9) < 1e-9);
});

test("échelle : fenêtre minuscule ou nulle ne casse rien", () => {
  const l = computeLayout(0, 0, { top: 10, right: 10, bottom: 10, left: 10 });
  assert.ok(Number.isFinite(l.scale) && l.scale > 0);
});

test("surface de dessin : DPR plafonné à 2 (téléphone milieu de gamme)", () => {
  const l = computeLayout(1280, 720, NO_INSETS);
  assert.deepEqual(backingSize(l, 3), { width: 2560, height: 1440 });
  assert.deepEqual(backingSize(l, 1), { width: 1280, height: 720 });
  assert.deepEqual(backingSize(l, undefined), { width: 1280, height: 720 });
});

// ===================== BOUCLE À PAS FIXE =====================
test("boucle : 60 ticks par seconde quelle que soit la cadence d'affichage", () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    let ticks = 0;
    const s = createStepper({ step: () => { ticks++; } });
    const frame = 1000 / hz;
    for (let i = 0; i < hz * 10; i++) s.advance(frame);   // 10 s
    assert.ok(Math.abs(ticks - 600) <= 1, `${hz} Hz -> ${ticks} ticks`);
  }
});

test("boucle : un gros retard est plafonné (pas de spirale de la mort)", () => {
  let ticks = 0;
  const s = createStepper({ step: () => { ticks++; } });
  s.advance(5000);
  assert.ok(ticks <= Math.ceil(100 / TICK_MS));
  ticks = 0;
  s.advance(-50);                                          // temps négatif ignoré
  assert.equal(ticks, 0);
});

test("startLoop : enchaîne les images, resetClock évite le rattrapage, stop arrête", () => {
  let cb = null, ticks = 0, renders = 0;
  const loop = startLoop({ step: () => { ticks++; }, render: () => { renders++; }, raf: (f) => { cb = f; return 1; } });
  let t = 1000;
  cb(t);                                  // 1re image : pas de tick (référence)
  assert.equal(ticks, 0);
  for (let i = 0; i < 60; i++) { t += TICK_MS; cb(t); }
  assert.ok(Math.abs(ticks - 60) <= 1);
  loop.resetClock();
  t += 60000; cb(t);                      // retour après une minute d'absence
  assert.equal(ticks >= 60 && ticks <= 61, true);
  const r = renders;
  loop.stop();
  cb(t + 16);
  assert.equal(renders, r);
});

// ===================== ENTRÉES =====================
const ev = (type, props = {}) => Object.assign(new Event(type), props);
function fakeButton() {
  const el = new EventTarget();
  const cls = new Set();
  el.classList = { toggle(c, f) { (f === undefined ? !cls.has(c) : f) ? cls.add(c) : cls.delete(c); }, contains: (c) => cls.has(c) };
  el.setPointerCapture = () => {};
  return el;
}

test("clavier : flèches, WASD/ZQSD (par position), espace ; deux touches pour une même action", () => {
  const win = new EventTarget();
  const input = createInput(win);
  win.dispatchEvent(ev("keydown", { code: "ArrowRight" }));
  win.dispatchEvent(ev("keydown", { code: "Space" }));
  assert.equal(input.mask(), INPUT.RIGHT | INPUT.JUMP);
  win.dispatchEvent(ev("keydown", { code: "ArrowUp" }));      // 2e touche "saut"
  win.dispatchEvent(ev("keyup", { code: "Space" }));
  assert.equal(input.mask() & INPUT.JUMP, INPUT.JUMP);        // ArrowUp tient encore le saut
  win.dispatchEvent(ev("keyup", { code: "ArrowUp" }));
  win.dispatchEvent(ev("keyup", { code: "ArrowRight" }));
  assert.equal(input.mask(), 0);
  for (const [code, action] of Object.entries({ KeyA: "left", KeyD: "right", KeyW: "jump", KeyX: "die" })) assert.equal(KEY_ACTIONS[code], action);
});

test("clavier : perte de focus relâche tout (pas de touche coincée)", () => {
  const win = new EventTarget();
  const input = createInput(win);
  win.dispatchEvent(ev("keydown", { code: "ArrowLeft" }));
  assert.equal(input.mask(), INPUT.LEFT);
  win.dispatchEvent(ev("blur"));
  assert.equal(input.mask(), 0);
});

test("touches 'une fois' : R recommence, ignoré en répétition automatique", () => {
  const win = new EventTarget();
  const input = createInput(win);
  let n = 0;
  input.onTap("restart", () => n++);
  win.dispatchEvent(ev("keydown", { code: "KeyR" }));
  win.dispatchEvent(ev("keydown", { code: "KeyR", repeat: true }));
  assert.equal(n, 1);
});

test("tactile MULTITOUCH : gauche + saut simultanés, relâcher un doigt garde l'autre", () => {
  const win = new EventTarget();
  const input = createInput(win);
  const left = fakeButton(), jump = fakeButton(), die = fakeButton();
  input.bindHold(left, "left"); input.bindHold(jump, "jump"); input.bindHold(die, "die");
  left.dispatchEvent(ev("pointerdown", { pointerId: 1 }));
  jump.dispatchEvent(ev("pointerdown", { pointerId: 2 }));
  assert.equal(input.mask(), INPUT.LEFT | INPUT.JUMP);
  assert.equal(left.classList.contains("on"), true);
  die.dispatchEvent(ev("pointerdown", { pointerId: 3 }));
  assert.equal(input.mask(), INPUT.LEFT | INPUT.JUMP | INPUT.SUICIDE);
  left.dispatchEvent(ev("pointerup", { pointerId: 1 }));
  assert.equal(input.mask(), INPUT.JUMP | INPUT.SUICIDE);
  assert.equal(left.classList.contains("on"), false);
  jump.dispatchEvent(ev("pointercancel", { pointerId: 2 }));  // doigt volé par le système
  die.dispatchEvent(ev("lostpointercapture", { pointerId: 3 }));
  assert.equal(input.mask(), 0);
});

test("tactile + clavier se combinent sur la même action", () => {
  const win = new EventTarget();
  const input = createInput(win);
  const jump = fakeButton();
  input.bindHold(jump, "jump");
  jump.dispatchEvent(ev("pointerdown", { pointerId: 1 }));
  win.dispatchEvent(ev("keydown", { code: "Space" }));
  jump.dispatchEvent(ev("pointerup", { pointerId: 1 }));
  assert.equal(input.mask(), INPUT.JUMP);                    // le clavier tient encore
});

// ===================== APPLICATION (faux DOM) =====================
class FakeEl extends EventTarget {
  constructor(tag = "div") {
    super();
    this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = "";
    this._cls = new Set(); this._attrs = {};
    this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c) };
    this.width = 0; this.height = 0;
  }
  appendChild(c) { this.children.push(c); return c; }
  setAttribute(k, v) { this._attrs[k] = v; }
  setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
  getContext() { return this.ctx; }
}
function mockCtx() {
  const target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return () => {};
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
function makeEnv({ w = 2400, h = 1080, insets = ["0px", "0px", "0px", "0px"], search = "", touch = 0, audio = false } = {}) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const controls = new FakeEl("div");
  const els = { game: canvas, controls };
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    getElementById: (id) => els[id],
    createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; },
    body: new FakeEl("body"),
  });
  let raf = null;
  const win = Object.assign(new EventTarget(), {
    innerWidth: w, innerHeight: h, devicePixelRatio: 2, document: doc,
    location: { search }, navigator: { maxTouchPoints: touch },
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ paddingTop: insets[0], paddingRight: insets[1], paddingBottom: insets[2], paddingLeft: insets[3] }),
    requestAnimationFrame: (cb) => { raf = cb; return 1; },
    cancelAnimationFrame: () => {},
  });
  win.vibrations = [];
  win.navigator.vibrate = (ms) => { win.vibrations.push(ms); return true; };
  win.performance = { now: () => 0 };
  if (audio) {
    const log = { osc: 0, created: 0 };
    const param = () => ({ value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
    win.AudioContext = class { constructor() { log.created++; this.currentTime = 0; this.state = "running"; this.destination = {}; this.sampleRate = 8000; }
      createGain() { return { gain: param(), connect() {} }; } createOscillator() { log.osc++; return { type: "", frequency: param(), connect() {}, start() {}, stop() {} }; }
      createBiquadFilter() { return { type: "", frequency: param(), connect() {} }; } createBufferSource() { return { connect() {}, start() {}, stop() {} }; }
      createBuffer(c, l) { return { getChannelData: () => new Float32Array(l) }; } };
    win.audioLog = log;
  }
  let t = 0;
  return { win, doc, canvas, controls, frames(n) { for (let i = 0; i < n; i++) { t += TICK_MS; raf(t); } } };
}

/** Donne une géométrie aux boutons du faux DOM : ◀ ▶ à gauche, dynamite et saut à droite, tous alignés (comme la vraie mise en page). */
function placePads(app) {
  const set = (el, x, y, w) => { el.getBoundingClientRect = () => ({ left: x, top: y, width: w, height: w }); };
  const b = app.controls.buttons;
  set(b.left, 20, 300, 70); set(b.right, 102, 300, 70); set(b.die, 1000, 300, 70); set(b.jump, 1082, 300, 70);
}
const padOf = (app, name) => (name === "left" || name === "right" ? app.controls.groups.left : app.controls.groups[name]);   // ◀ ▶ ensemble ; ▲ et ⏻ ont chacun leur groupe
const centerOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
/** Pose un doigt SUR le bouton (au centre), à la manière d'un vrai toucher. */
function press(app, name, pid, dx = 0, dy = 0) {
  const c = centerOf(app.controls.buttons[name]);
  padOf(app, name).dispatchEvent(ev("pointerdown", { pointerId: pid, clientX: c.x + dx, clientY: c.y + dy }));
}
const lift = (app, name, pid) => padOf(app, name).dispatchEvent(ev("pointerup", { pointerId: pid }));

test("app : démarre, avance à 60 ticks/s, clavier et tactile pilotent le robot", () => {
  const env = makeEnv({ touch: 5 });                                          // écran tactile : les commandes (dont ⏻) sont affichées
  const app = createApp({ window: env.win, document: env.doc }, { mvp, lab }, { order: ["mvp", "lab"] });
  app.start();
  env.frames(1);
  env.frames(60);
  assert.ok(Math.abs(app.getState().tick - 60) <= 1);
  const x0 = app.getState().robot.x;
  env.win.dispatchEvent(ev("keydown", { code: "ArrowRight" }));
  env.frames(30);
  assert.ok(app.getState().robot.x > x0);
  env.win.dispatchEvent(ev("keyup", { code: "ArrowRight" }));
  // bouton tactile d'autodestruction
  const die = app.controls.buttons.die;
  placePads(app);
  press(app, "die", 7);
  env.frames(2);
  lift(app, "die", 7);
  assert.equal(app.getState().deaths, 1);
  assert.equal(app.controls.isDieVisible(), false, "caché pendant la réimpression : il ne sert à rien");
  assert.equal(app.controls.groups.die.classList.contains("hidden"), true);
  env.frames(REPRINT_TICKS + 6);
  assert.ok(app.getState().robot);
  assert.equal(app.controls.isDieVisible(), true, "de retour avec le robot");
  assert.ok(die);
});

test("app : mise à l'échelle, safe areas et DPR appliqués au canvas ; resize recalcule", () => {
  const env = makeEnv({ w: 2400, h: 1080, insets: ["0px", "48px", "20px", "90px"] });
  const app = createApp({ window: env.win, document: env.doc }, { mvp, lab });
  const l = app.getLayout();
  assert.ok(l.left >= 90);
  assert.equal(env.canvas.style.left, l.left + "px");
  assert.equal(env.canvas.width, Math.round(l.cssW * 2));    // DPR 2
  env.win.innerWidth = 1280; env.win.innerHeight = 720;
  env.win.dispatchEvent(ev("resize"));
  assert.ok(app.getLayout().scale < l.scale);
});

test("app : niveaux (1/2, ?level=), recommencer (R et bouton), bascule des boutons (T)", () => {
  const env = makeEnv({ search: "?level=lab" });
  const app = createApp({ window: env.win, document: env.doc }, { mvp, lab }, { order: ["mvp", "lab"] });
  assert.equal(app.getLevel().id, "lab-01");
  env.win.dispatchEvent(ev("keydown", { code: "Digit1" }));
  assert.equal(app.getLevel().id, "mvp-01");
  app.start(); env.frames(1); env.frames(30);
  assert.ok(app.getState().tick > 0);
  env.win.dispatchEvent(ev("keydown", { code: "KeyR" }));                       // R recommence le niveau
  assert.equal(app.getState().tick, 0);
  env.win.dispatchEvent(ev("keydown", { code: "Digit2" }));
  assert.equal(app.getLevel().id, "lab-01");
  // affichage des gros boutons : masqués sur un écran non tactile, bascule avec T
  const pads = [app.controls.groups.left, app.controls.groups.jump];                     // ◀ ▶ et ▲ (⏻ suit son propre réglage)
  assert.equal(pads.length, 2);
  assert.equal(pads.every((p) => p.classList.contains("hidden")), true);
  env.win.dispatchEvent(ev("keydown", { code: "KeyT" }));
  assert.equal(pads.every((p) => p.classList.contains("hidden")), false);
  const touch = createApp({ window: makeEnv({ touch: 5 }).win, document: makeEnv({ touch: 5 }).doc }, { mvp, lab });
  assert.equal(touch.controls.root.children.some((c) => c.className.includes("pad-left") && !c.classList.contains("hidden")), true);
});

test("app : même suite d'entrées = même partie (déterminisme de bout en bout)", () => {
  const run = () => {
    const env = makeEnv();
    const app = createApp({ window: env.win, document: env.doc }, { mvp, lab });
    app.start(); env.frames(1);
    for (let i = 0; i < 20; i++) {
      env.win.dispatchEvent(ev("keydown", { code: "ArrowRight" }));
      env.win.dispatchEvent(ev("keydown", { code: "Space" }));
      env.frames(15);
      env.win.dispatchEvent(ev("keyup", { code: "Space" }));
      env.frames(20);
      if (i % 5 === 4) { env.win.dispatchEvent(ev("keydown", { code: "KeyX" })); env.frames(2); env.win.dispatchEvent(ev("keyup", { code: "KeyX" })); }
    }
    return hashState(app.getState());
  };
  assert.equal(run(), run());
});

test("app : 3 niveaux (touches 1/2/3), ordre par défaut = le premier fourni", () => {
  const env = makeEnv();
  const app = createApp({ window: env.win, document: env.doc }, { demo, mvp, lab }, { order: ["demo", "mvp", "lab"] });
  assert.equal(app.getLevel().id, "demo-01");
  env.win.dispatchEvent(ev("keydown", { code: "Digit2" })); assert.equal(app.getLevel().id, "mvp-01");
  env.win.dispatchEvent(ev("keydown", { code: "Digit3" })); assert.equal(app.getLevel().id, "lab-01");
  env.win.dispatchEvent(ev("keydown", { code: "Digit1" })); assert.equal(app.getLevel().id, "demo-01");
  assert.equal(app.getLevel().id, "demo-01");
});

test("app : le son se débloque au 1er geste, la mort le déclenche, M coupe le son, le téléphone vibre", () => {
  const env = makeEnv({ audio: true });
  const app = createApp({ window: env.win, document: env.doc }, { demo, mvp, lab }, { order: ["demo", "mvp", "lab"] });
  app.start(); env.frames(1);
  assert.equal(app.audio.isUnlocked(), false);            // pas de son avant un geste
  env.win.dispatchEvent(ev("keydown", { code: "ArrowRight" }));
  assert.equal(app.audio.isUnlocked(), true);
  assert.equal(env.win.audioLog.created, 1);
  env.frames(5);
  env.win.dispatchEvent(ev("keydown", { code: "KeyX" }));
  env.frames(2);
  assert.equal(app.getState().deaths, 1);
  assert.ok(env.win.audioLog.osc > 0, "la mort produit du son");
  assert.deepEqual(env.win.vibrations, [30]);             // une vibration à la mort
  env.win.dispatchEvent(ev("keyup", { code: "KeyX" }));
  env.win.dispatchEvent(ev("keydown", { code: "KeyM" }));
  assert.equal(app.audio.isMuted(), true);
  const before = env.win.audioLog.osc;
  env.frames(40);
  env.win.dispatchEvent(ev("keydown", { code: "KeyX" })); env.frames(2);
  assert.equal(env.win.audioLog.osc, before);             // muet : plus aucun nouvel oscillateur
});

test("app : le premier toucher (pointerdown) débloque aussi le son", () => {
  const env = makeEnv({ audio: true, touch: 5 });
  const app = createApp({ window: env.win, document: env.doc }, { demo, mvp, lab });
  assert.equal(app.audio.isUnlocked(), false);
  env.doc.dispatchEvent(ev("pointerdown", { pointerId: 1 }));
  assert.equal(app.audio.isUnlocked(), true);
});

test("app : 4 niveaux (1-4) et choix du prochain corps (touche E / Tab, boutons de robots dans la barre seulement s'il y a plusieurs corps", () => {
  const env = makeEnv();
  const party = JSON.parse(fs.readFileSync(new URL("../levels/party-01.json", import.meta.url), "utf8"));
  const app = createApp({ window: env.win, document: env.doc }, { party, demo, mvp, lab }, { order: ["party", "demo", "mvp", "lab"] });
  assert.equal(app.getLevel().id, "party-01");
  app.bar.update(app.getState(), app.getLevel(), 1);
  assert.equal(app.bar.parts.robotsBox.classList.contains("hidden"), false);          // 3 corps : les boutons de robots sont dans la barre
  assert.equal(app.getState().nextChassis, "RUNNER");
  env.win.dispatchEvent(ev("keydown", { code: "KeyE" }));
  env.win.dispatchEvent(ev("keyup", { code: "KeyE" }));
  app.start(); env.frames(1); env.frames(3);
  assert.equal(app.getState().nextChassis, "SHIELD");                                  // la touche E (relâchée) choisit le BLINDÉ
  app.bar.buttons.robots[2].dispatchEvent(ev("pointerdown", { pointerId: 9 }));         // bouton de robot de la barre : le 3e corps
  env.frames(3);
  assert.equal(app.getState().nextChassis, "ATTRACTOR");
  env.win.dispatchEvent(ev("keydown", { code: "Tab" }));
  env.frames(3);
  env.win.dispatchEvent(ev("keyup", { code: "Tab" }));
  assert.equal(app.getState().nextChassis, "RUNNER");
  env.win.dispatchEvent(ev("keydown", { code: "Digit2" }));
  assert.equal(app.getLevel().id, "demo-01");
  app.bar.update(app.getState(), app.getLevel(), 1);
  assert.equal(app.bar.parts.robotsBox.classList.contains("hidden"), true);           // 1 seul corps : plus rien à choisir
  env.win.dispatchEvent(ev("keydown", { code: "Digit4" }));
  assert.equal(app.getLevel().id, "lab-01");
  env.win.dispatchEvent(ev("keydown", { code: "Digit1" }));
  assert.equal(app.getLevel().id, "party-01");
});

test("audio : le choix d'un corps joue un son propre à chaque corps", () => {
  const env = makeEnv({ audio: true });
  const party = JSON.parse(fs.readFileSync(new URL("../levels/party-01.json", import.meta.url), "utf8"));
  const app = createApp({ window: env.win, document: env.doc }, { party }, {});
  app.start(); env.frames(1);
  env.win.dispatchEvent(ev("keydown", { code: "KeyE" }));
  env.frames(3);
  assert.ok(env.win.audioLog.osc >= 2);
});

test("entrées : un appui plus court qu'un tick est mémorisé (vu exactement une fois), un appui maintenu continue", () => {
  const win = new EventTarget();
  const input = createInput(win);
  win.dispatchEvent(ev("keydown", { code: "Space" }));
  win.dispatchEvent(ev("keyup", { code: "Space" }));       // relâché AVANT le prochain tick
  assert.equal(input.mask(), INPUT.JUMP);                   // le tick voit quand même l'appui
  assert.equal(input.mask(), 0);                            // mais une seule fois
  win.dispatchEvent(ev("keydown", { code: "KeyE" }));
  assert.equal(input.mask(), INPUT.SWAP);
  assert.equal(input.mask(), INPUT.SWAP);                   // maintenu : continue
  win.dispatchEvent(ev("keyup", { code: "KeyE" }));
  assert.equal(input.mask(), 0);
  const btn = fakeButton();
  input.bindHold(btn, "die");
  btn.dispatchEvent(ev("pointerdown", { pointerId: 1 }));
  btn.dispatchEvent(ev("pointerup", { pointerId: 1 }));    // tapotement très rapide sur le bouton tactile
  assert.equal(input.mask(), INPUT.SUICIDE);
  assert.equal(input.mask(), 0);
  win.dispatchEvent(ev("keydown", { code: "ArrowLeft" }));
  win.dispatchEvent(ev("blur"));                            // perte de focus : tout est relâché, rien de mémorisé
  assert.equal(input.mask(), 0);
});

// ===================== COMMANDES TACTILES HORS DU JEU =====================
test("commandes : la taille des boutons suit l'écran, bornée (jamais minuscule ni énorme) ; colonne gauche = ◀ ▶, colonne droite = ▲ seul", () => {
  assert.equal(buttonSize(850, 393), 67);                     // 17 % du petit côté
  assert.equal(buttonSize(915, 412), 70);
  assert.equal(buttonSize(300, 200), 60, "jamais moins de 60 px");
  assert.equal(buttonSize(3000, 2000), 96, "jamais plus de 96 px");
  const r = controlsReserve(915, 412);
  assert.equal(r.left, 2 * 8 + 2 * 6 + 2 * r.btn + 12);      // bord + marge tactile + deux boutons côte à côte + espace
  assert.equal(r.right, 2 * 8 + 2 * 6 + r.btn, "à droite, un seul bouton (le saut) : colonne plus étroite");
});

test("commandes : SANS réserve, la mise en page est exactement celle d'avant", () => {
  for (const [w, h] of [[1280, 720], [2400, 1080], [850, 393], [2000, 720]]) {
    const a = computeLayout(w, h, NO_INSETS), b = computeLayout(w, h, NO_INSETS, { left: 0, right: 0 });
    assert.deepEqual(a, b);
  }
});

test("commandes : écran très large -> les bandes noires logent les boutons, le jeu NE rétrécit PAS", () => {
  const res = controlsReserve(2400, 700);
  const with_ = computeLayout(2400, 700, NO_INSETS, res);
  const without = computeLayout(2400, 700, NO_INSETS);
  assert.equal(with_.scale, without.scale);
  assert.ok(with_.left >= res.left && with_.left + with_.cssW <= 2400 - res.right);
});

test("commandes : écran 16:9 -> le jeu rétrécit juste ce qu'il faut et tient ENTRE les colonnes", () => {
  const res = controlsReserve(1920, 1080);
  const l = computeLayout(1920, 1080, NO_INSETS, res);
  const full = computeLayout(1920, 1080, NO_INSETS);
  assert.ok(l.scale < full.scale);
  assert.ok(Math.abs(l.left - res.left) < 1e-6);                                  // collé à la colonne de gauche
  assert.ok(Math.abs(l.left + l.cssW - (1920 - res.right)) < 1e-6);               // collé à la colonne de droite
});

test("commandes : PROPRIÉTÉ sur ~600 tailles d'écran (avec/sans encoche) : le jeu ne recouvre jamais une colonne, reste 16:9 et dans l'écran", () => {
  const insetsList = [NO_INSETS, { top: 0, right: 48, bottom: 20, left: 90 }, { top: 24, right: 0, bottom: 0, left: 0 }];
  let n = 0, shrunk = 0;
  for (const ins of insetsList) {
    for (let w = 560; w <= 2800; w += 112) {
      for (let h = 300; h <= 1200; h += 90) {
        const res = controlsReserve(w, h);
        if (w - ins.left - ins.right - res.left - res.right < 120) continue;   // fenêtre plus étroite que les commandes : cas irréaliste en paysage
        const l = computeLayout(w, h, ins, { left: res.left, right: res.right });
        n++;
        assert.ok(l.scale > 0 && Number.isFinite(l.scale));
        assert.ok(Math.abs(l.cssW / l.cssH - 16 / 9) < 1e-9, `16:9 ${w}x${h}`);
        // colonnes de commandes (en x) : [ins.left+12, ins.left+12+2b+12] et [w-ins.right-12-b, w-ins.right-12]
        assert.ok(l.left >= ins.left + res.left - 1e-6 || l.cssW === 0, `gauche ${w}x${h}`);
        assert.ok(l.left + l.cssW <= w - ins.right - res.right + 1e-6, `droite ${w}x${h}`);
        assert.ok(l.top >= ins.top - 1e-6 && l.top + l.cssH <= h - ins.bottom + 1e-6, `vertical ${w}x${h}`);
        if (l.scale < computeLayout(w, h, ins).scale - 1e-9) shrunk++;
      }
    }
  }
  assert.ok(n > 500);
  assert.ok(shrunk > 0 && shrunk < n);                       // il rétrécit seulement quand c'est nécessaire
});

test("app : l'application pose EXACTEMENT les rectangles calculés (plateau et groupes tactiles), encoche comprise, sur chaque format", () => {
  for (const [w, h, insets] of [[640, 360, ["0px", "0px", "0px", "0px"]], [780, 360, ["0px", "0px", "0px", "32px"]], [915, 412, ["0px", "32px", "16px", "0px"]], [1024, 768, ["24px", "0px", "0px", "0px"]]]) {
    const env = makeEnv({ w, h, insets, touch: 5 });
    const app = createApp({ window: env.win, document: env.doc }, { demo });
    app.start(); env.frames(2);
    const lay = app.getScreenLayout(), px = (v) => Math.round(parseFloat(v));
    assert.deepEqual([px(env.canvas.style.left), px(env.canvas.style.top), px(env.canvas.style.width), px(env.canvas.style.height)],
      [lay.board.left, lay.board.top, lay.board.cssW, lay.board.cssH].map(Math.round), `${w}x${h} : le canvas est le plateau calculé`);
    for (const k of ["left", "jump", "die"]) {
      const st = app.controls.groups[k].style, r = lay.groups[k];
      assert.deepEqual([px(st.left), px(st.top), px(st.width), px(st.height)], [r.x, r.y, r.w, r.h].map(Math.round), `${w}x${h} : groupe ${k}`);
    }
    assert.equal(app.controls.isDieVisible(), true, `${w}x${h} : ⏻ visible en jeu`);
    app.openMenu(); env.frames(1);
    assert.equal(app.controls.isDieVisible(), false, `${w}x${h} : ⏻ caché quand le menu est ouvert`);
  }
});

test("app : sur téléphone, compteurs et boutons de corps sont dans la colonne de gauche ; changer de niveau recalcule la colonne ; repli dans la barre s'il manque de hauteur", () => {
  const trio = JSON.parse(fs.readFileSync(new URL("../levels/trio-01.json", import.meta.url), "utf8"));
  const env = makeEnv({ w: 915, h: 412, touch: 5 });
  const app = createApp({ window: env.win, document: env.doc }, { trio, mvp }, { order: ["trio", "mvp"] });
  app.start(); env.frames(2);
  assert.equal(app.getLevel().roster.length, 3);
  assert.deepEqual(app.bar.getDock(), { counters: "side", robots: "side", queue: "bar" });
  const lay = app.getScreenLayout();
  assert.equal(lay.buttons.robots.length, 3);
  lay.buttons.robots.forEach((r, i) => assert.equal(Math.round(parseFloat(app.bar.side.robots[i].style.top)), Math.round(r.y), "corps " + i + " posé à son rectangle"));
  app.bar.side.robots[2].dispatchEvent(ev("pointerdown", { pointerId: 3 })); env.frames(3);
  assert.equal(app.getState().nextChassis, trio.roster[2], "toucher un corps de la colonne le choisit");
  app.loadLevel("mvp"); env.frames(2);
  assert.equal(app.getScreenLayout().buttons.robots.length, 0, "un seul corps : plus de boutons de corps");
  assert.equal(app.bar.side.robotsBox.classList.contains("hidden"), true);
  // un écran bas avec barre de gestes : 3 corps ne tiennent plus dans la colonne -> ils restent dans la barre
  const e2 = makeEnv({ w: 780, h: 360, touch: 5, insets: ["0px", "0px", "24px", "0px"] });
  const a2 = createApp({ window: e2.win, document: e2.doc }, { trio }); a2.start(); e2.frames(2);
  assert.deepEqual(a2.bar.getDock(), { counters: "side", robots: "bar", queue: "bar" });
  assert.equal(a2.bar.parts.robotsBox.classList.contains("hidden"), false, "corps dans la barre");
});

test("app : équipe en ordre imposé : file dans la colonne, boutons de corps masqués ; ÉQUIPE ÉPUISÉE par-dessus le plateau, RECOMMENCER et CHOIX DU NIVEAU", () => {
  const laserbas = JSON.parse(fs.readFileSync(new URL("../levels/laserbas-01.json", import.meta.url), "utf8"));
  const env = makeEnv({ w: 915, h: 412, touch: 5 });
  const app = createApp({ window: env.win, document: env.doc }, { laserbas, mvp }, { order: ["laserbas", "mvp"] });
  app.start(); env.frames(2);
  assert.equal(app.getLevel().team.mode, "ORDERED");
  assert.equal(app.bar.getDock().queue, "side", "la file est dans la colonne");
  assert.equal(app.getScreenLayout().buttons.queue.length, 2);
  assert.equal(app.bar.side.robotsBox.classList.contains("hidden"), true, "pas de boutons de corps");
  const die = () => { env.win.dispatchEvent(ev("keydown", { code: "KeyX" })); env.frames(2); env.win.dispatchEvent(ev("keyup", { code: "KeyX" })); env.frames(REPRINT_TICKS + 4); };
  die();
  assert.equal(app.getState().phase, "PLAYING"); assert.equal(app.lost.isVisible(), false, "il reste un robot");
  die();
  assert.equal(app.getState().phase, "LOST");
  assert.equal(app.lost.isVisible(), true, "ÉQUIPE ÉPUISÉE");
  const b = app.getScreenLayout().board, st = app.lost.el.style;
  assert.deepEqual([st.left, st.top, st.width, st.height].map((v) => Math.round(parseFloat(v))), [b.left, b.top, b.cssW, b.cssH].map(Math.round), "posé exactement sur le plateau");
  env.frames(120); assert.equal(app.getState().phase, "LOST", "pas de redémarrage automatique");
  app.lost.buttons.restart.dispatchEvent(ev("pointerdown", { pointerId: 1 })); env.frames(2);
  assert.equal(app.getState().phase, "PLAYING"); assert.deepEqual(app.getState().team, { next: 1 }, "RECOMMENCER : équipe complète");
  assert.equal(app.lost.isVisible(), false);
  die(); die();
  assert.equal(app.lost.isVisible(), true);
  app.lost.buttons.levels.dispatchEvent(ev("pointerdown", { pointerId: 1 })); env.frames(2);
  assert.equal(app.isMenuOpen(), true, "CHOIX DU NIVEAU ouvre l'écran des niveaux"); assert.equal(app.lost.isVisible(), false, "la superposition s'efface sous le menu");
});

test("app : la barre du haut prend sa bande, les commandes leurs marges ; le plateau se cale entre les deux, jamais dessous ; la touche T masque les commandes", () => {
  const env = makeEnv({ w: 915, h: 412, touch: 5 });                           // un téléphone 20:9
  const app = createApp({ window: env.win, document: env.doc }, { demo, mvp, lab });
  const l = app.getLayout(), res = controlsReserve(915, 412);
  assert.ok(Math.abs(l.cssW / l.cssH - 16 / 9) < 1e-9, "le plateau reste 16:9");
  assert.ok(l.top >= BAR_H - 1e-9, "sous la barre (" + BAR_H + " px) : " + l.top);
  assert.ok(l.top + l.cssH <= 412 + 1e-9);
  assert.ok(l.left >= res.left - 1e-9 && l.left + l.cssW <= 915 - res.right + 1e-9, "entre les deux groupes de boutons");
  assert.equal(app.bar.el.classList.contains("hidden"), false, "la barre est affichée");
  // (sur ce 20:9, c'est la HAUTEUR qui limite le plateau : masquer les commandes ne l'agrandit pas ; on le vérifie sur un 16:9, limité en largeur)
  const e169 = makeEnv({ w: 640, h: 360, touch: 5 });
  const app169 = createApp({ window: e169.win, document: e169.doc }, { demo });
  const s1 = app169.getLayout().scale;
  e169.win.dispatchEvent(ev("keydown", { code: "KeyT" })); e169.win.dispatchEvent(ev("keyup", { code: "KeyT" }));      // masque les commandes
  const l2 = app169.getLayout();
  assert.ok(l2.scale > s1, "16:9 : sans commandes, le plateau reprend les marges");
  assert.ok(l2.top >= BAR_H - 1e-9, "mais la barre reste");
  const e2 = makeEnv({ w: 1920, h: 1080, touch: 0 });
  const pc = createApp({ window: e2.win, document: e2.doc }, { demo });
  assert.ok(pc.getLayout().top >= BAR_H - 1e-9 && pc.getLayout().cssH <= 1080 - BAR_H + 1e-9, "ordinateur : la barre aussi");
});

test("page : la POSITION des commandes ne vient pas du CSS (elle est posée en JS) ; barre du haut et menu de pause stylés, aide clavier masquée sur écran tactile", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /@media \(pointer: coarse\) \{ #hint \{ display: none; \} \}/);
  const padCss = (html.match(/#controls \.pad \{[^}]*\}/) || [""])[0];
  assert.ok(padCss && !/\b(bottom|left|right|top):/.test(padCss), "aucune position des groupes dans le CSS : c'est computeScreenLayout qui décide");
  assert.ok(!/#controls \.pad-(left|right) \{/.test(html), "plus de règles de position par groupe (zones sûres lues en CSS)");
  assert.match(html, /#controls \.btn \{[^}]*width: var\(--btn\); height: var\(--btn\)/, "les boutons ◀ ▶ ▲ ont la même taille");
  assert.match(html, /#controls \.btn-die\s*\{[^}]*border-radius: 50%/, "le bouton de mort est un rond sobre");
  assert.ok(!/btn-jump \{[^}]*width/.test(html), "le saut n'est plus plus gros que les autres");
  assert.ok(!/\.btn-swap|\.top-left|\.mini\b|roster-left|col-right/.test(html), "plus de bouton violet, de petits boutons flottants ni de colonne de robots");
  assert.match(html, /\.topbar \{[^}]*height: 64px/); assert.match(html, /\.pause-btn \{/);
  assert.match(html, /\.tb-robot \{ width: 56px; height: 56px; \}/, "grandes icônes de robots");
  const env = makeEnv({ touch: 5 });
  const app = createApp({ window: env.win, document: env.doc }, { demo });
  for (const k of ["menu", "zoom", "recenter", "swap"]) assert.equal(app.controls.buttons[k], undefined, k + " n'est plus un bouton flottant");
  assert.deepEqual(Object.keys(app.controls.buttons).sort(), ["die", "jump", "left", "rec", "right"], "REC (boucles) a sa place réservée");
  assert.equal(app.controls.isRecVisible(), false, "niveau sans boucles : REC caché");
  assert.match(html, /#controls \.btn-rec\s*\{[^}]*border-radius: 50%/, "REC est un rond sobre, comme ⏻");
});

test("app : Échap ouvre le menu de PAUSE (grands boutons), Échap le referme ; N ouvre l'écran des niveaux ; les commandes tactiles ont leurs deux groupes", () => {
  const env = makeEnv({ touch: 5 });
  const app = createApp({ window: env.win, document: env.doc }, { demo, mvp, lab });
  const g = app.controls.groups;
  for (const k of ["left", "jump", "die"]) assert.ok(app.controls.root.children.includes(g[k]), k);       // ◀ ▶ | ▲ | ⏻
  assert.ok(app.controls.root.children.includes(app.bar.side.counters) && app.controls.root.children.includes(app.bar.side.robotsBox), "la vue « colonne » des compteurs et des corps");
  assert.ok(g.left.className.includes("pad-left") && g.jump.className.includes("pad-jump") && g.die.className.includes("pad-die"));
  assert.deepEqual([...g.left.children].length, 2); assert.deepEqual([...g.jump.children], [app.controls.buttons.jump]); assert.deepEqual([...g.die.children], [app.controls.buttons.die]);
  assert.equal(app.isMenuOpen(), false);
  env.win.dispatchEvent(ev("keydown", { code: "Escape" }));
  assert.equal(app.isMenuOpen(), true); assert.equal(app.isPauseOpen(), true); assert.equal(app.pause.isVisible(), true);
  env.win.dispatchEvent(ev("keydown", { code: "Escape" }));
  assert.equal(app.isMenuOpen(), false); assert.equal(app.pause.isVisible(), false);
  env.win.dispatchEvent(ev("keydown", { code: "KeyN" }));
  assert.equal(app.isMenuOpen(), true); assert.equal(app.isPauseOpen(), false, "N : directement l'écran des niveaux"); assert.equal(app.pause.isVisible(), false);
  app.playLevel(1);                                                            // choisir un niveau referme l'écran
  assert.equal(app.getLevel().id, "mvp-01");
  assert.equal(app.isMenuOpen(), false);
});

test("app : sur ordinateur (non tactile) aucune commande, aucune réserve : le jeu prend toute la place", () => {
  const env = makeEnv({ w: 1920, h: 1080, touch: 0 });
  const app = createApp({ window: env.win, document: env.doc }, { demo, mvp, lab });
  assert.deepEqual(app.getReserve(), { btn: 0, left: 0, right: 0 });
  assert.equal(app.controls.groups.left.classList.contains("hidden"), true);
  assert.equal(app.controls.groups.jump.classList.contains("hidden"), true);
  assert.equal(app.controls.groups.die.classList.contains("hidden"), true);
  assert.deepEqual(app.getLayout(), computeLayout(1920, 1080, { ...NO_INSETS, top: BAR_H }), "seule la barre du haut prend de la place");
});

test("app : 5 niveaux (touches 1-5 et bouton du menu), le trio avec l'ASPIRATEUR en tête", () => {
  const env = makeEnv({ touch: 5 });
  const trio = JSON.parse(fs.readFileSync(new URL("../levels/trio-01.json", import.meta.url), "utf8"));
  const party = JSON.parse(fs.readFileSync(new URL("../levels/party-01.json", import.meta.url), "utf8"));
  const app = createApp({ window: env.win, document: env.doc }, { trio, party, demo, mvp, lab }, { order: ["trio", "party", "demo", "mvp", "lab"] });
  assert.equal(app.getLevel().id, "trio-01");
  assert.deepEqual(app.getLevel().roster, ["RUNNER", "VACUUM", "ATTRACTOR"]);
  env.win.dispatchEvent(ev("keydown", { code: "Digit5" }));
  assert.equal(app.getLevel().id, "lab-01");
  env.win.dispatchEvent(ev("keyup", { code: "Digit5" }));
  env.win.dispatchEvent(ev("keydown", { code: "Digit2" })); env.win.dispatchEvent(ev("keyup", { code: "Digit2" }));
  assert.equal(app.getLevel().id, "party-01");
  env.win.dispatchEvent(ev("keydown", { code: "Digit1" }));
  assert.equal(app.getLevel().id, "trio-01");
});


// ===================== VUE FIXE ET ZOOM MÉMORISÉ (accessibilité) =====================
test("app : niveau à vue fixe : cadrage x2 immobile ; la loupe zoome (x3, x4) et le cran est MÉMORISÉ dans neon-sacrifice:zoom:v1, repris au niveau suivant et au redémarrage ; les clés historiques restent intactes", () => {
  const n1 = JSON.parse(fs.readFileSync(new URL("../levels/essai-porte-01.json", import.meta.url), "utf8"));
  const n2 = JSON.parse(fs.readFileSync(new URL("../levels/essai-marche-01.json", import.meta.url), "utf8"));
  const db = new Map([["neon-sacrifice:custom:v1", '{"order":[],"levels":{}}'], ["neon-sacrifice:prefs:v1", '{"fill":true}']]);
  const storage = { getItem: (k) => (db.has(k) ? db.get(k) : null), setItem: (k, v) => db.set(k, String(v)), removeItem: (k) => db.delete(k) };
  const env = makeEnv({ w: 915, h: 412, touch: 5 });
  const app = createApp({ window: env.win, document: env.doc }, { n1, n2 }, { order: ["n1", "n2"], storage });
  app.start(); env.frames(5);
  let c = app.getCamera();
  assert.deepEqual([c.zoom, c.x, c.y, c.fixed], [2, 0, 360, true], "vue fixe appliquée en jeu (sans view, ce test échoue)");
  const before = Object.fromEntries([...db].filter(([k]) => k !== "neon-sacrifice:zoom:v1"));
  app.bar.buttons.zoom.dispatchEvent(ev("pointerdown", { pointerId: 4 })); env.frames(60);
  c = app.getCamera(); assert.equal(c.zoom, 3, "la loupe zoome dans un niveau à vue fixe"); assert.equal(c.fixed, false);
  assert.deepEqual(JSON.parse(db.get("neon-sacrifice:zoom:v1")), { step: 1 }, "cran mémorisé");
  app.loadLevel("n2"); env.frames(5);
  assert.equal(app.getCamera().zoom, 3, "repris au niveau suivant (à vue fixe)");
  // redémarrage : une nouvelle application sur le même stockage reprend le cran
  const env2 = makeEnv({ w: 915, h: 412, touch: 5 });
  const again = createApp({ window: env2.win, document: env2.doc }, { n1 }, { storage });
  again.start(); env2.frames(5);
  assert.equal(again.getCamera().zoom, 3, "cran repris au redémarrage");
  for (const k of ["neon-sacrifice:custom:v1", "neon-sacrifice:prefs:v1"]) assert.equal(db.get(k), before[k], k + " intacte");
  const v1Before = db.get("neon-sacrifice:v1");
  assert.equal("zoom" in JSON.parse(v1Before), false, "le zoom n'est PAS rangé dans la sauvegarde historique");
  app.bar.buttons.zoom.dispatchEvent(ev("pointerdown", { pointerId: 4 })); app.bar.buttons.zoom.dispatchEvent(ev("pointerdown", { pointerId: 4 })); env.frames(60);
  assert.deepEqual([app.getCamera().zoom, app.getCamera().fixed], [2, true], "x4 puis retour à la vue fixe");
  assert.deepEqual(JSON.parse(db.get("neon-sacrifice:zoom:v1")), { step: 0 });
  assert.equal(db.get("neon-sacrifice:v1"), v1Before, "neon-sacrifice:v1 inchangée par la loupe");
  for (const k of ["neon-sacrifice:custom:v1", "neon-sacrifice:prefs:v1"]) assert.equal(db.get(k), before[k], k + " intacte après les zooms");
});

test("app : un niveau SANS vue garde son zoom habituel et ne lit ni n'écrit la clé neon-sacrifice:zoom:v1", () => {
  const touched = [];
  const db = new Map([["neon-sacrifice:zoom:v1", '{"step":2}']]);
  const storage = { getItem: (k) => { if (k === "neon-sacrifice:zoom:v1") touched.push("lecture"); return db.has(k) ? db.get(k) : null; },
    setItem: (k, v) => { if (k === "neon-sacrifice:zoom:v1") touched.push("écriture"); db.set(k, String(v)); }, removeItem: (k) => db.delete(k) };
  const env = makeEnv({ w: 915, h: 412, touch: 5 });
  const app = createApp({ window: env.win, document: env.doc }, { mvp }, { storage });
  app.start(); env.frames(5);
  assert.equal(app.getCamera().zoom, 2, "zoom par défaut, pas le cran mémorisé");
  app.bar.buttons.zoom.dispatchEvent(ev("pointerdown", { pointerId: 4 })); env.frames(60);
  assert.equal(app.getCamera().zoom, 3);
  app.bar.buttons.zoom.dispatchEvent(ev("pointerdown", { pointerId: 4 })); env.frames(60);
  assert.ok(app.getCamera().zoom <= 1, "vue d'ensemble, comme avant");
  assert.deepEqual(touched, [], "la clé du zoom n'est jamais lue ni écrite");
});

// ===================== ROBOTS MULTIPLES : jouable au clavier =====================
test("app : essai-duo-01 au clavier : E change de robot, Tab aussi ; les flèches pilotent le robot pris ; l'autre reste en veille", () => {
  const duo = JSON.parse(fs.readFileSync(new URL("../levels/essai-duo-01.json", import.meta.url), "utf8"));
  const env = makeEnv({ w: 1280, h: 720 });
  const app = createApp({ window: env.win, document: env.doc }, { duo });
  app.start(); env.frames(40);
  const first = app.getState().robot.id;
  env.win.dispatchEvent(ev("keydown", { code: "KeyE" })); env.frames(3); env.win.dispatchEvent(ev("keyup", { code: "KeyE" })); env.frames(3);
  assert.equal(app.getState().robot.id, -1, "E : on contrôle le robot en veille");
  assert.equal(app.getState().others[0].id, first);
  const x0 = app.getState().robot.x, idleX = app.getState().others[0].x;
  env.win.dispatchEvent(ev("keydown", { code: "ArrowLeft" })); env.frames(20); env.win.dispatchEvent(ev("keyup", { code: "ArrowLeft" })); env.frames(2);
  assert.ok(app.getState().robot.x < x0, "les flèches pilotent le robot pris");
  assert.equal(app.getState().others[0].x, idleX, "l'autre ne bouge pas");
  env.win.dispatchEvent(ev("keydown", { code: "Tab" })); env.frames(3); env.win.dispatchEvent(ev("keyup", { code: "Tab" })); env.frames(3);
  assert.equal(app.getState().robot.id, first, "Tab : retour au premier");
});

// ===================== STATIONS : jouable au clavier (version d'essai, avant l'interface) =====================
const pressKey = (env, code, n = 3) => { env.win.dispatchEvent(ev("keydown", { code })); env.frames(n); env.win.dispatchEvent(ev("keyup", { code })); env.frames(2); };
test("app : stations au clavier : F G H J = stations, K L = corps ; station + corps = imprimer (essai-station-03, station B universelle)", () => {
  assert.deepEqual(["KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL", "Semicolon", "Quote"].map((k) => KEY_ACTIONS[k]),
    ["printer0", "printer1", "printer2", "printer3", "select0", "select1", "select2", "select3"]);
  const lv = JSON.parse(fs.readFileSync(new URL("../levels/essai-station-03.json", import.meta.url), "utf8"));
  const env = makeEnv({ w: 1280, h: 720 });
  const app = createApp({ window: env.win, document: env.doc }, { lv });
  app.start(); env.frames(40);
  pressKey(env, "KeyE");
  assert.equal(app.getState().robot.chassis, "ATTRACTOR", "E : le PLANEUR de B");
  pressKey(env, "KeyX");
  assert.equal(app.getState().stations[1].robot, null, "le robot de B est mort, rien ne part (station universelle)");
  pressKey(env, "KeyG");
  assert.equal(app.getState().stations[1].print, null, "G seul : deux corps en stock, il faut choisir");
  env.win.dispatchEvent(ev("keydown", { code: "KeyG" })); env.frames(2);
  env.win.dispatchEvent(ev("keydown", { code: "KeyL" })); env.frames(2);
  env.win.dispatchEvent(ev("keyup", { code: "KeyL" })); env.win.dispatchEvent(ev("keyup", { code: "KeyG" })); env.frames(2);
  assert.equal(app.getState().stations[1].print.chassis, "RUNNER", "G tenu + L : 2e corps de B (COUREUR)");
  assert.equal(app.getState().budget.total, 0);
  env.frames(45);
  const st = app.getState(), id = st.stations[1].robot;
  assert.ok(st.others.some((o) => o.id === id && o.chassis === "RUNNER"), "le COUREUR attend en veille sur B");
});

test("app : stations au clavier : plus personne → attente figée (WAITING) ; F + K relance la partie", () => {
  const lv = stationJson({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER", "ATTRACTOR"], pre: "RUNNER" }], budget: { total: 1 } });
  const env = makeEnv({ w: 1280, h: 720 });
  const app = createApp({ window: env.win, document: env.doc }, { lv });
  app.start(); env.frames(40);
  pressKey(env, "KeyX");
  assert.equal(app.getState().phase, "WAITING");
  const t = app.getState().tick;
  env.frames(60);
  assert.equal(app.getState().tick, t, "le temps ne passe pas pendant le choix");
  env.win.dispatchEvent(ev("keydown", { code: "KeyF" })); env.win.dispatchEvent(ev("keydown", { code: "KeyK" })); env.frames(2);
  env.win.dispatchEvent(ev("keyup", { code: "KeyF" })); env.win.dispatchEvent(ev("keyup", { code: "KeyK" }));
  assert.equal(app.getState().phase, "REPRINTING");
  env.frames(45);
  assert.equal(app.getState().phase, "PLAYING");
  assert.equal(app.getState().robot.chassis, "ATTRACTOR", "K = le corps le PLUS LÉGER de la station (PLANEUR), comme dans le chapeau et la bulle (le fichier dit COUREUR, PLANEUR)");
});
