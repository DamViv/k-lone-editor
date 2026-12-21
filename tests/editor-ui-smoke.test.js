// ÉDITEUR PC, FUMÉE (21/12/2026) : sans navigateur, un faux DOM et un faux canvas suffisent à prouver que le panneau des
// propriétés (src/editor/props.js) et la zone de dessin (src/editor/view.js) s'exécutent sans erreur pour CHAQUE type d'élément et
// pour les réglages du niveau. Ce n'est pas un essai de l'interface (demandé à l'utilisateur) : seulement « rien ne plante ».
import test from "node:test";
import assert from "node:assert/strict";
import { elementsOf } from "../src/editor/core/edit.js";

// ---- faux DOM : chaque élément garde ses enfants et son texte ; les écouteurs sont acceptés et ignorés
function fakeEl(tag) {
  const e = {
    tagName: tag.toUpperCase(), children: [], attrs: {}, textContent: "", value: "", style: {}, className: "", dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    append(...k) { for (const c of k) e.children.push(c); }, replaceChildren(...k) { e.children = [...k]; },
    setAttribute(k, v) { e.attrs[k] = v; }, getAttribute(k) { return e.attrs[k]; }, addEventListener() {},
  };
  return e;
}
globalThis.document = { createElement: fakeEl };
globalThis.window = { devicePixelRatio: 1 };
const text = (e) => (typeof e === "string" ? e : [e.textContent, ...(e.children || []).map(text)].join(" "));
// ---- faux canvas : toute méthode existe, measureText renvoie une largeur
const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === "measureText" ? () => ({ width: 10 }) : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
const canvas = { getContext: () => ctx, clientWidth: 800, clientHeight: 600, width: 0, height: 0 };

const { createProps } = await import("../src/editor/props.js");
const { createView } = await import("../src/editor/view.js");

const FLOOR = { x: 0, y: 640, w: 1280, h: 80 }, CEIL = { x: 0, y: 0, w: 1280, h: 40 };
/** Un exemplaire de chaque élément que l'éditeur sait poser. */
const all = () => ({
  id: "perso-tout-01", name: "Tout", version: 1, width: 1280, seed: 1, exit: { x: 1180, y: 560, w: 40, h: 80 }, terrain: [{ ...FLOOR }, { ...CEIL }],
  stations: [{ id: "s1", x: 96, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "s2", x: 200, y: 40, bodies: ["RUNNER"], gravity: -1, tether: null }], budget: { total: 2 },
  traps: [
    { id: "pointes1", type: "SPIKES", rect: { x: 300, y: 624, w: 64, h: 16 } }, { id: "porte1", type: "DOOR", rect: { x: 800, y: 520, w: 20, h: 120 }, params: { orient: "V" } },
    { id: "laser1", type: "LASER", rect: { x: 500, y: 40, w: 10, h: 200 }, params: { pulse: { period: 90, on: 30 } } },
    { id: "friable1", type: "CRUMBLE", rect: { x: 600, y: 624, w: 64, h: 16 } }, { id: "inversion1", type: "GRAVITY_FLIP", rect: { x: 640, y: 400, w: 40, h: 80 } },
    { id: "inverseur1", type: "INVERTER", rect: { x: 700, y: 632, w: 44, h: 8 }, params: { dir: "UP", scope: "LOCAL" } },
  ],
  plates: [{ id: "b1", rect: { x: 400, y: 634, w: 30, h: 6 }, links: [{ id: "porte1", mode: "HOLD" }] }, { id: "b2", kind: "SWITCH", rect: { x: 450, y: 634, w: 30, h: 6 }, links: [], requires: { ids: ["b1"], mode: "HELD" } }, { id: "b3", kind: "DETECTOR", rect: { x: 900, y: 560, w: 30, h: 30 }, links: [] }],
  triggers: [{ id: "declencheur1", rect: { x: 950, y: 560, w: 40, h: 80 }, trapIds: ["friable1"] }], purgeZones: [{ id: "purge1", rect: { x: 1000, y: 560, w: 80, h: 80 } }],
  cleaners: [{ id: "gardien1", behavior: "WARDEN", home: { x: 1000, y: 300 }, activation: { type: "TIMER", atTick: 60 } }, { id: "nettoyeur1", behavior: "JANITOR", home: { x: 900, y: 300 } }],
  checkpoints: [], loops: undefined, tether: { length: 300 }, view: { x: 0, y: 0, w: 1280, h: 720 }, designNotes: ["note"], tags: ["essai"], difficulty: 2,
});
const portals = () => ({ ...all(), stations: undefined, budget: undefined, entry: { x: 96, y: 600 }, tether: undefined, traps: [{ id: "portail1", type: "PORTAL", rect: { x: 300, y: 560, w: 40, h: 80 }, params: { pair: "portail2", oneWay: true } }, { id: "portail2", type: "PORTAL", rect: { x: 400, y: 560, w: 40, h: 80 } }], plates: [], triggers: [], cleaners: [] });
const clean = (d) => JSON.parse(JSON.stringify(d));

test("panneau des propriétés : chaque élément et les réglages du niveau s'affichent sans erreur", () => {
  for (const doc of [clean(all()), clean(portals())]) {
    const root = fakeEl("aside"), props = createProps(root, { act: () => {} });
    props.render({ doc, selection: null, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } });
    assert.match(text(root), /Largeur du monde/);
    for (const e of elementsOf(doc)) {
      props.render({ doc, selection: e.ref, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } });
      assert.ok(root.children.length > 1, `${e.label} : panneau rempli`);
    }
  }
});

test("zone de dessin : chaque élément, liens et badges se dessinent sans erreur", () => {
  const v = createView(canvas);
  v.resize(); v.fit(1280);
  for (const doc of [clean(all()), clean(portals())]) {
    v.draw({ doc, selection: null, grid: { step: 16, on: true }, showAllLinks: true, draft: null, linkFrom: null, cursor: null });
    for (const e of elementsOf(doc)) v.draw({ doc, selection: e.ref, grid: { step: 16, on: false }, showAllLinks: false, draft: { x: 0, y: 0, w: 10, h: 10 }, linkFrom: e.ref, cursor: { x: 5, y: 5 } });
  }
  v.frame({ x: 100, y: 100, w: 200, h: 100 });
  assert.ok(v.cam.zoom > 0);
});
