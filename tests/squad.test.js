// ROBOTS MULTIPLES (prototype, champ de niveau facultatif `squad`) : plusieurs robots vivants, un seul contrôlé, SWAP pour changer.
// Règles décidées le 12/12/2026 : le Warden tue au contact tout robot vivant ; victoire dès qu'un robot vivant est dans la porte ;
// un robot en veille qui meurt laisse une carcasse comptée dans le quota ; réimpression seulement quand plus aucun robot ne vit.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { hashState } from "../src/core/state.js";
import { replay, unrle } from "../src/core/replay.js";
import { solveLife, proveImpossible, goals } from "../tools/solver.js";
import { exportLevelText, parseLevelText } from "../src/platform/custom.js";

const SUB = 16;
const raw = (id) => JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8"));
const campaign = JSON.parse(fs.readFileSync(new URL("../levels/campaign.json", import.meta.url), "utf8"));
/** Salle plate de 640 px, départ à x=40 ; `extra` complète ou remplace les champs. */
const room = (extra = {}) => ({ id: "sq", width: 640, seed: 1, entry: { x: 40, y: 600 }, exit: { x: 580, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 640, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 620, y: 0, w: 20, h: 640 }], ...extra });
function play(json) {
  const lv = buildLevel(json), ev = [], st = createGame(lv, ev);
  return { lv, st, ev, tick: (m = 0, n = 1) => { for (let k = 0; k < n; k++) stepGame(st, lv, m, ev); } };
}

// ===================== HASHES DE RÉFÉRENCE INCHANGÉS =====================
test("squad : aucun niveau existant (hors essais à plusieurs robots) n'a `squad`, et leur état n'a JAMAIS de champ `others` (au départ comme à la fin de la solution)", () => {
  for (const id of campaign.order) {
    if (id === "essai-duo-01" || id === "essai-duo-02" || id === "essai-boucle-01" || id === "essai-gravite-02") continue;   // essais à plusieurs robots (boucle : squad + loops ; gravite-02 : squad, inverseur, portail)
    const lv = buildLevel(raw(id));
    if (lv.stations) { assert.ok(id.startsWith("essai-station-") || id.startsWith("essai-fil-") || id.startsWith("essai-gravite-") || id.startsWith("essai-local-"), `${id} : seuls les essais ont des stations`); continue; }   // robots multiples par stations
    assert.equal("squad" in lv, false, id);
    assert.equal("others" in createGame(lv), false, id);
    assert.equal("others" in replay(lv, lv.meta.declaredSolution).state, false, id);
  }
});

test("squad : retirer `others` de l'état redonne EXACTEMENT le hash d'une partie à un seul robot (départ, puis 30 ticks de course)", () => {
  const duo = raw("essai-duo-01"), solo = { ...duo }; delete solo.squad;
  const a = play(duo), b = play(solo);
  for (const n of [0, 30]) {
    a.tick(INPUT.RIGHT, n); b.tick(INPUT.RIGHT, n);
    const s = JSON.parse(JSON.stringify(a.st)); delete s.others;
    assert.equal(hashState(s), hashState(b.st), `après ${n} ticks`);
    assert.notEqual(hashState(a.st), hashState(b.st), "avec others, l'état est bien différent");
  }
});

