// GRAVITÉ INVERSÉE, DESSIN (étape G2, 19/12/2026) : dans un niveau à plusieurs robots à l'envers, chaque élément dessiné est le
// MIROIR de celui de la salle à l'endroit (deux vraies parties, l'originale et sa jumelle retournée, mêmes touches) : fil qui pend
// vers le plafond, chevron / « Zzz » / poids / boucles du côté libre, stations au plafond, pilule REC sous la pile.
import test from "node:test";
import assert from "node:assert/strict";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { ropeView, hookGeometry } from "../src/render/tether.js";
import { chevronGeometry, sleepZ, zStroke, weightPlate, loopMark, loopEnds } from "../src/render/marker.js";
import fs from "node:fs";
import { stationGeometry, stationView, hatGeometry } from "../src/render/stations.js";
import { recTimerLayout } from "../src/render/rectimer.js";
import { upsideDown, flipState, flipLevel } from "../src/render/flip.js";
import { mirrorLevel, randomInputs } from "./helpers/mirror.js";
import { TOUR, STATIONS, SWING_SCENES } from "./helpers/gravity-rooms.js";

const H = 720;
/** ◀ ↔ ▶ : le miroir a toujours la gravité opposée, ses touches ◀ ▶ sont lues à l'inverse (20/12/2026) ; on les échange. */
const swapLR = (m) => (m & ~3) | (m & 1 ? 2 : 0) | (m & 2 ? 1 : 0);
/** Les deux parties côte à côte ; `each(a, b, LA, LB, t)` après chaque tick. */
function twin(room, inputs, each) {
  const LA = buildLevel(room), LB = buildLevel(mirrorLevel(room)), a = createGame(LA, []), b = createGame(LB, []);
  inputs.forEach((m, t) => { stepGame(a, LA, m, []); stepGame(b, LB, swapLR(m), []); each(a, b, LA, LB, t); });
}
const near = (x, y, what) => assert.ok(Math.abs(x - y) < 1e-6, `${what} : ${x} / ${y}`);
const fy = (y) => H - y;
/** Corps de même numéro dans la copie retournée de l'état. */
const byId = (s, id) => [s.robot, ...(s.others || []), ...s.carcasses].find((o) => o && o.id === id);

test("dessin : fil du niveau à l'envers = miroir du fil à l'endroit (il pend vers le plafond), crochet compris", () => {
  let n = 0, sagged = 0;
  for (const [name, room, inputs] of SWING_SCENES) twin(room, inputs, (a, b, LA, LB, t) => {
    assert.ok(upsideDown(b) && !upsideDown(a));
    const fb = flipState(b), fl = flipLevel(LB);
    for (const x of [a.robot, ...a.others, ...a.carcasses]) {
      if (!x) continue;
      const va = ropeView(a, LA, x), vb = ropeView(fb, fl, byId(fb, x.id));
      if (!va) continue;
      assert.equal(vb.look, va.look, `${name} tick ${t}`);
      // le dessin de la partie à l'envers = la copie retournée dessinée sous le miroir : y → 720 − y
      va.pts.forEach((p, i) => { near(vb.pts[i].x, p.x, "x"); near(fy(fy(vb.pts[i].y)), p.y, `${name} tick ${t} point ${i}`); });
      if (va.curve) { sagged++; va.curve.forEach((p, i) => near(vb.curve[i].y, p.y, `${name} tick ${t} courbe ${i}`)); }
      if (x.hung || x.swing) { const ha = hookGeometry(x, va.pts[va.pts.length - 2]), hb = hookGeometry(byId(fb, x.id), vb.pts[vb.pts.length - 2]); near(hb.top, ha.top, "crochet"); }
      n++;
    }
  });
  assert.ok(n > 1000 && sagged > 100, `${n} fils comparés, ${sagged} qui pendent`);
});

test("dessin : la copie retournée de la partie à l'envers est la partie à l'endroit (corps, fil, stations, imprimantes)", () => {
  twin(STATIONS, randomInputs(7, 600, INPUT, 3), (a, b, LA, LB, t) => {
    const fb = flipState(b);
    for (const x of [a.robot, ...a.others, ...a.carcasses]) if (x) { const y = byId(fb, x.id); assert.deepEqual([y.x, y.y, y.vy || 0], [x.x, x.y, x.vy || 0], `tick ${t} corps ${x.id}`); }
    assert.equal(fb.gravityDir, a.gravityDir);
  });
  const fl = flipLevel(buildLevel(mirrorLevel(STATIONS))), la = buildLevel(STATIONS);
  assert.deepEqual(fl.terrain, la.terrain);
  assert.deepEqual(fl.stations.map((s) => s.spawn), la.stations.map((s) => s.spawn));
  assert.deepEqual(fl.printers.map((p) => [p.spawn, p.gravity]), la.printers.map((p) => [p.spawn, p.gravity]));
});

