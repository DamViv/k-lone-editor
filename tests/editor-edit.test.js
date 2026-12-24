// ÉDITION (src/editor/core/edit.js, status.js ; étape 1b, docs/ETUDE-EDITEUR.md §7.8 à §7.10) : règles de l'éditeur sur de
// petits niveaux construits en mémoire, chacune avec un DÉFAUT RÉINTRODUIT (copie du cœur) pour prouver que le test le voit.
// Aucun niveau du dépôt n'est ouvert ni joué.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as E from "../src/editor/core/edit.js";
import * as S from "../src/editor/core/status.js";
import * as IO from "../src/editor/core/io.js";
import { emptyLevel } from "../src/editor/core/doc.js";
import { INPUT } from "../src/core/input.js";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-edit-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/**
 * Copie de src/core + src/editor/core avec UN défaut ; renvoie les modules du cœur de l'éditeur.
 * @param {string} name
 * @param {string} file fichier de src/editor/core
 * @param {string} from texte actuel (présent une seule fois)
 * @param {string} to texte du défaut
 */
async function mutant(name, file, from, to) {
  const root = path.join(TMP, name, "src");
  fs.cpSync(path.join(SRC, "core"), path.join(root, "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  fs.cpSync(path.join(SRC, "editor", "core"), path.join(root, "editor", "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  const f = path.join(root, "editor", "core", file), src = fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  assert.equal(src.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple dans ${file}`);
  fs.writeFileSync(f, src.replace(from, to));
  const u = (x) => pathToFileURL(path.join(root, "editor", "core", x)).href;
  const [edit, status, io] = await Promise.all([import(u("edit.js")), import(u("status.js")), import(u("io.js"))]);
  return { E: edit, S: status, IO: io };
}
const real = { E, S, IO };

/** Couloir : sol, départ, sortie proche ; courir à droite gagne. */
const corridor = () => ({
  id: "perso-couloir-01", name: "Couloir", version: 1, width: 1280, seed: 1,
  entry: { x: 96, y: 600 }, exit: { x: 384, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }], traps: [], plates: [], checkpoints: [], cleaners: [], declaredSolution: [[INPUT.RIGHT, 240]],
});

/** Niveau avec ce que l'éditeur ne sait pas encore modifier : stations, réserve, boucles, vue fixe, notes, champs inconnus. */
const exotic = () => ({
  id: "perso-exotique-01", name: "Exotique", version: 1, width: 1280, seed: 3,
  exit: { x: 1100, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 1280, h: 80, ghost: false, note: "bloc à garder" }, { x: 600, y: 500, w: 64, h: 32 }],
  traps: [{ id: "las1", type: "LASER", rect: { x: 700, y: 300, w: 8, h: 200 }, params: { pulse: { period: 90, on: 30 } } }, { id: "porte1", type: "DOOR", rect: { x: 900, y: 520, w: 20, h: 120 }, params: { orient: "V", inconnu: 7 } }],
  triggers: [{ id: "t1", rect: { x: 500, y: 600, w: 40, h: 40 }, trapIds: ["las1"] }],
  plates: [{ id: "b1", rect: { x: 300, y: 634, w: 30, h: 6 }, links: [{ id: "porte1", mode: "TOGGLE" }], extra: "oui" }, { id: "det1", kind: "DETECTOR", rect: { x: 800, y: 560, w: 30, h: 30 }, links: [{ id: "las1", mode: "HOLD" }] }],
  checkpoints: [{ id: "c1", rect: { x: 400, y: 560, w: 40, h: 80 }, spawn: { x: 410, y: 600 } }],
  purgeZones: [], cleaners: [], gravityEvents: [],
  stations: [{ id: "s1", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "s2", x: 260, y: 600, bodies: ["RUNNER", "SHIELD"], unlock: "c1" }],
  budget: { total: 4, per: { SHIELD: 1 } }, loops: { maxTicks: 120 }, view: { x: 0, y: 360, w: 640, h: 360 },
  designNotes: ["mesure A", "mesure B"], champFutur: { a: [1, 2, { b: "c" }] }, tags: ["perso"], difficulty: 3, declaredSolution: [],
});

test("le niveau exotique est bien accepté par le chargeur (sinon le test ne prouverait rien)", () => {
  assert.equal(S.checkLevel(exotic()).errors.join(" ; "), "");
  assert.equal(S.levelStatus(corridor()).state, S.STATUS.VALIDATED);
});

// ---------------------------------------------------------------- aller-retour

/** Une suite d'éditions, puis texte → relecture : identique, y compris au 1/16 px. */
function editRoundTrip(M) {
  let d = M.E.addRect(corridor(), "block", { x: 160, y: 560, w: 64, h: 32 }).doc;
  d = M.E.addRect(d, "spikes", { x: 600, y: 624, w: 64, h: 16 }).doc;
  const door = M.E.addRect(d, "door", { x: 900, y: 520, w: 20, h: 120 }); d = door.doc;
  const pl = M.E.addPlate(d, 500, 634); d = pl.doc;
  d = M.E.toggleLink(d, pl.ref.id, door.ref.id).doc;
  d = M.E.moveTo(d, { kind: "terrain", i: 1 }, 160.0625, 559.9375);         // pas de 1/16 px
  d = M.E.setProp(d, door.ref, "closeFrom", "BOTTOM");
  const text = M.IO.formatLevel(d), back = M.IO.parseLevelFile(text);
  return { d, back: back.doc, text, again: M.IO.formatLevel(back.doc) };
}

test("aller-retour édition → texte → relecture : identique (positions au 1/16 px comprises)", async () => {
  const r = editRoundTrip(real);
  assert.deepEqual(r.back, r.d);
  assert.equal(r.again, r.text);
  assert.deepEqual(r.back.terrain[1], { x: 160.0625, y: 559.9375, w: 64, h: 32 });
  assert.equal(S.checkLevel(r.back).errors.length, 0, "le niveau édité reste accepté par le chargeur");
  const m = await mutant("arrondi", "edit.js", "  b.x = x; b.y = y;\n  return n;", "  b.x = Math.round(x); b.y = y;\n  return n;");
  const rm = editRoundTrip(m);
  assert.notDeepEqual(rm.back.terrain[1], { x: 160.0625, y: 559.9375, w: 64, h: 32 }, "un déplacement arrondi serait vu");
});

test("niveau à stations / boucles / vue fixe : s'ouvre, se dessine, se réenregistre à l'identique ; une édition ne touche que l'élément édité", async () => {
  for (const M of [real]) {
    const doc = exotic(), text = M.IO.formatLevel(doc), opened = M.IO.parseLevelFile(text).doc;
    assert.equal(M.IO.formatLevel(opened), text, "réenregistré sans changement = même texte");
    const els = M.E.elementsOf(opened);
    for (const k of ["station", "checkpoint", "trigger"]) assert.ok(els.some((e) => e.ref.kind === k && e.editable), k + " dessinés et modifiables (étapes 4b, 4d)");
    assert.equal(M.E.isEditable(opened, { kind: "trap", id: "las1" }), true, "laser : modifiable (étape 4c)");
    assert.equal(M.E.isEditable(opened, { kind: "plate", id: "det1" }), true, "détecteur : modifiable (étape 4b)");
    assert.throws(() => M.E.removeRef(opened, { kind: "other", family: "stations", i: 0 }), E.EditError);
    assert.throws(() => M.E.setEntry(opened, 10, 10), /stations/);
    assert.throws(() => M.E.removeRef(opened, { kind: "trap", id: "las1" }), /seul piège du déclencheur/);
    // Édition d'un bloc : tout le reste est IDENTIQUE (champs inconnus, notes, liens, ordre des clés).
    const moved = M.E.moveTo(opened, { kind: "terrain", i: 1 }, 616, 500);
    const a = JSON.parse(M.IO.formatLevel(moved)), b = JSON.parse(text);
    assert.deepEqual(a.terrain[1], { x: 616, y: 500, w: 64, h: 32 });
    a.terrain[1] = b.terrain[1];
    assert.deepEqual(a, b);
    assert.deepEqual(Object.keys(moved), Object.keys(doc), "ordre des clés gardé");
    assert.equal(S.checkLevel(moved).errors.length, 0);
  }
  const m = await mutant("notes-perdues", "edit.js", "const clone = (o) => JSON.parse(JSON.stringify(o));", "const clone = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.designNotes; return c; };");
  const moved = m.E.moveTo(exotic(), { kind: "terrain", i: 1 }, 616, 500);
  assert.equal(moved.designNotes, undefined, "une édition qui perdrait les notes serait vue");
});

// ---------------------------------------------------------------- badges

function twoDoors(M) {
  let d = corridor();
  const d1 = M.E.addRect(d, "door", { x: 700, y: 520, w: 20, h: 120 }); d = d1.doc;
  const d2 = M.E.addRect(d, "door", { x: 900, y: 520, w: 20, h: 120 }); d = d2.doc;
  const p1 = M.E.addPlate(d, 500, 634); d = p1.doc;
  const p2 = M.E.addPlate(d, 600, 634); d = p2.doc;
  d = M.E.toggleLink(d, p1.ref.id, d2.ref.id).doc;                   // le 1er bouton commande la 2e porte
  d = M.E.toggleLink(d, p2.ref.id, d1.ref.id).doc;
  d = M.E.toggleLink(d, p2.ref.id, d2.ref.id).doc;                   // le 2e bouton commande les deux
  return { d, d1: d1.ref.id, d2: d2.ref.id, p1: p1.ref.id, p2: p2.ref.id };
}

test("badges : la MÊME lettre sur le bouton et le piège liés ; A, B… dans l'ordre des pièges ; retirer le lien retire le badge", async () => {
  const { d, d1, d2, p1, p2 } = twoDoors(real);
  const b = E.linkBadges(d);
  assert.deepEqual(b.traps, { [d1]: "A", [d2]: "B" });
  assert.deepEqual(b.plates, { [p1]: ["B"], [p2]: ["A", "B"] });
  for (const [pl, letters] of Object.entries(b.plates)) for (const L of letters) assert.ok(Object.values(b.traps).includes(L), `badge ${L} du bouton ${pl} présent sur un piège`);
  const un = E.toggleLink(d, p1, d2);
  assert.equal(un.linked, false);
  assert.deepEqual(E.linkBadges(un.doc).plates[p1], undefined);
  const gone = E.removeRef(d, { kind: "trap", id: d1 });
  assert.deepEqual(E.linkBadges(gone).traps, { [d2]: "A" }, "porte supprimée : ses liens aussi, lettres recalculées");
  assert.deepEqual(gone.plates.find((p) => p.id === p2).links, [{ id: d2, mode: "HOLD" }]);
  assert.deepEqual(["A", "Z", "A2", "Z2", "A3"], [0, 25, 26, 51, 52].map(E.badgeLetter));
  const m = await mutant("badges", "edit.js", "const ls = linksOf(p).map((l) => traps[l.id]).filter(Boolean).concat(", "const ls = linksOf(p).map((l, j) => badgeLetter(j)).concat(");
  const mb = m.E.linkBadges(twoDoors(m).d);
  assert.notDeepEqual(mb.plates[twoDoors(m).p1], ["B"], "des badges incohérents seraient vus");
});

test("liens : seulement vers un piège commandable ; modes ; l'ancien format trapIds est lu comme MAINTENU", () => {
  let d = E.addPlate(corridor(), 500, 634).doc;
  d = E.addRect(d, "door", { x: 900, y: 520, w: 20, h: 120 }).doc;
  d = E.toggleLink(d, "bouton1", "porte1").doc;
  d = E.setLinkMode(d, "bouton1", "porte1", "TOGGLE");
  assert.deepEqual(d.plates[0].links, [{ id: "porte1", mode: "TOGGLE" }]);
  assert.throws(() => E.setLinkMode(d, "bouton1", "porte1", "FOU"), E.EditError);
  const old = { ...d, plates: [{ id: "bouton1", rect: { x: 500, y: 634, w: 30, h: 6 }, trapIds: ["porte1"] }] };
  assert.deepEqual(E.linkBadges(old).plates, { bouton1: ["A"] });
  assert.deepEqual(E.toggleLink(old, "bouton1", "porte1").doc.plates[0].links, []);
  const crumble = { ...d, traps: [...d.traps, { id: "cr1", type: "CRUMBLE", rect: { x: 1, y: 1, w: 10, h: 10 }, params: {} }] };
  assert.throws(() => E.toggleLink(crumble, "bouton1", "cr1"), /ne peut pas commander/);
});

// ---------------------------------------------------------------- enregistrement et état

test("un niveau invalide n'est JAMAIS enregistré (saveCheck refuse) ; un niveau valide est rejoué à l'enregistrement", async () => {
  const bad = S.saveCheck(emptyLevel("perso-vide-01"));
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length > 0);
  const half = E.setExit(emptyLevel("perso-vide-01"), 300, 560);   // sortie sans départ : encore invalide
  assert.equal(S.saveCheck(half).ok, false);
  const good = S.saveCheck(corridor());
  assert.deepEqual([good.ok, good.state, good.warning], [true, S.STATUS.VALIDATED, ""]);
  const noSol = S.saveCheck({ ...corridor(), declaredSolution: [] });
  assert.deepEqual([noSol.ok, noSol.state], [true, S.STATUS.UNVALIDATED]);
  assert.match(noSol.warning, /sans solution/);
  const m = await mutant("invalide-enregistre", "status.js", "  if (v.state === STATUS.INVALID) return { ok: false, errors: v.errors };\n", "");
  assert.equal(m.S.saveCheck(emptyLevel("perso-vide-01")).ok, true, "sans la garde, un niveau invalide passerait");
});

test("état : une modification qui casse la solution = « à revérifier » (solution GARDÉE) ; l'annuler redonne « validé » ; l'enregistrement rejoue", async () => {
  const d = corridor(), key = S.verify(d).verifiedKey;
  assert.ok(key);
  assert.equal(S.displayStatus(d, key).state, S.STATUS.VALIDATED);
  const h = E.createHistory(d);
  h.apply(E.moveTo(h.doc, { kind: "exit" }, 1100, 560));                 // sortie trop loin : la solution ne gagne plus
  assert.equal(S.displayStatus(h.doc, key).state, S.STATUS.RECHECK);
  assert.deepEqual(h.doc.declaredSolution, d.declaredSolution, "jamais effacée en silence");
  assert.equal(S.saveCheck(h.doc).state, S.STATUS.RECHECK, "rejouée à l'enregistrement : ne gagne plus");
  h.undo();
  assert.equal(S.displayStatus(h.doc, key).state, S.STATUS.VALIDATED);
  // Modification qui ne casse pas la solution : « à revérifier » tant qu'on n'a pas rejoué ; l'enregistrement la revalide.
  h.apply(E.addRect(h.doc, "block", { x: 800, y: 100, w: 32, h: 32 }).doc);
  assert.equal(S.displayStatus(h.doc, key).state, S.STATUS.RECHECK);
  const c = S.saveCheck(h.doc);
  assert.equal(c.state, S.STATUS.VALIDATED);
  assert.equal(S.displayStatus(h.doc, c.verifiedKey).state, S.STATUS.VALIDATED);
  // Le nom ne change pas la partie.
  assert.equal(S.displayStatus(E.setName(d, "Autre nom"), key).state, S.STATUS.VALIDATED);
  const m = await mutant("cle-ignoree", "status.js", "if (verifiedKey && verifiedKey === gameplayKey(doc)) return", "if (verifiedKey) return");
  const mkey = m.S.verify(d).verifiedKey;
  assert.equal(m.S.displayStatus(E.moveTo(d, { kind: "exit" }, 1100, 560), mkey).state, m.S.STATUS.VALIDATED, "un état qui ne verrait pas la modification serait vu");
});

test("déclarer une solution : setSolution la remplace, le niveau devient validé ; une partie perdue n'est pas une solution", () => {
  const d = { ...corridor(), declaredSolution: [] };
  const won = E.setSolution(d, [[INPUT.RIGHT, 240]]);
  assert.equal(S.verify(won).state, S.STATUS.VALIDATED);
  const lost = E.setSolution(d, [[INPUT.LEFT, 60]]);
  assert.equal(S.verify(lost).state, S.STATUS.RECHECK);
  assert.deepEqual(d.declaredSolution, [], "l'ancien niveau n'est pas modifié");
});

// ---------------------------------------------------------------- outils

test("outils : porte verticale ou trappe selon la forme ; pointes sous un bloc = vers le bas ; propriétés par défaut = champ absent", () => {
  let d = E.addRect(corridor(), "door", { x: 900, y: 520, w: 20, h: 120 }).doc;
  assert.equal(d.traps[0].params.orient, "V");
  d = E.addRect(d, "door", { x: 600, y: 400, w: 120, h: 16 }).doc;
  assert.equal(d.traps[1].params.orient, "H");
  d = E.setProp(d, { kind: "trap", id: "porte1" }, "closeFrom", "BOTTOM");
  assert.equal(d.traps[0].params.closeFrom, "BOTTOM");
  d = E.setProp(d, { kind: "trap", id: "porte1" }, "orient", "H");
  assert.equal(d.traps[0].params.closeFrom, undefined, "closeFrom retiré d'une trappe (le chargeur le refuserait)");
  assert.throws(() => E.setProp(d, { kind: "trap", id: "porte1" }, "closeFrom", "TOP"), E.EditError);
  d = E.setProp(d, { kind: "trap", id: "porte1" }, "side", "RIGHT");
  d = E.setProp(d, { kind: "trap", id: "porte1" }, "orient", "V");
  assert.equal(d.traps[0].params.side, undefined);
  d = E.setProp(d, { kind: "trap", id: "porte1" }, "startOn", true);
  assert.equal(d.traps[0].params.startOn, true);
  assert.equal(E.setProp(d, { kind: "trap", id: "porte1" }, "startOn", false).traps[0].params.startOn, undefined);
  assert.equal(S.checkLevel(d).errors.length, 0);
  const s = E.addRect({ ...corridor(), terrain: [...corridor().terrain, { x: 600, y: 300, w: 128, h: 32 }] }, "spikes", { x: 600, y: 332, w: 64, h: 16 }).doc;
  assert.equal(s.traps[0].params.facing, "DOWN");
  assert.deepEqual(E.addRect(corridor(), "spikes", { x: 600, y: 624, w: 64, h: 16 }).doc.traps[0].params, {});
  assert.throws(() => E.addRect(corridor(), "block", { x: 0, y: 0, w: 0, h: 10 }), E.EditError);
});

test("outils : poser au clic = BAS aimanté (posé sur la ligne de grille) ; déplacer garde l'appui ; poignées", () => {
  assert.deepEqual(E.placeOnGrid(E.PLATE_SIZE, 400, 637, 16), { x: 384, y: 634 });           // pas enfoncé dans un sol à y = 640
  assert.deepEqual(E.placeOnGrid(E.ROBOT_SIZE, 100, 620, 16), { x: 96, y: 600 });
  const d = corridor();
  assert.deepEqual(E.snapPosition(d, { kind: "entry" }, 101, 597, 16), { x: 96, y: 600 });
  assert.deepEqual(E.snapPosition(d, { kind: "terrain", i: 0 }, 5, 645, 16), { x: 0, y: 640 });
  const ceil = E.setProp(d, { kind: "exit" }, "facing", "DOWN");
  assert.deepEqual(E.snapPosition(ceil, { kind: "exit" }, 380, 98, 16), { x: 384, y: 96 }, "au plafond : le HAUT s'aimante");
  const r = { x: 100, y: 100, w: 64, h: 32 };
  assert.deepEqual(E.resizeRect(r, "se", 200, 160, 16), { x: 100, y: 100, w: 100, h: 60 });
  assert.deepEqual(E.resizeRect(r, "w", 120, 999, 16), { x: 120, y: 100, w: 44, h: 32 });
  assert.deepEqual(E.resizeRect(r, "n", 0, 500, 16), { x: 100, y: 116, w: 64, h: 16 }, "bord tiré au-delà du bord opposé : taille minimale");
  assert.equal(E.snapTo(10.04, 1 / 16), 10.0625);
  assert.equal(E.snapTo(10.03, 1 / 16), 10);
});

test("historique : 100 pas d'annulation, rétablir, une nouvelle édition efface le futur", () => {
  let d = corridor();
  const h = E.createHistory(d);
  for (let k = 0; k < 120; k++) { d = E.moveTo(h.doc, { kind: "terrain", i: 0 }, 0, 640 + ((k % 2) + 1)); h.apply(d); }
  let n = 0; while (h.undo()) n++;
  assert.equal(n, 100);
  assert.ok(h.redo());
  h.apply(E.setName(h.doc, "X"));
  assert.equal(h.canRedo(), false);
  assert.equal(h.apply(h.doc), false, "un état identique n'ajoute pas de pas");
});

test("supprimer / dupliquer : départ et sortie uniques ; piège commandé par un déclencheur protégé ; bouton dupliqué garde ses liens", () => {
  let d = E.addRect(corridor(), "door", { x: 900, y: 520, w: 20, h: 120 }).doc;
  d = E.toggleLink(E.addPlate(d, 500, 634).doc, "bouton1", "porte1").doc;
  const dup = E.duplicateRef(d, { kind: "plate", id: "bouton1" }, 16, 0);
  assert.equal(dup.ref.id, "bouton2");
  assert.deepEqual(dup.doc.plates[1].links, d.plates[0].links);
  assert.throws(() => E.duplicateRef(d, { kind: "entry" }, 16, 0), E.EditError);
  const noEntry = E.removeRef(d, { kind: "entry" });
  assert.equal(noEntry.entry, undefined);
  assert.equal(S.saveCheck(noEntry).ok, false, "sans départ : invalide, donc jamais enregistré");
  const trig = { ...d, triggers: [{ id: "t1", rect: { x: 0, y: 0, w: 10, h: 10 }, trapIds: ["porte1"] }] };
  assert.throws(() => E.removeRef(trig, { kind: "trap", id: "porte1" }), /déclencheur/);
});
