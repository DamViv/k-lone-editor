// Décor : fond (ciel, skyline de ville, brume) et terrain (panneaux métalliques).
// Les deux sont dessinés UNE SEULE FOIS par niveau dans un canvas hors écran, puis recopiés à chaque
// image (un drawImage : quasi gratuit sur mobile). Aucune image externe : tout est dessiné par code.
// Le hasard est un PRNG local graîné par l'identifiant du niveau : un niveau a toujours le même décor.

const W = 1280, H = 720;
const S = 1 / 16;

function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  let s = h >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/**
 * Fond : dégradé de nuit, halo d'horizon, deux plans de gratte-ciel avec fenêtres allumées, enseignes néon, brume.
 * @param {(w:number,h:number)=>any} createCanvas
 * @param {Object} level
 * @param {number} [scale=2] Facteur de résolution du canvas (2 = deux fois plus de pixels que le monde).
 * @returns {any} canvas (1280*scale) x (720*scale)
 */
export function buildBackground(createCanvas, level, scale = 2) {
  const cv = createCanvas(W * scale, H * scale);                 // haute résolution : net même zoomé
  const g = cv.getContext("2d");
  g.scale(scale, scale);
  const rnd = seeded("bg:" + level.id);

  // ciel
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#04060e"); sky.addColorStop(0.45, "#0a1022"); sky.addColorStop(0.8, "#160f2c"); sky.addColorStop(1, "#1a1030");
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  // halo de l'horizon (magenta à gauche, turquoise à droite)
  for (const [x, col] of [[300, "rgba(190,40,200,0.20)"], [960, "rgba(0,200,255,0.16)"]]) {
    const r = g.createRadialGradient(x, 640, 10, x, 640, 520);
    r.addColorStop(0, col); r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r; g.fillRect(0, 0, W, H);
  }
  // étoiles
  g.fillStyle = "#8fb4d8";
  for (let i = 0; i < 60; i++) { g.globalAlpha = 0.15 + rnd() * 0.35; g.fillRect(rnd() * W, rnd() * 330, 1.3, 1.3); }
  g.globalAlpha = 1;

  // une grande lune-hologramme (anneaux) : repère visuel + profondeur
  g.strokeStyle = "rgba(0,207,255,0.10)"; g.lineWidth = 2;
  for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(1010, 190, 70 + k * 16, 0, Math.PI * 2); g.stroke(); }
  g.fillStyle = "rgba(0,207,255,0.05)"; g.beginPath(); g.arc(1010, 190, 70, 0, Math.PI * 2); g.fill();

  const skyline = (baseY, minH, maxH, fill, winAlpha, density, seedShift, out) => {
    let x = -20;
    while (x < W + 20) {
      const bw = 38 + rnd() * 70, bh = minH + rnd() * (maxH - minH);
      g.fillStyle = fill; g.fillRect(x, baseY - bh, bw, bh + 200);
      if (out) out.push({ x, w: bw, top: baseY - bh, baseY });
      // toit et antenne
      if (rnd() < 0.5) { g.fillRect(x + bw * 0.4, baseY - bh - 14 - rnd() * 18, 2, 30); }
      // fenêtres
      for (let wy = baseY - bh + 8; wy < baseY - 6; wy += 9) {
        for (let wx = x + 5; wx < x + bw - 6; wx += 8) {
          if (rnd() < density) {
            const c = rnd();
            g.fillStyle = c < 0.55 ? "#2fd4ff" : c < 0.85 ? "#ff9a3c" : "#e05cff";
            g.globalAlpha = winAlpha * (0.4 + rnd() * 0.6);
            g.fillRect(wx, wy, 3, 4);
          }
        }
      }
      g.globalAlpha = 1;
      x += bw + 2 + rnd() * 6;
    }
  };
  const farBuildings = [];
  skyline(520, 90, 250, "#0f1b36", 0.50, 0.14, 0, farBuildings);     // façades un peu plus claires que le ciel : on voit les immeubles qui portent les enseignes
  // Enseignes néon : ACCROCHÉES aux façades des immeubles lointains (et non flottant dans le ciel, où elles ressemblaient à des
  // plateformes). Verticales, sans contour fermé, ternes : impossible de les prendre pour du terrain.
  for (const s of planSigns(farBuildings, rnd)) {
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    const halo = g.createRadialGradient(cx, cy, 2, cx, cy, s.h * 0.7);
    halo.addColorStop(0, s.color + "38"); halo.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = halo; g.fillRect(cx - s.h, cy - s.h, s.h * 2, s.h * 2);
    g.fillStyle = s.color; g.globalAlpha = 0.14; g.fillRect(s.x, s.y, s.w, s.h);                  // le tube, à peine plus clair que la façade
    g.globalAlpha = 0.55; g.strokeStyle = s.color; g.lineWidth = 1.6; g.beginPath();                // des traits d'enseigne empilés
    for (let gy = s.y + 6; gy < s.y + s.h - 4; gy += 8) {
      const len = s.w * (0.45 + rnd() * 0.45);
      g.moveTo(cx - len / 2, gy); g.lineTo(cx + len / 2, gy);
    }
    g.stroke(); g.globalAlpha = 1;
  }
  // brume entre les plans
  const fog1 = g.createLinearGradient(0, 380, 0, 600);
  fog1.addColorStop(0, "rgba(40,20,80,0)"); fog1.addColorStop(1, "rgba(60,30,110,0.35)");
  g.fillStyle = fog1; g.fillRect(0, 380, W, 220);
  skyline(640, 60, 190, "#070c1a", 0.85, 0.20, 1);

  // brume basse
  const fog2 = g.createLinearGradient(0, 560, 0, H);
  fog2.addColorStop(0, "rgba(20,10,40,0)"); fog2.addColorStop(1, "rgba(12,6,28,0.65)");
  g.fillStyle = fog2; g.fillRect(0, 560, W, 160);

  // câbles et tuyaux suspendus (ambiance industrielle des halles)
  g.strokeStyle = "rgba(10,16,30,0.9)"; g.lineWidth = 5;
  for (let i = 0; i < 6; i++) {
    const x0 = 80 + i * 230 + rnd() * 60, sag = 40 + rnd() * 50;
    g.beginPath(); g.moveTo(x0, 90); g.quadraticCurveTo(x0 + 130, 90 + sag, x0 + 260, 90); g.stroke();
  }
  g.strokeStyle = "rgba(0,207,255,0.06)"; g.lineWidth = 1;
  for (let x = 0; x <= W; x += 80) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  for (let y = 0; y <= H; y += 80) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  return cv;
}

