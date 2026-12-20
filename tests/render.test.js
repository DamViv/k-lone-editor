import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRenderer } from "../src/render/renderer.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { hashState } from "../src/core/state.js";

// Faux contexte 2D qui ENREGISTRE ce que le rendu fait (aucun navigateur nécessaire).
function mockCtx() {
  const log = { calls: {}, sets: {}, composite: new Set() };
  const target = {};
  const ctx = new Proxy(target, {
    get(_t, prop) {
      if (prop === "__log") return log;
      if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
      if (prop === "measureText") return () => ({ width: 10 });
      if (prop in target) return target[prop];
      return (...args) => {
        log.calls[prop] = (log.calls[prop] || 0) + 1;
        if (prop === "stroke" || prop === "fill") { const k = prop + ":" + target[prop + "Style"]; log.calls[k] = (log.calls[k] || 0) + 1; }   // traits / remplissages par couleur
      };
    },
    set(_t, prop, value) {
      log.sets[prop] = (log.sets[prop] || 0) + 1;
      if (prop === "globalCompositeOperation") log.composite.add(value);
      if (prop === "fillStyle") (log.fills || (log.fills = new Set())).add(value);
      target[prop] = value;
      return true;
    },
  });
  return ctx;
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });
const load = (n) => buildLevel(JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8")));

test("rendu : dessine MVP et LABO sur 1500 ticks sans erreur, sans toucher à l'état", () => {
  for (const name of ["mvp-01", "lab-01"]) {
    const level = load(name);
    const ctx = mockCtx();
    const r = createRenderer(ctx, { createCanvas });
    const events = [];
    const state = createGame(level, events);
    for (let t = 0; t < 1500; t++) {
      const inp = ((t >> 5) % 4 === 3 ? INPUT.LEFT : INPUT.RIGHT) | (t % 37 < 2 ? INPUT.JUMP : 0) | (t % 311 === 310 ? INPUT.SUICIDE : 0);
      const ev = [];
      stepGame(state, level, inp, ev);
      r.consume(ev);
      const before = hashState(state);
      if (t % 5 === 0) r.draw(state, level, t * 16.7);
      assert.equal(hashState(state), before, "le rendu a modifié l'état !");
    }
    assert.ok(ctx.__log.calls.fillRect > 100);
  }
});

test("rendu : halos en mode additif ('lighter') et JAMAIS de shadowBlur ni de filtre", () => {
  const level = load("mvp-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const events = [];
  const state = createGame(level, events);
  for (let t = 0; t < 400; t++) { stepGame(state, level, INPUT.RIGHT | (t % 40 < 2 ? INPUT.JUMP : 0), events); r.consume(events.splice(0)); r.draw(state, level, t * 16.7); }
  assert.ok(ctx.__log.composite.has("lighter"));
  assert.ok(ctx.__log.calls.drawImage > 50);
  assert.equal(ctx.__log.sets.shadowBlur, undefined);
  assert.equal(ctx.__log.sets.filter, undefined);
});

test("rendu : l'affichage des chemins (debug) trace une ligne par Nettoyeur en chasse", () => {
  const level = load("mvp-01");
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const events = [];
  const state = createGame(level, events);
  state.cleaners[0].path = [100, 101, 102];                // chemin factice
  r.draw(state, level, 0);
  const before = ctx.__log.calls.lineTo || 0;
  assert.equal(r.toggleDebugPaths(), true);
  r.draw(state, level, 16);
  assert.ok((ctx.__log.calls.lineTo || 0) >= before + 3);
});

test("rendu : ROBOTS MULTIPLES (essai-duo-01) : toute la solution se dessine sans toucher à l'état ; le robot contrôlé a les yeux ouverts et un chevron, le robot en veille néon éteint, yeux fermés et « Zzz » (tête libre), AUCUN cadre", async () => {
  const { replay, unrle } = await import("../src/core/replay.js");
  const level = load("essai-duo-01");
  let fills = (st) => { const c = mockCtx(), rr = createRenderer(c, { createCanvas }); rr.draw(st, level, 1000); return c.__log.fills; };
  const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
  const events = [], state = createGame(level, events);
  for (const [t, m] of unrle(level.meta.declaredSolution).entries()) {
    const ev = []; stepGame(state, level, m, ev); r.consume(ev);
    const before = hashState(state);
    if (t % 3 === 0) r.draw(state, level, t * 16.7);
    assert.equal(hashState(state), before, "le rendu a modifié l'état !");
  }
  assert.equal(state.phase, "WON");
  // Même image avec et sans robot en veille : aucun symbole « pause » ; seuls les POIDS ajoutent des fillRect : pour chacun des
  // 2 COUREURS, une plaque sombre + 3 carrés (2 × 4). Robot contrôlé : AUCUN cadre (aucun trait clair), un chevron (1 remplissage).
  // Robot en veille (tête libre) : 2 paupières fermées + « Zzz » (3 z) = 5 traits de la couleur « sommeil ».
  const count = (st, what = "fillRect") => { const c = mockCtx(), rr = createRenderer(c, { createCanvas }); rr.draw(st, level, 1000); return c.__log.calls[what] || 0; };
  const s0 = createGame(level), solo = JSON.parse(JSON.stringify(s0)); delete solo.others;
  assert.equal(count(s0) - count(solo), 2 * 4);
  assert.equal(count(s0, "stroke:#eafcff"), 0, "plus de cadre");
  assert.equal(count(s0, "stroke:#8fd6ea"), 5, "2 yeux fermés + Zzz (3 z)");
  assert.equal(count(solo, "stroke:#8fd6ea"), 0, "un seul robot : ni yeux fermés ni z");
  assert.equal(count(s0, "fill:#eafcff"), 1, "chevron (1 remplissage)");
  assert.equal(count(solo, "stroke:#eafcff") + count(solo, "fill:#eafcff"), 0, "aucun marqueur avec un seul robot");
  assert.ok(fills(s0).has("#eafcff") && !fills(solo).has("#eafcff"), "chevron rempli seulement avec plusieurs robots");
  const tr = JSON.parse(JSON.stringify(s0)); tr.transit = { from: 0, t: 0 };
  assert.ok(!fills(tr).has("#eafcff"), "pas de marqueur pendant un transit");
  // COMPRESSION : points rouges (clignotants) seulement pendant l'annonce d'écrasement.
  fills = (st) => { const c = mockCtx(), rr = createRenderer(c, { createCanvas }); rr.draw(st, level, 1000); return c.__log.fills; };
  assert.ok(!fills(s0).has("#ff3b5c") && !fills(s0).has("#7a1020"));
  const sq = JSON.parse(JSON.stringify(s0)); sq.others[0].crush = 12;
  assert.ok(fills(sq).has("#ff3b5c"), "points rouges pendant la compression");
  assert.equal(count(sq), count(s0), "même nombre de carrés (seule la couleur et le tassement changent)");
  // GLISSEMENT : un passager qui glisse est dessiné incliné (rotate), et le reste encore un instant après (mémoire visuelle de 300 ms).
  const rot = (sts, times) => {   // rotations de la DERNIÈRE image seulement
    const c = mockCtx(), rr = createRenderer(c, { createCanvas }); let before = 0;
    sts.forEach((s, i) => { before = c.__log.calls.rotate || 0; rr.draw(s, level, times[i]); });
    return (c.__log.calls.rotate || 0) - before;
  };
  const sl = JSON.parse(JSON.stringify(s0)); sl.others[0].slip = true;
  const base = rot([s0], [1000]);
  assert.ok(rot([sl], [1000]) > base, "incliné pendant le glissement");
  assert.ok(rot([sl, s0], [1000, 1100]) > rot([s0, s0], [1000, 1100]), "encore incliné 100 ms après");
  assert.equal(rot([sl, s0], [1000, 1400]), rot([s0, s0], [1000, 1400]), "plus du tout 400 ms après");
  assert.equal(replay(level, level.meta.declaredSolution).phase, "WON");
});
