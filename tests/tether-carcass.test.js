// CARCASSE RETENUE PAR SON FIL (moteur, 17/12/2026, décision de l'utilisateur après essai sur Pixel 9a) : un robot FIGÉ ou qui se
// BALANCE au bout de son fil laisse une carcasse qui RESTE au bout de ce fil (src/core/tether.js tieCarcass, swing.js mode carcasse).
// FIL DE TOUTE CARCASSE (complément du 17/12/2026) : dans un niveau à fil, toute carcasse garde le fil de sa station ; poussée,
// portée ou qui tombe, elle s'arrête au bout de ce fil comme un robot (arrêt net, axe par axe ; chute arrêtée = balancement).
//
// Une règle = un VÉRIFICATEUR (fonction qui rend null si la règle tient, sinon un message), lancé sur le vrai moteur. Puis les
// DÉFAUTS sont réintroduits pour de vrai : src/core est copié dans un dossier temporaire, le texte du défaut est remis dans la copie
// (le motif doit exister : si le code change, le test casse), et le même vérificateur doit alors ÉCHOUER.
// Niveaux construits EN MÉMOIRE (aucun fichier de niveau n'est modifié).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const CORE = fileURLToPath(new URL("../src/core/", import.meta.url));
const LEVELS = fileURLToPath(new URL("../levels/", import.meta.url));

/** Modules du moteur chargés depuis un dossier `core` (le vrai, ou une copie avec un défaut). */
async function engine(dir) {
  const u = (f) => pathToFileURL(path.join(dir, f)).href;
  const [L, G, I, S, T, P] = await Promise.all(["loader.js", "game.js", "input.js", "state.js", "tether.js", "replay.js"].map((f) => import(u(f))));
  return { ...L, ...G, ...I, ...S, ...T, ...P };
}
const REAL = await engine(CORE);
const MUTANT_DIRS = [];
test.after(() => { for (const d of MUTANT_DIRS) fs.rmSync(d, { recursive: true, force: true }); });   // copies temporaires effacées

/**
 * Copie de src/core avec UN défaut réintroduit : chaque [fichier, texte actuel, texte du défaut] doit exister tel quel.
 * @returns {Promise<Object>} moteur avec le défaut
 */
