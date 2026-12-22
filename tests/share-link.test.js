// LIEN D'IMPORT PAR QR CODE (src/editor/core/share.js, src/platform/native.js) : aller-retour identique, liens tronqués
// ou abîmés refusés, tailles excessives refusées, câblage Android. Niveaux construits EN MÉMOIRE (aucun niveau de levels/).
import test from "node:test";
import assert from "node:assert/strict";
import { makeLevelLink, readLevelLink, encodeLevelData, isLevelLink, crc32Hex, LINK_PREFIX, QR_MAX_CHARS, LINK_MAX_INFLATED } from "../src/editor/core/share.js";
import { compactLevel } from "../src/editor/core/io.js";
import { createLinkHandler, installNative } from "../src/platform/native.js";

/** Petit niveau en mémoire (nom accentué, solution déclarée) : seul son texte compte ici. */
const room = (extra = {}) => ({
  id: "perso-qr-essai", name: "Salle « QR » é→✓", width: 640, height: 360,
  terrain: [{ x: 0, y: 320, w: 640, h: 40 }], traps: [], plates: [], checkpoints: [],
  spawn: { x: 40, y: 280 }, exit: { x: 580, y: 280, w: 30, h: 40 },
  declaredSolution: [[1, 40], [3, 12], [0, 5]], designNotes: "garde tout", inconnu: { a: [1, 2] }, ...extra,
});

/** Lien fabriqué à la main (données et contrôle choisis), pour les cas que makeLevelLink ne produit jamais. */
const deflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const handLink = async (bytes) => LINK_PREFIX + b64url(await deflate(bytes)) + "&c=" + crc32Hex(bytes);

test("lien QR : aller-retour IDENTIQUE au texte compact (solution déclarée, accents, champs inconnus, ordre des clés)", async () => {
  const doc = room();
  const r = await makeLevelLink(doc);
  assert.equal(r.ok, true);
  assert.ok(r.link.startsWith(LINK_PREFIX) && isLevelLink(r.link));
  assert.match(r.link, /^klone:\/\/import\?d=[A-Za-z0-9_-]+&c=[0-9a-f]{8}$/, "base64url sans « = », contrôle en hexadécimal");
  const back = await readLevelLink(r.link);
  assert.equal(back.ok, true);
  assert.equal(back.text, compactLevel(doc), "le texte relu est exactement le texte compact");
  assert.deepEqual(JSON.parse(back.text).declaredSolution, doc.declaredSolution);
  assert.equal(crc32Hex(new TextEncoder().encode("123456789")), "cbf43926", "CRC-32 standard (valeur de contrôle connue)");
});

test("lien QR : TOUT lien tronqué est refusé (chaque longueur, données puis contrôle)", async () => {
  const { link } = await makeLevelLink(room());
  for (let n = 0; n < link.length; n++) assert.equal((await readLevelLink(link.slice(0, n))).ok, false, `tronqué à ${n}`);
  const cut = link.indexOf("&c="), tail = link.slice(cut);
  for (let n = LINK_PREFIX.length + 1; n < cut; n++) assert.equal((await readLevelLink(link.slice(0, n) + tail)).ok, false, `données tronquées à ${n}, contrôle intact`);
});

