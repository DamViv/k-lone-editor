// ÉLÉMENTS AU PLAFOND : pointes, boutons et sortie peuvent être fixés au plafond (niveaux en antigravité).
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { createRenderer } from "../src/render/renderer.js";
import { px } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { onScreen } from "./helpers/screen-dir.js";   // ◀ ▶ échangés en gravité inversée : touches « à l'écran »
import { newLevelDoc, createEditorModel, validateDoc } from "../src/editor/model.js";

const BASE = {
  id: "c", width: 1280, entry: { x: 80, y: 100, gravity: -1 }, exit: { x: 1180, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 0, w: 1240, h: 100 }],
};
function make(extra = {}) {
  const lv = buildLevel({ ...BASE, ...extra }, { allowEmptyPlates: true }), events = [], st = createGame(lv, events);
  return { lv, st, events, run: (n = 1, inp = 0) => { for (let i = 0; i < n; i++) stepGame(st, lv, onScreen(st, inp), events); } };
}

test("chargeur : `facing` DOWN est gardé sur la sortie, les boutons et les pointes ; une autre valeur est refusée", () => {
  const lv = buildLevel({ ...BASE, exit: { ...BASE.exit, y: 100, facing: "DOWN" },
    traps: [{ id: "s", type: "SPIKES", rect: { x: 400, y: 100, w: 60, h: 20 }, params: { facing: "DOWN" } }],
    plates: [{ id: "p", rect: { x: 600, y: 100, w: 40, h: 6 }, links: [], facing: "DOWN" }] }, { allowEmptyPlates: true });
  assert.equal(lv.exit.facing, "DOWN"); assert.equal(lv.traps[0].params.facing, "DOWN"); assert.equal(lv.plates[0].facing, "DOWN");
  assert.equal(buildLevel({ ...BASE }).exit.facing, undefined);
  assert.throws(() => buildLevel({ ...BASE, exit: { ...BASE.exit, facing: "LEFT" } }), /exit : facing/);
  assert.throws(() => buildLevel({ ...BASE, traps: [{ id: "s", type: "SPIKES", rect: { x: 400, y: 100, w: 60, h: 20 }, params: { facing: "X" } }] }), /pointes/);
  assert.throws(() => buildLevel({ ...BASE, plates: [{ id: "p", rect: { x: 600, y: 100, w: 40, h: 6 }, links: [], facing: "X" }] }, { allowEmptyPlates: true }), /bouton/);
});

test("pointes au plafond : elles tuent le robot qui marche au plafond ; le robot au sol passe dessous sans rien", () => {
  const spikes = { id: "s", type: "SPIKES", rect: { x: 400, y: 100, w: 60, h: 20 }, params: { facing: "DOWN" } };
  const up = make({ traps: [spikes] });
  for (let k = 0; k < 400 && up.st.robot; k++) up.run(1, INPUT.RIGHT);
  assert.equal(up.st.deaths, 1, "le robot suspendu au plafond marche dans les pointes");
  const down = make({ traps: [spikes], entry: { x: 80, y: 600 } });
  for (let k = 0; k < 400; k++) down.run(1, INPUT.RIGHT);
  assert.equal(down.st.deaths, 0, "au sol, il passe sous les pointes du plafond");
});

test("bouton au plafond : le robot qui marche au plafond l'enfonce ; celui du sol non", () => {
  const level = (entry) => ({ entry, traps: [{ id: "d", type: "DOOR", rect: { x: 800, y: 100, w: 20, h: 540 }, params: {} }],
    plates: [{ id: "s", kind: "SWITCH", rect: { x: 400, y: 100, w: 30, h: 6 }, facing: "DOWN", links: [{ id: "d", mode: "SET_ON" }] }] });
  const ceil = make(level({ x: 80, y: 100, gravity: -1 })); for (let k = 0; k < 200; k++) ceil.run(1, INPUT.RIGHT);
  assert.equal(ceil.st.traps[0].state, "OPEN");
  const floor = make(level({ x: 80, y: 600 })); for (let k = 0; k < 200; k++) floor.run(1, INPUT.RIGHT);
  assert.equal(floor.st.traps[0].state, "CLOSED");
});

