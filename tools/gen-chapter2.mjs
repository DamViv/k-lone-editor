// GÉNÉRATEUR des niveaux du chapitre 2 (mécanismes) : écrit levels/<id>.json et fournit le PLAN de résolution de chacun
// (la suite des « vies » : corps, étapes). Les entrées elles-mêmes viennent du solveur (tools/author.mjs), puis sont REJOUÉES.
//   node tools/gen-chapter2.mjs            -> écrit tous les niveaux
import fs from "node:fs";

const W = (x, y, w, h) => ({ x, y, w, h });
const frame = (extra = [], floor = [W(20, 640, 1240, 80)]) => [W(0, 0, 20, 720), W(1260, 0, 20, 720), W(20, 0, 1240, 100), ...floor, ...extra];
const door = (id, x, params = {}, y = 100, h = 540) => ({ id, type: "DOOR", rect: W(x, y, 20, h), params });
const sw = (id, x, links, y = 634, extra = {}) => ({ id, kind: "SWITCH", rect: W(x, y, 30, 6), links, ...extra });
const plate = (id, x, links, y = 634, w = 40, extra = {}) => ({ id, rect: W(x, y, w, 6), links, ...extra });
const det = (id, rect, links) => ({ id, kind: "DETECTOR", rect, links });
const L = (id, mode = "HOLD") => ({ id, mode });
const spikes = (id, x, w, y = 620) => ({ id, type: "SPIKES", rect: W(x, y, w, 20), params: {} });
const portal = (id, x, pair, y = 632, params = {}) => ({ id, type: "PORTAL", rect: W(x, y, 44, 8), params: pair ? { pair, ...params } : { ...params } });
const inverter = (id, x, dir = "UP", y) => ({ id, type: "INVERTER", rect: W(x, y !== undefined ? y : dir === "UP" ? 632 : 100, 44, 8), params: { dir } });
// étapes d'un plan : { at: [x,y] } atteindre un point · { plate: id } tenir cette plaque puis mourir dessus · { touch: id } la déclencher sans mourir · { exit: true }
const AT = (x, y = 620) => ({ at: [x, y] });
const PLATE = (id) => ({ plate: id });
const TOUCH = (id) => ({ touch: id });
const EXIT = { exit: true };

const LEVELS = [];
const add = (o) => LEVELS.push(o);

// ====================================== PREMIÈRE SÉRIE : on découvre chaque élément (0 mort) ======================================
add({ id: "interrupteur-01", name: "Interrupteur", difficulty: 1, tags: ["interrupteur", "porte"], seed: 21, maxDurationS: 40,
  terrain: frame([W(300, 580, 90, 60)]), traps: [door("d", 700)], plates: [sw("s", 330, [L("d", "TOGGLE")], 574)],
  plan: [{ steps: [TOUCH("s"), EXIT] }] });
add({ id: "faisceau-01", name: "Faisceau", difficulty: 1, tags: ["détecteur", "porte", "saut"], seed: 22, maxDurationS: 40,
  terrain: frame(), traps: [spikes("sp", 430, 80), door("d", 800)], plates: [det("b", W(410, 515, 120, 6), [L("d", "SET_ON")])],
  plan: [{ steps: [EXIT] }] });
add({ id: "trappe-01", name: "Trappe", difficulty: 2, tags: ["trappe", "interrupteur", "vide"], seed: 23, maxDurationS: 50,
  terrain: frame([W(420, 700, 360, 20)], [W(20, 640, 400, 80), W(780, 640, 480, 80)]),
  traps: [{ id: "t", type: "DOOR", rect: W(420, 640, 360, 20), params: { startOn: true } }, spikes("sp", 420, 360, 680)], plates: [sw("s", 300, [L("t", "TOGGLE")])],
  plan: [{ steps: [TOUCH("s"), EXIT] }] });
