// RÈGLES D'EXCLUSION ET TABLE DES OPTIONS (src/editor/core/rules.js, options.js ; étape 3, docs/ETUDE-EDITEUR.md §3 et §7.8).
// Pour CHAQUE règle, sur de petits niveaux construits en mémoire :
//  - la combinaison GRISÉE est bien grisée, et le chargeur la REFUSE quand on la force ;
//  - la combinaison PERMISE n'est pas grisée, et le chargeur l'ACCEPTE.
// Les bornes de la table sont comparées à celles du chargeur. Des DÉFAUTS réintroduits (copie du cœur) prouvent que ces
// tests les voient. Aucun niveau du dépôt n'est ouvert ni joué.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildLevel } from "../src/core/loader.js";
import * as R from "../src/editor/core/rules.js";
import * as O from "../src/editor/core/options.js";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-rules-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** Le chargeur accepte-t-il ce niveau ? (comme l'éditeur : un bouton sans lien est toléré) */
function loads(doc) {
  try { buildLevel(doc, { allowEmptyPlates: true }); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
}
const clone = (o) => JSON.parse(JSON.stringify(o));

// ------------------------------------------------------------------ petits niveaux en mémoire
const FLOOR = { x: 0, y: 640, w: 1280, h: 80 }, EXIT = { x: 1100, y: 560, w: 40, h: 80 };
/** Départ unique, un sol, une sortie. */
const one = (extra = {}) => ({ id: "r", width: 1280, entry: { x: 100, y: 600 }, exit: { ...EXIT }, terrain: [{ ...FLOOR }], ...extra });
/** Comme one(), avec un plafond (dessous à y 40). */
const ceil = (extra = {}) => { const d = one(extra); d.terrain.push({ x: 0, y: 0, w: 1280, h: 40 }); return d; };
const noEntry = (extra = {}) => { const d = one(extra); delete d.entry; return d; };
const station = (i, pre = i === 0) => ({ id: "s" + (i + 1), x: 100 + i * 120, y: 600, bodies: ["RUNNER"], ...(pre ? { pre: "RUNNER" } : {}) });
/** Niveau à n stations (la première a un robot pré-imprimé) et une réserve. */
const st = (n = 1, extra = {}) => ({ id: "r", width: 1280, exit: { ...EXIT }, terrain: [{ ...FLOOR }], stations: Array.from({ length: n }, (_, i) => station(i)), budget: { total: 3 }, ...extra });
/** Départ unique + n robots en veille. */
const squad = (n = 1, extra = {}) => one({ squad: Array.from({ length: n }, (_, i) => ({ chassis: "RUNNER", x: 250 + i * 60, y: 600 })), ...extra });
const portalPair = () => [{ id: "p1", type: "PORTAL", rect: { x: 400, y: 560, w: 40, h: 80 }, params: { pair: "p2" } }, { id: "p2", type: "PORTAL", rect: { x: 700, y: 560, w: 40, h: 80 } }];
const withTraps = (d, traps) => ({ ...d, traps: [...(d.traps || []), ...traps] });
const cps = (n) => Array.from({ length: n }, (_, i) => ({ id: "c" + (i + 1), rect: { x: 300 + i * 150, y: 560, w: 40, h: 80 }, spawn: { x: 300 + i * 150, y: 600 } }));
const JANITOR = { id: "j1", behavior: "JANITOR", home: { x: 900, y: 560 } };
const trapOf = (d, id) => d.traps.find((t) => t.id === id);
const stationOf = (d, id) => d.stations.find((s) => s.id === id);
const setTrapParam = (k) => (d, v, c) => { const n = clone(d); const t = trapOf(n, c.trap.id); t.params = { ...(t.params || {}), [k]: v }; return n; };

/** Comme st(), avec un plafond (dessous à y 40). */
const stc = (n = 1, extra = {}) => { const d = st(n, extra); d.terrain.push({ x: 0, y: 0, w: 1280, h: 40 }); return d; };
/** Deux stations, la seconde au plafond. */
const mixed = () => { const d = stc(2); d.stations[1].gravity = -1; return d; };
/** Inverseur ↑ posé sur le sol, plafond en face. */
const INV = () => ({ id: "i1", type: "INVERTER", rect: { x: 600, y: 632, w: 44, h: 8 }, params: { dir: "UP" } });
const TEAM = { mode: "FREE", bodies: ["RUNNER"] };
const addStation = (d) => { const n = clone(d), k = (n.stations || []).length; n.stations = [...(n.stations || []), station(k, k === 0)]; n.budget = n.budget || { total: 3 }; return n; };
const addPortals = (d) => withTraps(clone(d), portalPair());

/**
 * Un cas par règle. tool : `what` = outil ou clé d'option, `apply(doc)` force l'ajout.
 * value : `key` = clé d'option, `blocked`/`allowed` = { doc, value, ctx }, `apply(doc, value, ctx)` force la valeur.
 */
const CASES = {
  // stations
  "stations-entry": { what: "entry", blocked: st(1), allowed: noEntry(), apply: (d) => ({ ...d, entry: { x: 100, y: 600 } }) },
  "stations-roster": { what: "roster", blocked: st(1), allowed: one(), apply: (d) => ({ ...d, roster: ["RUNNER"] }) },
  "stations-startChassis": { what: "startChassis", blocked: st(1), allowed: one(), apply: (d) => ({ ...d, startChassis: "RUNNER" }) },
  "stations-team": { what: "team", blocked: st(1), allowed: one(), apply: (d) => ({ ...d, team: TEAM }) },
  "stations-squad": { what: "squad", blocked: st(1), allowed: one(), apply: (d) => ({ ...d, squad: [{ chassis: "RUNNER", x: 300, y: 600 }] }) },
  "station-needs-no-entry": { what: "station", blocked: one(), allowed: noEntry(), apply: addStation },
  "stations-max": { what: "station", blocked: st(4), allowed: st(1), apply: addStation },
  "budget-needs-stations": { what: "budget", blocked: one(), allowed: (() => { const d = st(1); delete d.budget; return d; })(), apply: (d) => ({ ...d, budget: { total: 1 } }) },
  "station-pre-body": { key: "station.pre", blocked: { doc: st(2), value: "SHIELD", ctx: (d) => ({ station: stationOf(d, "s2") }) }, allowed: { doc: st(2), value: "RUNNER", ctx: (d) => ({ station: stationOf(d, "s2") }) },
    apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).pre = v; return n; } },
  "station-pre-locked": { key: "station.pre",
    blocked: { doc: (() => { const d = st(2, { checkpoints: cps(1) }); d.stations[1].unlock = "c1"; return d; })(), value: "RUNNER", ctx: (d) => ({ station: stationOf(d, "s2") }) },
    allowed: { doc: st(2, { checkpoints: cps(1) }), value: "RUNNER", ctx: (d) => ({ station: stationOf(d, "s2") }) },
    apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).pre = v; return n; } },
  "station-start": { key: "station.pre",
    blocked: { doc: st(2, { budget: { total: 0 } }), value: null, ctx: (d) => ({ station: stationOf(d, "s1") }) },
    allowed: { doc: st(2), value: null, ctx: (d) => ({ station: stationOf(d, "s1") }) },
    apply: (d, v, c) => { const n = clone(d); delete stationOf(n, c.station.id).pre; return n; } },
  "station-unlock-start": { key: "station.unlock",
    blocked: { doc: (() => { const d = st(1, { checkpoints: cps(1) }); delete d.stations[0].pre; return d; })(), value: "c1", ctx: (d) => ({ station: stationOf(d, "s1") }) },
    allowed: { doc: (() => { const d = st(2, { checkpoints: cps(1) }); delete d.stations[0].pre; return d; })(), value: "c1", ctx: (d) => ({ station: stationOf(d, "s2") }) },
    apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).unlock = v; return n; } },
  "budget-start": { key: "budget.total",
    blocked: { doc: (() => { const d = st(1); delete d.stations[0].pre; return d; })(), value: 0 },
    allowed: { doc: (() => { const d = st(1); delete d.stations[0].pre; return d; })(), value: 1 },
    apply: (d, v) => ({ ...d, budget: { ...d.budget, total: v } }) },
  "station-unlock": { key: "station.unlock",
    blocked: { doc: st(2, { checkpoints: cps(1) }), value: "c1", ctx: (d) => ({ station: stationOf(d, "s1") }) },
    allowed: { doc: st(2, { checkpoints: cps(1) }), value: "c1", ctx: (d) => ({ station: stationOf(d, "s2") }) },
    apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).unlock = v; return n; } },
  "budget-per-printed": { key: "budget.per", blocked: { doc: st(1), value: "SHIELD" }, allowed: { doc: st(1), value: "RUNNER" }, apply: (d, v) => ({ ...d, budget: { ...d.budget, per: { [v]: 1 } } }) },
  // équipe et robots
  "team-startChassis": { what: "team", blocked: one({ startChassis: "RUNNER" }), allowed: one(), apply: (d) => ({ ...d, team: TEAM }) },
  "startChassis-team": { key: "startChassis", blocked: { doc: one({ team: TEAM }), value: "RUNNER" }, allowed: { doc: one(), value: "RUNNER" }, apply: (d, v) => ({ ...d, startChassis: v }) },
  "team-body-roster": { key: "team.body", blocked: { doc: one({ roster: ["RUNNER"] }), value: "SHIELD" }, allowed: { doc: one({ roster: ["RUNNER"] }), value: "RUNNER" }, apply: (d, v) => ({ ...d, team: { mode: "FREE", bodies: [v] } }) },
  "squad-max": { what: "squad", blocked: squad(7), allowed: squad(6), apply: (d) => ({ ...d, squad: [...d.squad, { chassis: "RUNNER", x: 900, y: 600 }] }) },
  "printers-max": { what: "checkpoint", blocked: one({ checkpoints: cps(4) }), allowed: one({ checkpoints: cps(3) }), apply: (d) => ({ ...d, checkpoints: [...d.checkpoints, { id: "c9", rect: { x: 950, y: 560, w: 40, h: 80 }, spawn: { x: 950, y: 600 } }] }) },
  "gravity-same": { key: "checkpoint.gravity",
    blocked: { doc: squad(1, { checkpoints: cps(1) }), value: -1, ctx: () => ({ printer: { kind: "checkpoint", id: "c1" } }) },
    allowed: { doc: one({ checkpoints: cps(1) }), value: -1, ctx: () => ({ printer: { kind: "checkpoint", id: "c1" } }) },
    apply: (d, v, c) => { const n = clone(d); n.checkpoints.find((k) => k.id === c.printer.id).gravity = v; return n; } },
  // GRAVITÉ PAR STATION et INVERSEUR LOCAL (21/12/2026)
  "station-gravity-mixed": { key: "station.gravity",
    blocked: { doc: stc(2, { tether: { length: 400 } }), value: -1, ctx: (d) => ({ station: stationOf(d, "s2") }) },
    allowed: { doc: stc(2), value: -1, ctx: (d) => ({ station: stationOf(d, "s2") }) },
    apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).gravity = v; return n; } },
  "tether-mixed": { what: "tether", blocked: mixed(), allowed: stc(2), apply: (d) => ({ ...d, tether: { length: 400 } }) },
  "loops-mixed": { what: "loops", blocked: mixed(), allowed: stc(2), apply: (d) => ({ ...d, loops: { maxTicks: 300 } }) },
  "station-tether-mixed": { key: "station.tether",
    blocked: { doc: mixed(), value: 400, ctx: (d) => ({ station: stationOf(d, "s1") }) },
    allowed: { doc: stc(2), value: 400, ctx: (d) => ({ station: stationOf(d, "s1") }) },
    apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).tether = v; return n; } },
  "inverter-local-robots": { key: "inverter.scope",
    blocked: { doc: withTraps(ceil(), [INV()]), value: "LOCAL", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    allowed: { doc: withTraps(stc(1), [INV()]), value: "LOCAL", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    apply: setTrapParam("scope") },
  "inverter-local-tether": { key: "inverter.scope",
    blocked: { doc: withTraps(stc(1, { tether: { length: 400 } }), [INV()]), value: "LOCAL", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    allowed: { doc: withTraps(stc(1, { tether: { length: 400 } }), [INV()]), value: "TOTAL", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    apply: setTrapParam("scope") },
  "inverter-local-loops": { key: "inverter.scope",
    blocked: { doc: withTraps(stc(1, { loops: { maxTicks: 300 } }), [INV()]), value: "LOCAL", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    allowed: { doc: withTraps(stc(1, { loops: { maxTicks: 300 } }), [INV()]), value: "TOTAL", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    apply: setTrapParam("scope") },
  // vue
  "view-bounds": { key: "view", blocked: { doc: one(), value: { x: 0, y: 0, w: 1280, h: 700 } }, allowed: { doc: one(), value: { x: 0, y: 0, w: 1280, h: 720 } }, apply: (d, v) => ({ ...d, view: v }) },
  // boucles, portails, fil
  "loops-needs-robots": { what: "loops", blocked: one(), allowed: squad(1), apply: (d) => ({ ...d, loops: {} }) },
  "loops-portals": { what: "loops", blocked: addPortals(squad(1)), allowed: squad(1), apply: (d) => ({ ...d, loops: {} }) },
  "loops-tether": { what: "loops", blocked: st(1, { tether: { length: 400 } }), allowed: st(1), apply: (d) => ({ ...d, loops: {} }) },
  "portal-loops": { what: "portal", blocked: squad(1, { loops: {} }), allowed: squad(1), apply: addPortals },
  "portal-tether": { what: "portal", blocked: st(1, { tether: { length: 400 } }), allowed: st(1), apply: addPortals },
  "tether-needs-stations": { what: "tether", blocked: one(), allowed: st(1), apply: (d) => ({ ...d, tether: { length: 400 } }) },
  "tether-loops": { what: "tether", blocked: st(1, { loops: {} }), allowed: st(1), apply: (d) => ({ ...d, tether: { length: 400 } }) },
  "tether-portals": { what: "tether", blocked: addPortals(st(1)), allowed: st(1), apply: (d) => ({ ...d, tether: { length: 400 } }) },
  "tether-gravityEvents": { what: "tether", blocked: st(1, { gravityEvents: [{ tick: 60 }] }), allowed: st(1, { gravityEvents: [] }), apply: (d) => ({ ...d, tether: { length: 400 } }) },
  // fil par station (21/12/2026)
  "tether-all-free": { what: "tether", blocked: (() => { const d = st(1); d.stations[0].tether = null; return d; })(), allowed: st(1), apply: (d) => ({ ...d, tether: { length: 400 } }) },
  "station-tether-loops": { key: "station.tether", blocked: { doc: st(1, { loops: {} }), value: 300, ctx: (d) => ({ station: stationOf(d, "s1") }) },
    allowed: { doc: st(1, { loops: {} }), value: null, ctx: (d) => ({ station: stationOf(d, "s1") }) }, apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).tether = v; return n; } },
  "station-tether-portals": { key: "station.tether", blocked: { doc: addPortals(st(1)), value: 300, ctx: (d) => ({ station: stationOf(d, "s1") }) },
    allowed: { doc: st(1), value: 300, ctx: (d) => ({ station: stationOf(d, "s1") }) }, apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).tether = v; return n; } },
  "station-tether-gravityEvents": { key: "station.tether", blocked: { doc: st(1, { gravityEvents: [{ tick: 60 }] }), value: 300, ctx: (d) => ({ station: stationOf(d, "s1") }) },
    allowed: { doc: st(1, { gravityEvents: [] }), value: 300, ctx: (d) => ({ station: stationOf(d, "s1") }) }, apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).tether = v; return n; } },
  "station-tether-last": { key: "station.tether", blocked: { doc: st(1, { tether: { length: 400 } }), value: null, ctx: (d) => ({ station: stationOf(d, "s1") }) },
    allowed: { doc: st(2, { tether: { length: 400 } }), value: null, ctx: (d) => ({ station: stationOf(d, "s1") }) }, apply: (d, v, c) => { const n = clone(d); stationOf(n, c.station.id).tether = v; return n; } },
  "gravityEvents-tether": { what: "gravityEvents", blocked: st(1, { tether: { length: 400 } }), allowed: st(1), apply: (d) => ({ ...d, gravityEvents: [{ tick: 60 }] }) },
  // pièges
  "door-closeFrom-trapdoor": { key: "door.closeFrom",
    blocked: { doc: withTraps(one(), [{ id: "d1", type: "DOOR", rect: { x: 500, y: 600, w: 120, h: 20 } }]), value: "BOTTOM", ctx: (d) => ({ trap: trapOf(d, "d1") }) },
    allowed: { doc: withTraps(one(), [{ id: "d1", type: "DOOR", rect: { x: 500, y: 520, w: 20, h: 120 } }]), value: "BOTTOM", ctx: (d) => ({ trap: trapOf(d, "d1") }) },
    apply: setTrapParam("closeFrom") },
  "portal-pair": { key: "portal.pair",
    blocked: { doc: withTraps(one(), portalPair()), value: "p2", ctx: (d) => ({ trap: trapOf(d, "p2") }) },
    allowed: { doc: withTraps(one(), portalPair()), value: "p1", ctx: (d) => ({ trap: trapOf(d, "p2") }) },
    apply: setTrapParam("pair") },
  "inverter-surface": { key: "inverter.dir",
    blocked: { doc: withTraps(one(), [{ id: "i1", type: "INVERTER", rect: { x: 600, y: 560, w: 40, h: 80 } }]), value: "UP", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    allowed: { doc: withTraps(ceil(), [{ id: "i1", type: "INVERTER", rect: { x: 600, y: 632, w: 44, h: 8 } }]), value: "UP", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    apply: setTrapParam("dir") },
  // pastille posée sur le sol, plafond au-dessus : ↑ permis ; ↓ grisé (elle ne touche pas le plafond, elle flotterait)
  "inverter-rests": { key: "inverter.dir",
    blocked: { doc: withTraps(ceil(), [{ id: "i1", type: "INVERTER", rect: { x: 600, y: 632, w: 44, h: 8 } }]), value: "DOWN", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    allowed: { doc: withTraps(ceil(), [{ id: "i1", type: "INVERTER", rect: { x: 600, y: 40, w: 44, h: 8 } }]), value: "DOWN", ctx: (d) => ({ trap: trapOf(d, "i1") }) },
    apply: setTrapParam("dir") },
  "laser-pulse": { key: "laser.pulse",
    blocked: { doc: withTraps(one(), [{ id: "l1", type: "LASER", rect: { x: 600, y: 300, w: 10, h: 340 } }]), value: { period: 60, on: 60 }, ctx: (d) => ({ trap: trapOf(d, "l1") }) },
    allowed: { doc: withTraps(one(), [{ id: "l1", type: "LASER", rect: { x: 600, y: 300, w: 10, h: 340 } }]), value: { period: 60, on: 30 }, ctx: (d) => ({ trap: trapOf(d, "l1") }) },
    apply: setTrapParam("pulse") },
  // boutons
  "link-powerable": { key: "plate.link",
    blocked: { doc: withTraps(one({ plates: [{ id: "b1", rect: { x: 200, y: 634, w: 30, h: 6 }, links: [] }] }), [{ id: "c1", type: "CRUMBLE", rect: { x: 300, y: 620, w: 60, h: 20 } }, { id: "d1", type: "DOOR", rect: { x: 500, y: 520, w: 20, h: 120 } }]), value: "c1" },
    allowed: { doc: withTraps(one({ plates: [{ id: "b1", rect: { x: 200, y: 634, w: 30, h: 6 }, links: [] }] }), [{ id: "c1", type: "CRUMBLE", rect: { x: 300, y: 620, w: 60, h: 20 } }, { id: "d1", type: "DOOR", rect: { x: 500, y: 520, w: 20, h: 120 } }]), value: "d1" },
    apply: (d, v) => { const n = clone(d); n.plates[0].links = [{ id: v, mode: "HOLD" }]; return n; } },
  // nettoyeurs
  "janitor-target": { key: "cleaner.targetPriority",
    blocked: { doc: one({ cleaners: [{ ...JANITOR }] }), value: "PLAYER_FIRST", ctx: (d) => ({ cleaner: d.cleaners[0] }) },
    allowed: { doc: one({ cleaners: [{ ...JANITOR }] }), value: "CARCASS_FIRST", ctx: (d) => ({ cleaner: d.cleaners[0] }) },
    apply: (d, v) => { const n = clone(d); n.cleaners[0].targetPriority = v; return n; } },
  "cleaner-trigger": { key: "cleaner.activation",
    blocked: { doc: withTraps(one({ cleaners: [{ ...JANITOR }] }), [{ id: "c1", type: "CRUMBLE", rect: { x: 300, y: 620, w: 60, h: 20 } }]), value: "TRIGGER", ctx: (d) => ({ cleaner: d.cleaners[0], triggerId: "t1" }) },
    allowed: { doc: withTraps(one({ cleaners: [{ ...JANITOR }], triggers: [{ id: "t1", rect: { x: 300, y: 560, w: 40, h: 40 }, trapIds: ["c1"] }] }), [{ id: "c1", type: "CRUMBLE", rect: { x: 300, y: 620, w: 60, h: 20 } }]), value: "TRIGGER", ctx: (d) => ({ cleaner: d.cleaners[0], triggerId: "t1" }) },
    apply: (d, v, c) => { const n = clone(d); n.cleaners[0].activation = { type: v, triggerId: c.triggerId }; return n; } },
};

/**
 * Vérifie un cas avec un module de règles donné ; renvoie la liste des problèmes (vide = la règle tient).
 * @param {typeof R} rules
 */
function problemsOf(rules, id) {
  const r = rules.ruleOf(id), c = CASES[id], out = [];
  if (!r) return [`${id} : règle absente`];
  if (r.on === "tool") {
    if (!c.what) return [`${id} : cas de type valeur pour une règle d'outil`];
    const b = rules.toolState(c.blocked, c.what), a = rules.toolState(c.allowed, c.what);
    if (b.ok || !b.reasons.includes(r.reason)) out.push(`${id} : la combinaison n'est pas grisée`);
    if (loads(c.apply(c.blocked)).ok) out.push(`${id} : le chargeur ACCEPTE la combinaison grisée (règle inutile ou fausse)`);
    if (!a.ok) out.push(`${id} : la combinaison permise est grisée (${a.reasons.join(" ; ")})`);
    const la = loads(c.apply(c.allowed));
    if (!la.ok) out.push(`${id} : le chargeur refuse la combinaison permise (${la.error})`);
  } else {
    if (!c.key) return [`${id} : cas de type outil pour une règle de valeur`];
    for (const [side, want] of [["blocked", false], ["allowed", true]]) {
      const s = c[side], ctx = s.ctx ? s.ctx(s.doc) : {};
      const v = rules.valueState(s.doc, c.key, s.value, ctx);
      if (v.ok !== want) out.push(`${id} (${side}) : valueState dit ${v.ok ? "permis" : "grisé"} (${v.reasons.join(" ; ")})`);
      if (!want && !v.reasons.includes(r.reason)) out.push(`${id} (${side}) : la raison de la règle n'est pas donnée`);
      const l = loads(c.apply(s.doc, s.value, ctx));
      if (l.ok !== want) out.push(`${id} (${side}) : le chargeur ${l.ok ? "accepte" : "refuse"} (${l.error || ""})`);
    }
  }
  return out;
}

// ------------------------------------------------------------------ tests

test("chaque règle a son cas de test, et chaque règle citée par la table existe (aucune orpheline)", () => {
  const ids = R.RULES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "identifiants de règles uniques");
  assert.deepEqual(ids.filter((id) => !CASES[id]), [], "règles sans cas de test");
  assert.deepEqual(Object.keys(CASES).filter((id) => !ids.includes(id)), [], "cas de test sans règle");
  assert.deepEqual(R.citedRuleIds().filter((id) => !R.ruleOf(id)), [], "règles citées par options.js mais absentes de rules.js");
  assert.deepEqual(ids.filter((id) => !R.citedRuleIds().includes(id)), [], "règles qu'aucune option ne cite");
  for (const r of R.RULES) assert.ok(typeof r.reason === "string" && r.reason.length > 10, `${r.id} : raison écrite`);
});

for (const id of Object.keys(CASES)) {
  test(`règle ${id} : grisée ⇒ refusée par le chargeur ; permise ⇒ acceptée`, () => {
    assert.deepEqual(problemsOf(R, id), []);
  });
}

/** Bornes des options numériques : valueState doit dire exactement ce que dit le chargeur. */
const door = () => withTraps(one(), [{ id: "d1", type: "DOOR", rect: { x: 500, y: 520, w: 20, h: 120 } }]);
const BOUNDS = [
  ["maxCarcasses", one(), [0, 1, 5, 6, 12, 13, 2.5], (d, v) => ({ ...d, maxCarcasses: v })],
  ["loops.maxTicks", squad(1), [29, 30, 600, 601, 100.5], (d, v) => ({ ...d, loops: { maxTicks: v } })],
  ["tether.length", st(1), [39, 40, 2000, 2001, 400.5], (d, v) => ({ ...d, tether: { length: v } })],
  ["station.tether", st(1), [39, 40, 2000, 2001, 400.5], (d, v) => { const n = clone(d); n.stations[0].tether = v; return n; }],
  ["budget.total", st(1), [-1, 0, 99, 100, 1.5], (d, v) => ({ ...d, budget: { total: v } })],
  ["power.threshold", door(), [0, 1, 8, 9, "ALL", 1.5, "TOUS"], (d, v) => { const n = clone(d); n.traps[0].params = { threshold: v }; return n; }],
  ["power.tempo", door(), [0, 0.5, 60, 60.5, -1], (d, v) => { const n = clone(d); n.traps[0].params = { tempo: v }; return n; }],
  ["door.closeFrom", door(), ["TOP", "BOTTOM", "MIDDLE"], (d, v) => { const n = clone(d); n.traps[0].params = { closeFrom: v }; return n; }],
  ["exit.facing", one(), ["UP", "DOWN", "LEFT"], (d, v) => ({ ...d, exit: { ...d.exit, facing: v } })],
  ["plate.linkMode", door(), [...["HOLD", "SET_ON", "SET_OFF", "TOGGLE"], "PRESS"], (d, v) => ({ ...d, plates: [{ id: "b1", rect: { x: 200, y: 634, w: 30, h: 6 }, links: [{ id: "d1", mode: v }] }] })],
];
test("bornes de la table des options = bornes du chargeur (maxCarcasses 1 à 12, boucles, fil, réserve, seuil, tempo, valeurs énumérées)", () => {
  for (const [key, doc, values, apply] of BOUNDS) {
    for (const v of values) {
      const s = R.valueState(doc, key, v), l = loads(apply(doc, v));
      assert.equal(s.ok, l.ok, `${key} = ${JSON.stringify(v)} : table ${s.ok ? "permis" : "grisé"}, chargeur ${l.ok ? "accepte" : "refuse"} ${l.error || ""}`);
    }
  }
});

test("table des options : une ligne par clé, familles et étapes connues, tous les champs du chargeur listés au §2 couverts", () => {
  const keys = O.OPTIONS.map((o) => o.key);
  assert.equal(new Set(keys).size, keys.length, "clés uniques");
  const STEPS = ["1b", "4a", "4b", "4c", "4d", "4e", "auto", "gardé"];
  for (const o of O.OPTIONS) {
    assert.ok(O.FAMILIES[o.family], `${o.key} : famille connue`);
    assert.ok(STEPS.includes(o.step), `${o.key} : étape connue`);
    assert.ok(o.values && typeof o.values.ok === "function" && o.values.text, `${o.key} : valeurs permises décrites`);
  }
  // §2 de l'étude : chaque champ de premier niveau du format et chaque paramètre de piège a sa ligne.
  const TOP = ["id", "name", "version", "width", "seed", "view", "entry", "exit", "terrain", "maxCarcasses", "difficulty", "tags", "sacrificesRequired",
    "maxDurationS", "declaredSolution", "designNotes", "gravityEvents", "roster", "startChassis", "team", "squad", "budget", "loops", "tether"];
  for (const k of TOP) assert.ok(keys.includes(k), `option « ${k} » absente de la table`);
  const NESTED = ["entry.gravity", "entry.checkpoint", "exit.facing", "terrain.hidden", "terrain.ghost", "spikes.facing", "crumble.delayTicks", "laser.emitter", "laser.always",
    "laser.warnTicks", "laser.durationTicks", "laser.pulse", "gravityFlip", "door.orient", "door.side", "door.closeFrom", "door.powerMode", "portal.pair", "portal.oneWay",
    "portal.facing", "inverter.dir", "power.startOn", "power.threshold", "power.tempo", "power.tempoShift", "trap.hidden", "trap.ghost", "plate.kind", "plate.link",
    "plate.linkMode", "plate.minMass", "plate.requires", "plate.requiresMode", "plate.facing", "plate.hidden", "plate.ghost", "trigger", "purgeZone",
    "purgeZone.dissolveDelayTicks", "cleaner.behavior", "cleaner.home", "cleaner.size", "cleaner.speed", "cleaner.detectionRadius", "cleaner.cleanDurationTicks",
    "cleaner.targetPriority", "cleaner.spawnSafeRadius", "cleaner.activation", "cleaner.moveAxis", "cleaner.firesTriggers", "team.mode", "team.body", "checkpoint",
    "checkpoint.gravity", "station", "station.body", "station.pre", "station.unlock", "station.gravity", "budget.total", "budget.per", "loops.maxTicks", "tether.length"];
  for (const k of NESTED) assert.ok(keys.includes(k), `option « ${k} » absente de la table`);
  for (const t of O.TOOLS) if (t.option) assert.ok(O.optionOf(t.option), `outil ${t.id} : option ${t.option} connue`);
});

test("palette : un niveau à stations grise le départ avec sa raison ; un niveau à boucles grise portail et fil ; un niveau simple ne grise que les étapes à venir", () => {
  assert.deepEqual(R.toolState(st(1), "entry").reasons, [R.ruleOf("stations-entry").reason]);
  assert.equal(R.toolState(squad(1, { loops: {} }), "portal").ok, false);
  assert.equal(R.toolState(st(1, { loops: {} }), "tether").ok, false);
  for (const t of O.TOOLS) {
    const s = R.toolState(one(), t.id);
    if (["entry", "block", "door", "plate", "link", "spikes", "exit", "select", "portal", "inverter", "crumble", "view", "trigger", "purge", "laser", "gravityFlip", "janitor", "warden", "checkpoint", "squad", "team"].includes(t.id)) assert.equal(s.ok, true, `${t.id} : ${s.reasons}`);
  }
  // un niveau simple (un seul robot) : stations, boucles, fil et réserve sont grisés avec leur raison
  for (const what of ["station", "loops", "tether", "budget"]) assert.equal(R.toolState(one(), what).ok, false, what);
});

// ------------------------------------------------------------------ défauts réintroduits

/** Copie de src/core + src/editor/core avec UN défaut dans `file` ; renvoie les modules rules et options. */
async function mutant(name, file, from, to) {
  const root = path.join(TMP, name, "src");
  fs.cpSync(path.join(SRC, "core"), path.join(root, "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) })   // (copies mutantes posées un instant par d'autres tests en parallèle);
  fs.cpSync(path.join(SRC, "editor", "core"), path.join(root, "editor", "core"), { recursive: true, filter: (p) => !/\.mutant-/.test(p) })   // (copies mutantes posées un instant par d'autres tests en parallèle);
  const f = path.join(root, "editor", "core", file), src = fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  assert.equal(src.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple dans ${file}`);
  fs.writeFileSync(f, src.replace(from, to));
  const u = (x) => pathToFileURL(path.join(root, "editor", "core", x)).href;
  return import(u("rules.js"));
}
const allProblems = (rules) => Object.keys(CASES).flatMap((id) => problemsOf(rules, id));
const boundProblems = (rules) => BOUNDS.flatMap(([key, doc, values, apply]) => values.filter((v) => rules.valueState(doc, key, v).ok !== loads(apply(doc, v)).ok).map((v) => `${key}=${v}`));

test("défaut réintroduit : une règle qui ne grise plus rien (départ permis sur un niveau à stations) est vue", async () => {
  const m = await mutant("regle-muette", "rules.js", `"Niveau à stations : le départ est remplacé par les stations.", (d) => hasStations(d)),`, `"Niveau à stations : le départ est remplacé par les stations.", (d) => false),`);
  assert.ok(allProblems(m).some((p) => p.startsWith("stations-entry")));
  assert.deepEqual(allProblems(R), [], "sans le défaut : aucun problème");
});

test("défaut réintroduit : trappe reconnue seulement par son orientation écrite (pas par sa forme) est vue", async () => {
  const m = await mutant("trappe-forme", "rules.js", "(t.params && t.params.orient ? t.params.orient === \"H\" : !!t.rect && t.rect.w > t.rect.h)", "(t.params && t.params.orient ? t.params.orient === \"H\" : false)");
  assert.ok(allProblems(m).some((p) => p.startsWith("door-closeFrom-trapdoor")));
});

test("défaut réintroduit : 5 imprimantes comptées de travers (un point de contrôle de trop permis) est vu", async () => {
  const m = await mutant("imprimantes", "rules.js", `!hasStations(d) && list(d, "checkpoints").length >= 4`, `!hasStations(d) && list(d, "checkpoints").length >= 5`);
  assert.ok(allProblems(m).some((p) => p.startsWith("printers-max")));
});

test("défaut réintroduit : carcasses bornées à 5 dans la table (ancienne perte silencieuse) est vu", async () => {
  const m = await mutant("carcasses-5", "options.js", "int(CARCASSES_MIN, CARCASSES_MAX)", "int(CARCASSES_MIN, 5)");
  assert.ok(boundProblems(m).some((p) => p.startsWith("maxCarcasses=")));
  assert.deepEqual(boundProblems(R), [], "sans le défaut : aucun écart");
});

test("défaut réintroduit : valueState qui oublie le domaine de la table est vu", async () => {
  const m = await mutant("domaine-oublie", "rules.js", "if (value !== null && !opt.values.ok(value))", "if (false)");
  assert.ok(boundProblems(m).length > 0);
});
