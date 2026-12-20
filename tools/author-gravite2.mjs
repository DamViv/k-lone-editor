// OUTIL D'AUTEUR : niveau de démonstration essai-gravite-02 « Pile et plafond » (20/12/2026).
// Montre l'INVERSEUR et le PORTAIL avec une pile, à plusieurs robots : le BLINDÉ part avec un ASPIRATEUR sur la tête.
//   1. portail A → B par-dessus un mur plein : la pile passe avec lui ;
//   2. inverseur I : il monte au plafond, la pile se retourne autour de lui (l'ASPIRATEUR finit SOUS lui) ; tout le niveau se retourne ;
//   3. au sol, un bloc trop haut barre la route : on passe par le plafond ;
//   4. au plafond, l'ASPIRATEUR descend du BLINDÉ et tient la plaque P (porte D maintenue ouverte), le BLINDÉ passe D et sort.
// En gravité inversée, ◀ et ▶ sont échangés (core/input.js) : l'outil pilote « à l'écran » (onScreen).
// Usage : node tools/author-gravite2.mjs   (écrit levels/essai-gravite-02.json seulement si le rejeu gagne)
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { rle, replay } from "../src/core/replay.js";
import { onScreen } from "../tests/helpers/screen-dir.js";

const level = {
  id: "essai-gravite-02", name: "Pile et plafond", version: 1, width: 960, seed: 20, maxCarcasses: 3,
  entry: { x: 60, y: 600 }, roster: ["SHIELD"], team: { mode: "FREE", bodies: ["SHIELD"] }, squad: [{ chassis: "VACUUM", x: 62, y: 552 }],
  exit: { x: 896, y: 100, w: 40, h: 80, facing: "DOWN" },
  terrain: [{ x: 0, y: 0, w: 20, h: 720 }, { x: 940, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 920, h: 80 }, { x: 20, y: 0, w: 920, h: 100 },
    { x: 380, y: 100, w: 20, h: 540 },                               // mur plein : seul le portail le franchit
    { x: 680, y: 340, w: 60, h: 300 }],                              // bloc au sol trop haut : on passe par le plafond
  traps: [{ id: "A", type: "PORTAL", rect: { x: 200, y: 632, w: 44, h: 8 }, params: { pair: "B", oneWay: true } },
    { id: "B", type: "PORTAL", rect: { x: 460, y: 632, w: 44, h: 8 }, params: {} },
    { id: "I", type: "INVERTER", rect: { x: 580, y: 632, w: 44, h: 8 }, params: {} },
    { id: "D", type: "DOOR", rect: { x: 860, y: 100, w: 20, h: 240 }, params: {} }],
  triggers: [], plates: [{ id: "P", rect: { x: 760, y: 100, w: 40, h: 6 }, facing: "DOWN", links: [{ id: "D", mode: "HOLD" }] }],
  checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
  tags: ["essai", "gravite", "inverseur", "portail", "pile", "plaque", "porte"], difficulty: 4, sacrificesRequired: 0, maxDurationS: 60,
  designNotes: "Démonstration (20/12/2026) : portail et inverseur avec une pile à plusieurs robots. Le BLINDÉ porte un ASPIRATEUR : portail par-dessus le mur (la pile passe), inverseur (la pile se retourne autour de lui), bloc au sol infranchissable, au plafond l'ASPIRATEUR descend et tient la plaque, le BLINDÉ passe la porte. En gravité inversée, ◀ et ▶ sont échangés. Solution écrite par tools/author-gravite2.mjs.",
};

const L = buildLevel(level), s = createGame(L, []), inputs = [];
/** Un tick : `m` donné « à l'écran » (RIGHT = vers la droite de l'écran), converti selon la gravité du moment. */
const tick = (m) => { const k = onScreen(s, m); inputs.push(k); stepGame(s, L, k, []); };
const until = (m, cond, max = 600) => { for (let i = 0; i < max && !cond(); i++) tick(m); if (!cond()) throw new Error(`bloqué (tick ${s.tick})`); };
const cx = (b) => (b.x + b.w / 2) / 16;
const R = INPUT.RIGHT, Lf = INPUT.LEFT;

until(R, () => s.gravityDir < 0);                                   // portail puis inverseur, pile comprise
until(0, () => !s.transit && s.robot.onGround, 60);
until(R, () => cx(s.robot) >= 812);                                 // au plafond, passé au-delà de la plaque
for (let i = 0; i < 4; i++) tick(0);
tick(INPUT.SWAP); tick(0);                                          // l'ASPIRATEUR
until(Lf, () => cx(s.robot) <= 780);                                // il descend du BLINDÉ et va sur la plaque
for (let i = 0; i < 20; i++) tick(0);
tick(INPUT.SWAP); tick(0);                                          // le BLINDÉ
until(R, () => s.phase === "WON");

const sol = rle(inputs), r = replay(L, sol);
console.log(`rejeu : ${r.phase} en ${r.ticks} ticks, ${r.deaths} mort(s)`);
if (r.phase !== "WON") process.exit(1);
fs.writeFileSync(new URL("../levels/essai-gravite-02.json", import.meta.url), JSON.stringify({ ...level, declaredSolution: sol }, null, 2) + "\n");
console.log("levels/essai-gravite-02.json écrit.");
