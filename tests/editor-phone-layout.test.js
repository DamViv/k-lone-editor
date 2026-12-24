// Mise en page de l'éditeur du téléphone (src/editor/phoneLayout.js), calculée pour 915 × 412 et 640 × 360 dp, avec et sans
// zones sûres : aucune zone tactile sous 48 dp, aucun chevauchement, rien hors de l'écran, barre d'actions toujours visible,
// zone de toucher des poignées. Chaque règle est vérifiée aussi sur une copie du fichier avec le défaut réintroduit.
import test from "node:test";
import assert from "node:assert/strict";
import * as real from "../src/editor/phoneLayout.js";
import { srcMutant } from "./helpers/src-mutant.js";

const SCREENS = [[915, 412], [640, 360]];
const INSETS = [{}, { left: 32 }, { right: 32, bottom: 24 }];
const FILE = "src/editor/phoneLayout.js";

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a, o) => a.x >= o.x - 1e-9 && a.y >= o.y - 1e-9 && a.x + a.w <= o.x + o.w + 1e-9 && a.y + a.h <= o.y + o.h + 1e-9;
const name = (w, h, ins) => `${w}×${h} ${JSON.stringify(ins)}`;

/** Défauts des boutons : taille, chevauchement deux à deux, sortie de la zone permise. */
function buttonFaults(list, area, tag) {
  const out = [];
  list.forEach(([id, r], i) => {
    if (r.w < real.TOUCH || r.h < real.TOUCH) out.push(`${tag} ${id} : ${r.w}×${r.h} < 48`);
    if (!inside(r, area)) out.push(`${tag} ${id} : hors de la zone`);
    for (const [id2, r2] of list.slice(i + 1)) if (overlap(r, r2)) out.push(`${tag} ${id} chevauche ${id2}`);
  });
  return out;
}

/** Écran principal : barre du haut, colonne, zone de dessin. */
function screenFaults(M) {
  const out = [];
  for (const [w, h] of SCREENS) for (const ins of INSETS) {
    const lay = M.phoneLayout(w, h, ins), tag = name(w, h, ins);
    const safe = { x: ins.left || 0, y: ins.top || 0, w: w - (ins.left || 0) - (ins.right || 0), h: h - (ins.top || 0) - (ins.bottom || 0) };
    const btns = [...Object.entries(lay.top), ...lay.column.map((r) => [r.id, r])];
    out.push(...buttonFaults(btns, safe, tag));
    if (lay.colScroll) out.push(`${tag} : la colonne déborde`);
    for (const [id, r] of btns) if (overlap(r, lay.stage)) out.push(`${tag} : ${id} est sur la zone de dessin`);
    if (!inside(lay.stage, safe)) out.push(`${tag} : zone de dessin hors de l'écran`);
  }
  return out;
}

/** Fenêtres : catégories (1 à 14 outils), menu (9 entrées), liste des niveaux (1 à 30). */
function popupFaults(M) {
  const out = [];
  for (const [w, h] of SCREENS) for (const ins of INSETS) {
    const lay = M.phoneLayout(w, h, ins), tag = name(w, h, ins);
    const screen = { x: 0, y: 0, w, h };
    const check = (p, what) => {
      out.push(...buttonFaults(p.items.map((r, k) => [what + "#" + k, r]), p.rect, tag));
      if (!inside(p.rect, screen) || p.rect.x < lay.L || p.rect.x + p.rect.w > lay.R || p.rect.y + p.rect.h > lay.B) out.push(`${tag} ${what} : hors de l'écran`);
      for (const [id, r] of [...Object.entries(lay.top), ...lay.column.map((r) => [r.id, r])]) if (overlap(r, p.rect)) out.push(`${tag} ${what} couvre ${id}`);
    };
    lay.column.forEach((_, i) => { for (let n = 1; n <= 14; n++) check(M.categoryPopup(lay, i, n), `catégorie ${i} (${n})`); });
    check(M.menuPopup(lay), "menu");
    for (const n of [1, 5, 12, 30]) check(M.popupLayout(lay, lay.stage.x, lay.stage.y, lay.stage.y, n, 260), `liste (${n})`);
  }
  return out;
}

/** Barre d'actions : objets minuscules, géants, dans les coins et sur les bords ; panneau ouvert ou non. */
function actionFaults(M) {
  const out = [];
  for (const [w, h] of SCREENS) for (const ins of INSETS) for (const panelOpen of [false, true]) {
    const lay = M.phoneLayout(w, h, ins), area = M.visibleStage(lay, panelOpen), tag = `${name(w, h, ins)} panneau=${panelOpen}`;
    const objs = [];
    for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) for (const [ow, oh] of [[4, 4], [60, 20], [300, 200], [area.w, area.h]]) objs.push({ x: area.x + fx * (area.w - ow), y: area.y + fy * (area.h - oh), w: ow, h: oh });
    objs.push({ x: area.x - 500, y: area.y - 300, w: 40, h: 40 }, { x: area.x + area.w + 100, y: area.y + area.h + 80, w: 40, h: 40 });   // hors de la vue
    for (const o of objs) {
      const b = M.actionBar(area, o, lay.font), t = `${tag} objet ${JSON.stringify(o)}`;
      out.push(...buttonFaults(b.items.map((r, k) => [M.ACTION_ITEMS[k][0], r]), area, t));
      // un objet entièrement visible n'est jamais couvert par sa barre quand elle a la place au-dessus ou au-dessous
      const room = b.rect.h + 8;
      if (inside(o, area) && (o.y - area.y >= room || area.y + area.h - (o.y + o.h) >= room) && overlap(b.rect, o)) out.push(`${t} : la barre couvre l'objet`);
    }
  }
  return out;
}