test("dessin : chevron, « Zzz », poids et repères de boucle du niveau à l'envers = miroir de ceux à l'endroit", () => {
  const seen = { chev: 0, z: 0, loop: 0 };
  twin(TOUR, randomInputs(4, 1500, INPUT, 1), (a, b, LA, LB) => {
    const fb = flipState(b), fl = flipLevel(LB);
    if (a.robot && !a.transit) { assert.deepEqual(chevronGeometry(fb, fb.robot, 1, fl), chevronGeometry(a, a.robot, 1, LA)); seen.chev++; }
    for (const o of a.others) {
      const p = byId(fb, o.id);
      assert.deepEqual(sleepZ(fb, p, 1, fl), sleepZ(a, o, 1, LA)); if (sleepZ(a, o, 1, LA)) seen.z++;
      assert.deepEqual(weightPlate(p), weightPlate(o));
      if (o.loop) { assert.deepEqual(loopMark(p), loopMark(o)); assert.deepEqual(loopEnds(p), loopEnds(o)); seen.loop++; }
    }
  });
  assert.ok(seen.chev > 1000 && seen.z > 1000 && seen.loop > 100, JSON.stringify(seen));
});

test("dessin : station au plafond = miroir de la station posée (porte, chapeau, robots du chapeau, pile) ; tête sous le chapeau", () => {
  const LA = buildLevel(STATIONS), LB = buildLevel(mirrorLevel(STATIONS)), a = createGame(LA), b = createGame(LB);
  const m = (r) => r && { ...r, y: H - r.y - r.h };
  LA.stations.forEach((_, i) => {
    const ga = stationGeometry(LA, i, stationView(a, LA, i)), gb = stationGeometry(LB, i, stationView(b, LB, i));
    assert.equal(gb.flipped, true);
    assert.deepEqual(m(gb.portal), ga.portal, `station ${i} : porte`);
    assert.deepEqual(m({ ...gb.hat, feetY: undefined }), { ...ga.hat, feetY: undefined }, `station ${i} : chapeau`);
    near(H - gb.hat.feetY, ga.hat.feetY, "pieds des robots du chapeau");
    gb.pile.forEach((c, k) => assert.deepEqual(m(c), ga.pile[k], `station ${i} : pile ${k}`));
    gb.robots.forEach((r, k) => assert.deepEqual(m(r.box), ga.robots[k].box));
    near(H - gb.cy, ga.cy, "case");
    assert.deepEqual(m(hatGeometry(LB, i)).x, hatGeometry(LA, i).x);
    // le dessin se fait dans le repère de la station posée (upright) puis sous le miroir : même géométrie que la station à l'endroit
    const up = stationGeometry(LB, i, stationView(b, LB, i), { upright: true });
    assert.deepEqual(up.portal, { ...ga.portal, y: up.portal.y }, "même porte, à l'endroit");
  });
});

test("dessin : pilule REC du niveau à l'envers SOUS la pile (miroir de la pilule au-dessus), au-dessus seulement faute de place", () => {
  const cam = { x: 0, y: 0, zoom: 1 };
  let n = 0;
  twin(STATIONS, [...Array(10).fill(0), INPUT.REC, ...Array(60).fill(INPUT.RIGHT), ...Array(40).fill(INPUT.LEFT)], (a, b, LA, LB, t) => {
    const pa = recTimerLayout(a, LA, cam, 2), pb = recTimerLayout(b, LB, cam, 2);
    if (!pa) { assert.equal(pb, null); return; }
    assert.deepEqual([pb.below, pa.below], [true, false], `tick ${t}`);
    near(pb.y, H - pa.y - pa.h, `tick ${t} : miroir`);
    assert.equal(pb.x, pa.x); n++;
  });
  assert.ok(n > 50, `${n} ticks d'enregistrement`);
});

test("dessin : niveau à un seul robot à l'envers : rien ne change (pas de monde retourné)", () => {
  const solo = { ...TOUR, squad: undefined, loops: undefined, entry: { x: 100, y: 80, gravity: -1 } };
  const s = createGame(buildLevel(solo));
  assert.equal(s.gravityDir, -1);
  assert.equal(upsideDown(s), false);
});

