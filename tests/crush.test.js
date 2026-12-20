// ÉCRASEMENT (robots multiples, 13/12/2026) : charge >= poids + 2 => 30 ticks d'annonce, puis mort et carcasse normale.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { collectSolids } from "../src/core/physics.js";
import { LAYER } from "../src/core/layers.js";
import { CRUSH_TICKS } from "../src/core/constants.js";
import { liveRobots } from "../src/core/load.js";

/** Niveau plat : `me` imprimé à x=100 (sol à 640), `squad` = [[châssis, x, y]] (position d'un COUREUR de référence). */
function make(me, squad, extra = {}) {
  const lv = buildLevel({ id: "c", width: 640, seed: 1, roster: [me], entry: { x: 100, y: 600 }, exit: { x: 580, y: 560, w: 40, h: 80 },
    terrain: [{ x: 0, y: 640, w: 640, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 620, y: 0, w: 20, h: 640 }],
    squad: squad.map(([chassis, x, y]) => ({ chassis, x, y })), ...extra });
  return { lv, st: createGame(lv), ev: [] };
}
const run = (g, n, input = 0) => { for (let t = 0; t < n; t++) stepGame(g.st, g.lv, input, g.ev); };
const deaths = (g) => g.ev.filter((e) => e.type === "robotDied");
/** Ajoute une carcasse du châssis `k`, centrée au-dessus du corps `on`, `up` px plus haut (elle tombe et se pose). */
function dropCarcass(g, k, on, up = 100) {
  const w = { RUNNER: 384, SHIELD: 512, VACUUM: 448, ATTRACTOR: 384 }[k], h = { RUNNER: 640, SHIELD: 768, VACUUM: 224, ATTRACTOR: 640 }[k];
  const c = { id: 900 + g.st.carcasses.length, chassis: k, x: on.x + (on.w - w) / 2, y: on.y - h - up * 16, w, h, bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  g.st.carcasses.push(c);
  return c;
}

test("écrasement : ASPIRATEUR (1) sous un COUREUR (3) : annonce de 30 ticks (compteur `crush`), puis mort CRUSH et carcasse à sa place ; le COUREUR se pose dessus et prend le contrôle", () => {
  const g = make("VACUUM", [["RUNNER", 100, 500]]);
  let first = -1;
  for (let t = 0; t < 200 && !deaths(g).length; t++) { run(g, 1); if (first < 0 && g.st.robot && g.st.robot.crush) first = g.st.tick; }
  assert.ok(first > 0, "l'annonce a commencé");
  const d = deaths(g)[0];
  assert.equal(d.cause, "CRUSH");
  assert.equal(d.tick - first, CRUSH_TICKS - 1, "mort au 30e tick d'annonce");
  const c = g.st.carcasses.find((k) => k.id === d.carcassId);
  assert.equal(c.chassis, "VACUUM");
  assert.equal(c.crush, undefined, "la carcasse ne garde pas le compteur");
  assert.equal(g.st.robot.chassis, "RUNNER", "le robot restant prend le contrôle");
  assert.equal(g.st.robot.y + g.st.robot.h, c.y, "la charge se pose sur la carcasse");
  assert.equal(g.st.deaths, 1);
  run(g, 60);
  assert.equal(g.st.carcasses.length, 1, "une carcasse n'est jamais écrasée");
  assert.equal(deaths(g).length, 1);
});

test("écrasement : seuil poids + 2 ; à égalité ou à +1, pas d'écrasement (seulement pas de saut)", () => {
  for (const [me, top, crushed] of [["RUNNER", "RUNNER", false], ["RUNNER", "SHIELD", false], ["ATTRACTOR", "SHIELD", true], ["ATTRACTOR", "RUNNER", false], ["VACUUM", "ATTRACTOR", false], ["VACUUM", "SHIELD", true]]) {
    const g = make(me, [[top, 100, 500]]);
    run(g, 150);
    assert.equal(deaths(g).length, crushed ? 1 : 0, `${top} sur ${me}`);
    if (!crushed) {
      assert.equal(g.st.robot.crush, undefined);
      const y = g.st.robot.y; run(g, 30, INPUT.JUMP);
      assert.equal(g.st.robot.y, y, `${me} sous ${top} ne saute pas`);
    }
  }
});

test("écrasement : l'annonce est ANNULÉE si la charge part (le porteur sort de dessous)", () => {
  // Le COUREUR contrôlé (3) se pose sur un ASPIRATEUR en veille (1) : 3 >= 1 + 2. Il descend avant 30 ticks.
  const g = make("RUNNER", [["VACUUM", 100, 600]], { entry: { x: 100, y: 540 } });
  for (let t = 0; t < 100 && !(g.st.others[0].crush > 5); t++) run(g, 1);
  assert.ok(g.st.others[0].crush > 5, "annonce en cours");
  run(g, 22, INPUT.RIGHT);
  assert.equal(g.st.others[0].crush, undefined, "compteur effacé");
  run(g, 60);
  assert.equal(deaths(g).length, 0, "l'ASPIRATEUR survit");
});

test("écrasement : deux dans le même tick, charges sur le même instantané, morts du plus bas au plus haut", () => {
  // Pile : ASPIRATEUR (contrôlé), ASPIRATEUR, BLINDÉ. Bas : 1 + 4 = 5 >= 3 ; milieu : 4 >= 3.
  const g = make("VACUUM", [["VACUUM", 100, 560], ["SHIELD", 100, 480]]);
  run(g, 150);
  const d = deaths(g);
  assert.equal(d.length, 2);
  assert.equal(d[0].tick, d[1].tick, "même tick");
  assert.ok(d[0].y > d[1].y, "le plus bas d'abord");
  assert.equal(d[1].idle, true);
  assert.equal(g.st.robot.chassis, "SHIELD");
  assert.equal(g.st.deaths, 2);
  assert.equal(g.st.carcasses.length, 2);
});

test("niveaux à squad : les robots vivants ARRÊTENT les carcasses (elles se posent sur leur tête) ; ailleurs, inchangé", () => {
  const g = make("RUNNER", [["RUNNER", 300, 600]]);
  run(g, 5);
  const s = collectSolids(g.lv, g.st, LAYER.CARCASS);
  assert.ok(s.includes(g.st.robot) && s.includes(g.st.others[0]));
  const o = g.st.others[0];
  g.st.carcasses.push({ id: 99, chassis: "VACUUM", x: o.x, y: o.y - 200 * 16, w: 28 * 16, h: 14 * 16, bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 });
  run(g, 60);
  assert.equal(g.st.carcasses[0].y + g.st.carcasses[0].h, o.y, "posée sur la tête du robot en veille");
  assert.equal(deaths(g).length, 0, "une carcasse d'ASPIRATEUR (1) sur un COUREUR (3) : 1 < 3 + 2, pas d'écrasement");
  const solo = createGame(buildLevel({ id: "s", width: 640, seed: 1, roster: ["RUNNER"], entry: { x: 100, y: 600 }, exit: { x: 580, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 640, h: 80 }] }));
  assert.ok(!collectSolids(null || { terrain: [] }, solo, LAYER.CARCASS).includes(solo.robot), "sans squad, la carcasse ne voit pas le robot");
});

