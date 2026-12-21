// Chapitre « Essais » (concepts N1, N2, N3, N6 de docs/NIVEAUX-CONCEPTS.md) : ce qui fait l'intérêt de chaque niveau doit rester vrai.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { replay } from "../src/core/replay.js";
import { proveImpossible, goals } from "../tools/solver.js";

const raw = (id) => JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8"));
const load = (id) => buildLevel(raw(id));
const ESSAIS = ["essai-porte-01", "essai-marche-01", "essai-gardien-01", "essai-leviers-01", "essai-duo-01", "essai-station-01", "essai-station-04", "essai-duo-02", "essai-station-02", "essai-station-03", "essai-station-05", "essai-boucle-01", "essai-fil-01", "essai-fil-02", "essai-fil-03", "essai-gravite-01", "essai-gravite-02", "essai-local-01"];
// Stations : la marge est le budget restant après la solution ; essai-station-03 garde VOLONTAIREMENT une réimpression d'avance ; essai-station-04 (Atelier, démonstration) en garde 4.
const STATION_MARGIN = { "essai-station-01": 0, "essai-station-02": 0, "essai-station-03": 1, "essai-station-04": 4, "essai-station-05": 4, "essai-fil-01": 0, "essai-fil-02": 6, "essai-fil-03": 2, "essai-gravite-01": 0, "essai-local-01": 1 };   // Laisse courte (fil-03) : 1 impression utilisée, réserve de 2 = une impression d'avance pour l'essai   // Vitrine (05) : démonstration du défilement, garde ses 4 impressions ; Bac à fil (fil-02) : bac à sable, 6 libérations d'un robot figé
const big = { maxNodes: 900000 };

test("essais : dans la campagne (chapitre « Essais ») ; équipe SANS MARGE : autant de robots que la solution en utilise", () => {
  const c = JSON.parse(fs.readFileSync(new URL("../levels/campaign.json", import.meta.url), "utf8"));
  const ch = c.chapters.find((x) => x.title === "Essais");
  assert.ok(ch); assert.deepEqual(c.order.slice(c.order.indexOf(ch.first)), ESSAIS);
  for (const id of ESSAIS) {
    const lv = load(id), r = replay(lv, lv.meta.declaredSolution);
    assert.equal(r.phase, "WON", id);
    if (lv.stations) assert.equal(lv.budget.total - r.deaths, STATION_MARGIN[id], `${id} : budget ${lv.budget.total} pour ${r.deaths} mort(s)`);
    else assert.equal(lv.team.bodies.length, r.deaths + 1, `${id} : ${lv.team.bodies.length} robots pour ${r.deaths} mort(s)`);
  }
});

test("N1 : impossible sans mourir (un robot vivant qui passe sur la plaque n'atteint pas la porte avant qu'elle se referme)", () => {
  assert.equal(proveImpossible(load("essai-porte-01"), [{ chassis: "RUNNER", goal: goals.exit(), search: big }]).impossible, true);
});

test("N2 : impossible sans mourir (rebord de 125 px, le COUREUR saute 104 px)", () => {
  assert.equal(proveImpossible(load("essai-marche-01"), [{ chassis: "RUNNER", goal: goals.exit(), search: big }]).impossible, true);
});

test("N3 : une carcasse de COUREUR sur A ne suffit pas (le Nettoyeur la retire avant qu'on passe DA), même par le trajet le plus court", () => {
  const plan = [{ chassis: "SHIELD", goal: goals.plate(1) }, { chassis: "RUNNER", goal: goals.plate(0) }, { chassis: "RUNNER", goal: goals.exit(), search: big }];
  assert.equal(proveImpossible(load("essai-gardien-01"), plan).impossible, true);
});

test("N6 : une seule combinaison d'interrupteurs éteint le laser ET ouvre les deux portes (calculée à partir des liens du niveau)", () => {
  const lv = raw("essai-leviers-01"), targets = ["L", "D1", "D2"];
  const vec = lv.plates.map((p) => targets.map((t) => (p.links.some((l) => l.id === t && l.mode === "TOGGLE") ? 1 : 0)));
  const ok = [];
  for (let m = 0; m < 1 << vec.length; m++) {
    const v = [0, 0, 0];
    vec.forEach((x, i) => { if (m >> i & 1) x.forEach((b, j) => (v[j] ^= b)); });
    if (v.every((b) => b === 1)) ok.push(lv.plates.filter((_, i) => m >> i & 1).map((p) => p.id).join("+"));
  }
  assert.deepEqual(ok, ["S1+S2"]);
});