test("lien QR : un caractère changé est refusé partout ; défaut réintroduit : SANS le contrôle c, des liens abîmés donnaient un autre niveau valide", async () => {
  const doc = room(), { link } = await makeLevelLink(doc);
  const start = LINK_PREFIX.length;
  let slipThrough = null;                                             // un abîmé qui se décompresse en JSON lisible
  for (let i = start; i < link.length; i++) for (const ch of ["A", "z", "5", "_", "-", "0"]) {
    if (link[i] === ch) continue;
    const bad = link.slice(0, i) + ch + link.slice(i + 1);
    assert.equal((await readLevelLink(bad)).ok, false, `position ${i} → ${ch}`);
    if (!slipThrough && i < link.indexOf("&c=")) {
      const d = bad.slice(start, bad.indexOf("&c="));
      try {
        const raw = new Uint8Array(await new Response(new Blob([Buffer.from(d, "base64url")]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
        const t = new TextDecoder("utf-8", { fatal: true }).decode(raw);
        if (t !== compactLevel(doc)) { JSON.parse(t); slipThrough = raw; }
      } catch (_) { /* refusé de toute façon */ }
    }
  }
  assert.ok(slipThrough, "il existe des abîmés qui restent du JSON valide (le deflate brut ne contrôle rien)");
  const resealed = LINK_PREFIX + b64url(await deflate(slipThrough)) + "&c=" + crc32Hex(slipThrough);
  assert.equal((await readLevelLink(resealed)).ok, true, "avec un contrôle recalculé, ce texte passerait : c'est bien c qui le refuse");
});

test("lien QR : formes refusées (schéma, hôte, paramètres, alphabet, remplissage, bits de reste, UTF-8 invalide)", async () => {
  const { link } = await makeLevelLink(room());
  const d = link.slice(LINK_PREFIX.length, link.indexOf("&c=")), c = link.slice(link.indexOf("&c=") + 3);
  const refused = [
    undefined, 42, "", "https://example.com/?d=" + d + "&c=" + c, "klone://autre?d=" + d + "&c=" + c,
    "klone://import?d=" + d, "klone://import?c=" + c + "&d=" + d, link + "&x=1", link + "#f",
    "klone://import?d=&c=" + c, "klone://import?d=" + d + "=&c=" + c, "klone://import?d=" + d + "+&c=" + c,
    "klone://import?d=" + d + "&c=" + c.slice(0, 7), "klone://import?d=" + d + "&c=zzzzzzzz",
  ];
  for (const u of refused) assert.equal((await readLevelLink(u)).ok, false, String(u));
  assert.equal((await readLevelLink(" " + link.replace("klone://import", "KLONE://IMPORT/") + " ")).ok, true, "schéma en majuscules, « / » final et espaces : acceptés");
  // bits de reste non nuls : même octets, écriture non canonique
  const two = Buffer.from([0xab]).toString("base64url");              // « qw » : 1 octet, 4 bits de reste nuls
  assert.equal(two, "qw");
  assert.equal((await readLevelLink("klone://import?d=qx&c=00000000")).ok, false);
  const badUtf8 = Uint8Array.from([0x7b, 0xff, 0x7d]);                 // « {?} » avec un octet impossible en UTF-8
  const r = await readLevelLink(await handLink(badUtf8));
  assert.equal(r.ok, false); assert.match(r.error, /illisible/);
});

test("lien QR : tailles excessives refusées (niveau trop gros pour un QR → « Copier le texte » ; bombe de décompression ; données trop longues)", async () => {
  // texte peu compressible : nombres pseudo-aléatoires déterministes
  let x = 12345; const noise = []; for (let i = 0; i < 1600; i++) { x = (x * 1103515245 + 12345) % 2147483648; noise.push(x % 100000); }
  const big = await makeLevelLink(room({ designNotes: noise.join(",") }));
  assert.equal(big.ok, false);
  assert.ok(big.chars > QR_MAX_CHARS);
  assert.match(big.error, /Copier le texte/);
  // juste à la borne de décompression : accepté ; un octet de plus : refusé
  const atMax = new Uint8Array(LINK_MAX_INFLATED).fill(32);
  assert.equal((await readLevelLink(await handLink(atMax))).ok, true, "exactement la borne");
  const over = new Uint8Array(LINK_MAX_INFLATED + 1).fill(32);
  const bomb = await handLink(over);
  assert.ok(bomb.length < 400, "un lien court qui se décompresse en plus de la borne");
  const rb = await readLevelLink(bomb);
  assert.equal(rb.ok, false); assert.match(rb.error, /trop gros/);
  assert.equal((await readLevelLink(LINK_PREFIX + "A".repeat(QR_MAX_CHARS + 4) + "&c=00000000")).ok, false, "données plus longues que le plus gros QR");
  const { data } = await encodeLevelData(room());
  assert.ok(data.length <= QR_MAX_CHARS);
});

test("Android : seuls les liens klone://import vont à l'application ; un même lien en double rapproché n'est traité qu'une fois, rescanné plus tard il l'est", () => {
  const seen = []; let t = 0;
  const app = { importFromLink: (u) => { seen.push(u); return Promise.resolve("imported"); } };
  const onLink = createLinkHandler({ app, now: () => t, sameWindowMs: 5000 });
  assert.equal(onLink("https://exemple.fr"), null); assert.equal(onLink(undefined), null);
  onLink("klone://import?d=a&c=b"); t = 100; onLink("klone://import?d=a&c=b");
  assert.equal(seen.length, 1, "lancement : getLaunchUrl puis appUrlOpen du même lien");
  t = 6000; onLink("klone://import?d=a&c=b"); assert.equal(seen.length, 2, "rescanné plus tard : traité");
  onLink("klone://import?d=b&c=b"); assert.equal(seen.length, 3, "autre lien : traité");
});

test("Android : installNative écoute appUrlOpen et lit le lien de lancement (getLaunchUrl)", async () => {
  const handlers = {}, seen = [];
  const win = Object.assign(new EventTarget(), { KeyboardEvent: class extends Event {} });
  const plugins = { App: { addListener: (n, f) => { handlers[n] = f; }, exitApp() {}, getLaunchUrl: () => Promise.resolve({ url: "klone://import?d=x&c=1" }) } };
  const app = { getMode: () => "play", isMenuOpen: () => true, openMenu() {}, toast() {}, importFromLink: (u) => { seen.push(u); return Promise.resolve("busy"); } };
  installNative(win, plugins, app, { flush() {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(seen, ["klone://import?d=x&c=1"], "lien de lancement transmis");
  handlers.appUrlOpen({ url: "klone://import?d=y&c=2" });
  handlers.appUrlOpen({ url: "https://autre" });
  assert.deepEqual(seen, ["klone://import?d=x&c=1", "klone://import?d=y&c=2"]);
});
