import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { menuLayout, hitMenu, winLayout, hitWin, MENU_STYLE, LEVELS_PER_PAGE } from "../src/render/menu.js";
import { createSave, safeLocalStorage } from "../src/platform/save.js";
import { createRenderer } from "../src/render/renderer.js";
import { createApp } from "../src/platform/app.js";
import { buildLevel } from "../src/core/loader.js";
import { createGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";

const ev = (type, props = {}) => Object.assign(new Event(type), props);
const raw = (n) => JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8"));
const inRect = (r, W = 1280, H = 720) => r.x >= 0 && r.y >= 0 && r.x + r.w <= W && r.y + r.h <= H;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ===================== MISE EN PAGE =====================
test("menu : 12 grandes cartes par page, toutes dans l'écran, sans chevauchement, assez grandes pour le pouce", () => {
  const lay = menuLayout(12);
  assert.equal(lay.cards.length, 12);
  assert.equal(LEVELS_PER_PAGE, 12);
  for (const c of lay.cards) { assert.ok(inRect(c), `carte ${c.index}`); assert.ok(c.w >= 200 && c.h >= 100); }
  for (let i = 0; i < lay.cards.length; i++) for (let j = i + 1; j < lay.cards.length; j++) assert.ok(!overlap(lay.cards[i], lay.cards[j]), `${i}/${j}`);
  for (const b of [lay.buttons.resume, lay.buttons.restart]) { assert.ok(inRect(b)); assert.ok(b.h >= 48); }
  for (const c of lay.cards) for (const b of [lay.buttons.resume, lay.buttons.restart]) assert.ok(!overlap(c, b), "les boutons du bas ne recouvrent aucune carte");
  assert.equal(lay.buttons.prev, null);                              // une seule page : pas de flèches
});

test("menu : au-delà de 12 niveaux, des pages avec des flèches ; chaque page montre les bons niveaux", () => {
  const lay0 = menuLayout(17, 0), lay1 = menuLayout(17, 1);
  assert.equal(lay0.pages, 2);
  assert.deepEqual(lay0.cards.map((c) => c.index), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(lay1.cards.map((c) => c.index), [12, 13, 14, 15, 16]);
  assert.ok(lay0.buttons.prev && lay0.buttons.next && inRect(lay0.buttons.next));
  assert.equal(menuLayout(17, 99).page, 1, "page hors limites ramenée dans les limites");
  assert.equal(menuLayout(17, -5).page, 0);
  assert.equal(menuLayout(0).cards.length, 0);
});

test("menu : hitMenu trouve la carte sous le doigt (centre et coins), les boutons du bas et les flèches, null ailleurs", () => {
  const lay = menuLayout(17, 0);
  for (const c of lay.cards) {
    assert.deepEqual(hitMenu(17, 0, c.x + c.w / 2, c.y + c.h / 2), { type: "level", index: c.index });
    assert.deepEqual(hitMenu(17, 0, c.x + 2, c.y + 2), { type: "level", index: c.index });
    assert.deepEqual(hitMenu(17, 0, c.x + c.w - 2, c.y + c.h - 2), { type: "level", index: c.index });
  }
  const b = lay.buttons;
  assert.deepEqual(hitMenu(17, 0, b.resume.x + 5, b.resume.y + 5), { type: "resume" });
  assert.deepEqual(hitMenu(17, 0, b.restart.x + 5, b.restart.y + 5), { type: "restart" });
  assert.deepEqual(hitMenu(17, 0, b.next.x + 5, b.next.y + 5), { type: "page", delta: 1 });
  assert.deepEqual(hitMenu(17, 0, b.prev.x + 5, b.prev.y + 5), { type: "page", delta: -1 });
  assert.equal(hitMenu(17, 0, 5, 5), null);
  const empty = menuLayout(12).cards[5];                             // 6e emplacement : vide quand il n'y a que 5 niveaux
  assert.equal(hitMenu(5, 0, empty.x + 20, empty.y + 20), null, "une case vide n'est pas un niveau");
});

test("menu : les boutons NOUVEAU NIVEAU et IMPORTER tiennent dans la ligne du bas sans rien chevaucher (y compris les flèches de page)", () => {
  for (const n of [5, 11, 17]) {
    const lay = menuLayout(n);
    const bs = Object.values(lay.buttons).filter(Boolean);
    for (const b of bs) assert.ok(inRect(b) && b.h >= 48, JSON.stringify(b));
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) assert.ok(!overlap(bs[i], bs[j]), `${n} niveaux : boutons ${i}/${j}`);
    for (const c of lay.cards) for (const b of bs) assert.ok(!overlap(c, b));
  }
  assert.deepEqual(hitMenu(5, 0, menuLayout(5).buttons.newLevel.x + 5, menuLayout(5).buttons.newLevel.y + 5), { type: "new" });
  assert.deepEqual(hitMenu(5, 0, menuLayout(5).buttons.importLevel.x + 5, menuLayout(5).buttons.importLevel.y + 5), { type: "import" });
});

test("menu : le crayon d'une carte PERSO ouvre l'éditeur, le reste de la carte lance le niveau ; une carte de la campagne n'a pas de crayon", () => {
  const c = menuLayout(8).cards[6];
  const custom = (i) => i === 6;
  assert.deepEqual(hitMenu(8, 0, c.edit.x + 5, c.edit.y + 5, custom), { type: "edit", index: 6 });
  assert.deepEqual(hitMenu(8, 0, c.x + 20, c.y + 20, custom), { type: "level", index: 6 });
  const camp = menuLayout(8).cards[2];
  assert.deepEqual(hitMenu(8, 0, camp.edit.x + 5, camp.edit.y + 5, custom), { type: "level", index: 2 }, "pas de crayon sur la campagne");
  assert.ok(c.edit.w >= 56 && c.edit.h >= 40, "assez grand pour le doigt");
  assert.ok(c.edit.x >= c.x && c.edit.x + c.edit.w <= c.x + c.w && c.edit.y >= c.y && c.edit.y + c.edit.h <= c.y + c.h, "dans sa carte");
});

test("rendu : une carte perso affiche son état (à tester / validé) ; la campagne n'affiche rien de tel", () => {
  const lv = buildLevel(raw("mvp-01"));
  const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
  r.setMenu({ items: [{ name: "Camp", difficulty: 1, roster: ["RUNNER"], done: false, deaths: 0, current: false }, { name: "Perso A", difficulty: 1, roster: ["RUNNER"], done: false, deaths: 0, current: false, custom: true, validated: false }, { name: "Perso B", difficulty: 1, roster: ["RUNNER"], done: false, deaths: 0, current: false, custom: true, validated: true }], page: 0, hot: null });
  r.draw(createGame(lv, []), lv, 0);
  const t = texts(ctx);
  assert.ok(t.includes("PERSO · À TESTER") && t.includes("PERSO · VALIDÉ"));
  assert.equal(t.filter((s) => /PERSO/.test(s)).length, 2);
  assert.deepEqual(r.hitMenu(menuLayout(3).cards[1].edit.x + 5, menuLayout(3).cards[1].edit.y + 5), { type: "edit", index: 1 });
  assert.deepEqual(r.hitMenu(menuLayout(3).cards[0].edit.x + 5, menuLayout(3).cards[0].edit.y + 5), { type: "level", index: 0 });
});

test("écran de victoire : boutons dans l\'écran, sans chevauchement, avec ou sans niveau suivant", () => {
  for (const hasNext of [true, false]) {
    const lay = winLayout(hasNext);
    const bs = Object.values(lay.buttons).filter(Boolean);
    assert.equal(bs.length, hasNext ? 3 : 2);
    for (const b of bs) { assert.ok(inRect(b)); assert.ok(b.h >= 56 && b.w >= 110); assert.ok(b.x >= lay.panel.x && b.x + b.w <= lay.panel.x + lay.panel.w, "dans le panneau"); }
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) assert.ok(!overlap(bs[i], bs[j]));
  }
  const l = winLayout(true).buttons;
  assert.equal(hitWin(true, l.next.x + 5, l.next.y + 5), "next");
  assert.equal(hitWin(true, l.replay.x + 5, l.replay.y + 5), "replay");
  assert.equal(hitWin(true, l.menu.x + 5, l.menu.y + 5), "menu");
  assert.equal(hitWin(false, l.next.x + 5, l.next.y + 5), null, "pas de bouton 'suivant' au dernier niveau");
  assert.equal(hitWin(true, 10, 10), null);
});

