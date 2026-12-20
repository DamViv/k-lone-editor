// STATIONS : affichage (panneau des silhouettes, pile du stock, gris, cadenas), message d'attente, toucher, budget dans la barre.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { hashState } from "../src/core/state.js";
import { CHASSIS } from "../src/core/chassis.js";
import { ROBOT_W, ROBOT_H } from "../src/core/constants.js";
import { INPUT } from "../src/core/input.js";
import { stationView, stationGeometry, drawStationExtras, ST, byWeight, batteryWidth, drawBattery, stationOrder, hatScale, marqueeOffset, hatRobotsAt, drawLock, stationState, STATION_LOOK, shutterGeometry, progressGeometry, printProgress } from "../src/render/stations.js";
import { REPRINT_TICKS } from "../src/core/constants.js";
import { stationSlots, squadButtonCount, stationKeyMask, squadRoster } from "../src/platform/squadui.js";
import { keyHint } from "../src/platform/input.js";
import { createStationBubble } from "../src/platform/bubble.js";
import { BATTERY_H } from "../src/platform/topbar.js";
import { weightPlate } from "../src/render/marker.js";
import { createRenderer } from "../src/render/renderer.js";
import { createApp } from "../src/platform/app.js";
import { miniFrame, worldToMap } from "../src/render/minimap.js";
import { stationJson } from "./helpers/stations.js";

const raw = (id) => JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8"));
const ev = (type, props = {}) => Object.assign(new Event(type), props);
const ov = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function mockCtx() {
  const log = { args: {} }, target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "__reset") return () => { log.args = {}; };
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p in target) return target[p];
      return (...a) => { (log.args[p] ||= []).push(a); };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });
const texts = (ctx) => (ctx.__log.args.fillText || []).map(([t]) => t);

// ===================== GÉOMÉTRIE =====================
const KINDS = Object.keys(CHASSIS);
/** Toutes les listes de 1 à 4 corps distincts. */
const subsets = () => { const out = []; for (let m = 1; m < 16; m++) out.push(KINDS.filter((_, i) => m & (1 << i))); return out; };

const W = (c) => CHASSIS[c].pushWeight;
/** Le point (x, y) est-il dans le trapèze du chapeau ? (côtés penchés de inset sur toute la hauteur) */
const inHat = (hat, x, y) => { const f = (hat.y + hat.h - y) / hat.h; return y >= hat.y - 0.01 && y <= hat.y + hat.h + 0.01 && x >= hat.x + hat.inset * f - 0.01 && x <= hat.x + hat.w - hat.inset * f + 0.01; };

test("géométrie : CHAPEAU COLLÉ au haut de la porte (90 % de sa largeur, haut plus étroit), UNE rangée de robots à taille FIXE par poids croissant ; s'ils tiennent : dans le trapèze, sans défilement ; sinon défilement ; rien ne recouvre la pile, le robot de la station ni ses carrés de poids", () => {
  let cases = 0, scrolled = 0;
  for (const hh of ST.hatHeights) for (const bodies of subsets()) for (let cap = 0; cap <= 7; cap++) for (const capped of [false, true]) {
    const level = { stations: [{ spawn: { x: 200 * 16, y: 600 * 16 }, bodies }] };
    const view = { kind: bodies.length === 1 ? "dedicated" : "universal", capacity: cap, bodies: bodies.map((c) => ({ chassis: c, stock: 2, cap: capped ? 2 : null })) };
    const g = stationGeometry(level, 0, view, { hatH: hh });
    assert.deepEqual(g.robots.map((r) => r.chassis), bodies.slice().sort((a, b) => W(a) - W(b)), "ordre : ASPIRATEUR, PLANEUR, COUREUR, BLINDÉ");
    g.robots.forEach((r) => assert.equal(bodies[r.index], r.chassis, "index = place du corps dans le niveau (SELECT)"));
    // collé, centré, 90 %, haut plus étroit
    assert.equal(g.hat.y + g.hat.h, g.portal.y, "base du chapeau = haut de la porte (aucun espace)");
    assert.ok(Math.abs(g.hat.x + g.hat.w / 2 - g.cx) < 1e-9 && Math.abs(g.hat.w - 0.9 * g.portal.w) < 1e-9 && g.hat.inset > 0, "centré, 90 % de la porte, haut plus étroit");
    assert.equal(g.hat.h, hh);
    // taille FIXE : la même échelle pour tous les corps, quel que soit leur nombre
    for (const r of g.robots) assert.ok(Math.abs(r.box.h - (CHASSIS[r.chassis].h / 16) * hatScale(hh)) < 1e-9, "taille fixe");
    assert.ok(g.robots.every((r) => r.feetY === g.robots[0].feetY), "une seule rangée");
    if (bodies.length === 1) assert.equal(g.scroll, false, "station dédiée : jamais de défilement");
    if (!g.scroll) {
      for (const r of g.robots) { const b = { ...r.box, w: r.span }; for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) assert.ok(inHat(g.hat, x, y), `${r.chassis} dans le chapeau`); }
      assert.deepEqual(hatRobotsAt(g, 0), hatRobotsAt(g, 12345), "contenu statique");
    } else scrolled++;
    g.robots.forEach((a, i) => g.robots.forEach((b, j) => { if (i < j) assert.ok(!ov({ ...a.box, w: a.span }, { ...b.box, w: b.span }), "robots distincts"); }));
    for (const c of [...g.pile, ...(g.pileText ? [g.pileText] : [])]) {
      assert.ok(!ov(c, g.hat), "pile / chapeau");
      assert.ok(c.x >= g.cx + ST.postX + 2, "pile hors du portique (montant droit compris)");
    }
    for (const k of KINDS) {                                        // robot de chaque corps posé sur la station : rien ne le cache
      const d = CHASSIS[k], b = { chassis: k, x: level.stations[0].spawn.x + (ROBOT_W - d.w) / 2, y: level.stations[0].spawn.y + ROBOT_H - d.h, w: d.w, h: d.h };
      const wp = weightPlate(b), body = { x: b.x / 16, y: b.y / 16, w: b.w / 16, h: b.h / 16 };
      for (const z of [g.hat, ...g.pile]) { assert.ok(!ov(z, wp.plate), `poids du ${k}`); assert.ok(!ov(z, body), `corps du ${k}`); }
    }
    g.pile.forEach((a, i) => g.pile.forEach((b, j) => { if (i < j) assert.ok(!ov(a, b), "cellules distinctes"); }));
    assert.equal(g.pile.length, cap > ST.maxCells ? 0 : cap, "au-delà de 6 : « ×n » à la place de la pile");
    cases++;
  }
  assert.ok(cases >= 700 && scrolled > 0, `${cases} cas, ${scrolled} qui défilent`);
});
test("géométrie : stations écartées de 110 px, 4 corps chacune : les chapeaux ne se touchent pas et ne recouvrent pas la pile de la voisine", () => {
  const all = ["SHIELD", "RUNNER", "VACUUM", "ATTRACTOR"];
  const level = { stations: [40, 150, 260, 370].map((x) => ({ spawn: { x: x * 16, y: 600 * 16 }, bodies: all })) };
  const view = { kind: "universal", capacity: 6, bodies: all.map((c) => ({ chassis: c, stock: 1, cap: null })) };
  const gs = level.stations.map((_, i) => stationGeometry(level, i, view));
  for (let i = 0; i + 1 < gs.length; i++) {
    assert.ok(gs[i].hat.x + gs[i].hat.w < gs[i + 1].hat.x, `chapeaux ${i + 1} et ${i + 2}`);
    const gap = gs[i + 1].hat.x - (gs[i].hat.x + gs[i].hat.w);
    assert.ok(gap >= 10, `au moins 10 px entre deux chapeaux (${gap.toFixed(1)} px)`);
    for (const c of gs[i].pile) assert.ok(!ov(c, gs[i + 1].hat));
  }
  assert.ok(gs[0].hat.w <= 100, `chapeau à 4 corps : ${gs[0].hat.w.toFixed(1)} px`);
});

test("géométrie : tailles à l'écran (vue fixe des niveaux d'essai) : robots du chapeau ≥ 14 dp (COUREUR) sur Pixel 9a ; batterie : cellules lisibles, tient à la place de l'ancien « IMPR. ×n »", (t) => {
  // facteur dp par px du monde = largeur du plateau / 640 (computeScreenLayout : 618,7 dp sur Pixel 9a, 389 dp sur 640×360)
  const px9 = 618.67 / 640, c640 = 389 / 640;
  for (const hh of ST.hatHeights) {
    const k = hatScale(hh), row = (f) => KINDS.map((c) => `${c} ${((CHASSIS[c].h / 16) * k * f).toFixed(1)}×${((CHASSIS[c].w / 16) * k * f).toFixed(1)}`).join(", ");
    t.diagnostic(`chapeau ${hh} px — Pixel 9a (dp, haut×large) : ${row(px9)} — 640×360 : ${row(c640)}`);
  }
  const k = hatScale();
  assert.ok(40 * k * px9 >= 14, `Pixel 9a : COUREUR du chapeau ≥ 14 dp (${(40 * k * px9).toFixed(1)})`);
  assert.ok(ST.cellW * px9 >= 7.5 && ST.cellH * px9 >= 6.5, "Pixel 9a : cellule ≥ 7,5 × 6,5 dp");
  for (let cap = 0; cap <= 12; cap++) for (let n = 0; n <= cap; n++) assert.ok(batteryWidth(n, cap, BATTERY_H) <= 56, `batterie ${n}/${cap} : ${batteryWidth(n, cap, BATTERY_H)} px`);
  const g = mockCtx(); drawBattery(g, 2, 4, BATTERY_H);
  const cells = [...(g.__log.args.fillRect || []), ...(g.__log.args.strokeRect || [])].filter((a) => a[3] > 8);
  assert.equal(cells.length, 4, "4 cellules");
  for (const c of cells) assert.ok(c[2] >= 4 && c[3] >= 10, "cellule ≥ 4 × 10 dp");
});

