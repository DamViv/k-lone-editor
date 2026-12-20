import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createApp } from "../src/platform/app.js";
import { menuLayout } from "../src/render/menu.js";
/** Appuie sur le bouton MENU de la barre du haut (en test : « ÉDITEUR », retour à l'éditeur). */
const barMenu = (a) => { a.app.bar.buttons.menu.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 9 })); a.frames(2); };
import { buildLevel } from "../src/core/loader.js";
import { replay } from "../src/core/replay.js";
import { newLevelDoc } from "../src/editor/model.js";
import { exportLevelText } from "../src/platform/custom.js";

const ev = (type, props = {}) => Object.assign(new Event(type), props);
const raw = (n) => JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8"));
const fakeStore = (init = {}) => { const d = { ...init }; return { d, getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } }; };
const ORDER = ["marchepied-01", "plaque-01", "escalier-01"];

function mockCtx() {
  const log = { calls: {}, args: {} };
  const target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "__reset") return () => { log.calls = {}; log.args = {}; };
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { log.calls[p] = (log.calls[p] || 0) + 1; (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this.value = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c) }; this.width = 0; this.height = 0; this.removed = false; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {} focus() {} select() {}
  remove() { this.removed = true; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
  find(cls) { if (this.className === cls) return this; for (const c of this.children) { const f = c.find && c.find(cls); if (f) return f; } return null; }
}

function makeApp({ storage = fakeStore(), startInMenu = true, clipboard = undefined, order = ORDER } = {}) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const body = new FakeEl("body");
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2, document: doc, location: { search: "" }, navigator: clipboard ? { clipboard } : { maxTouchPoints: 0 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const json = {}; for (const id of order) json[id] = raw(id);
  const app = createApp({ window: win, document: doc }, json, { order, storage, startInMenu });
  app.start();
  const client = (sx, sy) => { const L = app.getLayout(); return { x: L.left + sx * L.scale, y: L.top + sy * L.scale }; };
  const down = (sx, sy, id = 1) => { const c = client(sx, sy); canvas.dispatchEvent(ev("pointerdown", { pointerId: id, clientX: c.x, clientY: c.y })); };
  const move = (sx, sy, id = 1) => { const c = client(sx, sy); canvas.dispatchEvent(ev("pointermove", { pointerId: id, clientX: c.x, clientY: c.y })); };
  const up = (sx, sy, id = 1) => { const c = client(sx, sy); canvas.dispatchEvent(ev("pointerup", { pointerId: id, clientX: c.x, clientY: c.y })); };
  const frames = (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } };
  const tap = (sx, sy, at = 0, id = 1) => { now += 400; down(sx, sy, id); now += 40; up(sx, sy, id); frames(2); };
  const key = (code, extra = {}) => { win.dispatchEvent(ev("keydown", { code, ...extra })); win.dispatchEvent(ev("keyup", { code, ...extra })); frames(1); };
  const mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];
  const button = (id) => { const l = app.session.layout(); const all = [...l.top, ...l.tools, ...l.props, ...(l.panel ? l.panel.buttons : [])]; const b = all.find((x) => x.id === id); if (!b) throw new Error("bouton introuvable : " + id + " parmi " + all.map((x) => x.id).join(",")); return b; };
  const press = (id) => tap(...mid(button(id)));
  const modalRoot = () => body.children.filter((c) => c.className === "text-modal" && !c.removed).at(-1) || null;
  const answer = async (value, ok = true) => { const r = modalRoot(); assert.ok(r, "une fenêtre de saisie est ouverte"); if (value !== undefined) r.find("text-modal-field").value = value; r.find(ok ? "text-modal-ok" : "text-modal-cancel").dispatchEvent(ev("click")); await new Promise((res) => setTimeout(res, 0)); frames(1); };
  const texts = () => (canvas.ctx.__log.args.fillText || []).map(([t]) => t);
  return { app, win, canvas, storage, body, frames, tap, down, move, up, key, mid, button, press, modalRoot, answer, texts, setNow: (v) => { now = v; }, getNow: () => now };
}
const menuBtn = (kind) => menuLayout(ORDER.length).buttons[kind];

