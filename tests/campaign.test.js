import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { spawnRobot } from "../src/core/robot.js";
import { replay, proveImpossible, goals, unrle } from "../tools/solver.js";
import { menuLayout } from "../src/render/menu.js";

const dir = new URL("../levels/", import.meta.url);
const read = (id) => JSON.parse(fs.readFileSync(new URL(`${id}.json`, dir), "utf8"));
const campaign = read("campaign");
const ORDER = campaign.order;
const load = (id) => buildLevel(read(id));
const P = (v) => v / 16;

// ===================== LA CAMPAGNE =====================
test("campagne : tous les fichiers de niveaux sont dans l'ordre, une seule fois, et tous les niveaux de l'ordre existent", () => {
  const files = fs.readdirSync(dir).filter((f) => /-\d\d\.json$/.test(f)).map((f) => f.replace(".json", "")).sort();
  assert.deepEqual([...ORDER].sort(), files, "campaign.json et le dossier levels/ doivent lister exactement les mêmes niveaux");
  assert.equal(new Set(ORDER).size, ORDER.length, "pas de doublon");
  assert.ok(ORDER.length >= 11);
});

test("campagne : chaque niveau a un nom lisible (court et unique), une difficulté de 1 à 5, et la progression ne redescend jamais DANS un chapitre", () => {
  const names = new Set();
  let prev = 0;
  const firsts = new Set((campaign.chapters || []).map((c) => c.first));          // un nouveau chapitre repart d'une difficulté faible
  for (const id of ORDER) {
    if (firsts.has(id)) prev = 0;
    const lv = load(id);
    const { name, difficulty } = lv.meta;
    assert.ok(name && name !== id, `${id} : un vrai nom`);
    assert.ok(name.length <= 22, `${id} : "${name}" tient sur une carte du menu (22 caractères)`);
    assert.ok(!names.has(name), `${id} : nom unique`); names.add(name);
    assert.ok(Number.isInteger(difficulty) && difficulty >= 1 && difficulty <= 5, `${id} : difficulté ${difficulty}`);
    assert.ok(difficulty >= prev, `${id} : la difficulté (${difficulty}) ne doit pas redescendre sous celle du niveau précédent (${prev})`);
    prev = difficulty;
  }
});

test("campagne : l'écran de sélection les range en pages de 12 cartes, sans en perdre", () => {
  const lay = menuLayout(ORDER.length);
  assert.equal(lay.pages, Math.ceil(ORDER.length / 12));
  assert.equal(menuLayout(ORDER.length, lay.pages - 1).cards.length, ORDER.length - 12 * (lay.pages - 1));
});

test("campagne : les chapitres commencent par un niveau existant, dans l'ordre, et le 1er chapitre commence la campagne", () => {
  const ch = campaign.chapters;
  assert.ok(ch.length >= 2 && ch[0].first === ORDER[0]);
  let last = -1;
  for (const c of ch) { const i = ORDER.indexOf(c.first); assert.ok(i > last, `${c.title} : \"${c.first}\" doit exister et suivre le chapitre précédent`); last = i; assert.ok(c.title && c.title.length <= 20); }
});

test("campagne : une idée nouvelle à la fois : le premier niveau n'a ni piège, ni plaque, ni Nettoyeur", () => {
  const first = load(ORDER[0]);
  assert.equal(first.traps.length + first.plates.length + first.cleaners.length, 0);
  assert.equal(first.roster.length, 1);
});

// ===================== LES SOLUTIONS SONT PROUVÉES =====================
test("chaque niveau porte une solution enregistrée, REJOUÉE sur la vraie simulation : victoire, au nombre de morts annoncé, dans le temps annoncé", () => {
  for (const id of ORDER) {
    const lv = load(id);
    const sol = lv.meta.declaredSolution;
    assert.ok(Array.isArray(sol) && sol.length > 0, `${id} : solution enregistrée`);
    const r = replay(lv, sol);
    assert.equal(r.phase, "WON", `${id} : le rejeu gagne`);
    assert.equal(r.deaths, lv.meta.sacrificesRequired, `${id} : ${r.deaths} mort(s) au lieu de ${lv.meta.sacrificesRequired} annoncée(s)`);
    assert.ok(r.ticks <= lv.meta.maxDurationS * 60, `${id} : ${(r.ticks / 60).toFixed(1)} s > ${lv.meta.maxDurationS} s`);
  }
});