test("défilement du chapeau : pur (heure d'affichage, pas l'état) ; CONTINU à vitesse lente et CONSTANTE, sans pause ; boucle sans à-coup (le 1er robot revient à sa place) ; mouvement réduit = les premiers robots, immobiles", () => {
  const level = { stations: [{ spawn: { x: 200 * 16, y: 600 * 16 }, bodies: ["SHIELD", "RUNNER", "VACUUM", "ATTRACTOR"] }] };
  const view = { kind: "universal", capacity: 4, bodies: level.stations[0].bodies.map((c) => ({ chassis: c, stock: 1, cap: null })) };
  const g = stationGeometry(level, 0, view), H = ST.hat;
  assert.equal(g.scroll, true, "4 corps ne tiennent pas : défilement");
  assert.deepEqual(g.robots.map((r) => r.chassis), ["VACUUM", "ATTRACTOR", "RUNNER", "SHIELD"], "ordre par poids");
  assert.ok(H.speed > 0 && H.speed <= 12, `lent (${H.speed} px du monde par seconde)`);
  const T = (g.period / H.speed) * 1000;
  let prev = marqueeOffset(g.robots, 0);
  assert.equal(prev, 0);
  for (let ms = 16; ms < T; ms += 16) {                              // à chaque image : le même pas, jamais d'arrêt
    const o = marqueeOffset(g.robots, ms);
    assert.ok(Math.abs(o - prev - (H.speed * 16) / 1000) < 1e-6, `vitesse constante à ${ms} ms`);
    prev = o;
  }
  assert.ok(marqueeOffset(g.robots, T) < 1e-6 && g.period - prev <= (H.speed * 16) / 1000 + 1e-6, "une période = la rangée + l'écart de bouclage, puis ça recommence");
  const back = hatRobotsAt(g, T - 1).find((r) => r.chassis === g.robots[0].chassis && Math.abs(r.box.x - g.hat.view.x) < 0.1);
  assert.ok(back, "fin de boucle : le PREMIER robot revient par la droite et arrive à sa place (pas de trou, pas de saut)");
  for (let ms = 0; ms < T; ms += 97) {                               // la rangée ne se brise jamais : écarts toujours les mêmes
    const xs = hatRobotsAt(g, ms).map((r) => r.box.x).sort((a, b) => a - b);
    for (let k = 1; k < xs.length; k++) assert.ok(xs[k] - xs[k - 1] >= 1, "robots distincts");
  }
  // mouvement réduit : les premiers robots (par poids) qui tiennent entièrement, toujours les mêmes
  const red = hatRobotsAt(g, 0, true);
  assert.ok(red.length >= 1 && red.length < 4);
  assert.deepEqual(red.map((r) => r.chassis), g.robots.slice(0, red.length).map((r) => r.chassis));
  assert.deepEqual(hatRobotsAt(g, 4321, true), red);
  for (const r of red) assert.ok(r.box.x >= g.hat.view.x - 1e-9 && r.box.x + r.span <= g.hat.view.x + g.hat.view.w + 1e-9);
});
test("stationView : piles partagées (elles baissent ENSEMBLE) ; dédiée = min(total, plafond) ; universelle = total ; sans stock ; verrouillée", () => {
  const lv = buildLevel(raw("essai-station-04")), s = createGame(lv);
  assert.deepEqual([0, 1, 2].map((i) => [stationView(s, lv, i).kind, stationView(s, lv, i).stock, stationView(s, lv, i).capacity]),
    [["dedicated", 4, 4], ["dedicated", 4, 4], ["universal", 4, 4]]);
  stepGame(s, lv, INPUT.PRINTER1, []);                               // B imprime un BLINDÉ : toutes les piles baissent
  assert.deepEqual([0, 1, 2].map((i) => stationView(s, lv, i).stock), [3, 3, 3]);
  assert.equal(stationView(s, lv, 1).printing, true);
  const cap = buildLevel(stationJson({ budget: { total: 5, per: { ATTRACTOR: 2 } } })), c = createGame(cap);
  assert.equal(stationView(c, cap, 0).capacity, 5, "dédiée COUREUR sans plafond : le total");
  assert.deepEqual(stationView(c, cap, 1).bodies.map((b) => [b.chassis, b.stock, b.cap]), [["RUNNER", 5, null], ["ATTRACTOR", 2, 2]]);
  const cap2 = buildLevel(stationJson({ budget: { total: 5, per: { RUNNER: 1 } } })), c2 = createGame(cap2);
  assert.equal(stationView(c2, cap2, 1).capacity, 5, "universelle : la pile est le budget TOTAL, même si son 1er corps a un plafond");
  assert.equal(stationView(c2, cap2, 0).capacity, 1, "dédiée : min(total, plafond)");
  c.budget.total = 0;
  assert.equal(stationView(c, cap, 1).empty, true, "plus de budget : grisée");
  const lk = buildLevel(stationJson({ checkpoints: [{ id: "K", rect: { x: 600, y: 500, w: 20, h: 140 }, spawn: { x: 600, y: 600 } }],
    stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER"], unlock: "K" }] }));
  const l = createGame(lk);
  assert.equal(stationView(l, lk, 1).locked, true);
  l.checkpoints[0].reached = true;
  assert.equal(stationView(l, lk, 1).locked, false);
});

test("dessin : chapeau (robots EN VRAI, par poids, même trait que la porte), aucun nombre dans le chapeau, pile pleine / en contour, cellule consommée qui CLIGNOTE ; sans stock : robot ESTOMPÉ (gris), aucune barre ; « ×n » au-delà de 6 ; verrouillée : grand cadenas dans la porte ; état intact", () => {
  const lv = buildLevel(stationJson({ budget: { total: 3, per: { ATTRACTOR: 2 } } })), s = createGame(lv);
  stepGame(s, lv, INPUT.PRINTER1 | INPUT.SELECT1, []);             // B imprime un PLANEUR : stock 2 sur 3, PLANEUR 1 sur 2
  const h = hashState(s), drawn = [];
  const robotImg = (_c, chassis, x, feet, k, color, alpha) => drawn.push([chassis, color, alpha]);
  const frame = { color: "#abcdef", width: 3 };
  const at = (now) => { const ctx = mockCtx(); drawStationExtras(ctx, s, lv, 1, now, robotImg, { frame }); return ctx; };
  const g = stationGeometry(lv, 1, stationView(s, lv, 1));
  const filled = (ctx, c) => (ctx.__log.args.fillRect || []).some(([x, y]) => x === c.x && y === c.y);
  const outlined = (ctx, c) => (ctx.__log.args.strokeRect || []).some(([x, y]) => x === c.x + 0.5 && y === c.y + 0.5);
  const on = at(0), off = at(250);
  assert.deepEqual(drawn.slice(0, 2), [["ATTRACTOR", null, 1], ["RUNNER", null, 1]], "universelle : PLANEUR puis COUREUR, dessinés en vrai (pas de teinte)");
  assert.ok(!texts(on).some((t) => /[×0-9]/.test(t)), "AUCUN nombre dans le chapeau, même pour un corps plafonné (le stock se lit sur la pile)");
  assert.equal(on.strokeStyle, "#abcdef", "le chapeau prend le trait de la porte");
  assert.ok(filled(on, g.pile[0]) && filled(on, g.pile[1]) && filled(off, g.pile[1]), "deux cellules pleines");
  assert.ok(filled(on, g.pile[2]) && outlined(off, g.pile[2]), "la cellule consommée clignote");
  assert.equal(hashState(s), h, "le dessin ne touche pas à l'état");
  s.stations[1].print = null;
  const still = at(0);
  assert.ok(outlined(still, g.pile[2]) && !filled(still, g.pile[2]), "hors impression : contour");
  s.budget.per = { ATTRACTOR: 0 }; drawn.length = 0;
  const dim = at(0);
  assert.deepEqual(drawn[0], ["ATTRACTOR", "dim", 0.6], "PLANEUR épuisé : estompé (gris)");
  assert.deepEqual(drawn[1], ["RUNNER", null, 1]);
  assert.equal((dim.__log.args.moveTo || []).length, 3, "aucune barre : seulement les trois tracés du trapèze (fond, découpe, trait)");
  const big = buildLevel(stationJson({ budget: { total: 9 } })), b = createGame(big), ctx = mockCtx();
  drawStationExtras(ctx, b, big, 1, 0, robotImg);
  assert.ok(texts(ctx).includes("×9"));
  assert.equal((ctx.__log.args.fillRect || []).length, 0, "pas de pile au-delà de 6");
  // VERROUILLÉE : grand cadenas au milieu de la porte vide, ni dans le chapeau ni sur la pile
  const lk = buildLevel(stationJson({ checkpoints: [{ id: "K", rect: { x: 600, y: 500, w: 20, h: 140 }, spawn: { x: 600, y: 600 } }],
    stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "SHIELD"], unlock: "K" }] }));
  const l = createGame(lk), lc = mockCtx(); drawn.length = 0;
  drawStationExtras(lc, l, lk, 1, 0, robotImg);
  assert.ok(drawn.every(([, c]) => c === "dim"), "verrouillée : robots estompés");
  const lg = stationGeometry(lk, 1, stationView(l, lk, 1)), box = drawLock(mockCtx(), lg.cx, lg.cy - 30, "#fff", 1.5);
  assert.ok(box.w >= 18 && box.h >= 26, `cadenas bien visible (${box.w}×${box.h.toFixed(1)} px)`);
  assert.ok(box.x >= lg.portal.x && box.x + box.w <= lg.portal.x + lg.portal.w && box.y >= lg.portal.y && box.y + box.h <= lg.portal.y + lg.portal.h, "dans la porte");
  assert.ok(!ov(box, lg.hat) && lg.pile.every((c) => !ov(box, c)), "ni sur le chapeau ni sur la pile");
  assert.ok((lc.__log.args.fillRect || []).some(([x, y, w]) => x === box.x && w === box.w), "le cadenas est dessiné");
});
test("rendu : niveau à stations : plus de numéro, ni « VERROUILLÉE » ni « IMPRIMER ICI » ; ATTENTE = « CHOISIS UNE STATION » ; rien dans l'état ne change", () => {
  const lv = buildLevel(raw("essai-station-04")), s = createGame(lv);
  const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
  r.draw(s, lv, 0);
  assert.ok(!texts(ctx).some((t) => /VERROUILL|IMPRIMER ICI/.test(t)));
  assert.ok(!texts(ctx).some((x) => /^[0-9]$/.test(x)), "plus de numéro au-dessus des stations");
  assert.ok(!texts(ctx).includes("CHOISIS UNE STATION"));
  stepGame(s, lv, INPUT.SUICIDE, []);
  assert.equal(s.phase, "WAITING");
  const h = hashState(s);
  ctx.__reset();
  r.draw(s, lv, 100);
  assert.ok(texts(ctx).includes("CHOISIS UNE STATION"));
  assert.equal(hashState(s), h);
});

