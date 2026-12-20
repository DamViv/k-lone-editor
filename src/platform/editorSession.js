// SESSION D'ÉDITION : tout ce qui relie l'éditeur de niveaux à l'application (document en cours, panneaux, fichiers, rendu).
// L'application l'active (open) et lui confie les gestes ; la logique d'édition elle-même est dans src/editor/ (pure, testée).
//
// Le niveau est dessiné par le VRAI moteur de rendu du jeu (donc exactement comme il sera joué) ; l'éditeur ne fait que
// poser par-dessus sa grille, sa sélection et ses barres (voir src/editor/draw.js).

import { createGame } from "../core/game.js";
import { createEditorModel, validateDoc, newLevelDoc } from "../editor/model.js";
import { createEditorController } from "../editor/controller.js";
import { createEditorPainter } from "../editor/draw.js";
import { createEditorPointer } from "../editor/pointer.js";
import { editorLayout, bodyName } from "../editor/ui.js";
import { exportLevelText, parseLevelText, newCustomId, isValidated } from "./custom.js";
import { copyToClipboard } from "./textModal.js";

/**
 * @param {{
 *   renderer:Object, canvas:any, win:any, toScreen:(cx:number,cy:number)=>{x:number,y:number},
 *   custom:Object, modal:Object, existingIds:()=>string[],
 *   onTest:(doc:Object, level:Object)=>void, onSaved:(doc:Object)=>void, onDeleted:(id:string)=>void, onExit:()=>void
 * }} d
 */
