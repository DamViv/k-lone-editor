// TEMPO (un objet s'inverse tout seul toutes les N secondes) et ÉLÉMENTS CACHÉS (invisibles tant qu'on ne les a pas touchés)
// + RAYON d'antigravité visible seulement aux deux bouts.
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { tempoTicks, tempoFlip } from "../src/core/tempo.js";
import { hashState } from "../src/core/state.js";
import { px } from "../src/core/constants.js";
import { solveLevel, goals, needsTimeKey } from "../tools/solver.js";
import { createReveal, alphaContext, REVEAL_MARGIN } from "../src/render/reveal.js";
import { rayWindows, RAY_VISIBLE } from "../src/render/gateAnim.js";
import { buildTerrain } from "../src/render/scenery.js";
import { createRenderer } from "../src/render/renderer.js";
import { newLevelDoc, createEditorModel, validateDoc, TEMPO_STEPS } from "../src/editor/model.js";
import { createEditorController } from "../src/editor/controller.js";
import { createEditorPainter } from "../src/editor/draw.js";
import { editorLayout } from "../src/editor/ui.js";

/** Faux contexte 2D : accepte tout, et appelle `onGradient` à chaque dégradé créé. */
function mockCtx(onGradient = () => {}) {
  const target = {};
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => { onGradient(); return { addColorStop() {} }; };
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
const createCanvas = (w, h) => { const c = { width: w, height: h }; c.getContext = () => (c.g ||= mockCtx()); return c; };

const BASE = {
  id: "t", width: 1280, entry: { x: 80, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 }],
};
const door = (params = {}) => ({ id: "d", type: "DOOR", rect: { x: 700, y: 100, w: 20, h: 540 }, params });
function make(extra = {}) {
  const lv = buildLevel({ ...BASE, ...extra }), events = [], st = createGame(lv, events);
  st.robot.x = px(100); st.robot.y = px(600);
  return { lv, st, events, run: (n = 1) => { for (let i = 0; i < n; i++) stepGame(st, lv, 0, events); } };
}
/** L'état de la porte à chacun de ces ticks (le robot reste à l'écart). */
function timeline(m, ticks) { const out = {}; let t = 0; for (const k of ticks) { m.run(k - t); t = k; out[k] = m.st.traps[0].state; } return out; }

// ===================== TEMPO =====================
test("tempo : l'état s'inverse toutes les N secondes (demi-périodes de N × 60 ticks) ; tempoShift démarre à l'envers", () => {
  assert.equal(tempoTicks({ tempo: 2 }), 120); assert.equal(tempoTicks({}), 0); assert.equal(tempoTicks({ tempo: 0.5 }), 30);
  const f = (p, t) => tempoFlip(p, t);
  assert.deepEqual([0, 119, 120, 239, 240, 359, 360].map((t) => f({ tempo: 2 }, t)), [false, false, true, true, false, false, true]);
  assert.deepEqual([0, 119, 120, 239, 240].map((t) => f({ tempo: 2, tempoShift: true }, t)), [true, true, false, false, true]);
  assert.equal(f({}, 500), false);
});

test("tempo : une porte s'ouvre et se ferme toute seule (1 s) ; elle se referme en 18 ticks, après quoi elle est solide", () => {
  const m = make({ traps: [door({ tempo: 1 })] });
  const s = timeline(m, [30, 70, 119, 125, 150, 185, 200]);
  assert.equal(s[30], "CLOSED"); assert.equal(s[70], "OPEN"); assert.equal(s[119], "OPEN");
  assert.equal(s[125], "CLOSING", "à t=120 elle commence à se refermer"); assert.equal(s[150], "CLOSED");
  assert.equal(s[185], "OPEN", "puis elle se rouvre à t=180"); assert.equal(s[200], "OPEN");
});

test("tempo : un cycle qui COMMENCE À L'ENVERS : la porte est ouverte dès le premier instant", () => {
  const m = make({ traps: [door({ tempo: 1, tempoShift: true })] });
  assert.equal(m.st.traps[0].state, "OPEN");
  const s = timeline(m, [30, 90, 130]);
  assert.equal(s[30], "OPEN"); assert.equal(s[90], "CLOSED", "elle se referme à t=60 (18 ticks) et reste fermée jusqu'à t=120"); assert.equal(s[130], "OPEN");
});

