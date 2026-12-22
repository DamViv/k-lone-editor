// CONTRÔLE DES BUILDS (docs/ETUDE-EDITEUR.md §7.3) : lancé à la fin de `npm run build` / `android:sync` (dist/, l'APK)
// et de `npm run editor:build` (dist-editor/, l'éditeur PC sans serveur). Échoue (code 1) si :
//  - app (dist/) : un fichier de l'éditeur PC y est (editor.html, editor/…), ou une chaîne témoin du relais d'écriture, du
//    code de test sans APK (?essai, étape 5), de la clé de la page PC ou du QR code (bibliothèque uqr) de l'éditeur PC ;
//  - editor (dist-editor/) : pas d'index.html, ou une chaîne témoin du relais ou du code ?essai (réservés au serveur de dev).
// Affiche aussi la liste des fichiers et la taille totale (à comparer d'une étape à l'autre dans les rapports).
// Usage : node tools/check-dist.mjs app dist | node tools/check-dist.mjs editor dist-editor

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Chaînes témoins. relay = préfixe des adresses du relais ; essai = code de chargement ?essai (étape 5) ; editorKey = clé de la page PC ;
 *  qr = dessin du QR de l'éditeur PC (editor/qr.js) ; qrLib = message propre à la bibliothèque QR uqr (éditeur PC seulement). */
export const MARKERS = Object.freeze({ relay: "__editor-relay", essai: "__klone-essai", editorKey: "k-lone:editor-pc", qr: "__klone-qr-pc", qrLib: "Mask value out of range" });

/**
 * Fichiers d'un dossier (chemins relatifs avec « / », taille, contenu texte).
 * @param {string} dir
 * @returns {{rel:string, size:number, text:string}[]}
 */
export function scanDir(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push({ rel: path.relative(dir, p).split(path.sep).join("/"), size: fs.statSync(p).size, text: fs.readFileSync(p, "latin1") });
    }
  };
  walk(dir);
  return out.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

const has = (files, s) => files.filter((f) => f.text.includes(s)).map((f) => f.rel);

/**
 * Défauts du build de l'APPLICATION (dist/).
 * @param {string} dir
 * @returns {string[]} vide = conforme
 */
export function checkApp(dir) {
  if (!fs.existsSync(dir)) return [`${dir} absent : lancez le build d'abord.`];
  const files = scanDir(dir), errors = [];
  if (!files.some((f) => f.rel === "index.html")) errors.push("index.html absent");
  for (const f of files) if (f.rel === "editor.html" || f.rel.startsWith("editor/")) errors.push(`fichier de l'éditeur PC dans l'application : ${f.rel}`);
  for (const [k, s] of Object.entries(MARKERS)) for (const rel of has(files, s)) errors.push(`chaîne témoin « ${s} » (${k}) dans l'application : ${rel}`);
  return errors;
}

/**
 * Défauts du build de l'ÉDITEUR PC (dist-editor/).
 * @param {string} dir
 * @returns {string[]} vide = conforme
 */
export function checkEditor(dir) {
  if (!fs.existsSync(dir)) return [`${dir} absent : lancez le build d'abord.`];
  const files = scanDir(dir), errors = [];
  if (!files.some((f) => f.rel === "index.html")) errors.push("index.html absent (la page de l'éditeur doit être servie sous ce nom)");
  for (const k of ["relay", "essai"]) for (const rel of has(files, MARKERS[k])) errors.push(`chaîne témoin « ${MARKERS[k]} » (${k}, réservé au serveur de dev) dans l'éditeur construit : ${rel}`);
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, dir] = process.argv.slice(2);
  if (!["app", "editor"].includes(kind) || !dir) { console.error("Usage : node tools/check-dist.mjs app|editor <dossier>"); process.exit(2); }
  const errors = kind === "app" ? checkApp(dir) : checkEditor(dir);
  if (fs.existsSync(dir)) {
    const files = scanDir(dir);
    for (const f of files) console.log(`  ${String(f.size).padStart(9)}  ${f.rel}`);
    console.log(`  ${String(files.reduce((s, f) => s + f.size, 0)).padStart(9)}  TOTAL (${files.length} fichiers, ${dir})`);
  }
  if (errors.length) { for (const e of errors) console.error("✕ " + e); process.exit(1); }
  console.log(`✔ ${dir} conforme (${kind === "app" ? "aucun élément de l'éditeur PC" : "ni relais ni code ?essai"})`);
}
