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
      if (p === "measureText") return (t) => ({ width: String(t).length * 7 });
      if (p in target) return target[p];
      return (...a) => { log.calls[p] = (log.calls[p] || 0) + 1; (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
// Faux DOM : assez pour l'application, la fenêtre de saisie et le panneau des propriétés (src/editor/props.js, qui utilise `document`).
class FakeEl extends EventTarget {
  constructor(tag = "div") {
    super(); this.tagName = tag.toUpperCase(); this.children = []; this.style = {}; this.dataset = {}; this.attrs = {}; this.className = ""; this.textContent = ""; this.value = ""; this.innerHTML = "";
    this._cls = new Set();
    this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c), add: (c) => this._cls.add(c), remove: (c) => this._cls.delete(c) };
    this.width = 0; this.height = 0; this.removed = false;
  }
  appendChild(c) { this.children.push(c); return c; }
  append(...k) { for (const c of k) this.children.push(typeof c === "string" ? { textContent: c, children: [] } : c); }
  replaceChildren(...k) { this.children = []; this.append(...k); }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k]; } setPointerCapture() {} focus() {} select() {}
  remove() { this.removed = true; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
  find(cls) { if (this.className === cls) return this; for (const c of this.children) { const f = c.find && c.find(cls); if (f) return f; } return null; }
  /** Tous les descendants (lui compris) qui vérifient `pred`. */
  all(pred, out = []) { if (pred(this)) out.push(this); for (const c of this.children) if (c.all) c.all(pred, out); return out; }
}
const textOf = (n) => [n.textContent || "", ...(n.children || []).map(textOf)].join(" ");

function makeApp({ storage = fakeStore(), startInMenu = true, clipboard = undefined, order = ORDER, w = 915, h = 412, levels = {} } = {}) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const body = new FakeEl("body");
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, createTextNode: (t) => ({ textContent: t, children: [] }), body });
  globalThis.document = doc;                                             // src/editor/props.js crée ses éléments par `document`
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: w, innerHeight: h, devicePixelRatio: 2.75, document: doc, location: { search: "" }, navigator: clipboard ? { clipboard } : { maxTouchPoints: 0 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  const json = {}; for (const id of order) json[id] = levels[id] || raw(id);   // `levels` : niveaux construits en mémoire
  const app = createApp({ window: win, document: doc }, json, { order, storage, startInMenu });
  app.start();
  const client = (sx, sy) => { const L = app.getLayout(); return { x: L.left + sx * L.scale, y: L.top + sy * L.scale }; };
  const gameTap = (sx, sy) => { now += 400; const c = client(sx, sy); canvas.dispatchEvent(ev("pointerdown", { pointerId: 1, clientX: c.x, clientY: c.y })); now += 40; canvas.dispatchEvent(ev("pointerup", { pointerId: 1, clientX: c.x, clientY: c.y })); frames(2); };
  const frames = (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } };
  const key = (code, extra = {}) => { win.dispatchEvent(ev("keydown", { code, ...extra })); win.dispatchEvent(ev("keyup", { code, ...extra })); frames(1); };
  const mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];
  const S = () => app.session;
  // --- éditeur : boutons DOM et gestes au doigt sur SA zone de dessin (coordonnées du MONDE converties comme le dessin)
  const items = () => { const d = S().describe(); return [...d.top, ...d.column, ...(d.popup ? d.popup.items : []), ...(d.actions ? d.actions.items : [])]; };
  const button = (id) => { frames(1); const b = items().find((x) => x.id === id) || (id === "panel:close" && S().panel && S().find(id) ? { id } : null); if (!b) throw new Error("bouton introuvable : " + id + " (visibles : " + items().map((x) => x.id).join(", ") + ")"); return b; };
  const press = (id) => { button(id); const el = S().find(id); if (!el) throw new Error("bouton DOM absent : " + id); el.dispatchEvent(new Event("click")); frames(2); };
  const pressText = (re) => { const b = S().root.all((n) => n.tagName === "BUTTON" && re.test(textOf(n)))[0]; if (!b) throw new Error("aucun bouton : " + re); b.dispatchEvent(new Event("click")); frames(2); };
  const toClient = (x, y) => { const st = S().layout.stage, p = S().view.toScreen(x, y), sw = S().canvas.width / 2.75; return { clientX: st.x + (p.x * st.w) / sw, clientY: st.y + (p.y * st.h) / (S().canvas.height / 2.75) }; };
  const edDown = (x, y, id = 1) => { now += 30; S().canvas.dispatchEvent(ev("pointerdown", { pointerId: id, ...toClient(x, y) })); };
  const edMove = (x, y, id = 1) => S().canvas.dispatchEvent(ev("pointermove", { pointerId: id, ...toClient(x, y) }));
  const edUp = (x, y, id = 1) => { S().canvas.dispatchEvent(ev("pointerup", { pointerId: id, ...toClient(x, y) })); frames(2); };
  const edTap = (x, y) => { edDown(x, y); edUp(x, y); };
  const edDrag = (x0, y0, x1, y1) => { edDown(x0, y0); for (let i = 1; i <= 6; i++) edMove(x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * i) / 6); edUp(x1, y1); };
  const choose = (cat, toolId) => { press("cat:" + cat); press("tool:" + toolId); };
  const modalRoot = () => body.children.filter((c) => c.className === "text-modal" && !c.removed).at(-1) || null;
  const answer = async (value, ok = true) => { const r = modalRoot(); assert.ok(r, "une fenêtre de saisie est ouverte"); if (value !== undefined) r.find("text-modal-field").value = value; r.find(ok ? "text-modal-ok" : "text-modal-cancel").dispatchEvent(new Event("click")); await new Promise((res) => setTimeout(res, 0)); frames(2); };
  const uiText = () => textOf(S().root);
  const newLevel = () => { gameTap(...mid(menuBtn("newLevel"))); frames(3); assert.equal(app.getMode(), "edit"); };
  return { app, win, canvas, storage, body, frames, key, mid, gameTap, button, press, pressText, edDown, edMove, edUp, edTap, edDrag, choose, modalRoot, answer, uiText, newLevel, S };
}
const menuBtn = (kind) => menuLayout(ORDER.length).buttons[kind];
const blocks = (a) => a.S().doc.terrain.length;

