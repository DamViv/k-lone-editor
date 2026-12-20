// ÉDITEUR PC : zone de dessin (caméra, grille, éléments, badges de liens, sélection). Lecture seule du niveau : ce fichier
// ne modifie jamais rien, il dessine ce qu'on lui donne. Aucune animation (rien ne clignote : mouvement réduit respecté).
// Chaque élément a sa SILHOUETTE (pointes en dents, porte hachurée, bouton en barre à bosse, départ en robot, sortie en
// cadre fléché, éléments non modifiables en pointillés) et son étiquette : jamais la couleur seule.

import { elementsOf, linkBadges, linkPairs, sameRef, isResizable, LINK_MODE_LABELS } from "../src/editor/core/edit.js";
import { WORLD_H } from "../src/editor/core/doc.js";
import { stationGeometry, drawLock } from "../src/render/stations.js";
import { CHASSIS } from "../src/core/chassis.js";

const COL = { station: "#39e0ff", squad: "#5fb4cc", checkpoint: "#5cff9d", bg: "#070910", world: "#0d1020", grid: "#1a2140", gridMajor: "#24305a", frame: "#39e0ff", block: "#2a3560", blockLine: "#5a76c8", spikes: "#ff5c7a", door: "#ffcc4d", plate: "#5cff9d", entry: "#39e0ff", exit: "#c58bff", other: "#9aa3c0", sel: "#39e0ff", text: "#e6e9f5", link: "#ffffff" };
export const HANDLE_PX = 9;
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/**
 * Poignées d'un rectangle (coordonnées du monde).
 * @param {{x:number,y:number,w:number,h:number}} r
 */
export function handlePoints(r) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, R = r.x + r.w, B = r.y + r.h;
  return { nw: [r.x, r.y], n: [cx, r.y], ne: [R, r.y], e: [R, cy], se: [R, B], s: [cx, B], sw: [r.x, B], w: [r.x, cy] };
}

/**
 * Zone de dessin sur un canvas.
 * @param {HTMLCanvasElement} canvas
 */
