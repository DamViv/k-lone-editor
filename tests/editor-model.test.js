import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import {
  newLevelDoc, createEditorModel, snap, normRect, resizedRect, handlePoints, boundsOf, validateDoc,
  GRID, MIN_SIZE, PLATE_H, UNDO_LIMIT, isPowerable, MAX_CHECKPOINTS, availableHandles, THIN, THIN_OUT, normalizeDoc, holdCountOf, trapStartOn, LINK_LABELS,
} from "../src/editor/model.js";

const fresh = () => createEditorModel(newLevelDoc("t-1"));
const loads = (doc) => { try { buildLevel(doc, { allowEmptyPlates: true }); return true; } catch (_) { return false; } };

test("niveau neuf : se charge, démarre, sans erreur ; sans solution (il faut le tester)", () => {
  const doc = newLevelDoc("t-1", "Mon niveau");
  const lv = buildLevel(doc);
  assert.equal(lv.id, "t-1");
  const st = createGame(lv, []);
  for (let i = 0; i < 60; i++) stepGame(st, lv, 0, []);
  assert.ok(st.robot, "le robot apparaît et reste en vie");
  const v = validateDoc(doc);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(doc.declaredSolution, []);
});

test("grille : snap arrondit au pas de 10 ; normRect gère les rectangles tirés à l'envers et impose une taille minimale", () => {
  assert.equal(GRID, 10);
  assert.equal(snap(14), 10); assert.equal(snap(15), 20); assert.equal(snap(-4), 0); assert.ok(Object.is(snap(-4), 0), "jamais -0");
  assert.deepEqual(normRect({ x: 100, y: 100, w: 53, h: 38 }), { x: 100, y: 100, w: 50, h: 40 });
  assert.deepEqual(normRect({ x: 200, y: 200, w: -80, h: -42 }), { x: 120, y: 160, w: 80, h: 40 }, "tiré vers le haut-gauche");
  assert.deepEqual(normRect({ x: 100, y: 100, w: 1, h: 2 }), { x: 100, y: 100, w: MIN_SIZE, h: MIN_SIZE });
});

test("ajouts : terrain, pièges, plaque, départ, sortie, imprimante, nettoyeur : chacun produit un niveau qui se charge", () => {
  const m = fresh();
  m.addTerrain({ x: 300, y: 560, w: 120, h: 80 });
  m.addTrap("SPIKES", { x: 500, y: 620, w: 100, h: 20 });
  m.addTrap("LASER", { x: 700, y: 100, w: 12, h: 540 });
  m.addTrap("LASER", { x: 800, y: 600, w: 300, h: 12 });
  m.addTrap("DOOR", { x: 900, y: 100, w: 20, h: 540 });
  m.addPlate(200, 640);
  m.setEntry(100, 640);
  m.setExit(1150, 640);
  m.addCheckpoint(600, 640);
  m.addCleaner("JANITOR", 1000, 400);
  assert.ok(loads(m.doc), "tout est chargeable");
  assert.throws(() => buildLevel(m.doc), /aucun piège relié/, "la campagne (mode strict) refuserait la plaque non reliée");
  const t = m.doc.traps;
  assert.deepEqual(t.map((x) => x.id), ["spikes1", "laser1", "laser2", "door1"], "ids uniques et lisibles");
  assert.equal(t[1].params.emitter, "TOP", "laser vertical : émetteur en haut");
  assert.equal(t[2].params.emitter, "LEFT", "laser horizontal : émetteur à gauche");
  assert.equal(t[3].params.powerMode, "ANY");
});

test("aimantation : la plaque se pose sur la surface en dessous ; le départ et la sortie se posent debout au sol", () => {
  const m = fresh();
  m.addPlate(300, 630);
  assert.deepEqual(m.doc.plates[0].rect, { x: 290, y: 640 - PLATE_H, w: 30, h: PLATE_H }, "centrée sur le toucher, posée sur le sol");
  m.setEntry(210, 600);
  assert.equal(m.doc.entry.y, 600, "40 px de haut sur un sol à 640");
  assert.equal(m.doc.entry.x % GRID, 0);
  m.setExit(900, 500);
  assert.equal(m.doc.exit.y, 560, "80 px de haut sur un sol à 640");
  // sans surface en dessous : posé tel quel
  const open = createEditorModel({ ...newLevelDoc("t-2"), terrain: [{ x: 0, y: 0, w: 20, h: 720 }] });
  open.setExit(400, 300);
  assert.ok(open.doc.exit.y < 640);
});

test("imprimante : le point d'apparition est au sol et la ligne de déblocage est AVANT lui ; le niveau compte 2 imprimantes", () => {
  const m = fresh();
  m.addCheckpoint(700, 640);
  const c = m.doc.checkpoints[0];
  assert.equal(c.spawn.y, 600);
  assert.ok(c.rect.x < c.spawn.x && c.spawn.x - c.rect.x <= 40);
  assert.equal(buildLevel(m.doc).printers.length, 2);
  m.addCheckpoint(900, 640);
  assert.deepEqual(m.doc.checkpoints.map((x) => x.id), ["cp1", "cp2"]);
});

