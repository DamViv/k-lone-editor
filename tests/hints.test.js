// BULLES D'AIDE (24/12/2026) : affichage seulement. Règles testées : bornes du chargeur, simulation inchangée, jetons, apparition
// (zone, bouton), disparition (`until`), placement entier dans le plateau hors des boutons (915 × 412, 640 × 360), texte non
// fiable posé comme texte seul, et dans l'éditeur : pose, texte trop long, liaison bouton → bulle (badge), sélection,
// suppression, import / export sans perte. Chaque règle voit son défaut réintroduit. Salles construites en mémoire.
import test from "node:test";
import assert from "node:assert/strict";
import { engine, mutant } from "./helpers/mutant.js";
import { srcMutant } from "./helpers/src-mutant.js";
import * as H from "../src/platform/hints.js";
import * as E from "../src/editor/core/edit.js";
import { formatLevel, importLevel, compactLevel } from "../src/editor/core/io.js";
import { designChecks } from "../src/editor/core/checks.js";
import { computeScreenLayout } from "../src/platform/scale.js";
import { BAR_H } from "../src/platform/topbar.js";

const REAL = await engine();
const { RIGHT, JUMP } = REAL.INPUT;
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }];
const EMPTY = { traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };
const DET = { id: "d", kind: "DETECTOR", rect: { x: 400, y: 500, w: 6, h: 140 }, links: [] };
const ZONE_HINT = { id: "a", x: 200, y: 520, text: "Avance avec {droite}", zone: { x: 20, y: 500, w: 300, h: 140 }, until: "move" };
const BTN_HINT = { id: "b", x: 420, y: 480, text: "Bravo", when: "button", button: "d" };
/** Niveau d'essai ; le détecteur `d` n'y est que si une bulle s'en sert (sauf `plates` donné). */
const json = (x = {}) => {
  const o = { id: "bulles", width: 1280, seed: 1, maxCarcasses: 3, entry: { x: 100, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 }, terrain: WALLS, ...EMPTY, hints: [ZONE_HINT, BTN_HINT], ...x };
  if (!("plates" in x)) o.plates = (o.hints || []).some((h) => h.button === "d") ? [DET] : [];
  return o;
};

