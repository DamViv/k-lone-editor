// CAMÉRA D'UN DÉPART SANS ROBOT (21/12/2026, src/render/camera.js emptyTarget / enterEmptyView / leaveEmptyView, renderer.js) :
// niveau à stations sans robot pré-imprimé, construit en mémoire. Tant qu'aucun robot n'est imprimé : vue d'ensemble centrée sur
// les stations, zoom possible, déplacement libre qui revient seul (FREE_RETURN_S) ; au premier robot, zoom d'avant rendu en douceur
// et suivi du robot. Chaque règle a son DÉFAUT RÉINTRODUIT (copie de src/core + src/render) que le test voit.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-cam-empty-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** Moteur + rendu chargés depuis `src` (le vrai ou une copie). */
async function load(src = SRC) {
  const u = (f) => pathToFileURL(path.join(src, f)).href;
  const [loader, game, input, renderer, camera] = await Promise.all(["core/loader.js", "core/game.js", "core/input.js", "render/renderer.js", "render/camera.js"].map((f) => import(u(f))));
  return { ...loader, ...game, ...input, ...renderer, ...camera };
}
/** Copie de src/core + src/render avec des défauts [fichier de src/render, texte actuel, texte du défaut]. */
async function mutant(name, patches) {
  const root = path.join(TMP, name);
  for (const d of ["core", "render"]) fs.cpSync(path.join(SRC, d), path.join(root, d), { recursive: true, filter: (p) => !/\.mutant-/.test(p) })   // (copies mutantes posées un instant par d'autres tests en parallèle);
  for (const [file, from, to] of patches) {
    const f = path.join(root, "render", file), s = fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
    assert.equal(s.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple dans ${file}`);
    fs.writeFileSync(f, s.replace(from, to));
  }
  return load(root);
}

function mockCtx() {
  const target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p === "measureText") return () => ({ width: 10 });
      if (p in target) return target[p];
      return () => {};
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });

/** Niveau de 2560 px : deux stations à droite (x 1600 et 1800), aucun robot pré-imprimé. */
const JSON_EMPTY = {
  id: "camera-vide", width: 2560, seed: 1, exit: { x: 2480, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 2560, h: 80 }],
  stations: [{ id: "a", x: 1600, y: 600, bodies: ["RUNNER"] }, { id: "b", x: 1800, y: 600, bodies: ["RUNNER"] }], budget: { total: 2 },
};
/** Vue d'ensemble (×1, 1280 px de large) centrée sur le milieu des deux stations : (1612 + 1812) / 2 − 640. */
const CENTER_X = 1072;
const visible = (c, x) => x >= c.x && x <= c.x + 1280 / c.zoom;

/** Partie neuve sans robot dessinée pendant `frames` images (16,7 ms) à partir de l'instant t. */
function frames(E, r, s, level, from, n) { for (let i = 0; i < n; i++) r.draw(s, level, (from + i) * 16.7); return from + n; }

async function emptyCamera(E) {
  const level = E.buildLevel(JSON_EMPTY), s = E.createGame(level, []);
  const r = E.createRenderer(mockCtx(), { createCanvas });
  let t = frames(E, r, s, level, 0, 60);
  let c = r.getCamera();
  assert.ok(Math.abs(c.zoom - 1) < 1e-6, `vue d'ensemble au départ : zoom ${c.zoom}`);
  assert.ok(visible(c, 1612) && visible(c, 1812), `les deux stations visibles dès le début (vue x ${c.x})`);
  assert.equal(c.free, false);
  assert.ok(Math.abs(c.x - CENTER_X) < 2, `centrée sur le milieu des stations (x ${c.x}, attendu ${CENTER_X})`);
  // zoom (crans) : possible sans robot
  assert.equal(r.cycleZoom(), 2);
  t = frames(E, r, s, level, t, 60);
  assert.ok(Math.abs(r.getCamera().zoom - 2) < 1e-3, "zoom ×2 obtenu sans robot");
  assert.equal(r.cycleZoom(), 3); assert.equal(r.cycleZoom(), 1);
  t = frames(E, r, s, level, t, 60);
  // déplacement libre (mini-carte ou souris), puis retour automatique sur la vue d'ensemble
  const before = r.getCamera().x;
  r.view.begin(); r.view.centerOn(300, 400); r.view.end();
  t = frames(E, r, s, level, t, 2);
  c = r.getCamera();
  assert.ok(c.free && c.x < before - 400, `vue libre déplacée (x ${c.x} au lieu de ${before})`);
  t = frames(E, r, s, level, t, 60 * 7);
  c = r.getCamera();
  assert.equal(c.free, false, "retour automatique de la vue libre sans robot");
  assert.ok(Math.abs(c.x - CENTER_X) < 2, `revenue sur la vue d'ensemble (x ${c.x}, attendu ${CENTER_X})`);
  return { level, s, r, t };
}

async function firstPrint(E) {
  const level = E.buildLevel(JSON_EMPTY), s = E.createGame(level, []);
  const r = E.createRenderer(mockCtx(), { createCanvas });
  let t = frames(E, r, s, level, 0, 30);
  assert.ok(Math.abs(r.getCamera().zoom - 1) < 1e-6);
  E.stepGame(s, level, E.printerBit(0) | E.selectBit(0), []);
  const zooms = [];
  for (let i = 0; i < 160; i++) { if (s.phase !== "WON") E.stepGame(s, level, 0, []); r.draw(s, level, (t + i) * 16.7); zooms.push(r.getCamera().zoom); }
  assert.ok(s.robot, "robot imprimé");
  const c = r.getCamera();
  assert.ok(Math.abs(c.zoom - 2) < 1e-3, `zoom d'avant (×2) rendu après la première impression : ${c.zoom}`);
  assert.ok(zooms.some((z) => z > 1.05 && z < 1.95), "sans saut brusque : le zoom passe par des valeurs intermédiaires");
  const rx = (s.robot.x + s.robot.w / 2) / 16;
  assert.ok(visible(c, rx), "la caméra suit le robot imprimé");
}

const real = await load();
test("départ sans robot : vue d'ensemble centrée sur les stations, zoom possible, vue libre qui revient seule", () => emptyCamera(real));
test("départ sans robot : après la première impression, zoom d'avant rendu en douceur et robot suivi", () => firstPrint(real));
test("départ sans robot : défaut réintroduit (caméra qui vise un point fixe sans robot) vu", async () => {
  const M = await mutant("point-fixe", [["renderer.js", "else if (!lastTarget && level.stations) {", "else if (false) {"]]);
  await assert.rejects(emptyCamera(M));
});
test("départ sans robot : défaut réintroduit (vue libre qui ne revient jamais sans robot) vu", async () => {
  const M = await mutant("vue-figee", [["camera.js", "facing: 1, moving: false, overview: true };\n}", "facing: 1, moving: false, overview: true, idle: true };\n}"]]);
  await assert.rejects(emptyCamera(M));
});
test("départ sans robot : défaut réintroduit (zoom d'avant jamais rendu) vu", async () => {
  const M = await mutant("zoom-garde", [["camera.js", "cam.targetZoom = cam.empty.zoom;", "cam.targetZoom = cam.targetZoom;"]]);
  await assert.rejects(firstPrint(M));
});
