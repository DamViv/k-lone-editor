import { defineConfig } from "vite";

// Configuration Vite de l'ÉDITEUR PC CONSTRUIT (docs/ETUDE-EDITEUR.md §7.3, §9 choix 8) : `npm run editor:build`
// fabrique dist-editor/ (ignoré par git), une page qui marche SANS serveur (ouvrir un fichier, enregistrer par
// téléchargement, texte copié / collé, brouillon local). Pas de relais d'écriture ici (aucun greffon), et le code
// réservé au développement (import.meta.env.DEV) disparaît : contrôlé par tools/check-dist.mjs.
// - base "./" : chemins RELATIFS, pour marcher sous un sous-chemin (ex. /k-lone/) ou ouverte depuis le disque.
// - la page editor.html est écrite sous le nom index.html (adresse du dossier = l'éditeur), avec le JS et le CSS
//   INTÉGRÉS dans la page : ouverte depuis le disque (file://), Chrome et Edge refusent de charger un script module
//   externe ; un script intégré, lui, marche. Un seul fichier = aussi plus simple à publier.
const asSingleIndex = {
  name: "k-lone-editor-single-index",
  enforce: "post",
  generateBundle(_, bundle) {
    const html = Object.values(bundle).find((f) => f.fileName === "editor.html");
    if (!html) return;
    let page = String(html.source);
    for (const [key, f] of Object.entries(bundle)) {
      if (f.type === "chunk" && page.includes(`./${f.fileName}`)) {
        const tag = new RegExp(`<script[^>]*src="\\./${f.fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*></script>`);
        page = page.replace(tag, () => `<script type="module">${f.code.replace(/<\/script/gi, "<\\/script")}</script>`);
        delete bundle[key];
      } else if (f.type === "asset" && f.fileName.endsWith(".css") && page.includes(`./${f.fileName}`)) {
        const tag = new RegExp(`<link[^>]*href="\\./${f.fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`);
        page = page.replace(tag, () => `<style>${String(f.source)}</style>`);
        delete bundle[key];
      }
    }
    html.source = page;
    html.fileName = "index.html";
  },
};

export default defineConfig({
  base: "./",
  plugins: [asSingleIndex],
  build: {
    outDir: "dist-editor",
    emptyOutDir: true,
    target: "es2020",
    assetsInlineLimit: 0,
    rollupOptions: { input: "editor.html" },
  },
});
