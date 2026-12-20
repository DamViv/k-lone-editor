// ÉTAPE GRAVITÉ (19/12/2026) : les niveaux existants (aucun n'a d'inverseur avec plusieurs robots ; ceux à un seul robot
// gardent leurs règles) doivent rester IDENTIQUES TICK PAR TICK. tests/fixtures/tick-hashes.json a été figé avec le moteur
// d'avant la gravité signée (main 9720dad) par `node tools/tick-hashes.mjs --write`.
// Si ce test échoue : `node tools/tick-hashes.mjs` liste les niveaux qui ont changé.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tickDigests } from "./helpers/tick-digest.js";

const REF = JSON.parse(fs.readFileSync(new URL("./fixtures/tick-hashes.json", import.meta.url), "utf8"));

test("gravité : chaque niveau existant donne les mêmes états à chaque tick de sa solution déclarée", () => {
  const now = tickDigests();
  for (const id of Object.keys(REF)) assert.deepEqual(now[id], REF[id], `${id} : un état a changé pendant la solution déclarée`);
  assert.ok(Object.keys(REF).length >= 45, "la référence couvre tous les niveaux");
});
