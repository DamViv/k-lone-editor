// IMPORT / EXPORT SANS PERTE (src/editor/core/io.js et src/platform/custom.js qui passe par lui ; étape 3, docs/ETUDE-EDITEUR.md §7.8).
// Sur des niveaux construits en mémoire : export → import → export identique, designNotes et champs inconnus conservés,
// maxCarcasses de 1 à 12 gardé, format et clé du stockage du téléphone inchangés. Des DÉFAUTS réintroduits (copie du code)
// prouvent que ces tests les voient. Aucun niveau du dépôt n'est ouvert ni joué.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as IO from "../src/editor/core/io.js";
import * as C from "../src/platform/custom.js";
import { INPUT } from "../src/core/input.js";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-io-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Niveau COMPLET comme l'écrit l'éditeur du téléphone (toutes ses listes), plus des notes et des champs inconnus partout. */
const full = (extra = {}) => ({
  id: "perso-io-01", name: "Aller-retour", version: 1, width: 1280, seed: 7,
  entry: { x: 96, y: 600, futurDepart: 1 }, exit: { x: 384, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80, note: "sol" }],
  traps: [{ id: "porte1", type: "DOOR", rect: { x: 900, y: 520, w: 20, h: 120 }, params: { closeFrom: "BOTTOM", reglageFutur: [1, 2] } }],
  triggers: [], plates: [{ id: "b1", rect: { x: 600, y: 634, w: 30, h: 6 }, links: [{ id: "porte1", mode: "TOGGLE" }], couleurFuture: "x" }],
  checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
  maxCarcasses: 12, tags: ["perso", "essai"], difficulty: 2, sacrificesRequired: 0, maxDurationS: 30,
  declaredSolution: [[INPUT.RIGHT, 240]],
  designNotes: ["mesure A", { essai: "B", valeurs: [1, 2, 3] }], champFutur: { a: [1, 2, { b: "c" }] }, zDernier: true,
  ...extra,
});

// ------------------------------------------------------------------ cœur commun

test("cœur : export → import → export IDENTIQUE (texte indenté du PC et texte compact du téléphone), rien d'ajouté ni de retiré", () => {
  const doc = full();
  for (const write of [IO.formatLevel, IO.compactLevel]) {
    const t1 = write(doc), r = IO.importLevel(t1, { existingIds: [] });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.notes, []);
    assert.equal(write(r.doc), t1, "texte identique au caractère près");
    assert.deepEqual(Object.keys(r.doc), Object.keys(doc), "ordre des champs gardé");
    assert.deepEqual(r.doc, doc);
  }
});

test("cœur : designNotes (texte, liste, objets) et champs inconnus à toute profondeur conservés ; niveau incomplet ou invalide gardé tel quel (le chargeur jugera)", () => {
  for (const notes of ["une note", ["a", "b"], [{ x: 1 }]]) {
    const r = IO.importLevel(JSON.stringify(full({ designNotes: notes })));
    assert.deepEqual(r.doc.designNotes, notes);
  }
  const partial = { id: "perso-partiel", width: 1280, inconnu: [null, false, 0, ""] };
  const r = IO.importLevel(JSON.stringify(partial));
  assert.equal(r.ok, true);
  assert.deepEqual(r.doc, partial, "aucune liste ajoutée, aucun champ retiré");
});

test("cœur : identifiant absent ou déjà pris remplacé (avec une note), jamais d'écrasement ; tailles bornées", () => {
  let n = 0;
  const newId = () => "perso-neuf-" + ++n;
  let r = IO.importLevel(JSON.stringify(full()), { existingIds: ["perso-io-01"], newId });
  assert.equal(r.doc.id, "perso-neuf-1"); assert.ok(r.notes.some((x) => /nouvel identifiant/.test(x)));
  r = IO.importLevel(JSON.stringify({ ...full(), id: undefined }), { newId });
  assert.equal(r.doc.id, "perso-neuf-2"); assert.deepEqual(r.notes, []);
  assert.equal(IO.importLevel(JSON.stringify(full()), { existingIds: ["perso-io-01"] }).ok, false, "sans fabrique d'identifiant : refus plutôt qu'écrasement");
  const big = full(); big.terrain = Array.from({ length: IO.IMPORT_LIMITS.terrain + 1 }, () => ({ x: 0, y: 640, w: 10, h: 10 }));
  assert.match(IO.importLevel(JSON.stringify(big)).error, /terrain.*dépasse/);
  assert.match(IO.importLevel("{" + " ".repeat(IO.MAX_LEVEL_CHARS) + "}").error, /trop long/);
  assert.equal(C.LIMITS, IO.IMPORT_LIMITS, "le téléphone utilise les limites du cœur");
});