test("sauvegarde : un niveau terminé reste terminé après un redémarrage, avec son meilleur score", () => {
  const st = fakeStore();
  const a = createSave(st);
  assert.equal(a.isDone("x"), false);
  assert.equal(a.markDone("x", 5, 900), true);
  assert.equal(a.markDone("x", 7, 500), false, "moins bon (plus de morts) : pas un record");
  assert.equal(a.markDone("x", 3, 1200), true, "moins de morts : record");
  assert.equal(a.markDone("x", 3, 800), true, "autant de morts, plus rapide : record");
  assert.equal(a.markDone("x", 3, 800), false, "égalité : pas un nouveau record");
  const b = createSave(st);                                            // "redémarrage" : même stockage
  assert.equal(b.isDone("x"), true);
  assert.deepEqual(b.best("x"), { deaths: 3, ticks: 800 });
  assert.equal(b.best("y"), null);
  assert.equal(b.count(), 1);
  b.setLast("x"); assert.equal(createSave(st).last(), "x");
  b.reset(); assert.equal(createSave(st).isDone("x"), false);
});

test("sauvegarde : jamais de plantage (stockage absent, refusé, ou contenu illisible)", () => {
  const none = createSave(null);
  assert.equal(none.markDone("x", 1, 1), true);
  assert.equal(none.isDone("x"), true, "sans stockage, la progression vit au moins pendant la session");
  for (const bad of ["{pas du json", "[]", "null", '{"done":42}', '{"done":null}']) {
    const s = createSave(fakeStore({ "neon-sacrifice:v1": bad }));
    assert.equal(s.isDone("x"), false, bad);
    assert.doesNotThrow(() => s.markDone("x", 1, 1));
  }
  const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  const s2 = createSave(full);
  assert.doesNotThrow(() => s2.markDone("x", 1, 1));
  assert.equal(safeLocalStorage({ localStorage: { setItem() { throw new Error("privé"); }, removeItem() {}, getItem() { return null; } } }), null);
  assert.equal(safeLocalStorage({}), null);
  assert.equal(safeLocalStorage(null), null);
  const ok = fakeStore(); ok.removeItem = () => {};
  assert.equal(safeLocalStorage({ localStorage: ok }), ok);
});

