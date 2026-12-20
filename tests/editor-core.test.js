// CŒUR COMMUN DES ÉDITEURS (src/editor/core/, étape 1a) : texte d'un niveau sans perte, état recalculé par rejeu,
// niveau vide, identifiants. Petites salles construites en mémoire (aucun niveau du dépôt n'est testé).
import test from "node:test";
import assert from "node:assert/strict";
import { formatLevel, parseLevelFile, isPersoId, MAX_LEVEL_CHARS } from "../src/editor/core/io.js";
import { levelStatus, STATUS } from "../src/editor/core/status.js";
import { emptyLevel, newLevelId, slugify, WORLD_H, MIN_WIDTH } from "../src/editor/core/doc.js";
import { LIMITS, newCustomId } from "../src/platform/custom.js";
import { LOGICAL_H } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";

/** Couloir : départ à gauche, sortie juste à droite ; courir à droite gagne. */
const corridor = (extra = {}) => ({
  id: "perso-couloir-01", name: "Couloir", version: 1, width: 1280, seed: 1,
  entry: { x: 100, y: 600 }, exit: { x: 300, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 1260, y: 0, w: 20, h: 640 }],
  traps: [], plates: [], checkpoints: [], cleaners: [], declaredSolution: [[INPUT.RIGHT, 240]], ...extra,
});

test("texte : aller-retour sans perte (designNotes et champs inconnus gardés, aucun champ retiré)", () => {
  const doc = corridor({ designNotes: ["mesure A", "mesure B"], futurChamp: { a: [1, 2] }, tags: ["perso", "x"] });
  const p = parseLevelFile(formatLevel(doc));
  assert.equal(p.ok, true);
  assert.deepEqual(p.doc, doc);
  assert.equal(formatLevel(p.doc), formatLevel(doc), "export → import → export identique");
});

test("texte : solution déclarée sur UNE ligne, indentation de 2 espaces, fin de ligne finale", () => {
  const t = formatLevel(corridor({ declaredSolution: [[2, 10], [6, 3], [0, 1]] }));
  assert.ok(t.includes('"declaredSolution": [[2,10],[6,3],[0,1]]'), t);
  assert.ok(t.startsWith('{\n  "id": "perso-couloir-01"'));
  assert.ok(t.endsWith("}\n"));
  assert.deepEqual(parseLevelFile(t).doc.declaredSolution, [[2, 10], [6, 3], [0, 1]]);
});

test("texte : refus clairs (vide, trop long, pas un objet, illisible), jamais d'objet à moitié lu", () => {
  for (const [t, re] of [["", /vide/], ["   ", /vide/], ["[1,2]", /aucun bloc|pas un niveau/], ["{ pas du json }", /illisible/], ["x".repeat(MAX_LEVEL_CHARS + 1), /trop long/]]) {
    const p = parseLevelFile(t);
    assert.equal(p.ok, false, t.slice(0, 20));
    assert.match(p.error, re);
    assert.equal(p.doc, undefined);
  }
  assert.equal(parseLevelFile('texte avant {"id":"perso-a-01"} texte après').ok, true, "le texte autour du bloc est ignoré, comme l'import du téléphone");
});

test("même taille maximale que l'import du téléphone", () => {
  assert.equal(MAX_LEVEL_CHARS, LIMITS.chars);
});

test("état : validé / non validé / à revérifier / invalide, recalculé par le chargeur et le rejeu", () => {
  assert.equal(levelStatus(corridor()).state, STATUS.VALIDATED);
  assert.equal(levelStatus(corridor({ declaredSolution: [] })).state, STATUS.UNVALIDATED);
  assert.equal(levelStatus(corridor({ declaredSolution: undefined })).state, STATUS.UNVALIDATED);
  // Sortie déplacée : la solution ne gagne plus, elle est GARDÉE (à revérifier), jamais effacée.
  const moved = corridor({ exit: { x: 1200, y: 560, w: 40, h: 80 }, declaredSolution: [[INPUT.RIGHT, 30]] });
  assert.equal(levelStatus(moved).state, STATUS.RECHECK);
  assert.deepEqual(moved.declaredSolution, [[INPUT.RIGHT, 30]]);
  assert.equal(levelStatus(corridor({ declaredSolution: [["x", 1]] })).state, STATUS.RECHECK, "solution mal formée");
  const bad = levelStatus(corridor({ width: 0 }));
  assert.equal(bad.state, STATUS.INVALID);
  assert.match(bad.errors[0], /width/);
});

test("niveau vide : le cadre du monde seulement, invalide (ni départ ni sortie), id perso", () => {
  const d = emptyLevel("perso-nouveau-niveau-01");
  assert.equal(d.width, MIN_WIDTH);
  assert.equal(MIN_WIDTH, 1280);
  assert.deepEqual([d.terrain, d.traps, d.plates, d.cleaners, d.checkpoints], [[], [], [], [], []]);
  assert.equal(d.entry, undefined);
  assert.equal(d.exit, undefined);
  assert.equal(levelStatus(d).state, STATUS.INVALID);
  assert.equal(isPersoId(d.id), true);
  assert.equal(WORLD_H, LOGICAL_H);
  assert.equal(WORLD_H, 720);
});

test("identifiants : perso-<mot>-NN, uniques, sans accents ; ceux du téléphone sont acceptés ; le reste refusé", () => {
  assert.equal(slugify("Élévateur à Pile !"), "elevateur-a-pile");
  assert.equal(slugify("***"), "niveau");
  assert.equal(newLevelId("Élévateur", []), "perso-elevateur-01");
  assert.equal(newLevelId("Élévateur", ["perso-elevateur-01", "perso-elevateur-02"]), "perso-elevateur-03");
  assert.equal(isPersoId(newLevelId("x".repeat(80), [])), true, "nom très long : id encore valide");
  assert.equal(isPersoId(newCustomId([], 1766000000000)), true, "id d'un niveau perso du téléphone");
  for (const id of ["relais-01", "perso-", "perso-A", "perso-a/b", "perso-..", "perso-a.json", "../perso-a", "perso-a\\b", "perso-a-", "perso-" + "a".repeat(43), 12, null])
    assert.equal(isPersoId(id), false, String(id));
});
