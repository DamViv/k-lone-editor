// Dessin des robots (vivants et cadavres) à partir d'une pose (voir pose.js).
// Inspiration : petit robot-compacteur (chenilles, torse cube, cou télescopique, yeux jumelles, bras à pinces).
// Style néon : contours lumineux sur fond sombre. Le "halo" d'un trait s'obtient en le dessinant deux fois
// (large et très transparent en mode additif, puis fin et net) : aucun shadowBlur (trop lent sur mobile).

import { COLORS } from "./palette.js";

/** Rectangle arrondi (sans dépendre de ctx.roundRect, absent de certains moteurs). */
function rr(ctx, x, y, w, h, r) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

/** Trait néon : un passage large et diffus (additif), puis le trait net. */
function neon(ctx, build, width, glowAlpha) {
  if (glowAlpha > 0) {
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = glowAlpha;
    ctx.lineWidth = width + 3.2;
    build(); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
  ctx.lineWidth = width;
  build(); ctx.stroke();
}

/** Extrémité d'un segment : depuis (x,y), longueur L, angle a (0 = vers le bas, + = vers l'avant). */
const seg = (x, y, L, a) => [x + Math.sin(a) * L, y + Math.cos(a) * L];

/**
 * Bras à deux segments terminé par une pince (V ouvert selon `grip`).
 * @returns {[number,number]} position de la pince
 */
function arm(ctx, x, y, l1, l2, a1, a2, grip, col, lw, g, clawSize) {
  const [ex, ey] = seg(x, y, l1, a1);
  const [hx, hy] = seg(ex, ey, l2, a1 - a2);
  ctx.strokeStyle = col;
  neon(ctx, () => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.lineTo(hx, hy); }, lw, g);
  // pince : deux petites lames qui s'ouvrent / se ferment
  const dir = a1 - a2, open = (1 - grip) * 0.7 + 0.12;
  ctx.lineWidth = lw * 0.8;
  for (const s of [-1, 1]) { const [cx2, cy2] = seg(hx, hy, clawSize, dir + s * open); ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(cx2, cy2); ctx.stroke(); }
  return [hx, hy];
}

/** Chenilles : coque arrondie, deux roues, dents qui défilent selon la distance parcourue (elles ne patinent pas). */
function treads(ctx, w, h, p, col, dim, fill, lw, g, dead) {
  const x0 = -w / 2;
  ctx.fillStyle = dead ? "#15181e" : "#071822"; ctx.strokeStyle = col;
  rr(ctx, x0, -h, w, h, h / 2); ctx.fill();
  neon(ctx, () => rr(ctx, x0, -h, w, h, h / 2), lw, g);
  const wr = h / 2 - 1.2;
  ctx.strokeStyle = dim; ctx.lineWidth = 1.4;
  for (const wx of [x0 + h / 2, x0 + w - h / 2]) {                   // roues avec moyeu qui tourne
    ctx.beginPath(); ctx.arc(wx, -h / 2, wr, 0, Math.PI * 2); ctx.stroke();
    const a = (p.trackPx || 0) / wr;
    ctx.beginPath(); ctx.moveTo(wx, -h / 2); ctx.lineTo(wx + Math.cos(a) * wr * 0.9, -h / 2 + Math.sin(a) * wr * 0.9); ctx.stroke();
  }
  ctx.strokeStyle = col; ctx.lineWidth = 1.6;                       // dents sur le dessous : défilent à la vitesse du sol
  const pitch = 4, off = ((-(p.trackPx || 0)) % pitch + pitch) % pitch;
  ctx.beginPath();
  for (let tx = x0 + h / 2 - pitch + off; tx < x0 + w - h / 2 + 1; tx += pitch) { if (tx >= x0 + h / 2 - 1) { ctx.moveTo(tx, 0); ctx.lineTo(tx, -1.9); } }
  ctx.stroke();
}

