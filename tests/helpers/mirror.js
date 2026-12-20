// SYMÉTRIE MIROIR (gravité signée, 19/12/2026) : une salle retournée verticalement, gravité inversée partout, jouée avec les
// MÊMES touches, doit donner à chaque tick le miroir exact de l'original (x égal, y' = H − y − h, vy' = −vy).
const H = 720;
const flipRect = (r) => ({ ...r, y: H - r.y - r.h });
const flipBox = (p) => ({ ...p, y: H - p.y - 40 });                    // boîte de référence 24 × 40 (départ, robots posés, stations)
const flipFacing = (f) => (f === "DOWN" ? "UP" : "DOWN");

/**
 * La salle retournée verticalement (hauteur 720), gravité inversée à chaque imprimante.
 * @param {Object} j Niveau brut.
 * @returns {Object}
 */
export function mirrorLevel(j) {
  const m = JSON.parse(JSON.stringify(j));
  delete m.view;
  m.terrain = m.terrain.map(flipRect);
  m.exit = { ...flipRect(m.exit), facing: flipFacing(m.exit.facing) };
  if (m.entry) m.entry = { ...flipBox(m.entry), gravity: -1 };
  if (m.squad) m.squad = m.squad.map(flipBox);
  if (m.stations) m.stations = m.stations.map((s) => ({ ...flipBox(s), gravity: -1 }));
  m.checkpoints = (m.checkpoints || []).map((c) => ({ ...c, rect: flipRect(c.rect), spawn: flipBox(c.spawn), gravity: -1 }));
  m.plates = (m.plates || []).map((p) => ({ ...p, rect: flipRect(p.rect), facing: flipFacing(p.facing) }));
  m.traps = (m.traps || []).map((t) => {
    const u = { ...t, rect: t.rect && flipRect(t.rect), params: { ...(t.params || {}) } };
    if (t.type === "SPIKES" || t.type === "PORTAL") u.params.facing = flipFacing(t.params && t.params.facing);
    if (t.type === "INVERTER") u.params.dir = (t.params && t.params.dir) === "DOWN" ? "UP" : "DOWN";   // pastille au sol ↔ au plafond
    if (t.type === "DOOR" && !(t.params && t.params.side)) u.params.closeFrom = (t.params && t.params.closeFrom) === "BOTTOM" ? "TOP" : "BOTTOM";
    return u;
  });
  for (const k of ["purgeZones", "triggers"]) m[k] = (m[k] || []).map((z) => ({ ...z, rect: flipRect(z.rect) }));
  return m;
}

/** ◀ ↔ ▶ (bits 1 et 2, src/core/input.js). */
const swapLR = (m) => (m & ~3) | (m & 1 ? 2 : 0) | (m & 2 ? 1 : 0);
const bodies = (s) => [...(s.robot ? [s.robot] : []), ...(s.others || []), ...s.carcasses];
const FIELDS = ["chassis", "crush", "cv", "slip", "hung", "swing", "tie", "alive"];
/** Boucle enregistrée vue dans le miroir : positions [x, y, x, y…] avec y retourné. */
const mirrorLoop = (l, h) => l && { ...l, p: l.p.map((v, i) => (i % 2 ? H * 16 - v - h : v)) };

/**
 * Joue la salle et son miroir côte à côte avec le moteur `E` ; renvoie le premier écart (ou null) et des compteurs.
 * @param {Object} E Moteur (tests/helpers/mutant.js).
 * @param {Object} j Niveau brut.
 * @param {number[]} inputs Touches, une par tick.
 */
