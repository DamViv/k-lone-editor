import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createCustomStore, newCustomId, exportLevelText, parseLevelText, isValidated, LIMITS } from "../src/platform/custom.js";
import { createTextModal, copyToClipboard } from "../src/platform/textModal.js";
import { newLevelDoc, createEditorModel } from "../src/editor/model.js";

const dir = new URL("../levels/", import.meta.url);
const read = (id) => JSON.parse(fs.readFileSync(new URL(`${id}.json`, dir), "utf8"));
const ORDER = read("campaign").order;
const fakeStore = (init = {}) => { const d = { ...init }; return { d, getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); } }; };
const KEY = "neon-sacrifice:custom:v1";

// ===================== MAGASIN =====================
test("magasin : créer, lire, remplacer, supprimer ; l'ordre de création est conservé ; les copies sont indépendantes", () => {
  const s = createCustomStore(fakeStore());
  const a = newLevelDoc("perso-a", "A"), b = newLevelDoc("perso-b", "B");
  assert.equal(s.put(a), true); assert.equal(s.put(b), true);
  assert.deepEqual(s.list().map((d) => d.name), ["A", "B"]);
  assert.equal(s.count(), 2); assert.equal(s.has("perso-a"), true);
  a.name = "modifié après coup";
  assert.equal(s.get("perso-a").name, "A", "le magasin garde sa propre copie");
  const c = s.get("perso-a"); c.name = "Aa"; s.put(c);
  assert.deepEqual(s.list().map((d) => d.name), ["Aa", "B"], "remplacé sans changer de rang");
  assert.equal(s.remove("perso-a"), true); assert.equal(s.remove("perso-a"), false);
  assert.deepEqual(s.ids(), ["perso-b"]);
  assert.equal(s.put({ name: "sans id" }), false);
  assert.equal(s.get("inconnu"), null);
});

test("magasin : survit à un redémarrage ; jamais de plantage (stockage absent, refusé, ou contenu corrompu)", () => {
  const st = fakeStore();
  createCustomStore(st).put(newLevelDoc("perso-a", "A"));
  assert.equal(createCustomStore(st).get("perso-a").name, "A");
  assert.doesNotThrow(() => createCustomStore(null).put(newLevelDoc("x")));
  for (const bad of ["{pas du json", "[]", "null", '{"levels":42,"order":[]}', '{"levels":{},"order":"x"}', '{"levels":{"a":1},"order":["a","b"]}']) {
    const s = createCustomStore(fakeStore({ [KEY]: bad }));
    assert.equal(s.count(), 0, bad);
    assert.doesNotThrow(() => s.put(newLevelDoc("n")));
  }
  const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  assert.doesNotThrow(() => createCustomStore(full).put(newLevelDoc("n")));
});

test("identifiants : toujours uniques, même dans la même milliseconde", () => {
  const ids = [];
  for (let i = 0; i < 50; i++) ids.push(newCustomId(ids, 1700000000000));
  assert.equal(new Set(ids).size, 50);
  assert.ok(ids.every((id) => /^perso-[0-9a-z]+$/.test(id)));
});

// ===================== EXPORT / IMPORT =====================
test("aller-retour : CHACUN des 11 niveaux de la campagne, exporté en texte puis réimporté, reste identique et reste validé", () => {
  for (const id of ORDER) {
    const doc = read(id);
    const r = parseLevelText(exportLevelText(doc));
    assert.equal(r.ok, true, `${id} : ${r.error}`);
    assert.equal(r.validated, true, `${id} : validé après import`);
    assert.deepEqual(r.notes, [], id);
    for (const k of ["terrain", "traps", "plates", "checkpoints", "cleaners", "roster", "startChassis", "team", "stations", "budget", "loops", "tether", "entry", "exit", "declaredSolution", "name", "difficulty", "maxCarcasses"]) {
      if (doc[k] !== undefined) assert.deepEqual(r.doc[k], doc[k], `${id}.${k}`);
    }
    assert.equal(r.doc.id, id.endsWith("") ? id : id, "l'id est conservé s'il n'est pas déjà pris");
  }
});

test("import : un id déjà pris reçoit un nouvel id (on n'écrase jamais un niveau) et l'auteur en est informé", () => {
  const doc = newLevelDoc("perso-x", "X");
  const r = parseLevelText(JSON.stringify(doc), ["perso-x"]);
  assert.equal(r.ok, true);
  assert.notEqual(r.doc.id, "perso-x");
  assert.ok(r.notes.some((n) => /nouvel identifiant/.test(n)));
});

