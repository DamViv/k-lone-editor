import test from "node:test";
import assert from "node:assert/strict";
import { newLevelDoc, createEditorModel, validateDoc, boundsOf } from "../src/editor/model.js";
import { createEditorController, TOOLS } from "../src/editor/controller.js";
import { solveLevel, goals, rle, replay } from "../tools/solver.js";

function setup() {
  const model = createEditorModel(newLevelDoc("t-1"));
  const toasts = [];
  const ctl = createEditorController(model, { toast: (m) => toasts.push(m) });
  return { model, ctl, toasts };
}
/** Un geste complet : pose le doigt en (x0,y0), glisse jusqu'à (x1,y1) en plusieurs étapes, relève. Renvoie les réponses. */
function gesture(ctl, x0, y0, x1 = x0, y1 = y0, zoom = 1) {
  const out = [ctl.down(x0, y0, zoom)];
  for (let i = 1; i <= 6; i++) out.push(ctl.move(x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * i) / 6, zoom));
  out.push(ctl.up(x1, y1, zoom));
  return out;
}
const tap = (ctl, x, y, zoom = 1) => gesture(ctl, x, y, x, y, zoom);

test("outils : la liste est celle que l'interface propose, 'select' d'abord", () => {
  assert.equal(TOOLS[0], "select");
  assert.equal(new Set(TOOLS).size, TOOLS.length);
  const { ctl } = setup();
  assert.equal(ctl.setTool("bloc-inconnu"), false);
  assert.equal(ctl.setTool("terrain"), true);
  assert.equal(ctl.tool, "terrain");
});

test("sélection : toucher un élément le sélectionne ; toucher le vide défile la vue (le doigt panoramique) et désélectionne", () => {
  const { ctl, model } = setup();
  model.addTerrain({ x: 300, y: 500, w: 100, h: 40 });
  assert.equal(ctl.down(350, 520), "edit");
  ctl.up(350, 520);
  assert.deepEqual(ctl.selection, { kind: "terrain", index: 4 });
  const undo = model.canUndo();
  assert.equal(ctl.down(700, 300), "pan");
  assert.equal(ctl.move(710, 300), "pan");
  ctl.up(710, 300);
  assert.equal(ctl.selection, null);
  assert.equal(model.canUndo(), undo, "rien n'a été modifié");
});

test("déplacer : un simple toucher ne bouge rien (pas d'historique) ; un glissement déplace d'un nombre entier de pas de grille", () => {
  const { ctl, model } = setup();
  model.addTerrain({ x: 300, y: 500, w: 100, h: 40 });
  const before = JSON.stringify(model.doc);
  tap(ctl, 350, 520);
  assert.equal(JSON.stringify(model.doc), before, "un toucher ne modifie rien");
  const r = gesture(ctl, 350, 520, 447, 481);
  assert.ok(r.every((x) => x === "edit"));
  assert.deepEqual(model.doc.terrain[4], { x: 400, y: 460, w: 100, h: 40 });
  assert.deepEqual(ctl.selection, { kind: "terrain", index: 4 }, "reste sélectionné");
});

test("aperçu : pendant le glissement l'aperçu montre où ira l'élément, sans rien modifier avant le relâchement", () => {
  const { ctl, model } = setup();
  model.addTerrain({ x: 300, y: 500, w: 100, h: 40 });
  const before = JSON.stringify(model.doc);
  ctl.down(350, 520); ctl.move(450, 520);
  assert.equal(ctl.preview.kind, "move");
  assert.deepEqual(ctl.preview.rect, { x: 400, y: 500, w: 100, h: 40 });
  assert.equal(JSON.stringify(model.doc), before, "rien n'est écrit tant que le doigt est posé");
  ctl.cancel();
  assert.equal(ctl.preview, null);
  assert.equal(JSON.stringify(model.doc), before);
  assert.equal(ctl.dragging, false);
});

test("redimensionner : saisir la poignée d'un bloc sélectionné l'étire ; l'aperçu est identique au résultat", () => {
  const { ctl, model } = setup();
  model.addTerrain({ x: 300, y: 400, w: 100, h: 80 });
  tap(ctl, 350, 440);                                          // sélection
  ctl.down(400, 480);                                          // coin bas-droit = poignée "se"
  ctl.move(460, 520);
  const pv = ctl.preview;
  assert.equal(pv.kind, "resize");
  ctl.up(460, 520);
  assert.deepEqual(model.doc.terrain[4], pv.rect, "ce qu'on a vu est ce qu'on obtient");
  assert.deepEqual(model.doc.terrain[4], { x: 300, y: 400, w: 160, h: 120 });
});

