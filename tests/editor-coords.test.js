// CONVERSION ÉCRAN ↔ MONDE (src/render/coords.js) et éditeur PC (src/editor/view.js, gestes de src/editor/core/edit.js).
// Défaut constaté : un clic DÉCALÉ par rapport au dessin après la pose d'un objet. Cause : la zone de dessin change de taille
// (bandeau des contrôles) sans que l'image du canvas soit recalculée ; le navigateur l'étire, le clic était converti sans cet
// étirement. Chaque cas ci-dessous a son défaut réintroduit.
import test from "node:test";
import assert from "node:assert/strict";
import { contentBox, clientToSurface, surfaceToClient, clientToWorld, worldToSurface, surfaceToWorld } from "../src/render/coords.js";
import { createView, HANDLE_PX, HANDLE_DRAW_PX } from "../src/editor/view.js";
import { dragHandle, isDrag, DRAG_SLOP_PX, addRect, snapTo, GRID_STEPS, FREE_STEP } from "../src/editor/core/edit.js";
import { emptyLevel } from "../src/editor/core/doc.js";
import { srcMutant } from "./helpers/src-mutant.js";

const ZOOMS = [0.15, 0.5, 1, 1.37, 2.75, 8];
const DPRS = [1, 1.25, 1.5, 2.75];                 // mise à l'échelle de Windows 125 %, 150 % ; écran à 275 %
const CAMS = [{ x: 0, y: 0 }, { x: -183.4, y: 57.25 }, { x: 912.0625, y: -40 }];
const POINTS = [[0, 0], [640, 360], [1279.9375, 719], [37.0625, 611.5]];
const near = (a, b, msg) => { assert.ok(Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6, `${msg} : ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
const proxyCtx = () => new Proxy({}, { get: (t, p) => (p in t ? t[p] : p === "measureText" ? () => ({ width: 10 }) : p.startsWith("create") ? () => ({ addColorStop() {} }) : () => {}), set: (t, p, v) => ((t[p] = v), true) });

/** Faux canvas : boîte d'écran modifiable, image (width × height) réelle. */
function fakeCanvas() { return { width: 0, height: 0, getContext: () => proxyCtx() }; }
/** Où le navigateur AFFICHE (px client) le point du monde P, d'après l'image actuelle du canvas étirée sur sa boîte. */
function shownAt(view, canvas, box, dpr, P) {
  const s = view.toScreen(P[0], P[1]);                                       // surface, telle que dessinée
  return { x: box.left + (s.x * dpr) * box.width / canvas.width, y: box.top + (s.y * dpr) * box.height / canvas.height };
}

test("coords : aller-retour monde → surface → client → monde exact (zooms, déplacements, boîte décalée par bordure et marge)", () => {
  const box = contentBox({ left: 211.6, top: 57.2, width: 1021.6, height: 655.2 }, { left: 3, top: 3, right: 3, bottom: 3 }, { left: 2, top: 1, right: 2, bottom: 1 });
  assert.deepEqual([box.left, box.top], [216.6, 61.2]);
  for (const zoom of ZOOMS) for (const c of CAMS) for (const [x, y] of POINTS) {
    const cam = { ...c, zoom }, surface = { w: box.width * 1.0003, h: box.height * 0.9991 };   // image un peu étirée
    const s = worldToSurface(cam, x, y), cl = surfaceToClient(box, surface, s.x, s.y);
    near(clientToWorld(box, surface, cam, cl.x, cl.y), { x, y }, `zoom ${zoom}`);
    near(surfaceToWorld(cam, s.x, s.y), { x, y }, "surface");
  }
});

test("coords, défaut réintroduit (bordure ou étirement ignorés) : l'aller-retour échoue", async () => {
  const m = await srcMutant("src/render/coords.js", [["return { x: ((cx - box.left) * surface.w) / box.width, y: ((cy - box.top) * surface.h) / box.height };", "return { x: cx - box.left, y: cy - box.top };"]]);
  const box = { left: 10, top: 20, width: 800, height: 450 }, surface = { w: 1280, h: 720 }, cam = { x: 0, y: 0, zoom: 1 };
  const cl = surfaceToClient(box, surface, 640, 360);
  assert.notDeepEqual(m.clientToWorld(box, surface, cam, cl.x, cl.y), { x: 640, y: 360 });
});

test("éditeur PC : un clic tombe sur ce qui est dessiné, à tous les zooms et devicePixelRatio, même quand la zone a changé de taille depuis le dernier dessin", () => {
  for (const dpr of DPRS) for (const zoom of ZOOMS) {
    const canvas = fakeCanvas();
    let box = { left: 210.4, top: 46.8, width: 1021.6, height: 655.2 };       // tailles fractionnaires (125 %, 150 %)
    const view = createView(canvas, { dpr: () => dpr, box: () => box });
    view.resize();
    Object.assign(view.cam, { zoom, ox: -183.4, oy: 57.25 });
    for (const P of POINTS) {
      const c = shownAt(view, canvas, box, dpr, P), s = view.clientToScreen(c.x, c.y);
      near(view.toWorld(s.x, s.y), { x: P[0], y: P[1] }, `dpr ${dpr} zoom ${zoom}`);
    }
    box = { ...box, height: 598.4 };                                          // le bandeau des contrôles grandit : la zone rétrécit
    for (const P of POINTS) {
      const c = shownAt(view, canvas, box, dpr, P), s = view.clientToScreen(c.x, c.y);
      near(view.toWorld(s.x, s.y), { x: P[0], y: P[1] }, `zone changée, dpr ${dpr} zoom ${zoom}`);
    }
  }
});

test("éditeur PC : le dessin remesure la zone (l'image n'est plus étirée) ; devicePixelRatio changé (zoom du navigateur) aussi", () => {
  const canvas = fakeCanvas();
  let box = { left: 0, top: 0, width: 1000.8, height: 640 }, dpr = 1.25;
  const view = createView(canvas, { dpr: () => dpr, box: () => box });
  const model = { doc: emptyLevel("perso-c"), selection: null, grid: { step: 16, on: true }, showAllLinks: false, draft: null, linkFrom: null, cursor: null };
  view.draw(model);
  assert.deepEqual([canvas.width, canvas.height], [1251, 800]);
  box = { ...box, height: 580.4 }; view.draw(model);
  assert.deepEqual([canvas.width, canvas.height], [1251, 726], "la hauteur suit le bandeau");
  dpr = 1.5; view.draw(model);
  assert.deepEqual([canvas.width, canvas.height], [1501, 871], "la résolution suit la mise à l'échelle");
});

test("éditeur PC, défauts réintroduits : ancienne conversion (sans l'étirement) et dessin sans remesure : décalés", async () => {
  const old = await srcMutant("src/editor/view.js", [["clientToScreen: (cx, cy) => clientToSurface(readBox(), { w: canvas.width / dpr, h: canvas.height / dpr }, cx, cy),", "clientToScreen: (cx, cy) => ({ x: cx - readBox().left, y: cy - readBox().top }),"]]);
  const canvas = fakeCanvas();
  let box = { left: 210, top: 46, width: 1000, height: 640 };
  const v = old.createView(canvas, { dpr: () => 1.25, box: () => box });
  v.resize(); box = { ...box, height: 580 };
  const c = shownAt(v, canvas, box, 1.25, [640, 600]), s = v.clientToScreen(c.x, c.y);
  assert.ok(Math.abs(v.toWorld(s.x, s.y).y - 600) > 30, "l'ancien calcul est décalé de plusieurs dizaines de px en bas de la zone");
  const noSync = await srcMutant("src/editor/view.js", [["    view.resize();                                                      // zone redimensionnée", "    // (défaut) pas de remesure"]]);
  const c2 = fakeCanvas(); let b2 = { left: 0, top: 0, width: 1000, height: 640 };
  const v2 = noSync.createView(c2, { dpr: () => 1, box: () => b2 });
  v2.resize(); b2 = { ...b2, height: 580 };
  v2.draw({ doc: emptyLevel("perso-c"), selection: null, grid: { step: 16, on: true }, showAllLinks: false, draft: null, linkFrom: null, cursor: null });
  assert.equal(c2.height, 640, "sans remesure, l'image reste à l'ancienne taille (étirée à l'écran)");
});

test("éditeur PC : la zone de clic d'une poignée est son carré dessiné + 4 px d'écran, à tous les zooms (la plus proche si elles se chevauchent) ; défaut (tolérance en px du monde) visible", async () => {
  const check = (createViewFn) => {
    const fails = [];
    for (const zoom of ZOOMS) {
      const canvas = fakeCanvas(), view = createViewFn(canvas, { dpr: () => 1.5, box: () => ({ left: 0, top: 0, width: 1000, height: 600 }) });
      view.resize(); Object.assign(view.cam, { zoom, ox: -40, oy: -30 });
      const r = { x: 100, y: 200, w: 160, h: 64 }, p = view.toScreen(r.x + r.w, r.y + r.h);            // poignée « se »
      for (const [dx, dy] of [[0, 0], [HANDLE_DRAW_PX, HANDLE_DRAW_PX], [-HANDLE_DRAW_PX, HANDLE_DRAW_PX], [HANDLE_PX, 0]]) if (view.handleAt(r, p.x + dx, p.y + dy) !== "se") fails.push(`zoom ${zoom} : (${dx},${dy}) manqué`);
      if (view.handleAt(r, p.x + HANDLE_PX + 1, p.y) === "se") fails.push(`zoom ${zoom} : trop large`);
    }
    return fails;
  };
  assert.deepEqual(check(createView), []);
  const bad = await srcMutant("src/editor/view.js", [["if (!inSquare(p.x, p.y, sx, sy, half)) continue;", "{ const w = view.toWorld(sx, sy); if (!inSquare(pts[h][0], pts[h][1], w.x, w.y, half)) continue; }"]]);
  assert.ok(check(bad.createView).length > 0, "une tolérance en px du monde se voit aux zooms ≠ 1");
});

test("gestes PC : un clic sans bouger (moins de 3 px d'écran) ne déplace ni ne redimensionne ; la poignée suit l'ÉCART, aimanté à 16, 8, 32 ou libre (Alt, 1/16)", () => {
  assert.equal(isDrag({ x: 0, y: 0 }, { x: 2.9, y: 0 }), false); assert.equal(isDrag({ x: 0, y: 0 }, { x: 0, y: DRAG_SLOP_PX }), true);
  for (const step of [...GRID_STEPS, FREE_STEP]) for (const zoom of [0.5, 1, 4]) {
    const orig = step === FREE_STEP ? { x: 100.0625, y: 200.1875, w: 96.5, h: 32.25 } : { x: 6 * 32, y: 7 * 32, w: 4 * 32, h: 2 * 32 };
    const grab = { x: orig.x + orig.w + 8 / zoom, y: orig.y + orig.h - 8 / zoom };            // saisie à 8 px d'écran du coin
    assert.deepEqual(dragHandle(orig, "se", grab, grab, step, Math.max(step, FREE_STEP)), orig, `pas ${step}, zoom ${zoom} : immobile = inchangé`);
    const moved = dragHandle(orig, "se", grab, { x: grab.x + 40.3, y: grab.y }, step, Math.max(step, FREE_STEP));
    assert.equal(moved.w, snapTo(orig.x + orig.w + 40.3, step) - orig.x, `pas ${step} : le bord suit l'écart`);
  }
});