test("tempo : la porte qui se referme écrase ce qui est dessous, même toute seule (le bon moment : à t=120)", () => {
  const m = make({ traps: [door({ tempo: 1 })] });
  m.run(100);
  m.st.robot.x = px(702); m.st.robot.y = px(600);
  for (let k = 0; k < 60 && m.st.robot; k++) { if (m.st.robot) { m.st.robot.x = px(702); m.st.robot.y = px(600); m.st.robot.vx = 0; } m.run(1); }
  assert.equal(m.st.deaths, 1);
  const d = m.events.find((e) => e.type === "robotDied");
  assert.equal(d.cause, "DOOR_CRUSH"); assert.ok(d.tick >= 120 && d.tick <= 142, "écrasé pendant la fermeture : tick " + d.tick);
});

test("tempo : un laser clignote (éteint pendant les demi-périodes inversées), des pointes se rétractent et ressortent", () => {
  const l = make({ traps: [{ id: "l", type: "LASER", rect: { x: 700, y: 100, w: 12, h: 540 }, params: { emitter: "TOP", always: true, tempo: 1 } }] });
  const modes = {}; let t = 0; for (const k of [30, 90, 150]) { l.run(k - t); t = k; modes[k] = l.st.traps[0].mode; }
  assert.equal(modes[30], "DEADLY"); assert.equal(modes[90], "OFF"); assert.equal(modes[150], "DEADLY");
  const sp = make({ traps: [{ id: "s", type: "SPIKES", rect: { x: 400, y: 620, w: 60, h: 20 }, params: { tempo: 1 } }] });
  sp.run(90); sp.st.robot.x = px(410); sp.st.robot.y = px(600); sp.run(10);
  assert.equal(sp.st.deaths, 0, "pointes rentrées entre 60 et 120");
  for (let k = 0; k < 60 && sp.st.robot; k++) { sp.st.robot.x = px(410); sp.st.robot.y = px(600); sp.st.robot.vy = 0; sp.run(1); }
  assert.equal(sp.st.deaths, 1, "elles ressortent à t=120 et tuent");
});

test("tempo + boutons : le battement s'ajoute à l'état (une plaque maintenue inverse, le tempo inverse encore)", () => {
  const m = make({ traps: [door({ tempo: 1 })], plates: [{ id: "p", rect: { x: 300, y: 634, w: 40, h: 6 }, links: [{ id: "d", mode: "HOLD" }] }] });
  const c = { id: 1, chassis: "RUNNER", x: px(305), y: px(600), w: px(24), h: px(40), bornTick: 0, purgeable: true, immuneUntilTick: 0, claimedBy: null, vy: 0, mass: 1, pushable: true, phase: "SOLID", phaseEndTick: -1 };
  m.st.carcasses.push(c);
  const s = timeline(m, [30, 90]);
  assert.equal(s[30], "OPEN", "plaque maintenue : ouverte (0 s à 1 s)");
  assert.equal(s[90], "CLOSED", "le tempo l'inverse de 1 s à 2 s : fermée malgré la plaque");
});

test("tempo : refusé hors de [0, 60] s ou si ce n'est pas un nombre ; tempoShift doit être vrai/faux", () => {
  for (const bad of [0, -1, 61, "2", true, null]) assert.throws(() => buildLevel({ ...BASE, traps: [door({ tempo: bad })] }), /tempo/, String(bad));
  assert.throws(() => buildLevel({ ...BASE, traps: [door({ tempo: 2, tempoShift: "oui" })] }), /tempoShift/);
  assert.doesNotThrow(() => buildLevel({ ...BASE, traps: [door({ tempo: 0.5 }), door({ tempo: 60 })].map((d, i) => ({ ...d, id: "d" + i })) }));
});

test("tempo : déterministe, et le SOLVEUR sait attendre la bonne fenêtre (il tient compte du temps)", () => {
  const play = () => { const m = make({ traps: [door({ tempo: 1 })] }); m.run(500); return hashState({ s: m.st, e: m.events }); };
  assert.equal(play(), play());
  assert.equal(needsTimeKey(buildLevel({ ...BASE, traps: [door({ tempo: 2 })] })), true, "avec un tempo, la recherche tient compte du temps");
  assert.equal(needsTimeKey(buildLevel({ ...BASE, traps: [door({})] })), false);
  const lv = buildLevel({ ...BASE, traps: [door({ tempo: 2 })] });                                       // fermée 0-2 s, ouverte 2-4 s, fermée...
  const r = solveLevel(lv, [{ goal: goals.exit(), search: { maxNodes: 200000 } }]);
  assert.ok(r.state.phase === "WON" && r.inputs.length > 120, "il a attendu l'ouverture de la porte : " + r.inputs.length + " ticks");
});

