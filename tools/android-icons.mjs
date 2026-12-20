import { createCanvas } from "@napi-rs/canvas";
import fs from "node:fs";
// Régénère les icônes et écrans de démarrage Android à partir du dessin du jeu (npm i -D @napi-rs/canvas, puis node tools/android-icons.mjs).
import { fileURLToPath } from "node:url";
const ROOT = process.env.KLONE_ROOT || fileURLToPath(new URL("../", import.meta.url));
const P = ROOT + "src/";
const { drawBot } = await import(P + "render/robots.js");
const { livePose } = await import(P + "render/pose.js");
const { CHASSIS } = await import(P + "core/chassis.js");
const R = ROOT + "android/app/src/main/res/";
const BG = "#05060a";

/** Le robot (COUREUR) en néon, centré dans [0,size], occupant `fill` de la hauteur ; `bg` : fond plein (true) ou transparent. */
function robotArt(size, { bg, fill = 0.56, glow = true, radius = 0, circle = false, span = 0.78, team = ["VACUUM", "ATTRACTOR", "SHIELD", "RUNNER"] } = {}) {
  const c = createCanvas(size, size), g = c.getContext("2d");
  if (bg) {
    g.save();
    if (circle) { g.beginPath(); g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); g.clip(); }
    else if (radius) { const r = size * radius; g.beginPath(); g.moveTo(r, 0); g.arcTo(size, 0, size, size, r); g.arcTo(size, size, 0, size, r); g.arcTo(0, size, 0, 0, r); g.arcTo(0, 0, size, 0, r); g.closePath(); g.clip(); }
    g.fillStyle = BG; g.fillRect(0, 0, size, size);
    const grd = g.createRadialGradient(size / 2, size * 0.58, 0, size / 2, size * 0.58, size * 0.62);
    grd.addColorStop(0, "rgba(0,207,255,0.30)"); grd.addColorStop(0.6, "rgba(184,77,255,0.10)"); grd.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grd; g.fillRect(0, 0, size, size);
    g.strokeStyle = "rgba(0,207,255,0.10)"; g.lineWidth = Math.max(1, size / 96);                 // un léger quadrillage
    for (let i = 1; i < 8; i++) { g.beginPath(); g.moveTo((size * i) / 8, 0); g.lineTo((size * i) / 8, size); g.moveTo(0, (size * i) / 8); g.lineTo(size, (size * i) / 8); g.stroke(); }
    g.restore();
  } else if (glow) {
    const grd = g.createRadialGradient(size / 2, size * 0.55, 0, size / 2, size * 0.55, size * 0.4);
    grd.addColorStop(0, "rgba(0,207,255,0.28)"); grd.addColorStop(1, "rgba(0,207,255,0)"); g.fillStyle = grd; g.fillRect(0, 0, size, size);
  }
  // L'ÉQUIPE : des corps DIFFÉRENTS, de plus en plus GRANDS vers la droite, serrés (chacun chevauche un peu le précédent), posés sur le même sol.
  // Les clones (à gauche) s'estompent ; seul le plus grand (à droite) est bien vif.
  const REF_W = 26, GROWTH = [0.72, 0.8, 0.9, 1];                                                    // largeur de référence ; taille relative de chaque marche
  const boost = { VACUUM: 1.25 };                                                                       // l'aspirateur est très bas : on le grossit un peu pour qu'il se lise
  const sc = team.map((n, i) => (REF_W / (CHASSIS[n].w / 16)) * (boost[n] || 1) * GROWTH[GROWTH.length - team.length + i]);
  const ws = team.map((n, i) => (CHASSIS[n].w / 16) * sc[i]), hs = team.map((n, i) => (CHASSIS[n].h / 16) * sc[i]);
  const centers = []; let x = 0;
  team.forEach((n, i) => { if (i === 0) { centers.push(0); return; } x += (ws[i - 1] + ws[i]) / 2 - 0.22 * Math.min(ws[i - 1], ws[i]); centers.push(x); });
  const left = centers[0] - ws[0] / 2, right = centers[centers.length - 1] + ws[ws.length - 1] / 2, total = right - left, mid = (left + right) / 2, tallest = Math.max(...hs);
  const k = Math.min((size * fill) / tallest, (size * span) / total);                                  // tient en hauteur ET en largeur
  const floor = size / 2 + (tallest * k) / 2;                                                          // groupe centré verticalement
  team.forEach((name, i) => {
    const def = CHASSIS[name], kk = k * sc[i];
    const robot = { x: 0, y: 0, w: def.w, h: def.h, facing: 1, vx: 0, vy: 0, onGround: true, chassis: name, id: i + 1 };
    const pose = livePose(name, robot, { now: 900 + i * 90, gravityDir: 1, speed: def.speed, squash: 0, pushing: false, gliding: false });
    const layer = createCanvas(size, size), lg = layer.getContext("2d");                                // dessiné à part : drawBot règle lui-même l'opacité
    lg.translate(size / 2 + (centers[i] - mid) * k, floor); lg.scale(kk, kk);
    drawBot(lg, 0, 0, name, pose, { flip: false, sx: 1, sy: 1, now: 900 + i * 90, id: i + 1 });
    const dist = team.length - 1 - i, alive = dist === 0;
    g.save(); g.globalAlpha = alive ? 1 : [0, 0.72, 0.54, 0.4][dist]; g.drawImage(layer, 0, 0); g.restore();   // plus c'est loin du vivant, plus c'est pâle
  });
  return c;
}
const png = (c, f) => { fs.mkdirSync(f.replace(/\/[^/]+$/, ""), { recursive: true }); fs.writeFileSync(f, c.toBuffer("image/png")); };
const resize = (src, w, h) => { const c = createCanvas(w, h); c.getContext("2d").drawImage(src, 0, 0, w, h); return c; };
// --- icônes (légacy carré arrondi, rond, et avant-plan adaptatif)
const legacy = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 }, adaptive = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };
const big = robotArt(1024, { bg: true, fill: 0.5, span: 0.78, radius: 0.18 }), bigRound = robotArt(1024, { bg: true, fill: 0.44, span: 0.64, circle: true });
for (const [d, s] of Object.entries(legacy)) { png(resize(big, s, s), `${R}mipmap-${d}/ic_launcher.png`); png(resize(bigRound, s, s), `${R}mipmap-${d}/ic_launcher_round.png`); }
const fg = robotArt(1024, { bg: false, fill: 0.31, span: 0.5 });                  // 40 % : tient dans la « zone sûre » (66 %) du cercle d'une icône adaptative
for (const [d, s] of Object.entries(adaptive)) png(resize(fg, s, s), `${R}mipmap-${d}/ic_launcher_foreground.png`);
// l'ancien avant-plan vectoriel de Capacitor (un robot vert par défaut) ne doit plus servir
fs.rmSync(R + "drawable-v24/ic_launcher_foreground.xml", { force: true });
// --- icône pour le Play Store (512) et aperçu
png(resize(big, 512, 512), ROOT + "android/play-store-icon-512.png");
// --- écran de démarrage : fond sombre, robot, titre
function splash(w, h) {
  const c = createCanvas(w, h), g = c.getContext("2d"), m = Math.min(w, h);
  g.fillStyle = BG; g.fillRect(0, 0, w, h);
  const grd = g.createRadialGradient(w / 2, h * 0.46, 0, w / 2, h * 0.46, m * 0.7); grd.addColorStop(0, "rgba(0,207,255,0.20)"); grd.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = grd; g.fillRect(0, 0, w, h);
  const s = Math.round(m * 0.5); g.drawImage(robotArt(512, { bg: false, fill: 0.5, span: 0.86 }), (w - s) / 2, h * 0.40 - s / 2, s, s);
  const fsz = Math.round(m * 0.13), ty = h * 0.40 + s / 2 + m * 0.10;
  g.textAlign = "center"; g.font = `bold ${fsz}px sans-serif`;
  const parts = ["K", "-", "LONE"], widths = parts.map((t) => g.measureText(t).width), total = widths.reduce((a, b) => a + b, 0);
  let x = w / 2 - total / 2; g.textAlign = "left";
  parts.forEach((t, i) => { g.fillStyle = t === "-" ? "#ff3fa8" : "#e8fbff"; g.fillText(t, x, ty); x += widths[i]; });          // le tiret en magenta : le « K » est seul, « LONE » est cloné
  g.textAlign = "center"; g.fillStyle = "#00cfff"; g.font = `${Math.round(m * 0.034)}px sans-serif`; g.fillText("c l o n e  ·  a l o n e", w / 2, ty + m * 0.075);
  return c;
}

for (const d of fs.readdirSync(R).filter((x) => /^drawable(-land|-port)?(-[a-z]*dpi)?$/.test(x))) {
  const f = R + d + "/splash.png"; if (!fs.existsSync(f)) continue;
  const buf = fs.readFileSync(f), w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  png(splash(w, h), f);
}
console.log("icônes et écrans de démarrage régénérés");