export function createView(canvas) {
  const ctx = canvas.getContext("2d");
  const cam = { zoom: 1, ox: 0, oy: 0 };          // (ox, oy) = point du monde au coin haut-gauche ; zoom = px CSS par px du monde
  let dpr = 1, cssW = 1, cssH = 1;

  const view = {
    cam,
    /** Taille réelle du canvas (à appeler quand la fenêtre change). */
    resize() {
      dpr = window.devicePixelRatio || 1;
      cssW = Math.max(1, canvas.clientWidth); cssH = Math.max(1, canvas.clientHeight);
      canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
    },
    toWorld: (sx, sy) => ({ x: cam.ox + sx / cam.zoom, y: cam.oy + sy / cam.zoom }),
    toScreen: (wx, wy) => ({ x: (wx - cam.ox) * cam.zoom, y: (wy - cam.oy) * cam.zoom }),
    /** Cadre tout le monde dans la zone. */
    fit(worldW) {
      const m = 40, z = Math.min((cssW - 2 * m) / worldW, (cssH - 2 * m) / WORLD_H);
      cam.zoom = Math.max(0.1, z);
      cam.ox = -(cssW / cam.zoom - worldW) / 2; cam.oy = -(cssH / cam.zoom - WORLD_H) / 2;
    },
    /** Zoom autour d'un point de l'écran (le point du monde sous la souris ne bouge pas). */
    zoomAt(factor, sx, sy) {
      const before = view.toWorld(sx, sy);
      cam.zoom = Math.min(8, Math.max(0.15, cam.zoom * factor));
      cam.ox = before.x - sx / cam.zoom; cam.oy = before.y - sy / cam.zoom;
    },
    panBy(dsx, dsy) { cam.ox -= dsx / cam.zoom; cam.oy -= dsy / cam.zoom; },
    /**
     * Poignée sous un point de l'écran pour un rectangle du monde, ou null.
     * @returns {string|null}
     */
    handleAt(r, sx, sy) {
      const pts = handlePoints(r);
      for (const h of HANDLES) { const p = view.toScreen(pts[h][0], pts[h][1]); if (Math.abs(p.x - sx) <= HANDLE_PX && Math.abs(p.y - sy) <= HANDLE_PX) return h; }
      return null;
    },
    draw,
  };

  /**
   * @param {{doc:Object, selection:Object|null, grid:{step:number,on:boolean}, showAllLinks:boolean, draft:{x:number,y:number,w:number,h:number}|null, linkFrom:Object|null, cursor:{x:number,y:number}|null}} m
   */
  function draw(m) {
    const doc = m.doc, W = typeof doc.width === "number" && doc.width > 0 ? doc.width : 1280;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, cssW, cssH);
    const z = cam.zoom;
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -cam.ox * z * dpr, -cam.oy * z * dpr);
    const px = 1 / z;                                                   // 1 px d'écran en unités du monde
    ctx.fillStyle = COL.world; ctx.fillRect(0, 0, W, WORLD_H);
    drawGrid(m.grid, W, px);
    if (doc.view && typeof doc.view.x === "number") { ctx.setLineDash([8 * px, 6 * px]); ctx.strokeStyle = COL.other; ctx.lineWidth = 2 * px; ctx.strokeRect(doc.view.x, doc.view.y, doc.view.w, doc.view.h); ctx.setLineDash([]); }
    const els = elementsOf(doc);
    for (const e of els) drawElement(doc, e, px);
    ctx.strokeStyle = COL.frame; ctx.lineWidth = 2 * px; ctx.strokeRect(0, 0, W, WORLD_H);

    // --- passe écran : liens, étiquettes, badges, sélection (tailles fixes à l'écran, lisibles à tout zoom)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "12px system-ui, 'Segoe UI', sans-serif"; ctx.textBaseline = "alphabetic";
    label(`Monde ${W} × ${WORLD_H} px (hauteur fixe)`, 0, -6, COL.frame, "left");
    if (doc.view && typeof doc.view.x === "number") label("Vue fixe (non modifiable pour l'instant)", doc.view.x + 4, doc.view.y + 14, COL.other, "left");
    const rectById = {};
    for (const e of els) if (e.ref.kind === "trap" || e.ref.kind === "plate") rectById[e.ref.kind + ":" + e.ref.id] = e.rect;
    const sel = m.selection;
    for (const pr of linkPairs(doc)) {
      const show = m.showAllLinks || (sel && ((sel.kind === "plate" && sel.id === pr.plate) || (sel.kind === "trap" && sel.id === pr.trap)));
      if (!show) continue;
      const a = rectById["plate:" + pr.plate], b = rectById["trap:" + pr.trap];
      if (a && b) linkLine(a, b, LINK_MODE_LABELS[pr.mode] || pr.mode);
    }
    if (m.linkFrom && m.cursor) { const a = els.find((e) => sameRef(e.ref, m.linkFrom)); if (a) linkLine(a.rect, { x: m.cursor.x, y: m.cursor.y, w: 0, h: 0 }, "lien…"); }
    for (const e of els) elementLabel(e);
    const badges = linkBadges(doc);
    for (const e of els) {
      const letters = e.ref.kind === "trap" ? (badges.traps[e.ref.id] ? [badges.traps[e.ref.id]] : null) : e.ref.kind === "plate" ? badges.plates[e.ref.id] : null;
      if (letters) badge(e.rect, letters.join(" "));
    }
    if (sel) { const e = els.find((el) => sameRef(el.ref, sel)); if (e) selectionBox(e.rect, isResizable(doc, sel)); }
    if (m.linkFrom) { const e = els.find((el) => sameRef(el.ref, m.linkFrom)); if (e) selectionBox(e.rect, false, true); }
    if (m.draft) draftBox(m.draft);
  }

  function drawGrid(grid, W, px) {
    if (!grid.on) return;
    let step = grid.step;
    while (step * cam.zoom < 6) step *= 2;                              // jamais plus serré que 6 px à l'écran
    const x0 = Math.max(0, Math.floor(cam.ox / step) * step), x1 = Math.min(W, cam.ox + cssW / cam.zoom);
    const y0 = Math.max(0, Math.floor(cam.oy / step) * step), y1 = Math.min(WORLD_H, cam.oy + cssH / cam.zoom);
    ctx.lineWidth = px;
    ctx.beginPath(); ctx.strokeStyle = COL.grid;
    for (let x = x0; x <= x1; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, WORLD_H); }
    for (let y = y0; y <= y1; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    const major = step * 4;
    ctx.beginPath(); ctx.strokeStyle = COL.gridMajor;
    for (let x = Math.ceil(x0 / major) * major; x <= x1; x += major) { ctx.moveTo(x, 0); ctx.lineTo(x, WORLD_H); }
    for (let y = Math.ceil(y0 / major) * major; y <= y1; y += major) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  }

  function drawElement(doc, e, px) {
    const r = e.rect;
    ctx.lineWidth = 1.5 * px;
    if (e.kind === "block") { ctx.fillStyle = COL.block; ctx.fillRect(r.x, r.y, r.w, r.h); ctx.strokeStyle = COL.blockLine; ctx.strokeRect(r.x, r.y, r.w, r.h); return; }
    if (e.kind === "spikes") {
      const t = doc.traps.find((x) => x.id === e.ref.id), down = t.params && t.params.facing === "DOWN";
      const n = Math.max(1, Math.round(r.w / 10)), tw = r.w / n;
      ctx.fillStyle = COL.spikes; ctx.beginPath();
      for (let k = 0; k < n; k++) {                                      // DENTS : la silhouette des pointes (vers le haut ou vers le bas)
        const x = r.x + k * tw;
        if (down) { ctx.moveTo(x, r.y); ctx.lineTo(x + tw / 2, r.y + r.h); ctx.lineTo(x + tw, r.y); }
        else { ctx.moveTo(x, r.y + r.h); ctx.lineTo(x + tw / 2, r.y); ctx.lineTo(x + tw, r.y + r.h); }
      }
      ctx.closePath(); ctx.fill();
      return;
    }
    if (e.kind === "door") {
      const t = doc.traps.find((x) => x.id === e.ref.id), open = !!(t.params && t.params.startOn === true), horiz = t.params && t.params.orient === "H";
      ctx.strokeStyle = COL.door;
      if (!open) {                                                       // FERMÉE : panneau hachuré ; OUVERTE : contour en pointillés
        ctx.fillStyle = "rgba(255,204,77,0.18)"; ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip(); ctx.beginPath();
        const s = 8;
        if (horiz) for (let x = r.x; x < r.x + r.w; x += s) { ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); }
        else for (let y = r.y; y < r.y + r.h; y += s) { ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); }
        ctx.stroke(); ctx.restore();
        ctx.strokeRect(r.x, r.y, r.w, r.h);
      } else { ctx.setLineDash([5 * px, 4 * px]); ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.setLineDash([]); }
      return;
    }
    if (e.kind === "plate") {
      const p = doc.plates.find((x) => x.id === e.ref.id), down = p.facing === "DOWN";
      ctx.fillStyle = COL.plate; ctx.fillRect(r.x, r.y, r.w, r.h);
      const bw = r.w * 0.5, bh = Math.max(2, r.h * 0.6);                 // BOSSE du bouton, du côté où on appuie
      ctx.fillRect(r.x + (r.w - bw) / 2, down ? r.y + r.h : r.y - bh, bw, bh);
      return;
    }
    if (e.kind === "entry") {                                            // DÉPART : silhouette de robot (corps arrondi, deux yeux)
      ctx.strokeStyle = COL.entry; ctx.lineWidth = 2 * px;
      roundRect(r.x, r.y, r.w, r.h, 5); ctx.stroke();
      ctx.fillStyle = COL.entry; ctx.fillRect(r.x + r.w * 0.25, r.y + r.h * 0.25, 3, 4); ctx.fillRect(r.x + r.w * 0.62, r.y + r.h * 0.25, 3, 4);
      return;
    }
    if (e.kind === "station") return drawStation(doc, e, px);
    if (e.kind === "squad") {                                            // ROBOT EN VEILLE : silhouette de SON corps, yeux fermés
      const b = doc.squad[e.ref.i], d = CHASSIS[b.chassis] || CHASSIS.RUNNER, w = d.w / 16, h = d.h / 16;
      const x = r.x + (r.w - w) / 2, y = r.y + r.h - h;
      ctx.strokeStyle = COL.squad; ctx.lineWidth = 2 * px; roundRect(x, y, w, h, 4); ctx.stroke();
      ctx.fillStyle = COL.squad; ctx.fillRect(x + w * 0.2, y + Math.min(10, h * 0.35), w * 0.22, 2); ctx.fillRect(x + w * 0.58, y + Math.min(10, h * 0.35), w * 0.22, 2);
      return;
    }
    if (e.kind === "checkpoint") {                                       // POINT DE CONTRÔLE : zone en tirets + fanion
      ctx.strokeStyle = COL.checkpoint; ctx.lineWidth = 1.5 * px; ctx.setLineDash([6 * px, 4 * px]); ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(r.x + 8, r.y + r.h); ctx.lineTo(r.x + 8, r.y + 10); ctx.lineTo(r.x + 26, r.y + 17); ctx.lineTo(r.x + 8, r.y + 24); ctx.stroke();
      return;
    }
    if (e.kind === "exit") {                                             // SORTIE : cadre et flèche vers l'intérieur
      const down = doc.exit.facing === "DOWN";
      ctx.strokeStyle = COL.exit; ctx.lineWidth = 2 * px; ctx.strokeRect(r.x, r.y, r.w, r.h);
      const cx = r.x + r.w / 2, a = down ? r.y + r.h * 0.25 : r.y + r.h * 0.75, b = down ? r.y + r.h * 0.65 : r.y + r.h * 0.35;
      ctx.beginPath(); ctx.moveTo(cx, a); ctx.lineTo(cx, b); ctx.moveTo(cx - 6, b + (down ? -6 : 6)); ctx.lineTo(cx, b); ctx.lineTo(cx + 6, b + (down ? -6 : 6)); ctx.stroke();
      return;
    }
    ctx.strokeStyle = COL.other; ctx.setLineDash([4 * px, 4 * px]); ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.setLineDash([]);   // NON MODIFIABLE : pointillés
  }

  /** STATION : porte et chapeau aux proportions du jeu (render/stations.js), corps proposés dans le chapeau, robot pré-imprimé, cadenas. */
  function drawStation(doc, e, px) {
    const st = doc.stations.find((x) => x.id === e.ref.id), bodies = (st.bodies || []).filter((c) => CHASSIS[c]);
    const lv = { stations: [{ spawn: { x: st.x * 16, y: st.y * 16 } }], printers: [{ gravity: st.gravity === -1 ? -1 : 1 }] };
    const g = stationGeometry(lv, 0, { bodies: bodies.map((chassis, index) => ({ chassis, index })), capacity: 0 });
    ctx.strokeStyle = COL.station; ctx.fillStyle = "rgba(57,224,255,0.12)"; ctx.lineWidth = 2 * px;
    ctx.fillRect(g.portal.x, g.portal.y, g.portal.w, g.portal.h); ctx.strokeRect(g.portal.x, g.portal.y, g.portal.w, g.portal.h);   // PORTE
    const h = g.hat, narrowTop = !g.flipped;                             // CHAPEAU trapézoïdal (pointe vers le haut, ou vers le bas au plafond)
    ctx.beginPath();
    if (narrowTop) { ctx.moveTo(h.x + h.inset, h.y); ctx.lineTo(h.x + h.w - h.inset, h.y); ctx.lineTo(h.x + h.w, h.y + h.h); ctx.lineTo(h.x, h.y + h.h); }
    else { ctx.moveTo(h.x, h.y); ctx.lineTo(h.x + h.w, h.y); ctx.lineTo(h.x + h.w - h.inset, h.y + h.h); ctx.lineTo(h.x + h.inset, h.y + h.h); }
    ctx.closePath(); ctx.stroke();
    ctx.fillStyle = COL.station;
    for (const rb of g.robots) ctx.fillRect(rb.box.x, rb.box.y, rb.box.w, rb.box.h);   // corps proposés, à leur taille dans le chapeau
    if (st.pre && CHASSIS[st.pre]) {                                      // robot pré-imprimé : sa silhouette dans la porte
      const d = CHASSIS[st.pre], w = d.w / 16, hh = d.h / 16, r = e.rect, y = st.gravity === -1 ? r.y : r.y + r.h - hh;
      ctx.lineWidth = 1.5 * px; roundRect(r.x + (r.w - w) / 2, y, w, hh, 4); ctx.stroke();
    }
    if (st.unlock !== undefined) drawLock(ctx, g.cx, g.portal.y + g.portal.h / 2, COL.station, 1);
  }

  function roundRect(x, y, w, h, rad) {
    ctx.beginPath(); ctx.moveTo(x + rad, y); ctx.arcTo(x + w, y, x + w, y + h, rad); ctx.arcTo(x + w, y + h, x, y + h, rad); ctx.arcTo(x, y + h, x, y, rad); ctx.arcTo(x, y, x + w, y, rad); ctx.closePath();
  }

  function label(text, wx, wy, color, align) {
    const p = view.toScreen(wx, wy);
    ctx.textAlign = align || "left";
    ctx.fillStyle = "rgba(7,9,16,0.75)";
    const w = ctx.measureText(text).width;
    const x = align === "center" ? p.x - w / 2 : p.x;
    ctx.fillRect(x - 2, p.y - 11, w + 4, 14);
    ctx.fillStyle = color; ctx.fillText(text, p.x, p.y);
  }

  function elementLabel(e) {
    const r = e.rect, w = r.w * cam.zoom;
    if (e.kind === "block") return;                                      // les blocs se reconnaissent sans étiquette
    if (e.kind === "entry") return label("DÉPART", r.x + r.w / 2, r.y - 4 / cam.zoom, COL.entry, "center");
    if (e.kind === "exit") return label("SORTIE", r.x + r.w / 2, r.y - 4 / cam.zoom, COL.exit, "center");
    if (e.kind === "other") return label(e.label + " · non modifiable", r.x, r.y - 3 / cam.zoom, COL.other, "left");
    if (w < 24 && e.kind !== "door") return;                           // trop petit à ce zoom : l'étiquette gênerait
    const color = { spikes: COL.spikes, door: COL.door, plate: COL.plate, station: COL.station, squad: COL.squad, checkpoint: COL.checkpoint }[e.kind] || COL.text;
    label(e.label, r.x, r.y - 3 / cam.zoom, color, "left");
  }

  function badge(r, text) {
    const p = view.toScreen(r.x + r.w, r.y);
    ctx.font = "bold 13px system-ui, 'Segoe UI', sans-serif";
    const w = Math.max(20, ctx.measureText(text).width + 10), h = 20, x = p.x + 4, y = p.y;   // À DROITE du coin haut-droit : ne cache ni l'élément ni son étiquette
    ctx.fillStyle = "#ffffff"; ctx.strokeStyle = "#070910"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, 5) : ctx.rect(x, y, w, h); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#070910"; ctx.textAlign = "center"; ctx.fillText(text, x + w / 2, y + 15);
    ctx.font = "12px system-ui, 'Segoe UI', sans-serif";
  }

  function linkLine(a, b, text) {
    const pa = view.toScreen(a.x + a.w / 2, a.y + a.h / 2), pb = view.toScreen(b.x + b.w / 2, b.y + b.h / 2);
    ctx.strokeStyle = COL.link; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.link; ctx.beginPath(); ctx.arc(pa.x, pa.y, 3.5, 0, Math.PI * 2); ctx.fill();
    const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2, w = ctx.measureText(text).width;
    ctx.fillStyle = "rgba(7,9,16,0.85)"; ctx.fillRect(mx - w / 2 - 3, my - 11, w + 6, 15);
    ctx.fillStyle = COL.link; ctx.textAlign = "center"; ctx.fillText(text, mx, my);
  }

  function selectionBox(r, handles, dashed) {
    const a = view.toScreen(r.x, r.y), b = view.toScreen(r.x + r.w, r.y + r.h);
    ctx.strokeStyle = COL.sel; ctx.lineWidth = 2;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.strokeRect(a.x - 2, a.y - 2, b.x - a.x + 4, b.y - a.y + 4);
    ctx.setLineDash([]);
    if (!handles) return;
    const pts = handlePoints(r);
    for (const h of HANDLES) {
      const p = view.toScreen(pts[h][0], pts[h][1]);
      ctx.fillStyle = "#070910"; ctx.fillRect(p.x - 5, p.y - 5, 10, 10);
      ctx.strokeStyle = COL.sel; ctx.strokeRect(p.x - 5, p.y - 5, 10, 10);
    }
  }

  function draftBox(r) {
    const a = view.toScreen(r.x, r.y), b = view.toScreen(r.x + r.w, r.y + r.h);
    ctx.strokeStyle = COL.sel; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); ctx.setLineDash([]);
    const t = `${+r.w.toFixed(4)} × ${+r.h.toFixed(4)}`;
    ctx.textAlign = "left"; ctx.fillStyle = COL.sel; ctx.fillText(t, b.x + 6, b.y + 14);
  }

  return view;
}