test("dessiner : tirer un rectangle crée le bloc (même tiré à l'envers), le sélectionne, et revient à l'outil Sélection", () => {
  const { ctl, model } = setup();
  ctl.setTool("terrain");
  gesture(ctl, 300, 500, 460, 560);
  assert.deepEqual(model.doc.terrain[4], { x: 300, y: 500, w: 160, h: 60 });
  assert.equal(ctl.tool, "select");
  assert.deepEqual(ctl.selection, { kind: "terrain", index: 4 });
  ctl.setTool("terrain");
  gesture(ctl, 700, 600, 600, 540);
  assert.deepEqual(model.doc.terrain[5], { x: 600, y: 540, w: 100, h: 60 }, "tiré vers le haut-gauche");
});

test("dessiner : un simple toucher pose un élément par défaut ; laser et porte vont du plafond au sol", () => {
  const { ctl, model } = setup();
  ctl.setTool("terrain"); tap(ctl, 500, 400);
  assert.deepEqual(model.doc.terrain[4], { x: 450, y: 380, w: 100, h: 40 });
  ctl.setTool("spikes"); tap(ctl, 600, 630);
  assert.deepEqual(model.doc.traps[0].rect, { x: 550, y: 620, w: 100, h: 20 }, "posées sur le sol");
  ctl.setTool("laser"); tap(ctl, 700, 400);
  assert.deepEqual(model.doc.traps[1].rect, { x: 690, y: 100, w: 10, h: 540 }, "épaisseur accrochée à la grille de 10");
  ctl.setTool("door"); tap(ctl, 800, 400);
  assert.deepEqual(model.doc.traps[2].rect, { x: 790, y: 100, w: 20, h: 540 });
  assert.equal(validateDoc(model.doc).errors.length, 0);
});

test("annuler un geste (un 2e doigt arrive) : rien n'est créé", () => {
  const { ctl, model } = setup();
  const before = JSON.stringify(model.doc);
  ctl.setTool("terrain");
  ctl.down(300, 500); ctl.move(400, 560);
  assert.ok(ctl.preview);
  ctl.cancel();
  ctl.up(400, 560);
  assert.equal(JSON.stringify(model.doc), before);
});

test("poser : plaque, départ, sortie, imprimante, nettoyeur : au relâchement, aimantés au sol ; la sélection devient le nouvel élément", () => {
  const { ctl, model } = setup();
  ctl.setTool("plate"); gesture(ctl, 300, 560, 320, 630);
  assert.equal(model.doc.plates[0].rect.y, 634, "la plaque finit sur le sol là où le doigt a été relevé");
  assert.deepEqual(ctl.selection, { kind: "plate", index: 0 });
  ctl.setTool("entry"); tap(ctl, 200, 600);
  assert.equal(model.doc.entry.y, 600);
  ctl.setTool("exit"); tap(ctl, 1100, 600);
  assert.equal(model.doc.exit.y, 560);
  ctl.setTool("checkpoint"); tap(ctl, 600, 600);
  assert.equal(model.doc.checkpoints.length, 1);
  ctl.setTool("janitor"); tap(ctl, 900, 300);
  assert.equal(model.doc.cleaners[0].behavior, "JANITOR");
  assert.equal(ctl.tool, "select");
  assert.equal(validateDoc(model.doc).errors.length, 0);
});

test("Nettoyeur trop près du départ : refusé et annulé, avec un message ; le niveau reste valide", () => {
  const { ctl, model, toasts } = setup();
  const before = JSON.stringify(model.doc);
  ctl.setTool("warden"); tap(ctl, 160, 560);
  assert.equal(JSON.stringify(model.doc), before, "le Warden n'est pas resté");
  assert.ok(toasts.some((t) => /éloignez le Nettoyeur/.test(t)), toasts.join("|"));
  assert.equal(ctl.selection, null);
  ctl.setTool("warden"); tap(ctl, 900, 300);
  assert.equal(model.doc.cleaners.length, 1, "loin du départ : accepté");
});

test("limite d'imprimantes : la 5e est refusée avec un message", () => {
  const { ctl, model, toasts } = setup();
  for (let i = 0; i < 5; i++) { ctl.setTool("checkpoint"); tap(ctl, 200 + i * 200, 600); }
  assert.equal(model.doc.checkpoints.length, 4);
  assert.ok(toasts.some((t) => /5 imprimantes au maximum/.test(t)));
});