// ---------------------------------------------------------------- chargeur
const tooLong = (E2) => () => E2.buildLevel(json({ hints: [{ ...ZONE_HINT, text: "é".repeat(81) }] }));
test("chargeur : 10 bulles et 80 caractères au plus, until et when connus, bouton existant ; absent = aucun champ", async () => {
  const lv = REAL.buildLevel(json());
  assert.deepEqual(lv.hints.map((h) => [h.id, !!h.zone, h.button]), [["a", true, undefined], ["b", false, 0]]);
  assert.equal(REAL.buildLevel(json({ hints: undefined })).hints, undefined, "sans bulles : aucun champ");
  assert.doesNotThrow(() => REAL.buildLevel(json({ hints: [{ ...ZONE_HINT, text: "é".repeat(80) }] })), "80 caractères (accents compris)");
  assert.throws(tooLong(REAL), /80 caractères/);
  assert.throws(() => REAL.buildLevel(json({ hints: Array.from({ length: 11 }, (_, i) => ({ ...ZONE_HINT, id: "h" + i })) })), /10 bulles/);
  assert.throws(() => REAL.buildLevel(json({ hints: [{ ...ZONE_HINT, until: "dance" }] })), /until/);
  assert.throws(() => REAL.buildLevel(json({ hints: [{ ...BTN_HINT, button: "zz" }] })), /n'existe pas/);
  assert.throws(() => REAL.buildLevel(json({ hints: [{ ...ZONE_HINT, zone: undefined }] })), /zone/);
  assert.throws(() => REAL.buildLevel(json({ hints: [ZONE_HINT], plates: [DET] })), /aucun piège relié/, "un détecteur qui ne sert à rien reste un oubli");
  const m = await mutant("bulle-longue", [["loader.js", "    if (Array.from(h.text).length > HINT_TEXT_MAX) fail(", "    if (false) fail("]]);
  assert.doesNotThrow(tooLong(m), "défaut « texte sans limite » vu");
});

test("simulation : les bulles ne changent rien (même hash à chaque tick, avec ou sans bulles)", () => {
  const a = REAL.buildLevel(json()), b = REAL.buildLevel(json({ hints: undefined, plates: [{ ...DET, links: [] }] }, ), { allowEmptyPlates: true });
  const sa = REAL.createGame(a, []), sb = REAL.createGame(b, []);
  for (let t = 0; t < 200; t++) { const m = t < 120 ? RIGHT : JUMP; REAL.stepGame(sa, a, m, []); REAL.stepGame(sb, b, m, []); assert.equal(REAL.hashState(sa), REAL.hashState(sb), `tick ${t}`); }
});

// ---------------------------------------------------------------- jetons, ouverture, fermeture
test("jetons : {gauche} {droite} {saut} {off} deviennent des boutons ; un jeton inconnu reste du texte", () => {
  assert.deepEqual(H.hintParts("{gauche} puis {saut} ou {off} {nage}"), [{ key: "left" }, { text: " puis " }, { key: "jump" }, { text: " ou " }, { key: "off" }, { text: " {nage}" }]);
  assert.deepEqual(H.HINT_KEYS, { left: "←", right: "→", jump: "Espace", off: "X" }, "touches du clavier (platform/input.js)");
});

/** Joue le niveau ; à chaque image, la bulle due s'ouvre (comme app.js) et le jeu est en PAUSE tant qu'elle l'est ; OK au tick `okAt`. */
const run = (M, okAt = 30) => {
  const level = REAL.buildLevel(json()), s = REAL.createGame(level, []), mem = M.freshHintMemory(), seen = [];
  let open = null;
  for (let t = 0; t < 160; t++) {
    if (!open) open = M.dueHint(level, s, mem);
    seen.push(open ? open.id : "");
    if (open && t === okAt) { mem.gone.add(open.id); open = null; }
    if (open) continue;                                        // PAUSE : la simulation n'avance pas
    REAL.stepGame(s, level, t < okAt ? 0 : RIGHT, []);
  }
  return { seen, s };
};
test("ouverture : zone quand le robot dirigé y est, bouton quand il est enfoncé ; pause jusqu'à OK ; fermée par OK, elle ne revient pas", async () => {
  const { seen, s } = run(H);
  assert.equal(seen[0], "a", "robot dans la zone : bulle a ouverte");
  assert.ok(seen.slice(0, 31).every((v) => v === "a"), "elle reste ouverte jusqu'à OK");
  assert.ok(!seen.slice(31).includes("a"), "fermée par OK : elle ne revient pas, même robot encore dans la zone");
  assert.ok(seen.includes("b"), "le robot traverse le détecteur : bulle b ouverte");
  assert.ok(s.tick < 160 - 30, "le jeu était en pause pendant les bulles");
  const m = run(await srcMutant("src/platform/hints.js", [["    if (mem.gone.has(h.id)) continue;", ""]]));
  assert.ok(m.seen.slice(31).includes("a"), "défaut « OK oublié » vu : la bulle se rouvre");
});

// ---------------------------------------------------------------- placement
const SCREENS = [[915, 412], [640, 360]];
const placeAll = (M) => {
  const bad = [];
  for (const [W, Hh] of SCREENS) {
    const L = computeScreenLayout(W, Hh, { top: 0, left: 0, right: 0, bottom: 0 }, { barH: BAR_H, controls: true });
    const b = L.board, area = { left: b.left, top: b.top, right: b.left + b.cssW, bottom: b.top + b.cssH };
    for (const h of [0, 120, 200, 2000]) {
      const r = M.hintPanelLayout(area, h);
      if (r.x < area.left || r.y < area.top || r.x + r.w > area.right || r.y + r.h > area.bottom) bad.push(`${W}x${Hh} h ${h} : hors du plateau`);
      if (Math.abs(r.x + r.w / 2 - (area.left + area.right) / 2) > 1 || Math.abs(r.y + r.h / 2 - (area.top + area.bottom) / 2) > 1) bad.push(`${W}x${Hh} h ${h} : pas centrée`);
      if (r.w < Math.min(400, b.cssW * 0.8)) bad.push(`${W}x${Hh} : trop étroite (${r.w} px)`);
    }
  }
  return bad;
};
test("placement : grand panneau CENTRÉ, entier dans le plateau (donc hors des commandes), à 915 × 412 et 640 × 360", async () => {
  assert.deepEqual(placeAll(H), []);
  const m = await srcMutant("src/platform/hints.js", [["  const hh = Math.max(0, Math.min(Math.max(h, P.minH), Hh - 2 * P.margin));", "  const hh = Math.max(h, P.minH);"]]);
  assert.ok(placeAll(m).length > 0, "défaut « hauteur sans borne » vu");
});

// ---------------------------------------------------------------- texte non fiable, bouton OK
/** Document factice : compte les éléments créés et garde les nœuds de texte. */
function fakeDoc() {
  const made = [];
  const node = (tag) => {
    const n = { tag, children: [], style: {}, attrs: {}, className: "", offsetWidth: 0, offsetHeight: 0, removed: false, handlers: {},
      appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; },
      addEventListener(t, fn) { this.handlers[t] = fn; },
      set textContent(v) { this.children = v ? [{ text: String(v) }] : []; }, get textContent() { return this.children.map((c) => c.text || c.textContent || "").join(""); },
      set innerHTML(v) { throw new Error("innerHTML interdit"); }, getContext: () => null };
    made.push(n); return n;
  };
  return { made, createElement: node, createTextNode: (t) => ({ text: t }) };
}
test("texte non fiable : nœuds de texte seulement ; jetons en touche (PC) ou bouton (téléphone) ; OK ferme la bulle", () => {
  const evil = '<img src=x onerror="alert(1)"> {saut}';
  const level = REAL.buildLevel(json({ hints: [{ ...ZONE_HINT, text: evil }] })), s = REAL.createGame(level, []);
  const d = fakeDoc(), parent = d.createElement("body"), layer = H.createHintLayer(d, parent, { paintIcon() {} });
  const area = { left: 0, top: 0, right: 915, bottom: 412 };
  layer.update(level, s, { touch: false, area });
  assert.ok(layer.isOpen() && layer.el.className === "hints", "la bulle est ouverte");
  const body = d.made.find((n) => n.className === "hint-text");
  assert.equal(body.children[0].text, '<img src=x onerror="alert(1)"> ', "le texte reste du texte");
  assert.deepEqual(d.made.map((n) => n.tag).filter((t) => !["body", "div", "span", "button"].includes(t)), [], "aucune balise du texte n'est créée");
  assert.deepEqual([body.children[1].className, body.children[1].textContent], ["hint-key", "Espace"], "{saut} au clavier : Espace");
  const d2 = fakeDoc(), phone = H.createHintLayer(d2, d2.createElement("body"), { paintIcon() {} });
  phone.update(level, s, { touch: true, area });
  assert.ok(d2.made.some((n) => n.className === "hint-btn"), "{saut} au téléphone : le bouton tactile");
  const ok = d.made.find((n) => n.className === "hint-ok");
  ok.handlers.pointerdown({});
  assert.ok(!layer.isOpen() && layer.el.className === "hints hidden", "OK : fermée");
  layer.update(level, s, { touch: false, area });
  assert.ok(!layer.isOpen(), "elle ne se rouvre pas");
});