// ===================== CHARGEMENT =====================
test("squad : chargé seulement s'il est valide ; portails (G4), inverseurs, GRAVITY_FLIP et imprimante au plafond permis ; portails refusés avec les boucles ; gardé par l'import des niveaux perso", () => {
  assert.deepEqual(buildLevel(room({ squad: [{ chassis: "SHIELD", x: 200, y: 600 }] })).squad, [{ chassis: "SHIELD", x: 200 * SUB, y: 600 * SUB }]);
  for (const bad of [[], [{ chassis: "NOPE", x: 1, y: 1 }], [{ chassis: "RUNNER", x: 630, y: 600 }], [{ chassis: "RUNNER", y: 600 }], {}])
    assert.throws(() => buildLevel(room({ squad: bad })), /squad/, JSON.stringify(bad));
  const sq = [{ chassis: "RUNNER", x: 200, y: 600 }];
  // 19/12/2026 (G3) : GRAVITY_FLIP permis avec plusieurs robots (tout le niveau se retourne) ; G4 : portails permis, sauf avec les boucles
  assert.doesNotThrow(() => buildLevel(room({ squad: sq, traps: [{ id: "G", type: "GRAVITY_FLIP", params: {} }] })));
  // 19/12/2026 (gravité signée) : imprimante au plafond PERMISE avec plusieurs robots (tout le niveau à l'envers)
  assert.equal(buildLevel(room({ squad: sq, entry: { x: 40, y: 400, gravity: -1 } })).printers[0].gravity, -1);
  const portals = [{ id: "P", type: "PORTAL", rect: { x: 300, y: 600, w: 40, h: 40 }, params: { pair: "Q" } }, { id: "Q", type: "PORTAL", rect: { x: 500, y: 600, w: 40, h: 40 }, params: {} }];
  assert.doesNotThrow(() => buildLevel(room({ squad: sq, traps: portals })));
  assert.throws(() => buildLevel(room({ squad: sq, traps: portals, loops: { maxTicks: 120 } })), /loops : portails refusés avec les boucles/);
  const doc = raw("essai-duo-01"), r = parseLevelText(exportLevelText(doc));
  assert.equal(r.ok, true, r.error); assert.equal(r.validated, true); assert.deepEqual(r.doc.squad, doc.squad);
});

// ===================== CONTRÔLE ET PHYSIQUE =====================
test("squad : SWAP (E / Tab) change de robot ; seul le robot contrôlé obéit, l'autre reste en place ; garder SWAP ne change qu'une fois", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 300, y: 600 }] }));
  g.tick(0, 5);
  const a = g.st.robot.id, b = g.st.others[0].id, ax = g.st.robot.x;
  g.tick(INPUT.SWAP, 10);                                    // tenu 10 ticks : un seul changement (front montant)
  assert.equal(g.st.robot.id, b); assert.equal(g.st.others[0].id, a);
  assert.equal(g.ev.filter((e) => e.type === "robotSwitched").length, 1);
  const bx = g.st.robot.x;
  g.tick(INPUT.RIGHT, 20);
  assert.ok(g.st.robot.x > bx, "le robot contrôlé avance");
  assert.equal(g.st.others[0].x, ax, "le robot en veille ne bouge pas");
  g.tick(0); g.tick(INPUT.SWAP);
  assert.equal(g.st.robot.id, a, "retour au premier");
});

test("squad : garder SAUT enfoncé pendant le changement ne fait PAS sauter le robot qu'on prend (il faut relâcher puis rappuyer)", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 300, y: 600 }] }));
  g.tick(0, 30); g.tick(INPUT.JUMP, 3);
  g.tick(INPUT.JUMP | INPUT.SWAP, 10);
  assert.equal(g.st.robot.id, -1); assert.equal(g.st.robot.onGround, true); assert.equal(g.st.robot.y, 600 * SUB, "il ne saute pas");
  g.tick(0); g.tick(INPUT.JUMP, 3);
  assert.ok(g.st.robot.y < 600 * SUB, "relâcher puis rappuyer : il saute");
});

test("squad : un robot en veille TOMBE comme les autres, et il est SOLIDE (le robot contrôlé bute contre lui)", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 200, y: 450 }] }));
  g.tick(0, 60);
  assert.equal(g.st.others[0].y, 600 * SUB, "posé au sol");
  assert.equal(g.st.others[0].onGround, true);
  g.tick(INPUT.RIGHT, 80);
  assert.equal(g.st.robot.x + g.st.robot.w, g.st.others[0].x, "arrêté pile contre lui");
});

