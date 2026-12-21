// Entrées : clavier ET boutons tactiles, tous mappés sur les MÊMES actions logiques
// (left, right, jump, die) -> le masque INPUT du core. Multitouch via pointer events :
// chaque bouton suit ses propres doigts (pointerId), donc gauche + saut ensemble fonctionnent.
//
// Les touches sont lues par code PHYSIQUE (event.code) : sur un clavier AZERTY, "WASD" devient
// donc ZQSD sans rien faire (Z = haut, Q = gauche, D = droite).

import { INPUT } from "../core/input.js";

/** Touches -> action logique. */
export const KEY_ACTIONS = Object.freeze({
  ArrowLeft: "left", KeyA: "left",
  ArrowRight: "right", KeyD: "right",
  Space: "jump", ArrowUp: "jump", KeyW: "jump",
  KeyX: "die",
  KeyB: "rec",                            // BOUCLES : enregistrer le robot contrôlé, puis lancer sa boucle (ignoré par le moteur hors niveau à loops)
  KeyE: "swap", Tab: "swap",              // choisir le PROCHAIN corps à imprimer
  KeyI: "printerNext",                    // imprimante suivante : choisir OÙ imprimer
  // STATIONS (clavier) : rangée du milieu. F G H J = 1re à 4e station DE GAUCHE À DROITE ; K L puis les deux touches suivantes
  // (M et Ù en AZERTY) = 1er à 4e corps de la station PAR POIDS CROISSANT (l'ordre du chapeau et de la bulle). Station + corps
  // ensemble = imprimer ; la station seule suffit s'il ne reste qu'un corps en stock. La renumérotation vers les numéros du moteur
  // est faite par app.js (setKeyRemap -> stationKeyMask) ; hors niveau à stations, ces bits gardent leur ancien sens.
  KeyF: "printer0", KeyG: "printer1", KeyH: "printer2", KeyJ: "printer3",
  KeyK: "select0", KeyL: "select1", Semicolon: "select2", Quote: "select3",
});
/** Touches "une fois" (pas d'état maintenu). */
export const KEY_TAPS = Object.freeze({ KeyR: "restart", Digit1: "level1", Digit2: "level2", Digit3: "level3", Digit4: "level4", Digit5: "level5", Digit6: "level6", Digit7: "level7", Digit8: "level8", Digit9: "level9", KeyN: "levels", Escape: "menu", KeyM: "toggleMute", KeyZ: "zoom", KeyC: "recenter", KeyT: "toggleTouch", KeyP: "togglePath" });

const BITS = {
  left: INPUT.LEFT, right: INPUT.RIGHT, jump: INPUT.JUMP, die: INPUT.SUICIDE, swap: INPUT.SWAP,
  select0: INPUT.SELECT0, select1: INPUT.SELECT1, select2: INPUT.SELECT2, select3: INPUT.SELECT3,   // choix direct du corps n°i
  printer0: INPUT.PRINTER0, printer1: INPUT.PRINTER1, printer2: INPUT.PRINTER2, printer3: INPUT.PRINTER3, printer4: INPUT.PRINTER4,   // choix direct de l'imprimante n°i
  printerNext: INPUT.PRINTER_NEXT,
  rec: INPUT.REC,                                                                                    // BOUCLES (niveaux à loops)
};

/**
 * @param {EventTarget} win window (écoute keydown/keyup/blur)
 * @param {EventTarget} [doc] document (écoute visibilitychange)
 */