test("le rejeu d'une solution est DÉTERMINISTE : trois rejeux donnent exactement le même état final", async () => {
  const { hashState } = await import("../src/core/state.js");
  for (const id of ORDER) {
    const lv = load(id);
    const hs = new Set([1, 2, 3].map(() => hashState(replay(lv, lv.meta.declaredSolution).state)));
    assert.equal(hs.size, 1, id);
  }
});

test("une solution tronquée ne gagne pas (ce n'est pas une victoire déguisée) et ne contient que des entrées valides", () => {
  const ALL = Object.values(INPUT).reduce((a, b) => a | b, 0);
  for (const id of ORDER) {
    const lv = load(id);
    const inputs = unrle(lv.meta.declaredSolution);
    assert.ok(inputs.every((m) => Number.isInteger(m) && m >= 0 && (m & ~ALL) === 0), `${id} : masques valides`);
    assert.notEqual(replay(lv, lv.meta.declaredSolution.map(([m, n], i, a) => (i === a.length - 1 ? [m, 0] : [m, n]))).phase, "WON", `${id} : sans sa fin, pas de victoire`);
  }
});

// ===================== CHAQUE MÉCANIQUE EST NÉCESSAIRE (preuves par exploration exhaustive) =====================
const big = { maxNodes: 700000 };
const imp = (id, steps, why) => {
  const r = proveImpossible(load(id), steps);
  assert.equal(r.impossible, true, `${id} : ${why} -> ${r.reason}`);
};

