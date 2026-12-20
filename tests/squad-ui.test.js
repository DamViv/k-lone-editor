// INTERFACE DES NIVEAUX À PLUSIEURS ROBOTS (côté plateforme et rendu ; le moteur n'est pas touché) :
// boutons des robots vivants (squadui.js, topbar.js), marqueur du robot contrôlé (render/marker.js), mini-carte, caméra.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { CHASSIS } from "../src/core/chassis.js";
import { hashState } from "../src/core/state.js";
import { squadRoster, squadButtonCount, SQUAD_BUTTONS } from "../src/platform/squadui.js";
import { createTopBar, BAR_H } from "../src/platform/topbar.js";
import { computeScreenLayout } from "../src/platform/scale.js";
import { chevronGeometry, sleepZ, zEnvelope, zAnim, pointsBox, weightPlate, bodyRect, MARK } from "../src/render/marker.js";
import { createRenderer } from "../src/render/renderer.js";
import { createCamera, updateCamera, setCameraView, glideToTarget, SWITCH_GLIDE_S } from "../src/render/camera.js";
import { SCREENS } from "./screen-layout.test.js";

const raw = (n) => JSON.parse(fs.readFileSync(new URL(`../levels/${n}.json`, import.meta.url), "utf8"));
const load = (n) => buildLevel(raw(n));
const SUB = 16;

// ===================== boutons : liste des robots, changement de robot =====================
test("squadui : un bouton par robot VIVANT (au plus 4), ordre stable (imprimé puis -1, -2…), le contrôlé est marqué ; rien sans squad", () => {
  const level = load("essai-duo-02"), s = createGame(level);
  assert.deepEqual(squadRoster(s).map((r) => [r.id, r.chassis, r.weight, r.controlled]), [[1, "SHIELD", 4, true], [-1, "ATTRACTOR", 2, false], [-2, "RUNNER", 3, false], [-3, "RUNNER", 3, false]]);
  stepGame(s, level, INPUT.SWAP, []); stepGame(s, level, 0, []);
  assert.deepEqual(squadRoster(s).map((r) => r.id), [1, -1, -2, -3], "l'ordre ne suit pas la file interne du moteur");
  assert.deepEqual(squadRoster(s).map((r) => r.controlled), [false, true, false, false]);
  s.others = s.others.filter((o) => o.id !== -2);                   // un robot mort n'a plus de bouton
  assert.deepEqual(squadRoster(s).map((r) => r.id), [1, -1, -3]);
  assert.deepEqual(squadRoster(createGame(load("relais-01"))), [], "niveau sans squad : aucun bouton d'équipe");
  assert.equal(squadButtonCount(load("essai-duo-01")), 2);
  assert.equal(squadButtonCount(load("essai-duo-02")), 4);
  assert.equal(squadButtonCount(load("relais-01")), 0);
  assert.equal(squadButtonCount({ squad: new Array(7).fill({}) }), SQUAD_BUTTONS, "au plus 4 boutons");
});

// (switchStep supprimé le 15/12/2026 : un bouton de robot prend désormais CE robot en un seul tick, voir tests/robot-pick.test.js
// et les tests d'application de tests/stations-ui.test.js)