test("import : tolère du texte autour (message copié avec un commentaire)", () => {
  const r = parseLevelText("Voici mon niveau, amusez-vous bien !\n" + JSON.stringify(newLevelDoc("perso-y", "Y")) + "\nMerci !");
  assert.equal(r.ok, true);
  assert.equal(r.doc.name, "Y");
});

test("import : messages clairs pour un texte vide, sans accolades, illisible, ou qui n'est pas un niveau", () => {
  assert.match(parseLevelText("").error, /vide/);
  assert.match(parseLevelText("   \n ").error, /vide/);
  assert.match(parseLevelText(undefined).error, /vide/);
  assert.match(parseLevelText("bonjour tout le monde").error, /ne ressemble pas à un niveau/);
  assert.match(parseLevelText('{"id": "x", "terrain": [').error, /illisible|ne ressemble pas/);
  assert.match(parseLevelText("{ pas du json }").error, /illisible/);
  assert.match(parseLevelText("[1,2,3] { }").error, /Niveau invalide|illisible|pas un niveau/);
  assert.match(parseLevelText(JSON.stringify({ id: "z" })).error, /Niveau invalide/);
});

test("import : taille et nombre d'éléments bornés (protège contre un texte démesuré)", () => {
  assert.match(parseLevelText("{" + " ".repeat(LIMITS.chars + 10) + "}").error, /trop long/);
  const doc = newLevelDoc("perso-big");
  for (let i = 0; i < LIMITS.terrain + 5; i++) doc.terrain.push({ x: 30 + (i % 100) * 10, y: 300, w: 10, h: 10 });
  assert.match(parseLevelText(JSON.stringify(doc)).error, /terrain.*dépasse/);
  const d2 = newLevelDoc("perso-big2"); d2.traps = "pas un tableau";
  assert.match(parseLevelText(JSON.stringify(d2)).error, /traps/);
});

// Étape 3 de l'éditeur (20/12/2026) : l'import ne PERD plus rien (designNotes, champs inconnus gardés tels quels, comme
// données : le chargeur ignore ce qu'il ne lit pas). Remplace l'ancien test « les champs inconnus sont ignorés ».
test("import : designNotes et champs inconnus GARDÉS comme données, sans jamais toucher aux prototypes", () => {
  const doc = { ...newLevelDoc("perso-f", "F"), designNotes: ["note"], evil: "<script>", polluer: { a: 1 } };
  const text = JSON.stringify(doc).replace(/^\{/, '{"__proto__":{"polluer":1},"constructor":{"prototype":{"polluer":2}},');
  const r = parseLevelText(text);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.doc.designNotes, ["note"]); assert.equal(r.doc.evil, "<script>"); assert.deepEqual(r.doc.polluer, { a: 1 });
  assert.equal(Object.getPrototypeOf(r.doc), Object.prototype, "le prototype du niveau n'est pas remplacé");
  assert.equal({}.polluer, undefined, "aucun objet pollué");
  assert.equal(Object.prototype.hasOwnProperty.call(r.doc, "__proto__"), false, "« __proto__ » : seule clé retirée");
  assert.ok(r.notes.some((n) => /__proto__/.test(n)), "et l'auteur en est informé");
  assert.deepEqual(r.doc.constructor, { prototype: { polluer: 2 } }, "« constructor » reste une simple donnée");
});

test("import : un niveau invalide est refusé avec la raison du chargeur (Warden collé au départ, départ dans un bloc)", () => {
  const m = createEditorModel(newLevelDoc("perso-w", "W"));
  m.addCleaner("WARDEN", 150, 560);
  assert.match(parseLevelText(JSON.stringify(m.doc)).error, /spawnSafeRadius/);
  const m2 = createEditorModel(newLevelDoc("perso-w2", "W2"));
  m2.addTerrain({ x: 60, y: 560, w: 100, h: 90 });
  assert.match(parseLevelText(JSON.stringify(m2.doc)).error, /départ est dans un bloc/);
});

test("import : une solution TRUQUÉE ou illisible est retirée ; le niveau reste jouable mais n'est plus validé", () => {
  const good = read("marchepied-01");
  const tampered = JSON.parse(JSON.stringify(good)); tampered.declaredSolution[0][1] += 200;       // on change la partie
  let r = parseLevelText(JSON.stringify(tampered));
  assert.equal(r.ok, true); assert.equal(r.validated, false); assert.deepEqual(r.doc.declaredSolution, []);
  assert.ok(r.notes.some((n) => /ne gagne pas/.test(n)));
  const junk = { ...good, declaredSolution: [["a", -1], 5, null] };
  r = parseLevelText(JSON.stringify(junk));
  assert.equal(r.ok, true); assert.equal(r.validated, false);
  assert.ok(r.notes.some((n) => /illisible/.test(n)));
  const none = { ...good, declaredSolution: [] };
  r = parseLevelText(JSON.stringify(none));
  assert.equal(r.validated, false); assert.deepEqual(r.notes, []);
});

