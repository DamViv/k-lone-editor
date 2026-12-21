// Collage au sol ou au plafond (21/12/2026) : bouton, inverseur et station posés ou déplacés près d'une surface s'y collent et
// s'orientent vers elle (cœur commun, src/editor/core/edit.js settleOnSurface ; outils src/editor/core/tools.js). Salles en
// mémoire : sol (haut à y 640), plafond (bas à y 100), plateforme (y 400 à 432, x 400 à 600), bloc traversable (x 800 à 1000).
import test from "node:test";
import assert from "node:assert/strict";
import { newLevelDoc } from "../src/editor/model.js";
import { settleOnSurface, nearestSurface, rectOf, PLATE_SIZE, ROBOT_SIZE } from "../src/editor/core/edit.js";
import { applyClickTool, applyDrawTool, moveSnapped, surfaceReach } from "../src/editor/core/tools.js";
import { padRests } from "../src/core/loader.js";
import { srcMutant } from "./helpers/src-mutant.js";

const REACH = 32;
function room() {
  const d = newLevelDoc("perso-colle", "Collage");
  d.terrain.push({ x: 400, y: 400, w: 200, h: 32 }, { x: 800, y: 400, w: 200, h: 32, ghost: true });
  return d;
}
const plateOf = (d, id = "bouton1") => d.plates.find((p) => p.id === id);
const lastTrap = (d) => d.traps.at(-1);

test("bouton posé 20 px au-dessus du sol : son bas touche le sol, tourné vers le haut", () => {
  const { doc } = applyClickTool(room(), "plate", { x: 200, y: 615 }, 16, REACH);
  const p = plateOf(doc);
  assert.equal(p.rect.y + p.rect.h, 640);
  assert.equal(p.facing, undefined);
});

test("bouton posé juste sous le plafond : son haut touche le plafond, tourné vers le bas", () => {
  const { doc } = applyClickTool(room(), "plate", { x: 200, y: 112 }, 16, REACH);
  const p = plateOf(doc);
  assert.equal(p.rect.y, 100);
  assert.equal(p.facing, "DOWN");
});

test("bouton sur une plateforme ET sous elle : la surface la plus proche gagne (dessus ou dessous)", () => {
  const top = plateOf(applyClickTool(room(), "plate", { x: 500, y: 392 }, 16, REACH).doc);
  assert.equal(top.rect.y + top.rect.h, 400); assert.equal(top.facing, undefined);
  const under = plateOf(applyClickTool(room(), "plate", { x: 500, y: 442 }, 16, REACH).doc);
  assert.equal(under.rect.y, 432); assert.equal(under.facing, "DOWN");
});

test("loin de toute surface, sur un bloc traversable, ou en placement libre : rien n'est collé", () => {
  const far = plateOf(applyClickTool(room(), "plate", { x: 200, y: 300 }, 16, REACH).doc);
  assert.ok(far.rect.y + far.rect.h < 600 && far.rect.y > 140, "reste en l'air");
  const ghost = plateOf(applyClickTool(room(), "plate", { x: 900, y: 383 }, 16, REACH).doc);
  assert.notEqual(ghost.rect.y + ghost.rect.h, 400, "un bloc traversable n'est pas un appui");
  const free = plateOf(applyClickTool(room(), "plate", { x: 200, y: 615 }, 1 / 16, REACH).doc);
  assert.notEqual(free.rect.y + free.rect.h, 640, "placement libre : pas de collage");
});

test("inverseur tracé près du plafond : collé dessous, ↓ ; près du sol : collé dessus, ↑ ; le chargeur l'accepte (padRests)", () => {
  const d1 = applyDrawTool(room(), "inverter", { x: 300, y: 110, w: 0, h: 0 }, 16, REACH).doc, t1 = lastTrap(d1);
  assert.equal(t1.rect.y, 100); assert.equal(t1.params.dir, "DOWN");
  assert.ok(padRests(d1.terrain, t1.rect, false));
  const d2 = applyDrawTool(room(), "inverter", { x: 300, y: 620, w: 0, h: 0 }, 16, REACH).doc, t2 = lastTrap(d2);
  assert.equal(t2.rect.y + t2.rect.h, 640); assert.equal(t2.params.dir, "UP");
  assert.ok(padRests(d2.terrain, t2.rect, true));
});

