// (Commun aux éditeurs PC et téléphone.) ÉDITEUR PC : panneau des PROPRIÉTÉS (à droite). Sélection = ses propriétés ; rien de sélectionné = réglages du niveau.
// Construit en DOM à chaque changement (peu d'éléments). Les choix à plusieurs valeurs sont des groupes de boutons dont le
// bouton choisi porte « ✔ » et aria-pressed : jamais la couleur seule.

import { isEditable, isResizable, rectOf, linkBadges, LINK_MODE_LABELS, LEVEL_FIELDS_LOCKED, elementsOf, selectableOf } from "./core/edit.js";
import { WORLD_H } from "./core/doc.js";
import { toolState, valueState } from "./core/rules.js";
import { CHASSIS_IDS, optionOf } from "./core/options.js";
import { notesOf, MINIMAP_WARN_WIDTH } from "./core/settings.js";
import { DEFAULT_START_ON, HINT_TEXT_MAX } from "../core/loader.js";
import { LOOP_TICKS_DEFAULT, TETHER_MIN_PX, TETHER_MAX_PX } from "../core/constants.js";

/** Mots affichés pour les valeurs énumérées (jamais la couleur seule). */
const WORDS = {
  TOP: "en haut", BOTTOM: "en bas", LEFT: "à gauche", RIGHT: "à droite", UP: "au sol (↑)", DOWN: "au plafond (↓)",
  TOTAL: "total (tout le niveau)", LOCAL: "local (ce robot et ce qu'il porte)", PLATE: "bouton", SWITCH: "interrupteur", DETECTOR: "détecteur",
  CARCASS_FIRST: "carcasses d'abord", PLAYER_FIRST: "joueur d'abord", PLAYER_ONLY: "joueur seulement", CARCASS_ONLY: "carcasses seulement",
  XY: "en tous sens", X: "à l'horizontale", ONCE: "une fois", HELD: "maintenus",
};
/** Options proposées pour chaque type de piège (dans l'ordre d'affichage) ; « commandable » = ceux qu'un bouton commande. */
const TRAP_OPTIONS = {
  SPIKES: ["power.startOn", "power.threshold", "power.tempo", "power.tempoShift"],
  DOOR: ["power.threshold", "power.tempo", "power.tempoShift"],
  CRUMBLE: ["crumble.delayTicks"],
  LASER: ["laser.emitter", "laser.always", "laser.warnTicks", "laser.durationTicks", "power.startOn", "power.threshold", "power.tempo", "power.tempoShift"],
  GRAVITY_FLIP: [],
  PORTAL: ["portal.oneWay", "portal.facing", "power.startOn", "power.threshold", "power.tempo", "power.tempoShift"],
  INVERTER: ["inverter.dir", "inverter.scope", "power.startOn", "power.threshold", "power.tempo", "power.tempoShift"],
};
const CLEANER_OPTIONS = ["cleaner.targetPriority", "cleaner.speed", "cleaner.detectionRadius", "cleaner.cleanDurationTicks", "cleaner.spawnSafeRadius", "cleaner.moveAxis", "cleaner.firesTriggers"];
import { startMode, levelGravity, hasManyRobots, rosterOf, stationBodyState, rosterBodyState, startChassisState, CHASSIS_LABELS, TEAM_MAX } from "./core/robots.js";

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

  /**
   * Champ d'UNE option de la table (options.js) : choix grisés avec leur raison (rules.js), nombre (vide = défaut du jeu).
   * @param {Object} doc @param {Object} ref @param {string} key @param {*} cur valeur écrite (undefined = absente) @param {Object} ctx
   */
  function optField(doc, ref, key, cur, ctx) {
    const row = optionOf(key), v = row.values, set = (x) => api.act("option", ref, key, x);
    const dflt = key === "power.startOn" ? DEFAULT_START_ON[ctx.trap && ctx.trap.type]
      : key === "cleaner.targetPriority" ? (ctx.cleaner && ctx.cleaner.behavior === "WARDEN" ? "CARCASS_FIRST" : "CARCASS_ONLY") : row.def;
    if (v.kind === "enum") return choice(row.label, v.list.map((x) => [x, WORDS[x] || String(x)]), cur === undefined ? dflt : cur, set, (x) => valueState(doc, key, x, ctx));
    if (v.kind === "bool") return choice(row.label, [[false, "non"], [true, "oui"]], cur === undefined ? !!dflt : cur, set);
    if (v.kind === "intOrAll") {
      const box = el("div", { class: "field" }, int(`${row.label} (${v.text} ; vide : ${dflt})`, cur === "ALL" || cur === undefined ? null : cur, (x) => set(x), { min: 1, max: 8, emptyOk: true, placeholder: String(dflt) }));
      box.append(optButton(cur === "ALL", "tous (ALL)", OK, () => set(cur === "ALL" ? null : "ALL")));
      return box;
    }
    const input = el("input", { type: "number", step: "any", value: cur === undefined ? "" : String(cur), placeholder: `${dflt}`, "aria-label": row.label });
    const commit = () => {
      if (input.value.trim() === "") { if (cur !== undefined) set(null); return; }
      const x = Number(input.value);
      if (Number.isFinite(x) && x !== cur) set(x); else input.value = cur === undefined ? "" : String(cur);
    };
    input.addEventListener("change", commit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
    return el("label", { class: "num" }, el("span", {}, `${row.label} (${v.text} ; vide : ${dflt})`), input);
  }
  /** Caché, traversable : communs aux pièges et aux boutons. */
  function hiddenGhost(doc, ref, obj, prefix, ctx) {
    root.append(optField(doc, ref, prefix + ".hidden", obj.hidden, ctx), optField(doc, ref, prefix + ".ghost", obj.ghost, ctx));
  }
  /** Réglages d'un piège selon son type. */
  function trapOptions(doc, sel, t) {
    const p = t.params || {}, ctx = { trap: t };
    if (t.type === "PORTAL") {
      const others = (doc.traps || []).filter((x) => x.type === "PORTAL" && x.id !== t.id).map((x) => [x.id, x.id]);
      root.append(choice("Partenaire (déclaré sur ce portail)", [[null, "aucun (l'autre le déclare)"], ...others], p.pair === undefined ? null : p.pair,
        (v) => api.act("option", sel, "portal.pair", v), (v) => (v === null ? OK : valueState(doc, "portal.pair", v, ctx))));
    }
    if (t.type === "LASER") pulseField(doc, sel, p.pulse);
    for (const k of TRAP_OPTIONS[t.type] || []) root.append(optField(doc, sel, k, p[k.split(".")[1]], ctx));
    if (t.type === "GRAVITY_FLIP") root.append(el("p", { class: "dim small" }, "Retourne la gravité de tout le niveau à chaque appui d'une commande reliée (bouton, interrupteur ou détecteur : outil Relier). Le toucher ne le déclenche pas."));
    if (t.type === "CRUMBLE") {                                        // SOL FRIABLE : toujours visible et solide ; seul le délai se règle
      root.append(el("p", { class: "dim small" }, "S'effondre quand un robot s'y pose : il tremble pendant le délai, puis disparaît. Un déclencheur peut aussi le faire tomber."));
      if (t.hidden || t.ghost) hiddenGhost(doc, sel, t, "trap", ctx);  // (seulement pour retirer un réglage d'un ancien niveau)
    } else hiddenGhost(doc, sel, t, "trap", ctx);
  }
  /** LASER PULSÉ : période, durée allumée, décalage (ticks) ; 0 < allumé < période (règle laser-pulse). */
  function pulseField(doc, sel, pulse) {
    const box = el("div", { class: "field" }, el("div", { class: "flabel" }, "Laser pulsé (ticks, 60 par seconde)"));
    if (!pulse) { box.append(optButton(false, "Rendre pulsé (période 120, allumé 60)", OK, () => api.act("option", sel, "laser.pulse", { period: 120, on: 60 }))); root.append(box); return; }
    const g = el("div", { class: "grid4" }), put = (k) => (v) => api.act("option", sel, "laser.pulse", { ...pulse, [k]: v });
    g.append(num("période", pulse.period, put("period")), num("allumé", pulse.on, put("on")), num("décalage", pulse.offset || 0, put("offset")));
    box.append(g, optButton(false, "Retirer le rythme", OK, () => api.act("option", sel, "laser.pulse", null)));
    root.append(box);
  }
  /** Réglages d'un bouton : type, poids, prérequis, caché, traversable. */
  function plateOptions(doc, sel, pl) {
    const ctx = { plate: pl };
    root.append(optField(doc, sel, "plate.kind", pl.kind, ctx));
    if ((pl.kind || "PLATE") === "PLATE") root.append(optField(doc, sel, "plate.minMass", pl.minMass, ctx));
    const others = (doc.plates || []).filter((x) => x.id !== pl.id), rq = pl.requires || null, ids = rq ? rq.ids || [] : [];
    const box = el("div", { class: "field" }, el("div", { class: "flabel" }, "Prérequis : ne réagit qu'après ces boutons"));
    if (!others.length) box.append(el("p", { class: "dim small" }, "Aucun autre bouton."));
    for (const o of others) box.append(optButton(ids.includes(o.id), o.id, OK, () => api.act("requires", pl.id, ids.includes(o.id) ? ids.filter((x) => x !== o.id) : [...ids, o.id], (rq && rq.mode) || "ONCE")));
    root.append(box);
    if (ids.length) root.append(choice("Prérequis", [["ONCE", "activés une fois"], ["HELD", "tenus en même temps"]], (rq && rq.mode) || "ONCE", (v) => api.act("requires", pl.id, ids, v)));
    if (pl.kind === "DETECTOR") {                                      // DÉTECTEUR : seulement visible / invisible (révélé au premier contact, puis translucide)
      // trois choix : visible / invisible révélé au toucher (`hidden`) / invisible pour toujours (`secret`, jamais révélé)
      const look = pl.secret === true ? "ALWAYS" : pl.hidden === true ? "TOUCH" : "SHOWN";
      root.append(choice("Détecteur", [["SHOWN", "visible"], ["TOUCH", "invisible (apparaît quand on le touche)"], ["ALWAYS", "invisible (pour toujours)"]], look, (v) => {
        if (v !== "TOUCH" && pl.hidden === true) api.act("option", sel, "plate.hidden", null);
        if (v !== "ALWAYS" && pl.secret === true) api.act("option", sel, "plate.secret", null);
        if (v === "TOUCH") api.act("option", sel, "plate.hidden", true);
        if (v === "ALWAYS") api.act("option", sel, "plate.secret", true);
      }, () => OK));
      if (pl.ghost) root.append(optField(doc, sel, "plate.ghost", pl.ghost, ctx));   // (seulement pour retirer un réglage d'un ancien niveau)
    } else hiddenGhost(doc, sel, pl, "plate", ctx);
  }
  /** Réglages d'un nettoyeur : cible, vitesses, activation. */
  function cleanerOptions(doc, sel, c) {
    const ctx = { cleaner: c };
    for (const k of CLEANER_OPTIONS) root.append(optField(doc, sel, k, c[k.split(".")[1]], ctx));
    const a = c.activation || { type: "ALWAYS" }, trig = (doc.triggers || []).map((t) => t.id);
    root.append(choice("Activation", [["ALWAYS", "dès le départ"], ["TIMER", "au bout d'un temps"], ...(a.type === "TRIGGER" ? [["TRIGGER", "par un déclencheur (ancien niveau)"]] : [])], a.type,
      (v) => api.act("activation", c.id, v === "TIMER" ? { type: v, atTick: 600 } : v === "TRIGGER" ? { type: v, triggerId: trig[0] } : { type: v }),
      (v) => valueState(doc, "cleaner.activation", v, { cleaner: c, triggerId: trig[0] })));
    if (a.type === "TIMER") root.append(int("Activé au tick (60 par seconde)", a.atTick, (v) => api.act("activation", c.id, { type: "TIMER", atTick: v }), { min: 0 }));
    if (a.type === "TRIGGER") root.append(choice("Déclencheur", trig.map((id) => [id, id]), a.triggerId, (v) => api.act("activation", c.id, { type: "TRIGGER", triggerId: v })));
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
    const e = selectableOf(doc).find((x) => x.ref.kind === sel.kind && x.ref.id === sel.id && x.ref.i === sel.i && x.ref.family === sel.family);
    if (!e) return levelSettings(doc, status, state);
    root.append(el("h2", {}, e.label));
    if (!isEditable(doc, sel)) {
      root.append(el("p", { class: "locked" }, "⊘ Non modifiable pour l'instant : conservé tel quel à l'enregistrement."));
      const src = sel.kind === "other" ? doc[sel.family][sel.i] : sel.kind === "trap" ? doc.traps.find((t) => t.id === sel.id) : doc.plates.find((p) => p.id === sel.id);
      root.append(el("pre", { class: "json" }, JSON.stringify(src, null, 2)));
      return;
    }
    root.append(geometry(doc, sel));
    if (sel.kind === "view") {                                         // vue fixe : bas toujours collé à 720 (y recalculé)
      root.append(el("p", { class: "dim small" }, "Bas collé au bas du monde (720) : y suit la hauteur. Suppr (ou ce bouton) les retire : la caméra suit alors le robot dans tout le monde."));
      root.append(optButton(false, "Retirer les limites du niveau", OK, () => api.act("view", null)));
      return;
    }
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
      trapOptions(doc, sel, t);
      const plates = (doc.plates || []).filter((pl) => linksOfPlate(doc, pl).some((l) => l.id === t.id));
      const quiet = t.type === "CRUMBLE" && !plates.length && !(doc.triggers || []).some((x) => (x.trapIds || []).includes(t.id));   // sol friable que rien ne commande : pas de liste vide
      const box = el("div", { class: "field" }, el("div", { class: "flabel" }, badges.traps[t.id] ? `Commandé par (badge ${badges.traps[t.id]})` : "Commandé par"));
      if (!plates.length) box.append(el("p", { class: "dim small" }, "Rien ne le commande. Outil Relier : cliquez un bouton ou un détecteur, puis cet objet."));
      for (const pl of plates) box.append(el("p", { class: "small" }, `${pl.id}`));
      for (const tg of (doc.triggers || []).filter((x) => (x.trapIds || []).includes(t.id))) box.append(el("p", { class: "small" }, `déclencheur ${tg.id}`));
      if (!quiet) root.append(box);
    }
    if (sel.kind === "trigger") {
      const tg = doc.triggers.find((x) => x.id === sel.id), ids = tg.trapIds || (tg.trap ? [tg.trap] : []);
      const box = el("div", { class: "field" }, el("div", { class: "flabel" }, "Actionne (au passage d'un robot)"));
      if (!ids.length) box.append(el("p", { class: "small" }, "△ Aucun piège : le jeu refuse un déclencheur vide. Outil Relier : cliquez ce déclencheur puis un piège."));
      for (const id of ids) box.append(el("div", { class: "linkrow" }, el("span", { class: "badge" }, badges.traps[id] || "?"), el("span", { class: "grow" }, id),
        optButton(false, "Retirer", ids.length > 1 ? OK : { ok: false, reasons: ["Au moins un piège."] }, () => api.act("triggerLink", tg.id, id))));
      root.append(box);
    }
    if (sel.kind === "hint") hintOptions(doc, doc.hints.find((x) => x.id === sel.id), badges);
    if (sel.kind === "purge") { const z = doc.purgeZones.find((x) => x.id === sel.id); root.append(optField(doc, sel, "purgeZone.dissolveDelayTicks", z.dissolveDelayTicks, {})); }
    if (sel.kind === "cleaner") cleanerOptions(doc, sel, doc.cleaners.find((x) => x.id === sel.id));
    if (sel.kind === "plate") {
      const pl = doc.plates.find((x) => x.id === sel.id);
      root.append(choice("Bouton", [["UP", "au sol"], ["DOWN", "au plafond"]], pl.facing === "DOWN" ? "DOWN" : "UP", (v) => api.act("prop", sel, "facing", v)));
      const box = el("div", { class: "field" }, el("div", { class: "flabel" }, "Liens"));
      const links = linksOfPlate(doc, pl), shows = (doc.hints || []).filter((h) => h && h.when === "button" && h.button === pl.id);
      for (const h of shows) box.append(el("div", { class: "linkrow" }, el("span", { class: "badge" }, badges.hints[h.id] || "?"), el("span", { class: "grow" }, `montre la bulle ${h.id}`),
        el("button", { type: "button", on: { click: () => api.act("unlink", pl.id, h.id) } }, "Retirer")));
      if (!links.length && !shows.length) box.append(el("p", { class: "dim small" }, "Aucun lien. Outil Relier : cliquez ce bouton, puis ce qu'il doit actionner (porte, laser, portail…)."));
      for (const l of links) {
        const sel2 = el("select", { "aria-label": `mode du lien vers ${l.id}`, on: { change: (ev) => api.act("linkMode", pl.id, l.id, ev.target.value) } });
        for (const [m, t] of Object.entries(LINK_MODE_LABELS)) sel2.append(el("option", { value: m, selected: (l.mode || "HOLD") === m }, t));
        box.append(el("div", { class: "linkrow" }, el("span", { class: "badge" }, badges.traps[l.id] || "?"), el("span", { class: "grow" }, l.id), sel2, el("button", { type: "button", on: { click: () => api.act("unlink", pl.id, l.id) } }, "Retirer")));
      }
      root.append(box);
      plateOptions(doc, sel, pl);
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
    root.append(choice("Robot pré-imprimé (aucun nulle part : la partie démarre figée, la 1re impression compte)", [[null, "aucun"], ...st.bodies.map((c) => [c, nameOf(c)])], st.pre === undefined ? null : st.pre,
      (v) => api.act("stationPre", st.id, v), (v) => valueState(doc, "station.pre", v, { station: st })));
    const cps = (doc.checkpoints || []).map((c) => c.id);
    root.append(choice("Verrou : s'ouvre au point de contrôle", [[null, "aucun"], ...cps.map((id) => [id, id])], st.unlock === undefined ? null : st.unlock,
      (v) => api.act("stationUnlock", st.id, v), (v) => valueState(doc, "station.unlock", v, { station: st })));
    if (!cps.length) root.append(el("p", { class: "dim small" }, "Aucun point de contrôle : posez-en un (outil ⚑) pour verrouiller cette station."));
    root.append(choice("Gravité de cette station", [[1, "↓ au sol"], [-1, "↑ au plafond"]], st.gravity === -1 ? -1 : 1,
      (v) => api.act("stationGravity", st.id, v), (v) => valueState(doc, "station.gravity", v, { station: st, printer: { kind: "station", id: st.id } })));
    // FIL : chaque station règle le sien (aucun / un fil de N px). « Celui du niveau » n'est proposé que si un ancien niveau a un fil de niveau.
    const tmode = st.tether === undefined ? (doc.tether ? "LEVEL" : "NONE") : st.tether === null ? "NONE" : "OWN";
    root.append(choice("Fil de cette station", [...(doc.tether ? [["LEVEL", `celui du niveau (${doc.tether.length} px)`]] : []), ["NONE", "aucun"], ["OWN", "un fil"]], tmode,
      (v) => api.act("stationTether", st.id, v === "LEVEL" ? undefined : v === "NONE" ? null : (doc.tether ? doc.tether.length : 400)),
      (v) => (v === "LEVEL" ? OK : valueState(doc, "station.tether", v === "NONE" ? null : 400, { station: st }))));
    if (tmode === "OWN") root.append(int(`Longueur du fil (${TETHER_MIN_PX} à ${TETHER_MAX_PX} px)`, st.tether, (v) => api.act("stationTether", st.id, v), { min: TETHER_MIN_PX, max: TETHER_MAX_PX }));
  }

  /** Corps de départ : tous les corps ; un corps non proposé est ajouté aux corps proposés. Grisé avec une équipe (raison). */
  function startField(doc) {
    root.append(choice("Corps de départ", CHASSIS_IDS.map((c) => [c, nameOf(c)]), doc.startChassis === undefined ? rosterOf(doc)[0] : doc.startChassis,   // absent : le jeu prend le 1er corps proposé, montré choisi
      (v) => api.act("startChassis", v), (v) => startChassisState(doc, v)));
    if (doc.team) root.append(el("p", { class: "dim small" }, "Avec une équipe finie, le premier robot est le premier de l'équipe (réglages du niveau)."));
  }

  /** Gravité des imprimantes : flèche + mot, rappel des commandes échangées. */
  function gravityField(doc) {
    const g = levelGravity(doc), many = hasManyRobots(doc);
    root.append(choice(many ? "Gravité des imprimantes (toutes)" : "Gravité des imprimantes", [[1, "↓ normale"], [-1, "↑ inversée"]], g === "MIXED" ? null : g, (v) => api.act("gravity", v)));
    if (g === "MIXED") root.append(el("p", { class: "small" }, "△ Sens différents selon l'imprimante (permis avec un seul robot ou avec des stations) : un choix ci-dessus les aligne toutes."));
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

  /** ÉTAPE 4e : boucles, fil, difficulté, étiquettes, notes ; seuil de densité des contrôles (réglage de la page). */
  function specialSettings(doc, state) {
    root.append(el("h3", {}, "Spéciaux"));
    if (doc.loops) root.append(el("div", { class: "field" }, int("Boucles : durée d'un enregistrement (30 à 600 ticks)", doc.loops.maxTicks, (v) => api.act("loops", v), { min: 30, max: 600 }), optButton(false, "Retirer les boucles", OK, () => api.act("loops", null))));
    else root.append(el("div", { class: "field" }, el("div", { class: "flabel" }, "Boucles : absentes"), optButton(false, "Ajouter les boucles", toolState(doc, "loops"), () => api.act("loops", LOOP_TICKS_DEFAULT))));
    if (doc.tether) root.append(el("div", { class: "field" }, int(`Fil du niveau, ancien réglage (${TETHER_MIN_PX} à ${TETHER_MAX_PX} px) : longueur des stations réglées sur « celui du niveau »`, doc.tether.length, (v) => api.act("tether", v), { min: TETHER_MIN_PX, max: TETHER_MAX_PX }), optButton(false, "Retirer le fil du niveau", OK, () => api.act("tether", null))));
    else if (doc.stations) root.append(el("p", { class: "dim small" }, "Fil : chaque station règle le sien (sélectionnez une station)."));
    root.append(choice("Difficulté affichée", [1, 2, 3, 4, 5].map((v) => [v, "★".repeat(v)]), doc.difficulty === undefined ? 1 : doc.difficulty, (v) => api.act("difficulty", v)));
    const tags = el("input", { type: "text", value: (doc.tags || []).join(", "), "aria-label": "Étiquettes, séparées par des virgules" });
    tags.addEventListener("change", () => api.act("tags", tags.value.split(",")));
    root.append(el("label", { class: "field" }, el("div", { class: "flabel" }, "Étiquettes (virgules, 8 au plus)"), tags));
    const notes = el("textarea", { class: "notes", "aria-label": "Notes de conception, une par ligne" });
    notes.value = notesOf(doc).join("\n");
    notes.addEventListener("change", () => api.act("notes", notes.value.split("\n")));
    root.append(el("label", { class: "field" }, el("div", { class: "flabel" }, "Notes de conception (une par ligne, gardées à l'export)"), notes));
    root.append(int("Contrôles : densité, alerte au-delà de (px sans rien à lire)", state.prefs ? state.prefs.density : 1280, (v) => { if (v >= 320) api.act("density", v); }, { min: 320 }));
  }

  /** BULLE D'AIDE : texte (80 caractères, affiché comme texte seul), ce qui la montre, ce qui la fait disparaître. */
  function hintOptions(doc, h, badges) {
    const text = el("input", { type: "text", value: h.text || "", maxlength: String(HINT_TEXT_MAX), "aria-label": "Texte de la bulle" });
    text.addEventListener("change", () => api.act("hint", h.id, { text: text.value }));
    root.append(el("label", { class: "field" }, el("div", { class: "flabel" }, `Texte (${HINT_TEXT_MAX} caractères au plus)`), text));
    root.append(el("p", { class: "dim small" }, "Jetons : {gauche} {droite} {saut} {off} deviennent le bouton du téléphone ou la touche du clavier."));
    const box = el("div", { class: "field" }, el("div", { class: "flabel" }, "Apparaît"));
    if (h.when === "button") {
      box.append(el("div", { class: "linkrow" }, el("span", { class: "badge" }, badges.hints[h.id] || "?"), el("span", { class: "grow" }, `quand « ${h.button} » est enfoncé`),
        optButton(false, "Revenir à une zone", OK, () => api.act("unlink", h.button, h.id))));
    } else box.append(el("p", { class: "dim small" }, "Quand le robot dirigé entre dans sa zone (poignées). Pour un bouton, un interrupteur ou un détecteur : outil Relier, ce bouton puis cette bulle."));
    root.append(box);
    root.append(el("p", { class: "dim small" }, "En jeu : grand panneau au centre, jeu en pause jusqu'à OK (ou Entrée sur PC) ; une fois fermée, elle ne revient pas (sauf en recommençant le niveau)."));
    // (« Disparaît après un geste » retiré le 24/12/2026 : c'est OK qui ferme la bulle ; un ancien réglage se retire ici)
    if (h.until !== undefined) root.append(optButton(false, `Retirer l'ancien réglage « until : ${h.until} » (sans effet)`, OK, () => api.act("hint", h.id, { until: null })));
  }

  function levelSettings(doc, status, state) {
    root.append(el("h2", {}, "Réglages du niveau"));
    const name = el("input", { type: "text", value: doc.name || "", maxlength: "40", "aria-label": "Nom du niveau" });
    name.addEventListener("change", () => api.act("name", name.value));
    root.append(el("label", { class: "field" }, el("div", { class: "flabel" }, "Nom"), name));
    root.append(el("p", { class: "small" }, `Identifiant : ${doc.id || "(aucun)"}`));
    root.append(int(`Largeur du monde (≥ 1280 px ; hauteur fixe ${WORLD_H})`, doc.width, (v) => api.act("width", v), { min: 1280 }));
    if (doc.width > MINIMAP_WARN_WIDTH) root.append(el("p", { class: "small" }, `△ Au-delà de ${MINIMAP_WARN_WIDTH} px, la mini-carte du jeu devient peu lisible.`));
    root.append(int("Graine du hasard (entier)", doc.seed === undefined ? 1 : doc.seed, (v) => api.act("seed", v)));
    root.append(el("div", { class: "field" }, el("div", { class: "flabel" }, "Limites du niveau"),
      doc.view ? el("p", { class: "small" }, `x ${doc.view.x}, ${doc.view.w} × ${doc.view.h} (bas collé à 720)`) : el("p", { class: "dim small" }, "Absentes : la caméra suit le robot dans tout le monde. Outil ▭ pour tracer le cadre."),
      doc.view ? optButton(false, "Retirer les limites du niveau", OK, () => api.act("view", null)) : null));
    const sol = Array.isArray(doc.declaredSolution) ? doc.declaredSolution.reduce((s, r) => s + (Array.isArray(r) ? r[1] : 0), 0) : 0;
    root.append(el("div", { class: "field" }, el("div", { class: "flabel" }, "Solution"),
      el("p", { class: "small" }, sol ? `déclarée : ${sol} ticks (${(sol / 60).toFixed(1)} s)` : "aucune : testez (T), finissez le niveau, puis « Déclarer comme solution »."),
      el("div", { class: "row" },
        el("button", { type: "button", on: { click: () => api.act("test") } }, "Tester (T)"),
        el("button", { type: "button", disabled: !sol || status.state === "invalide", on: { click: () => api.act("replay") } }, "Rejouer la solution"))));
    robotsSettings(doc);
    specialSettings(doc, state);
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