// ===================== RENDU =====================
function mockCtx() {
  const log = { calls: {}, args: {} };
  const target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "__reset") return () => { log.calls = {}; log.args = {}; };
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p === "measureText") return (t) => ({ width: String(t).length * 7 });
      if (p in target) return target[p];
      return (...a) => { log.calls[p] = (log.calls[p] || 0) + 1; (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });
const texts = (ctx) => (ctx.__log.args.fillText || []).map(([t]) => t);

test("rendu : l'écran des niveaux dessine le titre, chaque nom, chaque numéro, REPRENDRE, RECOMMENCER, et marque les niveaux terminés", () => {
  const lv = buildLevel(raw("mvp-01"));
  const ctx = mockCtx();
  const r = createRenderer(ctx, { createCanvas });
  const st = createGame(lv, []);
  const items = ["Alpha", "Bravo", "Charlie"].map((name, i) => ({ name, difficulty: i + 1, roster: ["RUNNER"], done: i === 1, deaths: 4, current: i === 0 }));
  r.setMenu({ items, page: 0, hot: 2 });
  r.draw(st, lv, 0);
  const t = texts(ctx);
  for (const s of ["K-LONE", "Alpha", "Bravo", "Charlie", "1", "2", "3", "REPRENDRE", "RECOMMENCER", "NOUVEAU NIVEAU", "IMPORTER", "EN COURS"]) assert.ok(t.includes(s), s);
  assert.ok(t.includes("4 morts"), "le score du niveau terminé");
  assert.ok(!t.includes("NIVEAUX"), "le bouton NIVEAUX du jeu est masqué quand l'écran est ouvert");
  r.setMenu(null);
  ctx.__reset(); r.draw(st, lv, 16);
  assert.ok(!texts(ctx).includes("REPRENDRE"));
});