test("validation : isValidated vrai pour une solution qui gagne ; faux dès que le niveau change", () => {
  const good = read("plaque-01");
  assert.equal(isValidated(good), true);
  const changed = JSON.parse(JSON.stringify(good)); changed.terrain.push({ x: 300, y: 560, w: 80, h: 80 });
  assert.equal(isValidated(changed), false, "un mur a été ajouté : l'ancienne solution ne gagne plus");
  assert.equal(isValidated({}), false);
  assert.equal(isValidated({ ...good, declaredSolution: [] }), false);
});

// ===================== FENÊTRE DE SAISIE =====================
class FakeEl extends EventTarget {
  constructor(tag) { super(); this.tagName = tag; this.children = []; this.style = {}; this.className = ""; this.textContent = ""; this.value = ""; this.readOnly = false; this.focused = false; this.selected = false; this.removed = false; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {}
  focus() { this.focused = true; } select() { this.selected = true; } remove() { this.removed = true; }
  find(cls) { if (this.className === cls) return this; for (const c of this.children) { const f = c.find && c.find(cls); if (f) return f; } return null; }
}
const fakeDoc = () => { const body = new FakeEl("body"); return { body, createElement: (t) => new FakeEl(t) }; };
const click = (el) => el.dispatchEvent(new Event("click"));

test("fenêtre de saisie : OK renvoie le texte saisi, Annuler renvoie null, la fenêtre disparaît", async () => {
  const doc = fakeDoc(), m = createTextModal(doc);
  const p = m.ask({ title: "Nom du niveau", value: "Mon niveau" });
  assert.equal(m.isOpen(), true);
  const root = doc.body.children[0];
  assert.equal(root.find("text-modal-field").value, "Mon niveau", "valeur initiale");
  assert.equal(root.find("text-modal-field").focused, true, "le champ prend le focus (le clavier s'ouvre)");
  root.find("text-modal-field").value = "Nouveau nom";
  click(root.find("text-modal-ok"));
  assert.equal(await p, "Nouveau nom");
  assert.equal(m.isOpen(), false); assert.equal(root.removed, true);
  const q = m.ask({ title: "t" });
  click(doc.body.children[1].find("text-modal-cancel"));
  assert.equal(await q, null);
});

test("fenêtre de saisie : zone multi-lignes en lecture seule (copie manuelle) : texte sélectionné, un seul bouton", async () => {
  const doc = fakeDoc(), m = createTextModal(doc);
  const p = m.ask({ title: "Copiez ce texte", value: "{...}", multiline: true, readOnly: true, cancelLabel: null, okLabel: "Fermer" });
  const root = doc.body.children[0], f = root.find("text-modal-field");
  assert.equal(f.tagName, "textarea"); assert.equal(f.readOnly, true); assert.equal(f.selected, true);
  assert.equal(root.find("text-modal-cancel"), null);
  click(root.find("text-modal-ok"));
  assert.equal(await p, "{...}");
});

test("fenêtre de saisie : Échap annule, Entrée valide (champ simple), une deuxième demande ferme la première", async () => {
  const doc = fakeDoc(), m = createTextModal(doc);
  const p = m.ask({ title: "t", value: "abc" });
  doc.body.children[0].dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.equal(await p, null);
  const q = m.ask({ title: "t", value: "xyz" });
  doc.body.children[1].dispatchEvent(Object.assign(new Event("keydown"), { key: "Enter" }));
  assert.equal(await q, "xyz");
  const first = m.ask({ title: "1" });
  const second = m.ask({ title: "2" });
  assert.equal(await first, null, "la première est fermée par la seconde");
  m.close();
  assert.equal(await second, null);
});

test("presse-papiers : réussit quand il est disponible ; renvoie false (repli manuel) quand il est absent ou refusé", async () => {
  let written = null;
  assert.equal(await copyToClipboard({ navigator: { clipboard: { writeText: async (t) => { written = t; } } } }, "abc"), true);
  assert.equal(written, "abc");
  assert.equal(await copyToClipboard({ navigator: {} }, "abc"), false);
  assert.equal(await copyToClipboard({}, "abc"), false);
  assert.equal(await copyToClipboard(null, "abc"), false);
  assert.equal(await copyToClipboard({ navigator: { clipboard: { writeText: async () => { throw new Error("refusé"); } } } }, "abc"), false);
});