add({ id: "portail-01", name: "Portail", difficulty: 2, tags: ["portail", "mur"], seed: 24, maxDurationS: 50,
  terrain: frame([W(600, 100, 40, 540), W(240, 560, 140, 80)]), traps: [portal("a", 290, "b", 552), portal("b", 800), spikes("sp", 400, 180)],
  plan: [{ steps: [EXIT] }] });
add({ id: "plafond-01", name: "Plafond", difficulty: 2, tags: ["inverseur", "gravité", "pointes"], seed: 25, maxDurationS: 50,
  terrain: frame(), traps: [spikes("sp", 330, 520), inverter("i1", 200, "UP"), inverter("i2", 900, "DOWN")],
  plan: [{ steps: [EXIT] }] });
add({ id: "verrou-01", name: "Verrou", difficulty: 2, tags: ["verrou", "plaque", "pointes"], seed: 26, maxDurationS: 50,
  terrain: frame([W(450, 600, 100, 40)]), traps: [spikes("sa", 395, 55), spikes("sb", 550, 80), door("d", 900)], plates: [plate("p", 480, [L("d", "SET_ON")], 594, 40)],
  plan: [{ steps: [TOUCH("p"), EXIT] }] });

// ====================================== DEUXIÈME SÉRIE : un sacrifice, un peu de logique ======================================
add({ id: "sensunique-01", name: "Sens unique", difficulty: 3, tags: ["portail", "sens-unique", "plaque"], seed: 27, maxDurationS: 60,
  terrain: frame([W(560, 100, 40, 540)]), traps: [portal("a", 300, "b", 632, { oneWay: true }), portal("b", 680), spikes("sp", 760, 70), door("d", 1000)], plates: [plate("p", 850, [L("d")])],
  plan: [{ steps: [PLATE("p")] }, { steps: [EXIT] }] });
add({ id: "cles-01", name: "Deux clés", difficulty: 3, tags: ["plaques", "seuil", "sacrifice"], seed: 28, maxDurationS: 60, maxCarcasses: 3,
  terrain: frame([W(240, 550, 110, 30), W(500, 550, 120, 30)]), traps: [door("d", 900, { threshold: "ALL" })],
  plates: [plate("p1", 265, [L("d")], 544), plate("p2", 530, [L("d")], 544)],
  plan: [{ steps: [PLATE("p1")] }, { steps: [PLATE("p2")] }, { steps: [AT(700), EXIT] }] });   // AT(700) : passer SOUS les plateformes (sauter dessus pousserait le cadavre hors de sa plaque)
add({ id: "bascule-01", name: "Bascule", difficulty: 3, tags: ["interrupteur", "logique", "portes"], seed: 29, maxDurationS: 60,
  terrain: frame(), traps: [door("d1", 420), door("d2", 800, { startOn: true }), spikes("sp", 480, 60)],
  plates: [sw("s1", 200, [L("d1", "TOGGLE"), L("d2", "TOGGLE")]), sw("s2", 600, [L("d2", "TOGGLE")])],
  plan: [{ steps: [TOUCH("s1"), TOUCH("s2"), EXIT] }] });
add({ id: "alarme-01", name: "Alarme", difficulty: 3, tags: ["détecteur", "porte", "plaque", "écrasement"], seed: 30, maxDurationS: 60,
  // Couper le rideau FERME la porte (alarme). Un cadavre sur la plaque (maintenue) la rouvre : l'état est « fermée, inversée par la plaque ».
  terrain: frame([W(610, 550, 120, 30)]),
  traps: [door("d", 840, { startOn: true }), spikes("sp", 480, 45)],
  plates: [det("c", W(380, 100, 6, 540), [L("d", "SET_OFF")]), plate("p", 645, [L("d")], 544)],
  plan: [{ steps: [PLATE("p")] }, { steps: [EXIT] }] });

