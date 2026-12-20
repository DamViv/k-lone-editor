import test from "node:test";
import assert from "node:assert/strict";
import { px, REPRINT_TICKS, MAX_CARCASSES, QUOTA_FADE_TICKS, GAME_RULES, ROBOT_W, ROBOT_H } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { hashState, cloneState } from "../src/core/state.js";
import { createGame, restartLevel, stepGame, canSuicide, startDissolve } from "../src/core/game.js";

const R = (x, y, w, h) => ({ x: px(x), y: px(y), w: px(w), h: px(h) });
const { LEFT, RIGHT, JUMP, SUICIDE } = INPUT;

// Niveau de base : sol plat, porte à droite (x 800..840).
function mk({ spawn = { x: 100, y: 640 }, terrain, exit = R(800, 600, 40, 80) } = {}) {
  return {
    width: px(1280), seed: 5, spawn: { x: px(spawn.x), y: px(spawn.y) }, exit,
    terrain: terrain || [R(0, 680, 1280, 40), R(0, 0, 20, 720), R(1260, 0, 20, 720)],
  };
}
function setup(level = mk()) {
  const events = [];
  const state = createGame(level, events);
  return { level, state, events };
}
function step(c, input = 0) {
  stepGame(c.state, c.level, input, c.events);
  // Invariant vérifié à CHAQUE tick : jamais plus de MAX_CARCASSES carcasses actives.
  const active = c.state.carcasses.filter((k) => k.phase !== "DISSOLVING").length;
  assert.ok(active <= MAX_CARCASSES, `quota dépassé : ${active}`);
}
function run(c, n, input = 0) { for (let i = 0; i < n; i++) step(c, input); }
const ev = (c, type) => c.events.filter((e) => e.type === type);
// Attend l'apparition, l'atterrissage, relâche, puis se suicide (une mort "propre").
function dieOnLanding(c) {
  let g = 0;
  while (!c.state.robot && g++ < 200) step(c, 0);
  g = 0;
  while (!c.state.robot.onGround && g++ < 400) step(c, 0);
  step(c, 0);
  step(c, SUICIDE);
}

test("création : partie en cours, robot au spawn, 0 mort, événement robotSpawned", () => {
  const c = setup();
  assert.equal(c.state.phase, "PLAYING");
  assert.equal(c.state.deaths, 0);
  assert.equal(c.state.robot.x, px(100));
  assert.equal(ev(c, "robotSpawned")[0].first, true);
  assert.equal(canSuicide(c.state), true);
});

test("autodestruction : carcasse, compteur, réimpression lancée", () => {
  const c = setup();
  run(c, 3);
  const { x, y } = c.state.robot;
  step(c, SUICIDE);
  const T = c.state.tick;
  assert.equal(c.state.robot, null);
  assert.equal(c.state.deaths, 1);
  assert.equal(c.state.phase, "REPRINTING");
  assert.equal(c.state.reprintEndTick, T + REPRINT_TICKS);
  assert.equal(c.state.carcasses.length, 1);
  assert.deepEqual([c.state.carcasses[0].x, c.state.carcasses[0].y], [x, y]);
  assert.equal(ev(c, "robotDied")[0].cause, "SELF");
  assert.equal(ev(c, "reprintStarted")[0].endTick, T + REPRINT_TICKS);
  assert.equal(canSuicide(c.state), false);
});

test("réimpression : exactement REPRINT_TICKS ticks sans robot, puis clone actif", () => {
  const c = setup();
  run(c, 3);
  step(c, SUICIDE);
  for (let i = 1; i < REPRINT_TICKS; i++) { step(c, 0); assert.equal(c.state.robot, null, `tick ${i}`); }
  step(c, 0);
  assert.ok(c.state.robot);
  assert.equal(c.state.phase, "PLAYING");
  assert.equal(ev(c, "robotSpawned").at(-1).first, false);
});

