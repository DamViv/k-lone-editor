// ÉDITEUR PC, étape 1a (docs/ETUDE-EDITEUR.md §7, §8) : socle SANS édition.
// Nouveau niveau vide, ouvrir un fichier ou un texte collé, enregistrer, copier le texte, état du niveau, brouillon local.
// Deux façons de servir cette page :
//  - `npm run editor` (serveur de dev) : « Enregistrer » écrit dans levels/perso/ par le relais (relay-client.js) ;
//  - `npm run editor:build` (dist-editor/, sans serveur) : « Enregistrer » télécharge le fichier ; le relais n'existe pas
//    (le code sous import.meta.env.DEV disparaît du build, contrôlé par tools/check-dist.mjs).
// Toute la logique de niveau vient du cœur commun src/editor/core/ ; ce fichier ne fait que l'interface.

import { formatLevel, parseLevelFile, isPersoId } from "../src/editor/core/io.js";
import { levelStatus, STATUS } from "../src/editor/core/status.js";
import { emptyLevel, newLevelId, WORLD_H } from "../src/editor/core/doc.js";

/** Clé du stockage de la page PC (jamais lue par le jeu ; les clés du jeu ne sont pas touchées). */
const DRAFT_KEY = "k-lone:editor-pc:v1";

/** Forme + mot de chaque état (jamais la couleur seule). */
const STATUS_LOOK = {
  [STATUS.VALIDATED]: { icon: "✔", text: "validé : la solution déclarée gagne en rejeu" },
  [STATUS.UNVALIDATED]: { icon: "○", text: "non validé : aucune solution déclarée" },
  [STATUS.RECHECK]: { icon: "△", text: "à revérifier : la solution déclarée ne gagne plus" },
  [STATUS.INVALID]: { icon: "✕", text: "invalide : refusé par le jeu, jamais enregistré ni exporté" },
};

const $ = (id) => document.getElementById(id);
let relay = null;                        // client du relais (développement seulement)
let persoIds = [];                       // ids connus de levels/perso/ (pour fabriquer un id neuf)
let current = null;                      // { doc, source: {kind:"new"|"file"|"text"|"perso", name?, id?, mtime?} }

// ---------------------------------------------------------------- brouillon local

function saveDraft() {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, draft: current })); } catch (_) { /* stockage plein ou interdit */ }
}
function loadDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
    if (d && d.draft && d.draft.doc && typeof d.draft.doc === "object") return d.draft;
  } catch (_) { /* brouillon illisible : on repart d'un niveau vide */ }
  return null;
}

// ---------------------------------------------------------------- affichage

function say(text, kind = "") {
  const m = $("message");
  m.textContent = text;
  m.className = "message " + kind;
}

function render() {
  const { doc, source } = current;
  const st = levelStatus(doc);
  const origin = { new: "nouveau (brouillon de la page)", file: `fichier « ${source.name} »`, text: "texte collé", perso: `levels/perso/${source.id}.json` }[source.kind] || "—";
  const dl = $("current");
  dl.replaceChildren();
  for (const [k, v] of [["Nom", doc.name || "(sans nom)"], ["Identifiant", doc.id || "(aucun)"], ["Taille", `${doc.width} × ${WORLD_H} px`], ["Origine", origin]]) {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = k; dd.textContent = v;
    dl.append(dt, dd);
  }
  const look = STATUS_LOOK[st.state];
  const s = $("status");
  s.replaceChildren();
  const icon = document.createElement("span");
  icon.className = "icon"; icon.setAttribute("aria-hidden", "true"); icon.textContent = look.icon;
  s.append(icon, `État : ${look.text}`);
  const ul = $("errors");
  ul.replaceChildren(...st.errors.map((e) => { const li = document.createElement("li"); li.textContent = e; return li; }));
  $("preview").textContent = formatLevel(doc);
  return st;
}