/** Couleur des PAUPIÈRES FERMÉES (robot en veille) : un trait courbe à la place du point lumineux de l'œil, plus clair que le corps. */
const LID = "#8fd6ea";
/** Robot EN VEILLE : néon éteint (bleu désaturé, sans halo). */
export const SLEEP_LOOK = { col: "#3d7f96", dim: "#12485a" };
/** Œil FERMÉ : trait courbe « ‿ » de largeur 2 × hw centré en (x, y). La forme (trait) diffère du point plein d'un œil ouvert. */
function closedEye(ctx, x, y, hw) {
  ctx.strokeStyle = LID; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(x - hw, y - 0.4); ctx.quadraticCurveTo(x, y + hw * 0.7, x + hw, y - 0.4); ctx.stroke();
}

/** Tête à yeux jumelles : deux tubes à lentille, paupières, iris qui regarde. `sleep` : yeux fermés (robot en veille). */
function eyes(ctx, p, col, dim, dead, big, lw, g, sleep) {
  const s = big ? 1.15 : 1;
  const tubes = [{ x: -3.2 * s, y: 0, c: dim }, { x: 3.4 * s, y: -0.6, c: col }];  // un tube derrière (dim), un devant
  for (const t of tubes) {
    ctx.fillStyle = dead ? "#15181e" : "#06151f"; ctx.strokeStyle = t.c;
    rr(ctx, t.x - 3.3 * s, t.y - 9 * s, 6.6 * s, 9 * s, 3.2 * s); ctx.fill();
    neon(ctx, () => rr(ctx, t.x - 3.3 * s, t.y - 9 * s, 6.6 * s, 9 * s, 3.2 * s), lw * 0.9, t.c === col ? g : 0);
    // lentille (à l'avant du tube)
    const lx = t.x + 1.1 * s, ly = t.y - 4.6 * s;
    ctx.fillStyle = dead ? "#0d0f13" : "#0b2a38"; ctx.beginPath(); ctx.arc(lx, ly, 2.7 * s, 0, Math.PI * 2); ctx.fill();
    if (sleep) { closedEye(ctx, lx, ly, 2.4 * s); continue; }        // en veille : paupière fermée, pas d'iris ni de paupière haute
    if (!dead) {
      const open = Math.max(0.15, p.blink);
      ctx.fillStyle = "#e8fbff";
      ctx.beginPath(); ctx.ellipse(lx + p.lookX * 0.9 * s, ly + (p.lookY || 0) * 0.8, 1.7 * s, 1.7 * s * open, 0, 0, Math.PI * 2); ctx.fill();
    }
    // paupière : lèvres à moitié closes quand il cligne (ou mort : yeux éteints, paupière tombante)
    ctx.strokeStyle = t.c; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(lx - 2.9 * s, ly - (dead ? 0.4 : 2.2 * (1 - p.blink * 0.6))); ctx.lineTo(lx + 2.9 * s, ly - (dead ? 0.4 : 2.2 * (1 - p.blink * 0.6))); ctx.stroke();
  }
  if (dead) {                                                        // petite croix sur la lentille avant
    ctx.strokeStyle = "#5a2d2d"; ctx.lineWidth = 1.2;
    const lx = 3.4 * s + 1.1 * s, ly = -0.6 - 4.6 * s;
    ctx.beginPath(); ctx.moveTo(lx - 1.6, ly - 1.6); ctx.lineTo(lx + 1.6, ly + 1.6); ctx.moveTo(lx + 1.6, ly - 1.6); ctx.lineTo(lx - 1.6, ly + 1.6); ctx.stroke();
  }
}

/** Cou télescopique à soufflet, de (0,0) vers (0,-len). */
function neckDraw(ctx, len, col, lw) {
  ctx.strokeStyle = col; ctx.lineWidth = lw;
  ctx.beginPath(); ctx.moveTo(-1.6, 0); ctx.lineTo(-1.6, -len); ctx.moveTo(1.6, 0); ctx.lineTo(1.6, -len); ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath(); for (let y = -1.2; y > -len; y -= 2) { ctx.moveTo(-1.6, y); ctx.lineTo(1.6, y); } ctx.stroke();
}

