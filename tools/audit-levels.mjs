// OUTIL DE DÉVELOPPEMENT (lecture seule) : audit des niveaux de la campagne (lisibilité, morts minimales, bot naïf).
// Résultats commentés : docs/AUDIT-NIVEAUX.md. Ne modifie aucun fichier.
// Usage : node tools/audit-levels.mjs [id...]   (une ligne JSON par niveau sur la sortie standard)
import fs from "node:fs";
import { buildLevel } from "../src/core/loader.js";
import { createGame, stepGame } from "../src/core/game.js";
import { INPUT } from "../src/core/input.js";
import { collectSolids, rectsOverlap } from "../src/core/physics.js";
import { LAYER } from "../src/core/layers.js";
import { solveLife, goals } from "./solver.js";

const campaign = JSON.parse(fs.readFileSync(new URL("../levels/campaign.json", import.meta.url), "utf8"));
const ids = process.argv.length > 2 ? process.argv.slice(2) : campaign.order;

/** Lisibilité : tout ce que la charte interdit ou doit faire vérifier. */
function staticAudit(raw) {
  const out = [];
  const trapType = (id) => (raw.traps || []).find((t) => t.id === id)?.type || "?";
  for (const [i, r] of (raw.terrain || []).entries()) if (r.hidden) out.push(`bloc caché terrain[${i}]`);
  for (const t of raw.traps || []) if (t.hidden) out.push(`piège CACHÉ ${t.type} « ${t.id} »`);
  for (const p of raw.plates || []) if (p.hidden) out.push(`bouton caché ${p.kind || "PLATE"} « ${p.id} » (sans danger en soi)`);
  for (const tr of raw.triggers || []) out.push(`zone invisible « ${tr.id} » -> ${(tr.trapIds || []).map((id) => `${trapType(id)} « ${id} »`).join(", ")}`);
  for (const t of raw.traps || []) if (t.type === "GRAVITY_FLIP") out.push(`inversion de gravité « ${t.id} » (déclenchée par zone : peut arriver en plein saut)`);
  for (const t of raw.traps || []) if (t.type === "CRUMBLE") out.push(`sol qui s'effondre « ${t.id} » (dessiné fissuré : visible)`);
  for (const t of raw.traps || []) if (t.type === "LASER" && !(t.params && t.params.always)) out.push(`laser non permanent « ${t.id} » (s'allume sur déclencheur, avec préavis)`);
  for (const c of raw.cleaners || []) if (c.activation && c.activation.type === "TRIGGER") out.push(`${c.behavior} « ${c.id} » activé par zone invisible`);
  return out;
}

/** Peut-on finir avec 0 mort ? « oui » (solution trouvée), « non » (tout exploré), « ? » (budget épuisé). */
function zeroDeath(level) {
  const st = createGame(level, []);
  const r = solveLife({ state: st, level, goal: goals.exit(), maxNodes: 300000 });
  return r.inputs ? "oui" : r.exhausted ? "non" : "?";
}

/**
 * BOT NAÏF (définition validée le 12/12/2026) : il court vers la sortie et saute (saut complet) à chaque bord ou obstacle ;
 * bloqué 3 s sans progresser, il s'autodétruit sur place ; il recommence avec le corps suivant. Au plus 12 vies, 150 s.
 */
function naiveBot(level) {
  const st = createGame(level, []);
  const ex = level.exit.x + level.exit.w / 2;
  let prev = 0, bestX = null, stuckSince = 0, lifeId = -1, t = 0;
  const dangers = level.traps.filter((k) => k.type === "SPIKES" || k.type === "LASER");
  while (st.phase !== "WON" && st.phase !== "LOST" && t < 150 * 60 && st.deaths <= 12) {   // LOST : équipe finie épuisée
    const r = st.robot; let inp = 0;
    if (r) {
      if (r.id !== lifeId) { lifeId = r.id; bestX = null; stuckSince = t; }
      const cx = r.x + r.w / 2, dir = ex > cx + 8 * 16 ? 1 : ex < cx - 8 * 16 ? -1 : 0;
      inp = dir > 0 ? INPUT.RIGHT : dir < 0 ? INPUT.LEFT : 0;
      const solids = collectSolids(level, st, LAYER.ROBOT);
      const fx = dir >= 0 ? r.x + r.w : r.x - 2 * 16;
      const below = { x: fx, y: r.y + r.h, w: 2 * 16, h: 2 * 16 };                     // sol devant les pieds
      const ahead = { x: dir >= 0 ? r.x + r.w : r.x - 6 * 16, y: r.y + 4 * 16, w: 6 * 16, h: r.h - 8 * 16 }; // mur juste devant
      const zone = { x: dir >= 0 ? r.x + r.w : r.x - 40 * 16, y: r.y - 8 * 16, w: 40 * 16, h: r.h + 16 * 16 }; // danger à moins de 40 px
      const edge = r.onGround && !solids.some((o) => rectsOverlap(below, o));
      const wall = r.onGround && solids.some((o) => rectsOverlap(ahead, o));
      const danger = r.onGround && dangers.some((k) => rectsOverlap(zone, k.rect));
      if (dir !== 0 && (edge || wall || danger)) inp |= INPUT.JUMP;
      if ((prev & INPUT.JUMP) && !r.onGround && r.vy * st.gravityDir < 0) inp |= INPUT.JUMP;   // saut complet
      const prog = dir >= 0 ? cx : -cx;
      if (bestX === null || prog > bestX + 4 * 16) { bestX = prog; stuckSince = t; }
      if (t - stuckSince > 180) inp = INPUT.SUICIDE;
    }
    stepGame(st, level, inp, []); prev = inp; t++;
  }
  return { won: st.phase === "WON", deaths: st.deaths, seconds: +(t / 60).toFixed(1) };
}

for (const id of ids) {
  const raw = JSON.parse(fs.readFileSync(new URL(`../levels/${id}.json`, import.meta.url), "utf8"));
  const level = buildLevel(raw);
  const res = { id, name: raw.name, difficulty: raw.difficulty, planned: raw.sacrificesRequired, roster: level.roster, flags: staticAudit(raw) };
  res.zero = raw.sacrificesRequired === 0 ? "oui (solution enregistrée)" : zeroDeath(level);
  res.naive = naiveBot(level);
  console.log(JSON.stringify(res));
}