async function refreshPerso() {
  if (!relay) return;
  const ul = $("perso-list");
  try {
    const r = await relay.listLevels();
    persoIds = r.levels.map((l) => l.id);
    ul.replaceChildren();
    if (!r.levels.length) { const li = document.createElement("li"); li.textContent = "Aucun niveau pour l'instant."; ul.append(li); }
    for (const l of r.levels) {
      const li = document.createElement("li"), span = document.createElement("span"), b = document.createElement("button");
      span.textContent = `${l.name || "(sans nom)"} — ${l.id} — ${new Date(l.mtime).toLocaleString("fr-FR")}`;
      b.type = "button"; b.textContent = "Ouvrir";
      b.addEventListener("click", () => openPerso(l.id));
      li.append(span, b);
      ul.append(li);
    }
  } catch (e) {
    ul.replaceChildren();
    say("Liste de levels/perso/ impossible à lire : le serveur de développement est-il lancé ? (" + e.message + ")", "bad");
  }
}

// ---------------------------------------------------------------- ouvrir

/** Ouvre un texte : refusé en entier s'il est illisible ou invalide (jamais à moitié accepté), le brouillon reste. */
function openText(text, source) {
  const p = parseLevelFile(text);
  if (!p.ok) { say(p.error + " Rien n'a été ouvert.", "bad"); return false; }
  const st = levelStatus(p.doc);
  if (st.state === STATUS.INVALID) { say("Niveau invalide, rien n'a été ouvert : " + st.errors.join(" ; "), "bad"); return false; }
  current = { doc: p.doc, source };
  saveDraft();
  render();
  say(`Ouvert. État : ${st.state}.`, "good");
  return true;
}

async function openPerso(id) {
  if (!confirmLeave()) return;
  try {
    const { text, mtime } = await relay.readLevel(id);
    openText(text, { kind: "perso", id, mtime });
  } catch (e) { say(e.message, "bad"); }
}

/** Remplacer le brouillon de la page ? (il n'est pas forcément enregistré) */
const confirmLeave = () => window.confirm("Remplacer le niveau en cours dans la page ? (S'il n'est pas enregistré, il sera perdu.)");

// ---------------------------------------------------------------- enregistrer / exporter

/** Refuse un niveau invalide ; donne un id « perso-… » à un niveau qui n'en a pas. Renvoie l'état, ou null si refusé. */
function prepareExport() {
  const st = levelStatus(current.doc);
  if (st.state === STATUS.INVALID) { say("Niveau invalide : il reste dans le brouillon de la page, rien n'est enregistré ni exporté. " + st.errors.join(" ; "), "bad"); return null; }
  if (!isPersoId(current.doc.id)) {
    const old = current.doc.id;
    current.doc = { ...current.doc, id: newLevelId(current.doc.name, persoIds) };
    current.source = { kind: "new" };
    saveDraft();
    render();
    say(`Nouvel identifiant « ${current.doc.id} » (au lieu de « ${old} ») : les niveaux de l'éditeur commencent par « perso- ».`, "warn");
  }
  return st;
}

const exportWarning = (st) => st.state === STATUS.UNVALIDATED ? " Attention : niveau non validé, le téléphone l'importera sans solution, marqué non validé."
  : st.state === STATUS.RECHECK ? " Attention : la solution déclarée ne gagne plus, le téléphone la retirera à l'import." : "";

async function saveToPerso() {
  const st = prepareExport();
  if (!st) return;
  const doc = current.doc, src = current.source;
  let r = await relay.saveLevel(doc, false);
  if (r.code === "exists") {
    const when = new Date(r.mtime).toLocaleString("fr-FR");
    if (!window.confirm(`Remplacer « ${r.name || doc.id} » (${doc.id}.json, enregistré le ${when}) ?`)) { say("Rien n'a été remplacé.", "warn"); return; }
    // Si on avait ouvert CE fichier, on remplace seulement s'il n'a pas changé depuis la lecture.
    const mtime = src.kind === "perso" && src.id === doc.id ? src.mtime : r.mtime;
    r = await relay.saveLevel(doc, true, mtime);
  }
  if (!r.ok) { say(r.error || "Enregistrement refusé.", "bad"); return; }
  current.source = { kind: "perso", id: doc.id, mtime: r.mtime };
  saveDraft();
  render();
  await refreshPerso();
  say(`Enregistré dans ${r.file}. État : ${st.state}.${exportWarning(st)}`, st.state === STATUS.VALIDATED ? "good" : "warn");
}