export function createEditorSession(d) {
  const painter = createEditorPainter();
  let model = null, ctl = null;
  let open = false, panel = null;
  let editLevel = null, editState = null, lastVersion = -1, savedVersion = 0;
  let errors = [], warnings = [], validated = false;
  let lastNow = 0;

  const toast = (m, s) => painter.toast(m, s);
  const dirty = () => !!model && model.version !== savedVersion;
  const validatedNow = () => validated;

  function layoutState() {
    const sel = ctl.selection;
    return {
      panel, canUndo: model.canUndo(), canRedo: model.canRedo(), hasSelection: !!sel, canDelete: !!sel && sel.kind !== "entry" && sel.kind !== "exit",
      tool: ctl.tool, props: sel ? model.propertyButtons(sel) : [], validated: validatedNow(), doc: model.doc, info: infoLines(), linking: ctl.linking, requiring: ctl.requiring,
    };
  }
  function infoLines() {
    const out = [];
    for (const e of errors) out.push("ERREUR : " + e);
    for (const w of warnings) out.push("Attention : " + w);
    if (!errors.length && !warnings.length) out.push("Aucun problème détecté.");
    out.push(validatedNow() ? "Le niveau a été fini : sa solution est enregistrée." : "Pour le valider : touchez TESTER, puis finissez le niveau.");
    return out;
  }

  /** Reconstruit ce que le rendu affiche quand le document a changé (le niveau est rechargé comme le jeu le ferait). */
  function rebuild() {
    const v = validateDoc(model.doc);
    errors = v.errors; warnings = v.warnings;
    if (v.level) {
      editLevel = v.level;
      editState = createGame(editLevel, []);
      for (const c of editState.checkpoints) c.reached = true;           // toutes les imprimantes s'affichent "prêtes" (pas verrouillées)
    }
    validated = isValidated(model.doc);
  }

  const pointer = createEditorPointer(d.canvas, {
    active: () => open && !d.modal.isOpen(),
    toScreen: d.toScreen,
    layout: () => editorLayout(layoutState()),
    view: { toWorld: (x, y) => d.renderer.view.toWorld(x, y), pan: (dx, dy) => d.renderer.view.pan(dx, dy), pinch: (f, x, y) => d.renderer.view.pinch(f, x, y), zoom: () => d.renderer.getCamera().zoom },
    get ctl() { return ctl; },
    onUi: (id) => onUi(id),
  });

  // ------------------------------------------------------------------ OUVERTURE / FERMETURE ------------------------------------------------------------------
  function openDoc(doc) {
    model = createEditorModel(doc);
    ctl = createEditorController(model, { toast });
    panel = null; open = true; lastVersion = -1; savedVersion = model.version;
    rebuild(); lastVersion = model.version;
    attach(true);
  }
  /** Accroche l'éditeur au moteur de rendu : interface du jeu masquée, surcouches, caméra libre et verrouillée. */
  function attach(resetView) {
    open = true;
    d.renderer.setHudVisible(false);
    d.renderer.setShowHidden(true);                                           // l'auteur voit ses éléments cachés (translucides)
    d.renderer.setOverlays({ world: (ctx, cam) => painter.world(ctx, cam), screen: (ctx) => painter.screen(ctx) });
    d.renderer.view.lock(true);
    d.renderer.view.setLimits({ minZoom: 0.6, maxZoom: 4, pad: { l: 80, t: 90, r: 80, b: 110 } });
    if (resetView) d.renderer.view.reset(1, 0, 0);
    d.renderer.setMenu(null);
    pointer.reset();
  }
  /** Décroche l'éditeur du moteur de rendu (le jeu reprend la main) sans toucher au document. */
  function detach() {
    open = false; panel = null;
    d.renderer.setOverlays(null);
    d.renderer.setShowHidden(false);                                          // en jeu (et en test) ils sont VRAIMENT cachés
    d.renderer.setHudVisible(true);
    d.renderer.view.lock(false);
    pointer.reset();
  }
  const close = detach;

  // ------------------------------------------------------------------ BOUTONS ------------------------------------------------------------------
  function onUi(id) {
    if (id.startsWith("tool:")) { ctl.setTool(id.slice(5)); return; }
    if (id.startsWith("prop:")) { ctl.pressProperty(id.slice(5)); return; }
    if (id.startsWith("set:")) { settings(id); return; }
    switch (id) {
      case "undo": ctl.undo(); break;
      case "redo": ctl.redo(); break;
      case "delete": ctl.deleteSelection(); break;
      case "file": panel = "file"; break;
      case "settings": panel = "settings"; break;
      case "info": panel = "info"; break;
      case "panel:close": panel = null; break;
      case "panel:inside": break;
      case "test": startTest(); break;
      case "file:save": panel = null; save(); break;
      case "file:rename": panel = null; rename(); break;
      case "file:copy": panel = null; copy(); break;
      case "file:paste": panel = null; paste(); break;
      case "file:new": panel = null; newLevel(); break;
      case "file:delete": panel = null; remove(); break;
      case "file:quit": panel = null; quit(); break;
      default: break;
    }
  }
  function settings(id) {
    const [, what, arg] = id.split(":");
    if (what === "body") {
      const cur = model.doc.roster, has = cur.includes(arg);
      if (has && cur.length === 1) { toast("Il faut au moins un corps."); return; }
      model.setRoster(has ? cur.filter((k) => k !== arg) : [...cur, arg], model.doc.startChassis);
    } else if (what === "start") {
      const r = model.doc.roster; model.setStartChassis(r[(r.indexOf(model.doc.startChassis) + 1) % r.length]);
    } else if (what === "carc") model.setMaxCarcasses(model.doc.maxCarcasses + (arg === "+1" ? 1 : -1));
    else if (what === "diff") model.setDifficulty(model.doc.difficulty + (arg === "+1" ? 1 : -1));
  }

  // ------------------------------------------------------------------ FICHIER ------------------------------------------------------------------
  function save() {
    const v = validateDoc(model.doc);
    if (!v.level || v.errors.length) { toast("Impossible de sauvegarder : " + (v.errors[0] || "niveau invalide"), 4); panel = "info"; return false; }      // un niveau que le jeu ne sait pas charger serait perdu
    d.custom.put(model.doc);
    savedVersion = model.version;
    d.onSaved(model.doc);
    toast("Niveau « " + model.doc.name + " » sauvegardé.");
    return true;
  }
  async function rename() {
    const v = await d.modal.ask({ title: "Nom du niveau", value: model.doc.name, okLabel: "Valider" });
    if (v !== null && v.trim()) { model.setName(v); toast("Renommé."); }
  }
  async function copy() {
    const text = exportLevelText(model.doc);
    if (await copyToClipboard(d.win, text)) { toast("Niveau copié : collez-le où vous voulez."); return; }
    await d.modal.ask({ title: "Copiez ce texte", message: "Sélectionnez tout le texte ci-dessous et copiez-le (appui long → Copier).", value: text, multiline: true, readOnly: true, cancelLabel: null, okLabel: "Fermer" });
  }
  async function confirmLoseChanges(what) {
    if (!dirty()) return true;
    return (await d.modal.ask({ title: what, message: "Les modifications non sauvegardées seront perdues.", okLabel: "Continuer", cancelLabel: "Rester" })) !== null;
  }
  async function paste() {
    const text = await d.modal.ask({ title: "Coller un niveau", message: "Collez ici le texte d'un niveau (appui long → Coller).", value: "", multiline: true, okLabel: "Importer" });
    if (text === null) return;
    const r = parseLevelText(text, d.existingIds());
    if (!r.ok) { toast(r.error, 4); panel = null; return; }
    if (!(await confirmLoseChanges("Remplacer le niveau en cours ?"))) return;
    openDoc(r.doc);
    toast(r.validated ? "Niveau importé (validé)." : "Niveau importé : à tester pour le valider.", 3);
  }
  async function newLevel() {
    if (!(await confirmLoseChanges("Créer un nouveau niveau ?"))) return;
    openDoc(newLevelDoc(newCustomId(d.existingIds()), "Mon niveau"));
  }
  async function remove() {
    if (!d.custom.has(model.doc.id)) { toast("Ce niveau n'est pas sauvegardé : rien à supprimer."); return; }
    const ok = await d.modal.ask({ title: "Supprimer « " + model.doc.name + " » ?", message: "Cette action est définitive.", okLabel: "Supprimer", cancelLabel: "Garder" });
    if (ok === null) return;
    const id = model.doc.id;
    d.custom.remove(id); d.onDeleted(id); close(); d.onExit();
  }
  async function quit() {
    if (dirty()) {
      const saveFirst = await d.modal.ask({ title: "Sauvegarder avant de quitter ?", message: "Le niveau a été modifié.", okLabel: "Sauvegarder", cancelLabel: "Non" });
      if (saveFirst !== null) save();
      else if ((await d.modal.ask({ title: "Abandonner les modifications ?", message: "Elles seront perdues.", okLabel: "Abandonner", cancelLabel: "Retour" })) === null) return;
    }
    close(); d.onExit();
  }

  // ------------------------------------------------------------------ TEST EN JOUANT ------------------------------------------------------------------
  function startTest() {
    const v = validateDoc(model.doc);
    if (!v.level || v.errors.length) { toast(v.errors[0] || "Ce niveau ne peut pas être joué.", 4); panel = "info"; return; }
    d.onTest(model.doc, v.level);
  }

  const api = {
    painter,
    get open() { return open; },
    get model() { return model; },
    get controller() { return ctl; },
    get panel() { return panel; },
    get dirty() { return dirty(); },
    get validated() { return validatedNow(); },
    openDoc, close, onUi, save, startTest, toast,
    /** Pendant un test : le jeu reprend le rendu ; le document est conservé. */
    suspend: detach,
    /** Retour du test : on retrouve l'éditeur tel qu'on l'a laissé (même vue). */
    resume() { attach(false); },
    layout: () => editorLayout(layoutState()),
    /** Le test est gagné : on enregistre la solution jouée (déjà vérifiée par le rejeu) et on revient à l'éditeur. */
    applyTestResult(runs, deaths, ticks) {
      model.applyValidation(runs, deaths, ticks);
      rebuild(); lastVersion = model.version;
      toast(`Niveau validé : ${deaths} mort${deaths > 1 ? "s" : ""}, ${(ticks / 60).toFixed(1)} s.`, 3.5);
    },
    /** Dessine l'éditeur (appelé par la boucle de rendu). */
    render(nowMs) {
      const dt = lastNow ? Math.max(0, Math.min((nowMs - lastNow) / 1000, 0.1)) : 0; lastNow = nowMs;
      painter.tick(dt);
      if (model.version !== lastVersion) { rebuild(); lastVersion = model.version; }
      painter.setView({ model, ctl, layout: editorLayout(layoutState()), validated: validatedNow(), now: nowMs });
      d.renderer.draw(editState, editLevel, nowMs);
    },
    /** Touches (ordinateur) : renvoie true si la touche a été utilisée. */
    onKey(e) {
      if (!open) return false;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.code === "KeyZ")) { if (e.shiftKey) ctl.redo(); else ctl.undo(); return true; }
      if (mod && e.code === "KeyY") { ctl.redo(); return true; }
      if (e.code === "Delete" || e.code === "Backspace") { ctl.deleteSelection(); return true; }
      if (e.code === "Escape") { if (panel) panel = null; else if (ctl.linking) ctl.pressProperty("link"); else if (ctl.requiring) ctl.pressProperty("require"); else if (ctl.selection) ctl.select(null); else if (ctl.tool !== "select") ctl.setTool("select"); else return false; return true; }
      return false;
    },
  };
  return api;
}