test("imprimantes : au plus 4 en plus du départ (limite du jeu) ; au-delà l'ajout est refusé et le niveau reste chargeable", () => {
  const m = fresh();
  for (let i = 0; i < MAX_CHECKPOINTS; i++) assert.ok(m.addCheckpoint(200 + i * 200, 640), `imprimante ${i + 1}`);
  const before = JSON.stringify(m.doc);
  assert.equal(m.addCheckpoint(1000, 640), null);
  assert.equal(JSON.stringify(m.doc), before, "rien n'a changé");
  assert.equal(m.doc.checkpoints.length, 4);
  assert.ok(loads(m.doc));
  assert.equal(buildLevel(m.doc).printers.length, 5);
});

test("déplacer : pas accroché à la grille ; une plaque et un départ restent aimantés ; l'imprimante emmène sa ligne", () => {
  const m = fresh();
  const sel = m.addTerrain({ x: 300, y: 500, w: 100, h: 40 });
  assert.equal(m.move(sel, 3, 3), false, "moins d'un demi-pas : rien ne bouge");
  assert.equal(m.canUndo(), true);
  m.move(sel, 47, -23);
  assert.deepEqual(m.doc.terrain[4], { x: 350, y: 480, w: 100, h: 40 });
  const p = m.addPlate(500, 640);
  m.move(p, 100, -30);
  assert.equal(m.doc.plates[0].rect.y, 634, "la plaque redescend sur le sol (aimantée)");
  const c = m.addCheckpoint(600, 640);
  const lineBefore = m.doc.checkpoints[0].rect.x;
  m.move(c, 100, 0);
  assert.equal(m.doc.checkpoints[0].rect.x, lineBefore + 100);
  assert.equal(m.doc.checkpoints[0].spawn.y, 600);
  m.move({ kind: "entry", index: 0 }, 200, -20);
  assert.equal(m.doc.entry.y, 600, "le départ reste debout au sol");
});

test("redimensionner : 8 poignées, taille minimale, accroché à la grille ; seulement terrain et pièges", () => {
  const r = { x: 100, y: 100, w: 100, h: 60 };
  assert.deepEqual(resizedRect(r, "e", 40, 0), { x: 100, y: 100, w: 140, h: 60 });
  assert.deepEqual(resizedRect(r, "w", -30, 0), { x: 70, y: 100, w: 130, h: 60 });
  assert.deepEqual(resizedRect(r, "n", 0, -20), { x: 100, y: 80, w: 100, h: 80 });
  assert.deepEqual(resizedRect(r, "s", 0, 24), { x: 100, y: 100, w: 100, h: 80 });
  assert.deepEqual(resizedRect(r, "se", 20, 20), { x: 100, y: 100, w: 120, h: 80 });
  assert.deepEqual(resizedRect(r, "nw", 20, 20), { x: 120, y: 120, w: 80, h: 40 });
  assert.deepEqual(resizedRect(r, "e", -500, 0), { x: 100, y: 100, w: MIN_SIZE, h: 60 }, "ne devient jamais plus petit que MIN_SIZE");
  assert.deepEqual(resizedRect(r, "w", 500, 0), { x: 190, y: 100, w: MIN_SIZE, h: 60 });
  assert.equal(handlePoints(r).length, 8);
  const m = fresh();
  const s = m.addTerrain(r);
  assert.equal(m.resize(s, "e", 40, 0), true);
  assert.equal(m.doc.terrain[4].w, 140);
  assert.equal(m.resize({ kind: "plate", index: 0 }, "e", 10, 0), false, "une plaque ne se redimensionne pas");
});

test("supprimer : départ et sortie protégés ; supprimer un piège le délie des boutons ; le reste disparaît", () => {
  const m = fresh();
  assert.equal(m.remove({ kind: "entry", index: 0 }), false);
  assert.equal(m.remove({ kind: "exit", index: 0 }), false);
  const d = m.addTrap("DOOR", { x: 600, y: 100, w: 20, h: 540 });
  const p = m.addPlate(300, 640);
  m.cycleLink(p.index, d.index);
  assert.deepEqual(m.doc.plates[0].links, [{ id: "door1", mode: "HOLD" }]);
  m.remove(d);
  assert.deepEqual(m.doc.plates[0].links, [], "lien nettoyé");
  assert.equal(m.doc.traps.length, 0);
  assert.ok(loads(m.doc));
  const t = m.addTerrain({ x: 100, y: 500, w: 40, h: 40 });
  const n = m.doc.terrain.length;
  m.remove(t);
  assert.equal(m.doc.terrain.length, n - 1);
});

test("liens : un bouton se relie à une porte, un laser ou des pointes (pas à du terrain) ; platesOfTrap les retrouve", () => {
  const m = fresh();
  const door = m.addTrap("DOOR", { x: 600, y: 100, w: 20, h: 540 });
  const laser = m.addTrap("LASER", { x: 700, y: 100, w: 12, h: 540 });
  const p1 = m.addPlate(200, 640), p2 = m.addPlate(300, 640);
  assert.equal(m.cycleLink(p1.index, door.index), "HOLD");
  assert.equal(m.cycleLink(p2.index, door.index), "HOLD");
  assert.equal(m.cycleLink(p1.index, laser.index), "HOLD");
  assert.deepEqual(m.platesOfTrap(door.index), [0, 1]);
  assert.equal(m.linkMode(0, door.index), "HOLD");
  assert.equal(m.linkMode(1, laser.index), null);
  assert.equal(m.cycleLink(p1.index, 99), null);
  assert.equal(isPowerable({ type: "DOOR" }) && isPowerable({ type: "LASER" }) && isPowerable({ type: "SPIKES" }), true);
  assert.equal(isPowerable({ type: "CRUMBLE" }), false);
  assert.ok(loads(m.doc));
});

