// Greffon Vite qui branche le RELAIS D'ÉCRITURE de l'éditeur PC (relay.mjs) sur le serveur de DÉVELOPPEMENT seulement :
// `apply: "serve"` = jamais appliqué par `vite build` (ni dist/ ni dist-editor/ ne le contiennent ; contrôlé).

import path from "node:path";
import { createRelay, relayMiddleware } from "./relay.mjs";
import { formatLevel, isPersoId, MAX_LEVEL_CHARS } from "../../src/editor/core/io.js";
import { checkLevel } from "../../src/editor/core/status.js";

/** Dossier des niveaux écrits par l'éditeur (relatif à la racine du projet ; ETUDE-EDITEUR §7.5). */
export const PERSO_DIR = "levels/perso";

/**
 * Greffon Vite du relais.
 * @param {{dir?:string}} [opts]
 * @returns {Object}
 */
export function editorRelay(opts = {}) {
  const dir = opts.dir || PERSO_DIR;
  return {
    name: "k-lone-editor-relay",
    apply: "serve",
    configureServer(server) {
      const relay = createRelay({
        dir: path.resolve(server.config.root, dir), shownDir: dir,
        validate: (doc) => checkLevel(doc).errors, format: formatLevel, idOk: isPersoId, maxChars: MAX_LEVEL_CHARS,
      });
      server.middlewares.use(relayMiddleware(relay));
    },
  };
}