test("verrou : autodestruction impossible pendant la réimpression", () => {
  const c = setup();
  run(c, 3);
  step(c, SUICIDE);
  for (let i = 0; i < 11; i++) { step(c, 0); step(c, SUICIDE); } // spam : 22 ticks, tous PENDANT l'impression (24)
  assert.equal(c.state.phase, "REPRINTING");
  assert.equal(c.state.deaths, 1);
  assert.equal(c.state.carcasses.length, 1);
});

test("verrou : SUICIDE maintenu à travers la réimpression ne retue pas le clone", () => {
  const c = setup();
  run(c, 3);
  step(c, SUICIDE);
  run(c, REPRINT_TICKS + 20, SUICIDE); // doigt jamais relâché
  assert.ok(c.state.robot);
  assert.equal(c.state.deaths, 1);
  step(c, 0);                           // relâche
  step(c, SUICIDE);                     // nouvel appui
  assert.equal(c.state.deaths, 2);
});

test("quota : jamais plus de MAX_CARCASSES (3) actives, la plus ancienne part en fondu puis disparaît", () => {
  // Spawn en hauteur : chaque clone tombe sur la pile et meurt dessus (pile verticale, sans chevauchement du spawn).
  const c = setup(mk({ spawn: { x: 100, y: 100 } }));
  for (let i = 0; i < 10; i++) dieOnLanding(c);
  run(c, REPRINT_TICKS + QUOTA_FADE_TICKS + 5);
  assert.equal(c.state.carcasses.length, MAX_CARCASSES);
  assert.equal(c.state.deaths, 10);
  const q = ev(c, "carcassDestroyed").filter((e) => e.reason === "QUOTA");
  assert.equal(q.length, 10 - MAX_CARCASSES);
  // Ce sont bien les 2 plus anciennes (ids croissants) qui ont disparu.
  const ids = c.state.carcasses.map((k) => k.id);
  assert.ok(Math.min(...ids) > Math.max(...q.map((e) => e.id)));
});

test("quota : une carcasse visée par un Nettoyeur (claimedBy) est épargnée si possible", () => {
  const c = setup(mk({ spawn: { x: 100, y: 100 } }));
  for (let i = 0; i < MAX_CARCASSES; i++) dieOnLanding(c);
  c.state.carcasses[0].claimedBy = 77;
  dieOnLanding(c); // mort suivante : quota dépassé
  assert.equal(c.state.carcasses[0].phase, "SOLID");
  assert.equal(c.state.carcasses[1].phase, "DISSOLVING");
});

test("cas limite : spawn bloqué par une carcasse -> la carcasse est recyclée", () => {
  const c = setup(); // spawn au sol
  step(c, SUICIDE);  // mort sur le spawn lui-même
  assert.equal(c.state.carcasses.length, 1);
  run(c, REPRINT_TICKS);
  assert.ok(c.state.robot);
  assert.equal(c.state.carcasses.length, 0);
  assert.equal(c.state.robot.x, px(100));
  assert.equal(ev(c, "carcassDestroyed")[0].reason, "SPAWN_CLEARED");
});

test("cas limite : plusieurs morts dans le même tick -> 1 seule mort comptée", () => {
  const c = setup();
  run(c, 2);
  c.state.robot.y = px(2000);   // hors du monde (chute) ET autodestruction ce tick
  step(c, SUICIDE);
  assert.equal(c.state.deaths, 1);
  assert.equal(ev(c, "robotDied").length, 1);
  assert.equal(ev(c, "robotDied")[0].cause, "SELF"); // la 1re cause appelée gagne
});

test("mort par chute : compte comme mort, ne laisse PAS de carcasse (règle par défaut)", () => {
  const lvl = mk({ terrain: [R(0, 680, 300, 40), R(500, 680, 780, 40), R(0, 0, 20, 720)] }); // fosse 300..500
  const c = setup(lvl);
  let g = 0;
  while (c.state.phase === "PLAYING" && g++ < 400) step(c, RIGHT);
  assert.equal(c.state.deaths, 1);
  assert.equal(c.state.carcasses.length, 0);
  const d = ev(c, "robotDied")[0];
  assert.equal(d.cause, "FALL");
  assert.equal(d.carcassId, null);
  assert.equal(c.state.phase, "REPRINTING");
});

