// BARRE DU HAUT (DOM), MENU DE PAUSE (DOM) et ICÔNES : ce qui s'affiche, ce qu'on touche, ce qui est redessiné (et seulement quand il le faut).
import test from "node:test";
import assert from "node:assert/strict";
import { createTopBar, BAR_H, formatClock } from "../src/platform/topbar.js";
import { createPauseMenu } from "../src/platform/pausemenu.js";
import { createTouchControls } from "../src/platform/controls.js";
import { computeScreenLayout } from "../src/platform/scale.js";
import { drawIcon } from "../src/render/icons.js";
import { createRenderer } from "../src/render/renderer.js";
import { REPRINT_TICKS } from "../src/core/constants.js";

/** Faux contexte 2D : compte les appels. */
function ctx2d() {
  const calls = {}, args = {};
  return new Proxy({}, { get(o, k) { if (k === "__calls") return calls; if (k === "__args") return args; if (k in o) return o[k]; if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} }); return (...a) => { calls[k] = (calls[k] || 0) + 1; (args[k] ||= []).push(a); }; }, set(o, k, v) { o[k] = v; return true; } });
}
class El extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.className = ""; this.textContent = ""; this.attrs = {}; this.width = 0; this.height = 0; this._ctx = null; this._cls = null;
    const self = this; this.classList = { _s() { return new Set(String(self.className).split(/\s+/).filter(Boolean)); }, contains(c) { return this._s().has(c); }, toggle(c, f) { const s = this._s(); const on = f === undefined ? !s.has(c) : f; on ? s.add(c) : s.delete(c); self.className = [...s].join(" "); } }; }
  appendChild(c) { this.children.push(c); return c; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getContext() { return (this._ctx ||= ctx2d()); }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.rw || 0, height: this.rh || 0 }; }
}
const doc = { createElement: (t) => new El(t) };
const press = (el, props = {}) => el.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 1, ...props }));
const hidden = (el) => el.classList.contains("hidden");

function makeBar(over = {}) {
  const log = { paint: [], mini: [], hit: [], calls: [] };
  const api = {
    paintIcon: (g, ch, px, dead) => log.paint.push([ch, px, dead]), drawMiniMap: (g, w, h) => log.mini.push([w, h]), onMini: (ph, x, y, w, h) => log.hit.push([ph, x, y, w, h]),
    getLevel: () => LV, getState: () => ST, onMenu: () => log.calls.push("menu"), onSelect: (i) => log.calls.push("select" + i), onZoom: () => log.calls.push("zoom"), onRecenter: () => log.calls.push("recenter"),
  };
  const parent = new El("body"), side = over.side ? new El("div") : null, bar = createTopBar(doc, parent, api, { sideParent: side });
  return { bar, parent, log };
}
let LV = { roster: ["RUNNER", "VACUUM", "ATTRACTOR"], maxCarcasses: 3, width: 20480 };
let ST = { deaths: 2, gravityDir: 1, carcasses: [], nextChassis: "VACUUM", phase: "PLAYING", tick: 0, reprintEndTick: 0 };

test("barre : 72 px, cachée au départ, dans le parent ; tous les boutons existent", () => {
  const { bar, parent } = makeBar();
  assert.equal(BAR_H, 64);
  assert.ok(parent.children.includes(bar.el)); assert.equal(hidden(bar.el), true);
  bar.setVisible(true); assert.equal(hidden(bar.el), false); bar.setVisible(false); assert.equal(hidden(bar.el), true);
  assert.equal(bar.buttons.robots.length, 4);
  for (const b of [bar.buttons.menu, bar.buttons.zoom, bar.buttons.recenter]) assert.ok(b.attrs["aria-label"], "libellé d'accessibilité");
});