// ===================== barre / colonne de gauche =====================
class El extends EventTarget {
  constructor(tag = "div") { super(); this.tagName = tag; this.children = []; this.style = {}; this.className = ""; this.textContent = ""; this.attrs = {}; this.width = 0; this.height = 0; this._ctx = null;
    const self = this; this.classList = { _s() { return new Set(String(self.className).split(/\s+/).filter(Boolean)); }, contains(c) { return this._s().has(c); }, toggle(c, f) { const s = this._s(); const on = f === undefined ? !s.has(c) : f; on ? s.add(c) : s.delete(c); self.className = [...s].join(" "); } }; }
  appendChild(c) { this.children.push(c); return c; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getContext() { return (this._ctx ||= ctx2d()); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
}
function ctx2d() {
  const calls = {};
  return new Proxy({}, { get(o, k) { if (k === "__calls") return calls; if (k in o) return o[k]; if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} }); return () => { calls[k] = (calls[k] || 0) + 1; }; }, set(o, k, v) { o[k] = v; return true; } });
}
const hidden = (el) => el.classList.contains("hidden");
function makeBar(level, state, side = false) {
  const log = { paint: [], select: [] };
  const api = { paintIcon: (g, ch, px, dead) => log.paint.push([ch, dead]), drawMiniMap() {}, minimapHit: () => -1, getLevel: () => level, getState: () => state, onMenu() {}, onSelect: (i) => log.select.push(i), onPrinter() {}, onZoom() {}, onRecenter() {} };
  const bar = createTopBar({ createElement: (t) => new El(t) }, new El("body"), api, { sideParent: side ? new El("div") : null });
  return { bar, log };
}
const weightCanvas = (b) => b.children.find((c) => String(c.className).includes("tb-weight"));

test("barre (robots multiples) : les boutons montrent les robots vivants, le contrôlé surligné, le POIDS en carrés ; pas de compteur ×n ni de file ; un toucher renvoie l'index", () => {
  const level = load("essai-duo-02"), s = createGame(level), { bar, log } = makeBar(level, s);
  bar.update(s, level, 2);
  const btns = bar.buttons.robots;
  assert.deepEqual(btns.map(hidden), [false, false, false, false]);
  assert.deepEqual(btns.map((b) => b.classList.contains("sel")), [true, false, false, false]);
  assert.deepEqual(log.paint.map((p) => p[0]), ["SHIELD", "ATTRACTOR", "RUNNER", "RUNNER"]);
  assert.ok(bar.parts.counts.every(hidden), "pas de compteur ×n");
  assert.equal(hidden(bar.parts.queueBox), true);
  const w = btns.map(weightCanvas);
  assert.ok(w.every((c) => c && !hidden(c)), "un indicateur de poids par bouton");
  assert.deepEqual(w.map((c) => c.__calls_fill || c.getContext().__calls.fillRect), [5, 3, 4, 4], "plaque + 1 carré par unité de poids (4, 2, 3, 3)");
  // 4 carrés de 5 px + 3 écarts + marges : la plaque tient dans un bouton de 56 px (barre et colonne), sous l'icône.
  assert.ok(parseFloat(w[0].style.width) <= 32 && parseFloat(w[0].style.height) <= 9, `plaque ${w[0].style.width} x ${w[0].style.height}`);
  stepGame(s, level, INPUT.SWAP, []); stepGame(s, level, 0, []);
  const n = log.paint.length;
  bar.update(s, level, 2);
  assert.deepEqual(btns.map((b) => b.classList.contains("sel")), [false, true, false, false], "le surlignage suit le robot contrôlé");
  assert.equal(log.paint.length, n, "aucune icône redessinée (l'ordre ne change pas)");
  s.others = s.others.filter((o) => o.id !== -3);
  bar.update(s, level, 2);
  assert.deepEqual(btns.map(hidden), [false, false, false, true], "robot mort : bouton caché");
  btns[2].dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 1 }));
  assert.deepEqual(log.select, [2]);
  // Retour à un niveau SANS squad : les indicateurs de poids disparaissent, la barre habituelle revient.
  const lv2 = load("trio-01"), s2 = createGame(lv2);
  bar.update(s2, lv2, 2);
  assert.ok(btns.map(weightCanvas).every(hidden), "pas de poids hors robots multiples");
});

