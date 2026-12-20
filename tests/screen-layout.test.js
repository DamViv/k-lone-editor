// MISE EN PAGE DE L'ÉCRAN DE JEU (platform/scale.js, computeScreenLayout) : aucune commande ne recouvre le plateau ni la barre,
// sur tous les formats de téléphone visés, avec et sans encoche. Et l'application pose bien ces rectangles-là.
import test from "node:test";
import assert from "node:assert/strict";
import { computeScreenLayout, CONTROL_GEOM } from "../src/platform/scale.js";
import { BAR_H, BAR_SIZES, barMinWidth } from "../src/platform/topbar.js";

/**
 * Formats testés : la plupart des Android en paysage (px CSS = dp). Pas seulement le Pixel 9a de l'auteur (915 x 412).
 * Pliants et tablettes : tailles typiques, arrondies.
 */
export const SCREENS = [
  ["16:9 compact", 640, 360], ["16:9", 1280, 720], ["16:9", 1920, 1080],
  ["18:9", 720, 360], ["18:9", 846, 423],
  ["19.5:9", 780, 360], ["19.5:9", 844, 390],
  ["20:9", 800, 360], ["20:9 Pixel 9a", 915, 412],
  ["21:9", 840, 360], ["21:9", 960, 411],
  ["pliant ouvert 4:3", 840, 630], ["pliant ouvert ~1:1", 880, 832],
  ["tablette 16:10", 1280, 800], ["tablette 16:10", 1024, 640],
  ["tablette 4:3", 1024, 768], ["tablette 4:3", 800, 600],
];
/**
 * Zones sûres, au PIRE cas réaliste (dp) : encoche sur un petit côté (48), navigation par gestes (bas 24),
 * navigation à 3 boutons (sur le côté en paysage sur téléphone : 48 ; en bas sur tablette : 48), barre d'état (24).
 * (En jeu, les barres système sont masquées : ces cas couvrent les moments où elles sont affichées, et les appareils qui les gardent.)
 */
export const INSETS = [
  ["sans encoche", { top: 0, right: 0, bottom: 0, left: 0 }],
  ["encoche à gauche", { top: 0, right: 0, bottom: 0, left: 48 }],
  ["encoche à droite", { top: 0, right: 48, bottom: 0, left: 0 }],
  ["navigation par gestes", { top: 0, right: 0, bottom: 24, left: 0 }],
  ["encoche + gestes", { top: 0, right: 0, bottom: 24, left: 48 }],
  ["3 boutons à droite", { top: 0, right: 48, bottom: 0, left: 0 }],
  ["3 boutons à gauche", { top: 0, right: 0, bottom: 0, left: 48 }],
  ["encoche à gauche + 3 boutons à droite", { top: 0, right: 48, bottom: 0, left: 48 }],
  ["3 boutons en bas (tablette)", { top: 0, right: 0, bottom: 48, left: 0 }],
  ["barre d'état + gestes", { top: 24, right: 0, bottom: 24, left: 0 }],
];

/**
 * TAILLE MINIMALE LISIBLE DU PLATEAU (proposition du 12/12/2026, à valider par l'utilisateur) : 200 dp de haut (356 x 200).
 * Au zoom par défaut (x2), un robot (40 px du jeu) y fait au moins 22 dp (~3,5 mm) ; en vue d'ensemble (x1), 11 dp.
 */
export const MIN_BOARD_H = 200;
/**
 * Cas CONNUS sous ce minimum : un écran 16:9 compact (640 x 360) avec quelque chose sur un côté. Ils sont listés pour décision ;
 * tout AUTRE cas qui passerait sous le minimum fait échouer le test.
 */
export const KNOWN_SMALL = new Set([
  "16:9 compact 640x360 encoche à gauche", "16:9 compact 640x360 encoche à droite", "16:9 compact 640x360 encoche + gestes",
  "16:9 compact 640x360 3 boutons à droite", "16:9 compact 640x360 3 boutons à gauche", "16:9 compact 640x360 encoche à gauche + 3 boutons à droite",
  "tablette 4:3 800x600 encoche à gauche + 3 boutons à droite",       // peu réaliste : une tablette n'a pas d'encoche sur le côté
]);
const E = 1e-6;
const boardRect = (b) => ({ x: b.left, y: b.top, w: b.cssW, h: b.cssH });
/** Chevauchement STRICT (se toucher par un bord n'est pas chevaucher). */
const overlaps = (a, b) => a.x < b.x + b.w - E && b.x < a.x + a.w - E && a.y < b.y + b.h - E && b.y < a.y + a.h - E;
const inside = (r, x0, y0, x1, y1) => r.x >= x0 - E && r.y >= y0 - E && r.x + r.w <= x1 + E && r.y + r.h <= y1 + E;