test("mort par chute : avec fallLeavesCarcass=true, une carcasse est créée", () => {
  GAME_RULES.fallLeavesCarcass = true;
  try {
    const lvl = mk({ terrain: [R(0, 680, 300, 40), R(500, 680, 780, 40), R(0, 0, 20, 720)] });
    const c = setup(lvl);
    let g = 0;
    while (c.state.phase === "PLAYING" && g++ < 400) step(c, RIGHT);
    assert.equal(c.state.carcasses.length, 1);
    assert.equal(ev(c, "robotDied")[0].carcassId, c.state.carcasses[0].id);
  } finally { GAME_RULES.fallLeavesCarcass = false; }
});

test("cas limite : une carcasse ne reste jamais DANS la porte", () => {
  const c = setup();
  run(c, 2);
  c.state.robot.x = c.level.exit.x; c.state.robot.y = c.level.exit.y; // robot dans la porte
  step(c, SUICIDE);                                                   // la mort prime sur la victoire
  assert.equal(c.state.deaths, 1);
  assert.equal(c.state.phase, "REPRINTING");
  assert.equal(c.state.carcasses.length, 0);
  assert.equal(ev(c, "carcassDestroyed")[0].reason, "EXIT_CLEARED");
});

test("victoire : atteindre la porte fige la partie, deaths conservé", () => {
  const c = setup();
  run(c, 3);
  step(c, SUICIDE);
  run(c, REPRINT_TICKS);
  // 2e vie : on court vers la porte en sautant par-dessus la carcasse du spawn (recyclée -> pas d'obstacle)
  let g = 0;
  while (c.state.phase !== "WON" && g++ < 500) step(c, RIGHT);
  assert.equal(c.state.phase, "WON");
  assert.equal(c.state.deaths, 1);
  assert.equal(ev(c, "levelWon")[0].deaths, 1);
  assert.equal(canSuicide(c.state), false);
  const h = hashState(c.state);
  run(c, 30, RIGHT | JUMP | SUICIDE);   // plus rien ne bouge
  assert.equal(hashState(c.state), h);
});

test("cas limite : robot debout sur une carcasse qui se dissout -> il tombe, sans mourir", () => {
  const c = setup();
  const k = { id: 50, chassis: "RUNNER", x: px(300), y: px(640), w: px(40), h: px(40), bornTick: 0,
    purgeable: true, immuneUntilTick: 0, claimedBy: null, phase: "SOLID", phaseEndTick: -1 };
  c.state.carcasses.push(k); c.state.nextId = 51;
  c.state.robot.x = px(304); c.state.robot.y = px(300);
  run(c, 120);
  assert.equal(c.state.robot.y + c.state.robot.h, px(640)); // sur la carcasse
  startDissolve(c.state, k, 10, "TEST", c.events);
  run(c, 9);
  assert.equal(c.state.robot.y + c.state.robot.h, px(640)); // toujours solide pendant le fondu
  run(c, 1);                                                 // fin du fondu
  assert.equal(c.state.carcasses.length, 0);
  run(c, 20);
  assert.equal(c.state.robot.y + c.state.robot.h, px(680)); // tombé au sol
  assert.equal(c.state.deaths, 0);
  assert.ok(c.state.robot.alive);
});

test("restartLevel : nouvelle tentative propre", () => {
  const c = setup();
  run(c, 3); step(c, SUICIDE);
  const s2 = restartLevel(c.level);
  assert.equal(s2.deaths, 0);
  assert.equal(s2.carcasses.length, 0);
  assert.equal(s2.tick, 0);
  assert.equal(s2.phase, "PLAYING");
  assert.ok(s2.robot);
});

