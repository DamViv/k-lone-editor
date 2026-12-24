// SÉLECTION ET SUPPRESSION de TOUS les objets posables (cœur commun des deux éditeurs, src/editor/core/edit.js) :
// chaque élément d'un niveau construit EN MÉMOIRE se resélectionne au clic, se supprime, revient par Annuler et repart
// par Rétablir. La vue fixe (défaut du 22/12/2026 : impossible à sélectionner) : par son bord ou son étiquette, jamais
// par l'intérieur ; elle se déplace et se redimensionne, son bas reste sur 720. Défaut réintroduit : vu.
import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/editor/core/edit.js";
import { srcMutant } from "./helpers/src-mutant.js";

const PX = 1;                                                           // zoom 1 : 1 px d'écran = 1 px du monde
const room = () => ({
  id: "perso-tout", name: "Tout", width: 1920, seed: 1,
  terrain: [{ x: 0, y: 680, w: 1920, h: 40 }],
  exit: { x: 1820, y: 600, w: 40, h: 80 },
  traps: [
    { id: "pointes1", type: "SPIKES", rect: { x: 300, y: 664, w: 48, h: 16 } },
    { id: "porte1", type: "DOOR", rect: { x: 420, y: 560, w: 20, h: 120 }, params: { orient: "V" } },
    { id: "laser1", type: "LASER", rect: { x: 520, y: 400, w: 8, h: 160 } },
    { id: "friable1", type: "CRUMBLE", rect: { x: 600, y: 520, w: 64, h: 16 } },
    { id: "gravite1", type: "GRAVITY_FLIP", rect: { x: 700, y: 560, w: 40, h: 40 } },
    { id: "inverseur1", type: "INVERTER", rect: { x: 780, y: 664, w: 32, h: 16 } },
    { id: "portail1", type: "PORTAL", rect: { x: 860, y: 600, w: 32, h: 64 }, params: { pair: "portail2" } },
    { id: "portail2", type: "PORTAL", rect: { x: 940, y: 600, w: 32, h: 64 }, params: { pair: "portail1" } },
  ],
  plates: [{ id: "bouton1", rect: { x: 1020, y: 674, w: 30, h: 6 }, links: [{ id: "porte1", mode: "HOLD" }] }],
  triggers: [{ id: "declencheur1", rect: { x: 1080, y: 600, w: 40, h: 40 }, trapIds: ["laser1", "porte1"] }],
  purgeZones: [{ id: "purge1", rect: { x: 1160, y: 560, w: 60, h: 60 } }],
  cleaners: [{ id: "nettoyeur1", behavior: "JANITOR", home: { x: 1260, y: 600 } }],
  checkpoints: [{ id: "controle1", rect: { x: 1340, y: 600, w: 40, h: 80 }, spawn: { x: 1350, y: 640 } }],
  stations: [{ id: "s1", x: 1440, y: 640, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "s2", x: 1520, y: 640, bodies: ["RUNNER"], pre: "RUNNER" }],
  squad: [{ x: 1600, y: 640 }],
  view: { x: 160, y: 200, w: 1280, h: 520 },
});

/** Point où cliquer pour attraper l'élément : son centre ; la vue fixe : son étiquette. */
const pointOf = (e) => (e.ref.kind === "view" ? { x: e.rect.x + 10, y: e.rect.y + 10 } : { x: e.rect.x + e.rect.w / 2, y: e.rect.y + e.rect.h / 2 });

/** Parcourt TOUS les éléments sélectionnables : clic → lui-même ; Suppr → parti ; Annuler → revenu ; Rétablir → reparti. */
function everyoneSelectableAndRemovable(M) {
  const d = room(), seen = new Set(), fails = [];
  for (const e of M.selectableOf(d)) {
    const p = pointOf(e), hit = M.hitTest(d, p.x, p.y, 4 * PX, PX);
    if (!M.sameRef(hit, e.ref)) { fails.push(`${e.label} : clic → ${JSON.stringify(hit)}`); continue; }
    let gone;
    try { gone = M.removeRef(d, e.ref); } catch (err) { fails.push(`${e.label} : ${err.message}`); continue; }
    if (M.rectOf(gone, e.ref)) { fails.push(`${e.label} : encore là après Suppr`); continue; }
    const h = M.createHistory(d); h.apply(gone);
    h.undo(); if (!M.rectOf(h.doc, e.ref)) fails.push(`${e.label} : pas revenu par Annuler`);
    h.redo(); if (M.rectOf(h.doc, e.ref)) fails.push(`${e.label} : pas reparti par Rétablir`);
    seen.add(e.ref.kind === "trap" ? d.traps.find((t) => t.id === e.ref.id).type : e.ref.kind);
  }
  return { seen, fails };
}

const EVERY_KIND = ["terrain", "SPIKES", "DOOR", "LASER", "CRUMBLE", "GRAVITY_FLIP", "INVERTER", "PORTAL", "plate", "trigger", "purge", "cleaner", "checkpoint", "station", "squad", "exit", "view"];

test("tous les objets posables se resélectionnent, se suppriment, reviennent par Annuler et repartent par Rétablir (vue fixe comprise)", () => {
  const { seen, fails } = everyoneSelectableAndRemovable(E);
  assert.deepEqual(fails, []);
  assert.deepEqual(EVERY_KIND.filter((k) => !seen.has(k)), [], "chaque sorte d'objet a été parcourue");
});