test("rendu : ATTENTE : le portique des stations IMPRIMABLES pulse (dessiné une 2e fois, épaisseur variable) ; pas celui des autres, ni hors attente", () => {
  const lv = buildLevel(raw("essai-station-04")), s = createGame(lv);
  const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
  const portals = (i) => { const st = lv.stations[i], cx = st.spawn.x / 16 + 12, cy = st.spawn.y / 16 + 40; return (ctx.__log.args.moveTo || []).filter(([x, y]) => x === cx - 25 && y === cy).length; };
  r.draw(s, lv, 0);
  lv.stations.forEach((_, i) => assert.equal(portals(i), 1, "en jeu : un seul portique"));
  stepGame(s, lv, INPUT.SUICIDE, []);
  assert.equal(s.phase, "WAITING");
  s.stations[1].print = null;
  const ready = lv.stations.map((_, i) => { const v = stationView(s, lv, i); return !v.locked && !v.empty && !v.printing; });
  assert.ok(ready.some((x) => x), "au moins une station prête");
  for (const t of [0, 600, 1300]) {
    ctx.__reset(); r.draw(s, lv, t);
    lv.stations.forEach((_, i) => assert.equal(portals(i), ready[i] ? 2 : 1, `station ${i + 1} (prête : ${ready[i]})`));
  }
  s.budget.total = 0;                                               // plus de stock : plus rien ne pulse
  ctx.__reset(); r.draw(s, lv, 0);
  lv.stations.forEach((_, i) => assert.equal(portals(i), 1));
});

test("rendu : hitPrinter reconnaît CHAQUE station dans le monde (pas seulement la 1re)", () => {
  const lv = buildLevel(raw("essai-station-04")), s = createGame(lv), r = createRenderer(mockCtx(), { createCanvas });
  for (let i = 0; i < 60; i++) r.draw(s, lv, i * 17);
  const cam = r.getCamera();
  lv.stations.forEach((st, i) => {
    const wx = st.spawn.x / 16 + 12, wy = st.spawn.y / 16 + 10;
    assert.equal(r.hitPrinter(lv, s, (wx - cam.x) * cam.zoom, (wy - cam.y) * cam.zoom), i, `station ${i + 1}`);
    const hat = stationGeometry(lv, i, stationView(s, lv, i)).hat;       // le CHAPEAU se touche aussi (jusqu'à son sommet)
    assert.equal(r.hitPrinter(lv, s, (st.spawn.x / 16 + 12 - cam.x) * cam.zoom, (hat.y + 2 - cam.y) * cam.zoom), i, `chapeau ${i + 1}`);
  });
});

test("rendu (gravité, 19/12/2026) : une station AU PLAFOND se touche par sa porte et par son chapeau, qui pend DESSOUS ; la bulle s'ancre sous le chapeau", async () => {
  const { mirrorLevel } = await import("./helpers/mirror.js");
  const { STATIONS } = await import("./helpers/gravity-rooms.js");
  const lv = buildLevel(mirrorLevel(STATIONS)), s = createGame(lv), r = createRenderer(mockCtx(), { createCanvas });
  for (let i = 0; i < 60; i++) r.draw(s, lv, i * 17);
  const cam = r.getCamera(), scr = (x, y) => [(x - cam.x) * cam.zoom, (y - cam.y) * cam.zoom];
  lv.stations.forEach((st, i) => {
    const cx = st.spawn.x / 16 + 12, hat = stationGeometry(lv, i, stationView(s, lv, i)).hat;
    assert.ok(hat.y > st.spawn.y / 16 + 40 - 1, `station ${i + 1} : chapeau sous la case`);
    assert.equal(r.hitPrinter(lv, s, ...scr(cx, st.spawn.y / 16 + 30)), i, `station ${i + 1} : porte`);
    assert.equal(r.hitPrinter(lv, s, ...scr(cx, hat.y + hat.h - 2)), i, `station ${i + 1} : bas du chapeau`);
    assert.equal(r.hitPrinter(lv, s, ...scr(cx, hat.y + hat.h + 40)), -1, "loin sous le chapeau : rien");
    const a = r.stationAnchor(lv, i, s);
    assert.ok(Math.abs(a.bottom - scr(0, hat.y + hat.h)[1]) < 1e-6 && a.top < a.bottom, `station ${i + 1} : ancre de la bulle`);
  });
});

