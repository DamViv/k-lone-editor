// PRÉREQUIS ENTRE BOUTONS, côté éditeur : choisir le bouton qui doit être activé d'abord, À VIE ou TANT QUE, sans boucle.
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { createRenderer } from "../src/render/renderer.js";
import { px } from "../src/core/constants.js";
import { newLevelDoc, createEditorModel, validateDoc } from "../src/editor/model.js";
import { createEditorController } from "../src/editor/controller.js";
import { createEditorPainter } from "../src/editor/draw.js";
import { editorLayout } from "../src/editor/ui.js";

const fresh = () => createEditorModel(newLevelDoc("t"));
const loads = (d) => { try { buildLevel(d, { allowEmptyPlates: true }); return true; } catch (_) { return false; } };
const lbl = (m, sel, id) => (m.propertyButtons(sel).find((b) => b.id === id) || {}).label;
function three() { const m = fresh(); const a = m.addPlate(200, 640), b = m.addPlate(400, 640), c = m.addPlate(600, 640); return { m, a, b, c }; }

test("toggleRequire : ajoute un prérequis (À VIE par défaut), le retire au 2e toucher ; refuse de dépendre de soi-même", () => {
  const { m, a, b } = three();
  let r = m.toggleRequire(b.index, a.index);
  assert.equal(r.action, "ADD"); assert.match(r.msg, /plate2.*qu'après.*plate1/);
  assert.deepEqual(m.doc.plates[b.index].requires, { ids: ["plate1"], mode: "ONCE" });
  assert.ok(loads(m.doc));
  r = m.toggleRequire(b.index, a.index);
  assert.equal(r.action, "REMOVE"); assert.equal(m.doc.plates[b.index].requires, undefined, "plus de prérequis : le champ disparaît");
  assert.equal(m.toggleRequire(a.index, a.index).action, "SELF");
  assert.equal(m.toggleRequire(a.index, 99), null);
});

test("toggleRequire : plusieurs prérequis (ET) et refus des BOUCLES, directes ou par un détour", () => {
  const { m, a, b, c } = three();
  m.toggleRequire(c.index, a.index); m.toggleRequire(c.index, b.index);
  assert.deepEqual(m.doc.plates[c.index].requires.ids, ["plate1", "plate2"]);
  assert.equal(m.toggleRequire(a.index, c.index).action, "CYCLE", "A dépendrait de C qui dépend de A");
  m.toggleRequire(b.index, a.index);
  assert.equal(m.toggleRequire(a.index, b.index).action, "CYCLE", "boucle directe A <-> B");
  m.toggleRequire(b.index, c.index);
  assert.equal(m.toggleRequire(a.index, b.index).action, "CYCLE", "A -> B -> C -> A");
  assert.ok(loads(m.doc), "le document reste toujours chargeable");
});

test("propriétés : DÉPEND D'UN BOUTON, puis DÉVERROUILLÉ : À VIE -> TANT QUE -> retirer ; jamais plus de 9 boutons de propriétés (la colonne ne déborde pas)", () => {
  const { m, a, b } = three();
  assert.equal(lbl(m, b, "require"), "DÉPEND D'UN BOUTON"); assert.equal(lbl(m, b, "requireMode"), undefined);
  m.toggleRequire(b.index, a.index);
  assert.match(lbl(m, b, "requireMode"), /À VIE/);
  m.cycleProperty(b, "requireMode"); assert.equal(m.doc.plates[b.index].requires.mode, "HELD"); assert.match(lbl(m, b, "requireMode"), /TANT QUE/);
  m.cycleProperty(b, "requireMode"); assert.equal(m.doc.plates[b.index].requires, undefined, "3e appui : prérequis retirés");
  assert.equal(m.cycleProperty(b, "requireMode"), false);
  m.toggleRequire(b.index, a.index); m.cycleProperty(b, "plateOrient"); m.cycleProperty(b, "visible"); m.cycleProperty(b, "ghost");
  for (let i = 0; i < m.doc.plates.length; i++) assert.ok(m.propertyButtons({ kind: "plate", index: i }).length <= 9, "boutons de propriétés : " + m.propertyButtons({ kind: "plate", index: i }).length);
  const d = m.addTrap("DOOR", { x: 800, y: 100, w: 20, h: 540 }); for (let k = 0; k < 3; k++) m.cycleProperty(d, "tempo"); m.cycleProperty(d, "ghost");
  assert.ok(m.propertyButtons(d).length <= 9);
});

test("supprimer un bouton le retire des prérequis des autres (aucun prérequis fantôme, le niveau reste chargeable)", () => {
  const { m, a, b, c } = three();
  m.toggleRequire(c.index, a.index); m.toggleRequire(c.index, b.index);
  m.remove(a);
  assert.deepEqual(m.doc.plates[1].requires.ids, ["plate2"]);
  m.remove({ kind: "plate", index: 0 });
  assert.equal(m.doc.plates[0].requires, undefined, "plus aucun prérequis : le champ disparaît");
  assert.ok(loads(m.doc));
});

test("contrôleur : « DÉPEND D'UN BOUTON » puis un toucher sur l'autre bouton ; un 2e toucher le retire ; ailleurs, un message ; relier un piège annule ce mode", () => {
  const model = fresh(), toasts = [];
  const ctl = createEditorController(model, { toast: (t) => toasts.push(t) });
  const tap = (x, y) => { ctl.down(x, y, 1); ctl.up(x, y, 1); };
  model.addPlate(200, 640); const b = model.addPlate(400, 640);
  ctl.select(b);
  assert.equal(ctl.pressProperty("require"), true); assert.equal(ctl.requiring, true);
  assert.ok(toasts.some((t) => /EN PREMIER/.test(t)));
  tap(200, 636);
  assert.deepEqual(model.doc.plates[1].requires.ids, ["plate1"]); assert.ok(toasts.some((t) => /qu'après/.test(t)));
  tap(200, 636);
  assert.equal(model.doc.plates[1].requires, undefined);
  tap(900, 300); assert.ok(toasts.some((t) => /qui doit être activé en premier/.test(t)));
  tap(400, 636); assert.ok(toasts.some((t) => /lui-même/.test(t)));
  assert.equal(ctl.requiring, true, "reste en mode jusqu'à ce qu'on le quitte");
  ctl.pressProperty("link"); assert.equal(ctl.requiring, false); assert.equal(ctl.linking, true);
  ctl.pressProperty("require"); assert.equal(ctl.linking, false); assert.equal(ctl.requiring, true);
  ctl.select(null); assert.equal(ctl.requiring, false);
});

test("interface : le bouton « DÉPEND D'UN BOUTON » s'allume pendant la sélection ; validation : un prérequis traversable est signalé", () => {
  const lay = editorLayout({ panel: null, canUndo: false, canRedo: false, hasSelection: true, canDelete: true, tool: "select", props: [{ id: "require", label: "X" }, { id: "link", label: "Y" }], validated: false, doc: newLevelDoc("t"), info: [], linking: false, requiring: true });
  assert.equal(lay.props.find((p) => p.id === "prop:require").active, true); assert.equal(lay.props.find((p) => p.id === "prop:link").active, false);
  const { m, a, b } = three();
  m.toggleRequire(b.index, a.index); m.cycleProperty(a, "ghost");
  assert.ok(validateDoc(m.doc).warnings.some((w) => /dépend d'un bouton traversable/.test(w)));
});

test("dessin : un bouton sélectionné montre ses prérequis (« APRÈS » / « TANT QUE ») et ceux qu'il débloque (« DÉBLOQUE »)", () => {
  const texts = (m, sel) => {
    const out = []; const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === "fillText" ? (s) => out.push(s) : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
    const ctl = createEditorController(m, { toast() {} }), painter = createEditorPainter(); ctl.select(sel);
    painter.setView({ model: m, ctl, layout: editorLayout({ panel: null, canUndo: false, canRedo: false, hasSelection: true, canDelete: true, tool: "select", props: [], validated: false, doc: m.doc, info: [], linking: false }), validated: false, now: 0 });
    painter.world(ctx, { x: 0, y: 0, zoom: 1 }); return out;
  };
  const { m, a, b } = three();
  m.toggleRequire(b.index, a.index);
  assert.ok(texts(m, b).includes("APRÈS")); assert.ok(texts(m, a).includes("DÉBLOQUE"));
  m.cycleProperty(b, "requireMode");
  assert.ok(texts(m, b).includes("TANT QUE")); assert.ok(texts(m, a).includes("DÉBLOQUE (tant que)"));
});

test("DE L'ÉDITEUR AU MOTEUR : le bouton verrouillé posé dans l'éditeur ne marche qu'après l'autre", () => {
  const { m, a, b } = three();
  const d = m.addTrap("DOOR", { x: 900, y: 100, w: 20, h: 540 });
  m.cycleProperty(a, "kind"); m.cycleProperty(b, "kind");
  m.cycleLink(b.index, d.index); m.cycleLink(b.index, d.index);                      // MAINTENU -> ACTIVE
  m.toggleRequire(b.index, a.index);
  const lv = buildLevel(m.doc, { allowEmptyPlates: true }), st = createGame(lv, []);
  const run = (n) => { for (let i = 0; i < n; i++) stepGame(st, lv, 0, []); };
  const stand = (i) => { const r = lv.plates[i].rect; st.robot.x = px(r.x / 16 + r.w / 32 - 12); st.robot.y = px(600); st.robot.vx = 0; };
  stand(b.index); run(5); assert.equal(st.traps[0].state, "CLOSED", "B est verrouillé");
  stand(a.index); run(3); stand(b.index); run(25); stand(b.index); run(3);
  assert.equal(st.traps[0].state, "OPEN", "A activé : B ouvre la porte");
});

test("niveau partagé : les prérequis survivent à l'export / l'import", async () => {
  const { exportLevelText, parseLevelText } = await import("../src/platform/custom.js");
  const { m, a, b } = three(); m.toggleRequire(b.index, a.index); m.cycleProperty(b, "requireMode");
  const r = parseLevelText(exportLevelText(m.doc), []);
  assert.ok(r.ok, r.error); assert.deepEqual(r.doc.plates[1].requires, { ids: ["plate1"], mode: "HELD" });
});

test("rendu : un bouton verrouillé reçoit un cadenas (plus de traits qu'un bouton libre) et un fil vers son prérequis ; plus de cadenas une fois ouvert", () => {
  const counts = {};
  const mock = () => new Proxy({}, { get(o, k) { if (k in o) return o[k]; if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} }); return (...a) => { counts[k] = (counts[k] || 0) + 1; }; }, set(o, k, v) { o[k] = v; return true; } });
  const cv = (w, h) => { const c = { width: w, height: h }; c.getContext = () => (c.g ||= mock()); return c; };
  const BASE = { id: "r", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1180, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 }] };
  const arcs = (requires, open) => {
    for (const k in counts) delete counts[k];
    const lv = buildLevel({ ...BASE, plates: [{ id: "a", kind: "SWITCH", rect: { x: 300, y: 634, w: 30, h: 6 }, links: [] }, { id: "b", kind: "SWITCH", rect: { x: 500, y: 634, w: 30, h: 6 }, links: [], ...(requires ? { requires: { ids: ["a"] } } : {}) }] }, { allowEmptyPlates: true });
    const st = createGame(lv, []); if (open) st.plates[1].open = true;
    const r = createRenderer(mock(), { createCanvas: cv }); r.setHudVisible(false); r.draw(st, lv, 100000);
    return (counts.arc || 0) + (counts.strokeRect || 0);
  };
  const free = arcs(false, true), locked = arcs(true, false), opened = arcs(true, true);
  assert.ok(locked > free, `cadenas dessiné : ${locked} > ${free}`);
  assert.equal(opened, free + 0, "déverrouillé depuis longtemps : plus de cadenas (le fil pointillé ne compte pas dans arc/strokeRect)");
});
