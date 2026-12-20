import test from "node:test";
import assert from "node:assert/strict";
import { createEditorPointer } from "../src/editor/pointer.js";
import { editorLayout } from "../src/editor/ui.js";
import { newLevelDoc, createEditorModel } from "../src/editor/model.js";
import { createEditorController } from "../src/editor/controller.js";

const ev = (type, props = {}) => Object.assign(new Event(type), props);

function setup(opts = {}) {
  const el = new EventTarget();
  const model = createEditorModel(newLevelDoc("t"));
  const ctl = createEditorController(model, { toast() {} });
  const log = { ui: [], pan: [], pinch: [] };
  let zoom = opts.zoom || 1, active = true, panel = null;
  const layout = () => editorLayout({ panel, canUndo: true, canRedo: true, hasSelection: !!ctl.selection, canDelete: true, tool: ctl.tool, props: [], validated: false, doc: model.doc, info: [], linking: false });
  const ptr = createEditorPointer(el, {
    active: () => active,
    toScreen: (cx, cy) => ({ x: cx, y: cy }),                         // 1 px du navigateur = 1 px logique
    layout,
    view: { toWorld: (sx, sy) => ({ x: sx / zoom, y: sy / zoom }), pan: (dx, dy) => log.pan.push([dx, dy]), pinch: (f, ax, ay) => log.pinch.push([f, ax, ay]), zoom: () => zoom },
    ctl, onUi: (id) => log.ui.push(id),
  });
  const send = (type, id, x, y, extra = {}) => el.dispatchEvent(ev(type, { pointerId: id, clientX: x, clientY: y, ...extra }));
  return { el, model, ctl, log, ptr, send, setActive: (v) => { active = v; }, setPanel: (p) => { panel = p; }, layout, setZoom: (z) => { zoom = z; } };
}
const btn = (s, id) => { const b = s.layout().top.concat(s.layout().tools).find((x) => x.id === id); return [b.x + b.w / 2, b.y + b.h / 2]; };

test("un bouton se déclenche au RELÂCHEMENT, et seulement si le doigt est encore dessus", () => {
  const s = setup();
  const [x, y] = btn(s, "tool:laser");
  s.send("pointerdown", 1, x, y);
  assert.deepEqual(s.log.ui, [], "pas au toucher");
  s.send("pointerup", 1, x, y);
  assert.deepEqual(s.log.ui, ["tool:laser"]);
  s.send("pointerdown", 2, x, y); s.send("pointermove", 2, x, 300); s.send("pointerup", 2, x, 300);
  assert.deepEqual(s.log.ui, ["tool:laser"], "glissé hors du bouton : annulé");
  const [ux, uy] = btn(s, "undo");
  s.model.addTerrain({ x: 100, y: 300, w: 40, h: 40 });
  s.send("pointerdown", 3, ux, uy); s.send("pointerup", 3, ux, uy);
  assert.equal(s.log.ui.at(-1), "undo");
});

test("un bouton désactivé ne se déclenche pas", () => {
  const s = setup();
  const b = s.layout().top.find((x) => x.id === "undo");
  b.disabled = true;
  const orig = s.layout; // la mise en page est recalculée à chaque évènement : on teste via une mise en page où undo est grisé
  const el = new EventTarget();
  const ptr = createEditorPointer(el, { active: () => true, toScreen: (a, b2) => ({ x: a, y: b2 }), layout: () => ({ top: [{ id: "undo", x: 10, y: 8, w: 64, h: 56, disabled: true }], tools: [], props: [], panel: null }), view: { toWorld: () => ({ x: 0, y: 0 }), pan() {}, pinch() {}, zoom: () => 1 }, ctl: s.ctl, onUi: (id) => s.log.ui.push(id) });
  el.dispatchEvent(ev("pointerdown", { pointerId: 1, clientX: 30, clientY: 30 })); el.dispatchEvent(ev("pointerup", { pointerId: 1, clientX: 30, clientY: 30 }));
  assert.deepEqual(s.log.ui, []);
  assert.ok(ptr && orig);
});

test("1 doigt dans le monde édite : dessiner un bloc au doigt", () => {
  const s = setup();
  s.ctl.setTool("terrain");
  s.send("pointerdown", 1, 300, 300); s.send("pointermove", 1, 400, 340); s.send("pointermove", 1, 460, 380); s.send("pointerup", 1, 460, 380);
  assert.deepEqual(s.model.doc.terrain[4], { x: 300, y: 300, w: 160, h: 80 });
  assert.deepEqual(s.log.pan, [], "pas de défilement");
});

test("1 doigt sur du vide (outil Sélection) fait défiler la vue", () => {
  const s = setup();
  s.send("pointerdown", 1, 600, 300); s.send("pointermove", 1, 620, 310); s.send("pointermove", 1, 650, 330); s.send("pointerup", 1, 650, 330);
  assert.deepEqual(s.log.pan, [[20, 10], [30, 20]]);
  assert.equal(s.model.canUndo(), false, "rien modifié");
});

test("un 2e doigt ANNULE l'édition en cours (aucun bloc créé) et passe en pincer/défiler", () => {
  const s = setup();
  const before = JSON.stringify(s.model.doc);
  s.ctl.setTool("terrain");
  s.send("pointerdown", 1, 300, 300); s.send("pointermove", 1, 400, 380);
  assert.ok(s.ctl.preview, "un aperçu est affiché");
  s.send("pointerdown", 2, 700, 300);
  assert.equal(s.ctl.preview, null, "aperçu abandonné");
  assert.equal(s.ptr.mode, "pinch");
  s.send("pointermove", 2, 900, 300);
  assert.ok(s.log.pinch.length > 0 && s.log.pinch[0][0] > 1, "écarter les doigts zoome");
  s.send("pointerup", 2, 900, 300); s.send("pointerup", 1, 400, 380);
  assert.equal(JSON.stringify(s.model.doc), before, "rien n'a été créé");
});

