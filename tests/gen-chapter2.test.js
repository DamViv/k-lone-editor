// Générateur du chapitre 2 (tools/gen-chapter2.mjs) : il ne doit jamais effacer ni contredire une équipe finie.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LEVELS, base } from "../tools/gen-chapter2.mjs";
import { buildLevel } from "../src/core/loader.js";

test("gen-chapter2 : pont-01 est écrit AVEC son équipe et SANS startChassis ; le JSON obtenu se charge", () => {
  const o = LEVELS.find((l) => l.id === "pont-01");
  const json = base(o);
  assert.deepEqual(json.team, { mode: "ORDERED", bodies: ["VACUUM", "RUNNER"] });
  assert.equal("startChassis" in json, false, "startChassis + team : le chargement refuserait le niveau");
  assert.doesNotThrow(() => buildLevel({ ...json, declaredSolution: [] }, { allowEmptyPlates: true }));
  const file = JSON.parse(fs.readFileSync(new URL("../levels/pont-01.json", import.meta.url), "utf8"));
  assert.deepEqual(file.team, json.team, "le générateur et le fichier du niveau disent la même équipe");
});

test("gen-chapter2 : sans équipe, le corps de départ est écrit comme avant ; aucun niveau généré n'a startChassis ET team", () => {
  for (const o of LEVELS) {
    const json = base(o);
    assert.ok(!("team" in json && "startChassis" in json), o.id);
    if (o.roster && !o.team) assert.equal(json.startChassis, o.startChassis || o.roster[0], o.id);
  }
});