test("barre : morts, gravité, corps laissés, robots (icônes seules, surlignage), réimpression", () => {
  const { bar, log } = makeBar();
  ST = { ...ST, deaths: 3, gravityDir: -1, nextChassis: "ATTRACTOR", carcasses: [{ chassis: "RUNNER", id: 1, phase: "SOLID" }, { chassis: "VACUUM", id: 2, phase: "DISSOLVING" }] };
  bar.update(ST, LV, 2);
  assert.equal(bar.parts.deaths.textContent, "MORTS 3"); assert.equal(bar.parts.grav.textContent, "↑ GRAV."); assert.equal(hidden(bar.parts.grav), false, "gravité inversée : affichée");
  const slots = bar.parts.slots.map((s) => [hidden(s), s.classList.contains("full")]);
  assert.deepEqual(slots, [[false, true], [false, false], [false, false], [true, false]], "3 cases, 1 corps (celui qui se dissout ne compte plus)");
  assert.deepEqual(bar.buttons.robots.map(hidden), [false, false, false, true]); assert.equal(hidden(bar.parts.robotsBox), false);
  assert.deepEqual(bar.buttons.robots.map((b) => b.classList.contains("sel")), [false, false, true, false], "le prochain corps est surligné");
  assert.deepEqual(log.paint.filter((p) => p[2] === false).map((p) => p[0]), ["RUNNER", "VACUUM", "ATTRACTOR"]);
  assert.ok(log.paint.every((p) => p[1] === 96 || p[1] === 48), "icônes de robots de 48 px et cases de 24 px (à densité 2)");
  assert.equal(log.paint.find((p) => p[2] === true)[0], "RUNNER", "le corps laissé est dessiné K.O.");
  ST = { ...ST, phase: "REPRINTING", tick: 50, reprintEndTick: 50 + Math.round(REPRINT_TICKS / 2) };   // à mi-impression, quelle que soit sa durée
  bar.update(ST, LV, 2);
  const w = parseFloat(bar.parts.reprint.style.width);
  assert.equal(hidden(bar.parts.reprint), false); assert.ok(w >= 45 && w <= 55, `barre de réimpression à mi-course : ${w} %`);
  ST = { ...ST, phase: "PLAYING" }; bar.update(ST, LV, 2); assert.equal(hidden(bar.parts.reprint), true);
});

test("compteurs : la GRAVITÉ n'est affichée que lorsqu'elle est inversée (elle ne prend de place que quand elle sert)", () => {
  const { bar } = makeBar();
  bar.update({ ...ST, gravityDir: 1 }, LV, 1);
  assert.equal(hidden(bar.parts.grav), true, "gravité normale : rien");
  bar.update({ ...ST, gravityDir: -1 }, LV, 1);
  assert.equal(hidden(bar.parts.grav), false); assert.equal(bar.parts.grav.textContent, "↑ GRAV.");
  bar.update({ ...ST, gravityDir: 1 }, LV, 1);
  assert.equal(hidden(bar.parts.grav), true, "redevenue normale : de nouveau caché");
  const { bar: b2 } = makeBar({ side: true });
  b2.dock(computeScreenLayout(915, 412, { top: 0, right: 0, bottom: 0, left: 0 }, { barH: BAR_H, controls: true, robots: 3 }));
  b2.update({ ...ST, gravityDir: -1 }, LV, 1);
  assert.equal(hidden(b2.side.grav), false, "dans la colonne aussi");
  b2.update({ ...ST, gravityDir: 1 }, LV, 1);
  assert.equal(hidden(b2.side.grav), true);
});

test("compteurs : chronomètre du niveau en m:ss (ticks de la partie), figé à la victoire", () => {
  assert.equal(formatClock(0), "0:00"); assert.equal(formatClock(59), "0:00"); assert.equal(formatClock(60 * 42), "0:42"); assert.equal(formatClock(60 * 125 + 30), "2:05");
  const { bar } = makeBar();
  bar.update({ ...ST, tick: 60 * 42 }, LV, 1); assert.equal(bar.parts.clock.textContent, "0:42");
  bar.update({ ...ST, tick: 60 * 99, phase: "WON", winTick: 60 * 61 }, LV, 1); assert.equal(bar.parts.clock.textContent, "1:01", "à la victoire : le temps de la victoire");
});

