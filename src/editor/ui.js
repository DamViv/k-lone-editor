// INTERFACE DE L'ÉDITEUR : mise en page (pure) de tous les boutons, en pixels LOGIQUES d'écran (1280 x 720).
// Comme pour le menu du jeu, UNE description sert à DESSINER et à savoir ce que touche un doigt.
// Conçue pour le téléphone : tout bouton fait au moins 56 px de haut (≈ 40 px réels sur un écran 850 px de large) et les
// barres ne recouvrent que le plafond et le sol d'un niveau standard.

import { CHASSIS } from "../core/chassis.js";

export const BAR_TOP = 72;       // hauteur de la barre du haut
export const BAR_BOTTOM = 80;    // hauteur de la barre d'outils
export const MIN_BUTTON = 56;    // plus petite hauteur d'un bouton

/** Les outils de la barre du bas (id = nom d'outil du contrôleur). `color` : la couleur de leur étiquette. */
export const TOOL_DEFS = [
  { id: "select", label: "SÉLECT.", color: "#00CFFF" },
  { id: "terrain", label: "BLOC", color: "#9fb3c0" },
  { id: "spikes", label: "POINTES", color: "#FF5A1F" },
  { id: "laser", label: "LASER", color: "#FF2A2A" },
  { id: "door", label: "PORTE", color: "#FF5A1F" },
  { id: "plate", label: "BOUTON", color: "#FFB020" },
  { id: "detector", label: "DÉTECT.", color: "#7affd6" },
  { id: "entry", label: "DÉPART", color: "#00CFFF" },
  { id: "exit", label: "SORTIE", color: "#FF5A1F" },
  { id: "checkpoint", label: "IMPRIM.", color: "#6fd8ff" },
  { id: "portal", label: "PORTAIL", color: "#8fe8ff" },
  { id: "inverter", label: "GRAVITÉ", color: "#ff3fa8" },
  { id: "janitor", label: "JANITOR", color: "#B84DFF" },
  { id: "warden", label: "WARDEN", color: "#FF2A2A" },
];

const BODY_NAMES = { RUNNER: "COUREUR", SHIELD: "BLINDÉ", VACUUM: "ASPIRATEUR", ATTRACTOR: "PLANEUR" };
export const bodyName = (k) => BODY_NAMES[k] || k;

const R = (x, y, w, h) => ({ x, y, w, h });

/**
 * Tous les boutons actuellement visibles.
 * @param {{panel:null|"file"|"settings"|"info", canUndo:boolean, canRedo:boolean, hasSelection:boolean, canDelete:boolean,
 *          tool:string, props:{id:string,label:string}[], validated:boolean, doc:Object, info:string[], linking:boolean}} s
 * @returns {{top:Object[], tools:Object[], props:Object[], status:Object, panel:null|{rect:Object, title:string, buttons:Object[], lines:string[]}}}
 */