// ===================== APPLICATION =====================
class FakeEl extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.dataset = {}; this.className = ""; this.textContent = ""; this._cls = new Set(); this.classList = { toggle: (c, f) => { (f === undefined ? !this._cls.has(c) : f) ? this._cls.add(c) : this._cls.delete(c); }, contains: (c) => this._cls.has(c), add: (c) => this._cls.add(c), remove: (c) => this._cls.delete(c) }; this.width = 0; this.height = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute() {} setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; } getContext() { return this.ctx; }
}
function makeApp(json, { W = 1920, H = 1080, search = "", reduced = false, ids = null, touch = 0 } = {}) {
  const canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div") };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  let raf = null, now = 0;
  const win = Object.assign(new EventTarget(), { innerWidth: W, innerHeight: H, devicePixelRatio: 2, document: doc, location: { search }, navigator: { maxTouchPoints: touch }, matchMedia: (q) => ({ matches: reduced && /reduced-motion/.test(q) }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: (cb) => { raf = cb; return 1; }, cancelAnimationFrame() {}, performance: { now: () => now } });
  // ids : plusieurs niveaux (ordre donné), pour passer de l'un à l'autre sans relancer l'application (app.playLevel)
  const app = ids ? createApp({ window: win, document: doc }, Object.fromEntries(ids.map((id) => [id, raw(id)])), { order: ids, storage: null }) : createApp({ window: win, document: doc }, { lv: json });
  app.start();
  return { app, canvas, win, frames: (n) => { for (let i = 0; i < n; i++) { now += 16.667; raf(now); } } };
}
const MW = 240, MH = 44;
/** Position du carré de la station i sur la mini-carte de l'application (faux DOM : cadre de repli 92 × 52, même géométrie que le dessin). */
const miniPos = (lv, i) => { const pr = lv.printers[i].spawn, p = worldToMap(miniFrame(lv, 92, 52), pr.x / 16 + 12, pr.y / 16 + 40); return [p.x, p.y]; };
const tapMini = (a, i) => { const [x, y] = miniPos(a.app.getLevel(), i); a.app.bar.buttons.mini.dispatchEvent(ev("pointerdown", { pointerId: 3, clientX: x, clientY: y })); a.frames(3); };
/** Toucher bref sur la PORTE de la station i dans le monde (canvas : pointerdown puis pointerup au même point), visible à l'écran. */
const tapStation = (a, i) => {
  const lv = a.app.getLevel(), st = lv.stations[i].spawn, cam = a.app.getCamera(), L = a.app.getLayout();
  const sx = (st.x / 16 + 12 - cam.x) * cam.zoom, sy = (st.y / 16 + 10 - cam.y) * cam.zoom;
  assert.ok(sx > 0 && sx < 1280 && sy > 0 && sy < 720, `station ${i + 1} visible à l'écran (${sx.toFixed(0)}, ${sy.toFixed(0)})`);
  const p = { pointerId: 5, clientX: L.left + sx * L.cssW / 1280, clientY: L.top + sy * L.cssH / 720 };
  a.canvas.dispatchEvent(ev("pointerdown", p)); a.canvas.dispatchEvent(ev("pointerup", p)); a.frames(3);
};
const seen = (a, re) => texts(a.canvas.ctx).some((t) => re.test(t));

test("app : toucher une station (Atelier) : plus de « déjà choisie » ; un seul corps possible = impression ; sinon un message dit pourquoi", () => {
  const a = makeApp(raw("essai-station-04"));
  a.frames(20);
  tapStation(a, 1);
  assert.ok(a.app.getState().stations[1].print, "B (dédiée BLINDÉ, libre) imprime");
  assert.ok(!seen(a, /déjà choisie/));
  a.canvas.ctx.__reset(); tapStation(a, 1);
  assert.ok(seen(a, /Station 2 : impression en cours/));
  a.canvas.ctx.__reset(); tapStation(a, 2);
  assert.ok(seen(a, /Station 3 : son robot est en vie/));
  a.app.getState().budget.total = 0;
  a.canvas.ctx.__reset(); tapStation(a, 0);
  assert.ok(seen(a, /Station 1 : plus aucune impression possible/));
  assert.equal(a.app.getState().stations[0].print, null);
});

const UNI = () => stationJson({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 300, y: 600, bodies: ["RUNNER", "ATTRACTOR", "SHIELD"] }], budget: { total: 3, per: { SHIELD: 0 } } });
const down = (el, props = {}) => el.dispatchEvent(ev("pointerdown", Object.assign({ pointerId: 7 }, props)));

test("app : bulle de choix (plusieurs corps possibles) : toucher la station dans le monde l'ouvre PRÈS d'elle, le monde est en PAUSE ; une silhouette imprime CE corps ; case sans stock : barrée, sans effet", () => {
  const a = makeApp(UNI());
  a.frames(20);
  tapStation(a, 1);
  const bub = a.app.bubble;
  assert.equal(bub.station(), 1, "la bulle de la station 2 est ouverte");
  const box = bub.el.children[0], top = parseFloat(box.style.top), left = parseFloat(box.style.left), L = a.app.getLayout(), cam = a.app.getCamera();
  const anc = { x: L.left + (a.app.getLevel().stations[1].spawn.x / 16 + 12 - cam.x) * cam.zoom * L.cssW / 1280 };
  assert.ok(Math.abs(left + parseFloat(box.style.width) / 2 - anc.x) < 120 || top > 100, `ouverte près de la station dans le monde (gauche ${left}, haut ${top})`);
  assert.deepEqual(bub.cells().map((c) => [c.chassis, c.stock, c.index]), [["ATTRACTOR", 3, 1], ["RUNNER", 3, 0], ["SHIELD", 0, 2]], "par POIDS croissant (PLANEUR, COUREUR, BLINDÉ), avec le stock ; index = place dans le niveau");
  assert.ok(bub.cells()[2].el.className.includes("empty"), "stock nul : case marquée (grisée et barrée)");
  for (const c of bub.cells()) assert.ok(parseFloat(c.el.style.width) >= 48 && parseFloat(c.el.style.height) >= 48, "cases d'au moins 48 dp");
  const t0 = a.app.getState().tick;
  a.frames(30);
  assert.equal(a.app.getState().tick, t0, "monde en pause tant que la bulle est ouverte");
  down(bub.cells()[2].el);
  assert.equal(bub.isOpen(), true, "case vide : rien ne se passe, la bulle reste ouverte");
  down(bub.cells()[0].el);
  assert.equal(bub.isOpen(), false, "une silhouette touchée : la bulle se ferme");
  a.frames(3);
  assert.ok(a.app.getState().tick > t0, "le monde repart");
  assert.equal(a.app.getState().stations[1].print.chassis, "ATTRACTOR", "le corps touché est imprimé");
  assert.equal(a.app.getState().budget.total, 2);
});

/** Positions x des images de robots du chapeau (PLANEUR / COUREUR : images 120×168) dessinées à la dernière image. */
const hatXs = (a) => (a.canvas.ctx.__log.args.drawImage || []).filter(([img]) => img && img.width === 120 && img.height === 168).map((d) => Math.round(d[1] * 100) / 100).sort((x, y) => x - y).join(",");

test("app : le chapeau qui DÉFILE continue pendant que la bulle est ouverte (monde en pause, aucun tick) ; « mouvement réduit » : immobile", () => {
  for (const reduced of [false, true]) {
    const a = makeApp(UNI(), { reduced });
    a.frames(20);
    tapStation(a, 1);
    assert.equal(a.app.bubble.isOpen(), true);
    const t0 = a.app.getState().tick, seen = new Set();
    for (let k = 0; k < 24; k++) { a.canvas.ctx.__reset(); a.frames(10); seen.add(hatXs(a)); }
    assert.equal(a.app.getState().tick, t0, "aucun tick");
    if (reduced) assert.equal(seen.size, 1, "mouvement réduit : pas de défilement");
    else assert.ok(seen.size >= 4, `défilement en cours (${seen.size} positions)`);
  }
});

test("app : bulle : toucher AILLEURS ou Retour/Échap la ferme sans imprimer ; une station à un seul corps possible imprime sans bulle", () => {
  const a = makeApp(UNI());
  a.frames(20);
  tapStation(a, 1);
  const bub = a.app.bubble;
  down(bub.el);                                                    // le fond transparent = « ailleurs »
  assert.equal(bub.isOpen(), false);
  a.frames(5);
  assert.equal(a.app.getState().stations[1].print, null, "rien d'imprimé");
  assert.equal(a.app.getState().budget.total, 3);
  tapStation(a, 1);
  assert.equal(bub.isOpen(), true);
  a.win.dispatchEvent(Object.assign(new Event("keydown"), { code: "Escape" }));
  assert.equal(bub.isOpen(), false, "Échap (même action que le bouton Retour) ferme la bulle");
  assert.equal(a.app.isPauseOpen(), false, "… sans ouvrir le menu de pause");
  a.frames(3);
  assert.equal(a.app.getState().stations[1].print, null);
  // une seule possibilité : plus de bulle, l'impression part
  a.app.getState().budget.per = { SHIELD: 0, ATTRACTOR: 0 };
  tapStation(a, 1);
  assert.equal(bub.isOpen(), false);
  assert.equal(a.app.getState().stations[1].print.chassis, "RUNNER");
});

test("app : barre du haut : la réserve est une BATTERIE de cellules (plus de texte « IMPR. ») ; la toucher l'explique ; absente hors stations", () => {
  const a = makeApp(UNI());
  a.frames(20);
  const bat = a.app.bar.parts.budget;
  assert.equal(bat.tagName, "canvas");
  assert.equal(bat.classList.contains("hidden"), false);
  assert.equal(bat.textContent, "", "aucun texte");
  assert.equal(bat.width > 0 && parseFloat(bat.style.width) <= 56, true);
  a.canvas.ctx.__reset();
  down(bat); a.frames(2);
  assert.ok(seen(a, /Réserve : robots que tu peux encore imprimer/));
  const b = makeApp(raw("mvp-01"));
  b.frames(5);
  assert.equal(b.app.bar.parts.budget.classList.contains("hidden"), true);
});

test("app : la mini-carte est INFORMATIVE dans un niveau à stations : toucher le carré d'une station n'imprime rien et n'ouvre pas de bulle", () => {
  for (const json of [raw("essai-station-04"), UNI()]) {
    const a = makeApp(json);
    a.frames(20);
    const budget = a.app.getState().budget.total;
    for (const i of [0, 1]) tapMini(a, i);
    assert.equal(a.app.bubble.isOpen(), false, "pas de bulle");
    assert.ok(a.app.getState().stations.every((x) => !x.print), "aucune impression");
    assert.equal(a.app.getState().budget.total, budget);
  }
});