export function createInput(win, doc) {
  const heldKeys = new Set();                       // codes physiques enfoncés
  const touches = { left: new Set(), right: new Set(), jump: new Set(), die: new Set(), swap: new Set(), select0: new Set(), select1: new Set(), select2: new Set(), select3: new Set(), printer0: new Set(), printer1: new Set(), printer2: new Set(), printer3: new Set(), printer4: new Set(), printerNext: new Set(), rec: new Set() }; // pointerId par action
  const tapHandlers = {};
  // Appuis "mémorisés" : un appui plus court qu'un tick (frame ratée, téléphone qui rame) compterait pour rien.
  // On garde donc chaque appui jusqu'au PROCHAIN tick, qui le voit au moins une fois.
  const latched = new Set();
  const latchedKeys = new Set();                    // idem pour le CLAVIER (renuméroté à part : setKeyRemap)
  let keyRemap = (m) => m;

  const touchActive = (a) => touches[a].size > 0 || latched.has(a);
  function keyActive(a) {
    if (latchedKeys.has(a)) return true;
    for (const code of heldKeys) if (KEY_ACTIONS[code] === a) return true;
    return false;
  }

  function resetAll() {
    heldKeys.clear();
    latched.clear(); latchedKeys.clear();
    for (const a in touches) touches[a].clear();
    for (const fn of buttonRefreshers) fn();
  }
  const buttonRefreshers = [];

  win.addEventListener("keydown", (e) => {
    if (KEY_ACTIONS[e.code]) { heldKeys.add(e.code); latchedKeys.add(KEY_ACTIONS[e.code]); if (e.preventDefault) e.preventDefault(); return; }
    const tap = KEY_TAPS[e.code];
    if (tap && !e.repeat) { if (e.preventDefault) e.preventDefault(); if (tapHandlers[tap]) tapHandlers[tap](); }
  });
  win.addEventListener("keyup", (e) => { heldKeys.delete(e.code); });
  // Perte de focus : on relâche tout (sinon une touche reste "coincée").
  win.addEventListener("blur", resetAll);
  if (doc) doc.addEventListener("visibilitychange", () => { if (doc.hidden) resetAll(); });

  return {
    /** Masque INPUT du tick courant. */
    mask() {
      let m = 0, k = 0;
      for (const a in BITS) { if (touchActive(a)) m |= BITS[a]; if (keyActive(a)) k |= BITS[a]; }
      latched.clear(); latchedKeys.clear();  // appels : UNE fois par tick de simulation
      return m | keyRemap(k);                // les touchers portent déjà les numéros du moteur ; le clavier est renuméroté
    },
    /**
     * Renumérotation des bits venus du CLAVIER (niveaux à stations : ordre affiché -> numéros du moteur). Identité par défaut.
     * @param {(mask:number)=>number} fn
     */
    setKeyRemap(fn) { keyRemap = fn || ((m) => m); },
    /**
     * Appui BREF d'une action (un tick) : utilisé pour le toucher d'une icône (choisir le corps n°i : "select0".."select3").
     * @param {string} action
     */
    press(action) {
      if (!(action in BITS)) return;
      // Plusieurs choix de corps dans la même image : c'est le DERNIER toucher qui gagne (on le sait ici, pas dans la simulation).
      if (action.startsWith("select")) for (const a of ["select0", "select1", "select2", "select3"]) latched.delete(a);
      if (/^printer[0-4]$/.test(action)) for (const a of ["printer0", "printer1", "printer2", "printer3", "printer4"]) latched.delete(a);
      latched.add(action);
    },
    /** Relâche tout. */
    reset: resetAll,
    /** Enregistre une réaction à une touche "une fois" (restart, level1, level2, toggleTouch). */
    onTap(name, fn) { tapHandlers[name] = fn; },
    /**
     * Relie un bouton tactile à une action maintenue. Multitouch : un Set de doigts par bouton.
     * @param {any} el Élément du bouton.
     * @param {"left"|"right"|"jump"|"die"|"swap"} action
     */
    bindHold(el, action) {
      const refresh = () => el.classList.toggle("on", touches[action].size > 0);
      buttonRefreshers.push(refresh);
      el.addEventListener("pointerdown", (e) => {
        if (e.preventDefault) e.preventDefault();
        if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignoré */ } }
        touches[action].add(e.pointerId);
        latched.add(action);
        refresh();
      });
      const release = (e) => { touches[action].delete(e.pointerId); refresh(); };
      el.addEventListener("pointerup", release);
      el.addEventListener("pointercancel", release);
      el.addEventListener("lostpointercapture", release);
    },
    /**
     * ZONES TACTILES TOLÉRANTES (pour un groupe de boutons voisins : ◀ ▶, ou ⇄ ✖ ▲).
     * On n'exige pas d'être exactement SUR un bouton : le bouton dont le CENTRE est le plus proche du doigt gagne
     * s'il est à moins de `reach` x (demi-taille) du doigt ; on peut GLISSER d'un bouton à l'autre sans lever le doigt
     * (◀ vers ▶ par exemple) ; chaque doigt est suivi à part (multitouch).
     * @param {EventTarget} container Le conteneur du groupe : reçoit les évènements, y compris dans les marges.
     * @param {{el:any, action:"left"|"right"|"jump"|"die"|"swap"}[]} items
     * @param {{reach?:number}} [opts] reach : 1.5 = la zone dépasse de 50 % la taille du bouton.
     */
    bindZones(container, items, opts = {}) {
      const reach = opts.reach === undefined ? 1.5 : opts.reach;
      const held = new Map();                        // pointerId -> item pressé (ou null)
      const refresh = (it) => it.el.classList.toggle("on", touches[it.action].size > 0);
      for (const it of items) buttonRefreshers.push(() => refresh(it));
      const pick = (x, y) => {
        let best = null, bestD = Infinity;
        for (const it of items) {
          const r = it.el.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const d = Math.hypot(x - cx, y - cy);
          if (d <= (Math.max(r.width, r.height) / 2) * reach && d < bestD) { best = it; bestD = d; }
        }
        return best;
      };
      const set = (pid, it) => {
        const old = held.get(pid) || null;
        if (old === it) return;
        if (old) { touches[old.action].delete(pid); refresh(old); }
        if (it) { touches[it.action].add(pid); latched.add(it.action); refresh(it); }
        held.set(pid, it);
      };
      container.addEventListener("pointerdown", (e) => {
        if (e.preventDefault) e.preventDefault();
        if (container.setPointerCapture) { try { container.setPointerCapture(e.pointerId); } catch (_) { /* ignoré */ } }
        set(e.pointerId, pick(e.clientX, e.clientY));
      });
      container.addEventListener("pointermove", (e) => { if (held.has(e.pointerId)) set(e.pointerId, pick(e.clientX, e.clientY)); });
      const end = (e) => { if (held.has(e.pointerId)) { set(e.pointerId, null); held.delete(e.pointerId); } };
      container.addEventListener("pointerup", end);
      container.addEventListener("pointercancel", end);
      container.addEventListener("lostpointercapture", end);
    },
    /** Relie un bouton tactile à une action "une fois". */
    bindTap(el, name) {
      el.addEventListener("pointerdown", (e) => {
        if (e.preventDefault) e.preventDefault();
        if (tapHandlers[name]) tapHandlers[name]();
      });
    },
  };
}