// ------------------------------------------------------------------ téléphone (custom.js) par le cœur

test("téléphone : export → import → export IDENTIQUE pour un niveau complet ; notes, champs inconnus et solution gagnante gardés", () => {
  const doc = full();
  const t1 = C.exportLevelText(doc), r = C.parseLevelText(t1, []);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.validated, true, "la solution déclarée gagne en rejeu");
  assert.deepEqual(r.notes, []);
  assert.equal(C.exportLevelText(r.doc), t1);
  assert.deepEqual(r.doc.designNotes, doc.designNotes);
  assert.deepEqual(r.doc.champFutur, doc.champFutur);
  assert.equal(r.doc.traps[0].params.reglageFutur.length, 2);
  assert.equal(r.doc.plates[0].couleurFuture, "x");
});

test("téléphone : niveau incomplet : seuls des champs MANQUANTS sont ajoutés (listes vides, étiquette, sacrifices) ; un 2e aller-retour ne change plus rien", () => {
  const doc = { id: "perso-io-02", name: "Mince", width: 1280, entry: { x: 96, y: 600 }, exit: { x: 384, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 1280, h: 80 }], designNotes: "à garder", futur: 1 };
  const r1 = C.parseLevelText(C.exportLevelText(doc), []);
  assert.equal(r1.ok, true, r1.error);
  for (const [k, v] of Object.entries(doc)) assert.deepEqual(r1.doc[k], v, `${k} inchangé`);
  const added = Object.keys(r1.doc).filter((k) => !(k in doc));
  assert.deepEqual(added.sort(), ["checkpoints", "cleaners", "declaredSolution", "gravityEvents", "plates", "purgeZones", "sacrificesRequired", "tags", "traps", "triggers"].sort());
  const t2 = C.exportLevelText(r1.doc), r2 = C.parseLevelText(t2, []);
  assert.equal(C.exportLevelText(r2.doc), t2, "deuxième aller-retour identique");
});

test("téléphone : maxCarcasses de 1 à 12 gardé tel quel à l'import (13 et 0 refusés par le chargeur)", () => {
  for (let n = 1; n <= 12; n++) {
    const r = C.parseLevelText(C.exportLevelText(full({ maxCarcasses: n, declaredSolution: [] })), []);
    assert.equal(r.ok, true, `${n} : ${r.error}`);
    assert.equal(r.doc.maxCarcasses, n);
  }
  for (const n of [0, 13]) assert.match(C.parseLevelText(C.exportLevelText(full({ maxCarcasses: n })), []).error, /maxCarcasses/);
});

test("téléphone : nom de 40 caractères gardé (celui que permet l'éditeur PC), plus long coupé AVEC une note ; solution qui ne gagne plus retirée avec une note", () => {
  const n40 = "N".repeat(40);
  assert.equal(C.parseLevelText(C.exportLevelText(full({ name: n40 })), []).doc.name, n40);
  const r = C.parseLevelText(C.exportLevelText(full({ name: "N".repeat(50) })), []);
  assert.equal(r.doc.name.length, 40); assert.ok(r.notes.some((x) => /Nom trop long/.test(x)));
  const broken = C.parseLevelText(C.exportLevelText(full({ declaredSolution: [[INPUT.LEFT, 240]] })), []);
  assert.equal(broken.validated, false); assert.deepEqual(broken.doc.declaredSolution, []); assert.ok(broken.notes.some((x) => /ne gagne pas/.test(x)));
});

test("téléphone : stockage inchangé : clé neon-sacrifice:custom:v1, format { order, levels }, notes et champs inconnus enregistrés tels quels", () => {
  const d = {};
  const storage = { getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); } };
  const r = C.parseLevelText(C.exportLevelText(full()), []);
  const s = C.createCustomStore(storage);
  s.put(r.doc);
  assert.deepEqual(Object.keys(d), ["neon-sacrifice:custom:v1"]);
  const saved = JSON.parse(d["neon-sacrifice:custom:v1"]);
  assert.deepEqual(Object.keys(saved), ["order", "levels"]);
  assert.deepEqual(saved.levels["perso-io-01"], r.doc);
  assert.deepEqual(C.createCustomStore(storage).get("perso-io-01"), r.doc, "relu après un redémarrage");
});

// ------------------------------------------------------------------ défauts réintroduits