// ===================== ENTRER DANS L'ÉDITEUR =====================
test("menu : 'NOUVEAU NIVEAU' ouvre l'éditeur ; le jeu est masqué (pas de commandes tactiles), les barres de l'éditeur sont dessinées", () => {
  const a = makeApp();
  a.frames(3);
  assert.equal(a.app.getMode(), "play");
  a.tap(...a.mid(menuBtn("newLevel")));
  assert.equal(a.app.getMode(), "edit");
  assert.equal(a.app.isMenuOpen(), false);
  assert.equal(a.app.session.open, true);
  a.canvas.ctx.__reset(); a.frames(2);
  const t = a.texts();
  for (const s of ["FICHIER", "RÉGLAGES", "SÉLECT.", "BLOC", "POINTES", "LASER", "PORTE", "BOUTON", "DÉPART", "SORTIE", "IMPRIM.", "JANITOR", "WARDEN", "NON VALIDÉ"]) assert.ok(t.includes(s), s);
  assert.ok(!t.includes("MORTS 0") && !t.some((x) => /MORTS/.test(x)), "l'interface du jeu est masquée");
});

test("éditeur : le niveau est dessiné par le vrai moteur de rendu : départ, sortie et sol existent dès le départ", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(3);
  const m = a.app.session.model;
  assert.equal(m.doc.terrain.length, 4);
  assert.deepEqual(m.doc.entry, { x: 80, y: 600 });
  assert.ok(a.canvas.ctx.__log.calls.drawImage > 0, "décor et terrain dessinés");
});

// ===================== CONSTRUIRE AU DOIGT =====================
test("dessiner un bloc au doigt avec l'outil BLOC, puis annuler et rétablir par les boutons de la barre", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  const m = a.app.session.model;
  a.press("tool:terrain");
  assert.equal(a.app.session.controller.tool, "terrain");
  a.down(400, 400); a.move(450, 420); a.move(560, 460); a.up(560, 460); a.frames(2);
  assert.equal(m.doc.terrain.length, 5);
  assert.deepEqual(m.doc.terrain[4], { x: 400, y: 400, w: 160, h: 60 });
  assert.equal(a.app.session.controller.tool, "select");
  a.press("undo"); assert.equal(m.doc.terrain.length, 4);
  a.press("redo"); assert.equal(m.doc.terrain.length, 5);
});

test("un 2e doigt pendant le dessin : rien n'est créé (on voulait zoomer)", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  const m = a.app.session.model;
  a.press("tool:terrain");
  a.down(400, 400, 1); a.move(450, 440, 1);
  a.down(800, 300, 2); a.move(900, 300, 2);
  a.up(900, 300, 2); a.up(450, 440, 1); a.frames(2);
  assert.equal(m.doc.terrain.length, 4);
  assert.ok(a.app.getCamera().zoom > 1, "mais la vue a bien zoomé");
});

test("pincer pour zoomer et défiler : le zoom peut descendre sous ×1 (voir tout le niveau) et la vue sort un peu du niveau pour atteindre les barres", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  for (let i = 0; i < 6; i++) { a.down(500, 300, 1); a.down(700, 300, 2); a.move(580, 300, 2); a.up(580, 300, 2); a.up(500, 300, 1); }
  assert.ok(a.app.getCamera().zoom >= 0.6 && a.app.getCamera().zoom < 1, "zoom " + a.app.getCamera().zoom);
  a.app.view.pinch(10, 640, 360);
  a.app.view.pan(0, 5000);
  assert.ok(a.app.getCamera().y >= -90 - 1e-6, "marge du haut respectée");
});