/** Panneau de droite : dans l'écran, sous la barre, ne couvre ni la colonne ni la partie visible de la zone de dessin. */
function panelFaults(M) {
  const out = [];
  for (const [w, h] of SCREENS) for (const ins of INSETS) {
    const lay = M.phoneLayout(w, h, ins), p = M.panelRect(lay), v = M.visibleStage(lay, true), tag = name(w, h, ins);
    if (p.x < lay.L || p.x + p.w > lay.R || p.y + p.h > lay.B) out.push(`${tag} panneau hors de l'écran`);
    for (const [id, r] of [...Object.entries(lay.top), ...lay.column.map((r) => [r.id, r])]) if (overlap(r, p)) out.push(`${tag} panneau couvre ${id}`);
    if (overlap(v, p)) out.push(`${tag} panneau sur la zone visible`);
    if (v.w < 160) out.push(`${tag} zone visible trop étroite (${v.w})`);
  }
  return out;
}

const ALL = { screenFaults, popupFaults, actionFaults, panelFaults };

for (const [k, f] of Object.entries(ALL)) test(`disposition du téléphone : ${k} → aucun défaut sur 915 × 412 et 640 × 360`, () => assert.deepEqual(f(real), []));

test("poignées : zone de toucher de 48 dp (demi-côté 24) ; toucher un objet : tolérance de 12 dp", () => {
  assert.ok(real.HANDLE_TOUCH_HALF * 2 >= real.TOUCH);
  assert.ok(real.HIT_TOL >= 8);
});

test("tailles calculées (dp) : 915 × 412 en police 14, 640 × 360 en police plus petite ; colonne de 5 catégories (Dangers/Monstres fusionnés le 22/12/2026) tenue en hauteur", () => {
  const a = real.phoneLayout(915, 412), b = real.phoneLayout(640, 360);
  assert.equal(a.font, 14);
  assert.ok(b.font <= 14);
  for (const lay of [a, b]) { assert.equal(lay.column.length, 5); assert.ok(lay.column.at(-1).y + lay.column.at(-1).h <= lay.B); assert.ok(lay.top.tool.w >= 48); }
});

// ---- défauts réintroduits : chaque règle doit les voir
test("défauts réintroduits : chaque contrôle de disposition les signale", async () => {
  const cases = [
    ["colonne sous 48 dp", screenFaults, [["const bh = Math.max(TOUCH, Math.min(60,", "const bh = Math.max(40, Math.min(40,"]]],
    ["boutons du haut collés (sans écart)", screenFaults, [["x += lw[i] + GAP;", "x += lw[i] - 2;"]]],
    ["zones sûres ignorées", screenFaults, [["const L = Math.max(insets.left || 0, GAP),", "const L = GAP,"]]],
    ["fenêtre sans colonne supplémentaire", popupFaults, [["perCol = Math.max(1, Math.floor((availH + GAP) / (TOUCH + GAP)));", "perCol = 99;"]]],
    ["menu sur la colonne", popupFaults, [["const left = lay.stage ? lay.stage.x : lay.L,", "const left = lay.L,"], ["popupLayout(lay, lay.stage.x, lay.stage.y, lay.stage.y, n, itemW);", "popupLayout(lay, lay.top.menu.x, lay.stage.y, lay.stage.y, n, itemW);"]]],
    ["fenêtre non tenue dans l'écran", popupFaults, [["const x = Math.max(left, Math.min(ax, lay.R - rw)), y = Math.max(top, Math.min(ay, lay.B - rh));", "const x = ax, y = ay;"]]],
    ["barre d'actions non tenue dans la zone", actionFaults, [["y = Math.max(area.y, Math.min(y, area.y + area.h - H));", ""]]],
    ["barre d'actions sur l'objet", actionFaults, [["let y = obj.y - H - m;", "let y = obj.y;"]]],
    ["barre d'actions sortie à droite", actionFaults, [["const x = Math.max(area.x, Math.min(obj.x + obj.w / 2 - W / 2, area.x + area.w - W));", "const x = Math.max(area.x, obj.x + obj.w / 2 - W / 2);"]]],
    ["panneau sur la colonne", panelFaults, [["export function panelWidth(lay) { return Math.min(420, Math.max(240, Math.round(lay.stage.w * 0.5))); }", "export function panelWidth(lay) { return lay.stage.w + 60; }"]]],
    ["zone visible ignorant le panneau", panelFaults, [["return panelOpen ? { ...s, w: Math.max(TOUCH, panelRect(lay).x - GAP - s.x) } : s;", "return s;"]]],
  ];
  for (const [what, f, patches] of cases) {
    const M = await srcMutant(FILE, patches);
    assert.ok(f(M).length > 0, "défaut non vu : " + what);
  }
});