export function compareMirror(E, j, inputs) {
  const A = E.buildLevel(j), B = E.buildLevel(mirrorLevel(j)), a = E.createGame(A, []), b = E.createGame(B, []);
  const seen = { swing: 0, hung: 0, deaths: 0, crush: 0, swaps: 0, loops: 0, riders: 0, portalPiles: 0 };
  const check = (t) => {
    for (const k of ["phase", "tick", "deaths", "printer"]) if (a[k] !== b[k]) return `tick ${t} : ${k} ${a[k]} / ${b[k]}`;
    if (a.gravityDir !== -b.gravityDir) return `tick ${t} : gravityDir ${a.gravityDir} / ${b.gravityDir}`;
    const ma = new Map(bodies(a).map((x) => [x.id, x])), mb = new Map(bodies(b).map((x) => [x.id, x]));
    if (ma.size !== mb.size) return `tick ${t} : ${ma.size} corps / ${mb.size}`;
    for (const [id, x] of ma) {
      const y = mb.get(id);
      if (!y) return `tick ${t} : corps ${id} absent du miroir`;
      const d = [];
      if (x.x !== y.x) d.push(`x ${x.x} / ${y.x}`);
      if (H * 16 - x.y - x.h !== y.y) d.push(`y miroir ${H * 16 - x.y - x.h} / ${y.y}`);
      if ((x.vy || 0) !== -(y.vy || 0)) d.push(`vy ${x.vy} / ${y.vy}`);
      if ((x.vx || 0) !== (y.vx || 0)) d.push(`vx ${x.vx} / ${y.vx}`);
      if (!!x.onGround !== !!y.onGround) d.push(`onGround ${x.onGround} / ${y.onGround}`);
      for (const f of FIELDS) if (JSON.stringify(x[f]) !== JSON.stringify(y[f])) d.push(`${f} ${JSON.stringify(x[f])} / ${JSON.stringify(y[f])}`);
      if (JSON.stringify(mirrorLoop(x.loop, x.h)) !== JSON.stringify(y.loop)) d.push("boucle (positions en miroir)");
      if (d.length) return `tick ${t} : corps ${id} : ${d.join(", ")}`;
    }
    return null;
  };
  let first = check(0);
  for (let t = 0; t < inputs.length && !first; t++) {
    const ea = [];
    // COMMANDES INVERSÉES EN GRAVITÉ INVERSÉE (20/12/2026) : le miroir a toujours la gravité opposée, ◀ ▶ y sont donc lus à
    // l'inverse ; on lui donne ◀ ▶ échangés pour que le robot aille du même côté de l'écran
    E.stepGame(a, A, inputs[t], ea); E.stepGame(b, B, swapLR(inputs[t]), []);
    for (const e of ea) {
      if (e.type === "robotSwing" || e.type === "carcassSwing") seen.swing++;
      if (e.type === "robotHung" || e.type === "carcassHung") seen.hung++;
      if (e.type === "robotDied") { seen.deaths++; if (e.cause === "CRUSH") seen.crush++; }
      if (e.type === "robotSwitched") seen.swaps++;
    }
    if (bodies(a).some((x) => x.loop)) seen.loops++;
    if (bodies(a).some((x) => x.cv)) seen.riders++;
    if (a.transit && a.transit.riders) seen.portalPiles++;
    first = check(t + 1);
  }
  return { first, seen };
}

/**
 * Touches aléatoires à graine fixe : course, saut, SWAP, ⏻, impression (station et corps), REC.
 * @param {number} seed
 * @param {number} n Nombre de ticks.
 * @param {Object} INPUT Bits des touches.
 * @param {number} [stations=1]
 */
export function randomInputs(seed, n, INPUT, stations = 1) {
  let s = seed; const rnd = (k) => { s = (s * 1103515245 + 12345) % 2147483648; return s % k; };
  const out = []; let cur = 0, left = 0;
  const M = [INPUT.RIGHT, INPUT.LEFT, INPUT.RIGHT | INPUT.JUMP, INPUT.LEFT | INPUT.JUMP, INPUT.JUMP, 0];
  for (let t = 0; t < n; t++) {
    if (left-- <= 0) { cur = M[rnd(M.length)]; left = 1 + rnd(30); }
    let m = cur;
    const r = rnd(100);
    if (r < 3) m |= INPUT.SWAP; else if (r < 4) m = INPUT.SUICIDE; else if (r < 9) m |= (INPUT.PRINTER0 << rnd(stations)) | (INPUT.SELECT0 << rnd(2));
    // REC peut tomber dans le même tick qu'un SWAP, un ⏻ ou une impression (REC est traité avant le SWAP depuis le 19/12/2026)
    if (rnd(60) === 0) m |= INPUT.REC;
    out.push(m);
  }
  return out;
}