export function editorLayout(s) {
  const top = [];
  let x = 10;
  const add = (id, label, w, extra = {}) => { top.push({ id, label, ...R(x, 8, w, 56), ...extra }); x += w + 8; };
  add("file", "FICHIER", 128);
  add("undo", "↶", 64, { disabled: !s.canUndo });
  add("redo", "↷", 64, { disabled: !s.canRedo });
  add("delete", "SUPPR.", 112, { disabled: !s.canDelete });
  add("settings", "RÉGLAGES", 140);
  const test = { id: "test", label: "TESTER ▶", ...R(1280 - 10 - 176, 8, 176, 56), accent: true };
  top.push(test);
  const status = { id: "info", ...R(test.x - 8 - 214, 8, 214, 56), validated: s.validated };
  top.push(status);

  const tw = 1280 / TOOL_DEFS.length;
  const tools = TOOL_DEFS.map((t, i) => ({ id: "tool:" + t.id, tool: t.id, label: t.label, color: t.color, active: s.tool === t.id, ...R(Math.round(i * tw) + 2, 720 - BAR_BOTTOM + 6, Math.round(tw) - 4, BAR_BOTTOM - 10) }));

  // panneau de propriétés : à droite, sous la barre du haut (sélection + liaison)
  const props = [];
  if (s.hasSelection) {
    let y = BAR_TOP + 12;
    for (const p of s.props) { props.push({ id: "prop:" + p.id, label: p.label, active: (p.id === "link" && s.linking) || (p.id === "require" && s.requiring), ...R(1280 - 10 - 290, y, 290, 56) }); y += 62; }
  }

  let panel = null;
  if (s.panel === "file") {
    const labels = [["file:save", "SAUVEGARDER"], ["file:rename", "RENOMMER"], ["file:copy", "COPIER LE NIVEAU"], ["file:paste", "COLLER UN NIVEAU"], ["file:new", "NOUVEAU NIVEAU"], ["file:delete", "SUPPRIMER"], ["file:quit", "QUITTER L'ÉDITEUR"]];
    const rect = R(380, 100, 520, 500);
    panel = { rect, title: "FICHIER", lines: [s.doc ? "« " + s.doc.name + " »" : ""], buttons: labels.map(([id, label], i) => ({ id, label, ...R(rect.x + 20 + (i % 2) * 250, rect.y + 90 + Math.floor(i / 2) * 76, 230, 60) })) };
    panel.buttons.push({ id: "panel:close", label: "FERMER", ...R(rect.x + 20, rect.y + rect.h - 76, rect.w - 40, 60) });
  } else if (s.panel === "settings" && s.doc) {
    const rect = R(300, 90, 680, 540);
    const buttons = [];
    Object.keys(CHASSIS).forEach((k, i) => buttons.push({ id: "set:body:" + k, label: bodyName(k), active: s.doc.roster.includes(k), ...R(rect.x + 20 + (i % 2) * 320, rect.y + 90 + Math.floor(i / 2) * 68, 300, 56) }));
    buttons.push({ id: "set:start", label: "CORPS DE DÉPART : " + bodyName(s.doc.startChassis), ...R(rect.x + 20, rect.y + 90 + 2 * 68, 640, 56) });
    const row = (id, label, y) => {
      buttons.push({ id: id + ":-1", label: "−", ...R(rect.x + 380, y, 70, 56) });
      buttons.push({ id: id + ":+1", label: "+", ...R(rect.x + 590, y, 70, 56) });
      return { text: label, y };
    };
    const lines = [];
    row("set:carc", "", rect.y + 90 + 3 * 68); row("set:diff", "", rect.y + 90 + 4 * 68);
    lines.push("CADAVRES MAX : " + s.doc.maxCarcasses, "DIFFICULTÉ : " + s.doc.difficulty + " / 5");
    buttons.push({ id: "panel:close", label: "FERMER", ...R(rect.x + 20, rect.y + rect.h - 76, rect.w - 40, 60) });
    panel = { rect, title: "RÉGLAGES DU NIVEAU", lines, buttons, rows: [rect.y + 90 + 3 * 68 + 36, rect.y + 90 + 4 * 68 + 36] };
  } else if (s.panel === "info") {
    const rect = R(240, 110, 800, 500);
    panel = { rect, title: s.validated ? "NIVEAU VALIDÉ" : "NIVEAU NON VALIDÉ", lines: s.info.slice(0, 10), buttons: [{ id: "panel:close", label: "FERMER", ...R(rect.x + 20, rect.y + rect.h - 76, rect.w - 40, 60) }] };
  }
  return { top, tools, props, status, panel };
}

const inside = (b, x, y) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/**
 * Quel bouton est sous (x,y) ? Un panneau ouvert est MODAL : il absorbe tout, et un toucher en dehors le ferme.
 * @returns {{id:string, disabled?:boolean}|null}
 */
export function hitEditorUi(layout, x, y) {
  if (layout.panel) {
    for (const b of layout.panel.buttons) if (inside(b, x, y)) return b;
    return inside(layout.panel.rect, x, y) ? { id: "panel:inside" } : { id: "panel:close" };
  }
  for (const b of [...layout.top, ...layout.tools, ...layout.props]) if (inside(b, x, y)) return b;
  return null;
}
/** Le point est-il dans une zone d'interface (barres, panneau) ? Utile pour ne pas traiter le geste comme une édition du monde. */
export function isUiPoint(layout, x, y) {
  return !!hitEditorUi(layout, x, y) || y < BAR_TOP || y > 720 - BAR_BOTTOM;
}