/** Couleurs des enseignes (le rose, le cyan, l'orange, le vert d'avant, mais seulement en lueur). */
const SIGN_COLORS = ["#ff3fa8", "#2fd4ff", "#ff9a3c", "#7aff6a"];

/**
 * Où mettre les enseignes ? Fonction PURE (testable) : on choisit des immeubles assez larges et assez espacés, et on place
 * sur chacun une enseigne VERTICALE entièrement contenue dans sa façade.
 * @param {{x:number,w:number,top:number,baseY:number}[]} buildings Immeubles lointains, de gauche à droite.
 * @param {() => number} rnd Générateur pseudo-aléatoire (0..1) : le décor est reproductible.
 * @returns {{x:number,y:number,w:number,h:number,color:string,building:number}[]}
 */
export function planSigns(buildings, rnd) {
  const signs = [];
  let lastX = -1e9;
  buildings.forEach((b, i) => {
    if (b.w < 44 || b.x < 30 || b.x + b.w > W - 30 || b.x - lastX < 150 || rnd() > 0.5) return;
    const w = 12 + Math.floor(rnd() * 8);                                   // 12 à 19 px : étroite
    const maxH = Math.max(30, b.baseY - b.top - 60);
    const h = Math.min(maxH, 46 + Math.floor(rnd() * 40));                  // 46 à 85 px : toujours plus haute que large
    const y = b.top + 12 + Math.floor(rnd() * 14);
    const x = Math.round(b.x + (b.w - w) / 2);
    signs.push({ x, y, w, h, color: SIGN_COLORS[signs.length % SIGN_COLORS.length], building: i });
    lastX = b.x;
  });
  return signs;
}

/** Une arête est-elle à l'air libre ? (aucun autre rectangle de terrain juste derrière) */
function exposed(r, others, side) {
  const e = 2;
  for (const o of others) {
    if (o === r) continue;
    let pt;
    if (side === "top") pt = [r.x + r.w / 2, r.y - e];
    else if (side === "bottom") pt = [r.x + r.w / 2, r.y + r.h + e];
    else if (side === "left") pt = [r.x - e, r.y + r.h / 2];
    else pt = [r.x + r.w + e, r.y + r.h / 2];
    if (pt[0] >= o.x && pt[0] <= o.x + o.w && pt[1] >= o.y && pt[1] <= o.y + o.h) return false;
  }
  return true;
}

/**
 * Terrain : panneaux de métal sombre, joints, rivets, liseré néon sur les arêtes exposées, bandes de danger.
 * @param {(w:number,h:number)=>any} createCanvas
 * @param {Object} level
 * @param {number} [scale=2] Facteur de résolution du canvas.
 * @returns {any} canvas (1280*scale) x (720*scale), transparent
 */
