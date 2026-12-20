// Boutons virtuels tactiles (DOM), posés dans les MARGES de l'écran : le plateau ne passe jamais dessous.
// Leur position n'est PAS décidée par le CSS : elle vient du même calcul que celle du plateau (platform/scale.js, computeScreenLayout),
// et `place()` l'applique en pixels. Ainsi les boutons et le plateau ne peuvent pas se contredire (zones sûres comprises).
//
//   en bas à gauche : ◀ ▶            en bas à droite : ▲ (même rangée, pour les deux pouces)
//   colonne de droite, au-dessus de ▲ : REC (BOUCLES : niveaux à `loops` seulement ; disque = enregistrer, carré dans un anneau qui
//   se remplit = enregistrement en cours), puis ⏻ (mort), de la même taille que ▲, sobres, affichés seulement quand ils servent.
//   FIL : un ANNEAU entoure ⏻ quand le robot contrôlé est suspendu (seul ⏻ le libère).
//   (Les compteurs et les boutons de corps de la colonne de gauche appartiennent à la barre du haut : platform/topbar.js, dock().)
//
// Le choix du corps, du niveau, le zoom... sont dans la BARRE DU HAUT (platform/topbar.js).

import { drawIcon } from "../render/icons.js";
import { CONTROL_GEOM, controlButtonSize, controlColumns } from "./scale.js";

/**
 * Taille des boutons ◀ ▶ ▲ (px CSS). Voir CONTROL_GEOM dans platform/scale.js.
 * @returns {number}
 */
export function buttonSize(winW, winH) { return controlButtonSize(winW, winH); }

/**
 * Largeur des colonnes réservées aux commandes, à gauche (◀ ▶) et à droite (▲, ⏻).
 * @returns {{btn:number, left:number, right:number}}
 */
export function controlsReserve(winW, winH) { return controlColumns(winW, winH); }

/**
 * Construit les boutons dans `root`.
 * @param {Document} doc
 * @param {HTMLElement} root Conteneur (#controls).
 */