test("app : attente (aucun robot vivant) : le joueur fait défiler l'écran vers une station, la caméra RESTE là (pas de retour sur le dernier robot après 3 s), zoom inchangé ; avec un robot vivant, le retour existe toujours", () => {
  const a = makeApp(raw("essai-station-04"));
  a.frames(20);
  const v = a.app.view, cam = () => a.app.getCamera();
  // robot vivant : la vue libre revient d'elle-même (comportement habituel, inchangé)
  v.begin(); v.pan(-200, 0); v.end(); a.frames(2);
  assert.equal(cam().free, true);
  a.frames(Math.ceil(3.5 * 60));
  assert.equal(cam().free, false, "robot vivant : retour automatique après 3 s");
  // attente : plus aucun robot
  a.app.input.press("die"); a.frames(4);
  assert.equal(a.app.getState().phase, "WAITING");
  a.frames(60);
  v.begin(); v.pinch(2, 640, 400); v.end(); a.frames(30);              // le joueur zoome (ici la vue fixe montre tout le niveau : sans loupe, rien à faire défiler)
  const z0 = cam().zoom, x0 = cam().x;
  assert.ok(z0 > 1.2, `loupe (zoom ${z0})`);
  v.begin(); v.pan(300, 0); v.end(); a.frames(2);
  const x1 = cam().x;
  assert.ok(Math.abs(x1 - x0) > 1, `le défilement fonctionne pendant l'attente (${x0.toFixed(1)} → ${x1.toFixed(1)})`);
  a.frames(6 * 60);
  assert.equal(cam().free, true, "toujours en vue libre après 6 s");
  assert.ok(Math.abs(cam().x - x1) < 0.01, `la caméra n'a pas bougé (${x1.toFixed(1)} → ${cam().x.toFixed(1)})`);
  assert.equal(cam().zoom, z0, "zoom jamais modifié");
});

// ===================== COLONNE : ROBOTS VIVANTS SEULEMENT, CASES FIXES (14/12/2026) =====================
test("stationSlots : une case par station, de gauche à droite dans le monde ; seulement les robots VIVANTS ; une case vide reste à sa place", () => {
  const lv = buildLevel(raw("essai-station-04")), s = createGame(lv);
  assert.equal(squadButtonCount(lv), 3);
  assert.deepEqual(stationOrder(lv), [0, 1, 2]);
  assert.deepEqual(stationSlots(s, lv).map((x) => x && [x.chassis, x.controlled, x.weight]), [null, null, ["ATTRACTOR", true, 2]]);
  stepGame(s, lv, INPUT.PRINTER1, []);                               // B imprime un BLINDÉ
  for (let k = 0; k < 40; k++) stepGame(s, lv, 0, []);
  assert.deepEqual(stationSlots(s, lv).map((x) => x && x.chassis), [null, "SHIELD", "ATTRACTOR"], "le BLINDÉ arrive dans la case de B, le PLANEUR ne bouge pas");
  stepGame(s, lv, INPUT.SUICIDE, []);                                // le PLANEUR (contrôlé) meurt
  assert.deepEqual(stationSlots(s, lv).map((x) => x && x.chassis), [null, "SHIELD", null], "sa case se vide, le BLINDÉ reste dans la sienne");
  const rev = { stations: [{ spawn: { x: 300 * 16 } }, { spawn: { x: 40 * 16 } }] };
  assert.deepEqual(stationOrder(rev), [1, 0], "ordre du monde, pas du fichier");
});

test("app : la colonne ne montre QUE les robots vivants (aucun bouton de station, de robot mort ou d'impression) ; cases fixes ; toucher un robot = passer à lui ; plus personne = colonne vide", () => {
  const a = makeApp(raw("essai-station-04"));
  a.frames(20);
  const btns = a.app.bar.buttons.robots;
  const shown = () => btns.map((b) => !b.classList.contains("hidden") && !b.classList.contains("vide"));
  assert.deepEqual(shown().slice(0, 3), [false, false, true], "au départ : le PLANEUR de C seulement");
  assert.ok(btns[0].classList.contains("vide") && btns[1].classList.contains("vide"), "cases vides : invisibles mais à leur place");
  tapStation(a, 1);                                                  // imprimer : toucher la STATION dans le monde
  assert.ok(a.app.getState().stations[1].print, "B imprime");
  assert.deepEqual(shown().slice(0, 3), [false, false, true], "pas de bouton pendant l'impression");
  a.frames(40);
  assert.deepEqual(shown().slice(0, 3), [false, true, true], "le BLINDÉ imprimé apparaît dans la case de B");
  btns[1].dispatchEvent(ev("pointerdown", { pointerId: 2 }));       // toucher le BLINDÉ : on passe à lui
  a.frames(6);
  assert.equal(a.app.getState().robot.chassis, "SHIELD");
  assert.ok(btns[1].classList.contains("sel"));
  btns[0].dispatchEvent(ev("pointerdown", { pointerId: 2 }));       // case vide : rien
  a.frames(3);
  assert.equal(a.app.getState().stations[0].print, null, "une case vide ne lance JAMAIS d'impression");
  a.app.input.press("die"); a.frames(2);
  a.app.input.press("swap"); a.frames(4);
  a.app.input.press("die"); a.frames(4);
  assert.equal(a.app.getState().phase, "WAITING");
  assert.deepEqual(shown().slice(0, 3), [false, false, false], "plus personne : colonne vide");
  assert.ok(a.app.bar.parts.robotsBox.classList.contains("hidden"));
});

test("rendu : mini-carte d'un niveau à stations : un carré par station, plein si son robot vit, barré sans stock ; anneau / disque pour les robots", () => {
  const lv = buildLevel(raw("essai-station-04")), s = createGame(lv), r = createRenderer(mockCtx(), { createCanvas });
  r.draw(s, lv, 0);
  const g = mockCtx(), W = 240, H = 44;
  r.drawMiniMap(g, W, H, s, lv);
  const f = miniFrame(lv, W, H);                                   // même géométrie que le dessin (rapport conservé)
  const at = (i) => { const p = worldToMap(f, lv.stations[i].spawn.x / 16 + 12, lv.stations[i].spawn.y / 16 + 40); return [p.x - 3.5, p.y - 3.5]; };
  const has = (k, [x, y]) => (g.__log.args[k] || []).some((a) => Math.abs(a[0] - x) < 0.01 && Math.abs(a[1] - y) < 0.01 && a[2] === 7);
  assert.ok(has("fillRect", at(2)), "C : son robot vit = carré plein");
  assert.ok(has("strokeRect", at(0)) && !has("fillRect", at(0)), "A : prête = carré creux");
  assert.ok(!texts(g).some((x) => /^[0-9]$/.test(x)), "plus de numéro sur la mini-carte");
  s.budget.total = 0; g.__reset();
  r.drawMiniMap(g, W, H, s, lv);
  const [x0, y0] = at(0);
  assert.ok((g.__log.args.moveTo || []).some((a) => Math.abs(a[0] - x0) < 0.01 && Math.abs(a[1] - (y0 + 7)) < 0.01), "A sans stock : barrée");
});

test("rendu : une impression lancée pendant qu'un robot vit est ANIMÉE dans son portique (avec SON corps) ; état intact", () => {
  const lv = buildLevel(raw("essai-station-04")), s = createGame(lv);
  const ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
  stepGame(s, lv, 0, []);
  const st = lv.stations[1], cx = st.spawn.x / 16 + 12;
  const clips = () => (ctx.__log.args.rect || []).filter((a) => a[0] === cx - 40).length;
  r.draw(s, lv, 0);
  assert.equal(clips(), 0, "rien sans impression");
  s.stations[1].print = { chassis: "SHIELD", endTick: s.tick + 10 };
  const h = hashState(s);
  ctx.__reset(); r.draw(s, lv, 100);
  assert.ok(clips() > 0, "corps construit par bandes dans le portique de B");
  assert.equal(hashState(s), h);
});

test("app : mise en page tactile (Pixel 9a, 640×360) : UNE case par station est réservée (essai-station-02 : 4 stations, 3 corps)", () => {
  for (const [W, H] of [[915, 412], [640, 360]]) {
    const a = makeApp(raw("essai-station-02"), { W, H, search: "?touch=1" });
    a.frames(3);
    const L = a.app.getScreenLayout();
    if (L.robotsInColumn) assert.equal(L.buttons.robots.length, 4, `${W}×${H} : 4 boutons dans la colonne`);
    assert.equal(a.app.bar.getDock().robots === "side" ? a.app.bar.side.robots.filter((b) => !b.classList.contains("hidden")).length : a.app.bar.buttons.robots.filter((b) => !b.classList.contains("hidden")).length, 4, `${W}×${H} : 4 boutons visibles`);
  }
});