// ====================================== TROISIÈME SÉRIE : sur mesure ======================================
add({ id: "pluie-01", name: "Pluie", difficulty: 4, tags: ["gravité", "imprimante", "cadavre", "inverseur"], seed: 31, maxDurationS: 70,
  // On naît au plafond. La plaque est au sol, entourée de pointes : un cadavre qui tombe du plafond la tient.
  entry: { x: 80, y: 100, gravity: -1 },
  terrain: frame(),
  traps: [spikes("sa", 360, 130), spikes("sb", 540, 140), inverter("i2", 700, "DOWN"), door("d", 800)],
  plates: [plate("p", 500, [L("d")])],
  plan: [{ steps: [{ die: [508, 532] }] }, { steps: [EXIT] }] });
add({ id: "relais-01", name: "Relais", difficulty: 4, tags: ["portail", "sens-unique", "plaques", "relais"], seed: 32, maxDurationS: 80, maxCarcasses: 3,
  terrain: frame([W(400, 100, 40, 540), W(800, 100, 40, 540), W(560, 550, 100, 30), W(960, 550, 100, 30)]),
  traps: [portal("a1", 250, "b1", 632, { oneWay: true }), portal("b1", 480), door("dm", 700), portal("a2", 740, "b2", 632, { oneWay: true }), portal("b2", 880), door("dr", 1100)],
  plates: [plate("p1", 590, [L("dm")], 544), plate("p2", 990, [L("dr")], 544)],
  plan: [{ steps: [PLATE("p1")] }, { steps: [PLATE("p2")] }, { steps: [EXIT] }] });
add({ id: "pont-01", name: "Pont-levis", difficulty: 4, tags: ["aspirateur", "laser", "trappe", "interrupteur"], seed: 33, maxDurationS: 80,
  team: { mode: "ORDERED", bodies: ["VACUUM", "RUNNER"] },   // équipe finie : exactement la solution connue (1 mort, 2 robots)
  // L'ASPIRATEUR passe sous le laser bas, ferme la trappe (interrupteur) et meurt sous le tunnel sur la plaque qui éteint le laser. Le COUREUR finit.
  roster: ["VACUUM", "RUNNER"],
  terrain: frame([W(670, 570, 90, 48), W(800, 700, 260, 20), W(1090, 590, 30, 50)], [W(20, 640, 780, 80), W(1060, 640, 200, 80)]),
  traps: [{ id: "las", type: "LASER", rect: W(280, 600, 330, 12), params: { emitter: "LEFT", always: true } },
    { id: "t", type: "DOOR", rect: W(800, 640, 260, 20), params: { startOn: true } }, spikes("sp", 800, 260, 680)],
  plates: [sw("s", 625, [L("t", "SET_OFF")]), plate("p", 695, [L("las")], 634)],
  plan: [{ body: "VACUUM", steps: [TOUCH("s"), PLATE("p")] }, { body: "RUNNER", steps: [EXIT] }] });
add({ id: "equilibre-01", name: "Équilibre", difficulty: 4, tags: ["seuil", "corps", "choix"], seed: 34, maxDurationS: 80, maxCarcasses: 3,
  // Au moins DEUX plaques sur trois : le joueur choisit lesquelles sacrifier. Seul le PLANEUR franchit le vide jusqu'à la sortie.
  roster: ["RUNNER", "VACUUM", "ATTRACTOR"], entry: { x: 60, y: 600 }, exit: { x: 1226, y: 620, w: 30, h: 80 },
  terrain: frame([W(970, 700, 290, 20), W(170, 550, 100, 20), W(420, 570, 240, 48)], [W(20, 640, 760, 80)]),
  traps: [door("gate", 1200, { threshold: 2 }, 100, 600)],
  plates: [plate("pa", 205, [L("gate")], 544, 30), plate("pb", 510, [L("gate")], 634), plate("pc", 1040, [L("gate")], 694, 30)],
  plan: [{ body: "RUNNER", steps: [PLATE("pa")] }, { body: "VACUUM", steps: [PLATE("pb")] }, { body: "ATTRACTOR", steps: [EXIT] }] });

