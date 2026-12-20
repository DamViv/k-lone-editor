// BOUCLES : MINUTEUR D'ENREGISTREMENT (src/render/rectimer.js), interface seulement. Une vérification par règle d'affichage.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { hashState } from "../src/core/state.js";
import { createRenderer } from "../src/render/renderer.js";
import { recTimerLabel, recTimerLayout, REC_TIMER } from "../src/render/rectimer.js";
import { weightPlate, bodyRect, chevronGeometry, sleepZ, zEnvelope, pointsBox } from "../src/render/marker.js";

const { RIGHT, SWAP, REC } = INPUT;
const F = (m, n) => Array(n).fill(m);
const json = JSON.parse(fs.readFileSync(new URL("../levels/essai-boucle-01.json", import.meta.url), "utf8"));
const CAM = { x: 0, y: 360, zoom: 2 };                     // vue fixe 640 × 360 du niveau, plein canvas
const PX = 2.07;                                           // px logiques par dp sur Pixel 9a (plateau ≈ 617 dp de large)

function mockCtx() {
  const log = { args: {} }, target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });
/** Textes dessinés par une image (renderer neuf). */
function texts(state, level) { const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas }); r.draw(state, level, 1000); return (ctx.__log.args.fillText || []).map((a) => String(a[0])); }
const timerTexts = (state, level) => texts(state, level).filter((s) => /^REC /.test(s));
const hasDigitLabel = (state, level) => texts(state, level).some((s) => /\d\.\d|^REC \d|^\d+(\.\d)?$/.test(s));

/** Partie de « Portes sur le vide » (durée N au choix) : on prend le robot libre (SWAP), puis REC. */
function game(maxTicks = json.loops.maxTicks) {
  const level = buildLevel({ ...json, loops: { maxTicks } }), s = createGame(level, []), ev = [];
  const play = (seq) => { for (const m of seq) stepGame(s, level, m, ev); };
  play([SWAP, 0]);
  return { level, s, ev, play };
}

test("libellé : secondes ENTIÈRES tant qu'il reste plus de 3 s, puis dixièmes ; N = 5 s : 5, 4, 3, 2.9 … 0.1", () => {
  const seq = [];
  for (let t = 0; t < 300; t++) { const l = recTimerLabel(t, 300); if (seq.at(-1) !== l) seq.push(l); }
  assert.deepEqual(seq.slice(0, 4), ["5", "4", "3", "2.9"]);
  assert.equal(seq.at(-1), "0.1");
  assert.equal(seq.length, 3 + 29);
  assert.equal(recTimerLabel(0, 300), "5", "part de N");
  assert.equal(recTimerLabel(119, 300), "4", "3,02 s restantes : encore une seconde entière (4)");
  assert.equal(recTimerLabel(120, 300), "3", "3,00 s : 3");
  assert.equal(recTimerLabel(126, 300), "2.9", "2,90 s : dixièmes");
  assert.equal(recTimerLabel(300, 300), null, "fini : rien");
});

test("libellé : N ≤ 3 s (ou N non entier) = dixièmes seulement, et part de N ; N = 10 s part de 10", () => {
  assert.equal(recTimerLabel(0, 180), "3.0");
  for (let t = 0; t < 180; t++) assert.match(recTimerLabel(t, 180), /^\d\.\d$/);
  assert.equal(recTimerLabel(0, 30), "0.5");
  assert.equal(recTimerLabel(0, 210), "3.5");
  assert.equal(recTimerLabel(0, 600), "10");
});

test("libellé : décroissance MONOTONE (jamais de retour en arrière) et au plus un dixième ou une seconde par pas, pour toute durée N", () => {
  for (let N = 30; N <= 600; N++) {
    let prev = Infinity;
    for (let t = 0; t < N; t++) {
      const v = parseFloat(recTimerLabel(t, N));
      assert.ok(v <= prev, `N=${N} t=${t} : ${v} après ${prev}`);
      assert.ok(prev === Infinity || prev - v <= 1.0001, `N=${N} t=${t} : à-coup de ${prev - v}`);
      assert.ok(v > 0, "0 jamais affiché");
      prev = v;
    }
    assert.ok(Math.abs(parseFloat(recTimerLabel(0, N)) - Math.ceil(N / 6) / 10) < 0.051 || parseFloat(recTimerLabel(0, N)) === N / 60, `N=${N} : part de N`);
  }
});

test("dans le jeu : affiché seulement pendant l'enregistrement, et disparaît au tick où la boucle part (durée atteinte)", () => {
  const g = game();
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX), null, "avant REC : rien");
  g.play([REC]);
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX).label, "3.0");
  assert.deepEqual(timerTexts(g.s, g.level), ["REC 3.0"], "dessiné : « REC 3.0 »");
  g.play(F(RIGHT, 179 - 1));
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX).label, "0.1", "dernier tick : 0.1");
  g.play([RIGHT]);
  assert.ok(g.ev.some((e) => e.type === "loopStarted"), "la boucle est partie");
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX), null, "fin de l'enregistrement : plus de minuteur, d'un coup");
  assert.deepEqual(timerTexts(g.s, g.level), []);
});

test("REJEU : AUCUN chiffre pendant toute la boucle (seulement les repères existants)", () => {
  const g = game();
  g.play([REC, ...F(RIGHT, 60), 0, REC]);
  assert.ok(g.s.others.some((o) => o.loop), "un robot rejoue");
  for (let t = 0; t < 200; t++) {
    g.play([0]);
    assert.equal(recTimerLayout(g.s, g.level, CAM, PX), null);
    if (t % 20 === 0) assert.ok(!hasDigitLabel(g.s, g.level), `tick ${t} du rejeu : aucun chiffre dessiné`);
  }
});

