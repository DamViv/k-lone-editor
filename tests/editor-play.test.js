// ESSAI DANS L'ÉDITEUR PC (editor/play.js) : aucun ÉCRAN DU JEU (victoire « NIVEAU TERMINÉ » et ses boutons, menu des
// niveaux) ne doit être dessiné derrière le panneau de l'éditeur à la fin d'un essai (défaut constaté le 20/12/2026).
// Correction à la source : option `gameScreens: false` du dessin (src/render/renderer.js), passée par l'essai.
// Le jeu garde ses écrans (option absente = dessinés). Des DÉFAUTS réintroduits (copie du code) prouvent que le test les voit.
// Petit couloir construit en mémoire ; aucun niveau du dépôt n'est ouvert ni joué.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { createRenderer } from "../src/render/renderer.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-play-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** Faux contexte 2D : note chaque appel (fillText surtout). */
function mockCtx() {
  const log = { args: {} }, target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p === "measureText") return (s) => ({ width: String(s).length * 10 });
      if (p in target) return target[p];
      return (...a) => { (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const fakeCanvas = (w = 1280, h = 720) => { const c = mockCtx(); return { width: w, height: h, style: {}, getContext: () => c }; };
const texts = (ctx) => (ctx.__log.args.fillText || []).map((a) => String(a[0]));
const WIN_TEXT = "NIVEAU TERMINÉ";

/** Couloir : courir à droite pendant 4 s gagne. */
const corridor = () => ({ id: "perso-couloir-01", name: "Couloir", width: 1280, entry: { x: 96, y: 600 }, exit: { x: 384, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 1280, h: 80 }], declaredSolution: [[INPUT.RIGHT, 240]] });
/** Partie gagnée (phase WON). */
function wonGame() {
  const level = buildLevel(corridor()), ev = [], s = createGame(level, ev);
  for (let i = 0; i < 400 && s.phase !== "WON"; i++) stepGame(s, level, INPUT.RIGHT, ev);
  assert.equal(s.phase, "WON");
  return { s, level };
}
const MENU = { items: [{ name: "Camp", difficulty: 1, roster: ["RUNNER"], done: false, deaths: 0, current: false }], page: 0, hot: null };

test("dessin : le jeu garde son écran de victoire et son menu ; avec gameScreens: false, ni l'un ni l'autre (les indications de jeu restent)", () => {
  const { s, level } = wonGame();
  const draw = (opts) => { const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas: fakeCanvas, ...opts }); r.setMenu(MENU); r.draw(s, level, 1000); return { t: texts(ctx), r }; };
  const game = draw({}), editor = draw({ gameScreens: false });
  assert.ok(game.t.includes(WIN_TEXT), "le jeu dessine toujours « NIVEAU TERMINÉ »");
  assert.ok(game.t.includes("Camp"), "le jeu dessine toujours son menu");
  assert.ok(!editor.t.includes(WIN_TEXT), "l'essai ne dessine pas l'écran de victoire");
  assert.ok(!editor.t.includes("Camp"), "l'essai ne dessine pas le menu du jeu");
  assert.equal(editor.r.hitWin(s, 640, 400), null, "aucun bouton de victoire cliquable dans l'essai");
});

/**
 * Lance un essai avec le VRAI editor/play.js (ou sa copie avec un défaut), rejoue la solution jusqu'à la victoire,
 * puis dessine encore 60 images : renvoie les textes dessinés et si la victoire a été vue.
 * @param {string} playUrl URL du module play.js
 */
async function runEssai(playUrl) {
  const frames = [];
  // (calque des bulles d'aide de play.js : un élément posé dans body)
  const fakeEl = () => Object.assign(fakeCanvas(), { style: {}, setAttribute() {}, appendChild: (x) => x, remove() {} });
  globalThis.document = { createElement: fakeEl, createTextNode: (t) => ({ t }), body: { appendChild: (x) => x } };
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    const { createPlayer } = await import(playUrl);
    const canvas = fakeCanvas();
    let won = null;
    const player = createPlayer({ canvas, reducedMotion: true, onWin: () => {}, onReplayEnd: (w) => { won = w; }, onExit: () => {} });
    const doc = corridor();
    player.start(doc, buildLevel(doc), "replay");
    let t = 0, after = 0;
    for (let i = 0; i < 2000 && after < 60; i++) {
      const fn = frames.shift();
      if (!fn) break;
      t += 1000 / 60; fn(t);
      if (won !== null) after++;
    }
    player.stop();
    const log = canvas.getContext("2d").__log.args;
    return { won, texts: texts(canvas.getContext("2d")), calls: Object.values(log).reduce((n, a) => n + a.length, 0) };
  } finally {
    delete globalThis.document; delete globalThis.window; delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame;
  }
}

test("essai de l'éditeur PC : la solution gagne, et aucun « NIVEAU TERMINÉ » n'est dessiné pendant ni après la victoire", async () => {
  const r = await runEssai(pathToFileURL(path.join(ROOT, "editor", "play.js")).href);
  assert.equal(r.won, true, "la solution rejouée gagne");
  assert.ok(r.calls > 1000, "l'essai dessine bien le niveau (sinon le test ne prouverait rien)");
  assert.ok(!r.texts.includes(WIN_TEXT), "aucun écran de victoire du jeu derrière le panneau de l'éditeur");
});