// ====================================== QUATRIÈME SÉRIE : CHAÎNES DE MODULES ======================================
// Chaque module est un tronçon de couloir avec sa difficulté propre ; il rend un « point de passage » (wp) au-delà de son obstacle,
// et éventuellement une plaque à tenir (vie). Les modules à impulsion (SET_ON / SET_OFF) sont idempotents : on peut les refaire à chaque vie.
function chain({ id, name, difficulty, tags, seed, maxDurationS = 150, maxCarcasses, roster, stages, x0 = 120 }) {
  const terrain = [], traps = [], plates = [], gaps = [], lives = [];
  let x = x0, n = 0;
  const wps = [];
  for (const st of stages) {
    const k = ++n, s = st.type;
    if (s === "SB") {                                  // interrupteur sur un bloc -> porte
      terrain.push(W(x + 20, 580, 80, 60)); plates.push(sw("s" + k, x + 40, [L("d" + k, "SET_ON")], 574)); traps.push(door("d" + k, x + 170));
      x += 235; wps.push(AT(x));
    } else if (s === "SD") {                           // faisceau au-dessus d'une fosse de pointes -> porte
      traps.push(spikes("sp" + k, x + 40, 80), door("d" + k, x + 200)); plates.push(det("b" + k, W(x + 20, 515, 120, 6), [L("d" + k, "SET_ON")]));
      x += 255; wps.push(AT(x));
    } else if (s === "SH") {                           // plaque sur une étagère (hors du chemin) : un cadavre tient la porte
      terrain.push(W(x + 20, 550, 100, 30)); plates.push(plate("h" + k, x + 45, [L("d" + k)], 544)); traps.push(door("d" + k, x + 150));
      lives.push({ id: "h" + k, at: wps.slice() }); x += 195; wps.push(AT(x));
    } else if (s === "SP") {                           // portail autour d'un mur plein
      terrain.push(W(x + 10, 560, 120, 80), W(x + 150, 100, 40, 540)); traps.push(portal("pa" + k, x + 40, "pb" + k, 552), portal("pb" + k, x + 215));
      x += 285; wps.push(AT(x));
    } else if (s === "SI") {                           // tapis de pointes franchi par le plafond
      traps.push(inverter("ia" + k, x + 10, "UP"), spikes("sq" + k, x + 70, 140), inverter("ib" + k, x + 230, "DOWN"));
      x += 305; wps.push(AT(x));
    } else if (s === "ST") {                           // trappe ouverte au-dessus d'un vide : un interrupteur la ferme
      const gx = x + 80; gaps.push([gx, 220]); terrain.push(W(gx, 700, 220, 20));
      traps.push({ id: "t" + k, type: "DOOR", rect: W(gx, 640, 220, 20), params: { startOn: true } }, spikes("sr" + k, gx, 220, 680));
      plates.push(sw("w" + k, x + 20, [L("t" + k, "SET_OFF")]));
      x += 335; wps.push(AT(x));
    } else if (s === "SV") {                           // laser bas + tunnel : l'ASPIRATEUR tient la plaque, le COUREUR passe ensuite par-dessus
      traps.push({ id: "lv" + k, type: "LASER", rect: W(x + 10, 600, 190, 12), params: { emitter: "LEFT", always: true } });
      terrain.push(W(x + 215, 570, 90, 48)); plates.push(plate("v" + k, x + 240, [L("lv" + k)], 634));
      lives.push({ id: "v" + k, body: "VACUUM", at: wps.slice() }); x += 335; wps.push(AT(x));
    }
  }
  // sol : le sol standard moins les vides
  const floor = []; let cur = 20;
  for (const [gx, gw] of gaps.sort((a, b) => a[0] - b[0])) { floor.push(W(cur, 640, gx - cur, 80)); cur = gx + gw; }
  floor.push(W(cur, 640, 1260 - cur, 80));
  const plan = lives.map((lf) => ({ ...(lf.body ? { body: lf.body } : { body: "RUNNER" }), steps: [...lf.at, PLATE(lf.id)] }));
  plan.push({ body: "RUNNER", steps: [...wps, EXIT] });
  add({ id, name, difficulty, tags, seed, maxDurationS, ...(maxCarcasses ? { maxCarcasses } : {}), ...(roster ? { roster } : {}), terrain: frame(terrain, floor), traps, plates, plan });
  return x;
}
chain({ id: "chaine-01", name: "Trois portes", difficulty: 3, tags: ["chaîne", "interrupteur", "détecteur", "plaque"], seed: 41, stages: [{ type: "SB" }, { type: "SD" }, { type: "SH" }] });
chain({ id: "chaine-02", name: "Hors du sol", difficulty: 4, tags: ["chaîne", "inverseur", "portail", "plaque"], seed: 42, stages: [{ type: "SI" }, { type: "SP" }, { type: "SH" }] });
chain({ id: "chaine-03", name: "Le grand écart", difficulty: 4, tags: ["chaîne", "trappe", "détecteur", "plaque", "interrupteur"], seed: 43, x0: 100, stages: [{ type: "ST" }, { type: "SD" }, { type: "SH" }, { type: "SB" }] });
chain({ id: "chaine-04", name: "Sous le rayon", difficulty: 5, tags: ["chaîne", "aspirateur", "laser", "plaque", "inverseur"], seed: 44, x0: 100, roster: ["VACUUM", "RUNNER"], stages: [{ type: "SV" }, { type: "SH" }, { type: "SD" }, { type: "SH" }] });
chain({ id: "chaine-05", name: "Le quota", difficulty: 5, tags: ["chaîne", "plaques", "quota"], seed: 45, x0: 100, maxCarcasses: 3, stages: [{ type: "SH" }, { type: "SD" }, { type: "SH" }, { type: "SB" }, { type: "SH" }] });
chain({ id: "finale-01", name: "Finale", difficulty: 5, tags: ["finale", "aspirateur", "laser", "portail", "détecteur", "plaque"], seed: 46, x0: 70, roster: ["VACUUM", "RUNNER"], maxCarcasses: 3, stages: [{ type: "SV" }, { type: "SH" }, { type: "SD" }, { type: "SP" }] });