function download() {
  const st = prepareExport();
  if (!st) return;
  const url = URL.createObjectURL(new Blob([formatLevel(current.doc)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = `${current.doc.id}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  say(`Fichier « ${current.doc.id}.json » téléchargé. État : ${st.state}.${exportWarning(st)}`, st.state === STATUS.VALIDATED ? "good" : "warn");
}

async function copyText() {
  const st = prepareExport();
  if (!st) return;
  try {
    await navigator.clipboard.writeText(formatLevel(current.doc));
    say(`Texte copié : collez-le dans l'import du téléphone. État : ${st.state}.${exportWarning(st)}`, st.state === STATUS.VALIDATED ? "good" : "warn");
  } catch (_) {
    const sel = window.getSelection(), range = document.createRange();
    range.selectNodeContents($("preview")); sel.removeAllRanges(); sel.addRange(range);
    say("Copie automatique impossible : le texte est sélectionné, faites Ctrl+C." + exportWarning(st), "warn");
  }
}

// ---------------------------------------------------------------- démarrage

async function start() {
  if (import.meta.env.DEV) relay = await import("./relay-client.js");
  const mode = $("mode");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (relay && local) {
    mode.textContent = "Serveur de développement : « Enregistrer » écrit dans levels/perso/ (jamais de remplacement sans confirmation).";
    $("perso").hidden = false;
  } else if (relay) {
    mode.textContent = `Page ouverte par l'adresse réseau : l'écriture n'est permise que depuis ce PC, ouvrez http://localhost:${location.port}/editor.html. « Enregistrer » télécharge le fichier.`;
    mode.classList.add("off");
    relay = null;
  } else {
    mode.textContent = "Page sans serveur : « Enregistrer » télécharge le fichier. L'écriture dans levels/perso/ demande « npm run editor ».";
    mode.classList.add("off");
  }
  current = loadDraft() || { doc: emptyLevel(newLevelId("Nouveau niveau", [])), source: { kind: "new" } };
  await refreshPerso();
  render();

  $("btn-new").addEventListener("click", () => {
    if (!confirmLeave()) return;
    current = { doc: emptyLevel(newLevelId("Nouveau niveau", persoIds)), source: { kind: "new" } };
    saveDraft(); render();
    say("Niveau vide créé : il reste invalide (ni départ ni sortie) jusqu'à l'étape 1b, qui apportera l'édition.", "warn");
  });
  $("btn-open").addEventListener("click", () => { if (confirmLeave()) $("file-input").click(); });
  $("file-input").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) openText(await f.text(), { kind: "file", name: f.name });
  });
  $("btn-paste").addEventListener("click", () => { $("paste-box").hidden = false; $("paste-text").focus(); });
  $("paste-cancel").addEventListener("click", () => { $("paste-box").hidden = true; });
  $("paste-ok").addEventListener("click", () => {
    if (!confirmLeave()) return;
    if (openText($("paste-text").value, { kind: "text" })) { $("paste-box").hidden = true; $("paste-text").value = ""; }
  });
  $("btn-save").addEventListener("click", () => (relay ? saveToPerso() : download()));
  $("btn-save").textContent = relay ? "Enregistrer dans levels/perso/" : "Enregistrer (télécharger)";
  $("btn-copy").addEventListener("click", copyText);
  $("btn-refresh").addEventListener("click", refreshPerso);
}

start();