// ===================== ENTRER, VOIR =====================
test("Nouveau niveau : l'éditeur couvre l'écran ; barre (Menu, Annuler, Rétablir, outil, Tester, Niveau) et colonne des 6 catégories, en DOM", () => {
  const a = makeApp();
  a.frames(3);
  assert.equal(a.app.bar.el.classList.contains("hidden"), false);
  a.newLevel();
  assert.equal(a.app.bar.el.classList.contains("hidden"), true, "la barre du jeu est cachée");
  const z = a.S().view.cam.zoom, st = a.S().layout.stage;                // cadré sur la zone RÉELLE (pas sur une taille périmée)
  assert.ok(Math.abs(z - Math.min((st.w - 80) / 1280, (st.h - 80) / 720)) < 1e-6, "zoom de cadrage " + z);
  const t = a.uiText();
  for (const s of ["Menu", "Annuler", "Rétablir", "Tester", "Niveau", "Décor", "Mécanismes", "Dangers", "Monstres", "Robots et", "stations", "Spécial", "Aucun outil"]) assert.ok(t.includes(s), s);
  assert.equal(a.button("undo").disabled, true);
});

test("catégorie → fenêtre d'outils en toutes lettres ; l'outil choisi RESTE actif (deux blocs d'affilée) ; « Outil : … » l'arrête", () => {
  const a = makeApp(); a.newLevel();
  a.press("cat:decor");
  assert.ok(/Bloc/.test(a.uiText()) && /Limites du niveau/.test(a.uiText()));
  a.press("tool:block");
  assert.equal(a.S().tool, "block"); assert.equal(a.S().popup, null);
  assert.match(a.uiText(), /Outil : Bloc/);
  const n = blocks(a);
  a.edDrag(400, 300, 480, 340); a.edDrag(600, 300, 680, 340);
  assert.equal(blocks(a), n + 2, "deux blocs");
  assert.equal(a.S().tool, "block", "l'outil reste");
  assert.match(a.uiText(), /touchez ici pour le terminer/, "l'outil en cours est nommé et se termine là");
  a.press("tool"); assert.equal(a.S().tool, "select");
  // après la pose : toucher le bloc le sélectionne (barre d'actions), le glisser le déplace
  const i = blocks(a) - 1, r0 = { ...a.S().doc.terrain[i] };
  a.edTap(r0.x + r0.w / 2, r0.y + r0.h / 2);
  assert.deepEqual(a.S().selection, { kind: "terrain", i });
  assert.ok(a.S().describe().actions, "barre Propriétés / Copier / Suppr.");
  a.edDrag(r0.x + r0.w / 2, r0.y + r0.h / 2, r0.x + r0.w / 2 + 64, r0.y + r0.h / 2);
  assert.equal(a.S().doc.terrain[i].x, r0.x + 64, "déplacé");
});