export { LEVELS };

// ====================================== ÉCRITURE ======================================
/**
 * Le JSON d'un niveau du chapitre 2. Avec une équipe finie (`team`), JAMAIS de `startChassis` : le départ est team.bodies[0]
 * (le chargement refuse les deux ensemble), et l'équipe est écrite : une régénération ne l'efface pas.
 * @param {Object} o définition (voir add / chain)
 * @returns {Object}
 */
export const base = (o) => ({
  id: o.id, name: o.name, version: 1, width: 1280, seed: o.seed,
  ...(o.roster ? { roster: o.roster } : {}),
  ...(o.team ? { team: o.team } : o.roster ? { startChassis: o.startChassis || o.roster[0] } : {}),
  ...(o.maxCarcasses ? { maxCarcasses: o.maxCarcasses } : {}),
  entry: o.entry || { x: 80, y: 600 }, exit: o.exit || { x: 1180, y: 560, w: 40, h: 80 },
  terrain: o.terrain, traps: o.traps || [], triggers: [], plates: o.plates || [],
  checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [],
  tags: o.tags, difficulty: o.difficulty, sacrificesRequired: 0, maxDurationS: o.maxDurationS || 60, declaredSolution: [],
});
if (process.argv[1] && process.argv[1].endsWith("gen-chapter2.mjs")) {
  const only = process.argv.slice(2);
  for (const o of LEVELS) {
    if (only.length && !only.includes(o.id)) continue;
    fs.writeFileSync(new URL(`../levels/${o.id}.json`, import.meta.url), JSON.stringify(base(o), null, 1).replace(/\n\s+/g, " ").replace(/\{ /g, "{").replace(/ \}/g, "}") + "\n");
  }
  console.log(LEVELS.length, "niveaux écrits");
}