test("liens : un toucher répété fait défiler les 4 modes (MAINTENU, ACTIVE, DÉSACTIVE, BASCULE) puis délie ; un interrupteur commence par BASCULE", () => {
  const m = fresh();
  const door = m.addTrap("DOOR", { x: 600, y: 100, w: 20, h: 540 });
  const p = m.addPlate(300, 640);
  const seq = []; for (let i = 0; i < 6; i++) seq.push(m.cycleLink(p.index, door.index));
  assert.deepEqual(seq, ["HOLD", "SET_ON", "SET_OFF", "TOGGLE", "NONE", "HOLD"]);
  m.cycleLink(p.index, door.index); m.cycleLink(p.index, door.index); m.cycleLink(p.index, door.index); m.cycleLink(p.index, door.index);
  assert.equal(m.doc.plates[0].links.length, 0, "après le dernier mode, le lien disparaît");
  m.cycleProperty(p, "kind");
  const s2 = []; for (let i = 0; i < 5; i++) s2.push(m.cycleLink(p.index, door.index));
  assert.deepEqual(s2, ["TOGGLE", "SET_ON", "SET_OFF", "HOLD", "NONE"]);
  assert.deepEqual(Object.keys(LINK_LABELS), ["HOLD", "SET_ON", "SET_OFF", "TOGGLE"]);
});

test("ancien format : un niveau dont les plaques ont trapIds est converti en liens MAINTENUS à l'ouverture dans l'éditeur, et rien n'est perdu", () => {
  const legacy = { ...newLevelDoc("old"), traps: [{ id: "d", type: "DOOR", rect: { x: 600, y: 100, w: 20, h: 540 }, params: { powerMode: "ALL" } }], plates: [{ id: "p", rect: { x: 300, y: 634, w: 30, h: 6 }, trapIds: ["d"] }] };
  const m = createEditorModel(legacy);
  assert.deepEqual(m.doc.plates[0].links, [{ id: "d", mode: "HOLD" }]);
  assert.equal(m.doc.plates[0].trapIds, undefined);
  assert.equal(validateDoc(m.doc).errors.length, 0);
  assert.equal(normalizeDoc({ plates: [{ links: [{ id: "x", mode: "VOLER" }] }] }).plates[0].links[0].mode, "HOLD", "mode inconnu ramené à MAINTENU");
});

test("propriétés d'un piège : ÉTAT INITIAL (porte ouverte/fermée, laser allumé/éteint, pointes sorties/rentrées) et BOUTONS REQUIS (seulement s'il y a au moins 2 boutons maintenus)", () => {
  const m = fresh();
  const d = m.addTrap("DOOR", { x: 600, y: 100, w: 20, h: 540 }), l = m.addTrap("LASER", { x: 700, y: 100, w: 10, h: 540 }), s = m.addTrap("SPIKES", { x: 400, y: 620, w: 100, h: 20 });
  const label = (sel, id) => m.propertyButtons(sel).find((b) => b.id === id).label;
  assert.equal(label(d, "initial"), "ÉTAT INITIAL : FERMÉE");
  assert.equal(label(l, "initial"), "ÉTAT INITIAL : ALLUMÉ");
  assert.equal(label(s, "initial"), "ÉTAT INITIAL : SORTIES");
  m.cycleProperty(d, "initial"); m.cycleProperty(l, "initial"); m.cycleProperty(s, "initial");
  assert.equal(label(d, "initial"), "ÉTAT INITIAL : OUVERTE");
  assert.equal(label(l, "initial"), "ÉTAT INITIAL : ÉTEINT");
  assert.equal(label(s, "initial"), "ÉTAT INITIAL : RENTRÉES");
  assert.equal(m.doc.traps[0].params.startOn, true);
  assert.equal(trapStartOn(m.doc.traps[0]), true);
  assert.equal(m.propertyButtons(d).some((b) => b.id === "threshold"), false, "aucun bouton relié : pas de seuil à régler");
  const a = m.addPlate(200, 640), b = m.addPlate(300, 640), c = m.addPlate(400, 640);
  m.cycleLink(a.index, d.index);
  assert.equal(m.propertyButtons(d).some((x) => x.id === "threshold"), false, "un seul bouton : toujours pas");
  m.cycleLink(b.index, d.index); m.cycleLink(c.index, d.index);
  assert.equal(holdCountOf(m.doc, m.doc.traps[0]), 3);
  const seq = [label(d, "threshold")];
  for (let i = 0; i < 3; i++) { m.cycleProperty(d, "threshold"); seq.push(label(d, "threshold")); }
  assert.deepEqual(seq, ["BOUTONS REQUIS : 1 / 3", "BOUTONS REQUIS : 2 / 3", "BOUTONS REQUIS : TOUS / 3", "BOUTONS REQUIS : 1 / 3"]);
  assert.ok(loads(m.doc));
});

