// Client du RELAIS D'ÉCRITURE (tools/editor-relay/) : chargé par main.js en DÉVELOPPEMENT seulement
// (import dynamique sous import.meta.env.DEV) ; absent de dist-editor/ (contrôlé par tools/check-dist.mjs).

const RELAY = "/__editor-relay";

/**
 * Liste des niveaux de levels/perso/.
 * @returns {Promise<{ok:boolean, dir:string, levels:{id:string,name:string,mtime:number,size:number}[]}>}
 */
export async function listLevels() {
  const r = await fetch(`${RELAY}/list`, { cache: "no-store" });
  return r.json();
}

/**
 * Texte d'un niveau de levels/perso/ et sa date de modification (sert à refuser un remplacement si le fichier a changé).
 * @param {string} id
 * @returns {Promise<{text:string, mtime:number}>}
 */
export async function readLevel(id) {
  const r = await fetch(`${RELAY}/level/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (!r.ok) throw new Error((await r.json()).error || "Lecture impossible.");
  return { text: await r.text(), mtime: Number(r.headers.get("x-klone-mtime")) };
}

/**
 * Demande d'écriture. replace=false : refusée si le fichier existe ; replace=true : mtime = date du fichier qu'on remplace.
 * @param {Object} doc
 * @param {boolean} replace
 * @param {number} [mtime]
 * @returns {Promise<Object>} réponse du relais + status HTTP
 */
export async function saveLevel(doc, replace, mtime) {
  const r = await fetch(`${RELAY}/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-KLone-Editor": "1" },
    body: JSON.stringify({ doc, replace, mtime }),
  });
  let body = {};
  try { body = await r.json(); } catch (_) { body = { ok: false, error: "Réponse illisible du serveur." }; }
  return { status: r.status, ...body };
}

/**
 * Adresses IPv4 du PC sur le réseau local (pour « Voir sur téléphone »).
 * @returns {Promise<string[]>}
 */
export async function lanAddresses() {
  const r = await fetch(`${RELAY}/address`, { cache: "no-store" });
  const b = await r.json();
  if (!r.ok) throw new Error(b.error || "Adresses du PC illisibles.");
  return b.addresses || [];
}