test("gestes PC, défaut réintroduit (bord placé sous le pointeur, ancienne règle) : la poignée saute au simple clic", async () => {
  const m = await srcMutant("src/editor/core/edit.js", [["return resizeRect(orig, handle, snapTo(hx + now.x - start.x, step), snapTo(hy + now.y - start.y, step), min);", "return resizeRect(orig, handle, snapTo(now.x, step), snapTo(now.y, step), min);"]]);
  const orig = { x: 192, y: 224, w: 128, h: 64 }, grab = { x: 320 + 16, y: 288 - 16 };           // 8 px d'écran au zoom 0,5
  assert.notDeepEqual(m.dragHandle(orig, "se", grab, grab, 16, 16), orig);
});

test("grille PC : le rectangle tracé (aimanté) est exactement celui créé, à 16, 8, 32 px et libre", () => {
  for (const step of [...GRID_STEPS, FREE_STEP]) {
    const x0 = snapTo(103.37, step), y0 = snapTo(211.9, step), x1 = snapTo(260.2, step), y1 = snapTo(300.04, step);
    const draft = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const { doc, ref } = addRect(emptyLevel("perso-g"), "block", draft);
    assert.deepEqual(doc.terrain[ref.i], draft, `pas ${step}`);
  }
});

test("téléphone : clic → px logiques → monde = l'inverse exact du dessin (scale(zoom), translate(−caméra)), boîte décalée, dpr quelconque", () => {
  for (const zoom of [0.6, 1, 2.5, 4]) for (const c of CAMS) {
    const box = { left: 37.5, top: 56 + 24, width: 811.25, height: 456.33 }, surface = { w: 1280, h: 720 }, cam = { ...c, zoom };
    for (const [x, y] of POINTS) { const s = worldToSurface(cam, x, y), cl = surfaceToClient(box, surface, s.x, s.y); near(surfaceToWorld(cam, ...Object.values(clientToSurface(box, surface, cl.x, cl.y))), { x, y }, "téléphone"); }
  }
});