// ===================== ÉLÉMENTS CACHÉS =====================
test("caché : le chargeur garde `hidden` sur les blocs, pièges et boutons (et seulement si c'est vrai)", () => {
  const lv = buildLevel({ ...BASE, terrain: [...BASE.terrain, { x: 300, y: 560, w: 60, h: 30, hidden: true }, { x: 500, y: 560, w: 60, h: 30, hidden: "oui" }],
    traps: [{ id: "s", type: "SPIKES", rect: { x: 400, y: 620, w: 40, h: 20 }, params: {}, hidden: true }, door()],
    plates: [{ id: "p", rect: { x: 300, y: 634, w: 40, h: 6 }, links: [{ id: "d", mode: "HOLD" }], hidden: true }] });
  assert.equal(lv.terrain[4].hidden, true); assert.equal(lv.terrain[5].hidden, undefined, "'oui' n'est pas vrai");
  assert.equal(lv.traps[0].hidden, true); assert.equal(lv.traps[1].hidden, undefined); assert.equal(lv.plates[0].hidden, true);
});

test("caché : un élément caché reste PLEINEMENT actif (collisions, pièges, boutons) : seul l'affichage change", () => {
  const m = make({ terrain: [...BASE.terrain, { x: 300, y: 590, w: 100, h: 50, hidden: true }],
    traps: [door({}), { id: "s", type: "SPIKES", rect: { x: 500, y: 620, w: 40, h: 20 }, params: {}, hidden: true }],
    plates: [{ id: "p", rect: { x: 450, y: 634, w: 30, h: 6 }, kind: "SWITCH", links: [{ id: "d", mode: "SET_ON" }], hidden: true }] });
  m.st.robot.x = px(260); for (let k = 0; k < 60; k++) { stepGame(m.st, m.lv, 4 /* DROITE */, m.events); }
  assert.ok(m.st.robot.x / 16 + 24 <= 301, "le bloc caché BLOQUE : " + m.st.robot.x / 16);
  const n = make({ traps: [door({}), { id: "s", type: "SPIKES", rect: { x: 500, y: 620, w: 40, h: 20 }, params: {}, hidden: true }] });
  n.st.robot.x = px(510); n.st.robot.y = px(600); n.run(10);
  assert.equal(n.st.deaths, 1, "les pointes cachées TUENT");
  const b = make({ traps: [door({})], plates: [{ id: "p", rect: { x: 450, y: 634, w: 30, h: 6 }, kind: "SWITCH", links: [{ id: "d", mode: "SET_ON" }], hidden: true }] });
  b.st.robot.x = px(450); b.run(3); assert.equal(b.st.traps[0].state, "OPEN", "le bouton caché FONCTIONNE");
});

test("découverte : on touche (à 4 px près) un élément caché -> il est découvert, une seule fois ; un cadavre le découvre aussi ; loin, rien", () => {
  const lv = buildLevel({ ...BASE, terrain: [...BASE.terrain, { x: 300, y: 560, w: 60, h: 30, hidden: true }],
    traps: [{ id: "s", type: "SPIKES", rect: { x: 600, y: 620, w: 40, h: 20 }, params: {}, hidden: true }],
    plates: [{ id: "p", rect: { x: 900, y: 634, w: 40, h: 6 }, links: [], hidden: true }] }, { allowEmptyPlates: true });
  const st = createGame(lv, []), rv = createReveal();
  assert.deepEqual(rv.update(lv, st), [], "le départ est loin de tout");
  st.robot.x = px(302 - 12); st.robot.y = px(520);
  assert.deepEqual(rv.update(lv, st), ["r4"]);
  assert.deepEqual(rv.update(lv, st), [], "déjà découvert : pas deux fois");
  st.robot.x = px(100); st.robot.y = px(600);
  st.carcasses.push({ x: px(910), y: px(600), w: px(24), h: px(40) });
  assert.deepEqual(rv.update(lv, st), ["p0"], "un cadavre sur le bouton caché le découvre");
  st.robot.x = px(600 - 24 - 3); st.robot.y = px(600);                                                          // à 3 px des pointes : « touché »
  assert.deepEqual(rv.update(lv, st), ["t0"]);
  assert.equal(REVEAL_MARGIN / 16, 4);
  rv.reset(); assert.deepEqual(rv.list(), []);
});

test("découverte : à 10 px d'un élément caché on ne le découvre PAS", () => {
  const lv = buildLevel({ ...BASE, traps: [{ id: "s", type: "SPIKES", rect: { x: 600, y: 620, w: 40, h: 20 }, params: {}, hidden: true }] });
  const st = createGame(lv, []), rv = createReveal();
  st.robot.x = px(600 - 24 - 10); st.robot.y = px(600);
  assert.deepEqual(rv.update(lv, st), []);
});