test("outils grisés avec leur raison (mêmes règles que le PC) : la Station sur un niveau à départ unique ; toucher dit pourquoi", () => {
  const a = makeApp(); a.newLevel();
  a.press("cat:robots");
  const st = a.button("tool:station");
  assert.equal(st.disabled, true); assert.ok(st.reasons.length > 0);
  assert.match(a.uiText(), /⊘/);
  a.press("tool:station");
  assert.equal(a.S().tool, "select", "rien n'est choisi");
  assert.ok(a.uiText().includes(st.reasons[0]), "la raison est dite");
});

// ===================== UNE PORTE ET UN BOUTON LIÉS =====================
test("SÉLECTION AUTOMATIQUE (22/12/2026) : outil de pose actif, toucher un objet le sélectionne (rien de créé), le glisser le déplace ; espace vide : on pose ; 2e appui sur l'outil : il se termine", () => {
  const a = makeApp(); a.newLevel();
  a.choose("decor", "block"); a.edDrag(400, 300, 480, 340);
  const n = blocks(a), i = n - 1, r0 = { ...a.S().doc.terrain[i] };
  assert.equal(a.S().tool, "block");
  a.edTap(r0.x + r0.w / 2, r0.y + r0.h / 2);
  assert.equal(blocks(a), n, "aucun bloc créé");
  assert.deepEqual(a.S().selection, { kind: "terrain", i });
  assert.ok(a.S().describe().actions, "barre Propriétés / Copier / Suppr. même avec un outil actif");
  a.edDrag(r0.x + r0.w / 2, r0.y + r0.h / 2, r0.x + r0.w / 2 + 64, r0.y + r0.h / 2);
  assert.equal(a.S().doc.terrain[i].x, r0.x + 64, "déplacé, pas tracé");
  assert.equal(blocks(a), n);
  a.edDrag(700, 300, 780, 340);
  assert.equal(blocks(a), n + 1, "espace vide : l'outil pose");
  a.choose("mechanisms", "plate");
  const fl = a.S().doc.terrain.findIndex((t) => t.y >= 600);                  // le sol
  a.edTap(600, a.S().doc.terrain[fl].y - 4);
  assert.equal(a.S().doc.plates.length, 1, "toucher juste au-dessus du sol pose le bouton (pas de marge avec un outil)");
  a.press("cat:mechanisms"); a.press("tool:plate");
  assert.equal(a.S().tool, "select", "2e appui sur l'outil actif : terminé");
  assert.match(a.uiText(), /Aucun outil/);
});

test("téléphone : Mécanismes → Détecteur, un tracé pose un détecteur", () => {
  const a = makeApp(); a.newLevel();
  a.press("cat:mechanisms");
  assert.match(a.uiText(), /Détecteur/);
  a.press("tool:detector"); a.edDrag(500, 300, 506, 420);
  const p = (a.S().doc.plates || []).find((x) => x.kind === "DETECTOR");
  assert.ok(p, "détecteur posé");
});

test("porte + bouton reliés au doigt (outil Lien), puis le test les utilise", () => {
  const a = makeApp(); a.newLevel();
  a.choose("mechanisms", "door"); a.edTap(700, 500);
  a.choose("mechanisms", "plate"); a.edTap(400, 630);
  const d = a.S().doc, door = d.traps.find((t) => t.type === "DOOR"), plate = d.plates[0];
  assert.ok(door && plate, "porte et bouton posés");
  a.choose("mechanisms", "link");
  const pr = plate.rect, dr = door.rect;
  a.edTap(pr.x + pr.w / 2, pr.y + pr.h / 2); a.edTap(dr.x + dr.w / 2, dr.y + dr.h / 2);
  const links = a.S().doc.plates[0].links || a.S().doc.plates[0].trapIds;
  assert.ok(JSON.stringify(links).includes(door.id), "le lien existe : " + JSON.stringify(links));
  assert.match(a.uiText(), /Lien ajouté/);
});

