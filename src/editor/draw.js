// DESSIN DE L'ÉDITEUR : surcouches dessinées par-dessus le vrai rendu du jeu (le niveau est donc vu EXACTEMENT comme il sera joué).
//  - world(ctx, cam) : dans le monde (zoom et défilement appliqués) : grille, sélection, poignées, aperçu du geste en cours ;
//  - screen(ctx)     : en coordonnées d'écran : barres, outils, propriétés, panneaux, messages.
// Jamais de shadowBlur (règle du projet) ; les icônes sont des FORMES (certaines polices Android n'ont pas ↶ ↷ ▶).

import { boundsOf, availableHandles, handlePoints, isPowerable, CLEANER_SIZE, EXIT_W, EXIT_H, PLATE_W, PLATE_H, LINK_LABELS } from "./model.js";
import { BAR_TOP } from "./ui.js";

const CYAN = "#00CFFF", ORANGE = "#FF5A1F", TEXT = "#e8fbff", DIM = "#7f93a0";

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}

/** Taille (px du monde) d'un élément qu'on est en train de poser, pour l'aperçu "fantôme". */
function ghostSize(tool) {
  if (tool === "plate") return { w: PLATE_W, h: PLATE_H };
  if (tool === "exit") return { w: EXIT_W, h: EXIT_H };
  if (tool === "entry" || tool === "checkpoint") return { w: 24, h: 40 };
  if (tool === "portal" || tool === "inverter") return { w: 44, h: 8 };
  if (tool === "detector") return { w: 6, h: 100 };
  if (tool === "janitor") return CLEANER_SIZE.JANITOR;
  if (tool === "warden") return CLEANER_SIZE.WARDEN;
  return { w: 20, h: 20 };
}

/**
 * @returns {{world:Function, screen:Function, toast:(msg:string, secs?:number)=>void, tick:(dt:number)=>void, setView:(v:Object)=>void}}
 */