/**
 * AIDE DU CLAVIER (bandeau #hint, ordinateur seulement) adaptée au TYPE de niveau : niveau à stations (toucher une station,
 * F G H J / K L ; '), niveau à plusieurs imprimantes (toucher une imprimante dans le monde, I), niveau à plusieurs
 * robots (E = changer de robot), sinon E = changer de corps ; niveau à boucles (B). Ne cite que ce qui sert dans CE niveau.
 * @param {Object} level niveau construit (loader)
 * @returns {string}
 */
export function keyHint(level) {
  const parts = ["Cliquez sur le jeu", "←/→ (ou Q/D)", "↑/Espace = saut", "X = autodestruction", "R = recommencer"];
  if (level && level.stations) {
    parts.push("E = changer de robot", "toucher un robot de la colonne = passer à lui", "toucher une station = imprimer",
      "F G H J = stations de gauche à droite + K L ; ' = corps du plus léger au plus lourd");
  } else {
    parts.push(level && level.squad ? "E = changer de robot" : "E = changer de corps", "toucher un robot du bandeau = le choisir");
    if (level && level.printers && level.printers.length > 1) parts.push("toucher une imprimante (ou I) = choisir où imprimer");
  }
  if (level && level.tether) parts.push("un robot d'une station à bobine est relié à elle par un fil : X = libérer un robot suspendu (coûte un corps)");
  if (level && level.loops) parts.push("B = enregistrer le robot, puis B = lancer sa boucle (E saute les robots en boucle)");
  parts.push("Z / pincer = zoom", "glisser = explorer", "toucher ou glisser sur la mini-carte = y déplacer la vue", "C = recentrer", "N ou 1-9 = niveaux", "M = son", "T = boutons tactiles", "P = chemins des Nettoyeurs");
  return parts.join(" · ");
}