test("enregistrement de MOINS de 0,5 s : annulé, le minuteur disparaît (le robot reste contrôlé, pas de boucle)", () => {
  const g = game();
  g.play([REC, ...F(RIGHT, 10)]);
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX).label, "2.9", "10 ticks : 2.9 (2,83 s arrondies au dixième au-dessus)");
  g.play([0, REC]);
  const c = g.ev.find((e) => e.type === "recCanceled");
  assert.ok(c && c.reason === "SHORT", "annulé : trop court");
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX), null, "minuteur disparu");
  assert.ok(!g.s.others.some((o) => o.loop), "aucune boucle");
});

test("arrêt AVANT la fin (REC ou B, au moins 0,5 s) : la boucle part, le minuteur disparaît à la dernière valeur montrée (règle inchangée)", () => {
  const g = game(300);
  g.play([REC, ...F(RIGHT, 216)]);
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX).label, "1.4");
  g.play([0, REC]);
  assert.ok(g.ev.some((e) => e.type === "loopStarted"));
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX), null);
});

test("taille FIXE en dp : 18 dp de haut, texte 12 dp, quel que soit le zoom ; ne change pas de largeur d'un chiffre à l'autre", () => {
  const g = game(300);
  g.play([REC]);
  const a = recTimerLayout(g.s, g.level, CAM, PX), b = recTimerLayout(g.s, g.level, { ...CAM, zoom: 3 }, PX);
  assert.ok(Math.abs(a.h - REC_TIMER.h * PX) < 1e-9 && Math.abs(a.font - REC_TIMER.font * PX) < 1e-9);
  assert.equal(b.h, a.h, "même taille au zoom ×1,5");
  g.play(F(0, 200));
  assert.equal(recTimerLayout(g.s, g.level, CAM, PX).w, a.w, "même largeur pour « 5 » et « 1.6 »");
});

test("robots EMPILÉS : le minuteur passe AU-DESSUS de toute la pile et de ses repères (chevron, Zzz), sans cacher poids ni visage", () => {
  const g = game();
  g.play([REC]);
  const b = g.s.robot, o = g.s.others[0];
  o.x = b.x; o.y = b.y - o.h; o.vx = 0; o.vy = 0;                       // le robot en veille est posé sur la tête du robot qui enregistre
  const m = recTimerLayout(g.s, g.level, CAM, PX);
  const toS = (q) => ({ x: (q.x - CAM.x) * CAM.zoom, y: (q.y - CAM.y) * CAM.zoom, w: q.w * CAM.zoom, h: q.h * CAM.zoom });
  const ov = (p, q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
  const protect = [bodyRect(b), bodyRect(o), weightPlate(b).plate, weightPlate(o).plate, pointsBox(chevronGeometry(g.s, b, 1, g.level).tri)];
  const zs = sleepZ(g.s, o, 1, g.level); if (zs) protect.push(zEnvelope(zs, 1));
  for (const q of protect) assert.ok(!ov(m, toS(q)), "rien n'est caché : " + JSON.stringify(q));
  assert.ok(m.y + m.h <= toS(bodyRect(o)).y, "au-dessus du robot du DESSUS (le robot du dessus ne le cache pas)");
  assert.equal(m.below, false);
});

test("robot SEUL (tête libre) : le minuteur passe au-dessus du chevron ▼, sans cacher ni le visage ni les carrés de poids", () => {
  const g = game();
  g.play([REC]);
  const b = g.s.robot, ch = chevronGeometry(g.s, b, 1, g.level);
  assert.equal(ch.where, "top", "chevron au-dessus de la tête");
  const m = recTimerLayout(g.s, g.level, CAM, PX), toS = (q) => ({ x: (q.x - CAM.x) * CAM.zoom, y: (q.y - CAM.y) * CAM.zoom, w: q.w * CAM.zoom, h: q.h * CAM.zoom });
  const ov = (p, q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
  for (const q of [pointsBox(ch.tri), bodyRect(b), weightPlate(b).plate]) assert.ok(!ov(m, toS(q)), "rien n'est caché : " + JSON.stringify(q));
});

test("bords de l'écran : toujours entièrement dans l'écran (gauche, droite, haut : passe sous la pile)", () => {
  const g = game();
  g.play([REC]);
  const b = g.s.robot, inScreen = (m) => m.x >= 0 && m.y >= 0 && m.x + m.w <= 1280 && m.y + m.h <= 720;
  for (const [x, y] of [[20, 600], [596, 600], [300, 380]]) {
    b.x = x * 16; b.y = y * 16;
    const m = recTimerLayout(g.s, g.level, CAM, PX);
    assert.ok(inScreen(m), `robot en (${x}, ${y}) : ${JSON.stringify(m)}`);
    if (y === 380) assert.ok(m.below && m.y >= ((y + 40 - 360) * 2), "en haut : sous le robot");
  }
});

test("interface seulement : le minuteur ne change ni l'état ni le hash de la partie", () => {
  const a = game(), b = game();
  a.play([REC, ...F(RIGHT, 40)]); b.play([REC, ...F(RIGHT, 40)]);
  const h = hashState(a.s);
  texts(a.s, a.level); recTimerLayout(a.s, a.level, CAM, PX);
  assert.equal(hashState(a.s), h);
  assert.equal(hashState(b.s), h);
});
