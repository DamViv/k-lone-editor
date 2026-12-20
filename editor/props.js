// ÉDITEUR PC : panneau des PROPRIÉTÉS (à droite). Sélection = ses propriétés ; rien de sélectionné = réglages du niveau.
// Construit en DOM à chaque changement (peu d'éléments). Les choix à plusieurs valeurs sont des groupes de boutons dont le
// bouton choisi porte « ✔ » et aria-pressed : jamais la couleur seule.

import { isEditable, isResizable, rectOf, linkBadges, LINK_MODE_LABELS, LEVEL_FIELDS_LOCKED, elementsOf } from "../src/editor/core/edit.js";
import { WORLD_H } from "../src/editor/core/doc.js";

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "on") for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn); else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v); }
  for (const k of kids) if (k !== null && k !== undefined) e.append(k);
  return e;
};

/**
 * @param {HTMLElement} root
 * @param {{act:(op:string, ...args:any[])=>void}} api actions transmises à main.js
 */
export function createProps(root, api) {
  /** Groupe de boutons à choix unique. */
  function choice(title, options, current, onPick) {
    const g = el("div", { class: "choice", role: "group", "aria-label": title });
    for (const [value, text] of options) {
      const on = value === current;
      g.append(el("button", { type: "button", "aria-pressed": on ? "true" : "false", class: on ? "on" : "", on: { click: () => { if (!on) onPick(value); } } }, (on ? "✔ " : "") + text));
    }
    return el("div", { class: "field" }, el("div", { class: "flabel" }, title), g);
  }
  /** Champ numérique (px) : appliqué à Entrée ou en quittant le champ. */
  function num(title, value, onSet) {
    const input = el("input", { type: "number", step: "any", value: String(value), "aria-label": title });
    const commit = () => { const v = Number(input.value); if (Number.isFinite(v) && v !== value) onSet(v); else input.value = String(value); };
    input.addEventListener("change", commit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
    return el("label", { class: "num" }, el("span", {}, title), input);
  }

  function geometry(doc, sel) {
    const r = rectOf(doc, sel);
    if (!r) return null;
    const box = el("div", { class: "grid4" });
    box.append(num("x", r.x, (v) => api.act("move", sel, v, r.y)), num("y", r.y, (v) => api.act("move", sel, r.x, v)));
    if (isResizable(doc, sel)) box.append(num("largeur", r.w, (v) => api.act("resize", sel, { ...r, w: v })), num("hauteur", r.h, (v) => api.act("resize", sel, { ...r, h: v })));
    else box.append(el("p", { class: "dim small" }, `taille fixe ${r.w} × ${r.h}`));
    return box;
  }

  function linksOfPlate(doc, p) {
    return Array.isArray(p.links) ? p.links : (p.trapIds || (p.trap ? [p.trap] : [])).map((id) => ({ id, mode: "HOLD" }));
  }

  function render(state) {
    const { doc, selection: sel, status } = state;
    root.replaceChildren();
    if (!sel) return levelSettings(doc, status, state);
    const e = elementsOf(doc).find((x) => x.ref.kind === sel.kind && x.ref.id === sel.id && x.ref.i === sel.i && x.ref.family === sel.family);
    if (!e) return levelSettings(doc, status, state);
    root.append(el("h2", {}, e.label));
    if (!isEditable(doc, sel)) {
      root.append(el("p", { class: "locked" }, "⊘ Non modifiable pour l'instant : conservé tel quel à l'enregistrement."));
      const src = sel.kind === "other" ? doc[sel.family][sel.i] : sel.kind === "trap" ? doc.traps.find((t) => t.id === sel.id) : doc.plates.find((p) => p.id === sel.id);
      root.append(el("pre", { class: "json" }, JSON.stringify(src, null, 2)));
      return;
    }
    root.append(geometry(doc, sel));
    const badges = linkBadges(doc);
    if (sel.kind === "trap") {
      const t = doc.traps.find((x) => x.id === sel.id), p = t.params || {};
      if (t.type === "SPIKES") root.append(choice("Pointes", [["UP", "au sol (vers le haut)"], ["DOWN", "au plafond (vers le bas)"]], p.facing === "DOWN" ? "DOWN" : "UP", (v) => api.act("prop", sel, "facing", v)));
      if (t.type === "DOOR") {
        const orient = p.orient === "H" ? "H" : "V";
        root.append(choice("Forme", [["V", "porte verticale"], ["H", "trappe horizontale"]], orient, (v) => api.act("prop", sel, "orient", v)));
        if (orient === "V") root.append(choice("Le panneau part", [["TOP", "du plafond"], ["BOTTOM", "du sol"]], p.closeFrom === "BOTTOM" ? "BOTTOM" : "TOP", (v) => api.act("prop", sel, "closeFrom", v)));
        else root.append(choice("Caisson de la trappe", [["LEFT", "à gauche"], ["RIGHT", "à droite"]], p.side === "RIGHT" ? "RIGHT" : "LEFT", (v) => api.act("prop", sel, "side", v)));
        root.append(choice("Au départ", [[false, "fermée"], [true, "ouverte"]], p.startOn === true, (v) => api.act("prop", sel, "startOn", v)));
      }
      const plates = (doc.plates || []).filter((pl) => linksOfPlate(doc, pl).some((l) => l.id === t.id));
      const box = el("div", { class: "field" }, el("div", { class: "flabel" }, badges.traps[t.id] ? `Commandé par (badge ${badges.traps[t.id]})` : "Commandé par"));
      if (!plates.length) box.append(el("p", { class: "dim small" }, "Aucun bouton. Outil LIEN : cliquez un bouton puis ce piège."));
      for (const pl of plates) box.append(el("p", { class: "small" }, `${pl.id}`));
      root.append(box);
    }
    if (sel.kind === "plate") {
      const pl = doc.plates.find((x) => x.id === sel.id);
      root.append(choice("Bouton", [["UP", "au sol"], ["DOWN", "au plafond"]], pl.facing === "DOWN" ? "DOWN" : "UP", (v) => api.act("prop", sel, "facing", v)));
      const box = el("div", { class: "field" }, el("div", { class: "flabel" }, "Liens"));
      const links = linksOfPlate(doc, pl);
      if (!links.length) box.append(el("p", { class: "dim small" }, "Aucun lien. Outil LIEN : cliquez ce bouton puis une porte."));
      for (const l of links) {
        const sel2 = el("select", { "aria-label": `mode du lien vers ${l.id}`, on: { change: (ev) => api.act("linkMode", pl.id, l.id, ev.target.value) } });
        for (const [m, t] of Object.entries(LINK_MODE_LABELS)) sel2.append(el("option", { value: m, selected: (l.mode || "HOLD") === m }, t));
        box.append(el("div", { class: "linkrow" }, el("span", { class: "badge" }, badges.traps[l.id] || "?"), el("span", { class: "grow" }, l.id), sel2, el("button", { type: "button", on: { click: () => api.act("unlink", pl.id, l.id) } }, "Retirer")));
      }
      root.append(box);
    }
    if (sel.kind === "exit") root.append(choice("Sortie", [["UP", "au sol"], ["DOWN", "au plafond"]], doc.exit.facing === "DOWN" ? "DOWN" : "UP", (v) => api.act("prop", sel, "facing", v)));
    root.append(el("div", { class: "row" },
      el("button", { type: "button", on: { click: () => api.act("duplicate") }, disabled: sel.kind === "entry" || sel.kind === "exit" }, "Dupliquer (Ctrl+D)"),
      el("button", { type: "button", on: { click: () => api.act("delete") } }, "Supprimer (Suppr)")));
  }

  function levelSettings(doc, status, state) {
    root.append(el("h2", {}, "Réglages du niveau"));
    const name = el("input", { type: "text", value: doc.name || "", maxlength: "40", "aria-label": "Nom du niveau" });
    name.addEventListener("change", () => api.act("name", name.value));
    root.append(el("label", { class: "field" }, el("div", { class: "flabel" }, "Nom"), name));
    root.append(el("p", { class: "small" }, `Identifiant : ${doc.id || "(aucun)"}`));
    root.append(el("p", { class: "small" }, `Taille : ${doc.width} × ${WORLD_H} px. Hauteur : 720 px seulement (limite du moteur). Largeur variable : étape 4a.`));
    const sol = Array.isArray(doc.declaredSolution) ? doc.declaredSolution.reduce((s, r) => s + (Array.isArray(r) ? r[1] : 0), 0) : 0;
    root.append(el("div", { class: "field" }, el("div", { class: "flabel" }, "Solution"),
      el("p", { class: "small" }, sol ? `déclarée : ${sol} ticks (${(sol / 60).toFixed(1)} s)` : "aucune : testez (T), finissez le niveau, puis « Déclarer comme solution »."),
      el("div", { class: "row" },
        el("button", { type: "button", on: { click: () => api.act("test") } }, "Tester (T)"),
        el("button", { type: "button", disabled: !sol || status.state === "invalide", on: { click: () => api.act("replay") } }, "Rejouer la solution"))));
    const locked = Object.keys(LEVEL_FIELDS_LOCKED).filter((k) => doc[k] !== undefined && !(Array.isArray(doc[k]) && doc[k].length === 0));
    const others = elementsOf(doc).filter((e) => !e.editable).length;
    if (locked.length || others) {
      const box = el("div", { class: "field" }, el("div", { class: "flabel" }, "⊘ Non modifiable pour l'instant (conservé tel quel)"));
      if (locked.length) box.append(el("p", { class: "small" }, "Réglages : " + locked.map((k) => LEVEL_FIELDS_LOCKED[k]).join(", ") + "."));
      if (others) box.append(el("p", { class: "small" }, `${others} élément${others > 1 ? "s" : ""} dessiné${others > 1 ? "s" : ""} en pointillés.`));
      root.append(box);
    }
    root.append(el("p", { class: "dim small" }, state.hint));
  }

  return { render };
}