test("liaison : bouton sélectionné + 'relier' + toucher une porte la relie ; chaque nouveau toucher change le MODE ; le 5e délie ; un toucher ailleurs explique", () => {
  const { ctl, model, toasts } = setup();
  ctl.setTool("door"); tap(ctl, 700, 300);
  ctl.setTool("plate"); tap(ctl, 300, 640);
  assert.deepEqual(ctl.selection, { kind: "plate", index: 0 });
  assert.ok(ctl.pressProperty("link"));
  assert.equal(ctl.linking, true);
  tap(ctl, 700, 300);
  assert.deepEqual(model.doc.plates[0].links, [{ id: "door1", mode: "HOLD" }]);
  assert.ok(toasts.some((t) => /Maintenu : agit tant que le bouton est enfoncé/.test(t)));
  const modes = [];
  for (let i = 0; i < 3; i++) { tap(ctl, 700, 300); modes.push(model.doc.plates[0].links[0].mode); }
  assert.deepEqual(modes, ["SET_ON", "SET_OFF", "TOGGLE"]);
  assert.ok(toasts.some((t) => /Active : un appui active l'objet/.test(t)));
  assert.ok(toasts.some((t) => /Désactive : un appui désactive/.test(t)));
  assert.ok(toasts.some((t) => /Bascule : chaque appui inverse/.test(t)));
  tap(ctl, 700, 300);
  assert.deepEqual(model.doc.plates[0].links, [], "délié");
  assert.ok(toasts.includes("Lien supprimé."));
  tap(ctl, 400, 300);                                             // le vide
  assert.ok(toasts.some((t) => /Touchez une porte, un laser ou des pointes\.$/.test(t)));
  assert.equal(ctl.linking, true, "reste en mode liaison jusqu'à ce qu'on le quitte");
  ctl.pressProperty("link");
  assert.equal(ctl.linking, false);
});

test("liaison sans piège : message explicite", () => {
  const { ctl, toasts } = setup();
  ctl.setTool("plate"); tap(ctl, 300, 640);
  ctl.pressProperty("link");
  assert.ok(toasts.some((t) => /posez d'abord une porte/.test(t)));
});

test("supprimer : l'élément disparaît et la sélection aussi ; départ et sortie refusés avec un message", () => {
  const { ctl, model, toasts } = setup();
  ctl.setTool("terrain"); tap(ctl, 500, 400);
  assert.equal(ctl.deleteSelection(), true);
  assert.equal(ctl.selection, null);
  assert.equal(model.doc.terrain.length, 4);
  ctl.select({ kind: "entry", index: 0 });
  assert.equal(ctl.deleteSelection(), false);
  assert.ok(toasts.some((t) => /ne se suppriment pas/.test(t)));
  assert.equal(ctl.deleteSelection.call(ctl), false);
});

test("annuler/rétablir : la sélection est abandonnée si son élément n'existe plus", () => {
  const { ctl, model } = setup();
  ctl.setTool("terrain"); tap(ctl, 500, 400);
  assert.deepEqual(ctl.selection, { kind: "terrain", index: 4 });
  ctl.undo();
  assert.equal(ctl.selection, null);
  assert.equal(model.doc.terrain.length, 4);
  ctl.redo();
  assert.equal(model.doc.terrain.length, 5);
});

test("propriétés : les boutons du laser, de la porte et du nettoyeur passent par le contrôleur", () => {
  const { ctl, model } = setup();
  ctl.setTool("laser"); tap(ctl, 600, 300);
  assert.ok(ctl.pressProperty("emitter"));
  assert.equal(model.doc.traps[0].params.emitter, "BOTTOM");
  assert.equal(ctl.pressProperty("inconnue"), false);
  ctl.select(null);
  assert.equal(ctl.pressProperty("emitter"), false, "rien de sélectionné");
});

test("zones tactiles : à zoom ×0,5 un petit objet reste attrapable de plus loin qu'à ×2", () => {
  const { ctl, model } = setup();
  ctl.setTool("plate"); tap(ctl, 300, 640);                      // plaque 30x6 au sol
  ctl.select(null);
  assert.equal(ctl.down(330 + 24, 628, 2), "pan", "à ×2 : 24 px à côté, ce n'est pas la plaque");
  ctl.up(354, 628, 2);
  assert.equal(ctl.down(330 + 24, 628, 0.5), "edit", "à ×0,5 : la zone grandit, c'est la plaque");
  ctl.up(354, 628, 0.5);
  assert.deepEqual(ctl.selection, { kind: "plate", index: 0 });
  assert.ok(boundsOf(model.doc, ctl.selection));
});

test("de bout en bout : un niveau construit UNIQUEMENT par des gestes se charge, se valide, et le solveur le résout", () => {
  const { ctl, model } = setup();
  // une porte au milieu, une plaque à gauche, reliée à la porte ; la sortie à droite
  ctl.setTool("door"); tap(ctl, 700, 300);
  ctl.setTool("plate"); tap(ctl, 400, 640);
  ctl.pressProperty("link"); tap(ctl, 700, 300);
  ctl.pressProperty("link");
  ctl.setTool("exit"); tap(ctl, 1100, 640);
  const v = validateDoc(model.doc);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, [], v.warnings.join(" | "));
  assert.deepEqual(model.doc.plates[0].links, [{ id: "door1", mode: "HOLD" }]);
  const level = v.level;
  const res = solveLevel(level, [{ chassis: "RUNNER", goal: goals.plate(0) }, { chassis: "RUNNER", goal: goals.exit() }]);
  const r = replay(level, rle(res.inputs));
  assert.equal(r.phase, "WON");
  assert.equal(r.deaths, 1, "il faut se sacrifier sur la plaque");
});