test("rendu : l'écran de victoire propose NIVEAU SUIVANT seulement s'il y en a un, et annonce un record", () => {
  const lv = buildLevel(raw("mvp-01"));
  const st = createGame(lv, []);
  st.phase = "WON"; st.deaths = 2;
  const run = (info) => { const ctx = mockCtx(); const r = createRenderer(ctx, { createCanvas }); r.setWinInfo(info); r.draw(st, lv, 0); return texts(ctx); };
  let t = run({ hasNext: true, record: true, best: { deaths: 2, ticks: 600 } });
  for (const s of ["NIVEAU TERMINÉ", "NIVEAU SUIVANT", "REJOUER", "NIVEAUX", "NOUVEAU RECORD"]) assert.ok(t.includes(s), s);
  t = run({ hasNext: false, record: false, best: { deaths: 1, ticks: 300 } });
  assert.ok(!t.includes("NIVEAU SUIVANT"), "dernier niveau : pas de suivant");
  assert.ok(!t.includes("NOUVEAU RECORD"));
  assert.ok(t.some((s) => /record : 1 mort/.test(s)), "rappelle le meilleur score");
  assert.ok(!t.includes("N"), "pas de bouton NIVEAUX du jeu sur l'écran de victoire");
});

// ===================== APPLICATION =====================
class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c) }; this.width = 0; this.height = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
}
const ORDER = ["mvp-01", "lab-01", "demo-01", "party-01", "trio-01"];
function makeApp({ storage = fakeStore(), startInMenu = false, search = "" } = {}) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2, document: doc, location: { search }, navigator: { maxTouchPoints: 0 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const json = {}; for (const id of ORDER) json[id] = raw(id);
  const app = createApp({ window: win, document: doc }, json, { order: ORDER, storage, startInMenu });
  app.start();
  const client = (sx, sy) => { const L = app.getLayout(); return { x: L.left + sx * L.scale, y: L.top + sy * L.scale }; };
  const tapAt = (sx, sy, at, id = 1) => { const c = client(sx, sy); now = at; canvas.dispatchEvent(ev("pointerdown", { pointerId: id, clientX: c.x, clientY: c.y })); now = at + 40; canvas.dispatchEvent(ev("pointerup", { pointerId: id, clientX: c.x, clientY: c.y })); };
  const key = (code) => { win.dispatchEvent(ev("keydown", { code })); win.dispatchEvent(ev("keyup", { code })); };
  return { app, win, canvas, storage, tapAt, key, frames: (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } } };
}
const cardCenter = (n, i, page = 0) => { const c = menuLayout(n, page).cards.find((k) => k.index === i); return [c.x + c.w / 2, c.y + c.h / 2]; };
const mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];
const fakeStore = (init = {}) => { const d = { ...init }; return { d, getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); } }; };

const pressBar = (a, el) => { el.dispatchEvent(ev("pointerdown", { pointerId: 9 })); a.frames(2); };