test("géométrie : le chapeau ne cache ni le CHEVRON du robot contrôlé ni les « Zzz » d'un robot en veille posés sur la station, quel que soit leur corps", async () => {
  const { chevronGeometry, sleepZ, zEnvelope, pointsBox } = await import("../src/render/marker.js");
  const lv = buildLevel(stationJson({ budget: { total: 2 } })), s = createGame(lv);
  for (const i of [0, 1]) for (const k of KINDS) {
    const d = CHASSIS[k], sp = lv.stations[i].spawn, b = s.robot;
    Object.assign(b, { chassis: k, w: d.w, h: d.h, x: sp.x + (ROBOT_W - d.w) / 2, y: sp.y + ROBOT_H - d.h, vx: 0, vy: 0, onGround: true });
    const hat = stationGeometry(lv, i, stationView(s, lv, i)).hat;
    const chev = pointsBox(chevronGeometry(s, b, 1, lv).tri), zs = sleepZ(s, b, 1, lv);
    assert.ok(!ov(chev, hat), `chevron du ${k} / chapeau ${i + 1}`);
    for (const c of stationGeometry(lv, i, stationView(s, lv, i)).pile) assert.ok(!ov(chev, c), `chevron du ${k} / pile ${i + 1}`);
    if (zs) assert.ok(!ov(zEnvelope(zs, 1), hat), `Zzz du ${k} / chapeau ${i + 1}`);
  }
});

// ===================== CLAVIER, AIDE, DÉCOR (15/12/2026) =====================
test("clavier : F G H J = stations de GAUCHE À DROITE, K L ; ' = corps par POIDS CROISSANT (ordre du chapeau et de la bulle) -> numéros du moteur", () => {
  const lv = buildLevel(raw("essai-station-05"));                      // A : SHIELD, RUNNER, VACUUM, ATTRACTOR (fichier)
  const P = [INPUT.PRINTER0, INPUT.PRINTER1, INPUT.PRINTER2, INPUT.PRINTER3], S = [INPUT.SELECT0, INPUT.SELECT1, INPUT.SELECT2, INPUT.SELECT3];
  const want = [2, 3, 1, 0];                                          // ASPIRATEUR, PLANEUR, COUREUR, BLINDÉ -> place dans le fichier
  for (let k = 0; k < 4; k++) assert.equal(stationKeyMask(P[0] | S[k], lv), P[0] | S[want[k]], `F + touche ${k + 1}`);
  assert.equal(stationKeyMask(INPUT.LEFT | INPUT.JUMP, lv), INPUT.LEFT | INPUT.JUMP, "les autres touches passent");
  assert.equal(stationKeyMask(S[0], lv), S[0], "touche de corps sans station : inchangée");
  const rev = { stations: [{ spawn: { x: 300 * 16 }, bodies: ["RUNNER"] }, { spawn: { x: 40 * 16 }, bodies: ["SHIELD", "VACUUM"] }] };
  assert.equal(stationKeyMask(P[0] | S[0], rev), P[1] | S[1], "F = la station la plus à GAUCHE (2e du fichier) ; K = ASPIRATEUR (2e de sa liste)");
  assert.equal(stationKeyMask(P[1], rev), P[0]);
  const plain = buildLevel(raw("mvp-01"));
  assert.equal(stationKeyMask(P[1] | S[2], plain), P[1] | S[2], "hors stations : inchangé");
});

test("app : clavier dans Vitrine : la station A (4 corps) imprime le corps choisi PAR POIDS ; un toucher dans la bulle n'est PAS renuméroté une 2e fois", () => {
  const a = makeApp(raw("essai-station-05"));
  a.frames(20);
  a.app.input.press("die"); a.frames(4);                            // le COUREUR de A meurt : attente
  assert.equal(a.app.getState().phase, "WAITING");
  const k = (type, code) => a.win.dispatchEvent(Object.assign(new Event(type), { code }));
  k("keydown", "KeyF"); k("keydown", "KeyL"); a.frames(2); k("keyup", "KeyF"); k("keyup", "KeyL"); a.frames(2);
  assert.equal(a.app.getState().stations[0].print.chassis, "ATTRACTOR", "F + L = 2e plus léger : PLANEUR");
  const b = makeApp(raw("essai-station-05"));
  b.frames(20); b.app.input.press("die"); b.frames(4);
  tapStation(b, 0);
  assert.deepEqual(b.app.bubble.cells().map((c) => c.chassis), ["VACUUM", "ATTRACTOR", "RUNNER", "SHIELD"]);
  b.app.bubble.cells()[3].el.dispatchEvent(ev("pointerdown", { pointerId: 7 })); b.frames(3);
  assert.equal(b.app.getState().stations[0].print.chassis, "SHIELD", "la case BLINDÉ imprime le BLINDÉ");
});

test("aide du clavier : adaptée au type de niveau (stations / plusieurs imprimantes / plusieurs robots / simple) ; posée sur #hint au chargement", () => {
  const st = keyHint(buildLevel(raw("essai-station-05"))), pr = keyHint(buildLevel(raw("demo-01"))), sq = keyHint(buildLevel(raw("essai-duo-01"))), one = keyHint(buildLevel(raw("mvp-01")));
  assert.ok(/toucher une station = imprimer/.test(st) && /de gauche à droite/.test(st) && /plus léger au plus lourd/.test(st) && !/imprimante/.test(st) && !/changer de corps/.test(st));
  assert.ok(/imprimante/.test(pr) && !/station/.test(pr));
  assert.ok(/changer de robot/.test(sq) && !/station|imprimante/.test(sq));
  assert.ok(/changer de corps/.test(one) && !/station|imprimante|changer de robot/.test(one));
  const hint = new FakeEl("div"), canvas = new FakeEl("canvas"); canvas.ctx = mockCtx();
  const els = { game: canvas, controls: new FakeEl("div"), hint };
  const doc = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => els[id], createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; }, body: new FakeEl("body") });
  const win = Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, document: doc, location: { search: "" }, navigator: { maxTouchPoints: 0 }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px" }), requestAnimationFrame: () => 1, cancelAnimationFrame() {}, performance: { now: () => 0 } });
  createApp({ window: win, document: doc }, { lv: raw("essai-station-05") }).start();
  assert.equal(hint.textContent, st);
});

test("décor : dans CHAQUE niveau à stations, ni la dalle, ni la porte, ni le chapeau, ni la pile ne touchent un mur ou un plafond", (t) => {
  const ids = fs.readdirSync(new URL("../levels/", import.meta.url)).filter((f) => f.endsWith(".json") && f !== "campaign.json").map((f) => f.slice(0, -5));
  let n = 0;
  for (const id of ids) {
    const json = raw(id);
    if (!json.stations) continue;
    const lv = buildLevel(json), s = createGame(lv);
    const walls = lv.terrain.map((r) => ({ x: r.x / 16, y: r.y / 16, w: r.w / 16, h: r.h / 16 }));
    lv.stations.forEach((_, i) => {
      const g = stationGeometry(lv, i, stationView(s, lv, i));
      // dalle (posée SUR le sol : seulement sa ligne du haut ; station au plafond, 19/12/2026 : sa ligne du bas, sous le plafond)
      const slab = g.flipped ? { x: g.cx - 28, y: g.cy, w: 56, h: 1 } : { x: g.cx - 28, y: g.cy - 1, w: 56, h: 1 };
      const parts = [["dalle", slab], ["porte", g.portal], ["chapeau", g.hat], ...g.pile.map((c, k) => ["pile " + k, c])];
      for (const [what, box] of parts) for (const w of walls) assert.ok(!ov(box, w), `${id} station ${i + 1} : ${what} touche le décor`);
      const left = Math.min(...walls.filter((w) => w.x + w.w <= g.cx && w.y < g.cy && w.y + w.h > g.cy - 56).map((w) => g.cx - 28 - (w.x + w.w)));
      if (Number.isFinite(left)) t.diagnostic(`${id} station ${i + 1} : ${left.toFixed(0)} px entre la dalle et le mur de gauche`);
      n++;
    });
  }
  assert.ok(n >= 14, `${n} stations`);
});

