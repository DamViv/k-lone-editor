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

test("panneau : sol friable = délai seulement (ni caché ni traversable), Supprimer présent ; corps de départ sans « le premier proposé » ; défaut réintroduit vu", async () => {
  const { srcMutant } = await import("./helpers/src-mutant.js");
  const crumblePanel = (P, doc) => { const root = fakeEl("aside"); P.createProps(root, { act: () => {} }).render({ doc, selection: { kind: "trap", id: "friable1" }, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } }); return text(root); };
  const alone = { ...clean(all()), triggers: [] };                       // sol friable que rien ne commande
  const t = crumblePanel({ createProps }, alone);
  assert.match(t, /Délai avant effondrement/); assert.match(t, /s'y pose/); assert.match(t, /Supprimer/);
  assert.doesNotMatch(t, /Piège caché|Piège traversable|Commandé par/);
  assert.match(crumblePanel({ createProps }, clean(all())), /Commandé par/, "relié à un déclencheur : la liste reste");
  assert.match(crumblePanel({ createProps }, { ...alone, traps: alone.traps.map((x) => (x.id === "friable1" ? { ...x, ghost: true } : x)) }), /Piège traversable/, "ancien niveau : on peut encore retirer le réglage");
  const mut = await srcMutant("src/editor/props.js", [["    } else hiddenGhost(doc, sel, t, \"trap\", ctx);", "    } hiddenGhost(doc, sel, t, \"trap\", ctx);"]]);
  assert.match(crumblePanel(mut, alone), /Piège caché/, "le défaut (réglages remis) est vu");
  const single = { ...clean(portals()), roster: ["SHIELD", "RUNNER"] }, root = fakeEl("aside");
  createProps(root, { act: () => {} }).render({ doc: single, selection: { kind: "entry" }, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } });
  assert.match(text(root), /Corps de départ/); assert.doesNotMatch(text(root), /premier proposé/);
});

test("panneau : détecteur = choix visible / invisible (ni « traversable » ni « caché » en double) ; plus d'outil Déclencheur ; activation « par un déclencheur » seulement si déjà posée", async () => {
  const { TOOLS } = await import("../src/editor/core/options.js");
  assert.equal(TOOLS.some((t) => t.id === "trigger"), false, "outil Déclencheur retiré");
  const doc = clean(all()), root = fakeEl("aside"), acts = [];
  const P = createProps(root, { act: (...a) => acts.push(a) });
  P.render({ doc, selection: { kind: "plate", id: "b3" }, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } });
  const t = text(root);
  assert.match(t, /Détecteur/); assert.match(t, /invisible \(apparaît quand on le touche\)/);
  assert.doesNotMatch(t, /Bouton caché|Bouton traversable/);
  P.render({ doc, selection: { kind: "cleaner", id: "nettoyeur1" }, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } });
  assert.doesNotMatch(text(root), /par un déclencheur/);
  const old = { ...doc, cleaners: doc.cleaners.map((c) => (c.id === "nettoyeur1" ? { ...c, activation: { type: "TRIGGER", triggerId: "declencheur1" } } : c)) };
  P.render({ doc: old, selection: { kind: "cleaner", id: "nettoyeur1" }, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } });
  assert.match(text(root), /par un déclencheur \(ancien niveau\)/);
});

test("fil : plus d'outil « Fil » ; la station propose « aucun » / « un fil » (sans « celui du niveau » s'il n'y a pas de fil de niveau) ; un fil posé sur UNE station suffit au jeu", async () => {
  const { TOOLS } = await import("../src/editor/core/options.js");
  const { setStationTether } = await import("../src/editor/core/settings.js");
  const { buildLevel } = await import("../src/core/loader.js");
  assert.equal(TOOLS.some((t) => t.id === "tether"), false);
  const doc = { ...clean(all()), tether: undefined, view: undefined, loops: undefined, traps: [], plates: [], triggers: [], cleaners: [] }, root = fakeEl("aside");
  const P = createProps(root, { act: () => {} });
  P.render({ doc, selection: { kind: "station", id: "s1" }, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } });
  const t = text(root);
  assert.match(t, /Fil de cette station/); assert.match(t, /un fil/); assert.doesNotMatch(t, /celui du niveau/);
  const withRope = setStationTether({ ...doc, stations: doc.stations.map((s) => ({ ...s, gravity: undefined, tether: undefined })) }, "s1", 400);
  assert.equal(withRope.tether, undefined, "aucun fil de niveau ajouté");
  assert.equal(withRope.stations[0].tether, 400);
  assert.ok(buildLevel(withRope).tether, "le jeu construit le fil depuis la station seule");
  const old = { ...doc, tether: { length: 300 } };
  P.render({ doc: old, selection: { kind: "station", id: "s1" }, status: { state: "non validé", errors: [] }, hint: "", prefs: { density: 1280 } });
  assert.match(text(root), /celui du niveau \(300 px\)/, "ancien niveau : le choix reste");
});

// BULLE D'AIDE dans l'éditeur (24/12/2026, demande de l'utilisateur : le texte cachait le niveau) : une petite icône seulement,
// le texte n'est dessiné que pour la bulle SÉLECTIONNÉE
async function hintTexts(mod, selected) {
  const said = [];
  const c2 = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === "measureText" ? () => ({ width: 10 }) : k === "fillText" ? (t) => said.push(String(t)) : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
  const v = mod.createView({ getContext: () => c2, clientWidth: 800, clientHeight: 600, width: 0, height: 0 });
  v.resize(); v.fit(1280);
  const doc = { width: 1280, entry: { x: 96, y: 600 }, exit: { x: 1180, y: 560, w: 40, h: 80 }, terrain: [FLOOR], hints: [{ id: "a", x: 400, y: 560, text: "Texte de la bulle", zone: { x: 300, y: 500, w: 100, h: 140 } }] };
  v.draw({ doc, selection: selected ? { kind: "hint", id: "a" } : null, grid: { step: 16, on: false }, showAllLinks: false, draft: null, linkFrom: null, cursor: null });
  return said.filter((t) => t.includes("Texte de la bulle")).length;
}
test("éditeur : la bulle d'aide est une icône discrète ; son texte n'apparaît que sélectionnée ; défaut réintroduit vu", async () => {
  const view = await import("../src/editor/view.js");
  assert.equal(await hintTexts(view, false), 0, "non sélectionnée : aucun texte sur le niveau");
  assert.equal(await hintTexts(view, true), 1, "sélectionnée : son texte est montré");
  const { srcMutant } = await import("./helpers/src-mutant.js");
  const bad = await srcMutant("src/editor/view.js", [['if (sel && sel.kind === "hint" && sel.id === h.id) {', "if (true) {"]]);
  assert.equal(await hintTexts(bad, false), 1, "défaut (texte toujours dessiné) : vu");
});
