// Niveau d'essai « Laisse courte » (essai-fil-03, FIL PAR STATION, 21/12/2026) : une station à fil court (A, 160 px, pré-imprimée)
// et une station SANS fil (B). Politique de test : UNE seule vérification pour un nouveau niveau, sa solution déclarée gagne en
// rejeu. Le niveau n'est pas déclaré amusant : l'essai sur téléphone est demandé à l'utilisateur.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { replay } from "../src/core/replay.js";

const json = JSON.parse(fs.readFileSync(new URL("../levels/essai-fil-03.json", import.meta.url), "utf8"));

test("essai-fil-03 : la solution déclarée gagne en rejeu", () => {
  const level = buildLevel(json), r = replay(level, level.meta.declaredSolution);
  assert.equal(r.phase, "WON");
});