test("vue fixe : sélectionnée par son bord ou son étiquette, JAMAIS par l'intérieur ; un objet sur le bord garde la priorité", () => {
  const d = room(), v = d.view, view = { kind: "view" };
  assert.ok(E.sameRef(E.hitTest(d, v.x + 3, v.y + 300, 0, PX), view), "bord gauche");
  assert.ok(E.sameRef(E.hitTest(d, v.x + v.w + 4, v.y + 100, 0, PX), view), "juste dehors, bord droit");
  assert.ok(E.sameRef(E.hitTest(d, v.x + 600, v.y - 2, 0, PX), view), "bord haut");
  assert.ok(E.sameRef(E.hitTest(d, v.x + E.VIEW_TAG.w - 2, v.y + E.VIEW_TAG.h - 2, 0, PX), view), "étiquette");
  assert.equal(E.hitTest(d, v.x + 400, v.y + 100, 0, PX), null, "intérieur vide : rien (pas la vue)");
  assert.equal(E.hitTest(d, v.x + 40, v.y + 300, 0, PX), null, "près du bord mais au-delà de la bande : rien");
  assert.equal(E.hitTest(d, 1000, 690, 0, PX).kind, "terrain", "le sol, sur le bas du cadre, reste le sol");
  assert.ok(E.sameRef(E.hitTest(d, v.x + 3, v.y + 300, 0, 0.5), view), "zoom 2 : bande de 3 px du monde");
  assert.equal(E.hitTest(d, v.x + 5, v.y + 300, 0, 0.5), null, "zoom 2 : 5 px du monde, c'est l'intérieur");
});

test("vue fixe : déplacer garde le bas sur 720, redimensionner est borné (160 × 90, largeur du monde) ; Suppr la retire ; unique", () => {
  const d = room(), view = { kind: "view" };
  assert.equal(E.isEditable(d, view), true); assert.equal(E.isResizable(d, view), true);
  const m = E.moveTo(d, view, 320, 0);
  assert.deepEqual(m.view, { x: 320, y: 200, w: 1280, h: 520 }, "y demandé ignoré : bas sur 720");
  assert.equal(E.moveTo(d, view, 5000, 0).view.x, 640, "reste dans la largeur");
  const r = E.resizeTo(d, view, { x: 160, y: 400, w: 640, h: 320 });
  assert.deepEqual(r.view, { x: 160, y: 400, w: 640, h: 320 });
  assert.deepEqual(E.resizeTo(d, view, { x: 160, y: 700, w: 20, h: 20 }).view, { x: 160, y: 630, w: 160, h: 90 }, "taille minimale");
  assert.equal(E.resizeTo(d, view, { x: 160, y: 0, w: 1280, h: 900 }).view.h, 720, "pas plus haut que le monde");
  assert.equal(E.removeRef(d, view).view, undefined, "Suppr : plus de vue fixe");
  assert.throws(() => E.duplicateRef(d, view, 16, 16), E.EditError);
  assert.equal(E.isEditable({ ...d, view: undefined }, view), false);
  assert.equal(E.elementsOf(d).some((e) => e.ref.kind === "view"), false, "la vue fixe n'est pas un objet pour les contrôles de design");
});

test("défaut réintroduit : sans la sélection de la vue fixe dans hitTest (le défaut d'avant), le parcours le voit", async () => {
  const M = await srcMutant("src/editor/core/edit.js", [["  if (v && x >= v.x && x <= v.x + VIEW_TAG.w * px && y >= v.y && y <= v.y + VIEW_TAG.h * px) return { kind: \"view\" };", ""], ["    if (outer && !inner) return { kind: \"view\" };", "    if (outer && !inner && false) return { kind: \"view\" };"]]);
  const { fails } = everyoneSelectableAndRemovable(M);
  assert.equal(fails.length, 1); assert.match(fails[0], /^Limites du niveau : clic/);
});

test("outil Détecteur (22/12/2026) : un tracé pose un DÉTECTEUR (clic seul : faisceau 6 × 120), accepté par le chargeur, redimensionnable, qui ne se colle pas au sol ; défaut réintroduit vu", async () => {
  const { applyDrawTool } = await import("../src/editor/core/tools.js");
  const { TOOLS } = await import("../src/editor/core/options.js");
  const { checkLevel } = await import("../src/editor/core/status.js");
  assert.equal(TOOLS.find((t) => t.id === "detector").family, "mechanisms");
  const d = { id: "perso-det", name: "Détecteur", width: 1280, entry: { x: 100, y: 640 }, exit: { x: 1100, y: 600, w: 40, h: 80 }, terrain: [{ x: 0, y: 680, w: 1280, h: 40 }], traps: [], plates: [{ id: "bouton1", rect: { x: 300, y: 674, w: 30, h: 6 }, links: [] }] };
  const a = applyDrawTool(d, "detector", { x: 200, y: 400, w: 0, h: 0 });
  const p = a.doc.plates.find((x) => x.id === a.ref.id);
  assert.deepEqual({ kind: p.kind, rect: p.rect, links: p.links }, { kind: "DETECTOR", rect: { x: 200, y: 400, w: 6, h: 120 }, links: [] });
  assert.match(p.id, /^detecteur/);
  assert.equal(checkLevel(a.doc).errors.join(" ; "), "");
  assert.equal(E.isResizable(a.doc, a.ref), true);
  assert.equal(E.surfaceSides(a.doc, a.ref), null);
  assert.equal(E.isResizable(d, { kind: "plate", id: "bouton1" }), false, "un bouton garde sa taille");
  const b = applyDrawTool(d, "detector", { x: 200, y: 300, w: 120, h: 6 });
  assert.deepEqual(b.doc.plates.find((x) => x.id === b.ref.id).rect, { x: 200, y: 300, w: 120, h: 6 }, "tracé : la taille tracée");
  const M = await srcMutant("src/editor/core/edit.js", [['  if (kind === "detector") {', '  if (kind === "detector-off") {']]);
  assert.throws(() => M.addRect(d, "detector", { x: 200, y: 400, w: 6, h: 120 }), /inconnu/, "sans la branche : refusé (vu)");
});