test("app : démarrer dans le menu = jeu en PAUSE ; toucher une carte charge CE niveau, ferme le menu et le jeu démarre", () => {
  const a = makeApp({ startInMenu: true });
  a.frames(30);
  assert.equal(a.app.isMenuOpen(), true);
  assert.equal(a.app.getState().tick, 0, "en pause : la simulation n'avance pas");
  a.tapAt(...cardCenter(5, 3), 1000); a.frames(3);
  assert.equal(a.app.getLevel().id, "party-01");
  assert.equal(a.app.isMenuOpen(), false);
  a.frames(30);
  assert.ok(a.app.getState().tick > 20, "le jeu tourne");
});

test("app : le bouton MENU de la barre ouvre le menu de PAUSE (jeu figé) ; REPRENDRE le ferme sans rien perdre, RECOMMENCER remet à zéro, CHOIX DU NIVEAU ouvre l'écran des niveaux", () => {
  const a = makeApp();
  a.frames(40);
  const t0 = a.app.getState().tick;
  assert.ok(t0 > 30);
  pressBar(a, a.app.bar.buttons.menu);
  assert.equal(a.app.isMenuOpen(), true); assert.equal(a.app.isPauseOpen(), true); assert.equal(a.app.pause.isVisible(), true);
  a.frames(30);
  assert.equal(a.app.getState().tick, t0, "pause pendant que le menu est ouvert");
  pressBar(a, a.app.pause.buttons.resume);
  assert.equal(a.app.isMenuOpen(), false); assert.equal(a.app.pause.isVisible(), false);
  a.frames(10);
  assert.ok(a.app.getState().tick > t0, "la partie reprend où elle en était");
  assert.equal(a.app.getLevel().id, "mvp-01");
  pressBar(a, a.app.bar.buttons.menu);
  pressBar(a, a.app.pause.buttons.restart);
  assert.equal(a.app.isMenuOpen(), false);
  assert.ok(a.app.getState().tick < 10, "niveau recommencé");
  pressBar(a, a.app.bar.buttons.menu);                                         // CHOIX DU NIVEAU : de la pause à l'écran des niveaux
  pressBar(a, a.app.pause.buttons.levels);
  assert.equal(a.app.isMenuOpen(), true); assert.equal(a.app.isPauseOpen(), false); assert.equal(a.app.pause.isVisible(), false);
  assert.ok(texts(a.canvas.ctx).includes("REPRENDRE"), "la grille des niveaux est dessinée");
});

test("app : le menu de pause propose ÉDITEUR DE NIVEAU (ouvre l'éditeur) ; QUITTER n'existe que si l'application sait quitter", () => {
  const a = makeApp();
  a.frames(10);
  assert.equal(a.app.pause.buttons.quit.classList.contains("hidden"), true, "navigateur : pas de bouton QUITTER");
  pressBar(a, a.app.bar.buttons.menu);
  pressBar(a, a.app.pause.buttons.editor);
  assert.equal(a.app.getMode(), "edit"); assert.equal(a.app.isMenuOpen(), false); assert.equal(a.app.pause.isVisible(), false);
});

test("app : clavier : N / Échap ouvrent et ferment ; les flèches déplacent la sélection, Entrée choisit ; 1 à 9 choisissent directement", () => {
  const a = makeApp();
  a.frames(5);
  a.key("KeyN"); assert.equal(a.app.isMenuOpen(), true);
  a.key("Escape"); assert.equal(a.app.isMenuOpen(), false);
  a.key("KeyN");
  a.key("ArrowRight"); a.key("ArrowRight");                          // du niveau 1 au niveau 3
  a.key("Enter");
  assert.equal(a.app.getLevel().id, "demo-01");
  assert.equal(a.app.isMenuOpen(), false);
  a.key("KeyN"); a.key("ArrowDown"); a.key("Enter");                 // une ligne plus bas (+4) : il n'y a que 5 niveaux -> le dernier
  assert.equal(a.app.getLevel().id, "trio-01");
  a.key("Digit2"); assert.equal(a.app.getLevel().id, "lab-01");
  a.key("Digit9"); assert.equal(a.app.getLevel().id, "lab-01", "un numéro sans niveau ne fait rien");
});

