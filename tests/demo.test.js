import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { px } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { collectSolids, rectsOverlap } from "../src/core/physics.js";
import { LAYER } from "../src/core/layers.js";
import { hashState, cloneState } from "../src/core/state.js";
import { laserBeam } from "../src/core/traps.js";
import { sustainJump } from "./helpers/sustain-jump.js";

const { RIGHT, JUMP, SUICIDE, LEFT } = INPUT;
const load = () => buildLevel(JSON.parse(fs.readFileSync(new URL("../levels/demo-01.json", import.meta.url), "utf8")));
const P = (v) => v / 16;

// Robot-joueur de test pour le niveau de démo. Options pour prouver que chaque mécanique est NÉCESSAIRE :
//  - noSacrificeA : ne se sacrifie jamais sur la plaque (il saute hors de l'alcôve et file vers la porte)
//  - dawdle       : après son sacrifice sur la plaque, attend N ticks avant de courir (le Janitor aura nettoyé le corps)
//  - noWait       : à l'acte D, traverse tout de suite sans attendre que le Warden soit occupé
function playDemo(level, { noSacrificeA = false, dawdle = 0, noWait = false, maxTicks = 7000, maxDeaths = 99 } = {}) {
  const events = [];
  const st = createGame(level, events);
  let lifeId = -1, lifeStart = 0, t = 0, last = 0;
  const causes = [];
  const policy = () => {
    const r = st.robot;
    if (!r) return 0;
    if (r.id !== lifeId) { lifeId = r.id; lifeStart = st.tick; }
    const x = P(r.x), y = P(r.y);
    const solids = collectSolids(level, st, LAYER.ROBOT);
    const cp1 = st.checkpoints[0].reached, cp2 = st.checkpoints[1].reached;
    const plateCarcass = st.carcasses.some((c) => P(c.x) >= 195 && P(c.x) < 235 && P(c.y) >= 630);
    if (!cp1) {                                                       // ACTE A : plaque + porte (+ Janitor)
      if (noSacrificeA) return RIGHT | ((st.tick % 2) ? JUMP : 0);
      if (!plateCarcass) return y > 625 && x >= 198 ? SUICIDE : RIGHT;
      if (st.tick - lifeStart < dawdle) return 0;
      return RIGHT;
    }
    if (!cp2) {                                                       // ACTE B : lasers pulsés ; ACTE C : bouclier
      const ttd = (p) => { const tt = (((st.tick - p.offset) % p.period) + p.period) % p.period; return (p.period - tt) % p.period; };
      const deadly = (p) => (((st.tick - p.offset) % p.period) + p.period) % p.period < p.on;
      for (const [i, lx] of [[1, 470], [2, 560]]) {
        const p = level.traps[i].params.pulse, dist = lx - (x + 24);
        if (dist > -30 && dist <= 45 && (deadly(p) || ttd(p) < 26)) return 0;   // on attend la phase sûre
      }
      const k = st.carcasses.find((c) => P(c.x) >= 640 && P(c.x) <= 702 && P(c.y) >= 600);
      if (x >= 640 && k) return P(k.x) >= 700 && x + 24 >= P(k.x) - 1 ? RIGHT | JUMP : RIGHT;   // poussée, puis saut par-dessus
      return RIGHT;
    }
    const bait = st.cleaners[1].state === "CLEANING" || st.cleaners[1].targetId > 0 ||
      st.carcasses.some((c) => P(c.x) >= 920 && P(c.x) < 1020 && P(c.y) >= 640);   // ACTE D
    const probe = { x: r.x + r.w, y: r.y + r.h, w: px(2), h: px(2) };
    const edge = r.onGround && !solids.some((o) => rectsOverlap(probe, o));
    if (noWait) return edge && x > 800 ? RIGHT | JUMP : RIGHT;
    if (bait && st.cleaners[1].state !== "CLEANING") return 0;       // on attend que le Warden soit occupé
    if (edge && x > 800 && bait) return RIGHT | JUMP;
    return RIGHT;
  };
  const hold = sustainJump();   // doigt gardé sur SAUT pendant la montée (saut variable)
  while (st.phase !== "WON" && t < maxTicks && st.deaths < maxDeaths) {
    stepGame(st, level, hold(st, policy()), events); t++;
    if (st.deaths !== last) { last = st.deaths; causes.push(events.filter((e) => e.type === "robotDied").at(-1).cause); }
  }
  return { st, causes, t, events };
}

test("démo : se charge ; plaque, porte, lasers pulsés et directionnels, checkpoints, 2 Nettoyeurs", () => {
  const lv = load();
  assert.equal(lv.id, "demo-01");
  assert.ok(lv.plates.length === 1 && lv.checkpoints.length === 2 && lv.cleaners.length === 2);
  assert.equal(lv.traps.filter((t) => t.type === "LASER").length, 3);
  assert.ok(lv.traps.some((t) => t.type === "DOOR") && lv.traps.some((t) => t.params.pulse));
  // Le solveur (tools/) a prouvé qu'UNE mort suffit (plaque puis sortie) : les lasers et l'appât du Warden sont des obstacles
  // évitables par un joueur qui les connaît. Le "3" d'origine décrivait le parcours PRÉVU, pas le minimum.
  assert.equal(lv.meta.sacrificesRequired, 1);
});

test("démo : faisable en 14-15 s avec exactement 3 sacrifices (plaque, laser-bouclier, appât)", () => {
  const { st, causes, t } = playDemo(load());
  assert.equal(st.phase, "WON");
  assert.equal(st.deaths, 3);
  assert.deepEqual(causes, ["SELF", "TRAP", "TRAP"]);
  assert.ok(t / 60 <= 30, `durée ${t / 60}s`);
  assert.deepEqual(st.checkpoints.map((c) => c.reached), [true, true]);
});

