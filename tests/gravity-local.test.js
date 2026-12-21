// SENS PAR CORPS (21/12/2026, docs/ETUDE-INVERSEUR-LOCAL.md, src/core/sense.js) : inverseur LOCAL, stations au sol et au plafond.
// Salles construites en mémoire (aucun niveau du dépôt joué). Chaque règle a son DÉFAUT RÉINTRODUIT (copie du moteur) que le test
// voit ; chaque lecture devenue « par corps » a un mutant (retour au sens du NIVEAU) vu par au moins un scénario mêlant les sens.
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";
import { FLIP_ROOM, INVERTER_ROOM, PORTAL_STATIONS } from "./helpers/gravity-rooms.js";

const real = await engine();
const [L, R, J, X, SW] = [1, 2, 4, 8, 16];
const PRINT_B = 1024 | 32;                                      // station n°2 (B), 1er corps
const px = (n) => n * 16;
const rep = (n, m) => Array(n).fill(m);
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 780, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 760, h: 80 }, { x: 20, y: 0, w: 760, h: 40 }];
const EMPTY = { triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };
const PAD = (id, x, params = {}) => ({ id, type: "INVERTER", rect: { x, y: 632, w: 44, h: 8 }, params });
/** Salle de 800 px, plafond (dessous à y 40) : station A au sol (x 80), station B AU PLAFOND (x 300) ; `traps` au choix. */
const room = (traps = [], extra = {}) => ({
  id: "sens-par-corps", width: 800, seed: 1, maxCarcasses: 4, budget: { total: 4 }, exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: WALLS, ...EMPTY,
  stations: [{ id: "A", x: 80, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 300, y: 40, bodies: ["RUNNER"], pre: "RUNNER", gravity: -1 }],
  traps, ...extra,
});
/** Partie neuve, puis `inputs` ; `hack(s)` modifie l'état de départ (positions, sens) pour poser une scène. */
function play(E, json, inputs, hack) {
  const level = E.buildLevel(json), s = E.createGame(level, []);
  if (hack) hack(s, level);
  for (const m of inputs) E.stepGame(s, level, m, []);
  return { s, level };
}
/** Le robot vivant à l'envers (inv), contrôlé ou en veille. */
const B = (s) => [s.robot, ...s.others].find((o) => o && o.inv);

// ------------------------------------------------------------------ 1. station au plafond, commandes du robot contrôlé
function ceilingStation(E) {
  let { s } = play(E, room(), rep(40, 0));
  assert.ok(!s.robot.inv && s.gravityDir === 1, "robot de A : sens du niveau");
  assert.ok(B(s), "robot de B (station au plafond) : inv");
  assert.equal(B(s).y, px(40), `il reste collé au plafond : y ${B(s).y / 16}`);
  ({ s } = play(E, room(), [SW, 0, ...rep(20, R)]));
  assert.ok(s.robot.inv && s.robot.x < px(300), `commandes ◀ ▶ selon le robot contrôlé (à l'envers) : x ${s.robot.x / 16}`);
  ({ s } = play(E, room(), [SW, 0, ...rep(4, J), ...rep(6, 0)]));
  assert.ok(s.robot.y > px(40), "son saut l'éloigne du plafond");
  ({ s } = play(E, room(), [SW, 0, ...rep(4, J), ...rep(60, 0)]));
  assert.equal(s.robot.y, px(40), "puis il retombe au plafond");
}
test("station au plafond : robot imprimé à l'envers (inv), collé au plafond ; commandes et saut selon SON sens", () => ceilingStation(real));

// ------------------------------------------------------------------ 2. impression à la station du plafond
function ceilingPrint(E) {
  const { s } = play(E, room(), [SW, 0, ...rep(40, L), X, ...rep(4, 0), PRINT_B, ...rep(60, 0)]);
  const fresh = B(s);
  assert.ok(fresh && s.stations[1].robot === fresh.id, "le robot réimprimé à la station du plafond est aussi à l'envers");
  assert.equal(fresh.y, px(40), "il naît collé au plafond");
}
test("station au plafond : un robot imprimé pendant la partie y naît à l'envers", () => ceilingPrint(real));