test("dessin : AUCUN bandeau d'annonce du retournement (choix de l'utilisateur, 21/12/2026) ; le passage de l'inverseur dure toujours 40 ticks", async () => {
  const flip = await import("../src/render/flip.js");
  assert.equal(flip.gravityWarning, undefined, "plus de géométrie de bandeau");
  const src = fs.readFileSync(new URL("../src/render/renderer.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /drawGravityWarning|gravityWarning/, "le renderer ne dessine plus de bandeau");
  const { INVERTER_ROOM } = await import("./helpers/gravity-rooms.js");
  const { TRANSIT_TICKS } = await import("../src/core/gates.js");
  const lv = buildLevel({ ...INVERTER_ROOM, squad: [{ chassis: "VACUUM", x: 420, y: 600 }], terrain: INVERTER_ROOM.terrain.filter((r) => r.x !== 200) }), s = createGame(lv, []), ev = [];
  for (let t = 0; t < 400 && !ev.some((e) => e.type === "gateExit"); t++) stepGame(s, lv, INPUT.RIGHT, ev);
  const enter = ev.find((e) => e.type === "gateEnter" && e.kind === "INVERTER"), exit = ev.find((e) => e.type === "gateExit");
  assert.equal(TRANSIT_TICKS, 40); assert.equal(exit.tick - enter.tick, TRANSIT_TICKS, "délai de l'inverseur inchangé");
});

// « Zzz » LISIBLES dans un niveau à l'envers (19/12/2026) : tracés dans le monde retourné (y écran = 720 − y), ils doivent se lire
// comme un Z à l'écran : trait du haut de gauche à droite, diagonale, trait du bas de gauche à droite.
test("dessin : les « Zzz » d'un niveau à l'envers se lisent à l'endroit (pas retournés)", () => {
  const LB = buildLevel(mirrorLevel(TOUR)), b = createGame(LB);
  const fb = flipState(b), fl = flipLevel(LB);
  const readsAsZ = (pts) => { const [a, c, d, e] = pts.map(([x, y]) => [x, H - y]);   // points à l'écran
    return a[1] === c[1] && d[1] === e[1] && a[1] < d[1] && a[0] < c[0] && d[0] < e[0] && d[0] === a[0]; };
  let n = 0;
  for (const o of fb.others) {
    const zs = sleepZ(fb, o, 1, fl);
    if (!zs) continue;
    for (const z of zs) { assert.ok(readsAsZ(zStroke(z, true)), "z lisible"); assert.ok(!readsAsZ(zStroke(z, false)), "(défaut : tracé tel quel, il serait retourné)"); n++; }
  }
  assert.ok(n >= 3, "au moins un robot en veille avec ses « Zzz »");
  const src = fs.readFileSync(new URL("../src/render/renderer.js", import.meta.url), "utf8");
  assert.match(src, /zStroke\(z, flipped\)/, "le renderer trace les « z » avec zStroke dans le monde retourné");
  assert.match(src, /\(s, l, flipped\) => \{ drawSquadMarkers\(s, l, now, flipped\)/);
});

// SENS PAR CORPS (21/12/2026) : un corps tête en bas (inv) se dessine dans le monde retourné, les autres à l'endroit, en deux passes.
test("sens par corps : chaque corps est dessiné dans le repère de son sens", async () => {
  const { inGravityFrame } = await import("../src/render/flip.js");
  const body = (id, y, inv) => ({ id, x: 0, y, w: 256, h: 512, vy: 0, ...(inv ? { inv: true } : {}) });
  const state = { gravityDir: 1, robot: body(1, 9000, false), others: [body(2, 640, true)], carcasses: [body(3, 9000, false)] };
  const ctx = { scale: 0, save() {}, restore() {}, translate() {}, scale(a, b) { this.flips = (this.flips || 0) + (b < 0 ? 1 : 0); } };
  const calls = [];
  inGravityFrame(ctx, state, { terrain: [], exit: { x: 0, y: 0, w: 1, h: 1 }, printers: [] }, (s, l, flipped) => calls.push({ flipped, ids: [s.robot, ...s.others, ...s.carcasses].filter(Boolean).map((b) => b.id), y: s.others[0] && s.others[0].y }));
  assert.equal(calls.length, 2, "deux passes");
  assert.deepEqual(calls[0], { flipped: false, ids: [1, 3], y: undefined });
  assert.equal(calls[1].flipped, true);
  assert.deepEqual(calls[1].ids, [2]);
  assert.equal(calls[1].y, H * 16 - 640 - 512, "le corps inversé est en miroir");
  assert.equal(ctx.flips, 1);
});
