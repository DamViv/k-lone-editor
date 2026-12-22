// CŒUR COMMUN : LIEN D'IMPORT D'UN NIVEAU (PC → téléphone par QR code).
// Le lien est klone://import?d=<données>&c=<contrôle> : d = le niveau en JSON compact (compactLevel, solution déclarée
// comprise), compressé en deflate BRUT puis encodé en base64url (sans « = ») ; c = CRC-32 du texte (8 chiffres
// hexadécimaux). Le deflate brut ne porte aucune somme de contrôle : sans c, un caractère changé donnait parfois un AUTRE
// niveau valide (mesuré le 22/12/2026 : 431 liens abîmés sur 4 667 essais) ; avec c, il est refusé. L'éditeur PC en fait un QR code ; l'application
// Android, qui déclare ce lien (intent-filter), le reçoit quand l'appareil photo lit le QR.
// Le lien est une DONNÉE NON FIABLE (n'importe qui peut fabriquer un QR) : tout est borné ici (longueur du lien,
// alphabet, taille APRÈS décompression, UTF-8 valide), puis le texte obtenu passe par l'import normal (parseLevelText
// du téléphone : mêmes validations, mêmes bornes, identifiant neuf si déjà pris) et l'application demande confirmation.
// Aucun DOM, aucun fichier : seulement CompressionStream / DecompressionStream (présents dans les navigateurs récents,
// dans la WebView d'Android et dans Node), asynchrones.

import { compactLevel } from "./io.js";

/** Début du lien propre à l'application (schéma « klone », hôte « import »). */
export const LINK_PREFIX = "klone://import?d=";
/** Au-delà de ce nombre de caractères de données compressées, pas de QR (illisible) : renvoyer vers « Copier le texte ». */
export const QR_MAX_CHARS = 2300;
/** Taille maximale du texte APRÈS décompression (octets). Le plus gros niveau actuel fait ~2 400 : au-delà, refusé. */
export const LINK_MAX_INFLATED = 65536;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const DATA_RE = /^[A-Za-z0-9_-]+$/;

/** Table du CRC-32 (polynôme 0xEDB88320, celui de zip et png). */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();

/**
 * CRC-32 d'une suite d'octets, en 8 chiffres hexadécimaux minuscules.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function crc32Hex(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

/** Octets → base64url sans remplissage. */
function toBase64Url(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    const k = Math.min(3, bytes.length - i) + 1;                       // 1 octet → 2 caractères, 2 → 3, 3 → 4
    for (let j = 0; j < k; j++) s += B64[(n >> (18 - 6 * j)) & 63];
  }
  return s;
}

/** base64url sans remplissage → octets, ou null si l'écriture est impossible (longueur, caractère, bits de reste). */
function fromBase64Url(s) {
  if (!DATA_RE.test(s) || s.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const chunk = s.slice(i, i + 4);
    let n = 0;
    for (let j = 0; j < 4; j++) n = (n << 6) | (j < chunk.length ? B64.indexOf(chunk[j]) : 0);
    const k = chunk.length - 1;                                        // octets portés par ce morceau
    if (k < 3 && (n & ((1 << (8 * (3 - k))) - 1)) !== 0) return null; // bits de reste non nuls : écriture non canonique
    for (let j = 0; j < k; j++) out[o++] = (n >> (16 - 8 * j)) & 255;
  }
  return out;
}

/** Lit tout un flux d'octets ; abandonne (null) au-delà de `max` octets. */
async function readAll(stream, max) {
  const reader = stream.getReader(), parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { try { await reader.cancel(); } catch (_) { /* rien */ } return null; }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Passe des octets dans un flux de transformation (compression ou décompression), en bornant la sortie. */
async function pipeBytes(bytes, transform, max) {
  const writer = transform.writable.getWriter();
  const written = writer.write(bytes).then(() => writer.close()).catch(() => {});   // l'erreur éventuelle remonte par la lecture
  const out = await readAll(transform.readable, max);
  await written;
  return out;
}

/**
 * Données du lien d'un niveau : JSON compact (solution déclarée comprise), deflate brut, base64url ; et son CRC-32.
 * @param {Object} doc Niveau (objet simple).
 * @returns {Promise<{data:string, check:string}>}
 */
export async function encodeLevelData(doc) {
  const bytes = new TextEncoder().encode(compactLevel(doc));
  const packed = await pipeBytes(bytes, new CompressionStream("deflate-raw"), Infinity);
  return { data: toBase64Url(packed), check: crc32Hex(bytes) };
}

/**
 * Lien d'import d'un niveau, ou refus clair s'il est trop gros pour un QR lisible.
 * @param {Object} doc
 * @returns {Promise<{ok:true, link:string, chars:number}|{ok:false, error:string, chars:number}>} chars = longueur des données
 */
export async function makeLevelLink(doc) {
  const { data, check } = await encodeLevelData(doc);
  if (data.length > QR_MAX_CHARS) {
    return { ok: false, chars: data.length, error: `Niveau trop gros pour un QR code lisible (${data.length} caractères compressés, ${QR_MAX_CHARS} au plus) : utilisez « Copier le texte » puis « Coller un texte » sur le téléphone.` };
  }
  return { ok: true, link: LINK_PREFIX + data + "&c=" + check, chars: data.length };
}

/**
 * Le lien est-il un lien d'import K-LONE ? (pour trier les liens reçus ; ne dit rien de sa validité)
 * @param {unknown} url
 * @returns {boolean}
 */
export const isLevelLink = (url) => typeof url === "string" && /^klone:\/\/import\/?\?/i.test(url);

/**
 * Lit un lien d'import (donnée NON FIABLE) et rend le TEXTE du niveau, à passer ensuite par l'import normal.
 * Refusés : autre schéma ou hôte, paramètres autres que « d » puis « c », données vides, trop longues, hors base64url, deflate
 * abîmé ou tronqué, plus de LINK_MAX_INFLATED octets une fois décompressé, UTF-8 invalide.
 * @param {unknown} url
 * @returns {Promise<{ok:true, text:string}|{ok:false, error:string}>}
 */
export async function readLevelLink(url) {
  const bad = (error) => ({ ok: false, error });
  if (typeof url !== "string") return bad("Lien de niveau illisible.");
  const m = /^klone:\/\/import\/?\?d=([^&#]*)&c=([^&#]*)$/i.exec(url.trim());
  if (!m) return bad(isLevelLink(url.trim()) ? "Lien de niveau incomplet : rescannez le QR code." : "Ce lien n'est pas un lien de niveau K-LONE.");
  const data = m[1], check = m[2].toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(check)) return bad("Lien de niveau abîmé : rescannez le QR code.");
  if (!data) return bad("Lien de niveau vide.");
  if (data.length > QR_MAX_CHARS) return bad("Lien de niveau trop long : refusé.");
  const packed = fromBase64Url(data);
  if (!packed) return bad("Lien de niveau abîmé : rescannez le QR code.");
  let raw;
  try { raw = await pipeBytes(packed, new DecompressionStream("deflate-raw"), LINK_MAX_INFLATED); } catch (_) { return bad("Lien de niveau abîmé ou incomplet : rescannez le QR code."); }
  if (!raw) return bad(`Niveau trop gros une fois décompressé (plus de ${LINK_MAX_INFLATED} octets) : refusé.`);
  if (crc32Hex(raw) !== check) return bad("Lien de niveau abîmé (contrôle faux) : rescannez le QR code.");
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(raw); } catch (_) { return bad("Lien de niveau abîmé (texte illisible) : rescannez le QR code."); }
  return { ok: true, text };
}