// --- Déterminisme du gestionnaire de partie -----------------------------------------------
function scriptedInput(t) {
  let i = 0;
  const m = (t >> 5) % 3;
  if (m === 0) i |= RIGHT; else if (m === 1) i |= LEFT;
  if (t % 41 < 2) i |= JUMP;
  if (t % 173 === 172) i |= SUICIDE;
  if (t % 97 < 40) i |= SUICIDE; // maintenu longtemps : teste le verrou
  return i;
}
function simulate(ticks, split = -1) {
  // Niveau avec fosse (pas de sol 560..680), plateformes, porte inatteignable.
  const level = mk({
    exit: R(1100, 100, 40, 80),
    terrain: [R(0, 680, 560, 40), R(680, 680, 600, 40), R(0, 0, 20, 720), R(1260, 0, 20, 720), R(300, 560, 120, 20), R(800, 520, 120, 20)],
  });
  const events = [];
  let state = createGame(level, events);
  for (let t = 0; t < ticks; t++) {
    if (t === split) state = cloneState(state);
    stepGame(state, level, scriptedInput(t), events);
  }
  return { state, events };
}

test("déterminisme : 3000 ticks x5 = même état ET mêmes événements", () => {
  const hs = new Set();
  for (let i = 0; i < 5; i++) { const r = simulate(3000); hs.add(hashState({ s: r.state, e: r.events })); }
  assert.equal(hs.size, 1);
});

test("clone en cours de partie : même résultat final", () => {
  assert.equal(hashState(simulate(3000, 1234).state), hashState(simulate(3000).state));
});

test("déterminisme : hash de référence (golden)", () => {
  const r = simulate(3000);
  assert.equal(hashState({ s: r.state, e: r.events }), GOLDEN);
});
// Scénario : 37 morts, 7 carcasses finales, 194 événements. Si ça change, la logique de partie a changé.
// Phase 4 bis (carcasses dynamiques : chute + poussée) : 1536651415 -> 1917743911, changement VOULU.
// Brique "mécaniques réactives" : 1917743911 -> 4166596770 (nouveaux champs d'état + événement landed) ;
// sans eux le hash est resté 1917743911 (vérifié).
// Corps multiples + quota de 3 : 4166596770 -> 1571802548. Avec le quota remis à 8 et les nouveaux champs
// retirés, le hash est resté 4166596770 (vérifié) : seul le quota (voulu) a changé le comportement.
// événement carcassDestroyed enrichi du type de corps (vérifié : hash d'origine retrouvé sans ce champ) : 1571802548 -> 2695934504.
// champ d'état prevSelect (choix direct du corps) ; vérifié : hash d'origine retrouvé sans ce champ : 2695934504 -> 2094383157.
// champs d'état printer/prevPrinter (choix de l'imprimante) ; vérifié : valeur d'origine retrouvée sans eux : 2094383157 -> 2506693652.
// réimpression 24 -> 54 ticks (0,9 s) ; vérifié : en remettant 24 ticks, la valeur précédente réapparaît : 2506693652 -> 2047049396.
// champs d'état transit / gateLock (portails et inverseurs) ; vérifié : valeur d'origine retrouvée sans eux : 2047049396 -> 1972709647.
// physique nerveuse (course 3,5 px/tick, gravité de descente 0,875, saut variable, réimpression 0,6 s) ; aucun champ d'état ajouté (forme de l'état comparée à l'ancienne version : identique) : 1972709647 -> 2205316445.
// poids de poussée (13/12/2026 ; aucun champ d'état ajouté) : comparé tick par tick avec l'ancien moteur (agent/equipe), le 1er état différent est au pas 428,
// pendant une poussée modifiée ; les 20 poussées modifiées plus tôt (dès le pas 249 : un COUREUR pousse 2 cadavres de COUREUR,
// le 2e est bloqué, 3 + 3 > 3) n'avaient aucun effet sur l'état (file déjà bloquée). Aucune autre différence : 2205316445 -> 2114925868.
const GOLDEN = 2114925868;