// ===================== ÉTATS DES STATIONS PAR LA FORME (15/12/2026) =====================
test("états : PRÊTE / OCCUPÉE / SANS STOCK / VERROUILLÉE / IMPRESSION ; chacun a une FORME à lui (volet, grisée, cadenas, barre) ; PRÊTE = porte éclairée, cadre le plus épais", () => {
  const lv = buildLevel(stationJson({ checkpoints: [{ id: "K", rect: { x: 600, y: 500, w: 20, h: 140 }, spawn: { x: 600, y: 600 } }],
    stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 150, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }, { id: "C", x: 260, y: 600, bodies: ["SHIELD"], unlock: "K" }],
    budget: { total: 3, per: { ATTRACTOR: 1 } } }));
  const s = createGame(lv), st = (i) => stationState(stationView(s, lv, i));
  assert.deepEqual([0, 1, 2].map(st), ["busy", "ready", "locked"]);
  stepGame(s, lv, INPUT.PRINTER1 | INPUT.SELECT0, []);
  assert.equal(st(1), "printing");
  for (let k = 0; k < REPRINT_TICKS + 2; k++) stepGame(s, lv, 0, []);
  assert.equal(st(1), "busy", "son robot vit : occupée");
  s.budget.total = 0;
  stepGame(s, lv, INPUT.SWAP, []); stepGame(s, lv, 0, []);          // on passe au robot de B
  assert.equal(s.stations[1].robot, s.robot.id);
  stepGame(s, lv, INPUT.SUICIDE, []);
  assert.equal(st(1), "empty", "libre mais plus rien à imprimer");
  // aspects : formes distinctes
  const L = STATION_LOOK;
  assert.ok(Object.values(L).every((l) => !("dash" in l)), "plus aucun pointillé (15/12/2026)");
  assert.ok(L.ready.width > Math.max(L.busy.width, L.empty.width, L.locked.width, L.printing.width), "PRÊTE : le bord le plus épais (éclairé)");
  assert.ok(L.ready.glow && !L.busy.glow && !L.empty.glow && !L.locked.glow, "PRÊTE : porte lumineuse");
  assert.ok(L.busy.hatAlpha < 1 && L.ready.hatAlpha === 1, "OCCUPÉE : chapeau estompé");
  const lum = (c) => { const n = parseInt(c.slice(1), 16); return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };
  for (const k of ["busy", "empty", "locked"]) assert.ok(lum(L.ready.color) > lum(L[k].color) * 1.4, `PRÊTE ressort (cadre plus clair que ${k})`);
  // dessin : chaque forme n'apparaît QUE dans son état
  const shapes = (state, i) => {
    const ctx = mockCtx(), drawn = [];
    drawStationExtras(ctx, state, lv, i, 0, (_c, ch, x, f, k, col, a) => drawn.push([col, a]));
    const g = stationGeometry(lv, i, stationView(state, lv, i)), sh = shutterGeometry(g), pb = progressGeometry(g);
    const fr = ctx.__log.args.fillRect || [];
    return { shutter: fr.some(([x, y, w]) => x === sh.x && y === sh.y && w === sh.w), bar: fr.some(([x, y, w]) => x === pb.x && y === pb.y && w === pb.w),
      lock: fr.some(([x, y, w, h]) => w === 26 && h === 20 && Math.abs(x + w / 2 - g.cx) < 1)   /* corps du cadenas ×1,5 avec son liseré */, alpha: drawn.map((d) => d[1]) };
  };
  const t = createGame(lv);
  let z = shapes(t, 0); assert.ok(z.shutter && !z.bar && !z.lock && z.alpha.every((a) => a === STATION_LOOK.busy.hatAlpha), "OCCUPÉE : volet, chapeau estompé");
  z = shapes(t, 1); assert.ok(!z.shutter && !z.bar && !z.lock && z.alpha.every((a) => a === 1), "PRÊTE : porte ouverte, chapeau en couleur");
  z = shapes(t, 2); assert.ok(!z.shutter && !z.bar && z.lock, "VERROUILLÉE : cadenas");
  stepGame(t, lv, INPUT.PRINTER1 | INPUT.SELECT0, []);
  for (let k = 0; k < 10; k++) stepGame(t, lv, 0, []);
  z = shapes(t, 1); assert.ok(z.bar && !z.shutter, "IMPRESSION : barre de progression");
  assert.ok(Math.abs(printProgress(t, 1) - 10 / REPRINT_TICKS) < 1e-9, "barre = avancement de l'impression");
  // géométrie : volet dans la porte, au-dessus de l'anneau ; barre sous le chapeau et au-dessus du plus grand robot imprimé
  const g = stationGeometry(lv, 1, stationView(t, lv, 1)), sh = shutterGeometry(g), pb = progressGeometry(g);
  assert.ok(sh.x >= g.portal.x && sh.x + sh.w <= g.portal.x + g.portal.w && sh.y + sh.h <= g.cy - 5 && sh.slats.length >= 6);
  assert.ok(pb.y >= g.hat.y + g.hat.h && pb.y + pb.h <= g.cy - 48 && !ov(pb, g.hat), "barre : sous le chapeau, au-dessus de la tête d'un BLINDÉ");
});

test("rendu : SANS STOCK n'a PLUS de cadre en pointillé (le renderer) ; PRÊTE = porte éclairée ; l'attente ne fait respirer que les stations PRÊTES", () => {
  const lv = buildLevel(stationJson({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 150, y: 600, bodies: ["ATTRACTOR"] }], budget: { total: 1, per: { ATTRACTOR: 0 } } }));
  const s = createGame(lv), ctx = mockCtx(), r = createRenderer(ctx, { createCanvas });
  assert.equal(stationState(stationView(s, lv, 1)), "empty");
  r.draw(s, lv, 0);
  assert.ok(!(ctx.__log.args.setLineDash || []).some(([d]) => d && d[0] === 5 && d[1] === 4), "B sans stock : plus de pointillé");
  const fills = (ctx.__log.args.fillRect || []).filter(([x, y, w, h]) => w === 50 && h === 56);
  assert.equal(fills.length, 2, "deux portes");
});

test("bulle : AUCUN chiffre ; corps épuisé = case grisée et barrée ; corps dont le plafond est PLUS BAS que la réserve = petites cellules (pleines / en contour) ; sinon rien", () => {
  const lv = stationJson({ stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 300, y: 600, bodies: ["RUNNER", "ATTRACTOR", "SHIELD", "VACUUM"] }], budget: { total: 4, per: { SHIELD: 0, ATTRACTOR: 2, VACUUM: 6 } } });
  const a = makeApp(lv);
  a.frames(20);
  tapStation(a, 1);
  const bub = a.app.bubble, by = Object.fromEntries(bub.cells().map((c) => [c.chassis, c]));
  assert.equal(by.SHIELD.el.className.includes("empty"), true, "BLINDÉ épuisé : case grisée et barrée");
  assert.equal(by.ATTRACTOR.cells, 2, "PLANEUR plafonné à 2 sous une réserve de 4 : 2 cellules");
  assert.equal(by.RUNNER.cells, 0, "COUREUR sans plafond : rien");
  assert.equal(by.VACUUM.cells, 0, "ASPIRATEUR plafonné à 6 mais réserve de 4 : son stock EST la réserve, rien");
  const txt = (el) => [el.textContent, ...el.children.map((c) => c.textContent || "")].join("");
  for (const c of bub.cells()) assert.ok(!/[0-9×]/.test(txt(c.el)), `${c.chassis} : aucun chiffre`);
  const pc = by.ATTRACTOR.el.children.find((c) => c.className === "bubble-cells");
  assert.ok(pc && parseFloat(pc.style.width) === 2 * 6 + 2 && parseFloat(pc.style.height) === 8, "cellules 6×8 dp");
  // après une impression de PLANEUR : 1 pleine sur 2
  down(by.ATTRACTOR.el); a.frames(3);
  assert.equal(a.app.getState().budget.per.ATTRACTOR, 1);
  const v = stationView(a.app.getState(), a.app.getLevel(), 1).bodies.find((b) => b.chassis === "ATTRACTOR");
  assert.equal(v.limited, true);
  a.app.getState().budget.total = 1;
  assert.equal(stationView(a.app.getState(), a.app.getLevel(), 1).bodies.find((b) => b.chassis === "ATTRACTOR").limited, false, "réserve tombée au niveau du plafond : plus de cellules (redondant)");
});

test("bulle : les cellules d'un corps plafonné montrent ce qui RESTE (pleines) et ce qui est consommé (contour)", () => {
  const doc = { createElement: (t) => { const e = new FakeEl(t); if (t === "canvas") e.ctx = mockCtx(); return e; } };
  const b = createStationBubble(doc, new FakeEl("div"), { onPick() {}, paintIcon() {} });
  b.open(1, [{ chassis: "ATTRACTOR", stock: 1, cap: 3, limited: true, index: 0 }, { chassis: "RUNNER", stock: 4, cap: null, limited: false, index: 1 }], { x: 300, top: 300, bottom: 360 }, { left: 0, top: 64, right: 915, bottom: 412 }, 2);
  const [pl, co] = b.cells(), pc = pl.el.children.find((c) => c.className === "bubble-cells");
  assert.equal(pl.cells, 3);
  assert.equal((pc.ctx.__log.args.fillRect || []).length, 1, "1 pleine (reste 1)");
  assert.equal((pc.ctx.__log.args.strokeRect || []).length, 2, "2 en contour (consommées)");
  assert.equal(co.cells, 0); assert.ok(!co.el.children.some((c) => c.className === "bubble-cells"), "sans plafond : rien");
});

