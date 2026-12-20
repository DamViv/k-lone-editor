import test from "node:test";
import assert from "node:assert/strict";
import { newLevelDoc, createEditorModel, validateDoc, PAD_W, PAD_H } from "../src/editor/model.js";
import { createEditorController } from "../src/editor/controller.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { TRANSIT_TICKS, PORTAL_TRANSIT_TICKS } from "../src/core/gates.js";

const fresh = () => createEditorModel(newLevelDoc("t"));
const loads = (d) => { try { buildLevel(d, { allowEmptyPlates: true }); return true; } catch (_) { return false; } };
const lbl = (m, sel, id) => m.propertyButtons(sel).find((b) => b.id === id).label;

test("PAIRE de portails : deux pastilles posées au sol d'un geste, la 2e à 240 px (ou de l'autre côté près du bord), aller-retour par défaut", () => {
  const m = fresh();
  const s = m.addPortalPair(300, 640);
  assert.equal(m.doc.traps.length, 2);
  const [a, b] = m.doc.traps;
  assert.deepEqual([a.type, b.type], ["PORTAL", "PORTAL"]);
  assert.equal(a.params.pair, b.id);
  assert.equal(b.params.pair, undefined, "un seul des deux déclare la paire");
  assert.deepEqual(a.rect, { x: 280, y: 632, w: PAD_W, h: PAD_H }, "centrée sur le doigt, posée sur le sol");
  assert.equal(b.rect.x, 520);
  assert.deepEqual(s, { kind: "trap", index: 0 });
  assert.ok(loads(m.doc));
  const edge = fresh(); edge.addPortalPair(1100, 640);
  assert.ok(edge.doc.traps[1].rect.x < 1100, "près du bord droit, le 2e passe à gauche");
  assert.equal(validateDoc(m.doc).errors.length, 0);
});

test("supprimer un portail supprime AUSSI son partenaire (jamais de portail orphelin), et défait les liens des boutons", () => {
  const m = fresh();
  m.addPortalPair(300, 640);
  const p = m.addPlate(700, 640);
  m.cycleLink(p.index, 0);
  assert.equal(m.doc.plates[0].links.length, 1);
  m.remove({ kind: "trap", index: 1 });                                // on supprime le portail de SORTIE
  assert.equal(m.doc.traps.length, 0);
  assert.deepEqual(m.doc.plates[0].links, []);
  assert.ok(loads(m.doc));
});

test("SENS UNIQUE / ALLER-RETOUR : le bouton est disponible sur les DEUX portails et règle la même paire", () => {
  const m = fresh();
  m.addPortalPair(300, 640);
  const A = { kind: "trap", index: 0 }, B = { kind: "trap", index: 1 };
  assert.equal(lbl(m, A, "oneWay"), "SENS : ALLER-RETOUR");
  assert.equal(lbl(m, B, "oneWay"), "SENS : ALLER-RETOUR");
  m.cycleProperty(B, "oneWay");                                        // réglé depuis le portail de sortie
  assert.equal(m.doc.traps[0].params.oneWay, true);
  assert.equal(lbl(m, A, "oneWay"), "SENS : UNIQUE");
  assert.equal(lbl(m, B, "oneWay"), "SENS : UNIQUE");
  m.cycleProperty(A, "oneWay");
  assert.equal(lbl(m, B, "oneWay"), "SENS : ALLER-RETOUR");
  assert.ok(loads(m.doc));
});

test("INVERSEUR : posé au sol, colonne vers le plafond ; refusé s'il n'y a pas de surface en face ou pas de sol", () => {
  const m = fresh();
  const s = m.addInverter(400, 640);
  assert.deepEqual(m.doc.traps[0].rect, { x: 378, y: 632, w: 44, h: 8 }.x === 378 ? { x: 380, y: 632, w: 44, h: 8 } : m.doc.traps[0].rect);
  assert.equal(m.doc.traps[0].params.dir, "UP");
  assert.equal(buildLevel(m.doc).traps[0].gate.gravity, -1);
  assert.ok(s);
  const noCeil = createEditorModel({ ...newLevelDoc("t"), terrain: [{ x: 0, y: 640, w: 1280, h: 80 }] });
  assert.equal(noCeil.addInverter(400, 640), null, "pas de plafond : pas de colonne possible");
  const noFloor = createEditorModel({ ...newLevelDoc("t"), terrain: [{ x: 0, y: 0, w: 1280, h: 100 }] });
  assert.equal(noFloor.addInverter(400, 300), null);
});

test("ORIENTATION : un portail ou un inverseur passe du sol au plafond (et inversement) ; refusé sans surface", () => {
  const m = fresh();
  m.addPortalPair(300, 640); m.addInverter(800, 640);
  const P = { kind: "trap", index: 0 }, I = { kind: "trap", index: 2 };
  assert.equal(lbl(m, P, "orient"), "FIXÉ : AU SOL");
  m.cycleProperty(P, "orient");
  assert.equal(m.doc.traps[0].params.facing, "DOWN");
  assert.equal(m.doc.traps[0].rect.y, 100, "collée sous le plafond");
  assert.equal(lbl(m, P, "orient"), "FIXÉ : AU PLAFOND");
  m.cycleProperty(I, "orient");
  assert.equal(m.doc.traps[2].params.dir, "DOWN");
  assert.equal(m.doc.traps[2].rect.y, 100);
  assert.equal(buildLevel(m.doc).traps[2].gate.gravity, 1, "l'inverseur du plafond remet à l'endroit");
  m.cycleProperty(P, "orient"); assert.equal(m.doc.traps[0].rect.y, 632);
  assert.ok(loads(m.doc));
  const noCeil = createEditorModel({ ...newLevelDoc("t"), terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }] });
  noCeil.addPortalPair(300, 640);
  assert.equal(noCeil.cycleProperty({ kind: "trap", index: 0 }, "orient"), false, "pas de plafond : refusé");
});

