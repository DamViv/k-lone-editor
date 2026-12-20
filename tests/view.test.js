// VUE FIXE d'un niveau (champ facultatif `view` : {x, y, w, h} en px du monde, bas = bas du monde). Côté DONNÉES : chargement, import,
// et la preuve que la simulation ne la lit pas (sans view comme avec, même partie, mêmes hashes).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { replay } from "../src/core/replay.js";
import { hashState } from "../src/core/state.js";
import { exportLevelText, parseLevelText } from "../src/platform/custom.js";

const dir = new URL("../levels/", import.meta.url);
const raw = (id) => JSON.parse(fs.readFileSync(new URL(`${id}.json`, dir), "utf8"));
const campaign = JSON.parse(fs.readFileSync(new URL("campaign.json", dir), "utf8"));
const VIEW = { x: 0, y: 360, w: 640, h: 360 };

test("view : chargée telle quelle (px du monde) ; absente, le niveau n'a pas de champ view", () => {
  const n1 = buildLevel(raw("essai-porte-01"));
  assert.deepEqual(n1.view, VIEW);
  assert.equal("view" in buildLevel(raw("plaque-01")), false);
});

test("view : refusée si le bas n'est pas le bas du monde (720), si elle sort de la largeur, si elle est trop petite ou mal formée", () => {
  const base = raw("essai-porte-01");
  const bad = [
    [{ x: 0, y: 300, w: 640, h: 360 }, /bas de la vue/],
    [{ x: 100, y: 360, w: 640, h: 360 }, /largeur du monde/],
    [{ x: 0, y: 680, w: 100, h: 40 }, /160 x 90/],
    [[0, 360, 640, 360], /objet/],
    [{ x: 0, y: 360, w: "640", h: 360 }, /view\.w/],
  ];
  for (const [view, re] of bad) assert.throws(() => buildLevel({ ...base, view }), re, JSON.stringify(view));
});

test("view ne change PAS la simulation : chaque niveau de la campagne, rejoué avec et sans view, donne exactement le même état", () => {
  let n = 0;
  for (const id of campaign.order) {
    const j = raw(id), withView = { ...j, view: { x: 0, y: 360, w: Math.min(640, j.width), h: 360 } }, without = { ...j }; delete without.view;
    const a = replay(buildLevel(without), j.declaredSolution), b = replay(buildLevel(withView), j.declaredSolution);
    assert.equal(hashState(a.state), hashState(b.state), id); assert.equal(a.phase, "WON", id);
    n++;
  }
  assert.equal(n, campaign.order.length);
  assert.equal(campaign.order.filter((id) => !id.startsWith("essai-")).every((id) => !("view" in raw(id))), true, "aucun niveau existant n'a de view");
});

test("view : un niveau exporté puis réimporté (niveaux perso) garde sa vue et reste validé (la leçon de team)", () => {
  for (const id of ["essai-porte-01", "essai-marche-01", "essai-leviers-01"]) {
    const doc = raw(id), r = parseLevelText(exportLevelText(doc));
    assert.equal(r.ok, true, r.error); assert.equal(r.validated, true, id);
    assert.deepEqual(r.doc.view, doc.view, id);
  }
});

test("essais : N1, N2 et N6 tiennent dans UNE vue de 640 x 360 posée sur le bas du monde ; N3 garde 1280 px sans vue (l'exception)", () => {
  for (const id of ["essai-porte-01", "essai-marche-01", "essai-leviers-01"]) { const j = raw(id); assert.deepEqual(j.view, VIEW, id); assert.equal(j.width, 640, id); }
  const n3 = raw("essai-gardien-01"); assert.equal("view" in n3, false); assert.equal(n3.width, 1280);
});