// ------------------------------------------------------------------ 3. deux corps opposés face à face : solides, sans portage, toujours dégageables
const faceToFace = (s) => { const a = s.robot, b = B(s); a.x = b.x = px(400); a.y = px(300); b.y = px(340); a.onGround = b.onGround = false; };
function opposite(E) {
  let { s } = play(E, room(), rep(20, 0), faceToFace);
  assert.equal(s.robot.y + s.robot.h, B(s).y, "bloqués EN L'AIR, appuyés l'un sur l'autre");
  assert.equal(s.robot.y, px(300));
  ({ s } = play(E, room(), [SW, 0, ...rep(20, L)], faceToFace));
  const other = [s.robot, ...s.others].find((o) => o && !o.inv);
  assert.equal(other.x, px(400), "le robot de l'autre sens n'est pas porté");
  ({ s } = play(E, room(), rep(40, R), faceToFace));
  assert.equal(s.robot.y + s.robot.h, px(640), "dégagé de côté, il tombe au sol");
  assert.equal(B(s).y, px(40), "et l'autre remonte au plafond");
  ({ s } = play(E, room(), [X, ...rep(10, 0)], faceToFace));
  assert.equal(s.carcasses[0].y + s.carcasses[0].h, B(s).y, "⏻ : sa carcasse reste appuyée sur l'autre, qui ne la porte pas");
  ({ s } = play(E, room(), [X, 0, ...rep(40, R)], faceToFace));
  assert.equal(B(s).y, px(40), "l'autre, repris en main, se dégage de côté et remonte au plafond");
  assert.ok(s.carcasses.length === 1 && s.carcasses[0].y + s.carcasses[0].h === px(640));
}
test("sens opposés : deux corps face à face se bloquent en l'air sans se porter ; de côté ou par ⏻, ils se dégagent toujours", () => opposite(real));

// ------------------------------------------------------------------ 4. inverseur LOCAL : le robot et ce qu'il porte, en bloc
const rider = (s) => { const b = B(s); delete b.inv; b.x = s.robot.x; b.y = s.robot.y - b.h; b.onGround = true; };
function localFlip(E) {
  const { s } = play(E, room([PAD("L", 450, { scope: "LOCAL" })]), [...rep(110, R), ...rep(60, 0)], rider);
  assert.equal(s.gravityDir, 1, "le niveau ne se retourne pas");
  const b = s.others[0];
  assert.ok(s.robot.inv && b.inv, "le robot ET ce qu'il porte se retournent");
  // option A (comme l'inverseur total) : la pile garde sa forme ; le passager arrive contre le plafond, le robot sous lui
  assert.equal(b.y, px(40), `le passager au plafond (y ${b.y / 16})`);
  assert.equal(s.robot.y, b.y + b.h, "le robot, collé sous lui");
}
test("inverseur LOCAL : seuls le robot contrôlé et sa pile se retournent, en bloc", () => localFlip(real));

// ------------------------------------------------------------------ 4 bis. inverseur LOCAL au plafond, franchi par un robot À L'ENVERS qui porte
const CEIL_PAD = (id, x, params) => ({ id, type: "INVERTER", rect: { x, y: 40, w: 44, h: 8 }, params: { dir: "DOWN", ...params } });
const invRider = (s) => { const a = s.robot, b = s.others[0]; a.inv = true; a.x = b.x; a.y = b.y + b.h; a.onGround = true; };
function localFromCeiling(E) {
  const { s } = play(E, room([CEIL_PAD("L", 450, { scope: "LOCAL" })]), [SW, 0, ...rep(110, L), ...rep(80, 0)], invRider);
  const all = [s.robot, ...s.others];
  assert.equal(s.gravityDir, 1);
  assert.ok(all.every((b) => !b.inv), "le robot à l'envers et son passager reviennent au sens du niveau");
  assert.ok(all.every((b) => b.y + b.h >= px(560)), `et redescendent ensemble au sol : ${all.map((b) => b.y / 16)}`);
}
test("inverseur LOCAL au plafond : un robot à l'envers et ce qu'il porte reviennent au sens du niveau, en bloc", () => localFromCeiling(real));

// ------------------------------------------------------------------ 5. inverseur TOTAL : tout se retourne, l'écart est conservé
function totalKeepsGap(E) {
  const level = E.buildLevel(room([PAD("T", 450)])), s = E.createGame(level, []);
  let fastest = 0;
  for (const m of [...rep(110, R), ...rep(150, 0)]) { E.stepGame(s, level, m, []); assert.ok(B(s), `tick ${s.tick} : le robot de B a perdu son sens (inv)`); fastest = Math.max(fastest, Math.abs(B(s).vy)); }
  assert.ok(fastest <= px(14), `chute du corps à l'envers limitée à sa vitesse maximale : ${fastest / 16} px/tick`);
  assert.equal(s.gravityDir, -1, "le niveau se retourne");
  assert.ok(!s.robot.inv && s.robot.y === px(40), "le robot de A monte au plafond");
  assert.ok(B(s).inv && B(s).y + B(s).h === px(640), "celui de B, à l'envers du niveau, descend au sol : l'écart est conservé");
}
test("inverseur TOTAL : chaque corps se retourne, l'écart est conservé", () => totalKeepsGap(real));

