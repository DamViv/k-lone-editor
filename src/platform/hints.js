// BULLES D'AIDE DANS LES NIVEAUX (24/12/2026) : affichage seulement. Le moteur ne lit jamais `level.hints` : aucune bulle ne
// change la partie, l'état ou les hashes.
//
// Choix d'architecture (après essai de l'utilisateur : « trop petite pour un tutoriel ») :
//  - UNE bulle à la fois, en GRAND au CENTRE du plateau, avec un bouton OK. Tant qu'elle est ouverte, le jeu est en PAUSE
//    (app.js et editor/play.js ne font plus avancer la simulation, comme pour la bulle de choix d'une station) ; OK (ou Entrée)
//    la ferme pour de bon, et le jeu reprend.
//  - En DOM : taille en px CSS (= dp) quel que soit le zoom du plateau, vrai bouton OK ; le texte du niveau (non fiable : un niveau
//    importé) est posé en NŒUDS DE TEXTE seulement (jamais de HTML). Le fond couvre l'écran : un toucher à côté ne joue pas.
//  - Mémoire des bulles (déjà fermées) : dans ce module, hors de l'état du jeu ; remise à zéro au chargement d'un niveau.
//  - Les fonctions de choix et de placement sont PURES (testées sous Node sans navigateur).
//
// Règles :
//  - `zone` (par défaut) : la bulle s'ouvre quand le robot DIRIGÉ touche sa zone ;
//  - `button` : elle s'ouvre quand le bouton (plaque, interrupteur ou détecteur) relié est enfoncé ;
//  - `until` (anciens réglages) est encore accepté par le chargeur mais n'a plus d'effet : c'est OK qui ferme la bulle.
//  - Jetons {gauche} {droite} {saut} {off} : dessin du bouton tactile sur téléphone, touche du clavier sur PC.

import { rectsOverlap } from "../core/physics.js";

/** Réglages du panneau (px CSS) : largeur au plus `maxW` et `widthPct` % du plateau, marge au bord du plateau. */
export const HINT_PANEL = { maxW: 560, widthPct: 86, margin: 8, minH: 120 };
/** Jetons reconnus dans le texte → bouton du jeu. */
export const HINT_TOKENS = Object.freeze({ gauche: "left", droite: "right", saut: "jump", off: "off" });
/** Touche du clavier montrée sur PC pour chaque bouton (platform/input.js). */
export const HINT_KEYS = Object.freeze({ left: "←", right: "→", jump: "Espace", off: "X" });

/**
 * Découpe le texte d'une bulle : morceaux de texte et jetons de bouton ({gauche}, {droite}, {saut}, {off}). Un jeton inconnu reste du texte.
 * @param {string} text
 * @returns {({text:string}|{key:string})[]}
 */