export function createEditorPainter() {
  let view = null;                    // { model, ctl, layout, now }
  let toastText = "", toastT = 0;

  function button(ctx, b, opts = {}) {
    const disabled = !!b.disabled, accent = !!b.accent, active = !!b.active;
    ctx.globalAlpha = disabled ? 0.35 : 1;
    ctx.fillStyle = active ? "rgba(0,70,95,0.97)" : accent ? "rgba(0,50,66,0.97)" : "rgba(5,12,22,0.93)"; rr(ctx, b.x, b.y, b.w, b.h, 10); ctx.fill();
    ctx.strokeStyle = b.color && !active ? b.color : active || accent ? CYAN : "#3d5066"; ctx.lineWidth = active || accent ? 3 : 1.8; rr(ctx, b.x, b.y, b.w, b.h, 10); ctx.stroke();
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (b.id === "undo" || b.id === "redo") icon(ctx, b.id, cx, cy, active ? CYAN : TEXT);
    else {
      ctx.fillStyle = b.color && !disabled ? b.color : TEXT; ctx.font = (opts.font || "bold 16px monospace"); ctx.textAlign = "center";
      let label = b.label;
      if (b.id === "test") { label = "TESTER"; ctx.fillStyle = CYAN; ctx.fillText(label, cx - 12, cy + 6); ctx.beginPath(); ctx.moveTo(cx + 40, cy - 9); ctx.lineTo(cx + 40, cy + 9); ctx.lineTo(cx + 56, cy); ctx.closePath(); ctx.fill(); }
      else ctx.fillText(label, cx, cy + 6);
      ctx.textAlign = "left";
    }
    ctx.globalAlpha = 1;
  }
  /** Annuler / rétablir : un demi-tour dessiné en formes (la flèche pointe vers la gauche pour annuler, la droite pour rétablir). */
  function icon(ctx, id, cx, cy, col) {
    const m = id === "undo" ? 1 : -1;                                       // m = 1 : pointe à gauche ; -1 : miroir
    const X = (dx) => cx + m * dx;
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(X(11), cy + 12); ctx.lineTo(X(11), cy - 1); ctx.quadraticCurveTo(X(11), cy - 9, X(3), cy - 9); ctx.lineTo(X(-7), cy - 9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(X(-16), cy - 9); ctx.lineTo(X(-7), cy - 17); ctx.lineTo(X(-7), cy - 1); ctx.closePath(); ctx.fill();
    ctx.lineCap = "butt"; ctx.lineJoin = "miter";
  }

  const api = {
    setView(v) { view = v; },
    toast(msg, secs = 2.2) { toastText = msg; toastT = secs; },
    tick(dt) { toastT = Math.max(0, toastT - dt); },

    /** Surcouche dans le monde. */
    world(ctx, cam) {
      if (!view) return;
      const { model, ctl, now } = view;
      const z = cam.zoom, px = (n) => n / z;                              // une taille en pixels d'ÉCRAN, convertie en pixels du monde
      // bordure du niveau (1280 x 720) : ce qui est en dehors n'existe pas
      ctx.strokeStyle = "rgba(0,207,255,0.55)"; ctx.lineWidth = px(2); ctx.setLineDash([px(10), px(8)]); ctx.strokeRect(0, 0, 1280, 720); ctx.setLineDash([]);
      // éléments CACHÉS : dans le jeu ils seront invisibles ; ici on les repère (pointillé + étiquette)
      {
        const doc = model.doc, all = [...doc.terrain, ...doc.traps.filter((t) => t.rect), ...doc.plates];
        const tag = (flag, text, col, row) => {                                     // pointillé + étiquette ; `row` décale l'étiquette si un élément cumule deux marques
          const marks = all.filter((e) => e[flag]).map((e) => ({ r: e.rect || e, both: e.hidden && e.ghost }));
          if (!marks.length) return;
          ctx.strokeStyle = col; ctx.lineWidth = px(1.5); ctx.setLineDash([px(4), px(4)]);
          for (const m of marks) ctx.strokeRect(m.r.x - px(2 + row * 3), m.r.y - px(2 + row * 3), m.r.w + px(4 + row * 6), m.r.h + px(4 + row * 6));
          ctx.setLineDash([]); ctx.font = `bold ${px(11)}px monospace`;
          for (const m of marks) { const w = px(text.length * 7 + 8), dy = m.both ? row * px(15) : 0; ctx.fillStyle = "rgba(4,8,16,0.85)"; ctx.fillRect(m.r.x, m.r.y - px(17) - dy, w, px(14)); ctx.fillStyle = col; ctx.fillText(text, m.r.x + px(4), m.r.y - px(6) - dy); }
        };
        tag("hidden", "CACHÉ", "rgba(255,255,255,0.75)", 0);
        tag("ghost", "TRAVERSABLE", "#c88bff", 1);
      }
      // grille : 20 px, repères tous les 100 px (masquée quand on dézoome trop : ce serait du bruit)
      if (z >= 0.8) {
        ctx.lineWidth = px(1); ctx.strokeStyle = "rgba(160,200,230,0.07)"; ctx.beginPath();
        for (let x = 0; x <= 1280; x += 20) if (x % 100) { ctx.moveTo(x, 0); ctx.lineTo(x, 720); }
        for (let y = 0; y <= 720; y += 20) if (y % 100) { ctx.moveTo(0, y); ctx.lineTo(1280, y); }
        ctx.stroke();
        ctx.strokeStyle = "rgba(160,200,230,0.16)"; ctx.beginPath();
        for (let x = 0; x <= 1280; x += 100) { ctx.moveTo(x, 0); ctx.lineTo(x, 720); }
        for (let y = 0; y <= 720; y += 100) { ctx.moveTo(0, y); ctx.lineTo(1280, y); }
        ctx.stroke();
      }
      const doc = model.doc;
      // étiquettes du départ et de la sortie
      ctx.font = `bold ${px(13)}px monospace`; ctx.textAlign = "center"; ctx.fillStyle = CYAN;
      ctx.fillText("DÉPART", doc.entry.x + 12, doc.entry.y - px(8));
      ctx.fillStyle = ORANGE; ctx.fillText("SORTIE", doc.exit.x + doc.exit.w / 2, doc.exit.y - px(8)); ctx.textAlign = "left";
      // mode liaison : les pièges qu'on peut relier clignotent
      if (ctl.linking) {
        const a = 0.5 + 0.5 * Math.sin(now / 160);
        doc.traps.forEach((t) => { if (!isPowerable(t) || !t.rect) return; ctx.globalAlpha = 0.35 + 0.5 * a; ctx.strokeStyle = "#FFD400"; ctx.lineWidth = px(3); ctx.strokeRect(t.rect.x - px(3), t.rect.y - px(3), t.rect.w + px(6), t.rect.h + px(6)); });
        ctx.globalAlpha = 1;
      }
      if (ctl.requiring) {                                                          // mode « dépend d'un bouton » : les autres boutons clignotent
        const a = 0.5 + 0.5 * Math.sin(now / 160);
        doc.plates.forEach((q, i) => { if (ctl.selection && ctl.selection.kind === "plate" && ctl.selection.index === i) return; ctx.globalAlpha = 0.35 + 0.5 * a; ctx.strokeStyle = "#8fe8ff"; ctx.lineWidth = px(3); ctx.strokeRect(q.rect.x - px(4), q.rect.y - px(4), q.rect.w + px(8), q.rect.h + px(8)); });
        ctx.globalAlpha = 1;
      }
      const sel = ctl.selection;
      const b = sel ? boundsOf(doc, sel) : null;
      if (b) {
        // liens de l'élément sélectionné
        const MODE_COL = { HOLD: "#FFD400", SET_ON: "#4dff7a", SET_OFF: "#ff6a6a", TOGGLE: "#d49cff" };
        const link = (r1, r2, mode, plateFirst) => {                                          // un trait pointillé coloré + une pastille qui dit le MODE du lien
          const x1 = r1.x + r1.w / 2, y1 = r1.y + r1.h / 2, x2 = r2.x + r2.w / 2, y2 = r2.y + r2.h / 2;
          ctx.strokeStyle = MODE_COL[mode] || "#FFD400"; ctx.lineWidth = px(2.5); ctx.setLineDash([px(6), px(6)]);
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
          const t = plateFirst ? 0.3 : 0.7, mx = x1 + (x2 - x1) * t, my = y1 + (y2 - y1) * t, label = LINK_LABELS[mode] || mode, w = px(label.length * 9 + 16);   // la pastille est près du BOUTON : les liens qui convergent ne se recouvrent pas
          ctx.fillStyle = "rgba(4,8,16,0.88)"; ctx.fillRect(mx - w / 2, my - px(11), w, px(22));
          ctx.strokeStyle = MODE_COL[mode] || "#FFD400"; ctx.lineWidth = px(1.5); ctx.strokeRect(mx - w / 2, my - px(11), w, px(22));
          ctx.fillStyle = MODE_COL[mode] || "#FFD400"; ctx.font = `bold ${px(12)}px monospace`; ctx.textAlign = "center"; ctx.fillText(label, mx, my + px(4)); ctx.textAlign = "left";
        };
        if (sel.kind === "plate") doc.plates[sel.index].links.forEach((l) => { const t = doc.traps.find((x) => x.id === l.id); if (t && t.rect) link(b, t.rect, l.mode, true); });
        if (sel.kind === "trap" && doc.traps[sel.index].type === "PORTAL") {          // la paire de portails : un trait bleu clair avec le sens
          const t0 = doc.traps[sel.index], owner = t0.params.pair ? t0 : doc.traps.find((u) => u.type === "PORTAL" && u.params.pair === t0.id);
          const other = owner ? doc.traps.find((u) => u.id === (owner === t0 ? t0.params.pair : owner.id)) : null;
          if (other && other.rect) {
            const a = owner.rect, c = other.rect; ctx.strokeStyle = "#8fe8ff"; ctx.lineWidth = px(2.5); ctx.setLineDash([px(4), px(6)]);
            ctx.beginPath(); ctx.moveTo(a.x + a.w / 2, a.y); ctx.lineTo(c.x + c.w / 2, c.y); ctx.stroke(); ctx.setLineDash([]);
            const label = owner.params.oneWay ? "SENS UNIQUE  " + (owner === t0 ? "→ vers l'autre" : "← sortie") : "ALLER-RETOUR", mx = (a.x + c.x + a.w / 2 + c.w / 2) / 2, my = (a.y + c.y) / 2 - px(14), w = px(label.length * 8.6 + 16);
            ctx.fillStyle = "rgba(4,8,16,0.88)"; ctx.fillRect(mx - w / 2, my - px(11), w, px(22)); ctx.strokeStyle = "#8fe8ff"; ctx.lineWidth = px(1.5); ctx.strokeRect(mx - w / 2, my - px(11), w, px(22));
            ctx.fillStyle = "#8fe8ff"; ctx.font = `bold ${px(12)}px monospace`; ctx.textAlign = "center"; ctx.fillText(label, mx, my + px(4)); ctx.textAlign = "left";
          }
        }
        if (sel.kind === "plate") {                                                // prérequis : un fil pointillé cyan vers (ou depuis) les boutons liés, avec leur règle
          const me = doc.plates[sel.index];
          const reqLine = (from, to, label) => {
            const x1 = from.x + from.w / 2, y1 = from.y + from.h / 2, x2 = to.x + to.w / 2, y2 = to.y + to.h / 2;
            ctx.strokeStyle = "#8fe8ff"; ctx.lineWidth = px(2); ctx.setLineDash([px(3), px(6)]); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
            const mx = x1 + (x2 - x1) * 0.6, my = y1 + (y2 - y1) * 0.6, w = px(label.length * 8.6 + 14);
            ctx.fillStyle = "rgba(4,8,16,0.88)"; ctx.fillRect(mx - w / 2, my - px(11), w, px(22)); ctx.strokeStyle = "#8fe8ff"; ctx.lineWidth = px(1.5); ctx.strokeRect(mx - w / 2, my - px(11), w, px(22));
            ctx.fillStyle = "#8fe8ff"; ctx.font = `bold ${px(12)}px monospace`; ctx.textAlign = "center"; ctx.fillText(label, mx, my + px(4)); ctx.textAlign = "left";
          };
          if (me && me.requires) for (const id of me.requires.ids) { const q = doc.plates.find((x) => x.id === id); if (q) reqLine(q.rect, me.rect, me.requires.mode === "HELD" ? "TANT QUE" : "APRÈS"); }
          for (const q of doc.plates) if (me && q.requires && q.requires.ids.includes(me.id)) reqLine(me.rect, q.rect, q.requires.mode === "HELD" ? "DÉBLOQUE (tant que)" : "DÉBLOQUE");
        }
        if (sel.kind === "trap") model.platesOfTrap(sel.index).forEach((pi) => link(b, doc.plates[pi].rect, model.linkMode(pi, sel.index), false));
        // contour + poignées
        ctx.strokeStyle = CYAN; ctx.lineWidth = px(2.5); ctx.strokeRect(b.x - px(2), b.y - px(2), b.w + px(4), b.h + px(4));
        const avail = availableHandles(b);
        if ((sel.kind === "terrain" || sel.kind === "trap" || (sel.kind === "plate" && doc.plates[sel.index].kind === "DETECTOR")) && !ctl.dragging) {
          for (const [name, hx, hy] of handlePoints(b)) {
            if (!avail.includes(name)) continue;
            const s = px(20);
            ctx.fillStyle = "#e8fbff"; ctx.fillRect(hx - s / 2, hy - s / 2, s, s);
            ctx.strokeStyle = CYAN; ctx.lineWidth = px(2); ctx.strokeRect(hx - s / 2, hy - s / 2, s, s);
          }
        }
      }
      // aperçu du geste en cours
      const pv = ctl.preview;
      if (pv) {
        let r = pv.rect;
        if (pv.kind === "place") { const g = ghostSize(pv.tool); r = { x: pv.at.x - g.w / 2, y: pv.at.y - g.h / 2, w: g.w, h: g.h }; }
        ctx.fillStyle = pv.ok ? "rgba(0,207,255,0.2)" : "rgba(255,42,42,0.25)"; ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.strokeStyle = pv.ok ? CYAN : "#FF2A2A"; ctx.lineWidth = px(2.5); ctx.setLineDash([px(8), px(6)]); ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.setLineDash([]);
        if (pv.kind === "draw" || pv.kind === "resize") {                        // les dimensions pendant qu'on tire
          ctx.fillStyle = TEXT; ctx.font = `bold ${px(14)}px monospace`; ctx.textAlign = "center";
          ctx.fillText(`${r.w} × ${r.h}`, r.x + r.w / 2, r.y - px(8)); ctx.textAlign = "left";
        }
      }
    },

    /** Surcouche d'écran : barres, outils, propriétés, panneaux, message. */
    screen(ctx) {
      if (!view) return;
      const { layout, validated } = view;
      // barres
      ctx.fillStyle = "rgba(3,8,16,0.88)"; ctx.fillRect(0, 0, 1280, BAR_TOP);
      ctx.fillStyle = "rgba(3,8,16,0.88)"; ctx.fillRect(0, 640, 1280, 80);
      ctx.strokeStyle = "rgba(0,207,255,0.35)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, BAR_TOP); ctx.lineTo(1280, BAR_TOP); ctx.moveTo(0, 640); ctx.lineTo(1280, 640); ctx.stroke();
      for (const b of layout.top) {
        if (b.id === "info") {
          ctx.fillStyle = "rgba(5,12,22,0.93)"; rr(ctx, b.x, b.y, b.w, b.h, 10); ctx.fill();
          ctx.strokeStyle = validated ? "#7aff6a" : ORANGE; ctx.lineWidth = 2; rr(ctx, b.x, b.y, b.w, b.h, 10); ctx.stroke();
          ctx.fillStyle = validated ? "#7aff6a" : ORANGE; ctx.font = "bold 16px monospace"; ctx.textAlign = "center";
          ctx.fillText(validated ? "VALIDÉ" : "NON VALIDÉ", b.x + b.w / 2 + 14, b.y + 34);
          ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 3.5; ctx.lineCap = "round"; ctx.beginPath();
          if (validated) { ctx.moveTo(b.x + 22, b.y + 29); ctx.lineTo(b.x + 30, b.y + 37); ctx.lineTo(b.x + 42, b.y + 21); }
          else { ctx.moveTo(b.x + 26, b.y + 22); ctx.lineTo(b.x + 26, b.y + 34); ctx.moveTo(b.x + 26, b.y + 40); ctx.lineTo(b.x + 26, b.y + 41); }
          ctx.stroke(); ctx.lineCap = "butt"; ctx.textAlign = "left";
        } else button(ctx, b);
      }
      for (const b of layout.tools) button(ctx, b, { font: "bold 15px monospace" });
      for (const b of layout.props) button(ctx, b, { font: "bold 14px monospace" });
      // message bref
      if (toastT > 0 && toastText) {
        const w = Math.min(1100, 40 + toastText.length * 9);
        ctx.globalAlpha = Math.min(1, toastT / 0.4);
        ctx.fillStyle = "rgba(4,8,16,0.92)"; rr(ctx, 640 - w / 2, BAR_TOP + 10, w, 40, 10); ctx.fill();
        ctx.strokeStyle = "rgba(0,207,255,0.6)"; ctx.lineWidth = 1.6; rr(ctx, 640 - w / 2, BAR_TOP + 10, w, 40, 10); ctx.stroke();
        ctx.fillStyle = TEXT; ctx.font = "16px monospace"; ctx.textAlign = "center"; ctx.fillText(toastText, 640, BAR_TOP + 36); ctx.textAlign = "left";
        ctx.globalAlpha = 1;
      }
      // panneau modal
      const p = layout.panel;
      if (p) {
        ctx.fillStyle = "rgba(2,4,10,0.7)"; ctx.fillRect(0, 0, 1280, 720);
        ctx.fillStyle = "rgba(4,10,20,0.98)"; rr(ctx, p.rect.x, p.rect.y, p.rect.w, p.rect.h, 14); ctx.fill();
        ctx.strokeStyle = CYAN; ctx.lineWidth = 2.5; rr(ctx, p.rect.x, p.rect.y, p.rect.w, p.rect.h, 14); ctx.stroke();
        ctx.fillStyle = CYAN; ctx.font = "bold 24px monospace"; ctx.textAlign = "center"; ctx.fillText(p.title, p.rect.x + p.rect.w / 2, p.rect.y + 44);
        ctx.font = "16px monospace";
        if (p.rows) p.lines.forEach((t, i) => { ctx.fillStyle = TEXT; ctx.textAlign = "left"; ctx.fillText(t, p.rect.x + 24, p.rows[i]); });
        else p.lines.forEach((t, i) => { ctx.fillStyle = i === 0 && p.buttons.length > 2 ? DIM : TEXT; ctx.textAlign = p.buttons.length > 2 ? "center" : "left"; ctx.fillText(t, p.buttons.length > 2 ? p.rect.x + p.rect.w / 2 : p.rect.x + 30, p.rect.y + (p.buttons.length > 2 ? 76 : 90 + i * 30)); });
        ctx.textAlign = "left";
        for (const b of p.buttons) button(ctx, { ...b, color: b.id === "panel:close" ? undefined : b.color });
      }
    },
  };
  return api;
}