test("squad : PORTAGE : un robot en veille debout sur la tête du robot contrôlé suit son déplacement", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 40, y: 520 }] }));
  g.tick(0, 30);
  assert.equal(g.st.others[0].y + g.st.others[0].h, g.st.robot.y, "posé sur sa tête");
  const dx0 = g.st.others[0].x - g.st.robot.x;
  g.tick(INPUT.RIGHT, 40);
  assert.ok(g.st.robot.x > 150 * SUB);
  assert.equal(g.st.others[0].x - g.st.robot.x, dx0, "le passager a suivi exactement");
  assert.equal(g.st.others[0].y + g.st.others[0].h, g.st.robot.y, "toujours sur sa tête");
});

test("squad : un robot en veille appuie sur une plaque (la porte reste ouverte)", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 300, y: 600 }],
    traps: [{ id: "D", type: "DOOR", rect: { x: 500, y: 380, w: 20, h: 260 }, params: {} }],
    plates: [{ id: "A", rect: { x: 300, y: 634, w: 40, h: 6 }, links: [{ id: "D", mode: "HOLD" }] }] }));
  g.tick(0, 40);
  assert.equal(g.st.plates[0].pressed, true); assert.equal(g.st.traps[0].state, "OPEN");
});

// ===================== MORTS =====================
test("squad : un robot en veille meurt sur des pointes : carcasse comptée (morts, quota), le contrôle ne change pas, pas de réimpression", () => {
  const g = play(room({ maxCarcasses: 1, squad: [{ chassis: "RUNNER", x: 300, y: 500 }, { chassis: "RUNNER", x: 400, y: 500 }],
    traps: [{ id: "S", type: "SPIKES", rect: { x: 280, y: 620, w: 180, h: 20 }, params: {} }] }));
  const me = g.st.robot.id;
  g.tick(0, 60);
  assert.equal(g.st.others.length, 0); assert.equal(g.st.deaths, 2); assert.equal(g.st.robot.id, me); assert.equal(g.st.phase, "PLAYING");
  assert.equal(g.ev.filter((e) => e.type === "robotDied" && e.idle && e.cause === "TRAP").length, 2);
  assert.ok(g.ev.some((e) => e.type === "carcassDissolving" && e.reason === "QUOTA"), "quota de 1 : la plus ancienne est évincée");
});

test("squad : le Warden tue au contact un robot en veille (carcasse) ; il ne vise jamais que le robot contrôlé ou les carcasses", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 300, y: 600 }],
    cleaners: [{ id: "W", behavior: "WARDEN", home: { x: 480, y: 588 }, detectionRadius: 500 }] }));
  const targets = new Set();
  for (let k = 0; k < 400 && g.st.others.length; k++) { g.tick(0); targets.add(g.st.cleaners[0].targetId); }
  assert.equal(g.st.others.length, 0, "le robot en veille est mort");
  const d = g.ev.find((e) => e.type === "robotDied");
  assert.equal(d.cause, "WARDEN"); assert.equal(d.idle, true); assert.ok(d.carcassId > 0, "il laisse une carcasse");
  assert.ok([...targets].every((t) => t === null || t === -1 || t > 0), "cibles : rien, le robot contrôlé (-1) ou une carcasse");
});

test("squad : une porte qui se referme écrase un robot en veille (sans carcasse, compté)", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 300, y: 600 }],
    traps: [{ id: "D", type: "DOOR", rect: { x: 300, y: 380, w: 20, h: 260 }, params: {} }],
    plates: [{ id: "A", rect: { x: 50, y: 634, w: 20, h: 6 }, links: [{ id: "D", mode: "HOLD" }] }] }));   // le robot de départ la tient ; collé au mur, il la lâche
  g.tick(0, 10); g.tick(INPUT.LEFT, 30); g.tick(0, 60);
  const d = g.ev.find((e) => e.type === "robotDied");
  assert.equal(d.cause, "DOOR_CRUSH"); assert.equal(d.idle, true); assert.equal(d.carcassId, null);
  assert.equal(g.st.deaths, 1); assert.equal(g.st.carcasses.length, 0);
});