test("colonne de gauche (robots multiples) : la règle de repli est conservée (2 à 4 boutons, toute la matrice de formats) ; le Pixel 9a garde les 4 robots dans la colonne", () => {
  for (const id of ["essai-duo-01", "essai-duo-02"]) {
    const robots = squadButtonCount(load(id));
    let inCol = 0;
    for (const [, w, h] of SCREENS) {
      const lay = computeScreenLayout(w, h, { top: 0, right: 0, bottom: 0, left: 0 }, { barH: BAR_H, controls: true, robots });
      assert.equal(lay.buttons.robots.length, lay.robotsInColumn ? robots : 0);
      if (lay.robotsInColumn) inCol++;
    }
    assert.ok(inCol > 0, id);
  }
  assert.equal(computeScreenLayout(915, 412, { top: 0, right: 0, bottom: 0, left: 0 }, { barH: BAR_H, controls: true, robots: 4 }).robotsInColumn, true);
});

// ===================== marqueur du robot contrôlé : piles de 3 =====================
/** Pile CENTRÉE de 3 corps (bas en premier) à x = `at` px ; le 4e robot est posé loin ; `active` = index du contrôlé dans la pile. */
function stack(chassis, active, at = 400) {
  const level = load("essai-duo-02"), s = createGame(level), all = [s.robot, ...s.others];
  all.forEach((b, i) => { const c = chassis[i] || "RUNNER", d = CHASSIS[c]; b.chassis = c; b.w = d.w; b.h = d.h; });
  let y = 600 * SUB;
  for (let i = 0; i < 3; i++) { const b = all[i]; b.x = at * SUB - b.w / 2; b.y = y - b.h; y = b.y; }
  all[3].x = 100 * SUB; all[3].y = 600 * SUB - all[3].h;
  s.robot = all[active]; s.others = all.filter((b) => b !== s.robot);
  return { s, all, level };
}
const ov = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const grow = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
const KINDS = ["RUNNER", "SHIELD", "VACUUM", "ATTRACTOR"];
/** Ce qu'un repère ne doit jamais toucher : carrés et plaques de poids de TOUS les robots, corps des AUTRES robots. */
function assertClear(box, all, self, tag) {
  for (const r of all) {
    const wp = weightPlate(r);
    for (const d of wp.dots.concat([wp.plate])) assert.ok(!ov(box, d), `${tag} : sur les poids de ${r.chassis} ${r.id}`);
    if (r !== self) assert.ok(!ov(box, bodyRect(r)), `${tag} : sur le corps de ${r.chassis} ${r.id}`);
  }
}

test("repères : sur TOUTES les piles de 3 (64 combinaisons de corps × contrôlé en bas, au milieu, en haut), ni le chevron ni les « Zzz » ne cachent un carré de poids ou un autre robot ; « Zzz » seulement tête libre ; chevron du côté libre", () => {
  let n = 0, zs = 0;
  for (const a of KINDS) for (const b of KINDS) for (const c of KINDS) for (let act = 0; act < 3; act++) {
    const { s, all, level } = stack([a, b, c], act), tag = `${a}/${b}/${c} contrôlé ${act}`;
    const m = chevronGeometry(s, s.robot, 1, level);
    assert.equal(m.where, act === 2 ? "top" : "right", `${tag} : ▼ si tête libre, sinon sur le flanc (droite libre ici)`);
    assertClear(grow(pointsBox(m.tri), 1.5), all, s.robot, `${tag} chevron`);         // 1,5 px : demi-épaisseur du trait sombre
    for (const w of s.others) {
      const z = sleepZ(s, w, 1, level), top = w === all[2] || w === all[3];
      assert.equal(!!z, top, `${tag} : « z » de ${w.id} seulement si sa tête est libre`);
      if (!z) continue;
      zs++;
      const zb = grow(zEnvelope(z), 1.5);                           // les trois « z » sur TOUTE leur animation (montée comprise)
      assert.equal(z.length, 3, "Zzz : trois z");
      assertClear(zb, all, w, `${tag} Zzz de ${w.id}`);
      assert.ok(!ov(zb, grow(pointsBox(m.tri), 1.5)), `${tag} : Zzz et chevron se touchent`);
    }
    n++;
  }
  assert.equal(n, 192);
  assert.equal(zs, 192 + 128, "z : le 4e robot (loin) dans les 192 cas, le haut de pile dans les 128 où il n’est pas contrôlé");
});