export function buildTerrain(createCanvas, level, scale = 2) {
  const cv = createCanvas(W * scale, H * scale);
  const g = cv.getContext("2d");
  g.scale(scale, scale);
  const rnd = seeded("terrain:" + level.id);
  const rects = level.terrain.filter((t) => !t.hidden).map((t) => ({ x: t.x * S, y: t.y * S, w: t.w * S, h: t.h * S }));            // un bloc CACHÉ n'est pas dessiné ici (voir reveal.js)
  for (const r of rects) {
    if (r.w <= 0 || r.h <= 0) continue;
    // fond : dégradé vertical + grain de panneaux
    const gr = g.createLinearGradient(0, r.y, 0, r.y + Math.min(r.h, 160));
    gr.addColorStop(0, "#1d2638"); gr.addColorStop(1, "#0e131e");
    g.fillStyle = gr; g.fillRect(r.x, r.y, r.w, r.h);
    g.save();
    g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
    // panneaux de teintes légèrement différentes
    const pw = 40, ph = 40;
    for (let yy = Math.floor(r.y / ph) * ph; yy < r.y + r.h; yy += ph) {
      for (let xx = Math.floor(r.x / pw) * pw; xx < r.x + r.w; xx += pw) {
        g.fillStyle = rnd() < 0.5 ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.12)";
        g.fillRect(xx, yy, pw, ph);
      }
    }
    // joints
    g.strokeStyle = "rgba(0,0,0,0.45)"; g.lineWidth = 1;
    g.beginPath();
    for (let xx = Math.ceil(r.x / pw) * pw; xx < r.x + r.w; xx += pw) { g.moveTo(xx + 0.5, r.y); g.lineTo(xx + 0.5, r.y + r.h); }
    for (let yy = Math.ceil(r.y / ph) * ph; yy < r.y + r.h; yy += ph) { g.moveTo(r.x, yy + 0.5); g.lineTo(r.x + r.w, yy + 0.5); }
    g.stroke();
    g.strokeStyle = "rgba(120,160,220,0.07)";
    g.beginPath();
    for (let xx = Math.ceil(r.x / pw) * pw; xx < r.x + r.w; xx += pw) { g.moveTo(xx + 1.5, r.y); g.lineTo(xx + 1.5, r.y + r.h); }
    g.stroke();
    // rivets aux coins des panneaux
    g.fillStyle = "rgba(150,175,215,0.22)";
    for (let yy = Math.ceil(r.y / ph) * ph; yy < r.y + r.h; yy += ph) {
      for (let xx = Math.ceil(r.x / pw) * pw; xx < r.x + r.w; xx += pw) { g.fillRect(xx - 3, yy - 3, 2, 2); g.fillRect(xx + 2, yy + 2, 2, 2); }
    }
    g.restore();
    // arêtes exposées : liseré clair + néon discret
    const edge = (x1, y1, x2, y2, col, alpha, lw) => { g.strokeStyle = col; g.globalAlpha = alpha; g.lineWidth = lw; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.globalAlpha = 1; };
    if (exposed(r, rects, "top")) {
      edge(r.x, r.y + 1, r.x + r.w, r.y + 1, "#6f87b0", 0.9, 2);
      edge(r.x, r.y + 3.5, r.x + r.w, r.y + 3.5, "#00cfff", 0.28, 2);
      // petits nœuds de circuit sur le sol
      g.fillStyle = "#00cfff"; g.globalAlpha = 0.25;
      for (let xx = r.x + 18; xx < r.x + r.w - 10; xx += 48 + rnd() * 40) g.fillRect(xx, r.y + 7, 8, 2);
      g.globalAlpha = 1;
    }
    if (exposed(r, rects, "bottom")) {
      edge(r.x, r.y + r.h - 1, r.x + r.w, r.y + r.h - 1, "#3a4a68", 0.9, 2);
      // bande de danger sous les plafonds
      g.save(); g.beginPath(); g.rect(r.x, r.y + r.h - 9, r.w, 7); g.clip();
      g.fillStyle = "rgba(255,90,31,0.22)"; g.fillRect(r.x, r.y + r.h - 9, r.w, 7);
      g.strokeStyle = "rgba(0,0,0,0.5)"; g.lineWidth = 4;
      for (let xx = r.x - 10; xx < r.x + r.w + 10; xx += 14) { g.beginPath(); g.moveTo(xx, r.y + r.h - 2); g.lineTo(xx + 7, r.y + r.h - 9); g.stroke(); }
      g.restore();
    }
    if (exposed(r, rects, "left")) edge(r.x + 1, r.y, r.x + 1, r.y + r.h, "#4a5f85", 0.7, 2);
    if (exposed(r, rects, "right")) edge(r.x + r.w - 1, r.y, r.x + r.w - 1, r.y + r.h, "#4a5f85", 0.7, 2);
  }
  return cv;
}