/** Copie de src/core, src/editor et src/platform/custom.js avec UN défaut ; renvoie { IO, C }. */
async function mutant(name, rel, from, to) {
  const root = path.join(TMP, name, "src");
  fs.cpSync(path.join(SRC, "core"), path.join(root, "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  fs.cpSync(path.join(SRC, "editor"), path.join(root, "editor"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes d'autres tests en parallèle)
  fs.mkdirSync(path.join(root, "platform"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  fs.copyFileSync(path.join(SRC, "platform", "custom.js"), path.join(root, "platform", "custom.js"));
  const f = path.join(root, ...rel.split("/")), src = fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  assert.equal(src.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple dans ${rel}`);
  fs.writeFileSync(f, src.replace(from, to));
  const u = (x) => pathToFileURL(path.join(root, ...x.split("/"))).href;
  const [io, custom] = await Promise.all([import(u("editor/core/io.js")), import(u("platform/custom.js"))]);
  return { IO: io, C: custom };
}
/** Problèmes d'aller-retour pour un module donné (vide = sans perte). */
function lossOf({ IO: io, C: custom }) {
  const out = [], doc = full();
  const r = io.importLevel(io.formatLevel(doc));
  if (!r.ok || io.formatLevel(r.doc) !== io.formatLevel(doc)) out.push("cœur : aller-retour différent");
  const p = custom.parseLevelText(custom.exportLevelText(doc), []);
  if (!p.ok || custom.exportLevelText(p.doc) !== custom.exportLevelText(doc)) out.push("téléphone : aller-retour différent");
  for (let n = 1; n <= 12; n++) { const q = custom.parseLevelText(custom.exportLevelText(full({ maxCarcasses: n, declaredSolution: [] })), []); if (!q.ok || q.doc.maxCarcasses !== n) out.push(`téléphone : maxCarcasses ${n} perdu`); }
  return out;
}

test("défaut réintroduit : le cœur jette les champs qu'il ne connaît pas (ancienne liste ALLOWED) : vu", async () => {
  const m = await mutant("coeur-filtre", "editor/core/io.js", "  const doc = r.doc, notes = [];", "  const KNOWN = [\"id\", \"name\", \"version\", \"width\", \"seed\", \"entry\", \"exit\", \"terrain\", \"traps\", \"triggers\", \"plates\", \"checkpoints\", \"purgeZones\", \"cleaners\", \"gravityEvents\", \"maxCarcasses\", \"tags\", \"difficulty\", \"sacrificesRequired\", \"maxDurationS\", \"declaredSolution\"];\n  const doc = Object.fromEntries(Object.entries(r.doc).filter(([k]) => KNOWN.includes(k))), notes = [];");
  assert.ok(lossOf(m).includes("cœur : aller-retour différent"));
  assert.deepEqual(lossOf({ IO, C }), [], "sans le défaut : sans perte");
});

test("défaut réintroduit : le téléphone perd designNotes à l'import : vu", async () => {
  const m = await mutant("tel-notes", "platform/custom.js", "  const doc = r.doc, notes = r.notes.slice();", "  const doc = r.doc, notes = r.notes.slice();\n  delete doc.designNotes;");
  assert.ok(lossOf(m).includes("téléphone : aller-retour différent"));
});

test("défaut réintroduit : le téléphone ramène maxCarcasses à 5 (ancienne perte de l'éditeur du téléphone) : vu", async () => {
  const m = await mutant("tel-carcasses", "platform/custom.js", "  for (const k of PHONE_LISTS)", "  if (doc.maxCarcasses > 5) doc.maxCarcasses = 5;\n  for (const k of PHONE_LISTS)");
  const p = lossOf(m);
  assert.ok(p.includes("téléphone : maxCarcasses 6 perdu") && p.includes("téléphone : maxCarcasses 12 perdu"));
});

test("défaut réintroduit : le téléphone recopie l'ancien filtrage au lieu de passer par le cœur (champs inconnus perdus) : vu", async () => {
  const m = await mutant("tel-allowed", "platform/custom.js", "  const doc = r.doc, notes = r.notes.slice();", "  const doc = {}, notes = r.notes.slice();\n  for (const k of [\"id\", \"name\", \"width\", \"entry\", \"exit\", \"terrain\", \"traps\", \"plates\", \"maxCarcasses\", \"tags\", \"declaredSolution\"]) if (k in r.doc) doc[k] = r.doc[k];");
  assert.ok(lossOf(m).includes("téléphone : aller-retour différent"));
});