test("chevron du CÔTÉ LIBRE : pile collée à la corniche de droite → ▶ à gauche et « Zzz » en miroir ; pile qui touche un robot à droite → à gauche aussi", () => {
  const { s, all, level } = stack(["SHIELD", "ATTRACTOR", "RUNNER"], 0, 570 - 16 - 2);   // bord droit du BLINDÉ à 2 px de la corniche (x 570)
  const m = chevronGeometry(s, s.robot, 1, level);
  assert.equal(m.where, "left");
  assertClear(grow(pointsBox(m.tri), 1.5), all, s.robot, "contre le mur");
  const g = stack(["RUNNER", "RUNNER", "RUNNER"], 1);
  const nb = g.all[3]; nb.x = g.s.robot.x + g.s.robot.w + 6 * SUB; nb.y = g.s.robot.y + g.s.robot.h - nb.h;   // un robot à 6 px à droite du milieu de pile
  assert.equal(chevronGeometry(g.s, g.s.robot, 1, g.level).where, "left");
  // « Zzz » du haut de pile collée à la corniche : jamais dans le mur (animation comprise).
  const terrain = level.terrain.map((q) => ({ x: q.x / SUB, y: q.y / SUB, w: q.w / SUB, h: q.h / SUB }));
  assert.ok(!terrain.some((q) => ov(zEnvelope(sleepZ(s, all[2], 1, level)), q)), "Zzz hors du mur");
  // Un robot au-dessus à droite (sans toucher la tête), là où montent les « Zzz » : ils passent en miroir à gauche, sans le toucher.
  const top = all[2], nb2 = all[3]; nb2.x = top.x + top.w / 2 + 6 * SUB; nb2.y = top.y - nb2.h - 2 * SUB;
  assert.ok(ov(zEnvelope(sleepZ({ ...s, others: s.others.filter((o) => o !== nb2) }, top, 1, level)), bodyRect(nb2)), "(le voisin est bien sur le chemin des Zzz de droite)");
  const zs = sleepZ(s, top, 1, level), env = zEnvelope(zs);
  assert.ok(env.x + env.w <= bodyRect(top).x + bodyRect(top).w / 2 + 1e-9, "Zzz à gauche");
  assert.ok(!ov(env, bodyRect(nb2)), "Zzz hors du robot voisin");
  // Un obstacle SEULEMENT dans la zone de MONTÉE des z de droite : l'enveloppe animée le voit, les z passent à gauche.
  const restBox = pointsBox(sleepZ({ ...s, others: s.others.filter((o) => o !== nb2) }, top, 1, level).flat());
  nb2.x = top.x + top.w / 2 + 6 * SUB; nb2.y = Math.round((restBox.y - 1) * SUB) - nb2.h;
  assert.ok(!ov(restBox, bodyRect(nb2)), "(le voisin ne touche que la zone de montée)");
  const zr = sleepZ(s, top, 1, level);
  assert.ok(pointsBox(zr.flat()).x < bodyRect(top).x + bodyRect(top).w / 2, "montée prise en compte : Zzz à gauche");
});