test("station : posée sur le sol ; à gravité inversée, collée au plafond seulement ; sa gravité n'est jamais changée", () => {
  const d = room();
  delete d.entry; delete d.roster; delete d.startChassis;
  d.stations = [{ id: "s1", x: 80, y: 300, bodies: ["RUNNER"], pre: "RUNNER" }];
  d.budget = { total: 3 };
  const down = settleOnSurface(d, { kind: "station", id: "s1" }, 400);
  assert.equal(down.stations[0].y + ROBOT_SIZE.h, 640, "sur le sol (portée large)");
  const inv = JSON.parse(JSON.stringify(d)); inv.stations[0].gravity = -1; inv.stations[0].y = 130;
  const up = settleOnSurface(inv, { kind: "station", id: "s1" }, REACH);
  assert.equal(up.stations[0].y, 100, "sous le plafond");
  assert.equal(up.stations[0].gravity, -1);
  const near = JSON.parse(JSON.stringify(inv)); near.stations[0].y = 640 - ROBOT_SIZE.h - 10;
  assert.equal(settleOnSurface(near, { kind: "station", id: "s1" }, REACH), near, "gravité inversée : le sol n'est pas un appui");
  const placed = applyClickTool(d, "station", { x: 300, y: 620 }, 16, REACH);
  const s2 = placed.doc.stations.find((s) => s.id === placed.ref.id);
  assert.equal(s2.y + ROBOT_SIZE.h, 640);
});

test("déplacer un bouton du sol au plafond le retourne ; le ramener au sol le remet à l'endroit", () => {
  const a = applyClickTool(room(), "plate", { x: 200, y: 615 }, 16, REACH), ref = a.ref;
  const up = moveSnapped(a.doc, ref, 200, 108, 16, REACH);
  assert.equal(plateOf(up).rect.y, 100); assert.equal(plateOf(up).facing, "DOWN");
  const back = moveSnapped(up, ref, 200, 640 - PLATE_SIZE.h - 12, 16, REACH);
  assert.equal(plateOf(back).rect.y + PLATE_SIZE.h, 640); assert.equal(plateOf(back).facing, undefined);
});

test("les autres éléments ne se collent pas (bloc, sortie) ; portée : 32 px d'écran, au moins 16 px du monde", () => {
  const d = room(), r = rectOf(d, { kind: "exit" });
  const m = moveSnapped(d, { kind: "exit" }, r.x, r.y - 20, 16, REACH);
  assert.equal(rectOf(m, { kind: "exit" }).y, Math.round((r.y - 20 + r.h) / 16) * 16 - r.h);
  assert.equal(surfaceReach(1), 32); assert.equal(surfaceReach(0.5), 64); assert.equal(surfaceReach(4), 16);
});

test("défauts réintroduits : bloc traversable compté, centre ignoré, bouton non retourné : vus", async () => {
  const ghost = await srcMutant("src/editor/core/edit.js", [["if (!isRect(t) || t.ghost === true || cx < t.x || cx > t.x + t.w) continue;", "if (!isRect(t) || cx < t.x || cx > t.x + t.w) continue;"]]);
  assert.ok(ghost.nearestSurface(room(), { x: 885, y: 380, w: 30, h: 6 }, REACH, ["floor"]), "le mutant colle au bloc traversable");
  assert.equal(nearestSurface(room(), { x: 885, y: 380, w: 30, h: 6 }, REACH, ["floor"]), null);
  const center = await srcMutant("src/editor/core/edit.js", [["if (!isRect(t) || t.ghost === true || cx < t.x || cx > t.x + t.w) continue;", "if (!isRect(t) || t.ghost === true) continue;"]]);
  assert.ok(center.nearestSurface(room(), { x: 640, y: 380, w: 30, h: 6 }, REACH, ["floor"]), "le mutant colle hors de la plateforme");
  assert.equal(nearestSurface(room(), { x: 640, y: 380, w: 30, h: 6 }, REACH, ["floor"]), null);
  const facing = await srcMutant("src/editor/core/edit.js", [["if (ref.kind === \"plate\") { const p = findPlate(n, ref.id); if (down) p.facing = \"DOWN\"; else delete p.facing; }", ""]]);
  const d = applyClickTool(room(), "plate", { x: 200, y: 300 }, 16, REACH).doc;
  plateOf(d).rect.y = 108;
  assert.equal(plateOf(facing.settleOnSurface(d, { kind: "plate", id: "bouton1" }, REACH)).facing, undefined, "le mutant ne retourne pas");
  assert.equal(plateOf(settleOnSurface(d, { kind: "plate", id: "bouton1" }, REACH)).facing, "DOWN");
});
