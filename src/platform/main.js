// Point d'entrée du jeu : navigateur ET application Android (Capacitor).
// Les niveaux sont des fichiers JSON embarqués dans le build par Vite (import.meta.glob) : fonctionnement 100 % hors ligne.
// Ajouter un niveau : déposer levels/<id>.json et ajouter son id dans levels/campaign.json.
import { registerPlugin } from "@capacitor/core";
import campaign from "../../levels/campaign.json";
import { boot } from "./boot.js";

// Tous les fichiers levels/<nom>-NN.json (le fichier d'ordre campaign.json n'en fait pas partie).
const files = import.meta.glob("../../levels/*-[0-9][0-9].json", { eager: true, import: "default" });
const byId = {};
for (const json of Object.values(files)) byId[json.id] = json;

const order = campaign.order.filter((id) => {
  if (!byId[id]) console.warn("campaign.json : niveau introuvable :", id);
  return !!byId[id];
});

// Au démarrage : l'écran de sélection des niveaux (on y voit la campagne et sa progression).
boot({ window, document }, byId, { order, registerPlugin });