test("poussée : un robot en veille poussé emporte ses passagers ; la charge ne change pas le poids de poussée", () => {
  // BLINDÉ (4) pousse un ASPIRATEUR (1) qui porte un ASPIRATEUR (1, charge 1 : il tient).
  const g = make("SHIELD", [["VACUUM", 200, 600], ["VACUUM", 200, 560]]);
  run(g, 30);
  const [a, b] = g.st.others, x0 = a.x;
  run(g, 90, INPUT.RIGHT);
  assert.ok(a.x > x0 + 40 * 16, "le support a été poussé");
  assert.equal(b.x - a.x, 0, "le passager a suivi");
  assert.equal(b.y + b.h, a.y, "toujours sur sa tête");
  // COUREUR (3) pousse le même ASPIRATEUR chargé : poids 1 <= 3 (la charge ne compte pas dans la poussée).
  const h = make("RUNNER", [["VACUUM", 200, 600], ["VACUUM", 200, 560]]);
  run(h, 30); const hx = h.st.others[0].x; run(h, 60, INPUT.RIGHT);
  assert.ok(h.st.others[0].x > hx + 40 * 16);
  assert.equal(h.st.others[1].x, h.st.others[0].x);
  assert.equal(liveRobots(h.st).length, 3);
  // ASPIRATEUR (1, haut de 14 px) pousse un ASPIRATEUR (1) chargé d'un ASPIRATEUR : il ne touche que le support ;
  // le passager suit quand même, et la charge n'alourdit pas la poussée (1 <= 1).
  const v = make("VACUUM", [["VACUUM", 200, 600], ["VACUUM", 200, 586]]);
  run(v, 30); const vx = v.st.others[0].x; run(v, 60, INPUT.RIGHT);
  assert.ok(v.st.others[0].x > vx + 40 * 16, "poussé par un ASPIRATEUR malgré son passager");
  assert.equal(v.st.others[1].x, v.st.others[0].x, "le passager a suivi");
  assert.equal(v.st.others[1].y + v.st.others[1].h, v.st.others[0].y);
});