test("opacité : un dessin qui règle lui-même globalAlpha est quand même multiplié (translucide) ; la lecture rend la valeur du dessin", () => {
  const real = { globalAlpha: 1, fillRect() { this.calls = (this.calls || 0) + 1; return "ok"; } };
  real.globalAlpha = 0.4; const c = alphaContext(real, 0.4);
  c.globalAlpha = 1; assert.equal(real.globalAlpha, 0.4);
  c.globalAlpha = 0.5; assert.ok(Math.abs(real.globalAlpha - 0.2) < 1e-12);
  assert.ok(Math.abs(c.globalAlpha - 0.5) < 1e-12);
  assert.equal(c.fillRect(), "ok"); assert.equal(real.calls, 1);
  c.fillStyle = "#fff"; assert.equal(real.fillStyle, "#fff");
});

test("décor : un bloc caché n'est PAS dans le décor pré-dessiné (sinon on le verrait)", () => {
  const count = (hidden) => {
    let gradients = 0;
    const cv = (w, h) => ({ width: w, height: h, getContext: () => mockCtx(() => { gradients++; }) });
    buildTerrain(cv, buildLevel({ ...BASE, terrain: [...BASE.terrain, { x: 300, y: 560, w: 200, h: 80, ...(hidden ? { hidden: true } : {}) }] }));
    return gradients;
  };
  assert.ok(count(true) < count(false), "un bloc de moins à dessiner");
});

test("rendu : une pastille cachée n'est découverte qu'au contact ; dans l'éditeur on ne découvre rien (tout est déjà montré) ; reset() oublie", () => {
  const lv = buildLevel({ ...BASE, plates: [{ id: "p", rect: { x: 400, y: 634, w: 40, h: 6 }, links: [], hidden: true }] }, { allowEmptyPlates: true });
  const r = createRenderer(mockCtx(), { createCanvas });
  const st = createGame(lv, []);
  r.draw(st, lv, 1000); assert.deepEqual(r.revealed(), []);
  st.robot.x = px(396); st.robot.y = px(600); r.draw(st, lv, 1100);
  assert.deepEqual(r.revealed(), ["p0"]);
  r.reset(); assert.deepEqual(r.revealed(), []);
  r.setShowHidden(true); r.draw(st, lv, 1200); assert.deepEqual(r.revealed(), [], "éditeur : pas de découverte");
});

// ===================== RAYON D'ANTIGRAVITÉ =====================
test("rayon : visible seulement au DÉPART et à l'ARRIVÉE, sur la hauteur du robot le plus haut (48 px) ; une colonne courte reste entière", () => {
  assert.equal(RAY_VISIBLE, 48);
  assert.deepEqual(rayWindows(540), [{ from: 0, to: 48, kind: "start" }, { from: 492, to: 540, kind: "end" }]);
  assert.deepEqual(rayWindows(120), [{ from: 0, to: 120, kind: "full" }]);
  assert.equal(rayWindows(2 * 48 + 24).length, 1, "juste à la limite : entière"); assert.equal(rayWindows(2 * 48 + 25).length, 2);
  const w = rayWindows(400); assert.ok(w[0].to - w[0].from === 48 && w[1].to - w[1].from === 48);
  assert.ok(w[1].from - w[0].to >= 24, "un vide entre les deux : le rayon n'est PAS visible sur toute la distance");
});

// ===================== ÉDITEUR =====================
const fresh = () => createEditorModel(newLevelDoc("t"));
const loads = (d) => { try { buildLevel(d, { allowEmptyPlates: true }); return true; } catch (_) { return false; } };
const lbl = (m, sel, id) => (m.propertyButtons(sel).find((b) => b.id === id) || {}).label;

