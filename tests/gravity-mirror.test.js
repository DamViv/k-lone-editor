// GRAVITÉ SIGNÉE (étape G1, 19/12/2026, docs/ETUDE-GRAVITE-PORTAILS.md) : TEST MIROIR PERMANENT.
// Chaque salle construite (aucun niveau de la campagne ni d'essai) est retournée verticalement, gravité inversée à chaque
// imprimante, et jouée avec les MÊMES touches : à chaque tick, chaque corps doit être le miroir exact de l'original
// (x égal, y' = 720 − y − h, vy' = −vy, mêmes champs de charge, d'inertie, de fil et de boucle).
// Puis chaque endroit signé du moteur est remis à son ancien code (non signé), un par un : le test miroir doit le voir.
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";
import { compareMirror, randomInputs } from "./helpers/mirror.js";
import { TOUR, ROPE, STATIONS, SWING_SCENES, PILE_SCENES, FLIP_ROOM, INVERTER_ROOM, ROPE_FLIP_ROOM, PORTAL_TOUR, PORTAL_STATIONS, PORTAL_SCENES, INVERTER_SCENES } from "./helpers/gravity-rooms.js";
import { SITES } from "./helpers/gravity-sites.js";

const GAMES = 6, TICKS = 1500;
const REAL = await engine();

/** Toutes les parties du test miroir : salles à touches aléatoires (graine fixe) et scénarios écrits. */
function plays(E) {
  const out = [];
  for (const r of [TOUR, ROPE, STATIONS, FLIP_ROOM, INVERTER_ROOM, ROPE_FLIP_ROOM, PORTAL_TOUR, PORTAL_STATIONS]) for (let g = 0; g < GAMES; g++) out.push([`${r.id} partie ${g}`, r, randomInputs(100 + g, TICKS, E.INPUT, (r.stations || []).length || 1)]);
  return out.concat(SWING_SCENES, PILE_SCENES, PORTAL_SCENES, INVERTER_SCENES);
}
/** Premier écart au miroir parmi toutes les parties (null : miroir exact partout). */
function firstGap(E) {
  for (const [name, room, inputs] of plays(E)) {
    let r;
    try { r = compareMirror(E, room, inputs); } catch (e) { return `${name} : erreur ${e.message}`; }
    if (r.first) return `${name} : ${r.first}`;
  }
  return null;
}

test("miroir : tour de 4 robots avec boucles, fil, stations, balancements, piles, portails : chaque corps est le miroir exact à chaque tick", () => {
  const seen = { swing: 0, hung: 0, deaths: 0, crush: 0, swaps: 0, loops: 0, riders: 0, portalPiles: 0 };
  for (const [name, room, inputs] of plays(REAL)) {
    const r = compareMirror(REAL, room, inputs);
    assert.equal(r.first, null, name);
    for (const k in seen) seen[k] += r.seen[k];
  }
  // la couverture : chaque mécanisme concerné a bien eu lieu (sinon le miroir ne prouverait rien)
  for (const k of ["swing", "hung", "crush", "swaps", "loops", "riders", "portalPiles"]) assert.ok(seen[k] > 0, `${k} : jamais observé`);
});

for (const [name, patch] of SITES) {
  test(`miroir : l'ancien code non signé (« ${name} ») est vu`, async () => {
    const E = await mutant(`grav-${name}`, [patch]);
    assert.notEqual(firstGap(E), null, `défaut « ${name} » non vu par le test miroir`);
  });
}
