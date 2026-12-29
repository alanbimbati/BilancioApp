#!/usr/bin/env node
// Translates the pages for the WebViews that do not understand them (Android 7 ships Chrome 55): see docs/android-7.md.
//   ESBUILD=/path/to/esbuild node strumenti/vecchie.mjs
// Downloads nothing. The result is kept in the repository, so the Android build needs no Node.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WWW = path.join(path.dirname(fileURLToPath(import.meta.url)), '../app/src/main/assets/www');
const PAGINE = ['conflitti.js', 'catalogo.js', 'spesa.js', 'app.js', 'voce.js', 'voce-pagina.js'];
const esbuild = process.env.ESBUILD;
if (!esbuild) {
    console.error('Indica esbuild: ESBUILD=/percorso/di/esbuild node strumenti/vecchie.mjs');
    process.exit(2);
}

// Chrome 55 has no Unicode classes in regular expressions and esbuild cannot rewrite them: the Latin ranges
// are enough for Italian words. Both are used inside [...] or stand alone, as checked below.
const classi = testo => testo
    .replaceAll('[\\p{L}]', '[A-Za-z\\u00C0-\\u024F]')
    .replaceAll('/\\p{M}/gu', '/[\\u0300-\\u036f]/g')
    // Android 7 has no glyph for the bitcoin sign (2017): the baht sign, long used in its place, is in every font.
    .replaceAll('₿', '฿');

for (const nome of PAGINE) {
    const sorgente = fs.readFileSync(path.join(WWW, nome), 'utf8');
    const adatta = classi(sorgente);
    if (adatta.includes('\\p{')) throw new Error(`${nome}: una classe Unicode che non so tradurre`);
    const tradotta = execFileSync(esbuild, ['--target=chrome55', '--loader=js', '--charset=utf8', '--log-level=warning'],
        { input: adatta, encoding: 'utf8', maxBuffer: 64 << 20 });
    if (/new RegExp\("[^"]*", "[a-z]*[su][a-z]*"\)/.test(tradotta) && !/new RegExp\(/.test(sorgente)) {
        throw new Error(`${nome}: un'espressione regolare che Chrome 55 non capisce`);
    }
    const impronta = createHash('sha256').update(sorgente).digest('hex');
    fs.writeFileSync(path.join(WWW, 'vecchie', nome),
        `// Tradotta da ../${nome} con strumenti/vecchie.mjs: non modificare a mano. sha256 ${impronta}\n${tradotta}`);
    console.log(`${nome}: ${sorgente.length} → ${tradotta.length} caratteri`);
}