test("un CADAVRE ne tient pas un bouton au plafond : il tombe, le bouton se relâche (seul un robot vivant l'enfonce)", () => {
  const m = make({ traps: [{ id: "d", type: "DOOR", rect: { x: 800, y: 100, w: 20, h: 540 }, params: {} }],
    plates: [{ id: "p", rect: { x: 300, y: 100, w: 40, h: 6 }, facing: "DOWN", links: [{ id: "d", mode: "HOLD" }] }] });
  for (let k = 0; k < 200 && m.st.robot && m.st.robot.x / 16 < 305; k++) m.run(1, INPUT.RIGHT);
  assert.equal(m.st.plates[0].pressed, true, "le robot vivant l'enfonce");
  m.run(1, INPUT.SUICIDE); m.run(5);
  assert.equal(m.st.carcasses.length, 1);
  m.run(80);
  assert.ok(m.st.carcasses[0].y / 16 > 500, "le cadavre est tombé au sol");
  assert.equal(m.st.plates[0].pressed, false, "le bouton est relâché");
});

test("sortie au plafond : le robot suspendu la rejoint et gagne", () => {
  const m = make({ exit: { x: 1180, y: 100, w: 40, h: 80, facing: "DOWN" } });
  for (let k = 0; k < 600 && m.st.phase !== "WON"; k++) m.run(1, INPUT.RIGHT);
  assert.equal(m.st.phase, "WON");
});

test("rendu : les éléments au plafond sont dessinés retournés (miroir vertical) ; au sol, aucun miroir", () => {
  const scales = [];
  const mock = () => { const t = {}; return new Proxy(t, { get(o, k) { if (k in o) return o[k]; if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} }); if (k === "scale") return (x, y) => scales.push([x, y]); return () => {}; }, set(o, k, v) { o[k] = v; return true; } }); };
  const cv = (w, h) => { const c = { width: w, height: h }; c.getContext = () => (c.g ||= mock()); return c; };
  const draw = (extra, entry) => { scales.length = 0; const lv = buildLevel({ ...BASE, entry, ...extra }, { allowEmptyPlates: true }); const r = createRenderer(mock(), { createCanvas: cv }); r.setHudVisible(false); r.draw(createGame(lv, []), lv, 1000); return scales.filter(([x, y]) => x === 1 && y === -1).length; };
  const flat = draw({ traps: [{ id: "s", type: "SPIKES", rect: { x: 400, y: 620, w: 60, h: 20 }, params: {} }] }, { x: 80, y: 600 });
  const spikes = draw({ traps: [{ id: "s", type: "SPIKES", rect: { x: 400, y: 100, w: 60, h: 20 }, params: { facing: "DOWN" } }] }, { x: 80, y: 600 });
  const plate = draw({ plates: [{ id: "p", rect: { x: 400, y: 100, w: 40, h: 6 }, links: [], facing: "DOWN" }] }, { x: 80, y: 600 });
  const exit = draw({ exit: { x: 1180, y: 100, w: 40, h: 80, facing: "DOWN" } }, { x: 80, y: 600 });
  assert.equal(flat, 0); assert.ok(spikes >= 1, "pointes retournées"); assert.ok(plate >= 1, "bouton retourné"); assert.ok(exit >= 1, "sortie retournée");
});

// ===================== ÉDITEUR =====================
const fresh = () => createEditorModel(newLevelDoc("t"));
const lbl = (m, sel, id) => (m.propertyButtons(sel).find((b) => b.id === id) || {}).label;
const loads = (d) => { try { buildLevel(d, { allowEmptyPlates: true }); return true; } catch (_) { return false; } };

test("éditeur : un bouton posé près du plafond s'y accroche ; loin du plafond il tombe au sol comme avant", () => {
  const m = fresh();
  const hi = m.addPlate(300, 130), lo = m.addPlate(500, 400);
  assert.deepEqual([m.doc.plates[hi.index].rect.y, m.doc.plates[hi.index].facing], [100, "DOWN"], "collé sous le plafond");
  assert.deepEqual([m.doc.plates[lo.index].rect.y + m.doc.plates[lo.index].rect.h, m.doc.plates[lo.index].facing], [640, undefined], "au sol");
  assert.ok(loads(m.doc));
});

test("éditeur : on déplace un bouton du sol vers le plafond (et retour) : il se recolle et change d'orientation", () => {
  const m = fresh();
  const p = m.addPlate(300, 640);
  m.move(p, 0, -520); assert.deepEqual([m.doc.plates[0].rect.y, m.doc.plates[0].facing], [100, "DOWN"]);
  m.move(p, 0, 530); assert.deepEqual([m.doc.plates[0].rect.y + m.doc.plates[0].rect.h, m.doc.plates[0].facing], [640, undefined]);
});