test("colonne de gauche : compteurs et boutons de corps y vont quand la place suffit ; sinon (repli) ils restent dans la barre", () => {
  const { bar, log } = makeBar({ side: true }), ins = { top: 0, right: 0, bottom: 0, left: 0 };
  const lay = computeScreenLayout(915, 412, ins, { barH: BAR_H, controls: true, robots: 3 });
  assert.equal(lay.robotsInColumn, true);
  bar.dock(lay); bar.update({ ...ST, nextChassis: "VACUUM" }, LV, 1);                    // état explicite (ST est modifié par d'autres tests)
  assert.deepEqual(bar.getDock(), { counters: "side", robots: "side", queue: "bar" });
  assert.equal(hidden(bar.parts.counters), true, "plus de compteurs dans la barre"); assert.equal(hidden(bar.parts.robotsBox), true, "plus de corps dans la barre");
  assert.equal(hidden(bar.side.counters), false); assert.equal(hidden(bar.side.robotsBox), false);
  lay.buttons.robots.forEach((r, i) => { const st = bar.side.robots[i].style; assert.deepEqual([parseFloat(st.left), parseFloat(st.top), parseFloat(st.width)], [r.x, r.y, r.w], "corps " + i); });
  press(bar.side.robots[2]); assert.equal(log.calls.at(-1), "select2", "le bouton de la colonne choisit CE corps");
  assert.deepEqual(bar.side.robots.map((b) => b.classList.contains("sel")), [false, true, false, false], "le prochain corps est surligné");
  // repli : un écran trop bas pour 3 corps (360 px avec une barre de gestes) -> les corps reviennent dans la barre, les compteurs restent
  const low = computeScreenLayout(780, 360, { ...ins, bottom: 24 }, { barH: BAR_H, controls: true, robots: 3 });
  assert.equal(low.robotsInColumn, false); assert.equal(low.countersInColumn, true);
  bar.dock(low); bar.update(ST, LV, 1);
  assert.deepEqual(bar.getDock(), { counters: "side", robots: "bar", queue: "bar" });
  assert.equal(hidden(bar.parts.robotsBox), false, "corps dans la barre"); assert.equal(hidden(bar.side.robotsBox), true);
  // ordinateur : pas de commandes, tout dans la barre
  bar.dock(computeScreenLayout(1920, 1080, ins, { barH: BAR_H, controls: false, robots: 3 })); bar.update(ST, LV, 1);
  assert.deepEqual(bar.getDock(), { counters: "bar", robots: "bar", queue: "bar" });
  assert.equal(hidden(bar.parts.counters), false); assert.equal(hidden(bar.side.counters), true);
});

test("équipe ORDRE IMPOSÉ : la file des robots remplace les boutons de corps ; déjà sortis K.O., celui en jeu, le suivant ; tout K.O. à l'épuisement", () => {
  const { bar, log } = makeBar({ side: true });
  const lv = { roster: ["VACUUM", "RUNNER"], maxCarcasses: 3, width: 20480, team: { mode: "ORDERED", bodies: ["VACUUM", "RUNNER", "VACUUM"] } };
  const lay = computeScreenLayout(915, 412, { top: 0, right: 0, bottom: 0, left: 0 }, { barH: BAR_H, controls: true, robots: 0, queue: 3 });
  bar.dock(lay);
  const st = { ...ST, nextChassis: "RUNNER", team: { next: 1 }, robot: { chassis: "VACUUM" }, phase: "PLAYING" };
  bar.update(st, lv, 1);
  assert.equal(bar.getDock().queue, "side");
  assert.equal(hidden(bar.side.robotsBox), true, "boutons de corps masqués (aucun choix en ordre imposé)"); assert.equal(hidden(bar.parts.robotsBox), true);
  assert.equal(hidden(bar.side.queueBox), false);
  const cls = (q) => ["used", "cur", "next"].filter((c) => q.classList.contains(c)).join("") || "-";
  assert.deepEqual(bar.side.queue.slice(0, 4).map((q) => (hidden(q) ? "caché" : cls(q))), ["cur", "next", "-", "caché"]);
  lay.buttons.queue.forEach((r, i) => assert.equal(parseFloat(bar.side.queue[i].style.left), r.x, "icône " + i + " à son rectangle"));
  bar.update({ ...st, team: { next: 3 }, robot: { chassis: "VACUUM" } }, lv, 1);
  assert.deepEqual(bar.side.queue.slice(0, 3).map(cls), ["used", "used", "cur"], "le dernier robot est en jeu");
  bar.update({ ...st, team: { next: 3 }, robot: null, phase: "LOST" }, lv, 1);
  assert.deepEqual(bar.side.queue.slice(0, 3).map(cls), ["used", "used", "used"], "équipe épuisée");
  assert.ok(log.paint.some((p) => p[2] === true), "les robots sortis sont dessinés K.O.");
});

