// FIL V2b (moteur, src/core/swing.js) : BALANCEMENT du robot retenu par son fil sans appui, puis repos (figé, `hung`).
// Une mesure de docs/RAPPORT-FIL-V2.md = au moins un test. Niveaux construits EN MÉMOIRE (aucun fichier de niveau modifié).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { cloneState, hashState } from "../src/core/state.js";
import { unrle } from "../src/core/replay.js";
import { ropeLength, ropeRoute } from "../src/core/tether.js";

const { LEFT, RIGHT, JUMP, SWAP, SUICIDE } = INPUT;
const rep = (n, m) => Array(n).fill(m);
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }];
const PLATFORM = { x: 20, y: 400, w: 300, h: 240 };
const A = { id: "A", x: 100, y: 360, bodies: ["RUNNER"], pre: "RUNNER" };

/** Salle de 1280 px à stations avec un fil de `len` px. */
const room = ({ len, stations = [A], terrain = [PLATFORM], traps = [], plates = [] }) => ({
  id: "swing-test", width: 1280, seed: 1, maxCarcasses: 3, stations, budget: { total: 2 },
  exit: { x: 1200, y: 100, w: 40, h: 80 }, terrain: [...WALLS, ...terrain], traps, triggers: [], plates, checkpoints: [], purgeZones: [],
  cleaners: [], gravityEvents: [], tether: { length: len },
});
const bodies = (s) => [s.robot, ...(s.others || [])].filter(Boolean);
const bot = (s, id) => bodies(s).find((b) => b.id === id);

/**
 * Joue `seq` ; mesure à chaque tick : fil au-delà de Lmax (tous les corps), mouvements d'un corps déjà figé, positions.
 * @returns {{level, s, ev, over:number, frozenMoves:number, log:Object[]}}
 */
function play(opts, seq) {
  const level = buildLevel(room(opts)), s = createGame(level, []), ev = [], log = [], prev = new Map();
  let over = 0, frozenMoves = 0;
  for (const m of seq) {
    stepGame(s, level, m, ev);
    for (const b of bodies(s)) {
      const L = ropeLength(s, level, b);
      if (L !== null && L > level.tether.length) over++;
      const p = prev.get(b.id);
      if (b.hung && p && p.hung && (p.x !== b.x || p.y !== b.y)) frozenMoves++;
      prev.set(b.id, { x: b.x, y: b.y, hung: !!b.hung });
    }
    log.push(bodies(s).map((b) => [b.id, b.x, b.y, !!b.swing, !!b.hung]));
  }
  return { level, s, ev, over, frozenMoves, log };
}
const evs = (r, type) => r.ev.filter((e) => e.type === type);
/** Même partie deux fois : même hash ; un clone pris en plein balancement finit à l'identique. */
function deterministic(opts, seq) {
  const a = play(opts, seq), b = play(opts, seq);
  assert.equal(hashState(a.s), hashState(b.s), "même partie, même état");
  const t0 = evs(a, "robotSwing")[0].tick;
  const level = buildLevel(room(opts)), s = createGame(level, []);
  for (const m of seq.slice(0, t0 + 5)) stepGame(s, level, m, []);
  assert.ok(bodies(s).some((x) => x.swing), "clone pris EN PLEIN balancement");
  const c = cloneState(s);
  for (const m of seq.slice(t0 + 5)) stepGame(c, level, m, []);
  assert.equal(hashState(c), hashState(a.s), "le clone continue à l'identique");
  return a;
}