test("Marchepied : impossible sans se sacrifier (22 000 états explorés, aucune sortie)", () => {
  imp("marchepied-01", [{ chassis: "RUNNER", goal: goals.exit(), search: big }], "sans cadavre");
});
test("La plaque : impossible sans qu'un cadavre tienne la plaque", () => {
  imp("plaque-01", [{ chassis: "RUNNER", goal: goals.exit(), search: big }], "sans cadavre");
});
test("Escalier : impossible sans cadavre, et impossible avec un SEUL cadavre (il en faut deux, empilés)", () => {
  imp("escalier-01", [{ chassis: "RUNNER", goal: goals.exit(), search: big }], "sans cadavre");
  imp("escalier-01", [{ chassis: "RUNNER", goal: goals.dieAt(596, 608) }, { chassis: "RUNNER", goal: goals.exit(), search: big }], "un seul cadavre");
});
test("Pont de pointes : impossible sans cadavre ; le muret du bassin empêche de faire glisser un cadavre jusqu'à l'autre bord", () => {
  imp("pointes-01", [{ chassis: "RUNNER", goal: goals.exit(), search: big }], "sans cadavre");
  // Le muret est bien là, entre les deux zones de pierres : un cadavre poussé s'arrête contre lui.
  const lv = load("pointes-01");
  const wall = lv.terrain.find((t) => t.w === 160 && t.h === 480);
  assert.ok(wall && P(wall.x) > 502 && P(wall.x) < 572, "le muret sépare les deux zones de pierres");
});
test("Laser bas : l'ASPIRATEUR seul ne peut pas finir (la marche l'arrête) et le COUREUR meurt dans le faisceau", () => {
  imp("laserbas-01", [{ chassis: "VACUUM", goal: goals.exit(), search: big }], "ASPIRATEUR seul sans plaque");
  const lv = load("laserbas-01");
  // le COUREUR traverse le faisceau : il meurt
  const ev = [], st = createGame(lv, ev);
  st.robot = null; st.spawn = { x: 330 * 16, y: 600 * 16 }; spawnRobot(st, lv, "RUNNER");
  for (let i = 0; i < 90; i++) stepGame(st, lv, INPUT.RIGHT, ev);
  // (le niveau a une équipe en ordre imposé : après cette mort, un COUREUR est réimprimé au même endroit et meurt aussi ;
  //  on vérifie donc la PREMIÈRE mort, pas le total)
  const first = ev.find((e) => e.type === "robotDied");
  assert.ok(first && first.cause === "TRAP" && P(first.x) >= 330, "le COUREUR meurt dans le laser");
  // l'ASPIRATEUR ne franchit jamais la marche de 50 px, même en sautant sans arrêt (sa hauteur de saut est de 27 px)
  const st2 = createGame(lv, []);
  st2.robot = null; st2.spawn = { x: 900 * 16, y: 600 * 16 }; st2.checkpoints = st2.checkpoints || [];
  spawnRobot(st2, lv, "VACUUM");
  st2.traps.forEach((t, i) => { if (lv.traps[i].type === "LASER") t.mode = "OFF"; });
  let maxX = 0;
  for (let i = 0; i < 400; i++) { stepGame(st2, lv, INPUT.RIGHT | (i % 30 < 3 ? INPUT.JUMP : 0), []); if (st2.robot) maxX = Math.max(maxX, P(st2.robot.x + st2.robot.w)); }
  assert.ok(maxX <= 960 + 1, `l'ASPIRATEUR est resté avant la marche (x max ${maxX.toFixed(0)})`);
});
test("Aller-retour : le planeur seul ne peut pas finir ; et sans revenir au départ, le COUREUR du côté droit ne peut jamais atteindre la plaque A", () => {
  imp("retour-01", [{ chassis: "ATTRACTOR", goal: goals.exit(), search: big }], "planeur seul");
  const lv = load("retour-01");
  const ev = [], st = createGame(lv, ev);
  st.checkpoints[0].reached = true; st.printer = 1; st.spawn = { ...lv.printers[1].spawn };
  st.robot = null; spawnRobot(st, lv, "RUNNER");
  let pressedA = false, landedLeft = false;
  for (let i = 0; i < 900; i++) {
    stepGame(st, lv, INPUT.LEFT | (st.robot && st.robot.onGround ? INPUT.JUMP : 0), ev);
    if (st.plates[0].pressed) pressedA = true;
    // il ne se POSE jamais de l'autre côté du vide (un robot qui tombe en dérivant vers la gauche est déjà sous le niveau)
    if (st.robot && st.robot.onGround && P(st.robot.x) < 650) landedLeft = true;
    if (!st.robot && st.phase === "REPRINTING") for (let k = 0; k < 70; k++) stepGame(st, lv, 0, ev);
  }
  assert.equal(pressedA, false, "la plaque A est inaccessible depuis le checkpoint");
  assert.equal(landedLeft, false, "il ne se pose jamais de l'autre côté du vide");
  assert.ok(st.deaths >= 3, "il retombe dans le vide, encore et encore");
});
test("Aller-retour : la solution enregistrée utilise bien le choix de l'imprimante de départ (PRINTER0)", () => {
  const lv = load("retour-01");
  const masks = unrle(lv.meta.declaredSolution);
  assert.ok(masks.some((m) => m & INPUT.PRINTER0), "choisit l'imprimante 1 pour revenir en arrière");
  assert.ok(masks.some((m) => m & INPUT.PRINTER1), "puis l'imprimante 2 pour finir de l'autre côté");
});

// ===================== LA PROGRESSION ENSEIGNE UNE IDÉE À LA FOIS =====================
test("campagne : les corps nouveaux n'apparaissent qu'après les niveaux simples (au plus 1 corps pour les 3 premiers niveaux)", () => {
  for (const id of ORDER.slice(0, 3)) assert.equal(load(id).roster.length, 1, id);
  const multi = ORDER.filter((id) => load(id).roster.length > 1);
  assert.ok(multi.length >= 4);
  assert.ok(ORDER.indexOf(multi[0]) >= 4, "le premier niveau à plusieurs corps vient après les bases");
});