test("équipe ORDRE LIBRE : un compteur « ×n » par corps ; grisé à 0", () => {
  const { bar } = makeBar();
  const lv = { roster: ["RUNNER", "VACUUM", "SHIELD"], maxCarcasses: 3, width: 20480, team: { mode: "FREE", bodies: ["RUNNER", "VACUUM", "VACUUM", "SHIELD"] } };
  bar.update({ ...ST, nextChassis: "VACUUM", team: { left: [0, 2, 1] } }, lv, 1);
  assert.equal(hidden(bar.parts.robotsBox), false, "les boutons restent : on choisit parmi les restants");
  assert.deepEqual(bar.parts.counts.slice(0, 3).map((n) => n.textContent), ["×0", "×2", "×1"]);
  assert.deepEqual(bar.buttons.robots.slice(0, 3).map((b) => b.classList.contains("off")), [true, false, false], "COUREUR épuisé : grisé");
  assert.equal(hidden(bar.parts.queueBox), true, "pas de file en ordre libre");
  bar.update({ ...ST, nextChassis: "RUNNER" }, { ...lv, team: undefined }, 1);
  assert.equal(hidden(bar.parts.counts[0]), true, "sans équipe : pas de compteur");
});

test("barre : un seul corps = aucun bouton de robot ; moins de cases si le niveau en laisse moins", () => {
  const { bar } = makeBar();
  bar.update(ST, { ...LV, roster: ["RUNNER"], maxCarcasses: 1 }, 1);
  assert.equal(hidden(bar.parts.robotsBox), true);
  assert.deepEqual(bar.parts.slots.map(hidden), [false, true, true, true]);
  bar.update(ST, { ...LV, maxCarcasses: undefined }, 1);
  assert.deepEqual(bar.parts.slots.map(hidden), [false, false, false, true], "3 par défaut");
});

test("barre : les icônes ne sont redessinées que quand elles changent (robots, densité), pas à chaque image", () => {
  const { bar, log } = makeBar();
  bar.update(ST, LV, 2); const n = log.paint.length;
  for (let i = 0; i < 30; i++) bar.update(ST, LV, 2);
  assert.equal(log.paint.length, n, "30 images : aucun redessin");
  bar.update({ ...ST, carcasses: [{ chassis: "SHIELD", id: 9, phase: "SOLID" }] }, LV, 2);
  assert.equal(log.paint.length, n + 1, "un nouveau corps laissé : une seule icône de plus");
  bar.update(ST, LV, 3);
  assert.ok(log.paint.length > n + 1, "autre densité d'écran : tout est redessiné nettement");
});

test("barre : toucher les boutons appelle les bonnes actions ; la mini-carte : toucher / glisser / lâcher (coordonnées dans son cadre), un seul doigt, jamais d'imprimante", () => {
  const { bar, log } = makeBar();
  press(bar.buttons.menu); press(bar.buttons.zoom); press(bar.buttons.recenter);
  bar.buttons.robots.forEach((b) => press(b));
  assert.deepEqual(log.calls, ["menu", "zoom", "recenter", "select0", "select1", "select2", "select3"]);
  const m = bar.buttons.mini, ptr = (t, props) => m.dispatchEvent(Object.assign(new Event(t), props));
  m.rw = 92; m.rh = 52;
  ptr("pointerdown", { pointerId: 1, clientX: 20, clientY: 30 });
  ptr("pointermove", { pointerId: 1, clientX: 40, clientY: 31 });
  ptr("pointerdown", { pointerId: 2, clientX: 80, clientY: 5 });     // un 2e doigt : ignoré
  ptr("pointermove", { pointerId: 2, clientX: 81, clientY: 5 });
  ptr("pointerup", { pointerId: 2 });
  ptr("pointerup", { pointerId: 1 });
  ptr("pointermove", { pointerId: 1, clientX: 60, clientY: 30 });    // doigt levé : plus rien
  assert.deepEqual(log.hit, [["begin", 20, 30, 92, 52], ["move", 40, 31, 92, 52], ["end", 0, 0, 0, 0]]);
  assert.deepEqual(log.calls, ["menu", "zoom", "recenter", "select0", "select1", "select2", "select3"], "aucune autre action (plus d'imprimante)");
});

test("barre : la mini-carte prend la largeur qui garde le rapport du niveau (16:9 -> 92 × 52), au moins 48 px (zone tactile), au plus 380", () => {
  const { bar } = makeBar();
  const m = bar.buttons.mini, w = (lv) => { bar.update(ST, lv, 1); return [parseFloat(m.style.width), parseFloat(m.style.height)]; };
  assert.deepEqual(w(LV), [92, 52], "niveau 1280 × 720");
  assert.deepEqual(w({ ...LV, width: 640 * 16, view: { x: 0, y: 360, w: 640, h: 360 } }), [92, 52], "vue fixe 640 × 360");
  assert.deepEqual(w({ ...LV, width: 2560 * 16 }), [185, 52], "niveau deux fois plus large : carte deux fois plus large");
  assert.deepEqual(w({ ...LV, width: 6400 * 16 }), [380, 52], "plafond");
  assert.deepEqual(w({ ...LV, width: 300 * 16 }), [48, 52], "niveau très étroit : 48 px au moins (marges dans la carte)");
  assert.ok(52 >= 48, "hauteur tactile ≥ 48 dp");
});