// ===================== CAMÉRA (render/camera.js) =====================
import { createCamera, updateCamera, setCameraView, nextZoom, viewStep, panCamera, pinchCamera, recenterCamera, ZOOM_LEVELS, VIEW_STEPS } from "../src/render/camera.js";
const WORLD = { w: 640, h: 720 };
const tgt = (x, y = 620) => ({ x, y, facing: 1, moving: true });
const settle = (cam, t, n = 120) => { for (let i = 0; i < n; i++) updateCamera(cam, t, 1 / 60, WORLD); };
const insideView = (cam) => { const w = 1280 / cam.zoom, h = 720 / cam.zoom; return cam.x >= VIEW.x - 1e-6 && cam.y >= VIEW.y - 1e-6 && cam.x + w <= VIEW.x + VIEW.w + 1e-6 && cam.y + h <= VIEW.y + VIEW.h + 1e-6; };

test("caméra, vue fixe : cadrage exact (zoom x2, coin à (0, 360), bas de la vue = bas de l'écran), IMMOBILE quoi que fasse le robot", () => {
  const cam = createCamera(); setCameraView(cam, VIEW);
  for (const x of [40, 320, 600]) for (const y of [620, 520]) {
    settle(cam, tgt(x, y));
    assert.deepEqual([cam.zoom, cam.x, cam.y, cam.fixed], [2, 0, 360, true], `robot en (${x}, ${y})`);
  }
  panCamera(cam, 200, -100, WORLD); settle(cam, tgt(300));
  assert.deepEqual([cam.x, cam.y], [0, 360], "glisser ne déplace rien au cadrage par défaut (tout est visible)");
});

test("caméra, vue fixe : la loupe passe x2 -> x3 -> x4 -> retour à la vue fixe ; zoomée, la caméra SUIT le robot sans sortir de la vue", () => {
  const cam = createCamera(); setCameraView(cam, VIEW);
  assert.deepEqual(VIEW_STEPS, [1, 1.5, 2]);
  const seen = [];
  for (let k = 0; k < 3; k++) { nextZoom(cam); settle(cam, tgt(100)); seen.push(cam.zoom); }
  assert.deepEqual(seen, [3, 4, 2]);
  nextZoom(cam);                                                               // x3
  settle(cam, tgt(80)); const xLeft = cam.x; assert.ok(insideView(cam), "dans la vue");
  settle(cam, tgt(560)); const xRight = cam.x; assert.ok(insideView(cam), "dans la vue");
  assert.ok(xRight > xLeft, `elle suit le robot (${xLeft} -> ${xRight})`); assert.equal(cam.fixed, false);
  nextZoom(cam); nextZoom(cam); settle(cam, tgt(560));                           // x4 puis retour
  assert.deepEqual([cam.zoom, cam.x, cam.y, cam.fixed], [2, 0, 360, true], "retour EXACT à la vue fixe");
});

test("caméra, vue fixe : le pincement ne descend pas sous la vue ; la cible recentre ; le cran est lisible (pour la mémoriser)", () => {
  const cam = createCamera(); setCameraView(cam, VIEW, 1);
  assert.equal(cam.zoom, 3); assert.equal(viewStep(cam), 1);
  pinchCamera(cam, 0.2, 640, 360, WORLD); assert.equal(cam.zoom, 2, "pas sous le zoom de la vue"); assert.equal(viewStep(cam), 0);
  pinchCamera(cam, 10, 640, 360, WORLD); assert.equal(cam.zoom, 4, "au plus x4");
  panCamera(cam, 300, 0, WORLD); assert.equal(cam.free, true); assert.ok(insideView(cam), "glisser reste dans la vue");
  recenterCamera(cam); assert.equal(cam.free, false, "la cible reprend le suivi du robot");
  setCameraView(cam, VIEW, 2); assert.equal(cam.zoom, 4);
});

test("caméra SANS vue : comportement d'avant (x2 -> x3 -> vue d'ensemble), le monde comme limites", () => {
  const cam = createCamera(); setCameraView(cam, null);
  assert.equal(cam.zoom, ZOOM_LEVELS[0]);
  assert.deepEqual([nextZoom(cam), nextZoom(cam), nextZoom(cam)], [3, 1, 2]);
  const big = { w: 1280, h: 720 };
  for (let i = 0; i < 120; i++) updateCamera(cam, tgt(1200), 1 / 60, big);
  assert.equal(cam.x, 640, "collée au bord droit du monde (1280 - 640)");
  assert.equal(viewStep(cam), -1);
});