/** Copie de src/ et editor/play.js avec UN défaut ; renvoie l'URL de play.js copié. */
function mutant(name, rel, from, to) {
  const root = path.join(TMP, name);
  fs.cpSync(path.join(ROOT, "src"), path.join(root, "src"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  fs.mkdirSync(path.join(root, "editor"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  fs.copyFileSync(path.join(ROOT, "editor", "play.js"), path.join(root, "editor", "play.js"));
  const f = path.join(root, ...rel.split("/")), src = fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  assert.equal(src.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple dans ${rel}`);
  fs.writeFileSync(f, src.replace(from, to));
  return pathToFileURL(path.join(root, "editor", "play.js")).href;
}

test("défaut réintroduit : l'essai ne coupe plus les écrans du jeu (ancien code) : « NIVEAU TERMINÉ » réapparaît, vu", async () => {
  const url = mutant("sans-option", "editor/play.js", "{ createCanvas, gameScreens: false }", "{ createCanvas }");
  const r = await runEssai(url);
  assert.equal(r.won, true);
  assert.ok(r.texts.includes(WIN_TEXT));
});

test("défaut réintroduit : le dessin ignore l'option gameScreens : vu", async () => {
  const url = mutant("option-ignoree", "src/render/renderer.js", "const gameScreens = opts.gameScreens !== false;", "const gameScreens = true;");
  const r = await runEssai(url);
  assert.ok(r.texts.includes(WIN_TEXT));
});

/**
 * Essai joué au CLAVIER avec le vrai play.js : → tenue jusqu'à l'ouverture de la bulle, relâchée PENDANT la bulle, puis OK.
 * Renvoie la position du robot à l'OK et 90 images plus tard (le robot doit s'arrêter, pas repartir).
 */
async function runHeldKey(playUrl) {
  const frames = [];
  const fakeEl = () => Object.assign(fakeCanvas(), { style: {}, setAttribute() {}, appendChild: (x) => x, replaceChildren() {}, remove() {}, addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) });
  globalThis.document = { createElement: fakeEl, createTextNode: (t) => ({ t }), body: { appendChild: (x) => x } };
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    const { createPlayer } = await import(playUrl);
    const canvas = Object.assign(fakeCanvas(), { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) });
    const player = createPlayer({ canvas, reducedMotion: true, onWin: () => {}, onReplayEnd: () => {}, onExit: () => {} });
    const doc = { ...corridor(), exit: { x: 1180, y: 560, w: 40, h: 80 }, hints: [{ id: "a", x: 400, y: 560, text: "Saute avec {saut}", zone: { x: 300, y: 500, w: 100, h: 140 } }] };
    player.start(doc, buildLevel(doc), "play");
    let t = 0;
    const run = (n) => { for (let i = 0; i < n; i++) { const fn = frames.shift(); if (!fn) return; t += 1000 / 60; fn(t); } };
    const ev = (type, code) => ({ type, code, key: code, repeat: false, preventDefault() {} });
    run(5);
    player.key(ev("keydown", "ArrowRight"));
    for (let i = 0; i < 600 && !player.hints.isOpen(); i++) run(1);
    assert.ok(player.hints.isOpen(), "le robot entre dans la zone : la bulle s'ouvre");
    assert.ok(player.state.robot.x > 300 * 16 - player.state.robot.w, "il y est bien allé en marchant (sinon le test ne prouverait rien)");
    player.key(ev("keyup", "ArrowRight"));                                 // le joueur lâche → pendant la bulle
    run(10);
    player.hints.close();                                                  // OK
    run(1);
    const x0 = player.state.robot.x;
    run(90);
    const x1 = player.state.robot.x;
    player.stop();
    return { x0, x1 };
  } finally {
    delete globalThis.document; delete globalThis.window; delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame;
  }
}

test("bulle d'aide (essai PC) : → tenue à l'ouverture et lâchée pendant la bulle : après OK le robot ne repart PAS", async () => {
  const r = await runHeldKey(pathToFileURL(path.join(ROOT, "editor", "play.js")).href);
  assert.ok(r.x1 - r.x0 < 16 * 40, `le robot s'arrête (élan seulement) : ${(r.x1 - r.x0) / 16} px en 90 images`);
});

test("défaut réintroduit : l'ancien code (relâchement avalé, rien relâché à l'ouverture) : le robot repart tout seul, vu", async () => {
  const url = mutant("touche-coincee", "editor/play.js", "onOpen: release, ", "");
  const f = fileURLToPath(url), src = fs.readFileSync(f, "utf8");
  const fix = "onClose: () => { release(); ";
  let src2 = src; assert.equal(src2.split(fix).length, 2); src2 = src2.replace(fix, "onClose: () => { ");
  const from = '&& e.type === "keydown") {', to = ") { if (e.type !== \"keydown\") return;";
  assert.equal(src2.split(from).length, 2);
  fs.writeFileSync(f, src2.replace(from, to));
  const r = await runHeldKey(url);
  assert.ok(r.x1 - r.x0 > 16 * 100, `le robot repart : ${(r.x1 - r.x0) / 16} px en 90 images`);
});