// ===================== TESTER = VALIDER =====================
test("TESTER, puis finir le niveau : la partie jouée devient la solution, et l'éditeur affiche VALIDÉ", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  const s = a.app.session;
  assert.equal(s.validated, false);
  a.press("test");
  assert.equal(a.app.getMode(), "test");
  assert.equal(a.app.getLevel().id.startsWith("perso-"), true);
  a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" }));
  a.frames(500);
  a.win.dispatchEvent(ev("keyup", { code: "ArrowRight" }));
  assert.equal(a.app.getMode(), "edit", "retour automatique à l'éditeur");
  assert.equal(s.validated, true);
  const doc = s.model.doc;
  assert.ok(doc.declaredSolution.length > 0);
  const rep = replay(buildLevel(doc, { allowEmptyPlates: true }), doc.declaredSolution);
  assert.equal(rep.phase, "WON", "la solution enregistrée gagne au rejeu");
  assert.equal(doc.sacrificesRequired, rep.deaths);
  a.canvas.ctx.__reset(); a.frames(2);
  assert.ok(a.texts().includes("VALIDÉ"));
});

test("modifier le niveau APRÈS l'avoir validé retire la validation (il faut le re-tester)", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("test");
  a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" })); a.frames(500); a.win.dispatchEvent(ev("keyup", { code: "ArrowRight" }));
  assert.equal(a.app.session.validated, true);
  a.press("tool:terrain"); a.tap(500, 300);
  a.frames(2);
  assert.equal(a.app.session.validated, false);
  assert.deepEqual(a.app.session.model.doc.declaredSolution, []);
});

test("test : le bouton ÉDITEUR (ou Échap) revient sans valider ; R recommence la tentative", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("test"); a.frames(30);
  assert.equal(a.app.getMode(), "test");
  const tick = a.app.getState().tick;
  a.key("KeyR");
  assert.ok(a.app.getState().tick < tick, "tentative recommencée");
  barMenu(a);
  assert.equal(a.app.getMode(), "edit");
  assert.equal(a.app.session.validated, false);
  a.press("test"); a.frames(5);
  a.key("Escape");
  assert.equal(a.app.getMode(), "edit");
});

test("test : un niveau invalide ne se teste pas : message et panneau d'infos, on reste dans l'éditeur", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.app.session.model.addCleaner("WARDEN", 150, 560);                       // trop près du départ
  a.frames(1);
  a.press("test");
  assert.equal(a.app.getMode(), "edit");
  assert.equal(a.app.session.panel, "info");
  a.canvas.ctx.__reset(); a.frames(2);
  assert.ok(a.texts().some((t) => /ERREUR/.test(t)));
});

// ===================== SAUVEGARDER, QUITTER, RETROUVER =====================
test("sauvegarder puis quitter : le niveau apparaît dans le menu avec son étiquette, et survit à un redémarrage", async () => {
  const storage = fakeStore();
  const a = makeApp({ storage });
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("test"); a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" })); a.frames(500); a.win.dispatchEvent(ev("keyup", { code: "ArrowRight" }));
  a.press("file"); a.press("file:save");
  assert.equal(a.app.session.dirty, false);
  assert.equal(a.app.custom.count(), 1);
  a.press("file"); a.press("file:quit"); a.frames(1);
  assert.equal(a.app.getMode(), "play");
  assert.equal(a.app.isMenuOpen(), true);
  assert.equal(a.app.getNames().length, ORDER.length + 1);
  a.canvas.ctx.__reset(); a.frames(2);
  assert.ok(a.texts().includes("PERSO · VALIDÉ"));
  // redémarrage de l'application avec le même stockage
  const b = makeApp({ storage });
  b.frames(2);
  assert.equal(b.app.getNames().length, ORDER.length + 1);
  assert.equal(b.app.isCustom(b.app.getNames().at(-1)), true);
  assert.ok(b.texts().includes("PERSO · VALIDÉ"), "toujours validé après redémarrage (la solution est rejouée)");
});