/** Tous les rectangles d'une mise en page : groupes (zones tactiles) et boutons, corps compris. */
const allRects = (lay) => {
  const out = [];
  for (const [k, r] of Object.entries(lay.groups)) if (r) out.push(["groupe " + k, r, true]);
  for (const [k, r] of Object.entries(lay.buttons)) { if (Array.isArray(r)) r.forEach((x, i) => out.push([k + " " + i, x, false])); else out.push(["bouton " + k, r, false]); }
  return out;
};
const ROBOT_COUNTS = [0, 2, 3, 4];

test("mise en page : sur 17 formats (16:9 compact à tablette 4:3, pliants compris), 10 jeux de zones sûres (encoche, gestes, 3 boutons) et 0 à 4 corps, AUCUN élément des colonnes (ni sa zone tactile) ne chevauche le plateau, la barre ou un autre élément", () => {
  let n = 0;
  for (const [ratio, w, h] of SCREENS) for (const [insName, ins] of INSETS) for (const robots of ROBOT_COUNTS) {
    const lay = computeScreenLayout(w, h, ins, { barH: BAR_H, controls: true, robots }), tag = `${ratio} ${w}x${h} ${insName} ${robots} corps`;
    const board = boardRect(lay.board), bar = { x: 0, y: ins.top, w, h: BAR_H };
    assert.ok(Math.abs(board.w / board.h - 16 / 9) < 1e-9, `${tag} : plateau 16:9`);
    assert.ok(inside(board, ins.left, ins.top + BAR_H, w - ins.right, h - ins.bottom), `${tag} : plateau sous la barre, dans la zone sûre`);
    for (const [k, r] of allRects(lay)) {
      assert.ok(!overlaps(r, board), `${tag} : « ${k} » chevauche le plateau ${JSON.stringify(r)} / ${JSON.stringify(board)}`);
      assert.ok(!overlaps(r, bar), `${tag} : « ${k} » chevauche la barre`);
      assert.ok(inside(r, ins.left, ins.top, w - ins.right, h - ins.bottom), `${tag} : « ${k} » sort de la zone sûre`);
    }
    const gs = allRects(lay).filter((x) => x[2]);
    for (let i = 0; i < gs.length; i++) for (let j = i + 1; j < gs.length; j++) assert.ok(!overlaps(gs[i][1], gs[j][1]), `${tag} : ${gs[i][0]} / ${gs[j][0]}`);
    const rb = lay.buttons.robots;
    for (let i = 0; i < rb.length; i++) for (let j = i + 1; j < rb.length; j++) assert.ok(!overlaps(rb[i], rb[j]), `${tag} : corps ${i} / ${j}`);
    n++;
  }
  assert.equal(n, SCREENS.length * INSETS.length * ROBOT_COUNTS.length);
});

test("colonne de droite : ⏻, REC (réservé) et ▲ de la même taille, posés DEPUIS LE BAS, espaces égaux plafonnés à 24 px, plus d'un bouton d'écart entre ⏻ et ▲", () => {
  for (const [ratio, w, h] of SCREENS) for (const [insName, ins] of INSETS) {
    const { buttons: b, groups: g, btn, board } = computeScreenLayout(w, h, ins, { barH: BAR_H, controls: true }), tag = `${ratio} ${w}x${h} ${insName}`;
    for (const k of ["jump", "rec", "die"]) assert.deepEqual([b[k].w, b[k].h], [btn, btn], `${tag} : ${k} de ${btn} px`);
    assert.ok(g.die.y < g.rec.y && g.rec.y < g.jump.y, `${tag} : ⏻ puis REC puis ▲, de haut en bas`);
    const s1 = g.rec.y - (g.die.y + g.die.h), s2 = g.jump.y - (g.rec.y + g.rec.h);
    assert.ok(Math.abs(s1 - s2) < E && s1 >= -E && s1 <= CONTROL_GEOM.stackGapMax + E, `${tag} : espaces égaux et plafonnés (${s1} / ${s2})`);
    assert.ok(g.jump.y - (g.die.y + g.die.h) >= btn - E, `${tag} : au moins un bouton d'écart entre ⏻ et ▲`);
    assert.ok(g.die.y >= ins.top + BAR_H - E, `${tag} : ⏻ sous la barre`);
    assert.ok(b.die.x >= board.left + board.cssW - E && b.die.x === b.jump.x, `${tag} : ⏻ dans la marge droite, au-dessus de ▲`);
  }
});