test("déplacer un portail le garde collé à sa surface (sol ou plafond)", () => {
  const m = fresh();
  m.addPortalPair(300, 640);
  m.move({ kind: "trap", index: 0 }, 100, -30);
  assert.equal(m.doc.traps[0].rect.y, 632, "redescend sur le sol");
  m.cycleProperty({ kind: "trap", index: 0 }, "orient");
  m.move({ kind: "trap", index: 0 }, 60, 30);
  assert.equal(m.doc.traps[0].rect.y, 100, "reste sous le plafond");
});

test("GRAVITÉ d'une imprimante ou du départ : inversée = fixée au plafond (le point d'apparition suit) ; remise normale = reposée au sol", () => {
  const m = fresh();
  const cp = m.addCheckpoint(600, 640);
  assert.equal(lbl(m, cp, "gravity"), "GRAVITÉ : NORMALE");
  m.cycleProperty(cp, "gravity");
  assert.equal(m.doc.checkpoints[0].gravity, -1);
  assert.equal(m.doc.checkpoints[0].spawn.y, 100, "suspendue sous le plafond");
  assert.equal(lbl(m, cp, "gravity"), "GRAVITÉ : INVERSÉE");
  const lv = buildLevel(m.doc);
  assert.equal(lv.printers[1].gravity, -1);
  m.cycleProperty(cp, "gravity");
  assert.equal(m.doc.checkpoints[0].gravity, undefined);
  assert.equal(m.doc.checkpoints[0].spawn.y, 600);
  const entry = { kind: "entry", index: 0 };
  m.cycleProperty(entry, "gravity");
  assert.equal(m.doc.entry.gravity, -1); assert.equal(m.doc.entry.y, 100);
  assert.equal(createGame(buildLevel(m.doc), []).gravityDir, -1, "le niveau démarre à l'envers");
  const noCeil = createEditorModel({ ...newLevelDoc("t"), terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }] });
  assert.equal(noCeil.cycleProperty({ kind: "entry", index: 0 }, "gravity"), false);
});

test("les portails et inverseurs se règlent comme les autres objets : état initial ACTIF/INACTIF et reliables à des boutons", () => {
  const m = fresh();
  m.addPortalPair(300, 640);
  const P = { kind: "trap", index: 0 };
  assert.equal(lbl(m, P, "initial"), "ÉTAT INITIAL : ACTIF");
  m.cycleProperty(P, "initial");
  assert.equal(lbl(m, P, "initial"), "ÉTAT INITIAL : INACTIF");
  const b = m.addPlate(800, 640);
  assert.equal(m.cycleLink(b.index, 0), "HOLD", "un bouton peut commander un portail");
  assert.equal(m.cycleLink(b.index, 99), null);
  assert.ok(loads(m.doc));
});

test("outils : PORTAIL et GRAVITÉ posent leur appareil au toucher ; un refus s'explique", () => {
  const model = fresh(), toasts = [];
  const ctl = createEditorController(model, { toast: (t) => toasts.push(t) });
  const tap = (x, y) => { ctl.down(x, y, 1); ctl.up(x, y, 1); };
  ctl.setTool("portal"); tap(300, 640);
  assert.equal(model.doc.traps.filter((t) => t.type === "PORTAL").length, 2);
  assert.ok(toasts.some((t) => /Deux portails posés/.test(t)));
  assert.equal(ctl.tool, "select");
  ctl.setTool("inverter"); tap(900, 640);
  assert.equal(model.doc.traps.filter((t) => t.type === "INVERTER").length, 1);
  const bare = createEditorModel({ ...newLevelDoc("t"), terrain: [{ x: 0, y: 640, w: 1280, h: 80 }] });
  const c2 = createEditorController(bare, { toast: (t) => toasts.push(t) });
  c2.setTool("inverter"); c2.down(500, 640, 1); c2.up(500, 640, 1);
  assert.equal(bare.doc.traps.length, 0);
  assert.ok(toasts.some((t) => /surface \(plafond\) en face/.test(t)));
});

test("DE L'ÉDITEUR AU MOTEUR : des portails posés dans l'éditeur téléportent le robot, l'inverseur retourne sa gravité, une imprimante au plafond le fait naître à l'envers", () => {
  const m = fresh();
  m.addPortalPair(300, 640); m.addInverter(800, 640);
  m.cycleProperty({ kind: "entry", index: 0 }, "gravity");                                    // le niveau commence au plafond...
  m.cycleProperty({ kind: "entry", index: 0 }, "gravity");                                    // ... puis on le remet normal
  const lv = buildLevel(m.doc), st = createGame(lv, []);
  const run = (n) => { for (let i = 0; i < n; i++) stepGame(st, lv, 0, []); };
  st.robot.x = 290 * 16; st.robot.y = 600 * 16; run(1);                       // centre 302 = centre de la pastille posée en (280..324)
  assert.ok(st.transit, "capturé par le portail posé dans l'éditeur");
  run(PORTAL_TRANSIT_TICKS + 3);
  assert.ok(Math.abs(st.robot.x / 16 + 12 - 542) <= 2, "ressorti au portail jumeau (x≈542) : " + st.robot.x / 16);
  st.robot.x = 790 * 16; st.robot.y = 600 * 16; st.gateLock = false; run(1);
  assert.equal(st.transit.kind, "INVERTER");
  run(TRANSIT_TICKS + 3);
  assert.equal(st.gravityDir, -1);
  assert.equal(st.robot.y / 16, 100);
});