test("plané chargé dans le moteur : un PLANEUR qui porte un ASPIRATEUR descend à 52 (3,25 px/tick) au lieu de 26", () => {
  const fall = (squad) => {
    const g = make("ATTRACTOR", squad, { terrain: [{ x: 0, y: 640, w: 640, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 620, y: 0, w: 20, h: 640 }, { x: 20, y: 400, w: 180, h: 20 }], entry: { x: 100, y: 360 } });
    run(g, 40); let vmax = 0;
    for (let t = 0; t < 70; t++) { run(g, 1, INPUT.RIGHT); vmax = Math.max(vmax, g.st.robot.vy); }
    return vmax;
  };
  assert.equal(fall([["RUNNER", 560, 600]]), 26, "seul sur sa tête : plané normal");
  assert.equal(fall([["VACUUM", 100, 300]]), 52);
});

// ===================== CARCASSE PORTÉE (13/12/2026) : mêmes règles qu'un robot =====================
test("carcasse portée : une carcasse de COUREUR (3) sur un ASPIRATEUR vivant (1) l'ÉCRASE (3 >= 1 + 2) ; la carcasse, elle, n'est jamais écrasée", () => {
  const g = make("RUNNER", [["VACUUM", 300, 600]]);
  run(g, 5);
  const c = dropCarcass(g, "RUNNER", g.st.others[0]);
  run(g, 120);
  const d = deaths(g);
  assert.equal(d.length, 1); assert.equal(d[0].cause, "CRUSH"); assert.equal(d[0].idle, true);
  assert.ok(g.st.carcasses.includes(c), "la carcasse du dessus est toujours là");
  assert.equal(g.st.carcasses.length, 2, "et l'ASPIRATEUR écrasé a laissé la sienne");
});

test("carcasse portée : elle ne bloque plus le saut comme un plafond ; elle compte dans la charge (COUREUR + carcasse d'ASPIRATEUR : 69 px) et reste sur sa tête", () => {
  const g = make("RUNNER", [["RUNNER", 560, 600]]);
  run(g, 5);
  const c = dropCarcass(g, "VACUUM", g.st.robot);
  run(g, 60);
  assert.equal(c.y + c.h, g.st.robot.y, "posée sur sa tête");
  const y0 = g.st.robot.y; let top = y0;
  for (let t = 0; t < 120; t++) { stepGame(g.st, g.lv, t < 40 ? INPUT.JUMP : 0, g.ev); top = Math.min(top, g.st.robot.y); }
  assert.equal((y0 - top) / 16, 69.0625, "même hauteur qu'avec un ASPIRATEUR vivant");
  assert.equal(c.y + c.h, g.st.robot.y, "la carcasse est retombée sur sa tête");
});

test("carcasse portée : elle TRANSMET la charge (robot ← carcasse ← robot) : BLINDÉ sur une carcasse de PLANEUR sur un PLANEUR => 2 + 4 >= 2 + 2 : écrasé", () => {
  const g = make("RUNNER", [["ATTRACTOR", 300, 600], ["SHIELD", 300, 400]]);
  run(g, 2);
  const [p, b] = g.st.others;
  b.y -= 200 * 16;                                       // le BLINDÉ attend plus haut ; la carcasse se pose d'abord
  dropCarcass(g, "ATTRACTOR", p, 40);
  run(g, 150);
  const d = deaths(g).filter((e) => e.cause === "CRUSH");
  assert.equal(d.length, 1);
  assert.equal(d[0].x, p.x, "c'est le PLANEUR du bas");
});

test("carcasse : jamais écrasée, même sous une charge bien au-delà du seuil (BLINDÉ 4 sur une carcasse d'ASPIRATEUR 1)", () => {
  const g = make("RUNNER", [["SHIELD", 300, 400]]);
  run(g, 2);
  const b = g.st.others[0];
  const c = { id: 950, chassis: "VACUUM", x: b.x + (b.w - 448) / 2, y: 640 * 16 - 224, w: 448, h: 224, bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  g.st.carcasses.push(c);
  run(g, 120);
  assert.equal(b.y + b.h, c.y, "le BLINDÉ est debout sur la carcasse");
  assert.ok(g.st.carcasses.includes(c));
  assert.equal(c.crush, undefined);
  assert.equal(deaths(g).length, 0);
});
