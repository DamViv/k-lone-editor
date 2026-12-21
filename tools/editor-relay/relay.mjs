// RELAIS D'ÉCRITURE de l'éditeur PC (docs/ETUDE-EDITEUR.md §7.4) : la page de l'éditeur envoie un niveau au serveur de
// développement, qui l'écrit dans UN dossier fixé par le code (levels/perso/). Branché par plugin.mjs, en développement
// SEULEMENT (greffon Vite `apply: "serve"`) : il n'existe ni dans dist/ (APK) ni dans dist-editor/ (contrôlé par
// tools/check-dist.mjs et tests/editor-build.test.js).
// Ce fichier n'importe que des modules de Node : la validation et la mise en forme du niveau sont FOURNIES par l'appelant
// (le chargeur du jeu et le cœur de l'éditeur), ce qui permet aux tests d'en charger des copies avec un défaut réintroduit.
//
// Protections (chacune testée, tests/editor-relay.test.js) :
//  1. écriture acceptée seulement depuis ce PC (adresse 127.0.0.1 ou ::1) : un téléphone du Wi-Fi LIT, n'écrit jamais ;
//  2. en-tête Host = localhost / 127.0.0.1 / [::1] (une page piégée qui se ferait passer pour le serveur est refusée) ;
//  3. en-tête Origin = l'adresse du serveur (un autre site ouvert dans le navigateur ne peut pas écrire) ;
//  4. en-tête X-KLone-Editor: 1 et type application/json (le navigateur doit demander la permission avant d'envoyer
//     depuis un autre site, et ce serveur ne la donne pas) ;
//  5. nom du fichier FABRIQUÉ ici, en deux barrières : (a) l'id passe d'abord une LISTE BLANCHE stricte, la même sur
//     tous les systèmes, AVANT toute opération sur un chemin (minuscules, chiffres, tirets : ni « / », ni « \ », ni point,
//     ni « : », ni espace, ni octet nul, ni majuscule, ni Unicode, ni « % » ; ni nom réservé de Windows) ; (b) le chemin
//     levels/perso/<id>.json est résolu puis contrôlé DANS le dossier (fileFor, testé avec les règles de chemin de Linux
//     ET de Windows) ; jamais un lien ;
//  6. taille bornée ; niveau refusé par le chargeur = rien d'écrit, le message est renvoyé ;
//  7. aucun écrasement sans confirmation (replace: true) ; refus si le fichier a changé depuis qu'on l'a lu (mtime) ;
//  8. écriture atomique (fichier temporaire puis renommage) : jamais de fichier à moitié écrit ;
//  9. aucune suppression.

import fs from "node:fs";
import path from "node:path";

/** Préfixe des adresses du relais (chaîne témoin : son absence dans dist/ et dist-editor/ est contrôlée). */
export const RELAY_PREFIX = "/__editor-relay";
/** Taille maximale du corps d'une requête (octets). */
export const MAX_BODY_BYTES = 1000000;

/** LISTE BLANCHE des identifiants, indépendante du système (20/12/2026 : sous Linux « \ » n'est pas un séparateur). */
export const RELAY_ID_RE = /^perso-[a-z0-9][a-z0-9-]{0,47}$/;
/** Noms de périphériques réservés par Windows (même suivis d'une extension) : refusés après « perso- » aussi. */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/**
 * L'identifiant passe-t-il la liste blanche ? (aucune opération sur un chemin)
 * @param {unknown} id
 * @returns {boolean}
 */
export const relayIdOk = (id) => typeof id === "string" && RELAY_ID_RE.test(id) && !WINDOWS_RESERVED.test(id.slice(6));

/**
 * Fichier d'un id dans le dossier `root` : liste blanche D'ABORD, puis chemin fabriqué (« <id>.json ») et contrôlé DANS
 * le dossier. `p` = règles de chemin (node:path, ou path.posix / path.win32 dans les tests).
 * @param {string} root dossier (déjà résolu)
 * @param {unknown} id
 * @param {(id:unknown)=>boolean} [extraOk] contrôle supplémentaire de l'appelant
 * @param {typeof path} [p]
 * @returns {string|null} chemin, ou null si refusé
 */