test("colonne de gauche : compteurs en haut, boutons de corps dessous (deux par rangée, 56 px), ◀ ▶ en bas sur la même rangée que ▲", () => {
  for (const [ratio, w, h] of SCREENS) for (const [insName, ins] of INSETS) for (const robots of [2, 3, 4]) {
    const { buttons: b, groups: g, btn, board, countersInColumn, robotsInColumn } = computeScreenLayout(w, h, ins, { barH: BAR_H, controls: true, robots }), tag = `${ratio} ${w}x${h} ${insName} ${robots} corps`;
    assert.equal(b.left.y, b.jump.y, `${tag} : ◀ ▶ et ▲ sur la même rangée`); assert.equal(b.right.y, b.jump.y);
    for (const k of ["left", "right"]) assert.deepEqual([b[k].w, b[k].h], [btn, btn], `${tag} : ${k} de ${btn} px`);
    assert.ok(b.left.x < b.right.x && b.right.x + btn <= board.left + E, `${tag} : ◀ puis ▶, à gauche du plateau`);
    assert.ok(Math.abs(g.left.y + g.left.h - (h - ins.bottom - CONTROL_GEOM.edge)) < E, `${tag} : la rangée est en bas`);
    if (countersInColumn) assert.ok(Math.abs(g.counters.y - (ins.top + BAR_H + CONTROL_GEOM.edge)) < E, `${tag} : compteurs en haut de la colonne`);
    if (robotsInColumn) {
      assert.equal(b.robots.length, robots);
      assert.ok(g.robots.y >= g.counters.y + g.counters.h - E && g.robots.y + g.robots.h <= g.left.y + E, `${tag} : corps entre les compteurs et ◀ ▶`);
      for (const r of b.robots) assert.deepEqual([r.w, r.h], [CONTROL_GEOM.robot, CONTROL_GEOM.robot]);
      assert.equal(new Set(b.robots.map((r) => r.y)).size, Math.ceil(robots / 2), `${tag} : deux corps par rangée`);
    } else assert.equal(b.robots.length, 0, `${tag} : corps dans la barre, rien dans la colonne`);
  }
});

test("RÈGLE DE REPLI : les corps vont dans la colonne de gauche si et seulement si toute la pile y tient ; sinon ils restent dans la barre", () => {
  const G = CONTROL_GEOM;
  let inCol = 0, inBar = 0;
  for (const [ratio, w, h] of SCREENS) for (const [insName, ins] of INSETS) for (const robots of [2, 3, 4]) {
    const lay = computeScreenLayout(w, h, ins, { barH: BAR_H, controls: true, robots }), tag = `${ratio} ${w}x${h} ${insName} ${robots} corps`;
    const rows = Math.ceil(robots / 2), need = G.edge + G.counters + G.edge + rows * G.robot + (rows - 1) * G.robotGap + 2 * G.pad + G.edge;
    const fits = ins.top + BAR_H + need <= lay.groups.left.y + E;
    assert.equal(lay.robotsInColumn, fits, `${tag} : il faut ${need} px au-dessus de ◀ ▶`);
    if (fits) inCol++; else inBar++;
  }
  assert.ok(inCol > 0 && inBar > 0, `les deux cas existent dans la matrice (${inCol} dans la colonne, ${inBar} dans la barre)`);
  const pixel = computeScreenLayout(915, 412, INSETS[0][1], { barH: BAR_H, controls: true, robots: 4 });
  assert.equal(pixel.robotsInColumn, true, "Pixel 9a : 4 corps dans la colonne");
  const gest = computeScreenLayout(780, 360, { top: 0, right: 0, bottom: 24, left: 0 }, { barH: BAR_H, controls: true, robots: 3 });
  assert.equal(gest.robotsInColumn, false, "19.5:9 de 360 px avec barre de gestes : 3 corps -> dans la barre");
  assert.equal(computeScreenLayout(915, 412, INSETS[0][1], { barH: BAR_H, controls: true, robots: 1 }).robotsInColumn, false, "un seul corps : aucun bouton");
});