test("barre : la mini-carte est redessinée à chaque image, à la taille du rectangle, nette sur un écran dense", () => {
  const { bar, log } = makeBar();
  bar.buttons.mini.rw = 300; bar.buttons.mini.rh = 48;
  bar.update(ST, LV, 2); bar.update(ST, LV, 2);
  assert.deepEqual(log.mini, [[300, 48], [300, 48]]);
  assert.equal(bar.buttons.mini.width, 600); assert.equal(bar.buttons.mini.height, 96);
  assert.deepEqual(bar.buttons.mini.getContext().__args.setTransform.at(-1), [2, 0, 0, 2, 0, 0]);
});

test("barre : le libellé du bouton de menu change (MENU / ÉDITEUR)", () => {
  const { bar } = makeBar();
  assert.equal(bar.parts.menuLabel.textContent, "MENU");
  bar.setMenuLabel("ÉDITEUR"); assert.equal(bar.parts.menuLabel.textContent, "ÉDITEUR");
});

test("menu de pause : 5 grands boutons (QUITTER seulement si l'application sait quitter), chacun appelle son action", () => {
  const calls = [];
  const acts = { resume: () => calls.push("resume"), levels: () => calls.push("levels"), editor: () => calls.push("editor"), restart: () => calls.push("restart") };
  const web = createPauseMenu(doc, new El("body"), acts);
  assert.deepEqual(Object.keys(web.buttons), ["resume", "levels", "editor", "restart", "quit"]);
  assert.deepEqual(Object.values(web.buttons).map((b) => b.textContent), ["REPRENDRE", "CHOIX DU NIVEAU", "ÉDITEUR DE NIVEAU", "RECOMMENCER LE NIVEAU", "QUITTER"]);
  assert.equal(hidden(web.buttons.quit), true, "navigateur : pas de QUITTER");
  assert.equal(web.isVisible(), false); web.setVisible(true); assert.equal(web.isVisible(), true);
  for (const k of ["resume", "levels", "editor", "restart"]) press(web.buttons[k]);
  press(web.buttons.quit);
  assert.deepEqual(calls, ["resume", "levels", "editor", "restart"], "QUITTER sans action ne fait rien");
  const native = createPauseMenu(doc, new El("body"), { ...acts, quit: () => calls.push("quit") });
  assert.equal(hidden(native.buttons.quit), false); press(native.buttons.quit); assert.equal(calls.at(-1), "quit");
  native.setSubtitle("Niveau 5 · Chaîne · 2 morts"); assert.equal(native.el.children[1].textContent, "Niveau 5 · Chaîne · 2 morts");
});

test("commandes : quatre groupes (◀ ▶ | ▲ | REC | ⏻) ; mort et REC cachés tant qu'on ne les demande pas ; place() pose les rectangles calculés", () => {
  const root = new El("div"), c = createTouchControls(doc, root);
  assert.deepEqual(Object.keys(c.buttons).sort(), ["die", "jump", "left", "rec", "right"]);
  assert.deepEqual([...c.groups.rec.children], [c.buttons.rec], "REC : son propre groupe");
  assert.equal(c.isRecVisible(), false, "REC caché au départ");
  c.setRecVisible(true); assert.equal(hidden(c.groups.rec), false); c.setRecVisible(false); assert.equal(hidden(c.groups.rec), true);
  assert.deepEqual([...c.groups.left.children], [c.buttons.left, c.buttons.right]);
  assert.deepEqual([...c.groups.jump.children], [c.buttons.jump], "le saut a son propre groupe");
  assert.deepEqual([...c.groups.die.children], [c.buttons.die], "la mort aussi, à part");
  assert.equal(root.children.length, 4);
  assert.equal(c.isDieVisible(), false, "caché au départ");
  c.setDieVisible(true); assert.equal(c.isDieVisible(), true); assert.equal(hidden(c.groups.die), false);
  c.setVisible(false); assert.equal(hidden(c.groups.left) && hidden(c.groups.jump) && hidden(c.groups.die), true, "tout masqué");
  c.setVisible(true); assert.equal(hidden(c.groups.die), false, "on revient à l'état demandé");
  c.setDieVisible(false); assert.equal(hidden(c.groups.die), true);
  const lay = computeScreenLayout(915, 412, { top: 0, right: 0, bottom: 0, left: 0 }, { barH: 72, controls: true });
  c.place(lay);
  for (const k of ["left", "jump", "rec", "die"]) {
    const r = lay.groups[k], st = c.groups[k].style;
    assert.deepEqual([parseFloat(st.left), parseFloat(st.top), parseFloat(st.width), parseFloat(st.height)].map((v) => Math.round(v)), [r.x, r.y, r.w, r.h].map((v) => Math.round(v)), k);
  }
  assert.equal(parseFloat(c.buttons.jump.style.width), lay.btn); assert.equal(parseFloat(c.buttons.die.style.width), lay.btn, "⏻ : de la taille de ▲");
  assert.equal(parseFloat(c.buttons.rec.style.width), lay.btn, "REC : de la taille de ▲");
  assert.ok(lay.groups.rec.y > lay.groups.die.y && lay.groups.rec.y < lay.groups.jump.y, "REC entre ⏻ (au-dessus) et ▲ (en dessous)");
});