test("seuil : l'ancien réglage UNE/TOUTES plaque est repris (powerMode ALL = TOUS) et remplacé par le seuil au premier changement", () => {
  const doc = newLevelDoc("old");
  doc.traps = [{ id: "d", type: "DOOR", rect: { x: 600, y: 100, w: 20, h: 540 }, params: { powerMode: "ALL" } }];
  doc.plates = [{ id: "a", rect: { x: 100, y: 634, w: 30, h: 6 }, trapIds: ["d"] }, { id: "b", rect: { x: 200, y: 634, w: 30, h: 6 }, trapIds: ["d"] }];
  const m = createEditorModel(doc);
  assert.equal(m.propertyButtons({ kind: "trap", index: 0 }).find((x) => x.id === "threshold").label, "BOUTONS REQUIS : TOUS / 2");
  m.cycleProperty({ kind: "trap", index: 0 }, "threshold");
  assert.equal(m.doc.traps[0].params.threshold, 1);
  assert.equal(m.doc.traps[0].params.powerMode, undefined);
});

test("propriétés d'un bouton : PLAQUE <-> INTERRUPTEUR (l'interrupteur ignore le poids : plus de bouton 'lourde')", () => {
  const m = fresh();
  const p = m.addPlate(300, 640);
  assert.ok(m.propertyButtons(p).some((b) => b.id === "heavy"));
  m.cycleProperty(p, "heavy"); assert.equal(m.doc.plates[0].minMass, 3);
  assert.equal(m.propertyButtons(p).find((b) => b.id === "kind").label, "TYPE : PLAQUE");
  m.cycleProperty(p, "kind");
  assert.equal(m.doc.plates[0].kind, "SWITCH");
  assert.equal(m.doc.plates[0].minMass, undefined, "le poids n'a plus de sens");
  assert.equal(m.propertyButtons(p).find((b) => b.id === "kind").label, "TYPE : INTERRUPTEUR");
  assert.equal(m.propertyButtons(p).some((b) => b.id === "heavy"), false);
  assert.equal(m.cycleProperty(p, "heavy"), false);
  m.cycleProperty(p, "kind"); assert.equal(m.doc.plates[0].kind, undefined);
});

