// ÉDITEUR PC SEULEMENT : dessin d'un QR code (bibliothèque uqr, licence MIT, d'après le générateur de Project Nayuki).
// Ce fichier n'est importé que par editor/main.js : la bibliothèque n'entre JAMAIS dans l'application (dist/, l'APK) ;
// tools/check-dist.mjs vérifie que la chaîne témoin ci-dessous n'y figure pas.
/*! uqr 0.1.3 (QR code) : licence MIT. MIT License

Copyright (c) Project Nayuki
Copyright (c) 2023 Anthony Fu <https://github.com/antfu>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE. */
import { encode } from "uqr";

/** Chaîne témoin du code QR de l'éditeur PC (doit être absente de dist/). */
export const QR_MARKER = "__klone-qr-pc";

/**
 * Dessine `text` en QR code dans le canvas : modules noirs sur fond blanc, marge de 4 modules (la norme), correction
 * d'erreurs L (7 %, la plus basse : QR moins dense, donc plus lisible sur un écran, qui ne s'abîme pas), pixels entiers par module (net à l'écran).
 * @param {HTMLCanvasElement} canvas
 * @param {string} text
 * @param {number} maxPx Côté maximal du dessin, en pixels CSS.
 * @returns {{version:number, modules:number, px:number}} version du QR (1 à 40), modules par côté, côté dessiné
 */
export function drawQr(canvas, text, maxPx) {
  const qr = encode(text, { ecc: "L", border: 4 });
  const n = qr.size, dpr = window.devicePixelRatio || 1;
  const cell = Math.max(1, Math.floor((maxPx * dpr) / n));
  canvas.width = canvas.height = n * cell;
  canvas.style.width = canvas.style.height = (n * cell) / dpr + "px";
  canvas.dataset.marker = QR_MARKER;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, n * cell, n * cell);
  g.fillStyle = "#000";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.data[y][x]) g.fillRect(x * cell, y * cell, cell, cell);
  return { version: qr.version, modules: n, px: (n * cell) / dpr };
}
