// ROBOTS ET STATIONS DE L'ÉDITEUR (src/editor/core/robots.js et edit.js ; étape 4d, docs/ETUDE-EDITEUR.md §8).
// Pour chaque option, sur de petits niveaux construits en mémoire : la valeur produite est ACCEPTÉE par le chargeur, les bornes
// sont REFUSÉES, l'exclusion est GRISÉE avec sa raison ; le changement de mode n'écrit jamais les deux modes ensemble ;
// l'ouverture d'un niveau à stations ne change aucun champ non touché. Des DÉFAUTS réintroduits (copie du cœur) prouvent que
// ces tests les voient. Aucun niveau du dépôt n'est ouvert ni joué.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildLevel } from "../src/core/loader.js";
import * as Rb from "../src/editor/core/robots.js";
import * as E from "../src/editor/core/edit.js";
import * as R from "../src/editor/core/rules.js";
import * as IO from "../src/editor/core/io.js";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-robots-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** Copie de src/core + src/editor/core avec UN défaut dans `file` ; renvoie robots.js, edit.js et rules.js de la copie. */
async function mutant(name, file, from, to) {
  const root = path.join(TMP, name, "src");
  fs.cpSync(path.join(SRC, "core"), path.join(root, "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  fs.cpSync(path.join(SRC, "editor", "core"), path.join(root, "editor", "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  const f = path.join(root, "editor", "core", file), src = fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  assert.equal(src.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple dans ${file}`);
  fs.writeFileSync(f, src.replace(from, to));
  const u = (x) => pathToFileURL(path.join(root, "editor", "core", x)).href;
  const [rb, edit, rules] = await Promise.all([import(u("robots.js")), import(u("edit.js")), import(u("rules.js"))]);
  return { Rb: rb, E: edit, R: rules };
}
const real = { Rb, E, R };

/** Le chargeur accepte-t-il ce niveau ? */
function loads(doc) {
  try { buildLevel(doc, { allowEmptyPlates: true }); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
}
const ok = (doc, what) => { const r = loads(doc); assert.ok(r.ok, `${what} : le chargeur refuse : ${r.error}`); };
const refused = (fn, what) => assert.throws(fn, (e) => e instanceof Error && e.message.length > 0, what);

const FLOOR = { x: 0, y: 640, w: 1280, h: 80 }, EXIT = { x: 1100, y: 560, w: 40, h: 80 };
/** Départ unique : un sol, une sortie. */
const single = (extra = {}) => ({ id: "perso-r-01", name: "R", version: 1, width: 1280, seed: 1, entry: { x: 100, y: 600 }, exit: { ...EXIT }, terrain: [{ ...FLOOR }], traps: [], plates: [], checkpoints: [], cleaners: [], declaredSolution: [], ...extra });
/** Niveau à stations : s1 (COUREUR pré-imprimé), s2 (COUREUR + BLINDÉ), un point de contrôle, une réserve. */
const twoStations = () => {
  const d = single({ checkpoints: [{ id: "cp1", rect: { x: 600, y: 560, w: 40, h: 80 }, spawn: { x: 608, y: 600 } }] });
  delete d.entry;
  d.stations = [{ id: "s1", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "s2", x: 260, y: 600, bodies: ["RUNNER", "SHIELD"] }];
  d.budget = { total: 4, per: { SHIELD: 1 } };
  return d;
};
const SINGLE_KEYS = ["entry", "roster", "startChassis", "team", "squad"], STATION_KEYS = ["stations", "budget"];
const bothModes = (d) => SINGLE_KEYS.some((k) => d[k] !== undefined) && STATION_KEYS.some((k) => d[k] !== undefined);

// ------------------------------------------------------------------ 1. mode de départ
async function modeSwitch(M) {
  const d0 = single({ roster: ["RUNNER", "SHIELD"], startChassis: "SHIELD", squad: [{ chassis: "RUNNER", x: 300, y: 600 }] });
  ok(d0, "départ unique de base");
  const a = M.Rb.switchStartMode(d0, "STATIONS");
  assert.ok(!bothModes(a.doc), "vers stations : les deux modes sont écrits ensemble");
  assert.deepEqual(a.removed.length, 4, "vers stations : la confirmation doit dire ce qui est retiré (départ, corps, corps de départ, veille)");
  assert.equal(a.doc.stations[0].pre, "SHIELD");
  ok(a.doc, "après passage aux stations");
  const b = M.Rb.switchStartMode(a.doc, "SINGLE");
  assert.ok(!bothModes(b.doc), "vers départ unique : les deux modes sont écrits ensemble");
  assert.ok(b.removed.length >= 2, "vers départ unique : stations et réserve annoncées");
  ok(b.doc, "après retour au départ unique");
}
test("mode de départ : un seul mode écrit, ce qui est retiré est annoncé, le chargeur accepte", () => modeSwitch(real));
test("mode de départ : défaut réintroduit (robots en veille gardés) vu", async () => {
  const M = await mutant("garde-veille", "robots.js", `for (const k of ["entry", "roster", "startChassis", "team", "squad"]) delete n[k];`, `for (const k of ["entry", "roster", "startChassis", "team"]) delete n[k];`);
  await assert.rejects(modeSwitch(M));
});

// ------------------------------------------------------------------ 2. stations
function stations(M) {
  let d = M.Rb.switchStartMode(single(), "STATIONS").doc;
  for (let i = 0; i < 3; i++) d = M.Rb.addStation(d, 300 + i * 100, 600).doc;
  ok(d, "4 stations");
  const full = M.R.toolState(d, "station");
  assert.ok(!full.ok && full.reasons.some((r) => /4 stations/.test(r)), "5e station : grisée avec la raison");
  refused(() => M.Rb.addStation(d, 800, 600), "5e station refusée");
  assert.ok(!M.R.toolState(single(), "station").ok, "station dans un départ unique : grisée");
  // corps : 1 à 4 distincts
  for (const c of ["SHIELD", "VACUUM", "ATTRACTOR"]) d = M.Rb.setStationBody(d, "s2", c, true);
  ok(d, "station à 4 corps");
  assert.ok(!M.Rb.stationBodyState(d, "s1", "RUNNER", true).ok, "corps en double : grisé");
  const dup = structuredClone(d); dup.stations[0].bodies.push("RUNNER");
  assert.ok(!loads(dup).ok, "corps en double forcé : le chargeur refuse");
  let one = d;
  for (const c of ["SHIELD", "VACUUM", "ATTRACTOR"]) one = M.Rb.setStationBody(one, "s2", c, false);
  const last = M.Rb.stationBodyState(one, "s2", "RUNNER", false);
  assert.ok(!last.ok && last.reasons[0], "dernier corps : grisé avec la raison");
  // pré-imprimé : au moins un, parmi les corps de la station
  // démarrage sans robot : retirer le dernier pré-imprimé est permis s'il reste une impression au départ, grisé sinon
  ok(M.Rb.setStationPre(d, "s1", null), "aucun pré-imprimé, réserve 3 : démarrage figé accepté");
  const empty = M.Rb.setBudgetTotal(d, 0);
  assert.ok(!M.R.valueState(empty, "station.pre", null, { station: empty.stations[0] }).ok, "aucun pré-imprimé avec une réserve à 0 : grisé");
  refused(() => M.Rb.setStationPre(empty, "s1", null), "aucun pré-imprimé avec une réserve à 0 : refusé");
  refused(() => M.Rb.setStationPre(d, "s1", "SHIELD"), "pré-imprimé hors des corps de la station refusé");
  d = M.Rb.setStationPre(d, "s2", "VACUUM");
  d = M.Rb.setStationPre(d, "s1", null);
  ok(d, "pré-imprimé déplacé sur s2");
  // verrou : un point de contrôle, sans pré-imprimé
  d = M.Rb.addCheckpoint(d, 900, 560).doc;
  refused(() => M.Rb.setStationUnlock(d, "s2", "cp1"), "verrou d'une station pré-imprimée refusé");
  refused(() => M.Rb.setStationUnlock(d, "s3", "inconnu"), "verrou sur un point inexistant refusé");
  d = M.Rb.setStationUnlock(d, "s3", "cp1");
  ok(d, "station verrouillée");
  assert.ok(!M.R.valueState(d, "station.pre", "RUNNER", { station: d.stations[2] }).ok, "pré-imprimé d'une station verrouillée : grisé");
  // suppression : jamais la dernière station
  let solo = M.Rb.switchStartMode(single(), "STATIONS").doc;
  refused(() => M.E.removeRef(solo, { kind: "station", id: "s1" }), "dernière station refusée");
  d = M.E.removeRef(d, { kind: "station", id: "s4" });
  ok(d, "station supprimée");
  refused(() => M.E.removeRef(d, { kind: "checkpoint", id: "cp1" }), "point de contrôle d'un verrou : suppression refusée");
  // déplacement
  const moved = M.E.moveTo(d, { kind: "station", id: "s2" }, 500, 600);
  ok(moved.doc || moved, "station déplacée");
}
test("stations : 1 à 4, corps 1 à 4 distincts, pré-imprimé, verrou, suppression, déplacement", () => stations(real));
test("stations : défaut réintroduit (5e station permise) vu", async () => {
  const M = await mutant("cinq-stations", "rules.js", `(d) => list(d, "stations").length >= 4)`, `(d) => list(d, "stations").length >= 5)`);
  assert.throws(() => stations(M));
});
test("stations : défaut réintroduit (corps en double permis) vu", async () => {
  const M = await mutant("corps-double", "robots.js", `if (bodies.includes(chassis)) reasons.push("Ce corps est déjà proposé."); else if`, `if`);
  assert.throws(() => stations(M));
});

// ------------------------------------------------------------------ 3. réserve
function budget(M) {
  let d = twoStations();
  ok(d, "niveau à stations de base");
  for (const t of [0, 99]) ok(M.Rb.setBudgetTotal(d, t), `réserve ${t}`);
  for (const t of [-1, 100, 2.5]) refused(() => M.Rb.setBudgetTotal(d, t), `réserve ${t} refusée`);
  ok(M.Rb.setBudgetPer(d, "RUNNER", 2), "plafond COUREUR");
  refused(() => M.Rb.setBudgetPer(d, "VACUUM", 1), "plafond d'un corps non imprimé refusé");
  assert.ok(!M.R.valueState(d, "budget.per", "VACUUM").ok, "plafond d'un corps non imprimé : grisé");
  refused(() => M.Rb.setBudgetPer(d, "RUNNER", -1), "plafond négatif refusé");
  const noCap = M.Rb.setBudgetPer(d, "SHIELD", null);
  assert.equal(noCap.budget.per, undefined, "plus aucun plafond : champ per retiré");
  ok(noCap, "sans plafond");
  assert.ok(!M.Rb.stationBodyState(d, "s2", "SHIELD", false).ok, "retirer un corps plafonné : grisé");
  const t = M.R.toolState(single(), "budget");
  assert.ok(!t.ok && t.reasons[0], "réserve sans station : grisée avec la raison");
  refused(() => M.Rb.setBudgetTotal(single(), 3), "réserve sans station refusée");
}
test("réserve : 0 à 99, plafond par corps imprimé, obligatoire avec stations, interdite sans", () => budget(real));
test("réserve : défaut réintroduit (réserve sans station permise) vu", async () => {
  const M = await mutant("reserve-seule", "rules.js", `(d) => !hasStations(d)),\n  rule("budget-per-printed"`, `(d) => false),\n  rule("budget-per-printed"`);
  assert.throws(() => budget(M));
});

// ------------------------------------------------------------------ 4. équipe et robots en veille
function teamSquad(M) {
  let d = M.Rb.setRosterBody(single(), "SHIELD", true);
  d = M.Rb.setTeam(d, { mode: "ORDERED", bodies: ["SHIELD", "RUNNER"] });
  ok(d, "équipe ORDERED");
  ok(M.Rb.setTeam(d, { mode: "FREE", bodies: Array(8).fill("RUNNER") }), "équipe de 8");
  refused(() => M.Rb.setTeam(d, { mode: "FREE", bodies: Array(9).fill("RUNNER") }), "équipe de 9 refusée");
  refused(() => M.Rb.setTeam(d, { mode: "FREE", bodies: [] }), "équipe vide refusée");
  refused(() => M.Rb.setTeam(d, { mode: "AUTRE", bodies: ["RUNNER"] }), "mode inconnu refusé");
  refused(() => M.Rb.setTeam(d, { mode: "FREE", bodies: ["VACUUM"] }), "corps hors des corps proposés refusé");
  assert.ok(!M.R.valueState(d, "startChassis", "RUNNER").ok, "corps de départ avec une équipe : grisé");
  assert.ok(!M.Rb.rosterBodyState(d, "SHIELD", false).ok, "retirer un corps de l'équipe : grisé");
  assert.ok(!M.R.toolState(M.Rb.setStartChassis(single(), "RUNNER"), "team").ok, "équipe avec un corps de départ : grisée");
  for (let i = 0; i < 7; i++) d = M.Rb.addSquad(d, 300 + i * 60, 600).doc;
  ok(d, "7 robots en veille");
  const full = M.R.toolState(d, "squad");
  assert.ok(!full.ok && /7 robots/.test(full.reasons.join(" ")), "8e robot en veille : grisé avec la raison");
  refused(() => M.Rb.addSquad(d, 800, 600), "8e robot en veille refusé");
  ok(M.Rb.setSquadChassis(d, 0, "VACUUM"), "corps d'un robot en veille");
  const st = twoStations();
  assert.ok(!M.R.toolState(st, "team").ok && !M.R.toolState(st, "squad").ok, "équipe et veille avec des stations : grisées");
  let s = M.Rb.addSquad(single(), 300, 600).doc;
  s = M.E.removeRef(s, { kind: "squad", i: 0 });
  assert.equal(s.squad, undefined, "dernier robot en veille supprimé : champ retiré");
  ok(s, "sans robot en veille");
}
test("équipe (ORDERED/FREE, 1 à 8) et robots en veille (1 à 7) : bornes refusées, exclusions grisées", () => teamSquad(real));
test("équipe : défaut réintroduit (9 robots permis) vu", async () => {
  const M = await mutant("equipe-9", "robots.js", "bodies.length > TEAM_MAX", "bodies.length > TEAM_MAX + 1");
  assert.throws(() => teamSquad(M));
});

// ------------------------------------------------------------------ 5 et 6. gravité, carcasses
function gravityCarcasses(M) {
  let d = M.Rb.addCheckpoint(twoStations(), 900, 560).doc;
  d = M.Rb.setLevelGravity(d, -1);
  assert.equal(M.Rb.levelGravity(d), -1);
  assert.ok([...d.stations, ...d.checkpoints].every((p) => p.gravity === -1), "toutes les imprimantes inversées");
  const s3 = M.Rb.addStation(d, 700, 600).doc;
  assert.equal(M.Rb.levelGravity(s3), -1, "nouvelle station : même sens que les autres");
  const n = M.Rb.setLevelGravity(d, 1);
  assert.ok([...n.stations, ...n.checkpoints].every((p) => p.gravity === undefined), "gravité normale : champ retiré");
  const mixed = structuredClone(d); delete mixed.stations[1].gravity;
  assert.equal(M.Rb.levelGravity(mixed), "MIXED");
  assert.ok(loads(mixed).ok, "stations au sol et au plafond : permis (gravité par station, 21/12/2026)");
  assert.ok(!loads({ ...mixed, tether: { length: 400 } }).ok, "… mais pas encore avec le fil");
  for (const v of [1, 12]) ok(M.Rb.setMaxCarcasses(d, v), `carcasses ${v}`);
  for (const v of [0, 13, 2.5]) refused(() => M.Rb.setMaxCarcasses(d, v), `carcasses ${v} refusées`);
}
test("gravité des imprimantes : un seul sens ; carcasses de 1 à 12", () => gravityCarcasses(real));
test("gravité : défaut réintroduit (nouvelle station toujours normale) vu", async () => {
  const M = await mutant("station-normale", "robots.js", "const g = st.length && st[0].gravity === -1 ? -1 : undefined;", "const g = undefined;");
  assert.throws(() => gravityCarcasses(M));
});

// ------------------------------------------------------------------ 8. ouverture d'un niveau à stations existant
test("ouvrir un niveau à stations et modifier une option : aucun autre champ ne change", () => {
  const d0 = { ...twoStations(), loops: { maxTicks: 120 }, designNotes: ["note"], champFutur: { a: [1, { b: 2 }] }, maxCarcasses: 5 };
  const opened = IO.parseLevelFile(IO.formatLevel(d0)).doc;
  assert.deepEqual(opened, d0, "ouverture : niveau identique");
  const d1 = Rb.setBudgetTotal(opened, 7);
  const strip = (o) => { const c = structuredClone(o); delete c.budget.total; return c; };
  assert.deepEqual(strip(d1), strip(d0), "seule la réserve totale a changé");
  const d2 = Rb.setStationBody(opened, "s1", "VACUUM", true);
  assert.deepEqual({ ...d2, stations: d0.stations }, d0, "seules les stations ont changé");
  assert.deepEqual(d2.stations[1], d0.stations[1], "l'autre station n'a pas changé");
});

// ------------------------------------------------------------------ corps de départ choisi depuis le Départ
function startFromEntry(M) {
  const d = M.Rb.chooseStartChassis(single(), "VACUUM");
  assert.equal(d.startChassis, "VACUUM");
  assert.ok(d.roster.includes("VACUUM") && d.roster.includes("RUNNER"), "corps non proposé : ajouté aux corps proposés");
  ok(d, "corps de départ ASPIRATEUR");
  const back = M.Rb.chooseStartChassis(d, null);
  assert.equal(back.startChassis, undefined, "« le premier proposé » : champ retiré");
  ok(back, "corps de départ retiré");
  const withTeam = M.Rb.setTeam(single(), { mode: "FREE", bodies: ["RUNNER"] });
  const st = M.Rb.startChassisState(withTeam, "RUNNER");
  assert.ok(!st.ok && st.reasons[0], "corps de départ avec une équipe : grisé avec la raison");
  refused(() => M.Rb.chooseStartChassis(withTeam, "RUNNER"), "corps de départ avec une équipe refusé");
}
test("Départ : choisir le corps de départ (ajouté aux corps proposés si besoin), grisé avec une équipe", () => startFromEntry(real));
test("Départ : défaut réintroduit (corps non ajouté aux corps proposés) vu", async () => {
  const M = await mutant("depart-hors-roster", "robots.js", "const d = chassis !== null && !rosterOf(doc).includes(chassis) ? setRosterBody(doc, chassis, true) : doc;", "const d = doc;");
  assert.throws(() => startFromEntry(M));
});