async function mutant(name, patches) {
  const dir = path.join(os.tmpdir(), `klone-mutant-${process.pid}-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(CORE, dir, { recursive: true, filter: (p) => !/\.mutant-/.test(p) });   // (copies mutantes posées un instant par d'autres tests en parallèle)
  MUTANT_DIRS.push(dir);
  for (const [file, from, to] of patches) {
    const p = path.join(dir, file), src = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");   // fins de ligne Windows
    assert.ok(src.includes(from), `défaut « ${name} » : motif introuvable dans ${file} (le code a changé ?)`);
    fs.writeFileSync(p, src.replace(from, to));
  }
  return engine(dir);
}

const rep = (n, m) => Array(n).fill(m);
const WALLS = [{ x: 0, y: 0, w: 20, h: 720 }, { x: 1260, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: 1240, h: 80 }];
const PLATFORM = { x: 20, y: 400, w: 300, h: 240 };
const A = { id: "A", x: 100, y: 360, bodies: ["RUNNER"], pre: "RUNNER" };
const B = { id: "B", x: 700, y: 600, bodies: ["RUNNER"], pre: "RUNNER" };
/** Salle de 1280 px : plateforme à gauche (bord x 320, haut y 400), station A dessus ; fil de `len` px. */
const room = ({ len = 380, stations = [A], terrain = [PLATFORM], cleaners = [], purgeZones = [], maxCarcasses = 3, budget = 4 } = {}) => ({
  id: "carcasse-retenue", width: 1280, seed: 1, maxCarcasses, stations, budget: { total: budget },
  exit: { x: 1200, y: 100, w: 40, h: 80 }, terrain: [...WALLS, ...terrain], traps: [], triggers: [], plates: [], checkpoints: [],
  purgeZones, cleaners, gravityEvents: [], tether: { length: len },
});
const JANITOR = { id: "j1", behavior: "JANITOR", home: { x: 1000, y: 590 }, speed: 1.75, detectionRadius: 2000, cleanDurationTicks: 60, targetPriority: "CARCASS_ONLY", spawnSafeRadius: 0, activation: { type: "ALWAYS" } };

/** Une vie à A : marcher hors du bord de la plateforme, être retenu par le fil (balancement puis figé), ⏻. */
const life = (E) => [...rep(110, E.INPUT.RIGHT), ...rep(140, 0), E.INPUT.SUICIDE];
/** Attente puis impression à A. */
const print = (E) => [...rep(20, 0), E.INPUT.PRINTER0 | E.INPUT.SELECT0, ...rep(5, 0)];

/** Joue `seq` ; `each(s, level)` après chaque tick. */
function run(E, opts, seq, each = () => {}) {
  const level = E.buildLevel(room(opts)), s = E.createGame(level, []), ev = [];
  for (const m of seq) { E.stepGame(s, level, m, ev); each(s, level); }
  return { level, s, ev };
}
const keys = (c) => Object.keys(c).sort().join();
const BASE = "bornTick,chassis,claimedBy,h,id,immuneUntilTick,mass,phase,phaseEndTick,purgeable,pushable,vy,w,x,y";

// ------------------------------------------------------------------ vérificateurs (null = la règle tient)

/** Carcasse RETENUE : tuée figée au bout du fil, elle reste à (320 ; 550,6875) avec son fil et ses coins, à chaque tick. */
function checkHeld(E) {
  let moved = 0, first = null;
  const r = run(E, {}, [...life(E), ...print(E), ...rep(300, 0)], (s) => {
    const c = s.carcasses[0];
    if (!c) return;
    if (first && (c.x !== first[0] || c.y !== first[1])) moved++;
    if (!first) first = [c.x, c.y];
  });
  const c = r.s.carcasses[0];
  if (!c) return "aucune carcasse";
  if (moved) return `la carcasse a bougé ${moved} tick(s)`;
  if (c.x !== 320 * 16 || c.y !== 550.6875 * 16) return `position ${c.x / 16} ; ${c.y / 16}`;
  if (c.tie !== 0 || c.hung !== true) return `tie ${c.tie}, hung ${c.hung}`;
  if (JSON.stringify(c.wrap) !== "[[6,1]]") return `coins enroulés ${JSON.stringify(c.wrap)}`;
  if (E.ropeLength(r.s, r.level, c) !== 380 * 16) return `fil de ${E.ropeLength(r.s, r.level, c) / 16} px`;
  if (keys(c) !== [...BASE.split(","), "hung", "tie", "wrap"].sort().join()) return `champs ${keys(c)}`;
  return null;
}

/** Tuée EN PLEIN balancement : la carcasse FINIT SON ARC et se fige au même point de repos que le robot vivant. */
function checkArc(E) {
  const { RIGHT, SUICIDE, PRINTER0, SELECT0 } = E.INPUT;
  const alive = run(E, { len: 420 }, [...rep(110, RIGHT), ...rep(300, 0)]);
  const h = alive.ev.find((e) => e.type === "robotHung");
  let over = 0;
  const r = run(E, { len: 420 }, [...rep(94, RIGHT), SUICIDE, ...rep(30, 0), PRINTER0 | SELECT0, ...rep(300, 0)], (s, level) => {
    for (const c of s.carcasses) if (E.ropeLength(s, level, c) > level.tether.length) over++;
  });
  const c = r.s.carcasses[0], ch = r.ev.find((e) => e.type === "carcassHung");
  if (!c) return "aucune carcasse";
  if (over) return `fil au-delà de Lmax ${over} tick(s)`;
  if (!ch) return "pas d'événement carcassHung : l'arc n'a pas été joué";
  if (c.x !== h.x || c.y !== h.y) return `repos de la carcasse ${c.x / 16} ; ${c.y / 16} ≠ repos du robot vivant ${h.x / 16} ; ${h.y / 16}`;
  if (ch.swingTicks !== h.swingTicks) return `arc de ${ch.swingTicks} ticks ≠ ${h.swingTicks}`;
  if ("vx" in c || "swing" in c || "facing" in c || "onGround" in c) return `champs qui traînent : ${keys(c)}`;
  return null;
}

/**
 * Un robot qui marche contre la carcasse retenue est ARRÊTÉ ; elle ne bouge pas. Elle pend EN L'AIR LIBRE sous une étagère (rien
 * derrière elle : poussée, elle glisserait).
 */
function checkNotPushed(E) {
  const { RIGHT, LEFT, SUICIDE } = E.INPUT;
  const stations = [{ id: "L", x: 420, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 900, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }];
  const r = run(E, { len: 400, stations, terrain: [{ x: 400, y: 300, w: 120, h: 20 }] }, [...rep(60, RIGHT), ...rep(400, 0), SUICIDE, ...rep(5, 0), ...rep(200, LEFT)]);
  const c = r.s.carcasses[0];
  if (!c || c.x !== 508 * 16 || c.y !== 589.8125 * 16) return `carcasse déplacée : ${c && c.x / 16} ; ${c && c.y / 16}`;
  if (r.s.robot.x !== 532 * 16) return `robot B arrêté à ${r.s.robot.x / 16}`;
  return null;
}

/**
 * Un Nettoyeur ne vise JAMAIS une carcasse qui a un fil (`tie`) : ni la retenue, ni celle posée au sol (dans un niveau à fil,
 * toutes en ont un). Le même Nettoyeur nettoie une carcasse de la même salle SANS fil (contrôle).
 */
function checkNotCleaned(E) {
  const { RIGHT, SUICIDE, PRINTER0, SELECT0 } = E.INPUT;
  const targeted = new Set();
  const r = run(E, { len: 420, stations: [A, B], cleaners: [JANITOR] },
    [...rep(110, RIGHT), ...rep(140, 0), SUICIDE, ...rep(3, 0), ...rep(60, RIGHT), SUICIDE, ...rep(10, 0), PRINTER0 | SELECT0, ...rep(1200, 0)],
    (s) => { for (const c of s.cleaners) if (c.targetId) targeted.add(c.targetId); });
  if (r.s.carcasses.length !== 2 || r.s.carcasses.some((c) => c.tie === undefined)) return `carcasses : ${r.s.carcasses.map(keys).join(" / ")}`;
  if (r.s.carcasses.some((c) => targeted.has(c.id))) return "le Nettoyeur a visé une carcasse qui a un fil";
  if (r.ev.some((e) => e.type === "carcassDestroyed" && e.reason === "CLEANER")) return "une carcasse qui a un fil a été nettoyée";
  // contrôle : même salle sans fil (stations seules), la carcasse posée au sol EST nettoyée
  const { tether, ...noRope } = room({ len: 420, stations: [A, B], cleaners: [JANITOR] }), lv = E.buildLevel(noRope), s = E.createGame(lv, []), ev = [];
  for (const m of [...rep(60, RIGHT), SUICIDE, ...rep(1200, 0)]) E.stepGame(s, lv, m, ev);
  if (!ev.some((e) => e.type === "carcassDestroyed" && e.reason === "CLEANER")) return "contrôle : sans fil, le Nettoyeur ne nettoie rien (scène invalide)";
  return null;
}

/** Niveaux SANS fil : aucun champ du fil sur les carcasses (solutions déclarées + une partie avec ⏻ dans chaque niveau à stations). */
function checkNoFields(E) {
  const bad = [];
  for (const f of fs.readdirSync(LEVELS).filter((n) => n.endsWith(".json") && n !== "campaign.json")) {
    const raw = JSON.parse(fs.readFileSync(path.join(LEVELS, f), "utf8"));
    if ((raw.tether || (raw.stations || []).some((st) => typeof st.tether === "number"))) continue;   // fil par station : une station à fil suffit
    const streams = raw.declaredSolution ? [E.unrle(raw.declaredSolution)] : [];
    if (raw.stations) streams.push([...rep(30, E.INPUT.RIGHT), E.INPUT.SUICIDE, ...rep(20, 0), E.INPUT.PRINTER0 | E.INPUT.SELECT0, ...rep(60, E.INPUT.RIGHT), E.INPUT.SUICIDE, ...rep(40, 0)]);
    for (const st of streams) {
      const level = E.buildLevel(raw), s = E.createGame(level, []);
      for (const m of st) {
        E.stepGame(s, level, m, []);
        const c = s.carcasses.find((k) => ["tie", "wrap", "hung", "swing", "vx"].some((x) => x in k));
        if (c) { bad.push(`${f} tick ${s.tick} : ${keys(c)}`); break; }
      }
    }
  }
  return bad.length ? bad.slice(0, 3).join(" ; ") : null;
}

/** Sol plat, station A au sol en x 100, fil de 200 px : carcasse tuée en x 149, poussée par le robot suivant. */
const FLOOR_A = { id: "A", x: 100, y: 600, bodies: ["RUNNER"], pre: "RUNNER" };
/** Poussée au sol : la carcasse s'arrête EXACTEMENT au bout de son fil (x 300, 200 px), puis ne bouge plus ; le robot non plus. */
function checkPushLimit(E) {
  const { RIGHT, LEFT, SUICIDE, PRINTER0, SELECT0 } = E.INPUT, xs = [];
  const r = run(E, { len: 200, stations: [FLOOR_A], terrain: [] }, [...rep(14, RIGHT), ...rep(6, 0), SUICIDE, ...rep(10, 0), PRINTER0 | SELECT0, ...rep(40, 0), ...rep(200, RIGHT)],
    (s) => { if (s.robot && s.carcasses[0] && s.phase === "PLAYING") xs.push([s.carcasses[0].x, s.robot.x]); });
  const c = r.s.carcasses[0], L = E.ropeLength(r.s, r.level, c);
  if (c.x !== 300 * 16 || L !== 200 * 16) return `carcasse à x ${c.x / 16}, fil ${L / 16} px`;
  const stop = xs.findIndex((p) => p[0] === c.x), after = xs.slice(stop);
  if (after.some((p) => p[0] !== c.x) || after.slice(2).some((p) => p[1] !== after[2][1])) return "tremblement après l'arrêt";
  return null;
}
/** Poussée hors d'un rebord : la chute est arrêtée par le fil, la carcasse se BALANCE puis est figée ; jamais au-delà de Lmax. */
function checkFallSwing(E) {
  const { RIGHT, SUICIDE, PRINTER0, SELECT0 } = E.INPUT;
  let over = 0;
  const r = run(E, { len: 360, stations: [{ id: "A", x: 60, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }] },
    [...rep(40, RIGHT), SUICIDE, ...rep(10, 0), PRINTER0 | SELECT0, ...rep(40, 0), ...rep(80, RIGHT), ...rep(200, 0)],
    (s, level) => { for (const k of s.carcasses) if (E.ropeLength(s, level, k) > level.tether.length) over++; });
  const c = r.s.carcasses[0], sw = r.ev.find((e) => e.type === "carcassSwing"), h = r.ev.find((e) => e.type === "carcassHung");
  if (over) return `fil au-delà de Lmax ${over} tick(s)`;
  if (!sw || !h) return "ni balancement ni repos";
  if (c.x !== 320 * 16 || c.y !== 490.625 * 16 || !c.hung) return `carcasse ${c.x / 16} ; ${c.y / 16}`;
  return null;
}
/** Portée par un autre robot qui s'éloigne : la carcasse est retenue au bout de son fil (160 px), son support glisse dessous. */
function checkCarryLimit(E) {
  const { RIGHT, SUICIDE } = E.INPUT;
  const stations = [{ id: "A", x: 200, y: 560, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "B", x: 220, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }];
  const xs = [];
  const r = run(E, { len: 160, stations, terrain: [{ x: 160, y: 600, w: 40, h: 40 }] }, [...rep(8, RIGHT), ...rep(20, 0), SUICIDE, ...rep(5, 0), ...rep(120, RIGHT)],
    (s) => { if (s.carcasses[0]) xs.push(s.carcasses[0].x); });
  const c = r.s.carcasses[0], L = E.ropeLength(r.s, r.level, c);
  if (c.x !== 360 * 16 || L !== 160 * 16) return `carcasse à x ${c.x / 16}, fil ${L / 16} px`;
  if (xs.slice(xs.indexOf(c.x)).some((x) => x !== c.x)) return "tremblement après l'arrêt";
  return null;
}

/**
 * Tuée en plein arc avec un fil assez long pour toucher le sol (440 px) : la carcasse finit son arc, SE POSE au sol (événement
 * carcassLanded) et redevient une carcasse au sol ordinaire (fil gardé, ni hung ni swing) : on peut la pousser.
 */
function checkLanded(E) {
  const { RIGHT, SUICIDE, PRINTER0, SELECT0, LEFT } = E.INPUT;
  const r = run(E, { len: 440 }, [...rep(92, RIGHT), SUICIDE, ...rep(30, 0), PRINTER0 | SELECT0, ...rep(60, 0)]);
  const c = r.s.carcasses[0];
  if (!r.ev.some((e) => e.type === "carcassLanded")) return "pas d'événement carcassLanded";
  if (c.hung || c.swing || c.tie !== 0 || c.x !== 378.5 * 16 || c.y + c.h !== 640 * 16) return `carcasse ${keys(c)} en ${c.x / 16} ; ${c.y / 16}`;
  return null;
}

// ------------------------------------------------------------------ règles (vrai moteur)

test("carcasse RETENUE : tuée figée au bout de son fil, elle reste à (320 ; 550,6875), fil de 380 px et coin enroulé, 300 ticks après la réimpression", () => {
  assert.equal(checkHeld(REAL), null);
  // champs : seulement tie, wrap, hung en plus d'une carcasse ordinaire ; une carcasse tuée AU SOL garde son fil (tie) et tombe
  const E = REAL, r = run(E, { len: 420, stations: [A, B] }, [...rep(110, E.INPUT.RIGHT), ...rep(190, 0), E.INPUT.SUICIDE, ...rep(5, 0), ...rep(20, E.INPUT.LEFT), E.INPUT.SUICIDE, ...rep(30, 0)]);
  const [held, plain] = r.s.carcasses;
  assert.equal(keys(held), [...BASE.split(","), "hung", "tie", "wrap"].sort().join());
  assert.equal(keys(plain), [...BASE.split(","), "tie"].sort().join(), "tuée au sol : son fil (station B), ni coin ni retenue");
  assert.deepEqual([plain.tie, plain.y + plain.h], [1, 640 * 16], "elle est posée au sol");
});

test("tuée EN PLEIN balancement : la carcasse finit son arc (32 ticks) et se fige au point de repos du robot vivant (320 ; 590,75)", () => {
  assert.equal(checkArc(REAL), null);
  // pendant l'attente (aucun robot, monde figé) l'arc est en pause ; il reprend dès l'impression
  const E = REAL, { RIGHT, SUICIDE } = E.INPUT;
  const r = run(E, { len: 420 }, [...rep(94, RIGHT), SUICIDE, ...rep(30, 0)]);
  const c = r.s.carcasses[0];
  assert.deepEqual([r.s.phase, c.tie, Array.isArray(c.swing), c.x / 16, c.y / 16], ["WAITING", 0, true, 387.875, 575.3125]);
});

test("une carcasse retenue n'est PAS poussée : pendue en l'air libre sous une étagère, le robot B qui marche contre elle est arrêté à x 532", () => {
  assert.equal(checkNotPushed(REAL), null);
});

test("aucune carcasse d'un niveau à fil n'est nettoyable (retenue ou au sol, 1 200 ticks) ; sans fil, le même Nettoyeur nettoie", () => {
  assert.equal(checkNotCleaned(REAL), null);
});

test("éviction par le quota : la carcasse retenue s'efface 30 ticks SUR PLACE, avec son fil, puis disparaît", () => {
  const E = REAL, track = new Map();   // par tick (pendant l'attente le monde est figé, le tick ne change pas)
  const r = run(E, { maxCarcasses: 2 }, [...life(E), ...print(E), ...life(E), ...print(E), ...life(E), ...print(E), ...rep(40, 0)], (s, level) => {
    const c = s.carcasses.find((k) => k.id === 2);
    if (c && c.phase === "DISSOLVING") track.set(s.tick, [c.x, c.y, c.tie, c.hung, E.ropeLength(s, level, c)]);
  });
  const d = r.ev.find((e) => e.type === "carcassDissolving" && e.id === 2), x = r.ev.find((e) => e.type === "carcassDestroyed" && e.id === 2);
  assert.deepEqual([d.reason, x.reason, x.tick - d.tick], ["QUOTA", "QUOTA", 30]);
  assert.equal(track.size, 30, "30 ticks de fondu (en pause pendant l'attente, monde figé : il reprend à l'impression)");
  assert.ok([...track.values()].every((t) => JSON.stringify(t) === JSON.stringify([320 * 16, 550.6875 * 16, 0, true, 380 * 16])), "immobile, retenue, fil tendu pendant tout le fondu");
  assert.deepEqual(r.s.carcasses.map((c) => [c.id, c.tie, c.hung]), [[4, 0, true], [6, 0, true]], "les deux autres restent retenues");
});

test("zone de purge : la carcasse retenue se dissout sur place (48 ticks), avec son fil", () => {
  const E = REAL, P = { id: "p", rect: { x: 300, y: 560, w: 100, h: 80 }, dissolveDelayTicks: 48 };
  const r = run(E, { len: 420, purgeZones: [P] }, [...life(E), ...print(E), ...rep(100, 0)]);
  const d = r.ev.find((e) => e.type === "carcassDissolving"), x = r.ev.find((e) => e.type === "carcassDestroyed");
  assert.deepEqual([d.reason, x.reason, x.tick - d.tick, r.s.carcasses.length], ["PURGE", "PURGE", 48, 0]);
});

test("plusieurs carcasses d'une même station : chacune son fil et ses coins ; elles s'appuient l'une contre l'autre en escalier", () => {
  const E = REAL;
  const r = run(E, {}, [...life(E), ...print(E), ...life(E), ...print(E), ...life(E), ...print(E), ...rep(60, E.INPUT.RIGHT)]);
  assert.deepEqual(r.s.carcasses.map((c) => [c.x / 16, c.y / 16, c.tie, c.hung, JSON.stringify(c.wrap)]),
    [[320, 550.6875, 0, true, "[[6,1]]"], [344, 547.25, 0, true, "[[6,1]]"], [368, 540.25, 0, true, "[[6,1]]"]]);
  for (const c of r.s.carcasses) assert.ok(E.ropeLength(r.s, r.level, c) <= 380 * 16, "chaque fil tient dans Lmax");
  assert.equal(new Set(r.s.carcasses.map((c) => c.wrap)).size, 3, "trois listes de coins distinctes (copies, pas partagées)");
});

test("nouveau robot imprimé à la même station : SON fil, indépendant de celui de la carcasse", () => {
  const E = REAL, { RIGHT, LEFT } = E.INPUT, log = [];
  const r = run(E, {}, [...life(E), ...print(E), ...rep(40, RIGHT), ...rep(40, LEFT)], (s, level) => {
    const c = s.carcasses[0];
    if (s.robot && c) log.push([JSON.stringify(c.wrap), E.ropeLength(s, level, c), s.robot.wrap ? 1 : 0]);
  });
  const c = r.s.carcasses[0], bot = r.s.robot;
  assert.equal(r.s.stations[0].robot, bot.id, "le nouveau robot occupe la station A");
  assert.ok(log.every((l) => l[0] === "[[6,1]]" && l[1] === 380 * 16), "le fil de la carcasse ne bouge pas quand le robot marche");
  assert.equal(bot.wrap, undefined, "le robot sur la plateforme : fil droit, sans coin");
  const route = E.ropeRoute(r.s, r.level, bot);
  assert.deepEqual([route.path.length, route.path[0]], [2, E.ropeRoute(r.s, r.level, c).path[0]], "même accroche, chemin propre");
});

test("redémarrage : plus aucune carcasse ni fil de carcasse", () => {
  const E = REAL, r = run(E, {}, [...life(E), ...print(E)]);
  assert.equal(r.s.carcasses.length, 1);
  const s2 = E.restartLevel(r.level, []);
  assert.deepEqual([s2.carcasses.length, s2.deaths], [0, 0]);
});

test("déterminisme : même partie, même état ; un clone pris EN PLEIN arc de la carcasse finit à l'identique", () => {
  const E = REAL, { RIGHT, SUICIDE, PRINTER0, SELECT0 } = E.INPUT;
  const seq = [...rep(94, RIGHT), SUICIDE, ...rep(10, 0), PRINTER0 | SELECT0, ...rep(8, 0)], tail = rep(200, 0);
  const a = run(E, { len: 420 }, [...seq, ...tail]), b = run(E, { len: 420 }, [...seq, ...tail]);
  assert.equal(E.hashState(a.s), E.hashState(b.s));
  const m = run(E, { len: 420 }, seq);
  assert.ok(m.s.carcasses[0].swing, "clone pris pendant l'arc");
  const c = E.cloneState(m.s);
  for (const k of tail) E.stepGame(c, m.level, k, []);
  assert.equal(E.hashState(c), E.hashState(a.s));
});

test("carcasse AU SOL poussée : arrêtée net au bout de son fil (x 300, fil de 200 px), sans tremblement ; le robot recule ensuite librement", () => {
  assert.equal(checkPushLimit(REAL), null);
});

test("carcasse au sol poussée hors d'un rebord : chute arrêtée par son fil, BALANCEMENT puis figée (320 ; 490,625), retenue", () => {
  assert.equal(checkFallSwing(REAL), null);
});

test("carcasse PORTÉE par un robot qui s'éloigne (deux stations) : retenue au bout de son fil (x 360, 160 px), son support glisse dessous", () => {
  assert.equal(checkCarryLimit(REAL), null);
});

test("tuée en plein arc, la carcasse qui SE POSE au sol redevient une carcasse au sol ordinaire (fil gardé, ni figée ni retenue)", () => {
  assert.equal(checkLanded(REAL), null);
});

test("niveaux SANS fil : aucun champ du fil sur une carcasse (solutions déclarées, et une partie avec ⏻ dans chaque niveau à stations)", () => {
  assert.equal(checkNoFields(REAL), null);
});

// ------------------------------------------------------------------ défauts réintroduits : chaque vérificateur doit les voir

const TIE_GUARD = "  if (!level || !level.tether || !state.stations) return;\n";
const DEFECTS = [
  ["carcasse qui tombe", checkHeld, [["carcasses.js", "    if (c.tie !== undefined && (c.hung || c.swing)) { if (c.swing) stepSwing(state, level, c, CARCASS_SWING, events, true); continue; }\n", ""]]],
  ["fil non conservé", checkHeld, [["tether.js", TIE_GUARD, "  return;\n"]]],
  ["wrap perdu", checkHeld, [["tether.js", "  if (robot.wrap) carcass.wrap = robot.wrap.map((w) => w.slice());\n", ""]]],
  // défaut : le fil posé sur toute carcasse d'un niveau à STATIONS, même sans fil
  ["champs sur un niveau sans fil", checkNoFields, [["tether.js", TIE_GUARD, "  if (!state.stations) return;\n"], ["tether.js", "  if (i < 0 || stationTether(level, i) === null) return;               // station sans fil : carcasse libre, sans fil gris\n", "  if (i < 0) return;\n"]]],
  ["carcasse nettoyable", checkNotCleaned, [["cleaners.js", "return c.tie === undefined && c.purgeable", "return c.purgeable"]]],
  ["arc non terminé (figée sur place)", checkArc, [["tether.js", "  if (robot.hung) carcass.hung = true;\n  else if (robot.swing) { carcass.swing = robot.swing.slice(); carcass.vx = robot.vx; carcass.vy = robot.vy; }\n", "  if (robot.hung || robot.swing) carcass.hung = true;\n"]]],
  ["carcasse poussée", checkNotPushed, [["carcasses.js", "blocker.loop || blocker.hung || blocker.swing ||", "blocker.loop ||"]]],
  ["carcasse poussée au-delà de son fil", checkPushLimit, [["carcasses.js", "(isIdle || (isCarcass && blocker.tie !== undefined)) && level.tether", "isIdle && level.tether"]]],
  ["chute non arrêtée par le fil", checkFallSwing, [["carcasses.js", "    const dy = tetherDy(state, level, c, c.vy);\n", "    const dy = c.vy;\n"]]],
  ["carcasse posée figée (bloc au sol)", checkLanded, [["swing.js", "      events.push({ type: \"carcassLanded\", tick: state.tick, id: robot.id, x: robot.x, y: robot.y });\n", "      robot.hung = true;\n"]]],
  ["carcasse portée au-delà de son fil", checkCarryLimit, [["squad.js", "(k >= 0 || b === state.robot || b.tie !== undefined)", "(k >= 0 || b === state.robot)"]]],
];
for (const [name, check, patches] of DEFECTS) {
  test(`défaut réintroduit « ${name} » : le vérificateur le voit`, async () => {
    const msg = check(await mutant(name.replace(/\W+/g, "-"), patches));
    assert.ok(msg, `le défaut « ${name} » passe inaperçu`);
  });
}