test("toucher un objet : barre Propriétés / Copier / Suppr. au-dessus de lui ; Propriétés ouvre le panneau du PC ; Copier, Suppr., Annuler", () => {
  const a = makeApp(); a.newLevel();
  a.choose("decor", "block"); a.edDrag(400, 300, 480, 340); a.press("tool");
  const n = blocks(a), r = a.S().doc.terrain[n - 1];
  a.edTap(r.x + 10, r.y + 10);
  const bar = a.S().describe().actions;
  assert.ok(bar, "barre d'actions");
  assert.deepEqual(bar.items.map((i) => i.label), ["Propriétés", "Copier", "Suppr."]);
  for (const i of bar.items) assert.ok(i.rect.w >= 48 && i.rect.h >= 48);
  a.press("act:props");
  assert.equal(a.S().panel, "props");
  assert.match(a.uiText(), /Propriétés/);
  a.press("panel:close"); assert.equal(a.S().panel, null);
  a.press("act:copy"); assert.equal(blocks(a), n + 1);
  a.press("act:delete"); assert.equal(blocks(a), n);
  a.press("undo"); assert.equal(blocks(a), n + 1);
});

test("glisser déplace (aimanté) ; un toucher sans bouger ne déplace rien ; une poignée se saisit à 20 dp de son coin (zone de 48 dp)", () => {
  const a = makeApp(); a.newLevel();
  a.choose("decor", "block"); a.edDrag(400, 304, 496, 336); a.press("tool");
  const i = blocks(a) - 1, r0 = { ...a.S().doc.terrain[i] };
  a.edTap(r0.x + 20, r0.y + 10);
  assert.deepEqual(a.S().doc.terrain[i], r0, "toucher : rien ne bouge");
  a.edDrag(r0.x + 20, r0.y + 10, r0.x + 20 + 64, r0.y + 10);
  assert.equal(a.S().doc.terrain[i].x, r0.x + 64, "déplacé de 64");
  const r1 = a.S().doc.terrain[i], z = a.S().view.cam.zoom, off = 20 / (z * 1);        // 20 dp d'écran du coin
  a.edDrag(r1.x + r1.w + off * 0.7, r1.y + r1.h + off * 0.7, r1.x + r1.w + 64 + off * 0.7, r1.y + r1.h + off * 0.7);
  assert.equal(a.S().doc.terrain[i].w, r1.w + 64, "redimensionné par la poignée « se »");
});

test("deux doigts : zoom et défilement, rien n'est créé ni déplacé", () => {
  const a = makeApp(); a.newLevel();
  a.choose("decor", "block");
  const n = blocks(a), z0 = a.S().view.cam.zoom;
  a.edDown(400, 300, 1); a.edMove(420, 310, 1); a.edDown(700, 300, 2); a.edMove(800, 300, 2);
  a.edUp(800, 300, 2); a.edUp(420, 310, 1);
  assert.equal(blocks(a), n);
  assert.ok(a.S().view.cam.zoom > z0, "zoomé");
});

// ===================== RÉGLAGES DU NIVEAU, STATIONS =====================
test("⚙ Niveau : réglages globaux du PC (carcasses) ; passer aux stations (confirmation) puis poser une station", async () => {
  const a = makeApp(); a.newLevel();
  a.press("level"); assert.equal(a.S().panel, "level");
  const input = a.S().root.all((n) => n.tagName === "INPUT" && /arcasses/.test(n.attrs["aria-label"] || ""))[0];
  assert.ok(input, "champ des carcasses");
  input.value = "7"; input.dispatchEvent(new Event("change")); a.frames(2);
  assert.equal(a.S().doc.maxCarcasses, 7);
  a.pressText(/^\s*stations\s*$/);
  await a.answer(undefined, true);
  assert.ok(Array.isArray(a.S().doc.stations), "niveau à stations");
  a.press("panel:close");
  a.choose("robots", "station"); a.edTap(600, 600);
  assert.equal(a.S().doc.stations.length, 2, "station posée");
});

test("un niveau À STATIONS sans roster ni départ (corrections du chantier C) s'ouvre, se dessine, montre ses réglages", () => {
  const a = makeApp(); a.newLevel();
  const doc = newLevelDoc("perso-st", "Stations");
  delete doc.entry; delete doc.roster; delete doc.startChassis; delete doc.plates; delete doc.cleaners;
  doc.stations = [{ id: "s1", x: 80, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }]; doc.budget = { total: 3 };
  a.S().openDoc(doc); a.frames(3);
  a.press("cat:robots");
  assert.equal(a.button("tool:entry").disabled, true);
  a.press("cat:robots");                                      // toucher la catégorie la referme
  a.press("level"); a.frames(2);
  assert.match(a.uiText(), /station/i);
  a.edTap(92, 620);
});

