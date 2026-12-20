import { defineConfig } from "vite";
import { editorRelay } from "./tools/editor-relay/plugin.mjs";

// Configuration Vite de l'APPLICATION (le jeu, emballé dans l'APK).
// - base "./" : chemins relatifs, INDISPENSABLE pour Capacitor (les fichiers
//   sont servis depuis le disque du téléphone, pas depuis la racine d'un site).
// - target "es2020" : WebView Android récente, pas besoin de transpiler plus bas.
// - host true : permet de tester depuis le téléphone sur le même Wi-Fi.
// - build : SEULEMENT index.html (aucune autre entrée) : l'éditeur PC (editor.html, editor/) et les bancs (bench/)
//   sont servis par `npm run dev` mais n'entrent jamais dans dist/ (contrôlé par tools/check-dist.mjs et
//   tests/editor-boundary.test.js). L'éditeur PC se construit à part : vite.editor.config.js.
// - editorRelay : relais d'écriture de l'éditeur PC vers levels/perso/, en DÉVELOPPEMENT seulement (apply "serve").
export default defineConfig({
  base: "./",
  server: { host: true, port: 5173 },
  plugins: [editorRelay()],
  build: {
    outDir: "dist",
    target: "es2020",
    assetsInlineLimit: 0,
  },
});
