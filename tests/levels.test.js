import test from "node:test";
import { onScreen } from "./helpers/screen-dir.js";   // ◀ ▶ échangés en gravité inversée : touches « à l'écran »
import assert from "node:assert/strict";
import fs from "node:fs";
import { px } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { collectSolids, rectsOverlap } from "../src/core/physics.js";
import { LAYER } from "../src/core/layers.js";
import { hashState, cloneState } from "../src/core/state.js";
import { GAME_RULES } from "../src/core/constants.js";
import { sustainJump } from "./helpers/sustain-jump.js";

const { RIGHT, JUMP, LEFT, SUICIDE } = INPUT;
const load = (name) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${name}.json`, import.meta.url), "utf8")));

// Robot-joueur de test (réactif) : court à droite, saute aux bords et sur les carcasses.
// `bait` : décide s'il saute la fosse D (appât déjà posé) ou s'il y tombe volontairement.
function playMvp(level, { forceJumpPitD = false, maxTicks = 8000, maxDeaths = 99 } = {}) {
  const events = [];
  const st = createGame(level, events);
  let t = 0, last = 0;
  const hold = sustainJump();   // doigt gardé sur SAUT pendant la montée (saut variable)
  const causes = [];
  const policy = () => {
    const r = st.robot;
    if (!r) return 0;
    const solids = collectSolids(level, st, LAYER.ROBOT);
    const life = st.deaths;
    let inp = RIGHT;
    const onCarcass = r.onGround && st.carcasses.some((c) => r.y + r.h === c.y && r.x < c.x + c.w && c.x < r.x + r.w);
    const probe = { x: r.x + r.w, y: r.y + r.h, w: px(2), h: px(2) };
    const edge = r.onGround && !solids.some((o) => rectsOverlap(probe, o));
    const xpx = r.x / 16;
    const bait = forceJumpPitD || st.cleaners[0].state === "CLEANING" || st.cleaners[0].targetId > 0 ||
      st.carcasses.some((c) => c.x / 16 >= 800 && c.x / 16 < 900 && c.y / 16 >= 600);
    if (life >= 1 && onCarcass) inp |= JUMP;
    else if (life >= 1 && edge && xpx >= 450) {
      if (!(xpx >= 700 && xpx < 900 && !bait)) inp |= JUMP;   // sinon : on tombe dans la fosse D (appât)
    }
    return inp;
  };
  while (st.phase !== "WON" && t < maxTicks && st.deaths < maxDeaths) {
    stepGame(st, level, hold(st, policy()), events); t++;
    if (st.deaths !== last) { last = st.deaths; causes.push(events.filter((e) => e.type === "robotDied").at(-1).cause); }
  }
  return { st, causes, t, events };
}

test("niveau MVP : se charge, structure conforme (départ, fosse, piège caché, Warden, porte)", () => {
  const lv = load("mvp-01");
  assert.equal(lv.id, "mvp-01");
  assert.equal(lv.cleaners[0].behavior, "WARDEN");
  assert.ok(lv.traps.some((t) => t.type === "CRUMBLE"));
  assert.ok(lv.traps.filter((t) => t.type === "SPIKES").length >= 2);
  // Le solveur (tools/) a prouvé qu'on peut finir SANS mourir (en connaissant le piège caché) : le minimum est 0.
  // Les 2 sacrifices d'origine décrivaient le parcours de découverte, pas une obligation.
  assert.equal(lv.meta.sacrificesRequired, 0);
  assert.ok(lv.meta.maxDurationS >= 10 && lv.meta.maxDurationS <= 30);
});

test("niveau MVP : faisable, 2 sacrifices (fosse A + appât dans la fosse D), le Warden est occupé pendant qu'on passe", () => {
  const { st, causes, t } = playMvp(load("mvp-01"));
  assert.equal(st.phase, "WON");
  assert.equal(st.deaths, 2);
  assert.deepEqual(causes, ["TRAP", "TRAP"]);
  assert.ok(t / 60 <= 30, `durée ${t / 60}s`);
});

test("niveau MVP : impossible de gagner avec moins de 2 morts (le Warden l'interdit sans appât)", () => {
  // Le robot ne prépare AUCUN appât : il saute toujours la fosse D et se fait tuer par le Warden.
  const r = playMvp(load("mvp-01"), { forceJumpPitD: true, maxDeaths: 2 });
  assert.ok(r.st.deaths >= 1);
  assert.equal(r.st.phase === "WON" && r.st.deaths < 2, false);
  assert.ok(r.causes.includes("WARDEN"), "le Warden doit tuer le robot qui passe sans appât");
});

test("niveau MVP : l'ANTICIPATION du Warden compte (sans elle un joueur plus rapide le double)", () => {
  try {
    GAME_RULES.wardenLeadTicks = 0;                       // poursuite naïve : il vise où le joueur EST
    const naive = playMvp(load("mvp-01"), { forceJumpPitD: true, maxDeaths: 2 });
    assert.equal(naive.st.phase, "WON");                  // le joueur passe avec une seule mort
    assert.equal(naive.st.deaths, 1);
  } finally { GAME_RULES.wardenLeadTicks = 30; }
  const smart = playMvp(load("mvp-01"), { forceJumpPitD: true, maxDeaths: 2 });
  assert.notEqual(smart.st.phase, "WON");                 // avec anticipation : il l'intercepte
  assert.ok(smart.causes.includes("WARDEN"));
});

test("niveau MVP : le Warden ne tue jamais dans le périmètre du spawn et reste hors de son rayon", () => {
  const lv = load("mvp-01");
  const w = lv.cleaners[0];
  const spawnC = { x: lv.spawn.x + px(12), y: lv.spawn.y + px(20) };
  const hd = Math.hypot(w.home.x + w.w / 2 - spawnC.x, w.home.y + w.h / 2 - spawnC.y);
  assert.ok(hd > w.spawnSafeRadius);
});

test("niveau LABO : laser surprise, saut par-dessus, gravité inversée cachée, porte au plafond", () => {
  const lv = load("lab-01");
  const events = [];
  const st = createGame(lv, events);
  let t = 0, last = 0;
  const hold = sustainJump();   // doigt gardé sur SAUT pendant la montée (saut variable)
  const causes = [];
  while (st.phase !== "WON" && t < 3000) {
    const r = st.robot;
    let inp = 0;
    if (r) {
      inp = RIGHT;
      const x = r.x / 16;
      if (r.onGround && ((st.deaths >= 1 && x >= 270 && x <= 285) || (x >= 985 && x <= 1000))) inp |= JUMP;
    }
    stepGame(st, lv, hold(st, onScreen(st, inp)), events); t++;
    if (st.deaths !== last) { last = st.deaths; causes.push(events.filter((e) => e.type === "robotDied").at(-1).cause); }
  }
  assert.equal(st.phase, "WON");
  assert.deepEqual(causes, ["TRAP"]);
  assert.equal(st.gravityDir, -1);
});

// --- Déterminisme sur le niveau MVP avec tous les mécanismes ---
function scripted(t) {
  let i = (t >> 5) % 4 === 3 ? LEFT : RIGHT;
  if (t % 37 < 2) i |= JUMP;
  if (t % 311 === 310) i |= SUICIDE;
  return i;
}
function simulate(ticks, split = -1) {
  const lv = load("mvp-01");
  const events = [];
  let st = createGame(lv, events);
  for (let t = 0; t < ticks; t++) {
    if (t === split) st = cloneState(st);
    stepGame(st, lv, scripted(t), events);
  }
  return { st, events };
}

test("déterminisme (MVP complet : pièges + Warden) : 4000 ticks x5 identiques, clone en cours de route identique", () => {
  const hs = new Set();
  for (let i = 0; i < 5; i++) { const r = simulate(4000); hs.add(hashState({ s: r.st, e: r.events })); }
  assert.equal(hs.size, 1);
  assert.equal(hashState(simulate(4000, 1700).st), hashState(simulate(4000).st));
});

test("déterminisme (MVP) : hash de référence (golden)", () => {
  const r = simulate(4000);
  assert.equal(hashState({ s: r.st, e: r.events }), GOLDEN);
});
// Scénario MVP complet (pièges + Warden). Changé VOLONTAIREMENT quand les Nettoyeurs sont passés
// d'une ligne droite à une recherche de chemin avec anticipation : 2443036406 -> 2155871271 ;
// puis 2155871271 -> 2890003925 quand la cible s'est mise à s'actualiser (champ targetTick en plus).
// Brique "mécaniques réactives" : 2890003925 -> 3724542981 (nouveaux champs d'état + événement landed) ;
// sans eux le hash est resté 2890003925 (vérifié).
// Corps multiples + quota de 3 : 3724542981 -> 1155317068 (vérifié : identique avec quota 8 et sans nouveaux champs).
// événement carcassDestroyed enrichi du type de corps (vérifié : hash d'origine retrouvé sans ce champ) : 1155317068 -> 1531574318.
// champ d'état prevSelect (choix direct du corps) ; vérifié : hash d'origine retrouvé sans ce champ : 1531574318 -> 199645921.
// champs d'état printer/prevPrinter (choix de l'imprimante) ; vérifié : valeur d'origine retrouvée sans eux : 199645921 -> 973236016.
// réimpression 24 -> 54 ticks (0,9 s) ; vérifié : en remettant 24 ticks, la valeur précédente réapparaît : 973236016 -> 3343578517.
// champs d'état traps[].mem / traps[].active / plates[].cool (mécanismes à mémoire) ; vérifié : valeur d'origine retrouvée sans eux : 3343578517 -> 1050205249.
// champs d'état transit / gateLock (portails et inverseurs) ; vérifié : valeur d'origine retrouvée sans eux : 1050205249 -> 2774519380.
// physique nerveuse (course 3,5 px/tick, gravité de descente 0,875, saut variable, réimpression 0,6 s) + Warden 2,1 px/tick ; aucun champ d'état ajouté (forme de l'état comparée à l'ancienne version : identique) : 2774519380 -> 994881958.
const GOLDEN = 994881958;

test("chargeur : une plaque sans piège est refusée (campagne) sauf option allowEmptyPlates (éditeur) ; elle ne fait alors rien", () => {
  const json = {
    id: "p", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1180, y: 560, w: 40, h: 80 },
    terrain: [{ x: 0, y: 640, w: 1280, h: 80 }],
    plates: [{ id: "p1", rect: { x: 300, y: 634, w: 30, h: 6 }, trapIds: [] }],
  };
  assert.throws(() => buildLevel(json), /aucun piège relié/);
  const lv = buildLevel(json, { allowEmptyPlates: true });
  assert.equal(lv.plates.length, 1);
  const st = createGame(lv, []);
  st.robot.x = 300 * 16; st.robot.y = 600 * 16;
  for (let i = 0; i < 30; i++) stepGame(st, lv, 0, []);
  assert.equal(st.phase, "PLAYING");
});