// ===================== RÉGRESSION : boutons de corps après un niveau à stations =====================
// Bug du 15/12/2026 (finale-01) : la classe « vide » (case de station sans robot : invisible, intouchable) restait posée sur
// les boutons de corps en passant d'un niveau à stations à un niveau ordinaire, sans relancer l'application : plus aucun choix
// du corps au toucher. Vérifié sur les CLASSES (le faux DOM laisse passer un toucher même avec pointer-events: none).
const CHOICE_LEVELS = ["retour-01", "trio-01", "party-01", "equilibre-01", "chaine-04", "finale-01"];
for (const [view, opts] of [["barre", {}], ["colonne de gauche", { W: 915, H: 412, touch: 5 }]]) {
  test(`app (${view}) : après un niveau à stations, les boutons de corps des niveaux ordinaires sont visibles, touchables, et le 2e corps touché est réimprimé`, () => {
    for (const id of CHOICE_LEVELS) {
      const a = makeApp(null, { ...opts, ids: ["essai-station-04", id] });
      a.frames(30);
      const btns = () => (a.app.bar.getDock().robots === "side" ? a.app.bar.side.robots : a.app.bar.buttons.robots);
      assert.ok(btns().some((b) => b.classList.contains("vide")), `${id} : le niveau à stations a bien posé « vide » (sinon le test ne prouve rien)`);
      a.app.playLevel(1); a.frames(20);
      const lv = a.app.getLevel();
      assert.equal(lv.id, id);
      assert.equal(a.app.bar.getDock().robots, view === "barre" ? "bar" : "side", `${id} : boutons rangés dans la ${view}`);
      for (const [where, list] of [["barre", a.app.bar.buttons.robots], ["colonne", a.app.bar.side.robots]]) {
        list.forEach((b, i) => assert.ok(!b.classList.contains("vide"), `${id} : ${where}, bouton ${i + 1} sans « vide »`));
      }
      btns().forEach((b, i) => assert.equal(b.classList.contains("hidden"), i >= lv.roster.length, `${id} : bouton ${i + 1} ${i < lv.roster.length ? "affiché" : "masqué"}`));
      btns()[1].dispatchEvent(ev("pointerdown", { pointerId: 5 })); a.frames(3);
      assert.equal(a.app.getState().nextChassis, lv.roster[1], `${id} : le 2e bouton choisit ${lv.roster[1]}`);
      const deaths = a.app.getState().deaths;
      a.win.dispatchEvent(ev("keydown", { code: "KeyX" })); a.frames(3); a.win.dispatchEvent(ev("keyup", { code: "KeyX" }));
      let printed = null;
      for (let k = 0; k < REPRINT_TICKS + 30 && !printed; k++) { a.frames(1); const s = a.app.getState(); if (s.robot && s.deaths > deaths) printed = s.robot.chassis; }
      assert.equal(printed, lv.roster[1], `${id} : le corps réimprimé après la mort est celui du 2e bouton`);
    }
  });
}

// ===================== SÉLECTION DIRECTE D'UN ROBOT (bouton de la barre ou de la colonne) =====================
// Bug du 15/12/2026 : toucher le 3e robot de 4 faisait passer la main par chaque robot intermédiaire (appuis SWAP successifs :
// chevron, yeux, caméra qui clignotent, touches tenues transmises). Désormais : SWAP + SELECT_k dans le même tick, un seul changement.
for (const [view, opts] of [["barre", {}], ["colonne de gauche", { W: 915, H: 412, touch: 5 }]]) {
  for (const id of ["essai-duo-02", "essai-station-02"]) {
    test(`app (${view}, ${id}) : toucher le 3e robot de 4 le prend directement, un seul changement, caméra lancée une fois, touches tenues sur lui seul`, () => {
      const a = makeApp(null, { ...opts, ids: [id] });
      a.frames(30);
      const btns = a.app.bar.getDock().robots === "side" ? a.app.bar.side.robots : a.app.bar.buttons.robots;
      assert.equal(a.app.bar.getDock().robots, view === "barre" ? "bar" : "side");
      const st = a.app.getState(), lv = a.app.getLevel();
      const list = lv.stations ? stationSlots(st, lv) : squadRoster(st);
      assert.equal(list.filter(Boolean).length, 4, "4 robots vivants");
      const first = st.robot.id, target = list[2].id;
      assert.notEqual(first, target);
      const others = list.filter((r) => r && r.id !== target).map((r) => r.id);
      const x0 = Object.fromEntries(list.map((r) => [r.id, [st.robot, ...st.others].find((b) => b.id === r.id).x]));
      const seen = [], log = [];
      const play = a.app.audio.play;
      a.app.audio.play = (ev) => { log.push(...ev); return play.call(a.app.audio, ev); };
      a.win.dispatchEvent(ev("keydown", { code: "ArrowRight" }));          // DROITE tenue pendant le changement
      btns[2].dispatchEvent(ev("pointerdown", { pointerId: 5 }));
      let glided = false;
      for (let k = 0; k < 8; k++) { a.frames(1); seen.push(a.app.getState().robot.id); if (k === 0) glided = a.app.getCamera().glide; }
      a.win.dispatchEvent(ev("keyup", { code: "ArrowRight" }));
      const sw = log.filter((e) => e.type === "robotSwitched");
      assert.deepEqual(sw.map((e) => [e.from, e.to]), [[first, target]], "un seul changement, directement vers le 3e robot");
      assert.ok(seen.every((r) => r === target), `aucun état intermédiaire observable (${seen.join(",")})`);
      assert.ok(glided, "la caméra glisse vers le robot visé");
      const s2 = a.app.getState(), now = Object.fromEntries([s2.robot, ...s2.others].map((b) => [b.id, b.x]));
      assert.ok(now[target] > x0[target], "le robot visé reçoit DROITE");
      for (const o of others) if (o === first || list.findIndex((r) => r && r.id === o) < 2) assert.equal(now[o], x0[o], `robot ${o} (ancien chemin) immobile`);
      assert.equal(log.filter((e) => e.type === "chassisSelected" || e.type === "printStarted").length, 0);
      // toucher le robot déjà contrôlé : rien
      log.length = 0;
      btns[2].dispatchEvent(ev("pointerdown", { pointerId: 6 })); a.frames(4);
      assert.equal(log.filter((e) => e.type === "robotSwitched").length, 0);
      a.app.audio.play = play;
    });
  }
}

// ===================== RÉSERVE À ZÉRO : TOUTES LES STATIONS GRISÉES DE LA MÊME FAÇON (15/12/2026) =====================
test("états : réserve globale à zéro = toutes les stations SANS STOCK, y compris celle où vit un robot (ni volet, ni chapeau estompé) ; corps épuisé avec réserve = grisée aussi ; IMPRESSION et VERROUILLÉE inchangées", () => {
  const lv = buildLevel(stationJson({ checkpoints: [{ id: "K", rect: { x: 600, y: 500, w: 20, h: 140 }, spawn: { x: 600, y: 600 } }],
    stations: [{ id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 150, y: 600, bodies: ["RUNNER", "ATTRACTOR"] }, { id: "C", x: 260, y: 600, bodies: ["SHIELD"], unlock: "K" }],
    budget: { total: 2, per: { RUNNER: 1 } } }));
  const s = createGame(lv), st = (i) => stationState(stationView(s, lv, i));
  const draw = (i) => {
    const ctx = mockCtx(), drawn = [];
    drawStationExtras(ctx, s, lv, i, 0, (_c, ch, x, f, k, col, a) => drawn.push([col, a]));
    const g = stationGeometry(lv, i, stationView(s, lv, i)), sh = shutterGeometry(g);
    const fr = ctx.__log.args.fillRect || [];
    return { shutter: fr.some(([x, y, w]) => x === sh.x && y === sh.y && w === sh.w), hat: drawn.map((d) => d.join(":")).join(","), cellsFull: fr.filter(([x, y, w, h]) => w === ST.cellW && h === ST.cellH).length };
  };
  assert.deepEqual([0, 1, 2].map(st), ["busy", "ready", "locked"], "réserve 2 : A occupée (son robot vit, il reste de quoi imprimer)");
  assert.ok(draw(0).shutter, "A occupée : volet");
  assert.ok(draw(1).cellsFull > 0, "témoin : B prête a des cellules pleines");
  // corps épuisé alors que la réserve n'est pas vide : A (dédiée COUREUR, plafond 1) a imprimé son seul COUREUR
  s.budget.per.RUNNER = 0;
  assert.ok(s.budget.total > 0);
  assert.equal(st(0), "empty", "A : robot vivant, mais plus de COUREUR à imprimer : grisée, pas occupée");
  assert.ok(!draw(0).shutter, "pas de volet");
  s.budget.per.RUNNER = 1;
  // réserve globale à zéro
  s.budget.total = 0;
  assert.deepEqual([0, 1, 2].map(st), ["empty", "empty", "locked"], "réserve 0 : A (robot vivant) et B (libre) grisées ; C garde son cadenas");
  const a = draw(0), b = draw(1);
  assert.ok(!a.shutter && !b.shutter, "aucun volet");
  assert.ok(a.hat.length && a.hat.split(",").every((h) => h === "dim:0.6"), "A : chapeau gris (" + a.hat + ")");
  assert.ok(b.hat.split(",").every((h) => h === "dim:0.6"), "B : chapeau gris");
  assert.equal(STATION_LOOK[st(0)], STATION_LOOK[st(1)], "même aspect de portique pour A et B");
  assert.deepEqual([0, 1].map((i) => stationView(s, lv, i).stock), [0, 0], "piles vides");
  assert.deepEqual([draw(0).cellsFull, draw(1).cellsFull], [0, 0], "aucune cellule pleine dessinée");
  // IMPRESSION reste IMPRESSION, même réserve à zéro (la dernière impression)
  s.budget.total = 2; s.budget.per.RUNNER = 1;
  stepGame(s, lv, INPUT.PRINTER1 | INPUT.SELECT1, []);
  assert.equal(st(1), "printing");
  s.budget.total = 0;
  assert.equal(st(1), "printing", "IMPRESSION inchangée");
});
