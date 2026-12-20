// STATIONS : placement de la bulle de choix (fonction pure, sans navigateur).
import test from "node:test";
import assert from "node:assert/strict";
import { bubbleLayout, BUBBLE } from "../src/platform/bubble.js";

const inside = (L, a) => L.x >= a.left && L.x + L.w <= a.right && L.y >= a.top && L.y + L.h <= a.bottom;
const overlap = (L, anc) => L.y < anc.bottom && anc.top < L.y + L.h && L.x < anc.x && anc.x < L.x + L.w;

test("bulle : cases d'au moins 48 dp, côte à côte sans se toucher, dans la bulle", () => {
  for (let n = 2; n <= 4; n++) {
    const L = bubbleLayout({ x: 300, top: 200, bottom: 260 }, n, { left: 0, top: 64, right: 915, bottom: 412 });
    assert.equal(L.cells.length, n);
    for (const [j, c] of L.cells.entries()) {
      assert.ok(c.w >= 48 && c.h >= 48);
      assert.ok(c.x >= L.x && c.x + c.w <= L.x + L.w && c.y >= L.y && c.y + c.h <= L.y + L.h);
      if (j) assert.ok(c.x >= L.cells[j - 1].x + L.cells[j - 1].w + 4, "un écart entre deux cases");
    }
  }
});

test("bulle : au-dessus de la station si la place le permet, sinon en dessous ; pointe sur la station", () => {
  const area = { left: 0, top: 64, right: 915, bottom: 412 };
  const up = bubbleLayout({ x: 400, top: 250, bottom: 300 }, 2, area);
  assert.equal(up.side, "above");
  assert.ok(up.y + up.h <= 250, "ne recouvre pas la station");
  assert.equal(up.tipX, 400);
  const low = bubbleLayout({ x: 400, top: 90, bottom: 140 }, 2, area);
  assert.equal(low.side, "below");
  assert.ok(low.y >= 140, "ne recouvre pas la station");
});

test("bulle : reste DANS l'écran (Pixel 9a 915×412 et 640×360) même station au bord, dans un coin ou hors champ", () => {
  let cases = 0;
  for (const [W, H, ins] of [[915, 412, { left: 0, right: 0, top: 0, bottom: 0 }], [915, 412, { left: 48, right: 24, top: 0, bottom: 0 }], [640, 360, { left: 0, right: 0, top: 0, bottom: 0 }]]) {
    const area = { left: ins.left, right: W - ins.right, top: ins.top + 64, bottom: H - ins.bottom };
    for (let n = 2; n <= 4; n++) for (let x = -200; x <= W + 200; x += 20) for (let top = -100; top <= H + 100; top += 20) {
      const anc = { x, top, bottom: top + 45 }, L = bubbleLayout(anc, n, area);
      assert.ok(inside(L, area), `${W}×${H} n=${n} station (${x}, ${top})`);
      for (const c of L.cells) assert.ok(c.x >= area.left && c.x + c.w <= area.right && c.y >= area.top && c.y + c.h <= area.bottom);
      // station visible et assez de place au-dessus OU en dessous : la bulle ne la cache pas
      const room = anc.top - area.top >= L.h + BUBBLE.tip + BUBBLE.margin || area.bottom - anc.bottom >= L.h + BUBBLE.tip + BUBBLE.margin;
      if (room && x > area.left && x < area.right) assert.ok(!overlap(L, anc), "la bulle ne recouvre pas la station");
      cases++;
    }
  }
  assert.ok(cases > 3000);
});

test("bulle : une seule façon de la placer (au-dessus de la station, sinon en dessous) ; l'ancienne ancre « bouton » (left/right) n'existe plus", () => {
  const area = { left: 0, top: 64, right: 640, bottom: 360 };
  const a = bubbleLayout({ x: 40, top: 200, bottom: 256 }, 3, area), b = bubbleLayout({ x: 40, top: 200, bottom: 256, left: 12, right: 68 }, 3, area);
  assert.deepEqual(b, a, "left/right ignorés");
  assert.ok(["above", "below"].includes(a.side) && !("tipY" in a));
});