test("app : quand le menu est ouvert, la barre ne change ni le robot ni l'imprimante, et les touchers du jeu sont absorbés", () => {
  const a = makeApp();
  a.app.loadLevel("trio-01"); a.frames(10);
  a.app.openMenu(); a.frames(2);
  const before = a.app.getState().nextChassis;
  pressBar(a, a.app.bar.buttons.robots[2]);                                   // un bouton de robot de la barre, menu ouvert
  assert.equal(a.app.getState().nextChassis, before);
  a.tapAt(20, 700, 1000); a.frames(3);                                         // une zone sans carte, sous le menu
  assert.equal(a.app.getState().nextChassis, before);
  assert.equal(a.app.isMenuOpen(), true, "toucher à côté des cartes ne ferme pas le menu");
  a.app.closeMenu(); a.frames(4);
  assert.equal(a.app.getState().nextChassis, before, "l'appui fait sous le menu n'est pas resservi une fois le menu fermé");
  pressBar(a, a.app.bar.buttons.robots[2]); a.frames(3);
  assert.equal(a.app.getState().nextChassis, "ATTRACTOR", "menu fermé : le bouton fonctionne");
});

// Cas qui distingue VRAIMENT la garde du menu : tant que le menu est ouvert, chaque image vide les appuis mémorisés, donc un appui
// suivi d'au moins une image disparaît de toute façon. Mais un bouton de robot touché puis le menu fermé DANS LA MÊME IMAGE (deux doigts
// presque en même temps) : sans la garde, l'appui mémorisé serait servi au premier tick du jeu.
test("app : un bouton de robot touché sous le menu, puis le menu fermé dans la même image : l'appui n'est pas servi", () => {
  const a = makeApp();
  a.app.loadLevel("trio-01"); a.frames(10);
  const before = a.app.getState().nextChassis;
  a.app.openMenu(); a.frames(2);
  a.app.bar.buttons.robots[2].dispatchEvent(ev("pointerdown", { pointerId: 9 }));   // sous le menu… (pas pressBar : il avance de 2 images)
  a.app.closeMenu();                                                                // … et fermeture avant la moindre image
  a.frames(4);
  assert.equal(a.app.getState().nextChassis, before, "le choix fait sous le menu ne doit pas passer");
});

test("app : glisser/pincer sur le menu ne déplace pas la caméra du jeu en dessous", () => {
  const a = makeApp();
  a.frames(10);
  a.app.openMenu();
  const px = (type, id, x, y) => a.canvas.dispatchEvent(ev(type, { pointerId: id, clientX: a.app.getLayout().left + x * a.app.getLayout().scale, clientY: a.app.getLayout().top + y * a.app.getLayout().scale }));
  px("pointerdown", 1, 800, 300); px("pointermove", 1, 700, 300); px("pointermove", 1, 500, 300); px("pointerup", 1, 500, 300);
  a.frames(2);
  assert.equal(a.app.getCamera().free, false);
});

test("victoire : le score est sauvegardé ; NIVEAU SUIVANT charge le niveau suivant ; REJOUER recommence ; NIVEAUX ouvre l'écran", () => {
  const a = makeApp();
  a.frames(5);
  const ex = a.app.getLevel().exit, st = a.app.getState();
  st.robot.x = ex.x + (ex.w - st.robot.w) / 2; st.robot.y = ex.y + ex.h - st.robot.h;
  a.frames(5);
  assert.equal(a.app.getState().phase, "WON");
  assert.equal(a.app.save.isDone("mvp-01"), true, "niveau noté comme terminé");
  assert.ok(a.app.save.best("mvp-01").ticks > 0);
  const W = winLayout(true).buttons;
  a.tapAt(...mid(W.replay), 1000); a.frames(3);                       // REJOUER
  assert.equal(a.app.getLevel().id, "mvp-01"); assert.equal(a.app.getState().phase, "PLAYING");
  const ex2 = a.app.getLevel().exit, st2 = a.app.getState();
  st2.robot.x = ex2.x + (ex2.w - st2.robot.w) / 2; st2.robot.y = ex2.y + ex2.h - st2.robot.h; a.frames(5);
  a.tapAt(...mid(W.next), 2000); a.frames(3);                         // NIVEAU SUIVANT
  assert.equal(a.app.getLevel().id, "lab-01");
  const ex3 = a.app.getLevel().exit, st3 = a.app.getState();
  a.app.getState().phase = "WON";
  a.tapAt(...mid(W.menu), 3000); a.frames(3);                         // NIVEAUX
  assert.equal(a.app.isMenuOpen(), true);
});

