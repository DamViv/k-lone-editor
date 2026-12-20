// OUTIL DE DÉVELOPPEMENT : liste (et refige sur demande) les hashes de référence (« golden ») qui ont changé.
// Politique de test du 13/12/2026 : un hash se refige avec cette commande, qui LISTE ce qui a changé ; la preuve du premier
// tick de divergence n'est exigée que pour l'ensemble de référence (voir tools/divergence.mjs).
//
// Usage (PowerShell) :
//   node tools/golden.mjs                         liste les hashes qui ne correspondent plus (ne modifie rien)
//   node tools/golden.mjs --write --why "raison"  remplace chaque valeur et écrit la raison en commentaire au-dessus
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const write = process.argv.includes("--write");
const wi = process.argv.indexOf("--why");
const why = wi > 0 ? process.argv[wi + 1] : "";
if (write && !why) { console.error("--write demande --why \"raison du changement\""); process.exit(2); }

let out;
try { out = execFileSync(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern=golden", "tests/"], { encoding: "utf8", maxBuffer: 64 << 20 }); }
catch (e) { out = e.stdout || ""; }

// Blocs TAP « not ok » : nom, emplacement, valeur attendue, valeur obtenue.
const fails = [];
const lines = out.split(/\r?\n/);
for (let i = 0; i < lines.length; i++) {
  const m = /^\s*not ok \d+ - (.*)$/.exec(lines[i]);
  if (!m) continue;
  const f = { name: m[1] };
  for (let j = i + 1; j < lines.length && !/^\s*(not )?ok \d+ /.test(lines[j]); j++) {
    const loc = /location: '(.*):\d+:\d+'/.exec(lines[j]); if (loc) f.file = loc[1].replace(/\\\\/g, "\\");
    const ex = /^\s*expected: (\d+)\s*$/.exec(lines[j]); if (ex) f.expected = ex[1];
    const ac = /^\s*actual: (\d+)\s*$/.exec(lines[j]); if (ac) f.actual = ac[1];
  }
  if (f.file && f.expected && f.actual) fails.push(f);
}

if (!fails.length) { console.log("Aucun hash de référence n'a changé."); process.exit(0); }
const today = new Date().toISOString().slice(0, 10);
for (const f of fails) {
  const rel = f.file.replace(/^.*[\\/]tests[\\/]/, "tests/");
  let note = "";
  if (write) {
    const src = fs.readFileSync(f.file, "utf8"), eol = src.includes("\r\n") ? "\r\n" : "\n";
    const re = new RegExp(`^(.*=\\s*)${f.expected}(;.*)$`, "m");
    const hits = src.split(/\r?\n/).filter((l) => new RegExp(`=\\s*${f.expected};`).test(l)).length;
    if (hits !== 1) note = `  (NON MODIFIÉ : la valeur apparaît ${hits} fois)`;
    else {
      const next = src.replace(re, (line, a, b) => `// ${today} (tools/golden.mjs) : ${why} : ${f.expected} -> ${f.actual}.${eol}${a}${f.actual}${b}`);
      fs.writeFileSync(f.file, next); note = "  (refigé)";
    }
  }
  console.log(`${rel} : « ${f.name} » : ${f.expected} -> ${f.actual}${note}`);
}
if (!write) { console.log(`${fails.length} hash(es) à refiger. Relancer avec --write --why "raison".`); process.exitCode = 1; }
