// OBJETS TRAVERSABLES (« ghost ») : visibles mais intangibles. Un faux mur, une porte qui ne bloque pas, des pointes inoffensives...
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { collectTerrain } from "../src/core/physics.js";
import { laserBeam, DOOR_CLOSE_TICKS } from "../src/core/traps.js";
import { px } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { newLevelDoc, createEditorModel, validateDoc, surfaceBelow } from "../src/editor/model.js";
import { createEditorController } from "../src/editor/controller.js";
import { createEditorPainter } from "../src/editor/draw.js";
import { editorLayout } from "../src/editor/ui.js";

const BASE = {
  id: "g", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 }],
};
function make(extra = {}) {
  const lv = buildLevel({ ...BASE, ...extra }, { allowEmptyPlates: true }), events = [], st = createGame(lv, events);
  st.robot.x = px(100); st.robot.y = px(600);
  return { lv, st, events, run: (n = 1, inp = 0) => { for (let i = 0; i < n; i++) stepGame(st, lv, inp, events); } };
}
const walkRight = (m, n) => m.run(n, INPUT.RIGHT);
const wall = (extra = {}) => ({ x: 300, y: 540, w: 40, h: 100, ...extra });

test("chargeur : `ghost` est gardé sur les blocs, pièges et boutons (seulement si c'est vrai), et se cumule avec `hidden`", () => {
  const lv = buildLevel({ ...BASE, terrain: [...BASE.terrain, wall({ ghost: true }), wall({ x: 500, ghost: true, hidden: true }), wall({ x: 700, ghost: "oui" })],
    traps: [{ id: "s", type: "SPIKES", rect: { x: 400, y: 620, w: 40, h: 20 }, params: {}, ghost: true }],
    plates: [{ id: "p", rect: { x: 900, y: 634, w: 40, h: 6 }, links: [], ghost: true }] }, { allowEmptyPlates: true });
  assert.equal(lv.terrain[4].ghost, true); assert.deepEqual([lv.terrain[5].ghost, lv.terrain[5].hidden], [true, true]); assert.equal(lv.terrain[6].ghost, undefined);
  assert.equal(lv.traps[0].ghost, true); assert.equal(lv.plates[0].ghost, true);
});

test("bloc traversable : on le TRAVERSE ; le même bloc plein bloque", () => {
  const solid = make({ terrain: [...BASE.terrain, wall()] }); walkRight(solid, 200);
  assert.ok(solid.st.robot.x / 16 + 24 <= 301, "bloqué par le mur plein : " + solid.st.robot.x / 16);
  const ghost = make({ terrain: [...BASE.terrain, wall({ ghost: true })] }); walkRight(ghost, 200);
  assert.ok(ghost.st.robot.x / 16 > 400, "traverse le faux mur : " + ghost.st.robot.x / 16);
  assert.equal(collectTerrain(ghost.lv, ghost.st).some((r) => r.ghost), false, "il n'est plus dans les solides");
});

