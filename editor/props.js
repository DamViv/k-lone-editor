// ÉDITEUR PC : panneau des PROPRIÉTÉS (à droite). Sélection = ses propriétés ; rien de sélectionné = réglages du niveau.
// Construit en DOM à chaque changement (peu d'éléments). Les choix à plusieurs valeurs sont des groupes de boutons dont le
// bouton choisi porte « ✔ » et aria-pressed : jamais la couleur seule.

import { isEditable, isResizable, rectOf, linkBadges, LINK_MODE_LABELS, LEVEL_FIELDS_LOCKED, elementsOf } from "../src/editor/core/edit.js";
import { WORLD_H } from "../src/editor/core/doc.js";
import { toolState, valueState } from "../src/editor/core/rules.js";
import { CHASSIS_IDS } from "../src/editor/core/options.js";
import { startMode, levelGravity, hasManyRobots, rosterOf, stationBodyState, rosterBodyState, startChassisState, CHASSIS_LABELS, TEAM_MAX } from "../src/editor/core/robots.js";

const OK = { ok: true, reasons: [] };
const nameOf = (c) => CHASSIS_LABELS[c] || c;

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
  /** Bouton d'un groupe : grisé avec sa raison écrite (jamais la couleur seule) si `st` n'est pas ok. */
  function optButton(on, text, st, onClick, label) {
    const why = st && !st.ok ? st.reasons.join(" ") : "";
    return el("button", { type: "button", "aria-pressed": on ? "true" : "false", "aria-label": label, class: on ? "on" : "", disabled: !!why && !on, title: why || undefined, on: { click: () => { if (!why) onClick(); } } },
      (on ? "✔ " : "") + text, why && !on ? el("span", { class: "why" }, "⊘ " + why) : null);
  }
  /** Groupe à choix unique ; `stateOf(value)` (facultatif) grise les choix impossibles avec leur raison. */
  function choice(title, options, current, onPick, stateOf) {
    const g = el("div", { class: "choice", role: "group", "aria-label": title });
    for (const [value, text] of options) {
      const on = value === current;
      g.append(optButton(on, text, on || !stateOf ? OK : stateOf(value), () => { if (!on) onPick(value); }));
    }
    return el("div", { class: "field" }, el("div", { class: "flabel" }, title), g);
  }
  /** Cases à choix multiple : `isOn(v)`, `stateOf(v, on)` (état pour AJOUTER si absent, RETIRER si présent), `onToggle(v, on)`. */
  function toggles(title, values, isOn, stateOf, onToggle) {
    const g = el("div", { class: "choice", role: "group", "aria-label": title });
    for (const v of values) {
      const on = isOn(v), st = stateOf(v, !on);
      const why = !st.ok ? st.reasons.join(" ") : "";
      g.append(el("button", { type: "button", "aria-pressed": on ? "true" : "false", disabled: !!why, title: why || undefined, on: { click: () => { if (!why) onToggle(v, !on); } } },
        (on ? "✔ " : "") + nameOf(v), why ? el("span", { class: "why" }, "⊘ " + why) : null));
    }
    return el("div", { class: "field" }, el("div", { class: "flabel" }, title), g);
  }
  /** Champ entier : appliqué à Entrée ou en quittant le champ ; vide = null si `emptyOk`. */
  function int(title, value, onSet, o = {}) {
    const input = el("input", { type: "number", step: "1", min: o.min, max: o.max, value: value === null || value === undefined ? "" : String(value), placeholder: o.placeholder, "aria-label": title });
    const commit = () => {
      if (input.value.trim() === "" && o.emptyOk) { if (value !== null && value !== undefined) onSet(null); return; }
      const v = Number(input.value);
      if (Number.isInteger(v) && v !== value) onSet(v); else input.value = value === null || value === undefined ? "" : String(value);
    };
    input.addEventListener("change", commit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
    return el("label", { class: "num" }, el("span", {}, title), input);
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
    if (sel.kind === "entry") startField(doc);
    if (sel.kind === "station") stationPanel(doc, doc.stations.find((x) => x.id === sel.id));
    if (sel.kind === "squad") {
      const b = doc.squad[sel.i];
      root.append(choice("Corps du robot en veille", CHASSIS_IDS.map((c) => [c, nameOf(c)]), b.chassis, (v) => api.act("squadChassis", sel.i, v)));
      root.append(el("p", { class: "dim small" }, "Il attend sans bouger ; SWAP (E) ou la sélection directe le prend en main."));
    }
    if (sel.kind === "checkpoint") root.append(el("p", { class: "dim small" }, "Le robot est réimprimé au pied de la zone. Une station peut être verrouillée par ce point (panneau de la station)."));
    if (sel.kind === "exit") root.append(choice("Sortie", [["UP", "au sol"], ["DOWN", "au plafond"]], doc.exit.facing === "DOWN" ? "DOWN" : "UP", (v) => api.act("prop", sel, "facing", v)));
    root.append(el("div", { class: "row" },
      el("button", { type: "button", on: { click: () => api.act("duplicate") }, disabled: ["entry", "exit", "station", "squad", "checkpoint"].includes(sel.kind) }, "Dupliquer (Ctrl+D)"),
      el("button", { type: "button", on: { click: () => api.act("delete") } }, "Supprimer (Suppr)")));
  }

  function stationPanel(doc, st) {
    root.append(toggles("Corps proposés (1 à 4)", CHASSIS_IDS, (c) => st.bodies.includes(c), (c, on) => stationBodyState(doc, st.id, c, on), (c, on) => api.act("stationBody", st.id, c, on)));
    root.append(choice("Robot pré-imprimé (au moins une station en a un)", [[null, "aucun"], ...st.bodies.map((c) => [c, nameOf(c)])], st.pre === undefined ? null : st.pre,
      (v) => api.act("stationPre", st.id, v), (v) => valueState(doc, "station.pre", v, { station: st })));
    const cps = (doc.checkpoints || []).map((c) => c.id);
    root.append(choice("Verrou : s'ouvre au point de contrôle", [[null, "aucun"], ...cps.map((id) => [id, id])], st.unlock === undefined ? null : st.unlock,
      (v) => api.act("stationUnlock", st.id, v), (v) => valueState(doc, "station.unlock", v, { station: st })));
    if (!cps.length) root.append(el("p", { class: "dim small" }, "Aucun point de contrôle : posez-en un (outil ⚑) pour verrouiller cette station."));
  }

  /** Corps de départ : tous les corps ; un corps non proposé est ajouté aux corps proposés. Grisé avec une équipe (raison). */
  function startField(doc) {
    root.append(choice("Corps de départ", [[null, "le premier proposé"], ...CHASSIS_IDS.map((c) => [c, nameOf(c)])], doc.startChassis === undefined ? null : doc.startChassis,
      (v) => api.act("startChassis", v), (v) => startChassisState(doc, v)));
    if (doc.team) root.append(el("p", { class: "dim small" }, "Avec une équipe finie, le premier robot est le premier de l'équipe (réglages du niveau)."));
  }

  /** Gravité des imprimantes : flèche + mot, rappel des commandes échangées. */
  function gravityField(doc) {
    const g = levelGravity(doc), many = hasManyRobots(doc);
    root.append(choice(many ? "Gravité (un seul sens pour tout le niveau : plusieurs robots)" : "Gravité des imprimantes", [[1, "↓ normale"], [-1, "↑ inversée"]], g === "MIXED" ? null : g, (v) => api.act("gravity", v)));
    if (g === "MIXED") root.append(el("p", { class: "small" }, "△ Sens différents selon l'imprimante (permis avec un seul robot) : un choix ci-dessus les aligne toutes."));
    root.append(el("p", { class: "dim small" }, "En gravité inversée, ◀ et ▶ sont échangés (le jeu échange les commandes quand le robot est à l'envers)."));
  }

  function robotsSettings(doc) {
    const mode = startMode(doc);
    root.append(el("h3", {}, "Robots et départ"));
    root.append(choice("Mode de départ", [["SINGLE", "départ unique"], ["STATIONS", "stations"]], mode, (v) => api.act("startMode", v)));
    gravityField(doc);
    root.append(int("Carcasses au plus (1 à 12)", doc.maxCarcasses === undefined ? null : doc.maxCarcasses, (v) => api.act("maxCarcasses", v), { min: 1, max: 12, placeholder: "défaut" }));
    if (mode === "STATIONS") {
      const b = doc.budget || {}, printed = [...new Set((doc.stations || []).flatMap((s) => s.bodies || []))];
      root.append(int("Réserve d'impressions (0 à 99)", b.total === undefined ? null : b.total, (v) => api.act("budgetTotal", v), { min: 0, max: 99 }));
      const box = el("div", { class: "field" }, el("div", { class: "flabel" }, "Plafond par corps (vide : aucun)"));
      for (const c of printed) box.append(int(nameOf(c), b.per && b.per[c] !== undefined ? b.per[c] : null, (v) => api.act("budgetPer", c, v), { min: 0, max: 99, emptyOk: true, placeholder: "—" }));
      root.append(box);
      root.append(el("p", { class: "dim small" }, `${(doc.stations || []).length} station(s) sur 4. Outil ⌂ pour en poser ; clic sur une station pour ses corps et son verrou.`));
      return;
    }
    root.append(toggles("Corps proposés", CHASSIS_IDS, (c) => rosterOf(doc).includes(c), (c, on) => rosterBodyState(doc, c, on), (c, on) => api.act("rosterBody", c, on)));
    const r = rosterOf(doc);
    startField(doc);
    const t = doc.team;
    if (!t) {
      const st = toolState(doc, "team");
      root.append(el("div", { class: "field" }, el("div", { class: "flabel" }, "Équipe finie : absente (vies illimitées)"), optButton(false, "Ajouter une équipe finie", st, () => api.act("team", { mode: "FREE", bodies: [r[0]] }))));
    } else {
      root.append(choice("Équipe finie : ordre", [["ORDERED", "ordre imposé"], ["FREE", "au choix"]], t.mode, (v) => api.act("team", { ...t, mode: v })));
      const box = el("div", { class: "field" }, el("div", { class: "flabel" }, `Équipe : ${t.bodies.length} robot(s) sur ${TEAM_MAX}`));
      t.bodies.forEach((c, k) => box.append(el("div", { class: "linkrow" }, el("span", { class: "grow" }, `${k + 1}. ${nameOf(c)}`),
        optButton(false, "Retirer", t.bodies.length > 1 ? OK : { ok: false, reasons: ["Au moins un robot."] }, () => api.act("team", { ...t, bodies: t.bodies.filter((_, j) => j !== k) })))));
      const add = el("div", { class: "choice", role: "group", "aria-label": "Ajouter à l'équipe" });
      for (const c of CHASSIS_IDS) {
        const st = t.bodies.length >= TEAM_MAX ? { ok: false, reasons: [`${TEAM_MAX} robots au plus.`] } : valueState(doc, "team.body", c);
        add.append(optButton(false, "+ " + nameOf(c), st, () => api.act("team", { ...t, bodies: [...t.bodies, c] })));
      }
      box.append(add);
      box.append(optButton(false, "Retirer l'équipe", OK, () => api.act("team", null)));
      root.append(box);
    }
    const sq = (doc.squad || []).length, sqs = toolState(doc, "squad");
    root.append(el("p", { class: "dim small" }, `Robots en veille : ${sq} sur 7. ${sqs.ok ? "Outil ☻ pour en poser." : "⊘ " + sqs.reasons.join(" ")}`));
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
    robotsSettings(doc);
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