// ------------------------------------------------------------------ 6. carcasse : elle garde le sens du robot mort
function carcassKeepsSense(E) {
  const { s } = play(E, room(), [SW, 0, ...rep(10, L), X, ...rep(40, 0)]);
  const c = s.carcasses[0];
  assert.ok(c && c.inv, "la carcasse garde inv");
  assert.equal(c.y, px(40), "elle reste au plafond");
}
test("carcasse d'un robot à l'envers : elle garde son sens (inv) et reste au plafond", () => carcassKeepsSense(real));

// ------------------------------------------------------------------ 7. un robot PORTÉ ne déclenche pas un inverseur posé
test("robot PORTÉ au-dessus d'un inverseur posé sur le sol : il ne le touche pas, rien ne se retourne", () => {
  const { s } = play(real, room([PAD("L", 450, { scope: "LOCAL" })]), [SW, 0, ...rep(60, 0)], (st) => {
    const b = B(st); delete b.inv; st.robot.x = px(450 + 10); st.robot.y = px(600); b.x = st.robot.x; b.y = st.robot.y - b.h;
  });
  assert.ok(!s.transit && !s.robot.inv && s.others.every((o) => !o.inv), "aucun passage : seule la pastille touchée par le robot contrôlé déclenche");
});

// ------------------------------------------------------------------ 8. règle 3 : sans inverseur local ni stations de sens différents, `inv` n'apparaît jamais
function neverInv(E) {
  for (const json of [FLIP_ROOM, INVERTER_ROOM, PORTAL_STATIONS]) {
    const level = E.buildLevel(json), s = E.createGame(level, []);
    const script = [...rep(60, R), J, ...rep(30, R), SW, ...rep(40, L), X, ...rep(40, 0), 512 | 32, ...rep(60, R)];
    for (const m of script) {
      E.stepGame(s, level, m, []);
      for (const b of [s.robot, ...(s.others || []), ...s.carcasses]) if (b) assert.equal("inv" in b, false, `${json.id} : champ inv apparu au tick ${s.tick}`);
    }
  }
}
test("règle 3 : sans inverseur local ni stations de sens différents, le champ inv n'apparaît jamais (état et hashes d'avant)", () => neverInv(real));