test("bloc traversable : on ne marche pas dessus (on tombe au travers), et un cadavre non plus", () => {
  const m = make({ terrain: [...BASE.terrain, { x: 60, y: 500, w: 200, h: 20, ghost: true }] });
  m.st.robot.x = px(120); m.st.robot.y = px(440); m.run(60);
  assert.equal(Math.round(m.st.robot.y / 16) + 40, 640, "tombé jusqu'au sol");
  const c = { id: 1, chassis: "RUNNER", x: px(150), y: px(440), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  m.st.carcasses.push(c); m.run(60);
  assert.equal(Math.round(c.y / 16) + 40, 640, "le cadavre aussi traverse");
});

test("porte traversable : fermée elle ne bloque pas, et en se refermant elle n'écrase personne", () => {
  const d = (ghost) => ({ id: "d", type: "DOOR", rect: { x: 300, y: 100, w: 20, h: 540 }, params: {}, ...(ghost ? { ghost: true } : {}) });
  const closed = make({ traps: [d(false)] }); walkRight(closed, 200);
  assert.ok(closed.st.robot.x / 16 + 24 <= 301, "la porte fermée ordinaire bloque");
  const ghost = make({ traps: [d(true)] }); walkRight(ghost, 200);
  assert.ok(ghost.st.robot.x / 16 > 400, "la porte traversable laisse passer");
  const crush = make({ traps: [{ id: "d", type: "DOOR", rect: { x: 300, y: 100, w: 20, h: 540 }, params: { startOn: true, tempo: 1 }, ghost: true }] });
  for (let k = 0; k < 200 && crush.st.robot; k++) { crush.st.robot.x = px(302); crush.st.robot.y = px(600); crush.st.robot.vx = 0; crush.run(1); }
  assert.equal(crush.st.deaths, 0, "elle se ferme et se rouvre sans jamais écraser");
  assert.ok(DOOR_CLOSE_TICKS > 0);
});

test("pointes et lasers traversables : inoffensifs ; les mêmes pièges ordinaires tuent", () => {
  const hit = (traps) => { const m = make({ traps }); m.st.robot.x = px(410); m.st.robot.y = px(600); m.run(30); return m.st.deaths; };
  const spikes = (ghost) => ({ id: "s", type: "SPIKES", rect: { x: 400, y: 620, w: 60, h: 20 }, params: {}, ...(ghost ? { ghost: true } : {}) });
  const laser = (ghost) => ({ id: "l", type: "LASER", rect: { x: 410, y: 100, w: 12, h: 540 }, params: { emitter: "TOP", always: true }, ...(ghost ? { ghost: true } : {}) });
  assert.equal(hit([spikes(false)]), 1); assert.equal(hit([spikes(true)]), 0);
  assert.equal(hit([laser(false)]), 1); assert.equal(hit([laser(true)]), 0);
});

test("un faux mur ne bloque pas un laser (son faisceau passe), un vrai mur l'arrête", () => {
  const len = (ghost) => { const m = make({ terrain: [...BASE.terrain, { x: 400, y: 300, w: 100, h: 40, ...(ghost ? { ghost: true } : {}) }], traps: [{ id: "l", type: "LASER", rect: { x: 440, y: 100, w: 12, h: 540 }, params: { emitter: "TOP", always: true } }] }); return laserBeam(m.lv, m.st, 0).h; };
  assert.ok(len(false) < len(true), "le vrai mur raccourcit le faisceau");
  assert.equal(len(true), 540 * 16);
});

test("bouton traversable : il ne s'enfonce JAMAIS (plaque, interrupteur, détecteur)", () => {
  for (const kind of [undefined, "SWITCH", "DETECTOR"]) {
    const rect = kind === "DETECTOR" ? { x: 400, y: 540, w: 6, h: 100 } : { x: 400, y: 634, w: 40, h: 6 };
    const m = make({ traps: [{ id: "d", type: "DOOR", rect: { x: 800, y: 100, w: 20, h: 540 }, params: {} }], plates: [{ id: "p", ...(kind ? { kind } : {}), rect, links: [{ id: "d", mode: "SET_ON" }], ghost: true }] });
    m.st.robot.x = px(396); m.st.robot.y = px(600); m.run(10);
    assert.equal(m.st.plates[0].pressed, false, String(kind)); assert.equal(m.st.traps[0].state, "CLOSED");
  }
});

test("portail et inverseur traversables : inertes (départ comme arrivée)", () => {
  const portal = (id, x, pair, extra = {}) => ({ id, type: "PORTAL", rect: { x, y: 632, w: 44, h: 8 }, params: pair ? { pair } : {}, ...extra });
  const m = make({ traps: [portal("a", 200, "b", { ghost: true }), portal("b", 700)] }); m.st.robot.x = px(210); m.run(5);
  assert.equal(m.st.transit, null, "départ traversable");
  const n = make({ traps: [portal("a", 200, "b"), portal("b", 700, null, { ghost: true })] }); n.st.robot.x = px(210); n.run(5);
  assert.equal(n.st.transit, null, "arrivée traversable : on ne s'y rend pas");
  const ok = make({ traps: [portal("a", 200, "b"), portal("b", 700)] }); ok.st.robot.x = px(210); ok.run(2);
  assert.ok(ok.st.transit, "(témoin : les mêmes portails ordinaires fonctionnent)");
  const inv = make({ traps: [{ id: "i", type: "INVERTER", rect: { x: 500, y: 632, w: 44, h: 8 }, params: { dir: "UP" }, ghost: true }] }); inv.st.robot.x = px(510); inv.run(5);
  assert.equal(inv.st.transit, null);
});

test("un bloc traversable sous le plafond n'est pas la surface d'arrivée d'un inverseur", () => {
  const lv = buildLevel({ ...BASE, terrain: [...BASE.terrain, { x: 480, y: 100, w: 100, h: 20, ghost: true }], traps: [{ id: "i", type: "INVERTER", rect: { x: 500, y: 632, w: 44, h: 8 }, params: { dir: "UP" } }] });
  assert.equal(lv.traps[0].gate.surfaceY / 16, 100, "le rayon va jusqu'au vrai plafond, à travers le faux bloc");
});

// ===================== ÉDITEUR =====================
const fresh = () => createEditorModel(newLevelDoc("t"));
const lbl = (m, sel, id) => (m.propertyButtons(sel).find((b) => b.id === id) || {}).label;

test("éditeur : TRAVERSABLE bascule pour un bloc, un piège et un bouton ; un faux sol n'est pas une surface pour poser un bouton", () => {
  const m = fresh();
  const t = m.addTerrain({ x: 300, y: 500, w: 100, h: 40 }), s = m.addTrap("SPIKES", { x: 500, y: 620, w: 60, h: 20 }), p = m.addPlate(700, 640);
  for (const [sel, list] of [[t, "terrain"], [s, "traps"], [p, "plates"]]) {
    assert.equal(lbl(m, sel, "ghost"), "TRAVERSABLE : NON");
    m.cycleProperty(sel, "ghost");
    assert.equal(m.doc[list][sel.index].ghost, true); assert.equal(lbl(m, sel, "ghost"), "TRAVERSABLE : OUI (INTANGIBLE)");
  }
  assert.equal(validateDoc(m.doc).errors.length, 0);
  assert.equal(surfaceBelow(m.doc, 350, 300), 640, "le bloc traversable n'arrête pas la recherche du sol");
  const q = m.addPlate(350, 480);
  assert.equal(m.doc.plates[q.index].rect.y + m.doc.plates[q.index].rect.h, 640, "un bouton posé au-dessus tombe jusqu'au vrai sol");
  m.cycleProperty(t, "ghost"); assert.equal(m.doc.terrain[t.index].ghost, undefined);
});

test("éditeur : un bouton traversable relié à un piège est signalé (il ne marchera jamais)", () => {
  const m = fresh();
  const d = m.addTrap("DOOR", { x: 800, y: 100, w: 20, h: 540 }), p = m.addPlate(300, 640);
  m.cycleLink(p.index, d.index);
  assert.ok(!validateDoc(m.doc).warnings.some((w) => /traversable/.test(w)));
  m.cycleProperty(p, "ghost");
  assert.ok(validateDoc(m.doc).warnings.some((w) => /traversable : il ne s'enfoncera jamais/.test(w)));
});

test("éditeur : les éléments traversables sont repérés (étiquette « TRAVERSABLE »), cumulables avec « CACHÉ »", () => {
  const texts = (m) => {
    const out = [];
    const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === "fillText" ? (s) => out.push(s) : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
    const ctl = createEditorController(m, { toast() {} }), painter = createEditorPainter();
    painter.setView({ model: m, ctl, layout: editorLayout({ panel: null, canUndo: false, canRedo: false, hasSelection: false, canDelete: false, tool: "select", props: [], validated: false, doc: m.doc, info: [], linking: false }), validated: false, now: 0 });
    painter.world(ctx, { x: 0, y: 0, zoom: 1 });
    return out;
  };
  const m = fresh();
  assert.ok(!texts(m).includes("TRAVERSABLE"));
  const t = m.addTerrain({ x: 300, y: 500, w: 100, h: 40 }); m.cycleProperty(t, "ghost");
  assert.ok(texts(m).includes("TRAVERSABLE") && !texts(m).includes("CACHÉ"));
  m.cycleProperty(t, "visible");
  assert.ok(texts(m).includes("TRAVERSABLE") && texts(m).includes("CACHÉ"), "un passage secret : caché ET traversable");
});

test("niveau partagé : `ghost` survit à l'export / l'import", async () => {
  const { exportLevelText, parseLevelText } = await import("../src/platform/custom.js");
  const m = fresh(); const t = m.addTerrain({ x: 300, y: 500, w: 100, h: 40 }); m.cycleProperty(t, "ghost");
  const r = parseLevelText(exportLevelText(m.doc), []);
  assert.ok(r.ok, r.error); assert.equal(r.doc.terrain.at(-1).ghost, true);
});