/** Flamme de propulsion sous le corps (saut / vol plané). */
function jet(ctx, x, y, size, now) {
  const f = size * (0.8 + 0.2 * Math.sin(now / 45));
  const gr = ctx.createLinearGradient(0, y, 0, y + f);
  gr.addColorStop(0, "rgba(160,240,255,0.95)"); gr.addColorStop(1, "rgba(0,160,255,0)");
  ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = gr;
  ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x + 3, y); ctx.lineTo(x, y + f); ctx.closePath(); ctx.fill();
  ctx.globalCompositeOperation = "source-over";
}

/**
 * Dessine un robot. Repère local : origine = BAS-CENTRE de la boîte de collision, le haut est négatif.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx Centre x (px écran) de la boîte de collision.
 * @param {number} feetY Bas (px écran) de la boîte de collision.
 * @param {string} chassis
 * @param {Object} pose Résultat de livePose / deadPose.
 * @param {{flip?:boolean, sx?:number, sy?:number, now?:number, id?:number, jetK?:number, tilt?:number, sleep?:boolean}} o  (jetK : taille de la flamme du PLANEUR, 1 par défaut ;
 *   tilt : inclinaison en radians autour des pieds ; sleep : yeux FERMÉS, robot en veille des niveaux à plusieurs robots)
 */
export function drawBot(ctx, cx, feetY, chassis, pose, o = {}) {
  const dead = pose.mode === "dead";
  const sleep = !dead && !!o.sleep;
  // EN VEILLE (niveaux à plusieurs robots) : néon ÉTEINT, bleu désaturé (SLEEP_LOOK), sans halo ; reste bleu (≠ gris des carcasses).
  const col = dead ? COLORS.carcass : sleep ? SLEEP_LOOK.col : COLORS.robot;
  const dim = dead ? "#454c57" : sleep ? SLEEP_LOOK.dim : "#0a86a6";
  const fill = dead ? "#1b1f26" : "#06151f";
  const g = dead || sleep ? 0 : 0.16;
  const now = o.now || 0;

  ctx.save();
  ctx.translate(cx, feetY);
  if (o.tilt) ctx.rotate(o.tilt);                     // vacillement (passager qui glisse), autour des pieds
  ctx.scale((o.sx || 1) * pose.facing, (o.sy || 1) * (o.flip ? -1 : 1));
  ctx.lineCap = "round"; ctx.lineJoin = "round";

  if (chassis === "ATTRACTOR") drawProbe(ctx, pose, { col, dim, fill, g, dead, now, id: o.id || 0, jetK: o.jetK, sleep });
  else if (chassis === "VACUUM") drawVacuum(ctx, pose, { col, dim, fill, g, dead, now, id: o.id || 0, sleep });
  else drawCrawler(ctx, pose, chassis === "SHIELD", { col, dim, fill, g, dead, now, id: o.id || 0, sleep });
  ctx.restore();
}