export function hintParts(text) {
  const out = [], re = /\{(gauche|droite|saut|off)\}/g;
  let at = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ key: HINT_TOKENS[m[1]] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** Mémoire vide des bulles d'un niveau : `gone` (fermées par OK). */
export const freshHintMemory = () => ({ gone: new Set() });

/**
 * Bulle à OUVRIR maintenant (la première du niveau qui se déclenche et n'a pas été fermée), ou null.
 * @param {Object} level Niveau chargé (positions en 1/16 px).
 * @param {Object} state État du jeu (lu seulement).
 * @param {{gone:Set<string>}} mem
 * @returns {Object|null}
 */
export function dueHint(level, state, mem) {
  const robot = state && state.robot;
  for (const h of (level && level.hints) || []) {
    if (mem.gone.has(h.id)) continue;
    if (h.zone ? robot && rectsOverlap(robot, h.zone) : state.plates && state.plates[h.button] && state.plates[h.button].pressed) return h;
  }
  return null;
}

/**
 * Panneau CENTRÉ dans le plateau (px CSS), toujours entier dedans.
 * @param {{left:number,top:number,right:number,bottom:number}} area plateau
 * @param {number} h hauteur voulue (mesurée, ou estimée)
 * @returns {{x:number,y:number,w:number,h:number}}
 */
export function hintPanelLayout(area, h) {
  const P = HINT_PANEL, W = area.right - area.left, Hh = area.bottom - area.top;
  const w = Math.max(0, Math.min(P.maxW, Math.round((W * P.widthPct) / 100), W - 2 * P.margin));
  const hh = Math.max(0, Math.min(Math.max(h, P.minH), Hh - 2 * P.margin));
  return { x: Math.round(area.left + (W - w) / 2), y: Math.round(area.top + (Hh - hh) / 2), w, h: hh };
}

/**
 * Calque de la bulle (DOM). Ouverte : le fond plein écran absorbe les touchers, le bouton OK la ferme.
 * @param {Document} doc
 * @param {HTMLElement} parent
 * @param {{paintIcon:(g:any, kind:string, px:number)=>void, onOpen?:()=>void, onClose?:()=>void}} hooks dessin d'un bouton tactile
 *   (render/icons.js) ; onOpen : la bulle s'ouvre (l'appelant RELÂCHE alors toutes les commandes : une touche ou un bouton tenu à
 *   l'ouverture ne doit pas faire repartir le robot après OK)
 */
export function createHintLayer(doc, parent, hooks) {
  const layer = doc.createElement("div");
  layer.className = "hints hidden";
  parent.appendChild(layer);
  const panel = doc.createElement("div"); panel.className = "hint";
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-live", "polite");
  const body = doc.createElement("div"); body.className = "hint-text";
  const ok = doc.createElement("button"); ok.className = "hint-ok"; ok.textContent = "OK";
  panel.appendChild(body); panel.appendChild(ok); layer.appendChild(panel);
  let mem = freshHintMemory(), open = null, style = "";
  const stop = (e) => { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); };
  if (layer.addEventListener) layer.addEventListener("pointerdown", stop);   // un toucher à côté ne joue pas
  if (ok.addEventListener) ok.addEventListener("pointerdown", (e) => { stop(e); close(); });
  function close() {
    if (!open) return;
    mem.gone.add(open.id); open = null; style = "";
    layer.className = "hints hidden";
    if (hooks.onClose) hooks.onClose();
  }
  /** Contenu : nœuds de TEXTE et pastilles de bouton. */
  function fill(h, touch, dpr) {
    body.textContent = "";
    for (const p of hintParts(h.text)) {
      if (p.text) { body.appendChild(doc.createTextNode(p.text)); continue; }
      const k = doc.createElement("span");
      if (touch) {
        k.className = "hint-btn";
        k.setAttribute("aria-label", { left: "gauche", right: "droite", jump: "saut", off: "autodestruction" }[p.key]);
        const c = doc.createElement("canvas"), px = Math.round(28 * dpr);
        c.width = px; c.height = px;
        const g = c.getContext && c.getContext("2d");
        if (g) hooks.paintIcon(g, p.key === "off" ? "power" : p.key, px);
        k.appendChild(c);
      } else { k.className = "hint-key"; k.textContent = HINT_KEYS[p.key]; }
      body.appendChild(k);
    }
  }
  return {
    el: layer,
    /** Bulle ouverte (le jeu est alors en pause), ou null. */
    current: () => open,
    isOpen: () => !!open,
    /** OK : ferme la bulle ouverte pour de bon. */
    close,
    /** Nouveau niveau (ou redémarrage) : mémoire vidée, bulle fermée sans être comptée. */
    reset() { mem = freshHintMemory(); open = null; style = ""; layer.className = "hints hidden"; },
    /** Plus rien d'affiché (menu, éditeur) ; la bulle ouverte reste à lire au retour. */
    hide() { layer.className = "hints hidden"; },
    /**
     * Une image : ouvre la bulle due (s'il n'y en a pas d'ouverte), puis la place au centre du plateau.
     * @param {Object} level @param {Object} state
     * @param {{touch:boolean, dpr?:number, canOpen?:boolean, area:{left:number,top:number,right:number,bottom:number}}} o
     *   canOpen false : aucune NOUVELLE bulle (réimpression, partie finie) ; une bulle déjà ouverte reste affichée (le jeu attend OK).
     */
    update(level, state, o) {
      if (!open && o.canOpen !== false) { open = dueHint(level, state, mem); if (open && hooks.onOpen) hooks.onOpen(); }
      if (!open) { layer.className = "hints hidden"; return; }
      const s = o.touch ? "touch" : "keys";
      if (style !== s) { fill(open, o.touch, o.dpr || 1); style = s; }
      layer.className = "hints";
      const L0 = hintPanelLayout(o.area, 0);
      panel.style.width = L0.w + "px";
      const L = hintPanelLayout(o.area, panel.offsetHeight || 0);
      panel.style.left = L.x + "px"; panel.style.top = L.y + "px"; panel.style.maxHeight = L.h + "px";
    },
  };
}
