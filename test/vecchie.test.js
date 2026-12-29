'use strict';
// node --test   — the copy of the pages for old WebViews (docs/android-7.md) still matches the pages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');

const WWW = path.join(__dirname, '../app/src/main/assets/www');
const leggi = n => fs.readFileSync(path.join(WWW, n), 'utf8');
const pagine = html => /data-pagine="([^"]+)"/.exec(leggi(html))[1].split(' ');

test('every page the loader can ask for has an up-to-date translated copy', () => {
    for (const nome of new Set([...pagine('index.html'), ...pagine('voce.html')])) {
        const impronta = createHash('sha256').update(leggi(nome)).digest('hex');
        const testa = leggi(`vecchie/${nome}`).split('\n', 1)[0];
        assert.ok(testa.includes(`sha256 ${impronta}`), `${nome} è cambiata: rifare strumenti/vecchie.mjs`);
    }
});

test('the translated copy keeps none of the syntax Chrome 55 refuses', () => {
    for (const nome of fs.readdirSync(path.join(WWW, 'vecchie')).filter(n => n.endsWith('.js'))) {
        const senzaTesti = leggi(`vecchie/${nome}`).replace(/\/\/.*$/gm, '');
        for (const [cosa, re] of [['?.', /[\w)\]]\?\.[\w([]/], ['??', /\?\?/], ['||=', /(\|\||&&)=/], ['\\p{', /\\p\{/], ['catch {', /catch\s*\{/]]) {
            assert.ok(!re.test(senzaTesti), `${nome} contiene ancora ${cosa}`);
        }
    }
});

test('the loader and the helpers are written for any WebView', () => {
    for (const nome of ['avvio.js', 'vecchie/aiuti.js']) {
        assert.ok(!/=>|\bconst\b|\blet\b|`|\?\.|\?\?/.test(leggi(nome).replace(/\/\/.*$/gm, '').replace(/'[^'\n]*'/g, "''")), nome);
    }
});

// The loader on a pretend page: which files it asks for, with and without the modern features.
function carica(html, { vecchia }) {
    const scritto = [];
    const ctx = vm.createContext({
        document: { currentScript: { getAttribute: () => /data-pagine="([^"]+)"/.exec(leggi(html))[1] }, write: t => scritto.push(t) },
    });
    if (vecchia) vm.runInContext('Object.hasOwn = undefined', ctx);
    vm.runInContext(leggi('avvio.js'), ctx);
    return [...scritto.join('').matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]);
}

test('a current WebView loads the pages as they are, an old one the translated copy', () => {
    assert.deepEqual(carica('index.html', { vecchia: false }), ['conflitti.js', 'catalogo.js', 'spesa.js', 'app.js']);
    assert.deepEqual(carica('index.html', { vecchia: true }),
        ['vecchie/vecchie.css', 'vecchie/aiuti.js', 'vecchie/conflitti.js', 'vecchie/catalogo.js', 'vecchie/spesa.js', 'vecchie/app.js']);
    assert.deepEqual(carica('voce.html', { vecchia: true }).slice(2), ['vecchie/catalogo.js', 'vecchie/spesa.js', 'vecchie/voce.js', 'vecchie/voce-pagina.js']);
    for (const f of carica('index.html', { vecchia: true }).concat(carica('voce.html', { vecchia: true }))) assert.ok(fs.existsSync(path.join(WWW, f)), f);
});

test('the helpers give an old WebView what the pages use', () => {
    const ctx = vm.createContext({ window: {} });
    // As on Chrome 55: none of these exist.
    vm.runInContext(`for (const [o, n] of [[Object, 'fromEntries'], [Object, 'hasOwn'], [Array.prototype, 'at'], [String.prototype, 'at'],
        [Array.prototype, 'flat'], [Array.prototype, 'flatMap'], [String.prototype, 'padStart'], [String.prototype, 'padEnd'],
        [String.prototype, 'matchAll']]) delete o[n];`, ctx);
    vm.runInContext(leggi('vecchie/aiuti.js'), ctx);
    const r = c => JSON.parse(vm.runInContext(`JSON.stringify(${c})`, ctx));
    assert.deepEqual(r(`Object.fromEntries([['a', 1], ['b', 2]])`), { a: 1, b: 2 });
    assert.deepEqual(r(`Object.fromEntries(new Map([['a', 1]]))`), { a: 1 });
    assert.deepEqual(r(`[Object.hasOwn({ a: 1 }, 'a'), Object.hasOwn({}, 'toString')]`), [true, false]);
    assert.deepEqual(r(`[[1, 2, 3].at(-1), [1, 2, 3].at(0), [].at(-1) === undefined]`), [3, 1, true]);
    assert.deepEqual(r(`[[1, [2, [3]]].flat(), [1, 2].flatMap(x => [x, x * 10])]`), [[1, 2, [3]], [1, 10, 2, 20]]);
    assert.deepEqual(r(`['7'.padStart(2, '0'), '12'.padStart(2, '0'), 'a'.padEnd(3, 'xy')]`), ['07', '12', 'axy']);
    assert.deepEqual(r(`[...'<c a>1</c><c b>2</c>'.matchAll(/<c ([a-z])>(\\d)<\\/c>/g)].map(([, x, y]) => x + y)`), ['a1', 'b2']);
});