test("validation : une porte ouverte au départ sans bouton est normale ; une porte fermée sans bouton est signalée", () => {
  const m = fresh();
  const d = m.addTrap("DOOR", { x: 600, y: 100, w: 20, h: 540 });
  assert.ok(validateDoc(m.doc).warnings.some((w) => /porte door1 n'a aucun bouton/.test(w)));
  m.cycleProperty(d, "initial");
  assert.ok(!validateDoc(m.doc).warnings.some((w) => /porte door1/.test(w)));
});

test("DE L'ÉDITEUR AU MOTEUR : un niveau construit dans l'éditeur avec un interrupteur BASCULE + un bouton ACTIVE + un bouton DÉSACTIVE se comporte comme annoncé dans le jeu", () => {
  const m = fresh();
  const d = m.addTrap("DOOR", { x: 900, y: 100, w: 20, h: 540 });
  const sw = m.addPlate(300, 640), on = m.addPlate(500, 640), off = m.addPlate(700, 640);
  m.cycleProperty(sw, "kind");
  m.cycleLink(sw.index, d.index);                                             // interrupteur : BASCULE par défaut
  m.cycleLink(on.index, d.index); m.cycleLink(on.index, d.index);             // MAINTENU -> ACTIVE
  m.cycleLink(off.index, d.index); m.cycleLink(off.index, d.index); m.cycleLink(off.index, d.index);   // -> DÉSACTIVE
  assert.deepEqual(m.doc.plates.map((p) => p.links[0].mode), ["TOGGLE", "SET_ON", "SET_OFF"]);
  const lv = buildLevel(m.doc), st = createGame(lv, []);
  const carc = (i) => { const r = lv.plates[i].rect; return { id: 500 + i, chassis: "RUNNER", x: r.x, y: r.y + r.h - 40 * 16, w: 24 * 16, h: 40 * 16, bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 }; };
  st.robot.x = 1100 * 16; st.robot.y = 600 * 16;
  const run = (n) => { for (let i = 0; i < n; i++) stepGame(st, lv, 0, []); };
  const door = () => st.traps[0].state;
  const c0 = carc(0); st.carcasses.push(c0); run(3); assert.equal(door(), "OPEN", "interrupteur : bascule");
  st.carcasses.length = 0; run(3);
  const c1 = carc(2); st.carcasses.push(c1); run(25); assert.equal(door(), "CLOSED", "le bouton DÉSACTIVE referme (après sa descente)");
  st.carcasses.length = 0; run(3);
  st.carcasses.push(carc(1)); run(3); assert.equal(door(), "OPEN", "le bouton ACTIVE rouvre");
});

test("propriétés : laser (4 émetteurs, toujours/pulsé), plaque lourde, nettoyeur Janitor/Warden", () => {
  const m = fresh();
  const l = m.addTrap("LASER", { x: 500, y: 100, w: 12, h: 540 });
  const ems = [];
  for (let i = 0; i < 4; i++) { m.cycleProperty(l, "emitter"); ems.push(m.doc.traps[0].params.emitter); }
  assert.deepEqual(ems, ["BOTTOM", "LEFT", "RIGHT", "TOP"], "fait le tour et revient");
  m.cycleProperty(l, "laserMode");
  assert.ok(m.doc.traps[0].params.pulse && !m.doc.traps[0].params.always);
  assert.ok(loads(m.doc));
  m.cycleProperty(l, "laserMode");
  assert.ok(m.doc.traps[0].params.always && !m.doc.traps[0].params.pulse);
  const p = m.addPlate(200, 640);
  m.cycleProperty(p, "heavy"); assert.equal(m.doc.plates[0].minMass, 3);
  m.cycleProperty(p, "heavy"); assert.equal(m.doc.plates[0].minMass, undefined);
  const c = m.addCleaner("JANITOR", 900, 300);
  m.cycleProperty(c, "behavior");
  assert.equal(m.doc.cleaners[0].behavior, "WARDEN");
  assert.equal(m.doc.cleaners[0].spawnSafeRadius, 220);
  assert.equal(m.doc.cleaners[0].id, "warden1");
  assert.ok(loads(m.doc));
  assert.equal(m.cycleProperty({ kind: "terrain", index: 0 }, "emitter"), false);
  assert.deepEqual(m.propertyButtons({ kind: "terrain", index: 0 }).map((b) => b.id), ["visible", "ghost"], "un bloc n'a que deux réglages : visible ou caché, traversable ou non");
  assert.ok(m.propertyButtons(l).some((b) => b.id === "emitter" && /HAUT/.test(b.label)));
});

test("annuler / rétablir : pile, rétablir effacé par une nouvelle modification, limite de 100", () => {
  const m = fresh();
  assert.equal(m.canUndo(), false);
  m.addTerrain({ x: 100, y: 500, w: 40, h: 40 });
  m.addTerrain({ x: 200, y: 500, w: 40, h: 40 });
  assert.equal(m.doc.terrain.length, 6);
  assert.equal(m.undo(), true); assert.equal(m.doc.terrain.length, 5);
  assert.equal(m.canRedo(), true);
  assert.equal(m.redo(), true); assert.equal(m.doc.terrain.length, 6);
  m.undo(); m.addTerrain({ x: 300, y: 500, w: 40, h: 40 });
  assert.equal(m.canRedo(), false, "une nouvelle modification efface le futur");
  const big = fresh();
  for (let i = 0; i < UNDO_LIMIT + 30; i++) big.addTerrain({ x: 40 + (i % 50) * 20, y: 300, w: 10, h: 10 });
  let steps = 0; while (big.undo()) steps++;
  assert.equal(steps, UNDO_LIMIT);
  assert.equal(fresh().undo(), false);
});

test("version : change à chaque modification, annulation et rétablissement (le rendu sait quand reconstruire)", () => {
  const m = fresh(); const seen = []; m.onChange(() => seen.push(m.version));
  const v0 = m.version;
  m.addTerrain({ x: 100, y: 500, w: 40, h: 40 }); m.undo(); m.redo();
  assert.equal(m.version, v0 + 3);
  assert.deepEqual(seen, [v0 + 1, v0 + 2, v0 + 3]);
});

test("validation : toute modification EFFACE la solution enregistrée ; l'enregistrer n'est pas une modification ; annuler jusqu'à elle la retrouve", () => {
  const m = fresh();
  m.addTerrain({ x: 100, y: 500, w: 40, h: 40 });
  assert.equal(m.hasSolution(), false);
  m.applyValidation([[2, 100]], 1, 600);
  assert.equal(m.hasSolution(), true);
  assert.equal(m.doc.sacrificesRequired, 1);
  assert.ok(m.doc.maxDurationS >= 30);
  const canUndoBefore = m.canUndo();
  assert.equal(canUndoBefore, true);
  m.addTerrain({ x: 300, y: 500, w: 40, h: 40 });
  assert.equal(m.hasSolution(), false, "modifié : à re-tester");
  m.undo();
  assert.equal(m.hasSolution(), true, "revenu au niveau validé : la solution est de nouveau valable");
});

test("nom et difficulté sont décoratifs : ils gardent la validation ; tout le reste la retire", () => {
  const m = fresh();
  m.applyValidation([[2, 100]], 0, 100);
  m.setName("Nouveau nom"); assert.equal(m.hasSolution(), true);
  m.setDifficulty(4); assert.equal(m.hasSolution(), true);
  m.undo(); assert.equal(m.hasSolution(), true, "même en annulant");
  for (const f of [() => m.setMaxCarcasses(5), () => m.setRoster(["RUNNER", "VACUUM"]), () => m.addTerrain({ x: 100, y: 300, w: 40, h: 40 })]) {
    m.applyValidation([[2, 100]], 0, 100); f();
    assert.equal(m.hasSolution(), false);
  }
});

test("sélection : plaques et personnages l'emportent sur les pièges, qui l'emportent sur le terrain ; tolérance au doigt", () => {
  const m = fresh();
  m.addTrap("SPIKES", { x: 400, y: 620, w: 200, h: 20 });
  m.addPlate(500, 640);                                         // posée sur le sol, DANS la zone des pointes
  assert.deepEqual(m.hit(505, 637, 0), { kind: "plate", index: 0 });
  assert.deepEqual(m.hit(450, 630, 0), { kind: "trap", index: 0 });
  assert.deepEqual(m.hit(300, 680, 0), { kind: "terrain", index: 3 }, "le sol");
  assert.equal(m.hit(300, 300, 0), null, "le vide");
  assert.equal(m.hit(40, 650, 0).kind, "terrain");
  assert.deepEqual(m.hit(90, 620, 0), { kind: "entry", index: 0 });
  assert.equal(m.hit(512, 622, 0).kind, "trap");
  assert.deepEqual(m.hit(512, 622, 20), { kind: "plate", index: 0 }, "avec la tolérance du doigt, la plaque est atteinte");
});

test("poignées : on attrape un coin ou un bord du bloc sélectionné, pas un autre élément", () => {
  const m = fresh();
  const s = m.addTerrain({ x: 100, y: 400, w: 200, h: 80 });
  assert.equal(m.handleAt(s, 300, 480, 14), "se");
  assert.equal(m.handleAt(s, 100, 400, 14), "nw");
  assert.equal(m.handleAt(s, 200, 400, 14), "n");
  assert.equal(m.handleAt(s, 300, 440, 14), "e");
  assert.equal(m.handleAt(s, 200, 440, 14), null, "le milieu n'est pas une poignée");
  assert.equal(m.handleAt({ kind: "plate", index: 0 }, 0, 0), null);
  assert.equal(m.handleAt(null, 0, 0), null);
});

test("poignées : les petits objets restent déplaçables au milieu ; les objets fins n'offrent que les poignées de leur grand axe", () => {
  assert.equal(availableHandles({ x: 0, y: 0, w: 100, h: 60 }).length, 8);
  assert.deepEqual(availableHandles({ x: 0, y: 0, w: 12, h: 540 }).sort(), ["e", "n", "s", "w"], "laser vertical : les 4 poignées d'arête (on peut régler sa largeur)");
  assert.deepEqual(availableHandles({ x: 0, y: 0, w: 300, h: 12 }).sort(), ["e", "n", "s", "w"], "laser horizontal");
  assert.deepEqual(availableHandles({ x: 0, y: 0, w: 10, h: 10 }).sort(), ["e", "n", "s", "w"], "minuscule : jamais sans poignée");
  assert.equal(THIN, 24);
  const m = fresh();
  const s = m.addTerrain({ x: 300, y: 500, w: 100, h: 40 });
  // le milieu du bloc ne doit JAMAIS être pris pour une poignée, même avec un grand rayon tactile
  for (const [x, y] of [[350, 520], [320, 520], [380, 520], [350, 515], [350, 525]]) assert.equal(m.handleAt(s, x, y, 30), null, `(${x},${y}) est le corps du bloc`);
  assert.equal(m.handleAt(s, 400, 540, 30), "se", "mais le coin reste attrapable");
  const l = m.addTrap("LASER", { x: 600, y: 100, w: 10, h: 540 });
  assert.equal(m.handleAt(l, 605, 370, 30), null, "le milieu d'un laser fin se déplace");
  assert.equal(m.handleAt(l, 605, 100, 30), "n");
  assert.equal(m.handleAt(l, 605, 640, 30), "s");
  assert.equal(m.resize(l, "e", 40, 0), true, "(le modèle accepte toujours l'opération : c'est l'interface qui ne la propose pas)");
});

test("réglages : corps proposés (ordre standard, au moins un), corps de départ, cadavres max, nom, difficulté", () => {
  const m = fresh();
  assert.equal(m.setRoster(["ATTRACTOR", "RUNNER"], "ATTRACTOR"), true);
  assert.deepEqual(m.doc.roster, ["RUNNER", "ATTRACTOR"], "ordre standard, pas l'ordre de saisie");
  assert.equal(m.doc.startChassis, "ATTRACTOR");
  assert.equal(m.setRoster([], "RUNNER"), false);
  m.setRoster(["VACUUM"]);
  assert.equal(m.doc.startChassis, "VACUUM", "le corps de départ suit si l'ancien n'est plus proposé");
  assert.equal(m.setStartChassis("SHIELD"), false);
  m.setMaxCarcasses(9); assert.equal(m.doc.maxCarcasses, 9, "1 à 12, comme le chargeur (chantier C)");
  m.setMaxCarcasses(13); assert.equal(m.doc.maxCarcasses, 12);
  m.setMaxCarcasses(0); assert.equal(m.doc.maxCarcasses, 1);
  m.setName("  Un nom vraiment beaucoup trop long pour une carte du menu, bien plus que 40  "); assert.equal(m.doc.name.length, 40, "40 caractères au plus (NAME_MAX, cœur commun)");
  m.setName("   "); assert.equal(m.doc.name, "Mon niveau");
  m.setDifficulty(99); assert.equal(m.doc.difficulty, 5);
  assert.ok(loads(m.doc));
});

test("validation : départ dans un bloc = erreur ; plaque non reliée, porte sans plaque, sortie en l'air = avertissements ; Warden trop près = erreur du chargeur", () => {
  const m = fresh();
  m.addTerrain({ x: 60, y: 560, w: 100, h: 90 });                      // recouvre le départ (80,600)
  assert.ok(validateDoc(m.doc).errors.some((e) => /départ est dans un bloc/.test(e)));
  const m2 = fresh();
  m2.addPlate(300, 640);
  m2.addTrap("DOOR", { x: 600, y: 100, w: 20, h: 540 });
  m2.setExit(900, 300);                                                // en l'air : pas de sol sous (x=900) ? le sol est là -> il se pose
  const w = validateDoc(m2.doc).warnings;
  assert.ok(w.some((x) => /bouton plate1 n'est relié/.test(x)));
  assert.ok(w.some((x) => /porte door1 n'a aucun bouton/.test(x)));
  const m3 = fresh();
  m3.addCleaner("WARDEN", 150, 560);                                   // juste à côté du départ : zone de sécurité de 220 px
  const e = validateDoc(m3.doc).errors;
  assert.ok(e.some((x) => /spawnSafeRadius/.test(x)), e.join(" | "));
  assert.equal(validateDoc(m3.doc).level, null);
});

test("ROBUSTESSE : 400 opérations tirées au hasard ne produisent jamais un document que le jeu ne sait pas charger", () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const R = (a, b) => a + rnd() * (b - a);
  const m = fresh();
  const types = ["SPIKES", "LASER", "DOOR"];
  const kinds = ["terrain", "trap", "plate", "checkpoint", "cleaner", "entry", "exit"];
  let bad = 0;
  for (let i = 0; i < 400; i++) {
    const op = (rnd() * 14) | 0;
    const x = R(30, 1250), y = R(110, 700);
    if (op === 0) m.addTerrain({ x, y, w: R(-200, 200), h: R(-100, 100) });
    else if (op === 1) m.addTrap(types[(rnd() * 3) | 0], { x, y, w: R(-120, 120), h: R(-120, 120) });
    else if (op === 2) m.addPlate(x, y);
    else if (op === 3) m.setEntry(x, y);
    else if (op === 4) m.setExit(x, y);
    else if (op === 5) m.addCheckpoint(x, y);
    else if (op === 6) m.addCleaner(rnd() < 0.5 ? "JANITOR" : "WARDEN", x, y);
    else if (op === 7) { const k = kinds[(rnd() * kinds.length) | 0]; const n = { terrain: m.doc.terrain, trap: m.doc.traps, plate: m.doc.plates, checkpoint: m.doc.checkpoints, cleaner: m.doc.cleaners, entry: [0], exit: [0] }[k].length; if (n) m.move({ kind: k, index: (rnd() * n) | 0 }, R(-200, 200), R(-200, 200)); }
    else if (op === 8) { const n = m.doc.terrain.length; if (n) m.resize({ kind: "terrain", index: (rnd() * n) | 0 }, ["n", "s", "e", "w", "ne", "nw", "se", "sw"][(rnd() * 8) | 0], R(-300, 300), R(-300, 300)); }
    else if (op === 9) { const k = kinds[(rnd() * kinds.length) | 0]; const n = { terrain: m.doc.terrain, trap: m.doc.traps, plate: m.doc.plates, checkpoint: m.doc.checkpoints, cleaner: m.doc.cleaners, entry: [0], exit: [0] }[k].length; if (n) m.remove({ kind: k, index: (rnd() * n) | 0 }); }
    else if (op === 10 && m.doc.plates.length && m.doc.traps.length) m.cycleLink((rnd() * m.doc.plates.length) | 0, (rnd() * m.doc.traps.length) | 0);
    else if (op === 11) m.undo();
    else if (op === 12) m.redo();
    else if (op === 13 && m.doc.traps.length) m.cycleProperty({ kind: "trap", index: (rnd() * m.doc.traps.length) | 0 }, ["emitter", "laserMode", "initial", "threshold"][(rnd() * 4) | 0]);
    JSON.parse(JSON.stringify(m.doc));                                    // toujours sérialisable
    const v = validateDoc(m.doc);
    // seuls les Nettoyeurs trop proches d'un point d'apparition peuvent rendre un document non chargeable (erreur claire affichée à l'auteur)
    if (v.errors.some((e) => !/spawnSafeRadius|départ est dans un bloc|imprimante .* est dans un bloc|départ est sur des pointes/.test(e))) { bad++; assert.fail(`op ${i} : ${v.errors.join(" | ")}`); }
    if (v.level) { const st = createGame(v.level, []); for (let k = 0; k < 5; k++) stepGame(st, v.level, 0, []); }   // et il démarre sans erreur
    for (const t of m.doc.terrain) assert.ok(t.w >= MIN_SIZE && t.h >= MIN_SIZE, "aucun bloc plus petit que le minimum");
    for (const p of m.doc.plates) for (const l of p.links) assert.ok(m.doc.traps.some((t) => t.id === l.id), "aucun lien pendant");
  }
  assert.equal(bad, 0);
  assert.ok(boundsOf(m.doc, { kind: "entry", index: 0 }));
});

test("mur étroit : les poignées de largeur sortent de 12 px de chaque côté (elles ne se recouvrent plus) et on règle la largeur d'une porte de 20 px", () => {
  const m = fresh();
  const d = m.addTrap("DOOR", { x: 600, y: 100, w: 20, h: 540 });
  const b = boundsOf(m.doc, d), pts = Object.fromEntries(handlePoints(b).map(([n, x, y]) => [n, [x, y]]));
  assert.deepEqual(pts.w, [600 - THIN_OUT, 370]); assert.deepEqual(pts.e, [620 + THIN_OUT, 370]);
  assert.ok(pts.e[0] - pts.w[0] >= 44, "assez éloignées pour deux doigts : " + (pts.e[0] - pts.w[0]));
  assert.deepEqual(pts.n, [610, 100], "celles de l'axe LONG restent aux extrémités");
  assert.equal(m.handleAt(d, 600 - THIN_OUT, 370, 14), "w"); assert.equal(m.handleAt(d, 620 + THIN_OUT, 370, 14), "e");
  assert.equal(m.handleAt(d, 600, 370, 14), "w", "toucher le bord gauche lui-même attrape la poignée");
  assert.equal(m.handleAt(d, 610, 370, 14), null, "le milieu reste le corps (pour déplacer)");
  assert.equal(m.resize(d, "e", 40, 0), true); assert.deepEqual([m.doc.traps[0].rect.x, m.doc.traps[0].rect.w], [600, 60]);
  assert.equal(m.resize(d, "w", -40, 0), true); assert.deepEqual([m.doc.traps[0].rect.x, m.doc.traps[0].rect.w], [560, 100]);
  assert.equal(m.resize(d, "w", 200, 0), true); assert.equal(m.doc.traps[0].rect.w, MIN_SIZE, "jamais plus étroit que la taille minimale");
  assert.ok(loads(m.doc));
});

test("un DÉTECTEUR se redimensionne AU DOIGT : ses poignées sont dessinées et attrapables (ce n'était vrai que dans le modèle)", () => {
  const m = fresh();
  const s = m.addDetector(400, 640);
  const b = boundsOf(m.doc, s);
  assert.equal(m.handleAt(s, b.x + b.w / 2, b.y, 14), "n"); assert.equal(m.handleAt(s, b.x + b.w + THIN_OUT, b.y + 50, 14), "e");
  assert.equal(m.handleAt({ kind: "plate", index: 0 }, 0, 0), null);
  const p = m.addPlate(700, 640);
  assert.equal(m.handleAt(p, 700, 640, 14), null, "une plaque ordinaire n'a pas de poignées");
});

// ===================== ÉQUIPE FINIE dans l'éditeur =====================
test("équipe finie : l'éditeur n'ajoute JAMAIS de startChassis à un niveau à équipe (le chargement le refuserait) ; il en retire un déjà présent", () => {
  const base = { ...newLevelDoc("t-eq"), roster: ["RUNNER", "VACUUM"], team: { mode: "ORDERED", bodies: ["VACUUM", "RUNNER"] } };
  delete base.startChassis;
  const m = createEditorModel({ ...base, startChassis: "RUNNER" });                       // un document abîmé (startChassis + team)
  assert.equal("startChassis" in m.doc, false, "retiré au chargement dans l'éditeur");
  assert.ok(loads(m.doc), "le niveau se charge");
  assert.equal(m.setRoster(["RUNNER", "VACUUM", "SHIELD"], "SHIELD"), true, "ajouter un corps : permis");
  assert.equal("startChassis" in m.doc, false, "toujours pas de startChassis"); assert.ok(loads(m.doc));
  assert.equal(m.setRoster(["RUNNER"]), false, "retirer un corps de l'équipe : refusé (l'équipe ne se chargerait plus)");
  assert.equal(m.setStartChassis("RUNNER"), false, "corps de départ : refusé (c'est le premier robot de l'équipe)");
  assert.equal("startChassis" in m.doc, false); assert.ok(loads(m.doc));
  const plain = fresh();                                                                   // sans équipe : comportement inchangé
  assert.equal(plain.setRoster(["RUNNER", "SHIELD"], "SHIELD"), true); assert.equal(plain.doc.startChassis, "SHIELD");
  assert.equal(plain.setStartChassis("RUNNER"), true); assert.equal(plain.doc.startChassis, "RUNNER");
});

// PASTILLE D'INVERSEUR (20/12/2026) : le chargeur refuse une pastille qui flotte ; l'éditeur du téléphone la recolle à sa surface
// au déplacement et REFUSE de la lâcher en l'air (le niveau ne devient jamais invalide pour cette raison).
test("inverseur : déplacé près du sol, il reste collé ; lâché en l'air, le déplacement est refusé ; le niveau reste accepté", () => {
  const m = fresh();
  const at = m.addInverter(400, 600);
  assert.ok(at, "posé sur le sol");
  const sel = { kind: "trap", index: at.index };
  const y0 = m.doc.traps[at.index].rect.y;
  assert.ok(m.move(sel, 100, 0), "glissé le long du sol");
  assert.equal(m.doc.traps[at.index].rect.y, y0, "toujours posé");
  assert.equal(m.move(sel, 0, -200), false, "lâché 200 px en l'air : refusé");
  assert.equal(m.doc.traps[at.index].rect.y, y0);
  assert.ok(loads(m.doc), "le niveau produit est accepté par le chargeur");
});