test("balancement libre sous un bloc flottant : demi-tour, repos mesuré, fil jamais au-delà de Lmax ; touches sans effet", () => {
  const opts = { len: 300, stations: [{ id: "A", x: 420, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [{ x: 400, y: 300, w: 120, h: 20 }] };
  const seq = [...rep(60, RIGHT), ...rep(400, 0)];
  const r = deterministic(opts, seq);
  const sw = evs(r, "robotSwing"), h = evs(r, "robotHung");
  assert.deepEqual([sw.length, sw[0].tick, h.length, h[0].tick, h[0].swingTicks], [1, 51, 1, 152, 101]);
  const xs = r.log.filter((l) => l[0][3]).map((l) => l[0][1] / 16);
  assert.deepEqual([Math.min(...xs), Math.max(...xs)], [499.5625, 598.6875], "arc mesuré : de 598,7 à 499,6 (pivot : coin x 520)");
  // vers le pivot : le robot dépasse la verticale du coin puis revient (le centre passe sous x 520)
  assert.ok(Math.min(...xs) + 12 < 520, "il passe sous le pivot");
  assert.deepEqual([r.over, r.frozenMoves], [0, 0], "fil <= Lmax à chaque tick ; aucun mouvement une fois figé");
  // gravité : il descend pendant l'arc (retenu à y 386 environ, repos à y 489,75)
  assert.equal(h[0].y / 16, 489.8125);
  // vrai pendule : 5 demi-tours avant le repos, centre du robot EXACTEMENT sous le coin (x 508 + 12 = 520)
  assert.equal(h[0].x / 16, 508);
  // touches ignorées dès que le fil le retient
  const noisy = play(opts, seq.map((m, i) => (i >= sw[0].tick ? (i % 3 ? RIGHT | JUMP : LEFT) : m)));
  assert.deepEqual(noisy.log, r.log, "même trajectoire avec ou sans touches pendant l'arc et une fois figé");
});

test("repos : rayon = Lmax − longueur jusqu'au dernier coin ; figé dès 10 ticks immobiles (bien avant le garde-fou de 300)", () => {
  for (const len of [200, 300, 400]) {
    const opts = { len, stations: [{ id: "A", x: 420, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [{ x: 400, y: 300, w: 120, h: 20 }] };
    const r = play(opts, [...rep(30, RIGHT), ...rep(400, 0)]);
    const h = evs(r, "robotHung")[0], s = r.s, b = s.robot;
    assert.deepEqual([h.swingTicks, h.x / 16], [{ 200: 92, 300: 64, 400: 67 }[len], 508], `fil ${len} : repos mesuré, centre sous le coin`);
    // le fil passe par le coin (520, 320) ; au repos il est tendu : longueur à moins de 1 px de Lmax
    const route = ropeRoute(s, r.level, b);
    const last = route.path[route.path.length - 2];
    // centre exactement sous le bord x 520 : les deux coins droits (520, 300) et (520, 320) sont alignés avec lui, l'un ou l'autre
    assert.ok(last.x === 520 * 16 && (last.y === 300 * 16 || last.y === 320 * 16), `fil ${len} : dernier point d'attache = un coin droit du bloc`);
    const L = ropeLength(s, r.level, b);
    assert.ok(L <= len * 16 && L >= len * 16 - 16, `fil ${len} : tendu (${L / 16} px sur ${len})`);
    assert.equal(b.x + b.w / 2, 520 * 16, `fil ${len} : centre sous le coin`);
  }
});

test("cas 1 et 6 : passager porté pendant tout le balancement ; porteur figé avec passager, puis ⏻ : la carcasse RESTE (retenue), le passager reste posé dessus", () => {
  const opts = { len: 300, stations: [{ id: "P", x: 220, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "C", x: 120, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [PLATFORM, { x: 200, y: 300, w: 80, h: 20 }] };
  const seq = [...rep(26, LEFT), ...rep(40, 0), SWAP, 0, ...rep(120, RIGHT), ...rep(120, 0), SWAP, 0, SWAP, 0, SUICIDE, ...rep(200, 0)];
  const r = deterministic(opts, seq);
  // C (id -1) porte P (id 1) : chaque tick du balancement de C, P est POSÉ sur lui (la pile descend avec son porteur) et ne glisse pas
  let carried = 0, maxGap = 0;
  for (const l of r.log) {
    const c = l.find((e) => e[0] === -1), p = l.find((e) => e[0] === 1);
    if (!c || !p || !c[3]) continue;
    const gap = c[2] - (p[2] + 40 * 16), off = p[1] - c[1];
    assert.equal(gap, 0, "passager posé sur le porteur");
    assert.equal(off, 9 * 16, "le passager ne glisse pas (9 px de décalage, comme au départ)");
    maxGap = Math.max(maxGap, gap); carried++;
  }
  assert.deepEqual([carried, maxGap / 16], [33, 0], "33 ticks d'arc avec le passager porté");
  const hc = evs(r, "robotHung").filter((e) => e.id === -1), hp = evs(r, "robotHung").filter((e) => e.id === 1);
  assert.deepEqual([hc[0].tick, hc[0].y / 16], [174, 490.375], "porteur figé (avec passager)");
  assert.equal(evs(r, "robotDied")[0].cause, "SELF");
  // CARCASSE RETENUE (17/12/2026 ; avant : le passager, lâché, se balançait puis était figé à y 477,4375)
  const k = r.s.carcasses[0], p = bot(r.s, 1);
  assert.deepEqual([k.x / 16, k.y / 16, k.tie, k.hung], [320, 490.375, 1, true], "la carcasse du porteur reste au bout de son fil");
  assert.deepEqual([hp.length, p.y + p.h === k.y, !!p.hung], [0, true, false], "⏻ : le passager reste posé sur la carcasse, pas suspendu");
  assert.deepEqual([r.over, r.frozenMoves], [0, 0]);
});

test("cas 2 : balancement contre une plateforme ou contre un robot : arrêt comme contre un mur, le robot heurté ne bouge pas", () => {
  const wall = deterministic({ len: 300 }, [...rep(120, RIGHT), ...rep(300, 0)]);
  assert.deepEqual([evs(wall, "robotHung")[0].x / 16, evs(wall, "robotHung")[0].y / 16], [320, 470.3125], "arrêté contre le bord de la plateforme");
  const B = { id: "B", x: 322, y: 480, bodies: ["RUNNER"], pre: "RUNNER" };
  const opts = { len: 300, stations: [A, B], terrain: [PLATFORM, { x: 320, y: 520, w: 26, h: 12 }] };
  const r = deterministic(opts, [...rep(120, RIGHT), ...rep(300, 0)]);
  const h = evs(r, "robotHung")[0], b = bot(r.s, -1);
  assert.deepEqual([h.x / 16, h.y / 16, h.swingTicks], [346, 462.8125, 23], "arrêté contre le flanc du robot B (x 322 + 24)");
  assert.deepEqual([b.x / 16, b.y / 16], [322, 480], "B n'a pas été poussé");
  assert.deepEqual([r.over, r.frozenMoves], [0, 0]);
});

test("cas 3 et 8 : plaque relâchée par la chute ; porte qui se ferme EN TRAVERS du fil (le fil ignore les portes)", () => {
  const plate = { len: 300, traps: [{ id: "D", type: "DOOR", rect: { x: 700, y: 540, w: 20, h: 100 }, params: {} }], plates: [{ id: "K", rect: { x: 276, y: 394, w: 40, h: 6 }, links: [{ id: "D", mode: "HOLD" }] }] };
  const r8 = deterministic(plate, [...rep(120, RIGHT), ...rep(300, 0)]);
  const ch = r8.ev.filter((e) => e.type === "doorChanged").map((e) => [e.tick, e.open]);
  assert.deepEqual(ch, [[44, true], [62, false]], "plaque pressée puis relâchée quand le robot tombe du quai");
  assert.deepEqual([evs(r8, "robotSwing")[0].tick, evs(r8, "robotHung")[0].tick], [76, 106], "balancement inchangé par la plaque");
  // porte (tempo 3 s, ouverte d'abord) entre le coin du quai (320, 400) et le robot figé dessous : elle se ferme au tick 180
  const door = { len: 300, traps: [{ id: "D", type: "DOOR", rect: { x: 323, y: 404, w: 16, h: 62 }, params: { tempo: 3, tempoShift: true } }] };
  const r3 = deterministic(door, [...rep(120, RIGHT), ...rep(300, 0)]);
  assert.deepEqual(r3.ev.filter((e) => e.type === "doorSlammed").map((e) => e.tick), [198], "porte fermée");
  assert.equal(evs(r3, "robotDied").length, 0, "elle ne touche pas le robot");
  const before = r3.log[178][0], after = r3.log[r3.log.length - 1][0];
  assert.deepEqual(after, before, "robot figé, fil et position inchangés après la fermeture");
  assert.deepEqual([r3.over, r3.frozenMoves], [0, 0]);
});

test("cas 4 et 5 : saut depuis le coin au bout du fil ; chute le long d'un mur", () => {
  const jump = deterministic({ len: 260 }, [...rep(50, RIGHT), ...rep(14, RIGHT | JUMP), ...rep(40, RIGHT), ...rep(300, 0)]);
  assert.deepEqual([evs(jump, "robotSwing")[0].tick, evs(jump, "robotHung")[0].tick, evs(jump, "robotHung")[0].y / 16], [85, 112, 429.6875]);
  assert.deepEqual([jump.over, jump.frozenMoves], [0, 0]);
  const wall = deterministic({ len: 200, stations: [{ id: "A", x: 24, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [{ x: 20, y: 300, w: 60, h: 20 }] }, [...rep(30, RIGHT), ...rep(300, 0)]);
  const h = evs(wall, "robotHung")[0];
  assert.deepEqual([evs(wall, "robotSwing")[0].tick, h.tick, h.x / 16, h.y / 16], [34, 142, 68, 431.6875], "le long du mur : arc de 108 ticks puis repos");
  assert.deepEqual([wall.over, wall.frozenMoves], [0, 0]);
});

test("cas 7 : un robot figé est un support ; écrasé par le COUREUR tombé sur lui (mort CRUSH)", () => {
  const opts = { len: 300, stations: [{ id: "C", x: 100, y: 360, bodies: ["VACUUM"], pre: "VACUUM" }, { id: "P", x: 290, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [PLATFORM, { x: 286, y: 300, w: 40, h: 20 }] };
  const r = deterministic(opts, [...rep(120, RIGHT), SWAP, 0, ...rep(11, RIGHT), ...rep(200, 0)]);
  const d = evs(r, "robotDied");
  assert.deepEqual(d.map((e) => [e.cause, e.tick]), [["CRUSH", 182]]);
  assert.equal(evs(r, "robotHung")[0].tick, 116);
  assert.deepEqual([r.over, r.frozenMoves], [0, 0]);
});

test("posé sur un appui pendant le balancement : fin du balancement, les touches reviennent", () => {
  const opts = { len: 300, stations: [{ id: "A", x: 420, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [{ x: 400, y: 300, w: 120, h: 20 }, { x: 560, y: 515, w: 60, h: 20 }] };
  const r = deterministic(opts, [...rep(60, RIGHT), ...rep(100, 0)]);
  assert.deepEqual([evs(r, "swingLanded").map((e) => e.tick), evs(r, "robotHung").length], [[63], 0], "posé au tick 63, jamais figé");
  const s = r.s, b = s.robot, x0 = b.x;
  assert.ok(!b.swing && !b.hung && b.onGround);
  for (let i = 0; i < 10; i++) stepGame(s, r.level, LEFT, []);
  assert.ok(b.x < x0, "GAUCHE le fait marcher");
});

test("niveaux SANS fil : aucun champ swing ni hung, à aucun tick, en rejouant toutes les solutions déclarées", () => {
  let levels = 0, ticks = 0;
  for (const f of fs.readdirSync("levels").filter((n) => n.endsWith(".json") && n !== "campaign.json")) {
    const raw = JSON.parse(fs.readFileSync(`levels/${f}`, "utf8"));
    if ((raw.tether || (raw.stations || []).some((st) => typeof st.tether === "number")) || !raw.declaredSolution) continue;   // fil par station : une station à fil suffit
    const level = buildLevel(raw), s = createGame(level, []);
    for (const m of unrle(raw.declaredSolution)) {
      stepGame(s, level, m, []);
      for (const b of bodies(s)) assert.ok(b.swing === undefined && b.hung === undefined, `${f} tick ${s.tick}`);
      ticks++;
    }
    levels++;
  }
  assert.ok(levels > 20 && ticks > 10000, `${levels} niveaux, ${ticks} ticks`);
});

test("un robot qui SE BALANCE n'est pas poussé : le robot qui marche contre lui est arrêté comme par un mur", () => {
  // A tombe du quai et se balance vers la gauche ; SWAP pendant l'arc : B (sur une console à droite) le rattrape en marchant à
  // gauche. Pousser A vers le pivot raccourcirait son fil : seul le balancement l'en empêche.
  const B = { id: "B", x: 400, y: 480, bodies: ["RUNNER"], pre: "RUNNER" };
  const opts = { len: 300, stations: [A, B], terrain: [PLATFORM, { x: 350, y: 520, w: 100, h: 12 }] };
  const push = deterministic(opts, [...rep(78, RIGHT), SWAP, 0, ...rep(60, LEFT), ...rep(100, 0)]);
  const still = play(opts, [...rep(78, RIGHT), SWAP, 0, ...rep(160, 0)]);
  const track = (r) => r.log.map((l) => l.find((e) => e[0] === 1)).map((a) => [a[1], a[2], a[3], a[4]]);
  assert.deepEqual(track(push), track(still), "trajectoire de A identique, que B marche contre lui ou non");
  let contact = 0;
  for (const l of push.log) {
    const a = l.find((e) => e[0] === 1), b = l.find((e) => e[0] === -1);
    if (a[3] && b[1] === a[1] + 24 * 16) contact++;
  }
  assert.ok(contact >= 3, `B au contact de A pendant ${contact} ticks d'arc`);
  assert.equal(evs(push, "robotHung")[0].x / 16, 320);
});
