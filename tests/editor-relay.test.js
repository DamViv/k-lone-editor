// RELAIS D'ÉCRITURE de l'éditeur PC (tools/editor-relay/relay.mjs, docs/ETUDE-EDITEUR.md §7.4) : chaque protection
// attaquée, puis RETIRÉE dans une copie du relais (défaut réintroduit) pour prouver que le test la voit.
// Dossiers temporaires seulement : rien n'est écrit dans levels/perso/.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRelay, relayMiddleware, relayIdOk, fileFor, RELAY_PREFIX, MAX_BODY_BYTES } from "../tools/editor-relay/relay.mjs";
import { formatLevel, isPersoId, MAX_LEVEL_CHARS } from "../src/editor/core/io.js";
import { checkLevel } from "../src/editor/core/status.js";
import { emptyLevel } from "../src/editor/core/doc.js";

const RELAY_SRC = fileURLToPath(new URL("../tools/editor-relay/relay.mjs", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-relay-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const freshDir = () => { const d = path.join(TMP, `perso-${n++}`, "levels", "perso"); fs.mkdirSync(d, { recursive: true }); return d; };

const level = (id = "perso-essai-01", extra = {}) => ({
  id, name: "Essai", version: 1, width: 1280, seed: 1, entry: { x: 100, y: 600 }, exit: { x: 300, y: 560, w: 40, h: 80 },
  terrain: [{ x: 0, y: 640, w: 1280, h: 80 }], traps: [], plates: [], checkpoints: [], cleaners: [], declaredSolution: [], ...extra,
});

const make = (mod, dir, extra = {}) => mod.createRelay({ dir, validate: (d) => checkLevel(d).errors, format: formatLevel, idOk: isPersoId, maxChars: MAX_LEVEL_CHARS, ...extra });
const real = { createRelay, relayMiddleware };

/** Requête d'écriture conforme, à abîmer champ par champ. */
const okSave = (body, over = {}) => ({
  method: "POST", url: `${RELAY_PREFIX}/save`, remote: "127.0.0.1",
  headers: { host: "localhost:5173", origin: "http://localhost:5173", "x-klone-editor": "1", "content-type": "application/json", ...(over.headers || {}) },
  body: JSON.stringify(body), ...over, ...(over.headers ? { headers: { host: "localhost:5173", origin: "http://localhost:5173", "x-klone-editor": "1", "content-type": "application/json", ...over.headers } } : {}),
});
const files = (dir) => fs.readdirSync(dir).sort();

/** Copie du relais avec UN défaut (motif présent une seule fois). */
async function mutantRelay(name, from, to) {
  const src = fs.readFileSync(RELAY_SRC, "utf8").replace(/\r\n/g, "\n");
  assert.equal(src.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple (le code a changé ?)`);
  const f = path.join(TMP, `relay-mutant-${name}.mjs`);
  fs.writeFileSync(f, src.replace(from, to));
  return import(pathToFileURL(f).href);
}

// Chaque attaque : [nom, requête à partir d'une demande conforme, motif du garde-fou, remplacement qui le retire].
const ATTACKS = [
  ["depuis le réseau", (b) => okSave(b, { remote: "192.168.1.20" }), 'if (!LOOPBACK.has(req.remote)) return refuse(403, "Écriture', 'if (false) return refuse(403, "Écriture', 403],
  ["Host étranger", (b) => okSave(b, { headers: { host: "evil.example:5173", origin: "http://evil.example:5173" } }), "if (!LOCAL_HOSTS.has(hostname)) return", "if (false) return", 403],
  ["Origin d'un autre site", (b) => okSave(b, { headers: { origin: "http://evil.example" } }), "if (h.origin !== `http://${host}`) return", "if (false) return", 403],
  ["Origin absent", (b) => okSave(b, { headers: { origin: undefined } }), "if (h.origin !== `http://${host}`) return", "if (false) return", 403],
  ["en-tête de l'éditeur absent", (b) => okSave(b, { headers: { "x-klone-editor": undefined } }), 'if (h["x-klone-editor"] !== "1") return', "if (false) return", 403],
  ["type text/plain", (b) => okSave(b, { headers: { "content-type": "text/plain" } }), 'if (!/^application\\/json\\b/.test(String(h["content-type"] || ""))) return', "if (false) return", 415],
];

for (const [name, req, from, to, status] of ATTACKS) {
  test(`relais : écriture refusée (${name}), rien d'écrit ; sans le garde-fou elle passerait`, async () => {
    const dir = freshDir();
    const r = make(real, dir).handle(req({ doc: level() }));
    assert.equal(r.status, status, JSON.stringify(r.json));
    assert.equal(r.json.ok, false);
    assert.deepEqual(files(dir), []);
    const m = await mutantRelay(name.replace(/\W+/g, "-"), from, to);
    const dir2 = freshDir();
    assert.equal(make(m, dir2).handle(req({ doc: level() })).status, 200, "le défaut doit laisser passer l'écriture");
    assert.deepEqual(files(dir2), ["perso-essai-01.json"]);
  });
}

test("relais : écriture conforme = fichier au format du jeu, aucun fichier temporaire restant", () => {
  const dir = freshDir();
  const doc = level("perso-essai-01", { designNotes: ["note"], inconnu: 3 });
  const r = make(real, dir).handle(okSave({ doc }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json, { ok: true, id: "perso-essai-01", file: "levels/perso/perso-essai-01.json", mtime: fs.statSync(path.join(dir, "perso-essai-01.json")).mtimeMs, replaced: false });
  assert.equal(fs.readFileSync(path.join(dir, "perso-essai-01.json"), "utf8"), formatLevel(doc));
  assert.deepEqual(files(dir), ["perso-essai-01.json"]);
  for (const host of ["127.0.0.1:5173", "[::1]:5173"]) {
    const d = freshDir();
    assert.equal(make(real, d).handle(okSave({ doc }, { remote: "::1", headers: { host, origin: `http://${host}` } })).status, 200, host);
  }
});

// Identifiants refusés sur TOUS les systèmes (20/12/2026 : sous Linux « \ » n'est pas un séparateur, « ..\evil » y était
// accepté comme un nom de fichier). La liste blanche passe AVANT toute opération sur un chemin.
const BAD_IDS = [
  "../evil", "..\\evil", "a/b", "a\\b", "perso-ok/../x", "perso-ok\\..\\x", "perso-%2e%2e", "perso-a.json", "perso-a.b", "perso-..", "",
  "perso-", "perso-" + "a".repeat(49), "PERSO-A", "perso-A", "Perso-a", "perso-a:b", "perso-c:", "perso-a b", " perso-a", "perso-a ", "perso-a\u0000", "perso-a\u0000.json",
  "perso-é", "perso-ａ", "perso-a\u2215b", "perso-a\u2216b", "perso-a/", "perso-a\\", "perso--a", "relais-01",
  "CON", "NUL", "COM1", "perso-CON", "perso-NUL", "perso-COM1", "perso-con", "perso-nul", "perso-com1", "perso-lpt9", "perso-aux", "perso-prn",
  5, null, undefined, {}, ["perso-a"],
];
const GOOD_IDS = ["perso-a", "perso-essai-01", "perso-mj3k9x2a", "perso-" + "a".repeat(48), "perso-con-01", "perso-nul2"];

/** Tous les FICHIERS sous un dossier (récursif). */
const allFiles = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(path.join(d, e.name)).map((f) => e.name + "/" + f) : [e.name]));

/** Un dossier de test isolé : <cas>/levels/perso ; on vérifiera <cas> en entier (le dossier ET ses parents dans <cas>). */
function caseDir() { const c = path.join(TMP, `cas-${n++}`), d = path.join(c, "levels", "perso"); fs.mkdirSync(d, { recursive: true }); return { c, d }; }

async function attackIds(mod, label) {
  const leaks = [];
  for (const id of BAD_IDS) {
    const { c, d } = caseDir();
    // idOk de l'appelant PERMISSIF : seule la liste blanche du relais protège.
    const relay = make(mod, d, { idOk: () => true });
    const w = relay.handle(okSave({ doc: { ...level(), id } }));   // id tel quel (undefined compris)
    const r = typeof id === "string" ? relay.handle({ method: "GET", url: `${RELAY_PREFIX}/level/${encodeURIComponent(id)}`, remote: "127.0.0.1", headers: {} }) : { status: 400 };
    const made = allFiles(c);
    if (w.status !== 400 || r.status !== 400 || made.length) leaks.push(`${JSON.stringify(id)} → écriture ${w.status}, lecture ${r.status}, fichiers ${JSON.stringify(made)}`);
  }
  const outside = fs.readdirSync(TMP).filter((f) => f.endsWith(".json"));
  if (outside.length) leaks.push(`${label} : fichiers hors des dossiers de test : ${outside.join(", ")}`);
  return leaks;
}

test("relais : identifiants refusés sur tous les systèmes (liste blanche AVANT tout chemin), en écriture et en lecture, aucun fichier créé nulle part", async () => {
  assert.deepEqual(await attackIds(real, "relais"), []);
  for (const id of BAD_IDS) assert.equal(relayIdOk(id), false, JSON.stringify(id));
  for (const id of GOOD_IDS) assert.equal(relayIdOk(id), true, id);
  // Même relais avec l'idOk normal du cœur : idem.
  const { c, d } = caseDir();
  for (const id of BAD_IDS) assert.equal(make(real, d).handle(okSave({ doc: { ...level(), id } })).status, 400, JSON.stringify(id));
  assert.deepEqual(allFiles(c), []);
});

test("relais : sans la liste blanche, des identifiants interdits passeraient (le test voit le défaut)", async () => {
  const m = await mutantRelay("liste-blanche", 'export const relayIdOk = (id) => typeof id === "string" && RELAY_ID_RE.test(id) && !WINDOWS_RESERVED.test(id.slice(6));', 'export const relayIdOk = (id) => typeof id === "string";');
  const leaks = await attackIds(m, "mutant");
  assert.ok(leaks.some((l) => l.startsWith('"perso-a.b"')), "un point passerait : " + leaks.join(" | "));
  assert.ok(leaks.some((l) => l.startsWith('"perso-con"')), "un nom réservé de Windows passerait");
  // Le défaut de Linux : sans liste blanche, « ..\evil » est un nom de fichier ordinaire POUR LINUX (seule la liste le refuse).
  assert.notEqual(m.fileFor("/srv/k/levels/perso", "..\\evil", undefined, path.posix), null);
  assert.equal(fileFor("/srv/k/levels/perso", "..\\evil", undefined, path.posix), null);
});

test("relais : chemin fabriqué et contrôlé DANS le dossier, avec les règles de chemin de Linux et de Windows", async () => {
  const roots = [[path.posix, "/srv/k/levels/perso"], [path.win32, "C:\\k\\levels\\perso"]];
  for (const [p, root] of roots) {
    for (const id of GOOD_IDS) assert.equal(fileFor(root, id, undefined, p), p.join(root, id + ".json"), id);
    for (const id of BAD_IDS) assert.equal(fileFor(root, id, undefined, p), null, JSON.stringify(id));
    assert.equal(fileFor(root, "perso-a", () => false, p), null, "le contrôle de l'appelant s'ajoute");
  }
  // Deuxième barrière seule (liste blanche retirée) : le contrôle du chemin refuse encore toute sortie du dossier.
  const m1 = await mutantRelay("sans-liste", 'export const relayIdOk = (id) => typeof id === "string" && RELAY_ID_RE.test(id) && !WINDOWS_RESERVED.test(id.slice(6));', 'export const relayIdOk = (id) => typeof id === "string";');
  for (const [p, root] of roots) for (const id of ["../evil", "sub/x", "../../x"]) assert.equal(m1.fileFor(root, id, undefined, p), null, `${p === path.posix ? "posix" : "win32"} ${id}`);
  assert.equal(m1.fileFor("C:\\k\\levels\\perso", "..\\evil", undefined, path.win32), null);
  // Les DEUX barrières retirées : l'écriture sort du dossier (le test le voit).
  await mutantRelay("sans-rien", "  return p.dirname(f) === p.resolve(root) && p.basename(f) === id + \".json\" ? f : null;", "  return f;");
  const m2b = await (async () => {
    const src = fs.readFileSync(path.join(TMP, "relay-mutant-sans-rien.mjs"), "utf8").replace('export const relayIdOk = (id) => typeof id === "string" && RELAY_ID_RE.test(id) && !WINDOWS_RESERVED.test(id.slice(6));', 'export const relayIdOk = (id) => typeof id === "string";');
    const f = path.join(TMP, "relay-mutant-sans-rien-2.mjs"); fs.writeFileSync(f, src); return import(pathToFileURL(f).href);
  })();
  const { c, d } = caseDir();
  assert.equal(make(m2b, d, { idOk: () => true }).handle(okSave({ doc: level("../evil") })).status, 200);
  assert.ok(fs.existsSync(path.join(c, "levels", "evil.json")), "sans les deux barrières, le fichier sort du dossier");
  fs.rmSync(path.join(c, "levels", "evil.json"));
});

test("relais : la liste ignore les fichiers dont le nom ne passe pas la liste blanche (majuscules, points, noms réservés)", () => {
  const { d } = caseDir(), relay = make(real, d);
  relay.handle(okSave({ doc: level("perso-ok-01") }));
  for (const f of ["PERSO-UP.json", "perso-a.b.json", "perso-con.json", "perso-x.JSON", ".perso-y.json", "perso-z.json.tmp", "perso-é.json"]) { try { fs.writeFileSync(path.join(d, f), "{}"); } catch (_) { /* nom refusé par ce système : rien à lister */ } }
  assert.deepEqual(relay.handle({ method: "GET", url: `${RELAY_PREFIX}/list`, headers: {} }).json.levels.map((l) => l.id), ["perso-ok-01"]);
});

test("relais : casse des noms (Windows l'ignore, Linux non) : un fichier d'une autre casse n'est ni lu ni remplacé", () => {
  const { d } = caseDir(), relay = make(real, d);
  fs.writeFileSync(path.join(d, "PERSO-CASSE-01.json"), "à la main");
  const insensitive = fs.existsSync(path.join(d, "perso-casse-01.json"));          // vrai sous Windows (et macOS), faux sous Linux
  assert.equal(relay.handle({ method: "GET", url: `${RELAY_PREFIX}/level/perso-casse-01`, headers: {} }).status, 404);
  const w = relay.handle(okSave({ doc: level("perso-casse-01"), replace: true, mtime: fs.statSync(path.join(d, "PERSO-CASSE-01.json")).mtimeMs }));
  if (insensitive) { assert.equal(w.status, 409); assert.equal(w.json.code, "case"); }
  else assert.equal(w.status, 200);
  assert.equal(fs.readFileSync(path.join(d, "PERSO-CASSE-01.json"), "utf8"), "à la main");
});

test("relais : niveau invalide jamais écrit (message du chargeur renvoyé) ; demande sans niveau ; trop long", () => {
  const dir = freshDir();
  const r = make(real, dir).handle(okSave({ doc: emptyLevel("perso-vide-01") }));
  assert.equal(r.status, 422);
  assert.match(r.json.error, /Niveau invalide, rien n'a été écrit/);
  assert.equal(make(real, dir).handle({ ...okSave({}), body: "{pas du json" }).status, 400);
  assert.equal(make(real, dir).handle(okSave({ doc: [1] })).status, 400);
  assert.equal(make(real, dir, { maxChars: 100 }).handle(okSave({ doc: level() })).status, 413);
  assert.deepEqual(files(dir), []);
});

test("relais : aucun écrasement sans confirmation ; refus si le fichier a changé depuis sa lecture ; sans ces gardes il serait écrasé", async () => {
  const dir = freshDir(), relay = make(real, dir), f = path.join(dir, "perso-essai-01.json");
  assert.equal(relay.handle(okSave({ doc: level() })).status, 200);
  const first = fs.readFileSync(f, "utf8"), mtime = fs.statSync(f).mtimeMs;
  const other = level("perso-essai-01", { name: "Autre" });
  const ex = relay.handle(okSave({ doc: other }));
  assert.equal(ex.status, 409);
  assert.equal(ex.json.code, "exists");
  assert.equal(ex.json.name, "Essai");
  assert.equal(ex.json.mtime, mtime);
  assert.equal(fs.readFileSync(f, "utf8"), first);
  const ch = relay.handle(okSave({ doc: other, replace: true, mtime: mtime + 1 }));
  assert.equal(ch.status, 409);
  assert.equal(ch.json.code, "changed");
  assert.equal(relay.handle(okSave({ doc: other, replace: true })).json.code, "changed", "remplacer sans date = refusé");
  assert.equal(fs.readFileSync(f, "utf8"), first);
  const ok = relay.handle(okSave({ doc: other, replace: true, mtime }));
  assert.equal(ok.status, 200);
  assert.equal(ok.json.replaced, true);
  assert.equal(fs.readFileSync(f, "utf8"), formatLevel(other));
  assert.deepEqual(files(dir), ["perso-essai-01.json"]);
  // Défauts réintroduits.
  const m1 = await mutantRelay("ecrasement", "if (st && msg.replace !== true) return", "if (false) return");
  const d1 = freshDir();
  make(m1, d1).handle(okSave({ doc: level() }));
  const r1 = make(m1, d1).handle(okSave({ doc: other }));
  assert.notEqual(r1.json.code, "exists", "sans la garde, plus de demande de confirmation (le test le voit)");
  assert.equal(r1.json.code, "changed", "le fichier reste protégé par la garde de date (double protection)");
  assert.equal(fs.readFileSync(path.join(d1, "perso-essai-01.json"), "utf8"), formatLevel(level()));
  const m2 = await mutantRelay("date", "if (st && msg.mtime !== st.mtimeMs) return", "if (false) return");
  const d2 = freshDir();
  make(m2, d2).handle(okSave({ doc: level() }));
  assert.equal(make(m2, d2).handle(okSave({ doc: other, replace: true, mtime: 1 })).status, 200, "sans la garde, écrasé malgré un fichier changé");
});

test("relais : la cible qui n'est pas un fichier ordinaire (dossier, lien) n'est jamais remplacée", async (t) => {
  const dir = freshDir();
  fs.mkdirSync(path.join(dir, "perso-essai-01.json"));
  const r = make(real, dir).handle(okSave({ doc: level(), replace: true, mtime: 0 }));
  assert.equal(r.status, 409);
  assert.equal(r.json.code, "not-file");
  assert.ok(fs.statSync(path.join(dir, "perso-essai-01.json")).isDirectory());
  const dir2 = freshDir(), outside = path.join(TMP, `dehors-${n}.json`);
  fs.writeFileSync(outside, "dehors");
  try { fs.symlinkSync(outside, path.join(dir2, "perso-lien-01.json"), "file"); } catch (_) { t.diagnostic("lien symbolique impossible ici (droits Windows) : cas du lien non vérifié"); return; }
  const r2 = make(real, dir2).handle(okSave({ doc: level("perso-lien-01"), replace: true, mtime: fs.lstatSync(path.join(dir2, "perso-lien-01.json")).mtimeMs }));
  assert.equal(r2.status, 409);
  assert.equal(fs.readFileSync(outside, "utf8"), "dehors");
});

test("relais : lecture (liste, niveau) permise depuis le réseau ; ignore ce qui n'est pas un niveau perso ; méthodes et adresses inconnues refusées", () => {
  const dir = freshDir(), relay = make(real, dir);
  assert.deepEqual(make(real, path.join(TMP, "absent")).handle({ method: "GET", url: `${RELAY_PREFIX}/list`, remote: "192.168.1.20", headers: {} }).json.levels, []);
  relay.handle(okSave({ doc: level("perso-b-01") }));
  relay.handle(okSave({ doc: level("perso-a-01") }));
  fs.writeFileSync(path.join(dir, "relais-01.json"), "{}");
  fs.writeFileSync(path.join(dir, ".perso-x-01.json.tmp"), "{}");
  fs.writeFileSync(path.join(dir, "LISEZMOI.md"), "x");
  const list = relay.handle({ method: "GET", url: `${RELAY_PREFIX}/list`, remote: "192.168.1.20", headers: {} });
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.levels.map((l) => [l.id, l.name]), [["perso-a-01", "Essai"], ["perso-b-01", "Essai"]]);
  const rd = relay.handle({ method: "GET", url: `${RELAY_PREFIX}/level/perso-a-01`, remote: "192.168.1.20", headers: {} });
  assert.equal(rd.status, 200);
  assert.equal(rd.text, formatLevel(level("perso-a-01")));
  assert.equal(Number(rd.headers["x-klone-mtime"]), fs.statSync(path.join(dir, "perso-a-01.json")).mtimeMs);
  assert.equal(relay.handle({ method: "GET", url: `${RELAY_PREFIX}/level/perso-z-01`, headers: {} }).status, 404);
  assert.equal(relay.handle({ method: "GET", url: `${RELAY_PREFIX}/level/..%2Fx`, headers: {} }).status, 400);
  assert.equal(relay.handle({ method: "GET", url: `${RELAY_PREFIX}/level/%E0%A4%A`, headers: {} }).status, 400);
  assert.equal(relay.handle({ method: "GET", url: `${RELAY_PREFIX}/save`, headers: {} }).status, 405);
  assert.equal(relay.handle({ method: "POST", url: `${RELAY_PREFIX}/list`, headers: {} }).status, 405);
  assert.equal(relay.handle({ method: "DELETE", url: `${RELAY_PREFIX}/level/perso-a-01`, headers: {} }).status, 405, "aucune suppression");
  assert.equal(relay.handle({ method: "GET", url: `${RELAY_PREFIX}/autre`, headers: {} }).status, 404);
  assert.ok(fs.existsSync(path.join(dir, "perso-a-01.json")));
});

test("relais branché sur un vrai serveur HTTP (127.0.0.1) : écriture, corps trop gros, adresses hors relais laissées au serveur", async () => {
  const dir = freshDir(), mw = relayMiddleware(make(real, dir));
  let passed = 0;
  const server = http.createServer((req, res) => mw(req, res, () => { passed++; res.statusCode = 299; res.end(); }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const send = (p, method, headers, body) => new Promise((resolve, reject) => {
    const q = http.request({ host: "127.0.0.1", port, path: p, method, headers }, (res) => { let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => resolve({ status: res.statusCode, text: t })); });
    q.on("error", reject);
    if (body) q.write(body);
    q.end();
  });
  try {
    const h = { host: `localhost:${port}`, origin: `http://localhost:${port}`, "x-klone-editor": "1", "content-type": "application/json" };
    const ok = await send(`${RELAY_PREFIX}/save`, "POST", h, JSON.stringify({ doc: level() }));
    assert.equal(ok.status, 200, ok.text);
    assert.equal(JSON.parse(ok.text).ok, true);
    const big = await send(`${RELAY_PREFIX}/save`, "POST", h, "x".repeat(MAX_BODY_BYTES + 10));
    assert.equal(big.status, 413);
    const other = await send("/index.html", "GET", {});
    assert.equal(other.status, 299);
    assert.equal(passed, 1);
    assert.deepEqual(files(dir), ["perso-essai-01.json"]);
  } finally { server.close(); }
});

// VOIR SUR TÉLÉPHONE (étape 5, 21/12/2026) : les adresses du PC ne sont données qu'à une demande venant de ce PC.
test("adresses du PC (Voir sur téléphone) : depuis ce PC seulement ; défaut réintroduit (réseau accepté) vu", async () => {
  const req = (remote) => ({ method: "GET", url: `${RELAY_PREFIX}/address`, remote, headers: {} });
  const extra = { addresses: () => ["192.168.1.10"] };
  const r = make(real, freshDir(), extra);
  const here = r.handle(req("127.0.0.1"));
  assert.equal(here.status, 200); assert.deepEqual(here.json.addresses, ["192.168.1.10"]);
  assert.equal(r.handle(req("192.168.1.20")).status, 403, "depuis le réseau : refusé");
  assert.equal(r.handle({ ...req("127.0.0.1"), method: "POST" }).status, 405);
  const m = await mutantRelay("adresses-reseau", `if (!LOOPBACK.has(req.remote)) return refuse(403, "Adresses du PC`, `if (false) return refuse(403, "Adresses du PC`);
  assert.equal(make(m, freshDir(), extra).handle(req("192.168.1.20")).status, 200, "le défaut donnerait les adresses au réseau");
});
