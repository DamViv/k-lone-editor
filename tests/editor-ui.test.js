import test from "node:test";
import assert from "node:assert/strict";
import { editorLayout, hitEditorUi, isUiPoint, TOOL_DEFS, BAR_TOP, BAR_BOTTOM, MIN_BUTTON, bodyName } from "../src/editor/ui.js";
import { newLevelDoc } from "../src/editor/model.js";
import { TOOLS } from "../src/editor/controller.js";

const base = (o = {}) => ({ panel: null, canUndo: true, canRedo: true, hasSelection: false, canDelete: false, tool: "select", props: [], validated: false, doc: newLevelDoc("t"), info: [], linking: false, ...o });
const all = (l) => [...l.top, ...l.tools, ...l.props, ...(l.panel ? l.panel.buttons : [])];
const inScreen = (b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= 1280 && b.y + b.h <= 720;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("l'éditeur propose exactement les outils du contrôleur, dans l'ordre", () => {
  assert.deepEqual(TOOL_DEFS.map((t) => t.id), TOOLS);
});

test("barres : tous les boutons tiennent à l'écran, sans se chevaucher, et sont assez grands pour un pouce", () => {
  for (const s of [base(), base({ hasSelection: true, canDelete: true, props: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }] })]) {
    const l = editorLayout(s);
    const bs = [...l.top, ...l.tools, ...l.props];
    for (const b of bs) { assert.ok(inScreen(b), `${b.id} sort de l'écran`); assert.ok(b.h >= MIN_BUTTON - 10 && b.w >= 56, `${b.id} : ${b.w}x${b.h} trop petit`); }
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) assert.ok(!overlap(bs[i], bs[j]), `${bs[i].id} chevauche ${bs[j].id}`);
    for (const b of l.top) assert.ok(b.y + b.h <= BAR_TOP, "la barre du haut tient dans sa hauteur");
    for (const b of l.tools) assert.ok(b.y >= 720 - BAR_BOTTOM, "les outils sont dans la barre du bas");
  }
});

test("barres : les outils couvrent toute la largeur, sans trou ni débordement", () => {
  const l = editorLayout(base());
  assert.equal(l.tools.length, TOOL_DEFS.length);
  assert.ok(l.tools[0].x <= 4 && l.tools.at(-1).x + l.tools.at(-1).w >= 1276);
  assert.ok(l.tools.every((t) => t.w >= 85), "chaque outil reste large (14 outils) : " + Math.min(...l.tools.map((t) => t.w)));
});

test("outil actif, boutons désactivés, état validé : reflétés dans la mise en page", () => {
  const l = editorLayout(base({ tool: "laser", canUndo: false, canDelete: false, validated: true }));
  assert.deepEqual(l.tools.filter((t) => t.active).map((t) => t.tool), ["laser"]);
  assert.equal(l.top.find((b) => b.id === "undo").disabled, true);
  assert.equal(l.top.find((b) => b.id === "redo").disabled, false);
  assert.equal(l.top.find((b) => b.id === "delete").disabled, true);
  assert.equal(l.status.validated, true);
});

test("propriétés : les boutons de la sélection apparaissent à droite sous la barre ; 'relier' s'allume en mode liaison", () => {
  const l = editorLayout(base({ hasSelection: true, linking: true, props: [{ id: "link", label: "RELIER" }, { id: "heavy", label: "LOURDE" }] }));
  assert.equal(l.props.length, 2);
  assert.ok(l.props.every((p) => p.y >= BAR_TOP && p.x >= 900));
  assert.equal(l.props.find((p) => p.id === "prop:link").active, true);
  assert.equal(editorLayout(base({ hasSelection: false, props: [{ id: "x", label: "X" }] })).props.length, 0, "rien sans sélection");
});