test("victoire : Entrée passe au niveau suivant ; au dernier niveau elle ouvre l'écran des niveaux", () => {
  const a = makeApp();
  a.frames(5);
  a.app.getState().phase = "WON";
  a.key("Enter"); a.frames(2);
  assert.equal(a.app.getLevel().id, "lab-01");
  a.app.playLevel(4); a.frames(2);
  a.app.getState().phase = "WON";
  a.key("Enter");
  assert.equal(a.app.isMenuOpen(), true);
});

test("sauvegarde dans l'appli : un nouveau lancement retrouve les niveaux terminés et les affiche dans l'écran", () => {
  const storage = fakeStore();
  const a = makeApp({ storage });
  a.frames(5);
  const ex = a.app.getLevel().exit, st = a.app.getState();
  st.robot.x = ex.x + (ex.w - st.robot.w) / 2; st.robot.y = ex.y + ex.h - st.robot.h; a.frames(5);
  assert.ok(storage.d["neon-sacrifice:v1"], "écrit dans le stockage");
  const b = makeApp({ storage, startInMenu: true });
  b.frames(3);
  assert.equal(b.app.save.isDone("mvp-01"), true);
  assert.equal(b.app.save.isDone("lab-01"), false);
  const t = texts(b.canvas.ctx);
  assert.ok(t.some((s) => /^\d+ mort/.test(s)), "le score du niveau terminé est affiché sur sa carte");
});

test("app : ?level=<id> charge directement ce niveau, sans ouvrir l'écran des niveaux (même avec startInMenu)", () => {
  const a = makeApp({ startInMenu: true, search: "?level=lab-01" });
  assert.equal(a.app.getLevel().id, "lab-01");
  assert.equal(a.app.isMenuOpen(), false);
  const b = makeApp({ startInMenu: true, search: "?level=inconnu" });
  assert.equal(b.app.isMenuOpen(), true, "niveau inconnu : on retombe sur l'écran des niveaux");
});

test("app : à la souris, survoler une carte l'allume et change le curseur ; hors cartes, curseur normal", () => {
  const a = makeApp({ startInMenu: true });
  a.frames(3);
  const hover = (sx, sy) => a.canvas.dispatchEvent(ev("pointermove", { pointerType: "mouse", buttons: 0, pointerId: 1, clientX: a.app.getLayout().left + sx * a.app.getLayout().scale, clientY: a.app.getLayout().top + sy * a.app.getLayout().scale }));
  hover(...cardCenter(5, 2));
  assert.equal(a.canvas.style.cursor, "pointer");
  hover(640, 30);
  assert.equal(a.canvas.style.cursor, "default");
});

test("carte du menu : le crayon ne chevauche ni la coche/le score en haut à droite, ni les icônes des corps en bas", () => {
  const c = menuLayout(12).cards[0];
  const icons = { x: c.x + c.w - 14 - 4 * 40, y: c.y + c.h - 46, w: 4 * 40, h: 38 };                 // jusqu'à 4 corps
  const topRight = { x: c.x + c.w - 60, y: c.y + 8, w: 56, h: 30 };                                     // coche + "n morts" / EN COURS
  assert.ok(!overlap(c.edit, icons), "crayon / icônes");
  assert.ok(!overlap(c.edit, topRight), "crayon / coche");
  assert.ok(icons.y + icons.h <= c.y + c.h, "les icônes restent dans la carte");
});