// ---------------------------------------------------------------- éditeur
const base = () => ({ id: "ed", width: 1280, entry: { x: 100, y: 600 }, exit: { x: 1100, y: 560, w: 40, h: 80 }, terrain: [{ x: 0, y: 640, w: 1280, h: 80 }], traps: [], plates: [] });
const longText = (M) => { const { doc, ref } = M.addRect(base(), "hint", { x: 100, y: 400, w: 160, h: 120 }); return () => M.setHint(doc, ref.id, { text: "x".repeat(81) }); };
test("éditeur : pose, texte (80 au plus), until, sélection, déplacement, suppression ; 10 au plus", async () => {
  let { doc, ref } = E.addRect(base(), "hint", { x: 100, y: 400, w: 160, h: 120 });
  assert.equal(ref.kind, "hint");
  assert.deepEqual(E.hitTest(doc, 150, 450), ref, "un clic dans la zone la sélectionne");
  doc = E.setHint(doc, ref.id, { text: "Saute {saut}", until: "jump" });
  assert.deepEqual([doc.hints[0].text, doc.hints[0].until], ["Saute {saut}", "jump"]);
  assert.throws(longText(E), /80 caractères/);
  const moved = E.moveTo(doc, ref, 300, 300);
  assert.deepEqual([moved.hints[0].zone.x, moved.hints[0].zone.y, moved.hints[0].x - doc.hints[0].x], [300, 300, 200], "la bulle suit sa zone");
  assert.ok(E.isResizable(doc, ref));
  assert.equal(E.removeRef(doc, ref).hints, undefined, "supprimée : plus de champ hints");
  let many = base();
  for (let i = 0; i < 10; i++) many = E.addRect(many, "hint", { x: 20 * i, y: 100, w: 10, h: 10 }).doc;
  assert.throws(() => E.addRect(many, "hint", { x: 0, y: 0, w: 10, h: 10 }), /10 bulles/);
  const m = await srcMutant("src/editor/core/edit.js", [["    if (Array.from(f.text).length > HINT_TEXT_MAX) fail(", "    if (false) fail("]]);
  assert.doesNotThrow(longText(m), "défaut « texte trop long accepté » vu");
});