test("yeux : un robot en veille a les yeux FERMÉS (un trait courbe par œil, aucun point lumineux) et néon ÉTEINT ; le robot contrôlé les a ouverts (aucun trait de paupière fermée)", async () => {
  const { drawBot } = await import("../src/render/robots.js");
  const { livePose } = await import("../src/render/pose.js");
  const EYES = { RUNNER: 2, SHIELD: 2, ATTRACTOR: 2, VACUUM: 1 };
  for (const ch of KINDS) {
    const d = CHASSIS[ch], body = { x: 0, y: 0, w: d.w, h: d.h, vx: 0, vy: 0, facing: 1, onGround: true };
    const pose = livePose(ch, body, { now: 0, gravityDir: 1, speed: d.speed, squash: 0 });
    const run = (sleep) => { const c = mockCtx(); drawBot(c, 50, 50, ch, pose, { now: 0, id: 1, sleep }); return c.__log.calls; };
    const open = run(false), shut = run(true);
    assert.ok((open["stroke:#00CFFF"] || 0) > 0 && (shut["stroke:#00CFFF"] || 0) === 0, `${ch} : néon bleu vif seulement éveillé`);
    assert.ok((shut["stroke:#3d7f96"] || 0) > 0, `${ch} : en veille, néon éteint (bleu désaturé)`);
    assert.equal(shut["stroke:#8fd6ea"] || 0, EYES[ch], `${ch} : un trait par œil fermé`);
    assert.equal(open["stroke:#8fd6ea"] || 0, 0, `${ch} : yeux ouverts, aucun trait de paupière fermée`);
    const pupils = (k) => (k["fill:#e8fbff"] || 0) + (k["fill:#9ff4ff"] || 0);
    assert.ok(pupils(open) >= EYES[ch] && pupils(shut) === 0, `${ch} : points lumineux seulement yeux ouverts (${pupils(open)} / ${pupils(shut)})`);
  }
});

test("lisibilité à 39 dp : tailles en dp sur 915 x 412 (Pixel 9a), 800 x 360 et 640 x 360 (vue fixe ×2)", (t) => {
  const level = load("essai-duo-02"), zoom = Math.min(1280 / level.view.w, 720 / level.view.h);
  assert.equal(zoom, 2);
  const dpPerPx = (w, h) => (computeScreenLayout(w, h, { top: 0, right: 0, bottom: 0, left: 0 }, { barH: BAR_H, controls: true, robots: 4 }).board.cssW / 1280) * zoom;
  const rows = [];
  for (const [w, h] of [[915, 412], [800, 360], [640, 360]]) {
    const k = dpPerPx(w, h), robot = (CHASSIS.RUNNER.h / SUB) * k;
    const row = { format: `${w}x${h}`, robot: robot.toFixed(1), chevron: (MARK.chevW * k).toFixed(1), z: MARK.zzz.map((q) => (q.s * k).toFixed(1)).join("/"), oeilFerme: (2 * 2.4 * k).toFixed(1), pupille: (2 * 1.7 * k).toFixed(1) };
    rows.push(row);
    assert.ok(MARK.chevW * k >= 8, `${row.format} : chevron ${row.chevron} dp`);
    assert.ok(MARK.zzz[2].s * k >= 2, `${row.format} : grand z ${row.z} dp`);
    if (w === 915) assert.ok(robot > 37 && robot < 41, `Pixel 9a : COUREUR ${row.robot} dp`);
  }
  t.diagnostic(rows.map((r) => `${r.format} : COUREUR ${r.robot} dp, chevron ${r.chevron} dp, z ${r.z} dp, œil fermé ${r.oeilFerme} dp de large, pupille ${r.pupille} dp`).join(" | "));
});