test("commandes : les icônes sont dessinées à la taille de leur bouton (⏻ à la sienne) et seulement quand la taille change", () => {
  const c = createTouchControls(doc, new El("div"));
  c.paintIcons(64, 2);
  const icoOf = (b) => b.children[0];
  assert.equal(icoOf(c.buttons.left).width, Math.round(64 * 0.62 * 2)); assert.ok(icoOf(c.buttons.jump).getContext().__calls.fill > 0, "une flèche pleine");
  assert.equal(icoOf(c.buttons.die).width, Math.round(64 * 0.62 * 2), "⏻ dessiné à la taille des autres boutons");
  const g = icoOf(c.buttons.die).getContext(), n = g.__calls.stroke;
  assert.ok(n >= 2, "⏻ : un arc et une barre, au trait");
  c.paintIcons(64, 2); assert.equal(g.__calls.stroke, n, "même taille : pas de redessin");
});

test("icônes : chaque forme dessine quelque chose, une forme inconnue ne dessine rien ; ⏻ est au trait (pas de remplissage : sobre)", () => {
  { const g = ctx2d(); drawIcon(g, "power", 64); assert.ok((g.__calls.stroke || 0) >= 2); assert.equal(g.__calls.fill || 0, 0, "aucun aplat"); }
  for (const k of ["left", "right", "jump", "burger", "zoom", "recenter", "power"]) { const g = ctx2d(); drawIcon(g, k, 64); assert.ok((g.__calls.fill || 0) + (g.__calls.stroke || 0) > 0, k); }
  const g = ctx2d(); drawIcon(g, "inconnue", 64); assert.equal((g.__calls.fill || 0) + (g.__calls.stroke || 0), 0);
});

test("rendu : les icônes de robots sont recadrées au plus près de ce qui est dessiné (les marges transparentes sont ignorées) pour apparaître le plus grand possible", () => {
  const mkCanvas = (w, h) => {
    const g = ctx2d();
    g.getImageData = (x, y, ww, hh) => { const d = new Uint8ClampedArray(ww * hh * 4); for (let yy = Math.floor(hh * 0.25); yy < Math.floor(hh * 0.75); yy++) for (let xx = Math.floor(ww * 0.3); xx < Math.floor(ww * 0.6); xx++) d[(yy * ww + xx) * 4 + 3] = 255; return { data: d }; };
    return { width: w, height: h, getContext: () => g };
  };
  const r = createRenderer(ctx2d(), { createCanvas: mkCanvas }), out = ctx2d();
  r.drawIconFit(out, "RUNNER", false, 10, 20, 100, 100);
  const a = out.__args.drawImage.at(-1);
  assert.ok(a[1] > 0 && a[2] > 0 && a[3] < a[0].width && a[4] < a[0].height, "on ne copie que la partie visible : " + JSON.stringify(a.slice(1, 5)));
  assert.ok(Math.abs(a[7] / a[8] - a[3] / a[4]) < 1e-9, "proportions respectées");
  assert.ok(a[5] >= 10 && a[6] >= 20 && a[5] + a[7] <= 110 + 1e-9 && a[6] + a[8] <= 120 + 1e-9, "dans le rectangle demandé");
  r.paintIcon(out, "RUNNER", 50, true);
  assert.ok(out.__calls.clearRect >= 1);
});