// ===================== IMPORT PAR QR CODE (lien klone://import) =====================
const modalButton = (a, cls) => { const root = a.app.modal.isOpen() && a.win.document.body.children.filter((c) => c.className === "text-modal").pop(); const find = (e) => (e.className === cls ? e : (e.children || []).map(find).find(Boolean)); return root && find(root); };
const tick = () => new Promise((r) => setTimeout(r, 0));
const waitModal = async (a) => { for (let i = 0; i < 50 && !a.app.modal.isOpen(); i++) await tick(); return a.app.modal.isOpen(); };
const qrDoc = () => ({ ...raw("mvp-01"), id: "perso-recu", name: "Reçu par QR" });

test("import par QR : nom montré, RIEN d'importé sans « Importer » ; confirmé il rejoint « mes niveaux » ; même id déjà pris : id neuf, rien n'est écrasé", async () => {
  const { makeLevelLink } = await import("../src/editor/core/share.js");
  const a = makeApp({ startInMenu: true }); a.frames(2);
  const { link } = await makeLevelLink(qrDoc());
  const before = a.app.getNames().length;
  let p = a.app.importFromLink(link);
  assert.equal(await waitModal(a), true, "une question est posée");
  a.app.modal.close();                                                // Annuler
  assert.equal(await p, "cancelled");
  assert.equal(a.app.getNames().length, before, "annulé : rien d'importé");
  assert.equal(a.storage.getItem("neon-sacrifice:custom:v1"), null, "rien d'écrit");
  p = a.app.importFromLink(link); await waitModal(a);
  modalButton(a, "text-modal-ok").dispatchEvent(new Event("click"));
  assert.equal(await p, "imported");
  assert.ok(a.app.isCustom("perso-recu"));
  assert.equal(a.app.custom.get("perso-recu").name, "Reçu par QR");
  const first = JSON.stringify(a.app.custom.get("perso-recu"));
  p = a.app.importFromLink(link); await waitModal(a);                 // le même niveau, une 2e fois
  modalButton(a, "text-modal-ok").dispatchEvent(new Event("click"));
  assert.equal(await p, "imported");
  assert.equal(JSON.stringify(a.app.custom.get("perso-recu")), first, "l'existant n'est pas écrasé");
  assert.equal(a.app.getNames().length, before + 2, "le second a reçu un autre identifiant");
});

test("import par QR : lien abîmé ou niveau invalide refusé SANS question ; hors de l'écran des niveaux (éditeur) : rien, un message ; en partie : pause puis question", async () => {
  const { makeLevelLink } = await import("../src/editor/core/share.js");
  const a = makeApp({ startInMenu: true }); a.frames(2);
  const before = a.app.getNames().length;
  const { link } = await makeLevelLink(qrDoc());
  assert.equal(await a.app.importFromLink(link.slice(0, -3)), "refused");
  assert.equal(a.app.modal.isOpen(), false);
  const invalid = await makeLevelLink({ id: "perso-x", name: "vide" });
  assert.equal(await a.app.importFromLink(invalid.link), "refused", "l'import normal juge le niveau");
  assert.equal(a.app.getNames().length, before);
  a.app.enterEdit(qrDoc());
  assert.equal(await a.app.importFromLink(link), "busy");
  assert.equal(a.app.getMode(), "edit", "l'éditeur n'est pas interrompu");
  const b = makeApp(); b.frames(5);
  assert.equal(b.app.isMenuOpen(), false);
  const p = b.app.importFromLink(link);
  assert.equal(await waitModal(b), true);
  assert.equal(b.app.isMenuOpen(), true, "la partie est mise en pause (écran des niveaux)");
  b.app.modal.close(); assert.equal(await p, "cancelled");
});