/** COUREUR (léger) et BLINDÉ (compacteur massif) : chenilles + torse cube + cou + yeux + bras à pinces. */
function drawCrawler(ctx, p, heavy, c) {
  const { col, dim, fill, g, dead, now } = c;
  const lw = heavy ? 3 : 2.3;
  const tw = heavy ? 30 : 22, th = heavy ? 10 : 8.5;            // chenilles
  const bw = heavy ? 24 : 15, bh = heavy ? 22 : 14;             // torse
  const crouch = (p.crouch || 0) * 2.4;
  const base = -th + 0.5 + crouch - p.bob;                      // haut des chenilles
  const top = base - bh;                                         // haut du torse

  // bras ARRIÈRE (derrière le corps, plus sombre)
  const shY = top + bh * 0.35;
  ctx.save(); ctx.translate(0, base); ctx.rotate(p.lean); ctx.translate(0, -base);
  arm(ctx, -bw / 2 + 2, shY, heavy ? 6.5 : 5, heavy ? 6.5 : 5.5, p.shB, p.elB, p.grip, dim, lw * 0.9, g * 0.4, heavy ? 3.8 : 3);
  ctx.restore();

  // chenilles (ne s'inclinent pas : elles restent à plat sur le sol)
  treads(ctx, tw, th, p, col, dim, fill, lw, g, dead);
  if (p.boost > 0 && !dead) jet(ctx, 0, 0, 7 * p.boost + 3, now);

  // torse + cou + tête, inclinés autour de la base du torse
  ctx.save(); ctx.translate(0, base); ctx.rotate(p.lean); ctx.translate(0, -base);
  ctx.fillStyle = fill; ctx.strokeStyle = col;
  rr(ctx, -bw / 2, top, bw, bh, heavy ? 2.2 : 3); ctx.fill();
  neon(ctx, () => rr(ctx, -bw / 2, top, bw, bh, heavy ? 2.2 : 3), lw, g);
  // détails du compacteur : joint horizontal, trappe de poitrine, voyants
  ctx.strokeStyle = dim; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(-bw / 2 + 2, top + bh * 0.62); ctx.lineTo(bw / 2 - 2, top + bh * 0.62); ctx.stroke();
  if (heavy) {                                                   // presse : bandes de danger et plaques
    ctx.save(); ctx.beginPath(); ctx.rect(-bw / 2 + 2, top + bh - 7, bw - 4, 5); ctx.clip();
    ctx.strokeStyle = dead ? "#454c57" : "#ff5a1f"; ctx.lineWidth = 2;
    for (let k = -8; k < bw; k += 5) { ctx.beginPath(); ctx.moveTo(-bw / 2 + k, top + bh - 2); ctx.lineTo(-bw / 2 + k + 5, top + bh - 7); ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.strokeRect(-bw / 2 + 3, top + 3, bw - 6, bh * 0.45);
  } else {
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.strokeRect(-bw * 0.28, top + 3.5, bw * 0.56, 4.5);
  }
  if (!dead) {                                                   // voyant de poitrine qui pulse
    const pulse = 0.55 + 0.45 * Math.sin(now / 280 + c.id);
    ctx.globalAlpha = pulse; ctx.fillStyle = "#d8f8ff"; ctx.beginPath(); ctx.arc(0, top + bh * 0.8 - (heavy ? 7 : 0.5), heavy ? 2.2 : 1.6, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  }
  // cou télescopique puis tête
  const nlen = (heavy ? 2.5 : 3) + p.neck * (heavy ? 3 : 5.5);
  ctx.save(); ctx.translate(0, top); ctx.rotate(p.neckTilt);
  neckDraw(ctx, nlen, dim, 1.5);
  ctx.translate(0, -nlen + 1); ctx.rotate(p.headTilt);
  eyes(ctx, p, col, dim, dead, heavy, lw, g, c.sleep);
  ctx.restore();
  ctx.restore();

  // bras AVANT (devant le corps), et plaque de presse du BLINDÉ
  ctx.save(); ctx.translate(0, base); ctx.rotate(p.lean); ctx.translate(0, -base);
  const [hx, hy] = arm(ctx, bw / 2 - 2, shY, heavy ? 6.5 : 5, heavy ? 6.5 : 5.5, p.shF, p.elF, p.grip, col, lw, g, heavy ? 3.8 : 3);
  if (heavy) {
    ctx.fillStyle = dead ? "#2a2f38" : "#0b2a3a"; ctx.strokeStyle = col; ctx.lineWidth = 2;
    rr(ctx, hx - 1.5, hy - 9, 8, 17, 1.5); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

/** PLANEUR : sonde-œuf en lévitation (pas de chenilles), yeux-visière, bras flottants, parabole qui émet. */
function drawProbe(ctx, p, c) {
  const { col, dim, fill, g, dead, now } = c;
  const lw = 2.3;
  const hov = dead ? 0 : 8 + p.hover - (p.crouch || 0) * 2;      // hauteur de lévitation au-dessus du sol
  const cy = -hov - 13;                                           // centre de l'œuf
  const lean = p.lean + (dead ? 0 : (p.mode === "walk" ? 0.12 : 0));

  // propulseur sous l'œuf
  if (!dead) {
    ctx.strokeStyle = dim; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(0, -hov + 0.5, 6, 1.8, 0, 0, Math.PI * 2); ctx.stroke();
    jet(ctx, 0, -hov + 1, ((p.mode === "glide" ? 12 : p.mode === "fall" ? 8 : p.boost > 0 ? 11 : 6) + Math.abs(p.hover)) * (c.jetK === undefined ? 1 : c.jetK), now);   // jetK : flamme réduite quand il est chargé
    ctx.fillStyle = "rgba(0,207,255,0.5)"; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.ellipse(0, 0.5, 8 - hov * 0.2, 1.6, 0, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;   // ombre lumineuse au sol
  }
  ctx.save(); ctx.translate(0, cy); ctx.rotate(lean + (dead ? 0.25 : 0));

  // bras flottants : petites capsules détachées du corps (derrière)
  const armY = -1;
  ctx.strokeStyle = dim; ctx.lineWidth = 2;
  const [bx, by] = seg(-1, armY, 8, p.shB); ctx.beginPath(); ctx.moveTo(-1, armY); ctx.lineTo(bx, by); ctx.stroke();
  ctx.fillStyle = dim; ctx.beginPath(); ctx.arc(bx, by, 1.7, 0, Math.PI * 2); ctx.fill();

  // œuf
  const grd = ctx.createLinearGradient(-8, -12, 8, 12);
  grd.addColorStop(0, dead ? "#2a2f38" : "#0e3a50"); grd.addColorStop(1, dead ? "#15181e" : "#041018");
  ctx.fillStyle = grd; ctx.strokeStyle = col;
  ctx.beginPath(); ctx.ellipse(0, 0, 8.2, 12.5, 0, 0, Math.PI * 2); ctx.fill();
  neon(ctx, () => { ctx.beginPath(); ctx.ellipse(0, 0, 8.2, 12.5, 0, 0, Math.PI * 2); }, lw, g);
  ctx.strokeStyle = dim; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-6, 5); ctx.quadraticCurveTo(0, 8, 6, 5); ctx.stroke();   // joint ventral
  // visière à deux yeux lumineux
  ctx.fillStyle = dead ? "#0d0f13" : "#031820"; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
  rr(ctx, -6.5 + 1, -9, 13, 6.2, 3); ctx.fill(); ctx.stroke();
  if (c.sleep) { for (const ex of [-1.6, 3.2]) closedEye(ctx, ex, -5.9, 1.9); }
  else if (!dead) {
    const open = Math.max(0.2, p.blink);
    ctx.fillStyle = "#9ff4ff";
    for (const ex of [-1.6, 3.2]) { ctx.beginPath(); ctx.ellipse(ex + p.lookX * 1, -5.9, 1.7, 1.7 * open, 0, 0, Math.PI * 2); ctx.fill(); }
  } else {
    ctx.strokeStyle = "#5a2d2d"; ctx.lineWidth = 1.2; ctx.beginPath();
    for (const ex of [-1.6, 3.2]) { ctx.moveTo(ex - 1.4, -7.3); ctx.lineTo(ex + 1.4, -4.5); ctx.moveTo(ex + 1.4, -7.3); ctx.lineTo(ex - 1.4, -4.5); }
    ctx.stroke();
  }
  // parabole + ondes (le planeur émet)
  ctx.strokeStyle = col; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(0, -12.4); ctx.lineTo(0, -16); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -17.5, 5, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
  if (!dead) {
    const ph = ((now / 700) + c.id * 0.3) % 1;
    ctx.globalAlpha = 1 - ph; ctx.beginPath(); ctx.arc(0, -19.5, 4 + ph * 9, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); ctx.globalAlpha = 1;
  }
  // bras avant
  ctx.strokeStyle = col; ctx.lineWidth = 2.2;
  const [fx, fy] = seg(1, armY, 8, p.shF); ctx.beginPath(); ctx.moveTo(1, armY); ctx.lineTo(fx, fy); ctx.stroke();
  ctx.fillStyle = col; ctx.beginPath(); ctx.arc(fx, fy, 2, 0, Math.PI * 2); ctx.fill();
  // voilure en vol plané
  if (p.mode === "glide") {
    ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = col; ctx.globalAlpha = 0.16;
    ctx.beginPath(); ctx.moveTo(0, armY); ctx.lineTo(fx + 2, fy + 1); ctx.lineTo(3, 6); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(0, armY); ctx.lineTo(bx - 2, by + 1); ctx.lineTo(-3, 6); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  }
  ctx.restore();
}

/**
 * ASPIRATEUR : disque plat et bas, pare-chocs avant, tourelle lidar qui scrute, voyant, brosse latérale qui tourne,
 * deux petites roues. Il tangue en roulant, crache un peu de poussière derrière lui, rebondit mollement.
 */
function drawVacuum(ctx, p, c) {
  const { col, dim, g, dead, now } = c;
  const lw = 2.3;
  const crouch = (p.crouch || 0) * 1.4;
  const moving = p.mode === "walk" || p.mode === "push";
  const sway = dead ? 0 : (moving ? Math.sin((p.trackPx || 0) * 0.55) * 0.045 : Math.sin(now / 900 + c.id) * 0.012);
  const base = -2.4 + crouch;                                    // le dessous du disque (au-dessus des roues)

  // propulseur du saut, poussière derrière lui quand il roule
  if (p.boost > 0 && !dead) { const jx = 0; ctx.save(); ctx.translate(jx, 0); const gr = ctx.createLinearGradient(0, 0, 0, 8); gr.addColorStop(0, "rgba(160,240,255,0.9)"); gr.addColorStop(1, "rgba(0,160,255,0)"); ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(-4, -0.5); ctx.lineTo(4, -0.5); ctx.lineTo(0, 4 + 6 * p.boost); ctx.closePath(); ctx.fill(); ctx.globalCompositeOperation = "source-over"; ctx.restore(); }
  if (moving && !dead) {
    ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = "#9fdcff";
    for (let k = 0; k < 3; k++) { const ph = ((now / 260) + k / 3) % 1; ctx.globalAlpha = (1 - ph) * 0.5; ctx.fillRect(-16 - ph * 10, -3 - ph * 5 - k, 1.8, 1.8); }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  }

  // roues
  ctx.strokeStyle = dead ? "#454c57" : "#0a86a6"; ctx.lineWidth = 1.6; ctx.fillStyle = dead ? "#0d0f13" : "#041018";
  for (const wx of [-8, 8]) {
    ctx.beginPath(); ctx.arc(wx, -2.4, 2.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    const a = (p.trackPx || 0) / 2.6;
    ctx.beginPath(); ctx.moveTo(wx, -2.4); ctx.lineTo(wx + Math.cos(a) * 2.2, -2.4 + Math.sin(a) * 2.2); ctx.stroke();
  }
  ctx.save(); ctx.translate(0, base); ctx.rotate(sway + p.lean * 0.5 + (dead ? 0.22 : 0)); ctx.translate(0, -base);
  // corps : disque bombé
  const gr = ctx.createLinearGradient(0, base - 12, 0, base);
  gr.addColorStop(0, dead ? "#2a2f38" : "#0e3d54"); gr.addColorStop(1, dead ? "#15181e" : "#041018");
  ctx.fillStyle = gr; ctx.strokeStyle = col;
  ctx.beginPath(); ctx.moveTo(-14, base); ctx.quadraticCurveTo(-14.5, base - 11, -8, base - 11.5); ctx.lineTo(8, base - 11.5); ctx.quadraticCurveTo(14.5, base - 11, 14, base); ctx.closePath(); ctx.fill();
  neon(ctx, () => { ctx.beginPath(); ctx.moveTo(-14, base); ctx.quadraticCurveTo(-14.5, base - 11, -8, base - 11.5); ctx.lineTo(8, base - 11.5); ctx.quadraticCurveTo(14.5, base - 11, 14, base); ctx.closePath(); }, lw, g);
  // pare-chocs avant : s'écrase quand il pousse
  const bump = p.mode === "push" ? 1 : 0;
  ctx.strokeStyle = col; ctx.lineWidth = lw + 0.6;
  ctx.beginPath(); ctx.moveTo(13.4 - bump, base - 2); ctx.quadraticCurveTo(15.2 - bump, base - 6, 12.6 - bump, base - 9.5); ctx.stroke();
  // trappe du bac à poussière, joint
  ctx.strokeStyle = dim; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(-12, base - 6.2); ctx.lineTo(-3, base - 6.2); ctx.moveTo(-3, base - 9.5); ctx.lineTo(-3, base - 3); ctx.stroke();
  // tourelle lidar : une barre qui va et vient (rotation vue de profil)
  ctx.fillStyle = dead ? "#1b1f26" : "#06151f"; ctx.strokeStyle = col; ctx.lineWidth = 1.6;
  rr(ctx, -4.5, base - 15.5, 9, 4.2, 1.8); ctx.fill(); ctx.stroke();
  if (!dead) { const sx = Math.sin(now / 170 + c.id) * 2.6; ctx.fillStyle = "#e8fbff"; ctx.fillRect(sx - 0.8, base - 14.4, 1.6, 2); }
  // gros bouton + voyant qui pulse
  if (!dead) { ctx.globalAlpha = 0.5 + 0.5 * Math.sin(now / 320 + c.id); ctx.fillStyle = "#7ff0ff"; ctx.beginPath(); ctx.arc(6, base - 10.2, 1.4, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
  // œil (capteur de vide) : à l'avant, regarde, cligne ; éteint = croix
  const ex = 9.2, ey = base - 6.4;
  ctx.fillStyle = dead ? "#0d0f13" : "#0b2a38"; ctx.beginPath(); ctx.arc(ex, ey, 2.7, 0, Math.PI * 2); ctx.fill();
  if (c.sleep) closedEye(ctx, ex, ey, 2.2);
  else if (!dead) { ctx.fillStyle = "#e8fbff"; ctx.beginPath(); ctx.ellipse(ex + (p.lookX || 0) * 0.7, ey + (p.lookY || 0) * 0.6, 1.5, 1.5 * Math.max(0.15, p.blink), 0, 0, Math.PI * 2); ctx.fill(); }
  else { ctx.strokeStyle = "#5a2d2d"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(ex - 1.5, ey - 1.5); ctx.lineTo(ex + 1.5, ey + 1.5); ctx.moveTo(ex + 1.5, ey - 1.5); ctx.lineTo(ex - 1.5, ey + 1.5); ctx.stroke(); }
  ctx.restore();
  // brosse latérale : trois soies qui tournent (plus vite quand il roule)
  const spin = dead ? 0.3 : now / (moving ? 45 : 260) + (p.trackPx || 0) * 0.3;
  ctx.strokeStyle = dead ? "#454c57" : col; ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let k = 0; k < 3; k++) { const a = spin + k * 2.094; ctx.moveTo(14, -1.2); ctx.lineTo(14 + Math.cos(a) * 4.2, -1.2 + Math.sin(a) * 1.4); }
  ctx.stroke();
}