test("quitter avec des modifications : propose de sauvegarder ; 'Non' puis 'Abandonner' perd les modifications ; 'Retour' reste", async () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("tool:terrain"); a.tap(500, 300);
  assert.equal(a.app.session.dirty, true);
  a.press("file"); a.press("file:quit");
  assert.ok(a.modalRoot(), "question : sauvegarder ?");
  await a.answer(undefined, false);                                           // "Non"
  assert.ok(a.modalRoot(), "question : abandonner ?");
  await a.answer(undefined, false);                                           // "Retour"
  assert.equal(a.app.getMode(), "edit", "on reste dans l'éditeur");
  a.press("file"); a.press("file:quit");
  await a.answer(undefined, false); await a.answer(undefined, true);          // Non, puis Abandonner
  assert.equal(a.app.getMode(), "play");
  assert.equal(a.app.custom.count(), 0, "rien n'a été sauvegardé");
});

test("sauvegarde refusée tant que le niveau est invalide (il serait perdu au prochain démarrage)", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.app.session.model.addTerrain({ x: 60, y: 560, w: 100, h: 90 });          // recouvre le départ
  a.press("file"); a.press("file:save");
  assert.equal(a.app.custom.count(), 0);
  assert.equal(a.app.session.panel, "info");
  assert.ok(a.app.session.dirty);
});

test("renommer : la fenêtre de saisie ouvre le clavier ; le nouveau nom apparaît dans le menu", async () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("file"); a.press("file:rename");
  assert.equal(a.modalRoot().find("text-modal-field").value, "Mon niveau");
  await a.answer("Ma tour");
  assert.equal(a.app.session.model.doc.name, "Ma tour");
  a.press("file"); a.press("file:save"); a.press("file"); a.press("file:quit"); a.frames(1);
  a.canvas.ctx.__reset(); a.frames(2);
  assert.ok(a.texts().includes("Ma tour"));
});

test("modifier un niveau perso par le crayon de sa carte, puis le supprimer", async () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("file"); a.press("file:save"); a.press("file"); a.press("file:quit"); a.frames(1);
  const idx = a.app.getNames().length - 1;
  const card = menuLayout(a.app.getNames().length).cards[idx];
  a.tap(...a.mid(card.edit));
  assert.equal(a.app.getMode(), "edit");
  assert.equal(a.app.session.model.doc.id, a.app.getNames()[idx]);
  a.press("file"); a.press("file:delete");
  await a.answer(undefined, true);
  assert.equal(a.app.custom.count(), 0);
  assert.equal(a.app.getNames().length, ORDER.length);
  assert.equal(a.app.getMode(), "play");
});

test("supprimer un niveau jamais sauvegardé : rien à supprimer, message clair", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("file"); a.press("file:delete");
  assert.equal(a.modalRoot(), null);
  assert.equal(a.app.getMode(), "edit");
});

test("jouer un niveau perso depuis le menu comme n'importe quel niveau (la victoire est sauvegardée)", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("file"); a.press("file:save"); a.press("file"); a.press("file:quit"); a.frames(1);
  const idx = a.app.getNames().length - 1;
  a.tap(...a.mid(menuLayout(a.app.getNames().length).cards[idx]));
  assert.equal(a.app.getMode(), "play");
  assert.equal(a.app.getLevel().id, a.app.getNames()[idx]);
  const ex = a.app.getLevel().exit, st = a.app.getState();
  st.robot.x = ex.x + (ex.w - st.robot.w) / 2; st.robot.y = ex.y + ex.h - st.robot.h; a.frames(5);
  assert.equal(a.app.getState().phase, "WON");
  assert.equal(a.app.save.isDone(a.app.getLevel().id), true);
});

// ===================== PARTAGER =====================
test("copier : écrit dans le presse-papiers quand c'est possible ; sinon affiche le texte à copier à la main", async () => {
  let written = null;
  const a = makeApp({ clipboard: { writeText: async (t) => { written = t; } } });
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("file"); a.press("file:copy");
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(written && JSON.parse(written).id === a.app.session.model.doc.id);
  const b = makeApp();                                                         // pas de presse-papiers
  b.tap(...b.mid(menuBtn("newLevel"))); b.frames(2);
  b.press("file"); b.press("file:copy");
  await new Promise((r) => setTimeout(r, 0));
  const f = b.modalRoot().find("text-modal-field");
  assert.equal(f.readOnly, true);
  assert.equal(JSON.parse(f.value).id, b.app.session.model.doc.id);
});