test("pincer : zoom ancré au centre des deux doigts ; déplacer les deux fait défiler", () => {
  const s = setup();
  s.send("pointerdown", 1, 400, 300); s.send("pointerdown", 2, 600, 300);
  s.send("pointermove", 2, 800, 300);
  const [f, ax, ay] = s.log.pinch.at(-1);
  assert.equal(f, 2);
  assert.deepEqual([ax, ay], [600, 300], "centre des deux doigts");
  s.log.pan.length = 0;
  s.send("pointermove", 1, 440, 300);                                   // les deux doigts se déplacent vers la droite
  assert.ok(s.log.pan.reduce((a, [dx]) => a + dx, 0) > 0);
});

test("après un pincement, le doigt restant FAIT DÉFILER et n'édite JAMAIS (pas d'édition par accident)", () => {
  const s = setup();
  s.ctl.setTool("terrain");
  const before = JSON.stringify(s.model.doc);
  s.send("pointerdown", 1, 300, 300); s.send("pointerdown", 2, 600, 300);
  s.send("pointerup", 2, 600, 300);
  assert.equal(s.ptr.mode, "pan");
  s.send("pointermove", 1, 350, 330); s.send("pointerup", 1, 350, 330);
  assert.equal(JSON.stringify(s.model.doc), before);
  assert.ok(s.log.pan.length > 0);
});

test("molette : zoom sous le pointeur", () => {
  const s = setup();
  s.send("wheel", 1, 500, 300, { deltaY: -200 });
  assert.ok(s.log.pinch[0][0] > 1);
  assert.deepEqual([s.log.pinch[0][1], s.log.pinch[0][2]], [500, 300]);
  s.send("wheel", 1, 500, 300, { deltaY: 200 });
  assert.ok(s.log.pinch[1][0] < 1);
});

test("coordonnées du monde : le zoom est pris en compte (un doigt à (400,300) à ×2 tombe en (200,150))", () => {
  const s = setup({ zoom: 2 });
  s.ctl.setTool("terrain");
  s.send("pointerdown", 1, 400, 300); s.send("pointermove", 1, 600, 400); s.send("pointerup", 1, 600, 400);
  assert.deepEqual(s.model.doc.terrain[4], { x: 200, y: 150, w: 100, h: 50 });
});

test("panneau ouvert : modal ; un toucher dedans déclenche son bouton, dehors le ferme, et le monde n'est pas touché", () => {
  const s = setup();
  s.setPanel("file");
  const p = s.layout().panel;
  const save = p.buttons.find((b) => b.id === "file:save");
  s.send("pointerdown", 1, save.x + 10, save.y + 10); s.send("pointerup", 1, save.x + 10, save.y + 10);
  s.send("pointerdown", 2, 20, 300); s.send("pointerup", 2, 20, 300);
  assert.deepEqual(s.log.ui, ["file:save", "panel:close"]);
  assert.equal(s.model.canUndo(), false);
});

test("désactivé (le jeu est en mode normal) : l'éditeur n'écoute rien", () => {
  const s = setup();
  s.setActive(false);
  s.ctl.setTool("terrain");
  s.send("pointerdown", 1, 300, 300); s.send("pointermove", 1, 400, 340); s.send("pointerup", 1, 400, 340);
  s.send("wheel", 1, 500, 300, { deltaY: -200 });
  assert.equal(s.model.canUndo(), false);
  assert.deepEqual(s.log.pinch, []);
});

test("annulation système (pointercancel) en cours d'édition : rien n'est créé", () => {
  const s = setup();
  const before = JSON.stringify(s.model.doc);
  s.ctl.setTool("terrain");
  s.send("pointerdown", 1, 300, 300); s.send("pointermove", 1, 400, 380);
  s.send("pointercancel", 1, 400, 380);
  assert.equal(JSON.stringify(s.model.doc), before);
  assert.equal(s.ptr.mode, null);
});

test("les barres : un doigt posé entre deux boutons ne modifie ni ne fait défiler rien", () => {
  const s = setup();
  s.send("pointerdown", 1, 640, 20); s.send("pointermove", 1, 700, 30); s.send("pointerup", 1, 700, 30);
  assert.deepEqual(s.log.pan, []);
  assert.equal(s.model.canUndo(), false);
});

test("dessin des liens : chaque lien porte une pastille avec son mode (MAINTENU / ACTIVE / DÉSACTIVE / BASCULE)", async () => {
  const { createEditorPainter } = await import("../src/editor/draw.js");
  const m = createEditorModel(newLevelDoc("t"));
  const ctl = createEditorController(m, { toast() {} });
  const door = m.addTrap("DOOR", { x: 900, y: 100, w: 20, h: 540 });
  const p = m.addPlate(300, 640);
  const texts = [];
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === "fillText" ? (s) => texts.push(s) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  const painter = createEditorPainter();
  for (const mode of ["HOLD", "SET_ON", "SET_OFF", "TOGGLE"]) {
    while (m.linkMode(0, door.index) !== mode) m.cycleLink(p.index, door.index);
    ctl.select(p);
    painter.setView({ model: m, ctl, layout: editorLayout({ panel: null, canUndo: false, canRedo: false, hasSelection: true, canDelete: true, tool: "select", props: [], validated: false, doc: m.doc, info: [], linking: false }), validated: false, now: 0 });
    painter.world(ctx, { x: 0, y: 0, zoom: 1 });
  }
  for (const label of ["MAINTENU", "ACTIVE", "DÉSACTIVE", "BASCULE"]) assert.ok(texts.includes(label), label);
});