test("squad : le robot contrôlé meurt : on prend le robot vivant suivant (pas de réimpression) ; le dernier mort : réimpression, ou LOST avec une équipe", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 300, y: 600 }] }));
  g.tick(0, 5); g.tick(INPUT.SUICIDE);
  assert.equal(g.st.phase, "PLAYING"); assert.equal(g.st.robot.id, -1); assert.equal(g.st.deaths, 1); assert.equal(g.st.others.length, 0);
  g.tick(0); g.tick(INPUT.SUICIDE);
  assert.equal(g.st.phase, "REPRINTING", "plus personne : réimpression comme avant");
  const t = play(room({ team: { mode: "FREE", bodies: ["RUNNER"] }, squad: [{ chassis: "RUNNER", x: 300, y: 600 }] }));
  t.tick(0, 5); t.tick(INPUT.SUICIDE); t.tick(0); t.tick(INPUT.SUICIDE);
  assert.equal(t.st.phase, "LOST");
});

test("squad : victoire dès qu'UN robot vivant est dans la porte, même en veille", () => {
  const g = play(room({ squad: [{ chassis: "RUNNER", x: 588, y: 600 }] }));
  g.tick(0, 3);
  assert.equal(g.st.phase, "WON");
});

// ===================== LE NIVEAU DE DÉMONSTRATION =====================
test("essai-duo-01 : sa solution déclarée gagne, sans mort, en changeant de robot ; les DEUX robots bougent", () => {
  const lv = buildLevel(raw("essai-duo-01"));
  const r = replay(lv, lv.meta.declaredSolution);
  assert.equal(r.phase, "WON"); assert.equal(r.deaths, 0);
  assert.ok(unrle(lv.meta.declaredSolution).filter((m, i, a) => m & INPUT.SWAP && !(a[i - 1] & INPUT.SWAP)).length >= 3, "au moins 3 changements");
  assert.notEqual(r.state.others[0].x, lv.squad[0].x, "le robot de départ en veille a bougé");
});

test("essai-duo-01 : sans changer de robot, aucune solution dans un budget de 700 000 nœuds (rapide ; la PREUVE est la version longue)", () => {
  const lv = buildLevel(raw("essai-duo-01"));
  const r = solveLife({ state: createGame(lv), level: lv, goal: goals.exit(), maxNodes: 700000 });
  assert.equal(r.inputs, null);
});

// Preuve longue (4,75 millions d'états, ~60 s ; la clé du solveur distingue depuis le 13/12/2026 la position des robots en veille,
// que le robot contrôlé peut pousser : l'ancienne preuve à 700 000 nœuds les confondait).
test("essai-duo-01 : AUCUNE solution à un seul robot : sans jamais changer de robot, la sortie est inatteignable (tout exploré)", { skip: !process.env.SLOW_PROOFS && "preuve longue (~60 s) : lancer avec SLOW_PROOFS=1" }, () => {
  const lv = buildLevel(raw("essai-duo-01"));
  const r = solveLife({ state: createGame(lv), level: lv, goal: goals.exit(), maxNodes: 6000000 });
  assert.equal(r.inputs, null); assert.equal(r.exhausted, true);
});

// Preuve longue (3,4 millions d'états, ~20 s) : à la demande (PowerShell) :
//   $env:SLOW_PROOFS=1; $env:NODE_OPTIONS="--max-old-space-size=14000"; node --test tests/squad.test.js
test("essai-duo-01 : se sacrifier sur la plaque A ne suffit pas : le second robot, seul derrière la porte, n'atteint pas le rebord (tout exploré)", { skip: !process.env.SLOW_PROOFS && "preuve longue (~20 s) : lancer avec SLOW_PROOFS=1" }, () => {
  const lv = buildLevel(raw("essai-duo-01"));
  const p = proveImpossible(lv, [{ goal: goals.plate(0) }, { goal: goals.exit(), search: { maxNodes: 4000000 } }]);
  assert.equal(p.impossible, true, p.reason);
});