test("Zzz ANIMÉS : chaque z monte (0 à zRise) en apparaissant puis s'effaçant, les trois en décalé ; deux robots ne sont pas synchrones ; le chevron, lui, est fixe", () => {
  for (let i = 0; i < 3; i++) for (let now = 0; now < 4000; now += 37) {
    const a = zAnim(now, i, -2);
    assert.ok(a.alpha >= 0 && a.alpha <= 1 && a.rise >= 0 && a.rise <= MARK.zRise, `z ${i} à ${now} ms`);
  }
  assert.notDeepEqual(zAnim(0, 0), zAnim(500, 0), "ça bouge");
  assert.deepEqual(zAnim(0, 0), zAnim(MARK.zPeriodMs, 0), "en boucle");
  assert.notDeepEqual([0, 1, 2].map((i) => zAnim(300, i).rise), [0, 0, 0].map(() => zAnim(300, 0).rise), "les trois z sont décalés");
  assert.notDeepEqual(zAnim(300, 0, -1), zAnim(300, 0, -2), "deux robots ne respirent pas ensemble");
  const { s, level } = stack(["SHIELD", "ATTRACTOR", "RUNNER"], 2);
  // Tracés des z SEULEMENT (2e passage de chaque z : trait sombre de 2,4 px déjà posé) : position et opacité changent avec le temps.
  const zMoves = (t) => { const c = mockCtx(), seen = []; const r = createRenderer(new Proxy(c, { get(o, p) { if (p === "moveTo") return (x, y) => { if (o.lineWidth === 2.4 && o.strokeStyle === "rgba(4,6,14,0.8)") seen.push([Math.round(y * 100), o.globalAlpha]); }; return o[p]; } }), { createCanvas }); r.draw(s, level, t); return seen; };
  assert.ok(zMoves(1000).length > 0, "des z sont dessinés");
  assert.notDeepEqual(zMoves(1000), zMoves(1400), "les z bougent d'une image à l'autre");
  assert.deepEqual(chevronGeometry(s, s.robot, 1, level), chevronGeometry(s, s.robot, 1, level), "chevron : géométrie sans temps");
});

// ===================== rendu : repères, robots en veille, mini-carte =====================
function mockCtx() {
  const log = { calls: {}, arcs: [] }, target = {};
  return new Proxy(target, {
    get(_t, p) {
      if (p === "__log") return log;
      if (p === "createRadialGradient" || p === "createLinearGradient") return () => ({ addColorStop() {} });
      if (p === "measureText") return () => ({ width: 10 });
      if (p in target) return target[p];
      return (...a) => {
        log.calls[p] = (log.calls[p] || 0) + 1;
        if (p === "stroke" || p === "fill") { const k = p + ":" + target[p + "Style"]; log.calls[k] = (log.calls[k] || 0) + 1; }
        if (p === "arc") log.arcs.push(a[2]);
      };
    },
    set(_t, p, v) { target[p] = v; return true; },
  });
}
const createCanvas = (w, h) => ({ width: w, height: h, getContext: () => mockCtx() });

test("rendu : pile de 3, quel que soit l'étage du contrôlé : 1 chevron, AUCUN cadre, néon éteint et yeux fermés pour les 3 autres, « Zzz » sur les seules têtes libres ; aucune animation (deux instants = même dessin) ; l'état n'est pas touché", () => {
  for (let act = 0; act < 3; act++) {
    const { s, level } = stack(["SHIELD", "ATTRACTOR", "RUNNER"], act), c = mockCtx(), r = createRenderer(c, { createCanvas });
    const h = hashState(s);
    r.draw(s, level, 1000);
    assert.equal(hashState(s), h);
    assert.equal(c.__log.calls["fill:#eafcff"], 1, "chevron");
    assert.equal(c.__log.calls["stroke:#eafcff"] || 0, 0, "aucun cadre");
    const zCount = act === 2 ? 1 : 2;                                 // le 4e robot (loin) + le haut de pile s'il n'est pas contrôlé
    const eyesShut = [["SHIELD", 2], ["ATTRACTOR", 2], ["RUNNER", 2]].filter((_, i) => i !== act).reduce((t, e) => t + e[1], 0) + 2;   // + le 4e COUREUR
    assert.equal(c.__log.calls["stroke:#8fd6ea"], eyesShut + 3 * zCount, `contrôlé ${act} : ${eyesShut} yeux fermés + ${zCount} × Zzz`);
  }
  const { s, level } = stack(["SHIELD", "ATTRACTOR", "RUNNER"], 1);
  const marks = (t) => { const c = mockCtx(); createRenderer(c, { createCanvas }).draw(s, level, t); return [c.__log.calls["fill:#eafcff"], c.__log.calls["stroke:#8fd6ea"], c.__log.calls["stroke:rgba(4,6,14,0.9)"]]; };
  assert.deepEqual(marks(1000), marks(1450), "repères identiques à deux instants");
});

