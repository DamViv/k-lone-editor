// RÉGLAGES ET CONTRÔLES DE L'ÉDITEUR (src/editor/core/settings.js, checks.js ; étapes 4a, 4b, 4c, 4e et 6, 21/12/2026) :
// petits niveaux construits en mémoire, aucun niveau du dépôt ouvert ni joué. Pour chaque option : la valeur produite est
// acceptée par le chargeur, les bornes sont refusées ; une seule édition ne change que son champ ; chaque contrôle a son
// niveau qui le déclenche et sa version corrigée qui ne le déclenche plus ; un défaut réintroduit par règle nouvelle.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as ST from "../src/editor/core/settings.js";
import * as CK from "../src/editor/core/checks.js";
import * as E from "../src/editor/core/edit.js";
import { checkLevel } from "../src/editor/core/status.js";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-settings-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
/** Copie du cœur avec UN défaut dans un fichier de src/editor/core ; renvoie settings.js et checks.js de la copie. */
async function mutant(name, file, from, to) {
  const root = path.join(TMP, name, "src");
  fs.cpSync(path.join(SRC, "core"), path.join(root, "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  fs.cpSync(path.join(SRC, "editor", "core"), path.join(root, "editor", "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  const f = path.join(root, "editor", "core", file), src = fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  assert.equal(src.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple dans ${file}`);
  fs.writeFileSync(f, src.replace(from, to));
  const u = (x) => pathToFileURL(path.join(root, "editor", "core", x)).href;
  const [s, c] = await Promise.all([import(u("settings.js")), import(u("checks.js"))]);
  return { ST: s, CK: c };
}

const ok = (d, why) => assert.deepEqual(checkLevel(d).errors, [], why);
const FLOOR = { x: 0, y: 640, w: 1280, h: 80 }, CEIL = { x: 0, y: 0, w: 1280, h: 40 };
/** Salle complète : sol et plafond, départ, sortie, un exemplaire de chaque objet réglable. */
const room = (extra = {}) => ({
  id: "perso-salle-01", name: "Salle", version: 1, width: 1280, seed: 1,
  entry: { x: 96, y: 600 }, exit: { x: 1180, y: 560, w: 40, h: 80 }, terrain: [{ ...FLOOR }, { ...CEIL }],
  traps: [
    { id: "laser1", type: "LASER", rect: { x: 500, y: 40, w: 10, h: 200 }, params: {} },
    { id: "friable1", type: "CRUMBLE", rect: { x: 600, y: 624, w: 64, h: 16 }, params: {} },
    { id: "porte1", type: "DOOR", rect: { x: 800, y: 520, w: 20, h: 120 }, params: { orient: "V" } },
    { id: "portail1", type: "PORTAL", rect: { x: 300, y: 560, w: 40, h: 80 }, params: { pair: "portail2" } },
    { id: "portail2", type: "PORTAL", rect: { x: 400, y: 560, w: 40, h: 80 }, params: {} },
    { id: "inverseur1", type: "INVERTER", rect: { x: 700, y: 632, w: 44, h: 8 }, params: { dir: "UP" } },
  ],
  plates: [{ id: "bouton1", rect: { x: 200, y: 634, w: 30, h: 6 }, links: [{ id: "porte1", mode: "HOLD" }] }, { id: "bouton2", rect: { x: 250, y: 634, w: 30, h: 6 }, links: [{ id: "porte1", mode: "HOLD" }] }],
  triggers: [{ id: "declencheur1", rect: { x: 900, y: 560, w: 40, h: 80 }, trapIds: ["friable1"] }],
  purgeZones: [{ id: "purge1", rect: { x: 1000, y: 560, w: 80, h: 80 } }],
  cleaners: [{ id: "gardien1", behavior: "WARDEN", home: { x: 1000, y: 400 } }, { id: "nettoyeur1", behavior: "JANITOR", home: { x: 900, y: 300 } }],
  checkpoints: [], gravityEvents: [], declaredSolution: [], ...extra,
});
/** Même salle à stations (deux stations au sol), pour l'inverseur local et le fil. */
const stRoom = () => { const d = room(); delete d.entry; d.traps = d.traps.filter((t) => t.type !== "PORTAL"); d.stations = [{ id: "s1", x: 96, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "s2", x: 160, y: 600, bodies: ["RUNNER"] }]; d.budget = { total: 2 }; d.cleaners = []; return d; };

/** Copie de `d` où l'élément `id` de la famille a son rectangle modifié (et ses réglages remplacés si `params`). */
const up = (d, fam, id, r, params) => { const e = d[fam].find((x) => x.id === id); Object.assign(e.rect, r); if (params) e.params = params; return d; };
const T = (id) => ({ kind: "trap", id }), P = (id) => ({ kind: "plate", id }), C = (id) => ({ kind: "cleaner", id });
/** [niveau, élément, clé, valeur permise, valeurs refusées] */
const CASES = [
  [room, T("laser1"), "laser.emitter", "BOTTOM", ["DIAG"]],
  [room, T("laser1"), "laser.always", true, ["oui"]],
  [room, T("laser1"), "laser.warnTicks", 10, ["x"]],
  [room, T("laser1"), "laser.durationTicks", 60, ["x"]],
  [room, T("laser1"), "laser.pulse", { period: 90, on: 30 }, [{ period: 30, on: 30 }, { period: 60, on: 0 }]],
  [room, T("friable1"), "crumble.delayTicks", 30, ["x"]],
  [room, T("portail1"), "portal.oneWay", true, [1]],
  [() => up(room(), "traps", "portail1", { y: 40 }), T("portail1"), "portal.facing", "DOWN", ["LEFT"]],
  [() => up(room(), "traps", "inverseur1", { y: 40 }, {}), T("inverseur1"), "inverter.dir", "DOWN", ["LEFT"]],
  [stRoom, T("inverseur1"), "inverter.scope", "LOCAL", ["HALF"]],
  [room, T("porte1"), "power.threshold", "ALL", [0, 9, 1.5]],
  [room, T("porte1"), "power.tempo", 2, [0, 61]],
  [room, T("porte1"), "power.tempoShift", true, [1]],
  [room, T("porte1"), "power.startOn", true, ["oui"]],
  [room, T("laser1"), "trap.hidden", true, [1]],
  [room, T("friable1"), "trap.ghost", true, [1]],
  [room, P("bouton1"), "plate.kind", "SWITCH", ["LEVIER"]],
  [room, P("bouton1"), "plate.minMass", 2, ["x"]],
  [() => up(room(), "plates", "bouton1", { y: 40 }), P("bouton1"), "plate.facing", "DOWN", ["LEFT"]],
  [room, P("bouton1"), "plate.hidden", true, [1]],
  [room, P("bouton1"), "plate.ghost", true, [1]],
  [room, { kind: "purge", id: "purge1" }, "purgeZone.dissolveDelayTicks", 30, ["x"]],
  [room, C("gardien1"), "cleaner.speed", 2, ["x"]],
  [room, C("gardien1"), "cleaner.detectionRadius", 200, ["x"]],
  [room, C("gardien1"), "cleaner.cleanDurationTicks", 90, ["x"]],
  [room, C("gardien1"), "cleaner.targetPriority", "PLAYER_FIRST", ["TOUT"]],
  [room, C("nettoyeur1"), "cleaner.targetPriority", "CARCASS_FIRST", ["PLAYER_FIRST"]],
  [room, C("gardien1"), "cleaner.spawnSafeRadius", 150, ["x"]],
  [room, C("gardien1"), "cleaner.moveAxis", "X", ["Y"]],
  [room, C("gardien1"), "cleaner.firesTriggers", true, [1]],
];

test("salles de départ acceptées par le chargeur", () => { ok(room(), "salle"); ok(stRoom(), "salle à stations"); });

for (const [mk, ref, key, good, bads] of CASES) {
  test(`option ${key} : ${JSON.stringify(good)} accepté par le chargeur, seul ce champ change ; bornes refusées`, () => {
    const d = mk(), n = ST.setOption(d, ref, key, good);
    ok(n, key);
    assert.notEqual(n, d, "une nouvelle version");
    const fam = { trap: "traps", plate: "plates", purge: "purgeZones", cleaner: "cleaners" }[ref.kind];
    const a = structuredClone(n), b = structuredClone(d);
    a[fam] = a[fam].filter((e) => e.id !== ref.id); b[fam] = b[fam].filter((e) => e.id !== ref.id);
    assert.deepEqual(a, b, "aucun autre élément ni champ du niveau ne change");
    for (const bad of bads) assert.throws(() => ST.setOption(d, ref, key, bad), E.EditError, `${key} = ${JSON.stringify(bad)} refusé`);
    assert.deepEqual(ST.setOption(n, ref, key, null), d, "null : retour au défaut (champ retiré)");
  });
}

test("option réservée à un autre type ou à une opération dédiée : refusée avec sa raison", () => {
  assert.throws(() => ST.setOption(room(), T("porte1"), "laser.emitter", "TOP"), /ne concerne pas ce piège/);
  assert.throws(() => ST.setOption(room(), C("gardien1"), "cleaner.activation", "TIMER"), /propre opération/);
  assert.throws(() => ST.setOption(room(), null, "width", 3000), /propre opération/);
  assert.throws(() => ST.setOption(room(), T("inverseur1"), "inverter.scope", "LOCAL"), /plusieurs robots/, "règle grisée, raison donnée");
});

test("4a : largeur (≥ 1280, rétrécir refusé si un objet dépasse), vue fixe (bas collé à 720), graine entière", () => {
  const d = room();
  ok(ST.setWidth(d, 2560));
  assert.throws(() => ST.setWidth(d, 1000), /1280/);
  const wide = ST.setWidth(d, 2560), far = E.moveTo(wide, { kind: "exit" }, 2400, 560);
  assert.throws(() => ST.setWidth(far, 1280), /dépasserait/);
  const v = ST.setView(d, { x: 100, y: 50, w: 640, h: 360 });
  assert.deepEqual(v.view, { x: 100, y: 360, w: 640, h: 360 }, "bas collé à 720");
  ok(v);
  assert.throws(() => ST.setView(d, { x: 0, y: 0, w: 100, h: 50 }), /160/);
  assert.equal(ST.setView(v, null).view, undefined);
  ok(ST.setSeed(d, 42)); assert.throws(() => ST.setSeed(d, 1.5), /entier/);
});

test("4b : prérequis (une fois / maintenus), refus de soi-même, d'un inconnu et des boucles", () => {
  const d = room(), r = ST.setRequires(d, "bouton2", ["bouton1"], "HELD");
  ok(r); assert.deepEqual(r.plates[1].requires, { ids: ["bouton1"], mode: "HELD" });
  assert.deepEqual(ST.setRequires(d, "bouton2", ["bouton1"]).plates[1].requires, { ids: ["bouton1"] }, "ONCE = défaut, non écrit");
  assert.throws(() => ST.setRequires(d, "bouton1", ["bouton1"]), /propre prérequis/);
  assert.throws(() => ST.setRequires(d, "bouton1", ["inconnu"]), /introuvable/);
  assert.throws(() => ST.setRequires(r, "bouton1", ["bouton2"]), /Boucle/);
  assert.equal(ST.setRequires(r, "bouton2", null).plates[1].requires, undefined);
});

test("4b : déclencheur relié et délié (jamais vide), nouveaux pièges et nettoyeurs posés acceptés par le chargeur", () => {
  let d = room();
  d = E.toggleTriggerLink(d, "declencheur1", "laser1").doc;
  assert.deepEqual(d.triggers[0].trapIds, ["friable1", "laser1"]);
  const bd = E.linkBadges(d);
  assert.deepEqual(bd.triggers.declencheur1, [bd.traps.friable1, bd.traps.laser1], "badges : la lettre du piège est reprise sur le déclencheur");
  ok(d);
  d = E.toggleTriggerLink(d, "declencheur1", "friable1").doc;
  assert.throws(() => E.toggleTriggerLink(d, "declencheur1", "laser1"), /au moins un piège/);
  assert.throws(() => E.removeRef(d, T("laser1")), /seul piège du déclencheur/);
  let n = E.addRect(room(), "portal", { x: 600, y: 400, w: 40, h: 80 }).doc;
  assert.ok(checkLevel(n).errors.length, "un portail seul est refusé (sans partenaire)…");
  n = E.addRect(n, "portal", { x: 1000, y: 200, w: 40, h: 80 }).doc;
  ok(n, "… le second posé s'y relie");
  ok(E.addRect(room(), "inverter", { x: 1100, y: 632, w: 44, h: 8 }).doc, "inverseur posé au sol : ↑");
  assert.equal(E.addRect(room(), "inverter", { x: 1100, y: 40, w: 44, h: 8 }).doc.traps.at(-1).params.dir, "DOWN", "sous le plafond : ↓");
  for (const k of ["crumble", "laser", "gravityFlip", "purge"]) ok(E.addRect(room(), k, { x: 600, y: 300, ...E.DEFAULT_SIZE[k] }).doc, k);
  ok(E.addCleaner(room(), "JANITOR", 700, 200).doc, "nettoyeur loin du départ");
});

test("4c : activation d'un nettoyeur (au temps, par déclencheur existant, toujours)", () => {
  const d = room();
  const t = ST.setActivation(d, "gardien1", { type: "TIMER", atTick: 120 });
  ok(t); assert.deepEqual(t.cleaners[0].activation, { type: "TIMER", atTick: 120 });
  ok(ST.setActivation(d, "gardien1", { type: "TRIGGER", triggerId: "declencheur1" }));
  assert.throws(() => ST.setActivation(d, "gardien1", { type: "TRIGGER", triggerId: "aucun" }), /déclencheur existant/);
  assert.throws(() => ST.setActivation(d, "gardien1", { type: "TIMER", atTick: -1 }), /ticks/);
  assert.equal(ST.setActivation(t, "gardien1", { type: "ALWAYS" }).cleaners[0].activation, undefined);
  assert.throws(() => E.removeRef(ST.setActivation(d, "gardien1", { type: "TRIGGER", triggerId: "declencheur1" }), { kind: "trigger", id: "declencheur1" }), /s'active par ce déclencheur/);
});

test("4e : boucles, fil du niveau et par station, gravité par station, difficulté, étiquettes, notes", () => {
  const s = stRoom();
  ok(ST.setLoops(s, 300)); assert.throws(() => ST.setLoops(s, 29), /30/); assert.throws(() => ST.setLoops(room(), 300), /portails/, "salle à portails : refusé (un seul robot ne l'est plus)");
  const t = ST.setTether(s, 400); ok(t); assert.throws(() => ST.setTether(s, 39), /40/);
  ok(ST.setStationTether(t, "s2", null), "station sans fil");
  ok(ST.setStationTether(s, "s2", 200), "fil propre sans fil du niveau");
  assert.throws(() => ST.setStationTether(s, "s2", 2001), /2000/);
  assert.equal(ST.setTether(ST.setStationTether(t, "s2", null), null).stations[1].tether, undefined, "fil du niveau retiré : « pas de fil » redevient le défaut");
  const c = structuredClone(s); c.terrain.push({ x: 0, y: 0, w: 1280, h: 40 });
  const g = ST.setStationGravity(c, "s2", -1); ok(g, "station au plafond (gravité par station)");
  assert.throws(() => ST.setStationGravity(t, "s2", -1), /pas encore avec le fil/);
  assert.throws(() => ST.setTether(g, 400), /stations au sol et au plafond/);
  ok(ST.setDifficulty(s, 5)); assert.throws(() => ST.setDifficulty(s, 6), /1 à 5/);
  assert.deepEqual(ST.setTags(s, [" fil ", "fil", "essai"]).tags, ["fil", "essai"]);
  assert.throws(() => ST.setTags(s, ["a", "b", "c", "d", "e", "f", "g", "h", "i"]), /8/);
  const notes = ST.setDesignNotes(s, ["mesure A", "", "mesure B"]);
  assert.deepEqual(notes.designNotes, ["mesure A", "mesure B"]); ok(notes);
  assert.equal(ST.setDesignNotes({ ...s, designNotes: "une" }, ["autre"]).designNotes, "autre", "une note en texte reste un texte");
  assert.equal(ST.setDesignNotes(notes, []).designNotes, undefined);
});

// ------------------------------------------------------------------ contrôles de design (étape 6)
const ids = (d, o) => CK.designChecks(d, o).map((a) => a.id);
const plain = () => ({ id: "perso-c-01", name: "C", version: 1, width: 1280, entry: { x: 96, y: 600 }, exit: { x: 1180, y: 560, w: 40, h: 80 }, terrain: [{ ...FLOOR }], traps: [], plates: [] });
const ALERTS = [
  ["density", () => ({ ...plain(), width: 4000, terrain: [{ x: 0, y: 640, w: 4000, h: 80 }], exit: { x: 3900, y: 560, w: 40, h: 80 } }),
    (d) => ({ ...d, traps: [{ id: "p1", type: "SPIKES", rect: { x: 1300, y: 624, w: 64, h: 16 } }, { id: "p2", type: "SPIKES", rect: { x: 2500, y: 624, w: 64, h: 16 } }, { id: "p3", type: "SPIKES", rect: { x: 3000, y: 624, w: 64, h: 16 } }] })],
  ["station-wall", () => { const d = plain(); delete d.entry; d.stations = [{ id: "s1", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }]; d.budget = { total: 1 }; d.terrain.push({ x: 140, y: 400, w: 20, h: 240 }); return d; },
    (d) => ({ ...d, terrain: [d.terrain[0], { x: 300, y: 400, w: 20, h: 240 }] })],
  ["orphan-plate", () => ({ ...plain(), plates: [{ id: "b1", rect: { x: 300, y: 634, w: 30, h: 6 }, links: [] }] }),
    (d) => ({ ...d, traps: [{ id: "d1", type: "DOOR", rect: { x: 600, y: 520, w: 20, h: 120 } }], plates: [{ ...d.plates[0], links: [{ id: "d1", mode: "HOLD" }] }] })],
  ["door-alone", () => ({ ...plain(), traps: [{ id: "d1", type: "DOOR", rect: { x: 600, y: 520, w: 20, h: 120 } }] }),
    (d) => ({ ...d, plates: [{ id: "b1", rect: { x: 300, y: 634, w: 30, h: 6 }, links: [{ id: "d1", mode: "HOLD" }] }] })],
  ["out-of-view", () => ({ ...plain(), view: { x: 0, y: 360, w: 640, h: 360 }, exit: { x: 500, y: 560, w: 40, h: 80 }, traps: [{ id: "p1", type: "SPIKES", rect: { x: 900, y: 624, w: 64, h: 16 } }] }),
    (d) => ({ ...d, traps: [{ id: "p1", type: "SPIKES", rect: { x: 300, y: 624, w: 64, h: 16 } }] })],
  ["overlap", () => ({ ...plain(), traps: [{ id: "p1", type: "SPIKES", rect: { x: 300, y: 624, w: 64, h: 16 } }], plates: [{ id: "b1", rect: { x: 320, y: 634, w: 30, h: 6 }, links: [] }] }),
    (d) => ({ ...d, plates: [{ ...d.plates[0], rect: { x: 500, y: 634, w: 30, h: 6 } }] })],
  ["in-block", () => ({ ...plain(), traps: [{ id: "p1", type: "SPIKES", rect: { x: 300, y: 630, w: 64, h: 16 } }] }),
    (d) => ({ ...d, traps: [{ id: "p1", type: "SPIKES", rect: { x: 300, y: 624, w: 64, h: 16 } }] })],
  ["minimap", () => ({ ...plain(), width: 6000, terrain: [{ x: 0, y: 640, w: 6000, h: 80 }] }), (d) => ({ ...d, width: 5120, terrain: [{ x: 0, y: 640, w: 5120, h: 80 }] })],
];
for (const [id, bad, fix] of ALERTS) {
  test(`contrôle ${id} : signalé sur le niveau en défaut, plus sur sa version corrigée`, () => {
    assert.ok(ids(bad()).includes(id), `${id} attendu : ${ids(bad()).join(", ")}`);
    assert.ok(!ids(fix(bad())).includes(id), `${id} disparu après correction : ${CK.designChecks(fix(bad())).map((a) => a.text).join(" | ")}`);
  });
}

test("contrôles : seuil de densité réglable ; une alerte désigne l'objet et sa zone ; jamais de refus (le niveau reste valide)", () => {
  const d = ALERTS[0][1]();
  assert.ok(!ids(d, { density: 4000 }).includes("density"), "seuil plus large : plus d'alerte");
  const a = CK.designChecks(ALERTS[3][1]()).find((x) => x.id === "door-alone");
  assert.deepEqual(a.ref, { kind: "trap", id: "d1" }); assert.ok(a.rect);
  ok(ALERTS[3][1](), "une porte seule reste un niveau valide");
});

// ------------------------------------------------------------------ défauts réintroduits
test("défaut réintroduit : un réglage qui oublie le domaine de la table est vu", async () => {
  const m = await mutant("sans-domaine", "settings.js", "    if (!st.ok) fail(st.reasons.join(\" \"));\n  }\n  const holder", "  }\n  const holder");
  assert.doesNotThrow(() => m.ST.setOption(room(), T("porte1"), "power.threshold", 9), "le défaut laisse passer 9");
  assert.throws(() => ST.setOption(room(), T("porte1"), "power.threshold", 9), E.EditError, "le vrai cœur le refuse");
});

test("défaut réintroduit : densité qui ne compte pas la fin du monde est vue", async () => {
  const m = await mutant("densite", "checks.js", "for (const [a, b] of [...spans, [W, W]])", "for (const [a, b] of spans)");
  const d = { ...plain(), width: 4000, terrain: [{ x: 0, y: 640, w: 4000, h: 80 }], exit: { x: 300, y: 560, w: 40, h: 80 } };
  assert.ok(ids(d).includes("density"), "le vrai contrôle voit les 3 600 px vides à droite");
  assert.ok(!m.CK.designChecks(d).some((a) => a.id === "density"), "le défaut ne les voit pas");
});
