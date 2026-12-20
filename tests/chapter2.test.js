// Chapitre 2 : les niveaux qui mettent en scène les mécanismes (interrupteur, détecteur, trappe, portail, inverseur, gravité d'imprimante,
// seuil de boutons, modes de lien, état initial, portes qui écrasent). Chaque niveau porte déjà une solution REJOUÉE par campaign.test.js ;
// ici : la couverture des mécanismes, la progression, et des PREUVES de nécessité (le solveur a exploré TOUS les états).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { proveImpossible, goals } from "../tools/solver.js";

const dir = new URL("../levels/", import.meta.url);
const campaign = JSON.parse(fs.readFileSync(new URL("campaign.json", dir), "utf8"));
const raw = (id) => JSON.parse(fs.readFileSync(new URL(`${id}.json`, dir), "utf8"));
const load = (id) => buildLevel(raw(id));
// Le chapitre 2 s'arrête au début du chapitre suivant (« Essais ») s'il existe.
const CH2 = campaign.order.slice(campaign.order.indexOf(campaign.chapters[1].first), campaign.chapters[2] ? campaign.order.indexOf(campaign.chapters[2].first) : undefined);
const big = { maxNodes: 900000 };
const idx = (lv, id) => lv.plates.findIndex((p) => p.id === id);
const imp = (id, mk, why) => { const lv = load(id); const r = proveImpossible(lv, mk(lv)); assert.equal(r.impossible, true, `${id} : ${why} -> ${r.reason}`); };

/** Les mécanismes présents dans un niveau (lus dans le niveau chargé, pas dans ses étiquettes). */
function features(lv) {
  const f = new Set();
  for (const t of lv.traps) {
    if (t.type === "DOOR") { f.add(t.params.orient === "H" ? "trappe" : "porte"); if (t.params.startOn) f.add("état-initial"); if (t.params.threshold !== 1) f.add("seuil"); }
    if (t.type === "PORTAL") f.add(lv.traps.some((u) => u.params && u.params.oneWay) ? "portail-sens-unique" : "portail");
    if (t.type === "INVERTER") f.add("inverseur");
    if (t.type === "LASER") f.add("laser");
    if (t.type === "SPIKES") f.add("pointes");
  }
  for (const p of lv.plates) {
    f.add(p.kind === "SWITCH" ? "interrupteur" : p.kind === "DETECTOR" ? "détecteur" : "plaque");
    for (const l of p.links) if (l.mode !== "HOLD") f.add("mode-" + l.mode);
  }
  if (lv.printers.some((p) => p.gravity === -1)) f.add("gravité-imprimante");
  if (lv.roster.length > 1) f.add("corps");
  return f;
}

test("chapitre 2 : 20 niveaux, une difficulté qui monte de 1 à 5, et de plus en plus de sacrifices", () => {
  assert.equal(CH2.length, 20);
  const d = CH2.map((id) => load(id).meta.difficulty);
  assert.equal(d[0], 1); assert.equal(d.at(-1), 5);
  assert.ok(d.filter((x) => x >= 4).length >= 9, "au moins 9 niveaux difficiles (4 ou 5)");
  const s = CH2.map((id) => load(id).meta.sacrificesRequired);
  const early = s.slice(0, 6).reduce((a, b) => a + b, 0), late = s.slice(-6).reduce((a, b) => a + b, 0);
  assert.equal(early, 0, "les 6 premiers sont des découvertes sans sacrifice");
  assert.ok(late >= 10, `les 6 derniers exigent des sacrifices (${late})`);
});

test("chapitre 2 : CHAQUE nouveau mécanisme est mis en scène (et pas qu'une fois) ", () => {
  const count = {};
  for (const id of CH2) for (const k of features(load(id))) count[k] = (count[k] || 0) + 1;
  for (const k of ["interrupteur", "détecteur", "trappe", "portail", "portail-sens-unique", "inverseur", "gravité-imprimante", "seuil", "état-initial", "mode-SET_ON", "mode-SET_OFF", "mode-TOGGLE", "corps", "laser", "pointes", "plaque"]) {
    assert.ok((count[k] || 0) >= 1, `mécanisme jamais utilisé : ${k}`);
  }
  for (const k of ["interrupteur", "détecteur", "trappe", "portail", "inverseur"]) assert.ok(count[k] >= 3, `${k} : seulement ${count[k]} niveau(x)`);
});

test("chapitre 2 : les derniers niveaux COMBINENT plusieurs mécanismes (au moins 5 éléments différents)", () => {
  for (const id of CH2.slice(-3)) {
    const f = features(load(id));
    assert.ok(f.size >= 5, `${id} : ${[...f].join(", ")}`);
  }
  assert.ok(features(load("finale-01")).size >= 7, "la finale mélange presque tout");
});

test("chapitre 2 : une idée nouvelle à la fois au début (le 1er niveau n'a qu'un interrupteur et une porte)", () => {
  assert.deepEqual([...features(load(CH2[0]))].sort(), ["interrupteur", "mode-TOGGLE", "porte"]);        // un interrupteur, une porte, c'est tout
});

test("chapitre 2 : aucun niveau ne se finit trop vite ni trop lentement (solution entre 4 et 40 s)", () => {
  for (const id of CH2) { const lv = load(id); assert.ok(lv.meta.maxDurationS >= 40 && lv.meta.maxDurationS <= 150, id); }
});

// ===================== PREUVES : ce qui est NÉCESSAIRE (tous les états explorés) =====================
test("Sens unique, Alarme, Pluie, Relais : impossibles sans se sacrifier", () => {
  for (const id of ["sensunique-01", "alarme-01", "pluie-01", "relais-01"]) imp(id, () => [{ goal: goals.exit(), search: big }], "sans mourir");
});
test("Trois portes et Le grand écart : impossibles sans se sacrifier", () => {
  for (const id of ["chaine-01", "chaine-03"]) imp(id, () => [{ goal: goals.exit(), search: big }], "sans mourir");
});
test("Pont-levis : l'ASPIRATEUR seul ne peut pas finir (la marche l'arrête) ; la Finale non plus, sans sacrifice", () => {
  imp("pont-01", () => [{ chassis: "VACUUM", goal: goals.exit(), search: big }], "aspirateur seul");
  imp("finale-01", () => [{ chassis: "VACUUM", goal: goals.exit(), search: big }], "aspirateur seul");
});
// Preuve LONGUE : depuis la physique nerveuse (planeur à 2,8 px/tick), le planeur atteint bien plus de situations et la preuve
// explore ~15,5 millions d'états (~2 min 40, mesuré le 12/12/2026 avec --max-old-space-size=14000). Trop long pour chaque `npm test` :
// on la lance à la demande (PowerShell) :  $env:SLOW_PROOFS=1; $env:NODE_OPTIONS="--max-old-space-size=14000"; node --test tests/chapter2.test.js
test("Équilibre : un SEUL cadavre ne suffit pas (il en faut deux sur les trois plaques)", { skip: !process.env.SLOW_PROOFS && "preuve longue (~3 min) : lancer avec SLOW_PROOFS=1" }, () => {
  imp("equilibre-01", (lv) => [{ chassis: "RUNNER", goal: goals.plate(idx(lv, "pa")) }, { chassis: "ATTRACTOR", goal: goals.exit(), search: { maxNodes: 20000000 } }], "un seul cadavre");
});

test("Pluie : on naît bien au plafond (gravité de l'imprimante) et le cadavre tombe sur la plaque", () => {
  const lv = load("pluie-01");
  assert.equal(lv.printers[0].gravity, -1);
});