test("panneau Fichier : modal, tous les boutons dedans, sans chevauchement ; toucher dehors le ferme", () => {
  const l = editorLayout(base({ panel: "file" }));
  const p = l.panel;
  assert.ok(p && p.buttons.length >= 7);
  for (const b of p.buttons) { assert.ok(inScreen(b)); assert.ok(b.x >= p.rect.x && b.x + b.w <= p.rect.x + p.rect.w && b.y >= p.rect.y && b.y + b.h <= p.rect.y + p.rect.h, `${b.id} dans le panneau`); assert.ok(b.h >= 56); }
  for (let i = 0; i < p.buttons.length; i++) for (let j = i + 1; j < p.buttons.length; j++) assert.ok(!overlap(p.buttons[i], p.buttons[j]));
  const save = p.buttons.find((b) => b.id === "file:save");
  assert.equal(hitEditorUi(l, save.x + 5, save.y + 5).id, "file:save");
  assert.equal(hitEditorUi(l, 10, 300).id, "panel:close", "un toucher en dehors du panneau le ferme");
  assert.equal(hitEditorUi(l, p.rect.x + 5, p.rect.y + 5).id, "panel:inside", "dans le panneau mais hors bouton : ne ferme pas");
  const topBtn = l.top.find((b) => b.id === "test");
  assert.equal(hitEditorUi(l, topBtn.x + 5, topBtn.y + 5).id, "panel:close", "les barres ne répondent plus quand un panneau est ouvert");
});

test("panneau Réglages : un bouton par corps (actif s'il est proposé), corps de départ, cadavres max et difficulté avec − et +", () => {
  const doc = newLevelDoc("t"); doc.roster = ["RUNNER", "VACUUM"]; doc.startChassis = "VACUUM"; doc.maxCarcasses = 4; doc.difficulty = 3;
  const l = editorLayout(base({ panel: "settings", doc }));
  const p = l.panel;
  const bodies = p.buttons.filter((b) => b.id.startsWith("set:body:"));
  assert.equal(bodies.length, 4);
  assert.deepEqual(bodies.filter((b) => b.active).map((b) => b.id), ["set:body:RUNNER", "set:body:VACUUM"]);
  assert.ok(p.buttons.some((b) => b.id === "set:start" && /ASPIRATEUR/.test(b.label)));
  for (const id of ["set:carc:-1", "set:carc:+1", "set:diff:-1", "set:diff:+1"]) assert.ok(p.buttons.some((b) => b.id === id), id);
  assert.ok(p.lines.includes("CADAVRES MAX : 4") && p.lines.includes("DIFFICULTÉ : 3 / 5"));
  for (const b of p.buttons) { assert.ok(inScreen(b)); assert.ok(b.x >= p.rect.x && b.x + b.w <= p.rect.x + p.rect.w && b.y + b.h <= p.rect.y + p.rect.h, `${b.id} dans le panneau`); }
  for (let i = 0; i < p.buttons.length; i++) for (let j = i + 1; j < p.buttons.length; j++) assert.ok(!overlap(p.buttons[i], p.buttons[j]), `${p.buttons[i].id} / ${p.buttons[j].id}`);
  assert.equal(bodyName("ATTRACTOR"), "PLANEUR");
});

test("panneau Infos : titre selon la validation, au plus 10 lignes", () => {
  const l = editorLayout(base({ panel: "info", validated: false, info: Array.from({ length: 14 }, (_, i) => "ligne " + i) }));
  assert.equal(l.panel.title, "NIVEAU NON VALIDÉ");
  assert.equal(l.panel.lines.length, 10);
  assert.equal(editorLayout(base({ panel: "info", validated: true })).panel.title, "NIVEAU VALIDÉ");
});

test("zones : isUiPoint distingue le monde des barres ; le milieu de l'écran appartient au monde", () => {
  const l = editorLayout(base());
  assert.equal(isUiPoint(l, 640, 360), false);
  assert.equal(isUiPoint(l, 640, 10), true);
  assert.equal(isUiPoint(l, 640, 700), true);
  assert.equal(isUiPoint(l, 5, BAR_TOP + 5), false);
});