test("équipe en ORDRE IMPOSÉ : la file (2 à 8 icônes) ne chevauche rien, sur toute la matrice ; elle va dans la colonne si et seulement si elle y tient", () => {
  const G = CONTROL_GEOM;
  let inCol = 0;
  for (const [ratio, w, h] of SCREENS) for (const [insName, ins] of INSETS) for (const queue of [2, 4, 8]) {
    const lay = computeScreenLayout(w, h, ins, { barH: BAR_H, controls: true, queue }), tag = `${ratio} ${w}x${h} ${insName} file de ${queue}`;
    const board = boardRect(lay.board);
    for (const [k, r] of allRects(lay)) assert.ok(!overlaps(r, board) && inside(r, ins.left, ins.top + BAR_H, w - ins.right, h - ins.bottom), `${tag} : « ${k} »`);
    const gs = allRects(lay).filter((x) => x[2]);
    for (let i = 0; i < gs.length; i++) for (let j = i + 1; j < gs.length; j++) assert.ok(!overlaps(gs[i][1], gs[j][1]), `${tag} : ${gs[i][0]} / ${gs[j][0]}`);
    assert.equal(lay.buttons.robots.length, 0, `${tag} : pas de boutons de corps en ordre imposé`);
    const per = Math.floor((lay.groups.left.w - 2 * G.pad + G.queueGap) / (G.queueIcon + G.queueGap)), rows = Math.ceil(queue / per);
    const fits = ins.top + BAR_H + G.edge + G.counters + G.edge + rows * G.queueIcon + (rows - 1) * G.queueGap + 2 * G.pad + G.edge <= lay.groups.left.y + E;
    assert.equal(lay.queueInColumn, fits, tag);
    if (fits) { inCol++; assert.equal(lay.buttons.queue.length, queue); for (const q of lay.buttons.queue) assert.ok(inside(q, lay.groups.queue.x, lay.groups.queue.y, lay.groups.queue.x + lay.groups.queue.w, lay.groups.queue.y + lay.groups.queue.h), `${tag} : icône dans la file`); }
  }
  assert.ok(inCol > 0, "la file tient dans la colonne sur la plupart des formats");
  assert.equal(computeScreenLayout(640, 360, INSETS[0][1], { barH: BAR_H, controls: true, queue: 8 }).queueInColumn, true, "8 robots tiennent même sur 640 x 360");
});

test("mise en page : zones tactiles d'au moins 48 dp (commandes, corps et barre du haut)", () => {
  for (const [, w, h] of SCREENS) {
    const { btn } = computeScreenLayout(w, h, INSETS[0][1], { barH: BAR_H, controls: true });
    assert.ok(btn >= 60, `boutons ◀ ▶ ▲ ⏻ : ${btn}`);
  }
  assert.ok(CONTROL_GEOM.robot >= 48, "boutons de corps de la colonne");
  const S = BAR_SIZES;
  for (const [k, v] of [["menu (hauteur)", S.menuH], ["menu (largeur)", S.menuW], ["robot (repli)", S.robot], ["loupe / cible", S.tool], ["mini-carte (hauteur)", S.miniH]]) assert.ok(v >= 48, `${k} : ${v}`);
  assert.ok(S.h >= Math.max(S.menuH, S.robot, S.tool, S.miniH), "tout tient dans la hauteur de la barre");
  assert.equal(S.h, 64, "barre de 64 px");
});

test("barre du haut : elle tient en largeur, avec ou sans le repli des compteurs et des corps", () => {
  assert.ok(barMinWidth(0, {}, { counters: false }) <= 640, `MENU, mini-carte, loupe, cible : ${barMinWidth(0, {}, { counters: false })} px`);
  assert.ok(barMinWidth(3) <= 640, `repli, 3 corps : ${barMinWidth(3)} px`);
  assert.ok(barMinWidth(4, { left: 48 }) <= 780, `repli, 4 corps, encoche : ${barMinWidth(4, { left: 48 })} px`);
  assert.ok(barMinWidth(1, {}, { counters: false }) < barMinWidth(2), "un seul corps : pas de boutons de robot");
});

test("mise en page : le plateau ne passe jamais sous la taille minimale lisible (200 dp de haut), hors cas connus listés pour décision", () => {
  const small = [];
  for (const [ratio, w, h] of SCREENS) for (const [insName, ins] of INSETS) {
    const tag = `${ratio} ${w}x${h} ${insName}`, b = computeScreenLayout(w, h, ins, { barH: BAR_H, controls: true }).board;
    if (b.cssH < MIN_BOARD_H - E) small.push(tag);
    else assert.ok(b.cssW >= MIN_BOARD_H * 16 / 9 - E, `${tag} : largeur`);
  }
  for (const t of small) assert.ok(KNOWN_SMALL.has(t), `NOUVEAU cas sous ${MIN_BOARD_H} dp : ${t}`);
  for (const t of KNOWN_SMALL) assert.ok(small.includes(t), `cas connu qui n'est plus petit (à retirer de la liste) : ${t}`);
});

test("mise en page : sans commandes (ordinateur), le plateau ne réserve aucune marge ; sans barre (éditeur), il monte en haut", () => {
  const ins = INSETS[0][1];
  const pc = computeScreenLayout(1920, 1080, ins, { barH: BAR_H, controls: false });
  assert.equal(pc.groups, null); assert.equal(pc.buttons, null);
  assert.ok(Math.abs(pc.board.cssH - (1080 - BAR_H)) < 1e-6, "toute la hauteur sous la barre");
  const ed = computeScreenLayout(1920, 1080, ins, { barH: 0, controls: false });
  assert.equal(ed.bar, null); assert.equal(ed.board.top, 0); assert.equal(ed.board.cssW, 1920);
});