// ===================== TESTER, VALIDER =====================
test("▶ Tester puis finir le niveau : la partie jouée devient la solution ; le bouton Tester dit « validé »", () => {
  const a = makeApp(); a.newLevel();
  assert.equal(a.S().validated, false);
  a.press("test");
  assert.equal(a.app.getMode(), "test");
  a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" })); a.frames(500); a.win.dispatchEvent(ev("keyup", { code: "ArrowRight" }));
  assert.equal(a.app.getMode(), "edit", "retour automatique à l'éditeur");
  assert.equal(a.S().validated, true);
  const doc = a.S().doc, rep = replay(buildLevel(doc, { allowEmptyPlates: true }), doc.declaredSolution);
  assert.equal(rep.phase, "WON");
  assert.equal(a.button("test").sub, "validé");
});

test("test : le bouton ÉDITEUR revient sans valider ; un niveau invalide ne se teste pas (message)", () => {
  const a = makeApp(); a.newLevel();
  a.press("test"); assert.equal(a.app.getMode(), "test");
  barMenu(a); assert.equal(a.app.getMode(), "edit");
  assert.equal(a.S().validated, false);
  const bad = newLevelDoc("perso-bad"); delete bad.exit;
  a.S().openDoc(bad); a.frames(2);
  a.press("test");
  assert.equal(a.app.getMode(), "edit");
  assert.match(a.uiText(), /sortie|exit/i);
});

// ===================== MENU : FICHIERS, GRILLE =====================
test("Menu : 9 entrées en toutes lettres ; Grille 16 → 8 → 32 → libre → coupée ; Enregistrer puis Quitter : le niveau est au menu et survit au redémarrage", () => {
  const storage = fakeStore(), a = makeApp({ storage }); a.newLevel();
  a.press("menu");
  const t = a.uiText();
  for (const s of ["Nouveau", "Ouvrir / Charger", "Enregistrer", "Renommer", "Copier le texte", "Coller un texte", "Supprimer", "Grille : 16 px", "Quitter"]) assert.ok(t.includes(s), s);
  for (const g of [8, 32, 1 / 16, null, 16]) { a.press("grid"); assert.equal(a.S().grid, g); }   // le menu reste ouvert
  a.press("file:save");
  a.press("menu"); a.press("file:quit");
  assert.equal(a.app.getMode(), "play");
  assert.equal(a.app.custom.count(), 1);
  const b = makeApp({ storage }); b.frames(2);
  assert.equal(b.app.custom.count(), 1, "survit au redémarrage");
});

test("Menu : Ouvrir / Charger liste les niveaux enregistrés et en ouvre un ; Renommer ; Supprimer", async () => {
  const a = makeApp(); a.newLevel();
  a.press("menu"); a.press("file:rename"); await a.answer("Ma tour");
  assert.equal(a.S().doc.name, "Ma tour");
  a.press("menu"); a.press("file:save");
  const id = a.S().doc.id;
  a.press("menu"); a.press("file:new"); await new Promise((r) => setTimeout(r, 0)); a.frames(2);
  assert.notEqual(a.S().doc.id, id);
  a.press("menu"); a.press("file:open");
  a.press("open:" + id);
  await new Promise((r) => setTimeout(r, 0)); a.frames(2);
  assert.equal(a.S().doc.id, id);
  a.press("menu"); a.press("file:delete"); await a.answer(undefined, true);
  assert.equal(a.app.custom.count(), 0); assert.equal(a.app.getMode(), "play");
});

test("Quitter avec des modifications : Non puis Retour reste ; Non puis Abandonner perd", async () => {
  const a = makeApp(); a.newLevel();
  a.choose("decor", "block"); a.edDrag(400, 300, 480, 340);
  a.press("menu"); a.press("file:quit");
  await a.answer(undefined, false); await a.answer(undefined, false);
  assert.equal(a.app.getMode(), "edit");
  a.press("menu"); a.press("file:quit");
  await a.answer(undefined, false); await a.answer(undefined, true);
  assert.equal(a.app.getMode(), "play"); assert.equal(a.app.custom.count(), 0);
});