// ------------------------------------------------------------------ chargeur
test("chargeur : scope LOCAL ou TOTAL ; refus : valeur inconnue, scope hors INVERTER, LOCAL à un robot, LOCAL ou stations de sens différents avec le fil ou les boucles", () => {
  const ok = (j) => real.buildLevel(j), bad = (j, re) => assert.throws(() => real.buildLevel(j), re);
  ok(room([PAD("L", 450, { scope: "LOCAL" })]));
  ok(room([PAD("T", 450, { scope: "TOTAL" })]));
  bad(room([PAD("L", 450, { scope: "MOITIE" })]), /scope inconnu/);
  bad(room([{ id: "P", type: "SPIKES", rect: { x: 450, y: 620, w: 40, h: 20 }, params: { scope: "LOCAL" } }]), /n'existe que pour un INVERTER/);
  const solo = { id: "solo", width: 800, entry: { x: 80, y: 600 }, exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: WALLS, ...EMPTY, traps: [PAD("L", 450, { scope: "LOCAL" })] };
  bad(solo, /demande plusieurs robots/);
  bad({ ...room(), tether: { length: 400 } }, /stations au sol et au plafond : pas encore avec le fil/);
  bad({ ...room(), loops: {} }, /stations au sol et au plafond : pas encore avec les boucles/);
  const same = room([PAD("L", 450, { scope: "LOCAL" })]); delete same.stations[1].gravity; same.stations[1].y = 600;
  bad({ ...same, tether: { length: 400 } }, /scope LOCAL pas encore avec le fil/);
});

// ------------------------------------------------------------------ défauts réintroduits (règles)
const DEFECTS = [
  ["pas de portage entre sens opposés", opposite, [["load.js", "    if (!b.inv !== !rider.inv) continue;                   // SENS PAR CORPS : deux corps de sens opposés ne se portent jamais\n", ""]]],
  ["local : la pile ne se retourne pas", localFlip, [["gates.js", "for (const b of [robot, ...kept.map((k) => k[0])]) {", "for (const b of [robot]) {"]]],
  ["local traité comme total", localFlip, [["gates.js", "if (flipped && !tr.local) state.gravityDir = -state.gravityDir;", "if (flipped) state.gravityDir = -state.gravityDir;"]]],
  ["carcasse sans son sens", carcassKeepsSense, [["robot.js", "    ...(robot.inv ? { inv: true } : {}),   // SENS PAR CORPS : la carcasse garde le sens du robot mort\n", ""]]],
  ["inv écrit partout (règle 3)", neverInv, [["sense.js", "if (dir === state.gravityDir) delete body.inv; else body.inv = true;", "body.inv = dir !== state.gravityDir;"]]],
  ["écart non conservé par l'inverseur total", totalKeepsGap, [["gates.js", "    if (flipped && !tr.local) afterGravityChange(state, events);", "    if (flipped && !tr.local) { afterGravityChange(state, events); for (const o of state.others) delete o.inv; }"]]],
];
for (const [name, check, patches] of DEFECTS) {
  test(`défaut réintroduit « ${name} » : vu`, async () => { const M = await mutant("local-" + name.replace(/\W+/g, "-"), patches); assert.throws(() => check(M)); });
}

// ------------------------------------------------------------------ lectures « par corps » : chaque mutant (sens du NIVEAU) est vu
const PER_BODY = [
  ["robot-gravite", ceilingStation, ["robot.js", "robot.vy += (rising ? GRAVITY : GRAVITY_FALL) * dirOf(state, robot);", "robot.vy += (rising ? GRAVITY : GRAVITY_FALL) * state.gravityDir;"]],
  ["robot-saut", ceilingStation, ["robot.js", "    robot.vy = -dirOf(state, robot) * jumpV;", "    robot.vy = -state.gravityDir * jumpV;"]],
  ["robot-appui", ceilingStation, ["robot.js", "robot.onGround = isGrounded(robot, dirOf(state, robot), solids);", "robot.onGround = isGrounded(robot, state.gravityDir, solids);"]],
  ["robot-chute-max", totalKeepsGap, ["robot.js", "if (robot.vy * dirOf(state, robot) > maxFall) robot.vy = dirOf(state, robot) * maxFall;", "if (robot.vy * state.gravityDir > maxFall) robot.vy = state.gravityDir * maxFall;"]],
  ["commandes", ceilingStation, ["game.js", "if (dirOf(state, state.robot) < 0) input = swapLeftRight(input);", "if (state.gravityDir < 0) input = swapLeftRight(input);"]],
  ["station-pose-depart", ceilingStation, ["stations.js", "const dir = stationDir(state, level, i), bot = makeBot(id, s.pre, s.spawn, dir);", "const dir = state.gravityDir, bot = makeBot(id, s.pre, s.spawn, dir);"]],
  ["station-pose-impression", ceilingPrint, ["stations.js", "const dir = stationDir(state, level, i), bot = makeBot(state.nextId, st.print.chassis, level.stations[i].spawn, dir);", "const dir = state.gravityDir, bot = makeBot(state.nextId, st.print.chassis, level.stations[i].spawn, dir);"]],
  ["carcasses-sens", carcassKeepsSense, ["carcasses.js", "GAME_RULES.carcassFollowsPlayerGravity || state.others ? dirOf(state, c) : 1", "GAME_RULES.carcassFollowsPlayerGravity || state.others ? state.gravityDir : 1"]],
  ["passagers-ridersOn", localFromCeiling, ["load.js", "supportOf(bodies, r, dirOf(state, r)) === body", "supportOf(bodies, r, state.gravityDir) === body"]],
  ["inverseur-sens-robot", localFromCeiling, ["gates.js", "if (dirOf(state, robot) === g.gravity) continue;", "if (state.gravityDir === g.gravity) continue;"]],
  ["inverseur-arrivee", localFromCeiling, ["gates.js", "const flipped = dirOf(state, robot) !== tr.gravity;", "const flipped = state.gravityDir !== tr.gravity;"]],
];
for (const [name, check, patch] of PER_BODY) {
  test(`lecture par corps « ${name} » : le retour au sens du niveau est vu`, async () => { const M = await mutant("corps-" + name, [patch]); assert.throws(() => check(M)); });
}