export function createTouchControls(doc, root) {
  const mk = (cls, kind, attr) => {
    const b = doc.createElement("button");
    b.className = cls;
    b.setAttribute("aria-label", attr);
    const c = doc.createElement("canvas"); c.className = "ico"; b.appendChild(c);
    return { b, c, kind };
  };
  const div = (cls) => { const d = doc.createElement("div"); d.className = cls; return d; };
  const left = div("pad pad-left"), jumpPad = div("pad pad-jump"), diePad = div("pad pad-die hidden"), recPad = div("pad pad-rec hidden");
  const defs = { left: mk("btn", "left", "Gauche"), right: mk("btn", "right", "Droite"), jump: mk("btn btn-jump", "jump", "Saut"), die: mk("btn btn-die", "power", "Autodestruction"), rec: mk("btn btn-rec", "rec", "Enregistrer une boucle") };
  left.appendChild(defs.left.b); left.appendChild(defs.right.b);
  jumpPad.appendChild(defs.jump.b);
  diePad.appendChild(defs.die.b);
  recPad.appendChild(defs.rec.b);
  root.appendChild(left); root.appendChild(jumpPad); root.appendChild(recPad); root.appendChild(diePad);
  const buttons = { left: defs.left.b, right: defs.right.b, jump: defs.jump.b, die: defs.die.b, rec: defs.rec.b };
  let drawn = "", visible = true, dieWanted = false, dieRing = false, recWanted = false, recStep = -1, iconPx = 0, iconDpr = 1;
  const REC_STEPS = 60;                                      // l'anneau avance par 1/60 : on ne redessine l'icône que s'il a bougé
  /** (Re)dessine l'icône REC : disque, ou carré + anneau rempli de `recStep` / REC_STEPS. */
  const paintRec = () => {
    const d = defs.rec, size = Math.max(8, Math.round(iconPx * 0.62 * iconDpr));
    if (!iconPx) return;
    d.c.width = size; d.c.height = size;
    const g = d.c.getContext && d.c.getContext("2d");
    if (g) { if (g.clearRect) g.clearRect(0, 0, size, size); drawIcon(g, recStep < 0 ? "rec" : "recStop", size, recStep / REC_STEPS); }
  };
  const px = (v) => Math.round(v * 100) / 100 + "px";
  const setRect = (el, r) => { el.style.left = px(r.x); el.style.top = px(r.y); el.style.width = px(r.w); el.style.height = px(r.h); };
  const sizeBtn = (el, s) => { el.style.width = px(s); el.style.height = px(s); };
  const syncDie = () => { diePad.classList.toggle("hidden", !(visible && dieWanted)); recPad.classList.toggle("hidden", !(visible && recWanted)); };

  return {
    buttons,
    root,
    groups: { left, jump: jumpPad, die: diePad, rec: recPad },
    /** Affiche ou masque TOUTES les commandes tactiles (sur ordinateur : masquées, on joue au clavier). */
    setVisible(v) { visible = !!v; left.classList.toggle("hidden", !v); jumpPad.classList.toggle("hidden", !v); syncDie(); },
    /** Le bouton de mort n'apparaît que s'il sert : robot vivant, partie en cours, menu fermé. */
    setDieVisible(v) { dieWanted = !!v; syncDie(); },
    /** Vrai si le bouton de mort est affiché. */
    isDieVisible() { return visible && dieWanted; },
    /** FIL : ANNEAU autour de ⏻ (second cercle, fixe, sans clignotement) tant que le robot contrôlé est suspendu : seule action utile. */
    setDieRing(v) { dieRing = !!v; defs.die.b.classList.toggle("ring", dieRing); },
    /** Vrai si l'anneau de ⏻ est affiché. */
    isDieRing() { return dieRing; },
    /** BOUCLES : le bouton REC n'apparaît que dans un niveau à `loops`, avec un robot contrôlé, menu fermé. */
    setRecVisible(v) { recWanted = !!v; syncDie(); },
    /** Vrai si le bouton REC est affiché. */
    isRecVisible() { return visible && recWanted; },
    /**
     * État de REC : null = pas d'enregistrement (disque), sinon part écoulée de la durée maximale (carré + anneau qui se remplit).
     * @param {number|null} progress
     */
    setRecProgress(progress) {
      const step = progress === null || progress === undefined ? -1 : Math.max(0, Math.min(REC_STEPS, Math.floor(progress * REC_STEPS)));
      if (step === recStep) return;
      recStep = step; paintRec();
    },
    /** Étape affichée de l'anneau (-1 : disque) : pour les tests. */
    recStep() { return recStep; },
    /**
     * Place les groupes et dimensionne les boutons d'après la mise en page calculée (computeScreenLayout).
     * @param {{btn:number, groups:{left:Object,jump:Object,die:Object}}} lay
     */
    place(lay) {
      if (!lay || !lay.groups) return;
      setRect(left, lay.groups.left); setRect(jumpPad, lay.groups.jump); setRect(diePad, lay.groups.die);
      if (lay.groups.rec) setRect(recPad, lay.groups.rec);                               // REC : la place réservée entre ▲ et ⏻
      for (const k of ["left", "right", "jump", "die", "rec"]) sizeBtn(buttons[k], lay.btn);   // ⏻ et REC ont la taille de ▲
      const st = root.style, set = (k, v) => { if (st.setProperty) st.setProperty(k, v); else st[k] = v; };
      set("--btn", lay.btn + "px"); set("--pad", CONTROL_GEOM.pad + "px"); set("--gap", CONTROL_GEOM.gap + "px");
    },
    /** (Re)dessine les icônes pour des boutons de `px` px CSS sur un écran de densité `dpr` (seulement si la taille change). */
    paintIcons(px, dpr) {
      const key = px + ":" + dpr;
      if (key === drawn) return;
      drawn = key; iconPx = px; iconDpr = dpr;
      for (const d of Object.values(defs)) {
        if (d === defs.rec) { paintRec(); continue; }
        const size = Math.max(8, Math.round(px * 0.62 * dpr));
        d.c.width = size; d.c.height = size;
        const g = d.c.getContext && d.c.getContext("2d");
        if (g) { if (g.clearRect) g.clearRect(0, 0, size, size); drawIcon(g, d.kind, size); }
      }
    },
  };
}