test("mini-carte : TOUS les robots ; en veille = anneau creux, contrôlé = disque plein + anneau (formes différentes) ; un seul robot = disque seul comme avant", () => {
  const level = load("essai-duo-02"), s = createGame(level);
  const run = (st) => { const c = mockCtx(), r = createRenderer(c, { createCanvas }); r.drawMiniMap(c, 200, 60, st, level); return c.__log; };
  const L = run(s);
  assert.equal(L.arcs.filter((x) => x === 2.4).length, 3, "3 robots en veille");
  assert.equal(L.arcs.filter((x) => x === 2.6).length, 1, "1 disque plein");
  assert.equal(L.arcs.filter((x) => x === 4.6).length, 1, "1 anneau autour du contrôlé");
  const solo = JSON.parse(JSON.stringify(s)); delete solo.others;
  const L1 = run(solo);
  assert.deepEqual([L1.arcs.filter((x) => x === 2.4).length, L1.arcs.filter((x) => x === 2.6).length, L1.arcs.filter((x) => x === 4.6).length], [0, 1, 0]);
});

// ===================== caméra : glissement au changement de robot =====================
test("caméra : au changement de robot, elle quitte la vue libre et GLISSE (plus lentement que le suivi) vers le nouveau robot, sans sortir de la vue fixe ; loupe ×2 comprise", () => {
  const world = { w: 1280, h: 720 };
  for (const step of [0, 2]) {
    const cam = createCamera(2), view = { x: 0, y: 360, w: 640, h: 360 };
    setCameraView(cam, view, step);
    const A = { x: 60, y: 600, facing: 1, moving: false }, B = { x: 560, y: 600, facing: 1, moving: false };
    for (let i = 0; i < 120; i++) updateCamera(cam, A, 1 / 60, world);
    const x0 = cam.x;
    cam.free = true; cam.idleT = 0;                                // le joueur avait déplacé la vue
    glideToTarget(cam);
    assert.equal(cam.free, false, "vue libre quittée");
    const normal = createCamera(2); setCameraView(normal, view, step);
    for (let i = 0; i < 120; i++) updateCamera(normal, A, 1 / 60, world);
    updateCamera(cam, B, 1 / 60, world); updateCamera(normal, B, 1 / 60, world);
    if (step === 2) { assert.ok(cam.x > x0, "loupe : la caméra se met en route"); assert.ok(cam.x - x0 < normal.x - x0, "plus doux que le suivi normal"); }
    for (let i = 0; i < 180; i++) { updateCamera(cam, B, 1 / 60, world); assert.ok(cam.x >= view.x - 1e-6 && cam.x + 1280 / cam.zoom <= view.x + view.w + 1e-6, "reste dans la vue fixe"); }
    assert.equal(cam.glideT, 0, `glissement terminé après ${SWITCH_GLIDE_S} s`);
  }
  const cam = createCamera(2); cam.free = true; cam.gesture = true;
  glideToTarget(cam);
  assert.equal(cam.free, true, "doigt sur le plateau : on ne lui arrache pas la vue");
});

test("rendu : l'événement robotSwitched lance le glissement de la caméra (et rien d'autre ne le lance)", () => {
  const level = load("essai-duo-02"), s = createGame(level), c = mockCtx(), r = createRenderer(c, { createCanvas });
  r.draw(s, level, 0);
  r.consume([{ type: "jump" }, { type: "landed" }]);
  assert.equal(r.getCamera().glide, false, "pas de glissement sans changement de robot");
  const ev = [];
  stepGame(s, level, INPUT.SWAP, ev);
  assert.ok(ev.some((e) => e.type === "robotSwitched"));
  r.consume(ev);
  assert.equal(r.getCamera().glide, true);
});