const linked = (M) => {
  let doc = { ...base(), plates: [{ id: "detecteur1", kind: "DETECTOR", rect: { x: 400, y: 500, w: 6, h: 140 }, links: [] }] };
  const r = M.addRect(doc, "hint", { x: 100, y: 400, w: 160, h: 120 });
  return M.toggleLink(r.doc, "detecteur1", r.ref.id).doc;
};
test("éditeur : outil Relier bouton → bulle (même badge), détecteur pour une bulle non signalé, retirer le bouton la remet sur une zone", async () => {
  const doc = linked(E), h = doc.hints[0];
  assert.deepEqual([h.when, h.button, h.zone], ["button", "detecteur1", undefined]);
  const b = E.linkBadges(doc);
  assert.deepEqual([b.hints.bulle1, b.plates.detecteur1], ["A", ["A"]], "même lettre sur le bouton et la bulle");
  assert.ok(!designChecks(doc).some((c) => c.id === "orphan-plate"), "pas de « bouton qui ne commande rien »");
  assert.doesNotThrow(() => REAL.buildLevel({ ...doc, seed: 1 }), "le jeu accepte le détecteur qui ne sert qu'à la bulle");
  const back = E.removeRef(doc, { kind: "plate", id: "detecteur1" }).hints[0];
  assert.ok(back.zone && back.when === undefined, "bouton supprimé : la bulle revient à une zone");
  assert.deepEqual(E.hitTest(doc, h.x, h.y - 5), { kind: "hint", id: "bulle1" }, "sans zone : sélection par son étiquette");
  const m = linked(await srcMutant("src/editor/core/edit.js", [['  h.when = "button"; h.button = plateId; delete h.zone;', ""]]));
  assert.equal(m.hints[0].when, undefined, "défaut « liaison perdue » vu");
});

test("import / export sans perte (texte formaté et compact) ; plus de 10 bulles refusé à l'import", async () => {
  const doc = linked(E);
  for (const text of [formatLevel(doc), compactLevel(doc)]) assert.deepEqual(importLevel(text).doc, doc);
  const big = { ...base(), hints: Array.from({ length: 11 }, (_, i) => ({ id: "h" + i, x: 1, y: 1, text: "t", zone: { x: 0, y: 0, w: 5, h: 5 } })) };
  assert.equal(importLevel(JSON.stringify(big)).ok, false);
  const m = await srcMutant("src/editor/core/io.js", [['"checkpoints", "hints"]) {', '"checkpoints"]) {']]);
  assert.equal(m.importLevel(JSON.stringify(big)).ok, true, "défaut « import sans borne » vu");
});
