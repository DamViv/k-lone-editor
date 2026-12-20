// OUTIL D'AUTEUR : niveau de démonstration essai-gravite-01 « À l'envers » (19/12/2026, étape gravité V1).
// Le niveau est DESSINÉ À L'ENDROIT ci-dessous, puis retourné par la même fonction que le test miroir (tests/helpers/mirror.js) :
// stations au plafond (gravity -1), sortie et plaque au plafond, porte qui MONTE du sol (closeFrom "BOTTOM").
// Solution : le BLINDÉ de la station A va sur la plaque (porte ouverte tant qu'il y est), SWAP, le COUREUR de B passe la porte.
// Usage : node tools/author-gravite.mjs   (écrit levels/essai-gravite-01.json seulement si le rejeu gagne)
import fs from "node:fs";
import { mirrorLevel } from "../tests/helpers/mirror.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { rle, replay } from "../src/core/replay.js";

const upright = {
  id: "essai-gravite-01", name: "À l'envers", version: 1, width: 640, seed: 19, maxCarcasses: 3,
  stations: [{ id: "A", x: 60, y: 600, bodies: ["SHIELD"], pre: "SHIELD" }, { id: "B", x: 360, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }],
  budget: { total: 0 }, exit: { x: 560, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 0, w: 20, h: 720 }, { x: 620, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 600, h: 380 }, { x: 20, y: 640, w: 600, h: 80 }],
  traps: [{ id: "D", type: "DOOR", rect: { x: 440, y: 380, w: 20, h: 260 }, params: {} }],
  triggers: [], plates: [{ id: "P", rect: { x: 230, y: 634, w: 60, h: 6 }, links: [{ id: "D", mode: "HOLD" }] }],
  checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
  tags: ["essai", "gravite", "stations", "porte", "plaque"], difficulty: 4, sacrificesRequired: 0, maxDurationS: 40,
};
const level = { ...mirrorLevel(upright),   // sans vue fixe : le chargeur veut une vue posée sur le bas du monde (y + h = 720)
  designNotes: "Démonstration de la gravité V1 (19/12/2026) : niveau à plusieurs robots ENTIÈREMENT à l'envers, porte qui monte du sol (closeFrom BOTTOM). Construit à l'endroit puis retourné par tools/author-gravite.mjs." };

// solution : BLINDÉ à droite jusqu'à ce que la porte s'ouvre et qu'il soit au milieu de la plaque, SWAP, COUREUR à droite.
// Gravité inversée dès le départ : ◀ et ▶ sont échangés (20/12/2026, core/input.js swapLeftRight) : aller à droite = touche ◀.
const GO_RIGHT = INPUT.LEFT;
const L = buildLevel(level), s = createGame(L, []), inputs = [];
const plateMid = (230 + 30) * 16;
while (s.robot.x + s.robot.w / 2 < plateMid && inputs.length < 400) { inputs.push(GO_RIGHT); stepGame(s, L, GO_RIGHT, []); }
for (let i = 0; i < 6; i++) { inputs.push(0); stepGame(s, L, 0, []); }
inputs.push(INPUT.SWAP); stepGame(s, L, INPUT.SWAP, []);
inputs.push(0); stepGame(s, L, 0, []);
while (s.phase !== "WON" && inputs.length < 2000) { inputs.push(GO_RIGHT); stepGame(s, L, GO_RIGHT, []); }
const sol = rle(inputs), r = replay(L, sol);
console.log(`rejeu : ${r.phase} en ${r.ticks} ticks, ${r.deaths} mort(s)`);
if (r.phase !== "WON") process.exit(1);
fs.writeFileSync(new URL("../levels/essai-gravite-01.json", import.meta.url), JSON.stringify({ ...level, declaredSolution: sol }, null, 2) + "\n");
console.log("levels/essai-gravite-01.json écrit.");