export function fileFor(root, id, extraOk = () => true, p = path) {
  if (!relayIdOk(id) || !extraOk(id)) return null;
  const f = p.resolve(root, id + ".json");
  return p.dirname(f) === p.resolve(root) && p.basename(f) === id + ".json" ? f : null;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const reply = (status, json, headers) => ({ status, json, headers });
const refuse = (status, error, extra) => reply(status, { ok: false, error, ...extra });

/**
 * Relais sur un dossier.
 * @param {{dir:string, validate:(doc:Object)=>string[], format:(doc:Object)=>string, idOk:(id:unknown)=>boolean, maxChars:number, shownDir?:string}} opts
 *   validate renvoie les erreurs du chargeur (vide = niveau valide) ; format fabrique le texte écrit ; shownDir = nom affiché.
 * @returns {{handle:(req:{method:string,url:string,headers:Object,remote:string,body:string})=>{status:number,json?:Object,text?:string,headers?:Object}, dir:string}}
 */
export function createRelay(opts) {
  const root = path.resolve(opts.dir);
  const shown = opts.shownDir || "levels/perso";

  /** Chemin du fichier d'un id, ou null si l'id est refusé ou si le chemin sortirait du dossier. */
  const fileOf = (id) => fileFor(root, id, opts.idOk);
  const statOf = (f) => { try { return fs.lstatSync(f); } catch (_) { return null; } };
  /** Le dossier contient-il EXACTEMENT ce nom ? (Windows ignore la casse : « PERSO-A.json » répondrait pour « perso-a.json ».) */
  const exactName = (id) => { try { return fs.readdirSync(root).includes(id + ".json"); } catch (_) { return false; } };
  const nameIn = (text) => { try { const d = JSON.parse(text); return typeof d.name === "string" ? d.name : ""; } catch (_) { return ""; } };

  function list() {
    let names = [];
    try { names = fs.readdirSync(root); } catch (_) { /* dossier absent : liste vide */ }
    const levels = [];
    for (const n of names.sort()) {
      if (!n.endsWith(".json")) continue;
      const id = n.slice(0, -5), f = fileOf(id), st = f && statOf(f);   // nom qui ne passe pas la liste blanche : ignoré
      if (!st || !st.isFile()) continue;
      levels.push({ id, name: nameIn(fs.readFileSync(f, "utf8")), mtime: st.mtimeMs, size: st.size });
    }
    return reply(200, { ok: true, dir: shown, levels });
  }

  function read(id) {
    const f = fileOf(id);
    if (!f) return refuse(400, "Identifiant de niveau invalide.");
    const st = statOf(f);
    if (!st || !st.isFile() || !exactName(id)) return refuse(404, `Aucun niveau « ${id} » dans ${shown}/.`);
    return { status: 200, text: fs.readFileSync(f, "utf8"), headers: { "x-klone-mtime": String(st.mtimeMs) } };
  }

  function save(req) {
    const h = req.headers || {};
    if (!LOOPBACK.has(req.remote)) return refuse(403, "Écriture refusée : seulement depuis ce PC, jamais depuis le réseau.");
    const host = String(h.host || ""), hostname = host.replace(/:\d+$/, "");
    if (!LOCAL_HOSTS.has(hostname)) return refuse(403, "Écriture refusée : adresse du serveur inattendue (Host).");
    if (h.origin !== `http://${host}`) return refuse(403, "Écriture refusée : la demande ne vient pas de l'éditeur (Origin).");
    if (h["x-klone-editor"] !== "1") return refuse(403, "Écriture refusée : la demande ne vient pas de l'éditeur (en-tête manquant).");
    if (!/^application\/json\b/.test(String(h["content-type"] || ""))) return refuse(415, "Écriture refusée : le contenu doit être du JSON.");
    let msg;
    try { msg = JSON.parse(req.body); } catch (_) { return refuse(400, "Demande illisible."); }
    if (!msg || typeof msg !== "object" || !msg.doc || typeof msg.doc !== "object" || Array.isArray(msg.doc)) return refuse(400, "Demande sans niveau.");
    const doc = msg.doc, f = fileOf(doc.id);
    if (!f) return refuse(400, "Identifiant invalide : il doit commencer par « perso- » (minuscules, chiffres, tirets).");
    const text = opts.format(doc);
    if (text.length > opts.maxChars) return refuse(413, `Niveau trop long (plus de ${opts.maxChars} caractères).`);
    const errors = opts.validate(doc);
    if (errors.length) return refuse(422, "Niveau invalide, rien n'a été écrit : " + errors.join(" ; "));
    const st = statOf(f);
    if (st && !exactName(doc.id)) return refuse(409, `Un fichier au nom presque identique (autre casse) existe déjà dans ${shown}/ : rien n'a été écrit.`, { code: "case" });
    if (st && !st.isFile()) return refuse(409, `« ${doc.id}.json » n'est pas un fichier ordinaire : rien n'a été écrit.`, { code: "not-file" });
    if (st && msg.replace !== true) return refuse(409, `« ${doc.id} » existe déjà dans ${shown}/.`, { code: "exists", mtime: st.mtimeMs, name: nameIn(fs.readFileSync(f, "utf8")) });
    if (st && msg.mtime !== st.mtimeMs) return refuse(409, `« ${doc.id} » a changé depuis qu'il a été lu : rouvrez-le avant de le remplacer.`, { code: "changed", mtime: st.mtimeMs });
    fs.mkdirSync(root, { recursive: true });
    const tmp = path.join(root, `.ecriture-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e9)}.tmp`);   // nom jamais tiré de la demande
    try {
      fs.writeFileSync(tmp, text, { flag: "wx" });
      fs.renameSync(tmp, f);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (_) { /* déjà absent */ }
      return refuse(500, "Écriture impossible : " + (e && e.message));
    }
    return reply(200, { ok: true, id: doc.id, file: `${shown}/${doc.id}.json`, mtime: fs.statSync(f).mtimeMs, replaced: !!st });
  }

  /**
   * Traite une requête déjà lue.
   * @param {{method:string,url:string,headers:Object,remote:string,body:string}} req
   */
  function handle(req) {
    const url = String(req.url || "").split("?")[0];
    if (url === `${RELAY_PREFIX}/list`) return req.method === "GET" ? list() : refuse(405, "Méthode non permise.");
    if (url.startsWith(`${RELAY_PREFIX}/level/`)) {
      if (req.method !== "GET") return refuse(405, "Méthode non permise.");
      let id;
      try { id = decodeURIComponent(url.slice(RELAY_PREFIX.length + 7)); } catch (_) { return refuse(400, "Identifiant de niveau invalide."); }
      return read(id);
    }
    if (url === `${RELAY_PREFIX}/save`) return req.method === "POST" ? save(req) : refuse(405, "Méthode non permise.");
    if (url === `${RELAY_PREFIX}/address`) {                           // VOIR SUR TÉLÉPHONE (étape 5) : adresses IPv4 du PC, lues depuis ce PC seulement
      if (req.method !== "GET") return refuse(405, "Méthode non permise.");
      if (!LOOPBACK.has(req.remote)) return refuse(403, "Adresses du PC : seulement depuis ce PC.");
      return reply(200, { ok: true, addresses: opts.addresses ? opts.addresses() : [] });
    }
    return refuse(404, "Adresse inconnue du relais.");
  }

  return { handle, dir: root };
}

/**
 * Middleware Node (connect / Vite) autour d'un relais : lit le corps (borné), appelle handle, répond.
 * @param {{handle:Function}} relay
 * @returns {(req:Object, res:Object, next:Function)=>void}
 */
export function relayMiddleware(relay) {
  return (req, res, next) => {
    if (!String(req.url || "").startsWith(RELAY_PREFIX + "/")) return next();
    const chunks = [];
    let size = 0, tooBig = false;
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY_BYTES) tooBig = true; else chunks.push(c); });
    req.on("end", () => {
      const out = tooBig ? refuse(413, "Demande trop grosse.")
        : relay.handle({ method: req.method, url: req.url, headers: req.headers, remote: req.socket && req.socket.remoteAddress, body: Buffer.concat(chunks).toString("utf8") });
      res.statusCode = out.status;
      res.setHeader("Cache-Control", "no-store");
      for (const [k, v] of Object.entries(out.headers || {})) res.setHeader(k, v);
      if (out.text !== undefined) { res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(out.text); }
      else { res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(JSON.stringify(out.json)); }
    });
  };
}