test("éditeur : TEMPO fait défiler 1, 2, 3 ... s puis AUCUN ; CYCLE n'apparaît qu'avec un tempo et se range avec lui", () => {
  const m = fresh();
  const d = m.addTrap("DOOR", { x: 700, y: 100, w: 20, h: 540 });
  assert.equal(lbl(m, d, "tempo"), "TEMPO : AUCUN"); assert.equal(lbl(m, d, "tempoShift"), undefined);
  const seen = []; for (let i = 0; i < TEMPO_STEPS.length; i++) { m.cycleProperty(d, "tempo"); seen.push(m.doc.traps[0].params.tempo || 0); }
  assert.deepEqual(seen, [...TEMPO_STEPS.slice(1), 0], "puis retour à AUCUN");
  m.cycleProperty(d, "tempo"); assert.equal(m.doc.traps[0].params.tempo, 1);
  assert.equal(lbl(m, d, "tempo"), "TEMPO : TOUTES LES 1 s"); assert.equal(lbl(m, d, "tempoShift"), "CYCLE : NORMAL");
  m.cycleProperty(d, "tempoShift"); assert.equal(lbl(m, d, "tempoShift"), "CYCLE : COMMENCE À L'ENVERS");
  assert.ok(loads(m.doc));
  for (let i = 0; i < TEMPO_STEPS.length - 1; i++) m.cycleProperty(d, "tempo");
  assert.equal(m.doc.traps[0].params.tempo, undefined); assert.equal(m.doc.traps[0].params.tempoShift, undefined, "le décalage disparaît avec le tempo");
});

test("éditeur : le TEMPO existe pour porte, laser, pointes, portail, inverseur ; pas pour un piège qui s'effondre", () => {
  const m = fresh();
  m.addTrap("SPIKES", { x: 300, y: 620, w: 60, h: 20 }); m.addTrap("LASER", { x: 500, y: 100, w: 10, h: 540 }); m.addPortalPair(700, 640); m.addInverter(900, 640);
  for (let i = 0; i < m.doc.traps.length; i++) assert.ok(lbl(m, { kind: "trap", index: i }, "tempo"), m.doc.traps[i].type);
});

test("éditeur : VISIBLE bascule caché/visible pour un bloc, un piège et un bouton (et le niveau reste valide)", () => {
  const m = fresh();
  const t = m.addTerrain({ x: 300, y: 500, w: 100, h: 40 }), s = m.addTrap("SPIKES", { x: 500, y: 620, w: 60, h: 20 }), p = m.addPlate(700, 640);
  for (const [sel, list] of [[t, "terrain"], [s, "traps"], [p, "plates"]]) {
    assert.equal(lbl(m, sel, "visible"), "VISIBLE : OUI");
    m.cycleProperty(sel, "visible");
    assert.equal(m.doc[list][sel.index].hidden, true); assert.equal(lbl(m, sel, "visible"), "VISIBLE : NON (CACHÉ)");
  }
  assert.ok(loads(m.doc)); assert.equal(validateDoc(m.doc).errors.length, 0);
  const lv = buildLevel(m.doc, { allowEmptyPlates: true });
  assert.ok(lv.terrain.at(-1).hidden && lv.traps[0].hidden && lv.plates[0].hidden);
  m.cycleProperty(t, "visible"); assert.equal(m.doc.terrain[t.index].hidden, undefined, "redevient visible (le champ disparaît)");
});

test("éditeur : un élément caché est repéré (pointillé + étiquette « CACHÉ ») ; un niveau sans élément caché n'a aucune étiquette", () => {
  const draw = (m) => {
    const texts = [];
    const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === "fillText" ? (s) => texts.push(s) : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
    const ctl = createEditorController(m, { toast() {} }), painter = createEditorPainter();
    painter.setView({ model: m, ctl, layout: editorLayout({ panel: null, canUndo: false, canRedo: false, hasSelection: false, canDelete: false, tool: "select", props: [], validated: false, doc: m.doc, info: [], linking: false }), validated: false, now: 0 });
    painter.world(ctx, { x: 0, y: 0, zoom: 1 });
    return texts;
  };
  const m = fresh();
  assert.ok(!draw(m).includes("CACHÉ"));
  const t = m.addTerrain({ x: 300, y: 500, w: 100, h: 40 }); m.cycleProperty(t, "visible");
  assert.ok(draw(m).includes("CACHÉ"));
});

test("niveau partagé : tempo et éléments cachés survivent à l'export / l'import en texte", async () => {
  const { exportLevelText, parseLevelText } = await import("../src/platform/custom.js");
  const m = fresh();
  const d = m.addTrap("DOOR", { x: 700, y: 100, w: 20, h: 540 }); m.cycleProperty(d, "tempo"); m.cycleProperty(d, "tempoShift");
  const t = m.addTerrain({ x: 300, y: 500, w: 100, h: 40 }); m.cycleProperty(t, "visible");
  const r = parseLevelText(exportLevelText(m.doc), []);
  assert.ok(r.ok, r.error);
  assert.equal(r.doc.traps[0].params.tempo, 1); assert.equal(r.doc.traps[0].params.tempoShift, true); assert.equal(r.doc.terrain.at(-1).hidden, true);
});
