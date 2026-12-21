// Niveau d'essai « Haut et bas » (essai-local-01, GRAVITÉ PAR STATION, 21/12/2026) : une station au sol (A, pré-imprimée) et une
// station au plafond (B). Politique de test : UNE seule vérification pour un nouveau niveau, sa solution déclarée gagne en rejeu.
// Le niveau n'est pas déclaré amusant : l'essai sur téléphone est demandé à l'utilisateur.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { replay } from "../src/core/replay.js";

const json = JSON.parse(fs.readFileSync(new URL("../levels/essai-local-01.json", import.meta.url), "utf8"));

test("essai-local-01 : la solution déclarée gagne en rejeu", () => {
  const level = buildLevel(json), r = replay(level, level.meta.declaredSolution);
  assert.equal(r.phase, "WON");
});