test("éditeur : FIXÉ : AU SOL / AU PLAFOND pour les pointes, les boutons et la sortie", () => {
  const m = fresh();
  const s = m.addTrap("SPIKES", { x: 400, y: 620, w: 60, h: 20 }), p = m.addPlate(700, 640), e = { kind: "exit", index: 0 };
  for (const [sel, id] of [[s, "orient"], [p, "plateOrient"], [e, "exitOrient"]]) {
    assert.equal(lbl(m, sel, id), "FIXÉ : AU SOL".replace("FIXÉ", sel.kind === "exit" ? "FIXÉE" : "FIXÉ"));
    assert.equal(m.cycleProperty(sel, id) !== false, true);
    assert.ok(/AU PLAFOND/.test(lbl(m, sel, id)), id);
  }
  assert.deepEqual([m.doc.traps[0].rect.y, m.doc.traps[0].params.facing], [100, "DOWN"]);
  assert.deepEqual([m.doc.plates[0].rect.y, m.doc.plates[0].facing], [100, "DOWN"]);
  assert.deepEqual([m.doc.exit.y, m.doc.exit.facing], [100, "DOWN"]);
  assert.ok(loads(m.doc)); assert.equal(validateDoc(m.doc).errors.length, 0);
  for (const [sel, id] of [[s, "orient"], [p, "plateOrient"], [e, "exitOrient"]]) m.cycleProperty(sel, id);
  assert.equal(m.doc.traps[0].rect.y + m.doc.traps[0].rect.h, 640); assert.equal(m.doc.plates[0].facing, undefined); assert.equal(m.doc.exit.facing, undefined); assert.equal(m.doc.exit.y + m.doc.exit.h, 640);
});

test("éditeur : des pointes dessinées contre le plafond pendent ; la sortie touchée près du plafond y est suspendue ; un détecteur n'a pas de réglage d'orientation", () => {
  const m = fresh();
  m.addTrap("SPIKES", { x: 400, y: 100, w: 60, h: 20 });
  assert.equal(m.doc.traps[0].params.facing, "DOWN");
  m.addTrap("SPIKES", { x: 600, y: 620, w: 60, h: 20 });
  assert.equal(m.doc.traps[1].params.facing, undefined);
  m.setExit(900, 140); assert.deepEqual([m.doc.exit.y, m.doc.exit.facing], [100, "DOWN"]);
  m.setExit(900, 500); assert.deepEqual([m.doc.exit.y + m.doc.exit.h, m.doc.exit.facing], [640, undefined]);
  const d = m.addDetector(300, 640);
  assert.equal(lbl(m, d, "plateOrient"), undefined);
  assert.ok(loads(m.doc));
});

test("éditeur : un bouton maintenu au plafond est signalé (un cadavre ne le tiendra pas) ; un interrupteur au plafond non ; un faux plafond n'est pas un support", () => {
  const m = fresh();
  const d = m.addTrap("DOOR", { x: 800, y: 100, w: 20, h: 540 }), p = m.addPlate(300, 130), s = m.addPlate(500, 130);
  m.cycleLink(p.index, d.index);
  m.cycleProperty(s, "kind"); m.cycleLink(s.index, d.index);
  const w = validateDoc(m.doc).warnings;
  assert.ok(w.some((x) => /plate1 est au plafond/.test(x)), w.join(" | "));
  assert.ok(!w.some((x) => /plate2 est au plafond/.test(x)), "un interrupteur n'a pas besoin d'être tenu");
  const g = fresh(); const q = g.addPlate(300, 130);
  g.doc.terrain.forEach((t, i) => { if (t.y === 0 && t.h === 100 && t.x === 20) g.cycleProperty({ kind: "terrain", index: i }, "ghost"); });
  assert.ok(validateDoc(g.doc).warnings.some((x) => /n'est accroché à aucun bloc/.test(x)), "le plafond traversable ne supporte plus rien");
  assert.ok(q);
});

test("niveau partagé : `facing` des pointes, boutons et sortie survit à l'export / l'import", async () => {
  const { exportLevelText, parseLevelText } = await import("../src/platform/custom.js");
  const m = fresh(); m.addTrap("SPIKES", { x: 400, y: 100, w: 60, h: 20 }); m.addPlate(700, 130); m.setExit(900, 140);
  const r = parseLevelText(exportLevelText(m.doc), []);
  assert.ok(r.ok, r.error);
  assert.equal(r.doc.traps[0].params.facing, "DOWN"); assert.equal(r.doc.plates[0].facing, "DOWN"); assert.equal(r.doc.exit.facing, "DOWN");
});