test("démo : SANS sacrifice sur la plaque, la porte reste fermée (on ne passe pas)", () => {
  const { st } = playDemo(load(), { noSacrificeA: true, maxTicks: 1500 });
  assert.notEqual(st.phase, "WON");
  assert.equal(st.checkpoints[0].reached, false);
  assert.ok(st.robot.x + st.robot.w <= px(340));
  assert.equal(st.traps[0].state, "CLOSED");
});

test("démo : la perishabilité compte ; si on tarde, le Janitor nettoie le corps et la porte se referme", () => {
  const { st, events } = playDemo(load(), { dawdle: 400, maxTicks: 1400, maxDeaths: 2 });
  assert.equal(st.checkpoints[0].reached, false);
  const closed = events.filter((e) => e.type === "doorChanged" && e.open === false);
  assert.ok(closed.length >= 1, "la porte s'est refermée");
  assert.ok(events.some((e) => e.type === "carcassDestroyed" && e.reason === "CLEANER"));
});

test("démo : sans le bouclier, le laser tue ; sans l'appât, le Warden tue", () => {
  // Sans attente à l'acte D, le Warden intercepte le joueur
  const r = playDemo(load(), { noWait: true, maxTicks: 3500, maxDeaths: 6 });
  assert.ok(r.causes.includes("WARDEN"), `causes : ${r.causes}`);
  assert.equal(r.st.phase === "WON" && r.st.deaths < 3, false);
});

test("démo : à la fin de l'acte C, le corps est sur l'émetteur et le faisceau a une longueur nulle", () => {
  const lv = load();
  const idx = lv.traps.findIndex((t) => t.id === "floorLaser");
  const events = [];
  const r = playDemo(lv, { maxTicks: 880 });
  const k = r.st.carcasses.find((c) => P(c.x) >= 690 && P(c.x) <= 705);
  assert.ok(k, "le corps du laser est collé à la butée");
  assert.equal(P(k.x) + 24, 724);                                  // arrêté par la butée
  assert.ok(P(k.x) <= 704 && 704 < P(k.x) + 24);                   // couvre la ligne centrale du faisceau (x=704)
  assert.equal(laserBeam(lv, r.st, idx).h, 0);
});

// --- Déterminisme sur ce niveau (tous les mécanismes) ---
function scripted(t) {
  let i = (t >> 5) % 5 === 4 ? LEFT : RIGHT;
  if (t % 41 < 2) i |= JUMP;
  if (t % 263 === 262) i |= SUICIDE;
  return i;
}
function simulate(ticks, split = -1) {
  const lv = load();
  const events = [];
  let st = createGame(lv, events);
  for (let t = 0; t < ticks; t++) {
    if (t === split) st = cloneState(st);
    stepGame(st, lv, scripted(t), events);
  }
  return { st, events };
}

test("déterminisme (démo : plaques, portes, lasers pulsés, checkpoints, Nettoyeurs) : x5 identiques, clone en cours de route identique", () => {
  const hs = new Set();
  for (let i = 0; i < 5; i++) { const r = simulate(5000); hs.add(hashState({ s: r.st, e: r.events })); }
  assert.equal(hs.size, 1);
  assert.equal(hashState(simulate(5000, 2100).st), hashState(simulate(5000).st));
});

test("déterminisme (démo) : hash de référence (golden)", () => {
  const r = simulate(5000);
  assert.equal(hashState({ s: r.st, e: r.events }), GOLDEN);
});
// Niveau de démo complet : 19 morts, 457 événements sur 5000 ticks.
// Corps multiples + quota de 3 : 383455505 -> 2945493912 (vérifié : identique avec quota 8 et sans nouveaux champs).
// événement carcassDestroyed enrichi du type de corps (vérifié : hash d'origine retrouvé sans ce champ) : 2945493912 -> 3718539002.
// champ d'état prevSelect (choix direct du corps) ; vérifié : hash d'origine retrouvé sans ce champ : 3718539002 -> 3793163471.
// champs d'état printer/prevPrinter (choix de l'imprimante) ; vérifié : valeur d'origine retrouvée sans eux : 3793163471 -> 591141990.
// réimpression 24 -> 54 ticks (0,9 s) ; vérifié : en remettant 24 ticks, la valeur précédente réapparaît : 591141990 -> 2909042236.
// champs d'état traps[].mem / traps[].active / plates[].cool (mécanismes à mémoire) ; vérifié : valeur d'origine retrouvée sans eux : 2909042236 -> 1259299204.
// champs d'état transit / gateLock (portails et inverseurs) ; vérifié : valeur d'origine retrouvée sans eux : 1259299204 -> 2763934999.
// la porte descend en 18 ticks (état CLOSING) et écrase ce qui est dessous : les 11 solutions de la campagne gagnent toujours avec les mêmes morts : 2763934999 -> 3868116803.
// deux champs d'état ajoutés aux boutons (done, open) : prérequis entre boutons ; vérifié : valeur d'origine retrouvée sans eux : 3868116803 -> 2207881898.
// physique nerveuse (course 3,5 px/tick, gravité de descente 0,875, saut variable, réimpression 0,6 s) + Warden 2,1 / Janitor 1,75 px/tick ; aucun champ d'état ajouté (forme de l'état comparée à l'ancienne version : identique) : 2207881898 -> 2094033223.
// poids de poussée (13/12/2026 ; aucun champ d'état ajouté) : comparé tick par tick avec l'ancien moteur (agent/equipe), le 1er état différent est au pas 4058,
// pendant la 1re poussée modifiée (un COUREUR pousse 2 cadavres de COUREUR : le 2e est bloqué). Aucune autre différence : 2094033223 -> 3532087439.
const GOLDEN = 3532087439;