test("Copier le texte / Coller un texte : le texte d'un niveau se recolle à l'identique (format inchangé)", async () => {
  let copied = null;
  const a = makeApp({ clipboard: { writeText: async (t) => { copied = t; } } }); a.newLevel();
  a.choose("decor", "block"); a.edDrag(400, 300, 480, 340);
  a.press("menu"); a.press("file:copy"); await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied, exportLevelText(a.S().doc));
  a.press("menu"); a.press("file:paste"); await a.answer(copied); await a.answer(undefined, true);
  assert.equal(a.S().doc.terrain.length, 5);
});

test("clavier : Ctrl+Z / Ctrl+Y ; Échap ferme la fenêtre, puis le panneau, puis désélectionne ; dans l'éditeur, 1 à 9 ne changent pas de niveau", () => {
  const a = makeApp(); a.newLevel();
  a.choose("decor", "block"); a.edDrag(400, 300, 480, 340);
  const n = blocks(a);
  a.key("KeyZ", { ctrlKey: true }); assert.equal(blocks(a), n - 1);
  a.key("KeyY", { ctrlKey: true }); assert.equal(blocks(a), n);
  a.press("menu"); a.key("Escape"); assert.equal(a.S().popup, null);
  a.press("level"); a.key("Escape"); assert.equal(a.S().panel, null);
  a.key("Digit2"); assert.equal(a.app.getMode(), "edit");
});

test("le crayon d'une carte perso ouvre l'éditeur ; jouer un niveau perso depuis le menu", () => {
  const a = makeApp(); a.newLevel();
  a.press("menu"); a.press("file:save"); a.press("menu"); a.press("file:quit");
  const idx = a.app.getNames().length - 1, card = menuLayout(a.app.getNames().length).cards[idx];
  a.gameTap(...a.mid(card.edit));
  assert.equal(a.app.getMode(), "edit"); assert.equal(a.S().doc.id, a.app.getNames()[idx]);
  a.press("menu"); a.press("file:quit");
  a.gameTap(...a.mid(menuLayout(a.app.getNames().length).cards[idx]));
  assert.equal(a.app.getMode(), "play"); assert.equal(a.app.getLevel().id, a.app.getNames()[idx]);
});

test("640 × 360 : l'éditeur s'ouvre et tous ses boutons font au moins 48 dp et tiennent à l'écran", () => {
  const a = makeApp({ w: 640, h: 360 }); a.newLevel();
  a.press("cat:robots");
  for (const b of [...a.S().describe().top, ...a.S().describe().column, ...a.S().describe().popup.items]) {
    assert.ok(b.rect.w >= 48 && b.rect.h >= 48, b.id);
    assert.ok(b.rect.x >= 0 && b.rect.y >= 0 && b.rect.x + b.rect.w <= 640 && b.rect.y + b.rect.h <= 360, b.id + " " + JSON.stringify(b.rect));
  }
});

// ---------------------------------------------------------------- BULLES D'AIDE dans le JEU (24/12/2026) : le vrai chemin image par image
test("bulles d'aide : dans le jeu, grand panneau ouvert quand le robot est dans sa zone ; jeu en PAUSE jusqu'à OK ; fermée, elle ne revient pas", () => {
  const lv = { id: "bulle-essai", width: 1280, seed: 1, maxCarcasses: 3, entry: { x: 100, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
    terrain: [{ x: 0, y: 640, w: 1280, h: 80 }], traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
    hints: [{ id: "a", x: 120, y: 560, text: "Avance avec {droite}", zone: { x: 40, y: 500, w: 200, h: 140 } }] };
  const a = makeApp({ order: ["bulle-essai"], levels: { "bulle-essai": lv }, startInMenu: false });
  a.frames(5);
  assert.equal(a.app.hints.current() && a.app.hints.current().id, "a", "au départ, le robot est dans la zone : la bulle est ouverte");
  assert.ok(/Avance avec/.test(textOf(a.app.hints.el)), "son texte est affiché");
  const t0 = a.app.getState().tick;
  a.frames(30);
  assert.equal(a.app.getState().tick, t0, "jeu en pause tant qu'elle est ouverte");
  a.app.hints.el.find("hint-ok").dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 3 }));
  a.frames(30);
  assert.ok(!a.app.hints.isOpen() && a.app.getState().tick > t0, "OK : fermée, le jeu reprend");
  a.frames(30);
  assert.ok(!a.app.hints.isOpen(), "robot encore dans la zone : elle ne revient pas");
});