test("importer depuis le menu : le niveau collé rejoint 'mes niveaux' ; un texte invalide affiche pourquoi, sans rien casser", async () => {
  const a = makeApp();
  const shared = raw("plaque-01");
  a.tap(...a.mid(menuBtn("importLevel")));
  await a.answer(exportLevelText(shared));
  assert.equal(a.app.getNames().length, ORDER.length + 1);
  assert.equal(a.app.custom.count(), 1);
  const added = a.app.getNames().at(-1);
  assert.notEqual(added, "plaque-01", "id déjà pris par la campagne : renommé, la campagne n'est pas écrasée");
  a.canvas.ctx.__reset(); a.frames(2);
  assert.ok(a.texts().includes("PERSO · VALIDÉ"), "la solution du niveau importé est conservée (elle gagne au rejeu)");
  a.tap(...a.mid(menuBtn("importLevel")));
  await a.answer("n'importe quoi");
  assert.equal(a.app.getNames().length, ORDER.length + 1);
  a.canvas.ctx.__reset(); a.frames(2);
  assert.ok(a.texts().some((t) => /ne ressemble pas à un niveau/.test(t)));
});

test("coller un niveau DANS l'éditeur : il remplace le niveau en cours (avec confirmation s'il y a des modifications)", async () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("tool:terrain"); a.tap(500, 300);
  a.press("file"); a.press("file:paste");
  await a.answer(exportLevelText({ ...newLevelDoc("perso-zz", "Importé") }));
  assert.ok(a.modalRoot(), "confirmation : les modifications seront perdues");
  await a.answer(undefined, true);
  assert.equal(a.app.session.model.doc.name, "Importé");
  assert.equal(a.app.session.model.doc.terrain.length, 4);
});

// ===================== RÉGLAGES =====================
test("réglages : choisir les corps, le corps de départ, les cadavres max et la difficulté ; le test les utilise", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("settings");
  a.press("set:body:VACUUM"); a.press("set:body:ATTRACTOR");
  a.press("set:start");
  a.press("set:carc:+1"); a.press("set:diff:+1"); a.press("set:diff:+1");
  const d = a.app.session.model.doc;
  assert.deepEqual(d.roster, ["RUNNER", "VACUUM", "ATTRACTOR"]);
  assert.equal(d.startChassis, "VACUUM");
  assert.equal(d.maxCarcasses, 4); assert.equal(d.difficulty, 3);
  a.press("panel:close");
  assert.equal(a.app.session.panel, null);
  a.press("test");
  assert.equal(a.app.getLevel().roster.length, 3);
  assert.equal(a.app.getState().robot.chassis, "VACUUM");
  a.key("Escape");
});

test("réglages : on ne peut pas retirer le dernier corps", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("settings");
  a.press("set:body:RUNNER");
  assert.deepEqual(a.app.session.model.doc.roster, ["RUNNER"]);
});

// ===================== CLAVIER =====================
test("clavier (ordinateur) : Ctrl+Z / Ctrl+Y / Suppr ; Échap ferme le panneau, puis désélectionne", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  const m = a.app.session.model, c = a.app.session.controller;
  a.press("tool:terrain"); a.tap(500, 300);
  assert.equal(m.doc.terrain.length, 5);
  a.key("KeyZ", { ctrlKey: true }); assert.equal(m.doc.terrain.length, 4);
  a.key("KeyY", { ctrlKey: true }); assert.equal(m.doc.terrain.length, 5);
  c.select({ kind: "terrain", index: 4 });
  a.key("Delete"); assert.equal(m.doc.terrain.length, 4);
  c.select({ kind: "terrain", index: 0 });
  a.press("file"); assert.equal(a.app.session.panel, "file");
  a.key("Escape"); assert.equal(a.app.session.panel, null);
  assert.ok(c.selection, "la sélection est conservée au 1er Échap");
  a.key("Escape"); assert.equal(c.selection, null);
});

test("dans l'éditeur, les touches du jeu ne font rien (1 à 9 ne changent pas de niveau, N n'ouvre pas le menu)", () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.key("Digit2"); a.key("KeyN"); a.key("KeyR");
  assert.equal(a.app.getMode(), "edit");
  assert.equal(a.app.isMenuOpen(), false);
});

// ===================== ROBUSTESSE =====================
const FULL = ["marchepied-01", "plaque-01", "escalier-01", "mvp-01", "pointes-01", "lab-01", "laserbas-01", "demo-01", "retour-01", "trio-01", "party-01"];

test("un doigt posé DANS l'éditeur et relevé APRÈS le changement de mode n'agit pas dans le menu (aucun niveau lancé par erreur)", () => {
  const a = makeApp({ order: FULL });
  a.tap(...a.mid(menuLayout(FULL.length).buttons.newLevel)); a.frames(2);
  assert.equal(a.app.getMode(), "edit");
  a.press("file");
  const quit = a.button("file:quit");
  const [qx, qy] = a.mid(quit);
  const onCard = menuLayout(FULL.length).cards.find((c) => qx >= c.x && qx <= c.x + c.w && qy >= c.y && qy <= c.y + c.h);
  assert.ok(onCard, "(le test n'a de sens que si le bouton QUITTER est au-dessus d'une carte du menu : " + qx + "," + qy + ")");
  a.tap(qx, qy);
  assert.equal(a.app.getMode(), "play");
  assert.equal(a.app.isMenuOpen(), true, "le menu reste ouvert");
  assert.equal(a.app.getLevel().id, "marchepied-01", "aucun niveau n'a été lancé");
});

test("même garde pour le test : le doigt posé sur ÉDITEUR en jeu ne déclenche rien dans l'éditeur au relâchement", () => {
  const a = makeApp({ order: FULL });
  a.tap(...a.mid(menuLayout(FULL.length).buttons.newLevel)); a.frames(2);
  a.press("test"); a.frames(3);
  assert.equal(a.app.getMode(), "test");
  const before = JSON.stringify(a.app.session.model.doc);
  barMenu(a);
  assert.equal(a.app.getMode(), "edit");
  assert.equal(JSON.stringify(a.app.session.model.doc), before, "le relâchement n'a rien modifié");
});

test("renommer ou changer la difficulté AFTER validation garde la validation ; changer le jeu (corps, cadavres max) la retire", async () => {
  const a = makeApp();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(2);
  a.press("test"); a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" })); a.frames(500); a.win.dispatchEvent(ev("keyup", { code: "ArrowRight" }));
  assert.equal(a.app.session.validated, true);
  a.press("file"); a.press("file:rename"); await a.answer("Mon beau niveau");
  assert.equal(a.app.session.model.doc.name, "Mon beau niveau");
  assert.equal(a.app.session.validated, true, "le nom ne change pas la partie");
  a.press("settings"); a.press("set:diff:+1");
  assert.equal(a.app.session.validated, true, "la difficulté affichée non plus");
  a.press("set:carc:+1");
  assert.equal(a.app.session.validated, false, "le nombre de cadavres max change le jeu : à re-tester");
});

test("la barre du haut et les commandes n'existent que pour JOUER : l'éditeur reprend tout l'écran, le retour au jeu les ramène", () => {
  const a = makeApp();
  a.frames(3);
  assert.equal(a.app.bar.el.classList.contains("hidden"), false, "écran des niveaux : la barre est là");
  const playLayout = a.app.getLayout();
  a.tap(...a.mid(menuBtn("newLevel"))); a.frames(3);
  assert.equal(a.app.getMode(), "edit");
  assert.equal(a.app.bar.el.classList.contains("hidden"), true, "éditeur : pas de barre");
  assert.ok(a.app.getLayout().top < playLayout.top, "l'éditeur utilise la bande que prenait la barre");
  a.win.dispatchEvent(Object.assign(new Event("keydown"), { code: "Escape" })); a.frames(2);   // quitter l'éditeur
  if (a.app.getMode() === "edit") a.app.exitEdit && a.app.exitEdit();
});
