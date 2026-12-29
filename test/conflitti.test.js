'use strict';
// node --test   — runs the real app.js on an invented folder held in memory; no phone and no real data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// PAGINE=vecchie runs the same tests on the copy translated for old WebViews, with the functions they lack.
const WWW = path.join(__dirname, '../app/src/main/assets/www', process.env.PAGINE || '');
const sorgente = n => new vm.Script(fs.readFileSync(path.join(WWW, n), 'utf8'), { filename: n });
const SCRIPT = ['conflitti.js', 'catalogo.js', 'spesa.js', 'app.js'].map(sorgente);

const T = 'id,data,importo,persona,conto,tipologia,categoria,descrizione';
const DIR = 'Anna/Banca';
const F = `${DIR}/2026.csv`;
const copia = (t = '101500', dev = 'ABCDEF1', giorno = '20991224') => `${DIR}/2026.sync-conflict-${giorno}-${t}-${dev}.csv`;
const C = copia();
const riga = (id, g, imp, descr, cat = 'Cibo') => `${id},2026-01-${g},${imp},Anna,Banca,Spesa,${cat},${descr}`;
const csv = (...r) => [T, ...r].join('\n') + '\n';
const A1 = riga('a1', '01', '-10.00', 'pane'), B1 = riga('b1', '02', '-20.00', 'latte'), C1 = riga('c1', '03', '-30.00', 'olio');

/** The app started on `file`; `locale` is localStorage and survives a second start. */
function avvia(file, { locale = {}, guasti = {} } = {}) {
    const disco = file, mt = avvia.mt;
    const segna = k => mt.set(disco, { ...(mt.get(disco) || {}), [k]: ++avvia.ora });
    const info = k => (mt.get(disco) || {})[k] || 1;
    const Archivio = {
        cartella: () => '/finta', permesso: () => true, impostaCartella() {},
        elenco(sub) {
            const pre = sub ? `${sub}/` : '', v = new Map();
            for (const k of Object.keys(disco)) {
                if (!k.startsWith(pre)) continue;
                const [nome, ...resto] = k.slice(pre.length).split('/');
                v.set(nome, { nome, dir: resto.length > 0, mtime: resto.length ? 0 : info(k), size: resto.length ? 0 : disco[k].length });
            }
            return JSON.stringify([...v.values()]);
        },
        leggi: k => disco[k] ?? null,
        scrivi(k, t) { if (guasti.scrivi) return guasti.scrivi; disco[k] = guasti.storpia ? guasti.storpia(t) : t; segna(k); return ''; },
        copia(da, a) { if (guasti.copia) return guasti.copia; if (!(da in disco)) return 'manca'; disco[a] = disco[da]; segna(a); return ''; },
        eliminaCopia(k, b) {
            if (guasti.elimina) return guasti.elimina;
            if (!k.includes('.sync-conflict-') || disco[b] !== disco[k]) return 'niente backup';
            delete disco[k];
            return '';
        },
    };
    const el = () => ({ innerHTML: '', hidden: false, querySelector: () => null });
    const elementi = {};
    const ctx = vm.createContext({
        Archivio, console, URL, TextDecoder, setTimeout() {}, clearTimeout() {}, scrollTo() {}, addEventListener() {},
        crypto: require('node:crypto').webcrypto, fetch: async () => { throw new Error('offline'); },
        localStorage: { getItem: k => locale[k] ?? null, setItem: (k, v) => { locale[k] = String(v); } },
        document: { getElementById: id => (elementi[id] ||= el()), querySelector: () => null, addEventListener() {}, activeElement: null },
    });
    ctx.window = ctx;
    locale['bilancio.io'] ??= '"Anna"';
    locale['bilancio.avviato'] ??= 'true';
    locale['bilancio.tour'] ??= 'true';
    SCRIPT.forEach(s => s.runInContext(ctx));
    const js = c => vm.runInContext(c, ctx);
    return {
        disco, locale, js, elementi,
        dubbi: () => js('S.conflitti.flatMap(g => pianoConflitto(g).dubbi)'),
        // Opens the sheet, optionally picks an option for the first doubt, and applies.
        applica(k) {
            js(`apriFoglio({ tipo: 'conflitti', scelte: {} })`);
            if (k) js(`S.foglio.scelte[S.foglio.mostrati[0].id] = ${JSON.stringify(k)}`);
            js(`azioni['conflitto-applica']()`);
        },
    };
}
avvia.mt = new WeakMap();
avvia.ora = 10;

const base = extra => ({ [`${DIR}/portafoglio.json`]: '{"nome":"Banca","valuta":"EUR"}', ...extra });
const ids = t => t.trim().split('\n').slice(1).map(r => r.split(',')[0]);
const copie = d => Object.keys(d).filter(k => k.includes('sync-conflict') && !k.startsWith('.cestino'));
const backup = d => Object.keys(d).filter(k => k.startsWith('.cestino/conflitti/'));

test('unisce per voce, senza duplicati, con backup di tutte le versioni, e cancella la copia', () => {
    const main = csv(A1, B1), altra = csv(A1, C1);
    const a = avvia(base({ [F]: main, [C]: altra }));
    assert.deepEqual(ids(a.disco[F]), ['a1', 'b1', 'c1']);
    assert.deepEqual(copie(a.disco), []);
    assert.deepEqual(backup(a.disco).map(k => a.disco[k]).sort(), [main, altra].sort());
    assert.match(a.elementi.app.innerHTML, /una voce recuperata, una copia eliminata/);
    a.js('window.alRitorno()');
    assert.equal(backup(a.disco).length, 2, 'una seconda passata non rifà niente');
});

test('più copie dello stesso file si uniscono insieme', () => {
    const a = avvia(base({ [F]: csv(A1), [C]: csv(A1, B1), [copia('111111', 'ZZZZZZ9')]: csv(A1, B1, C1) }));
    assert.deepEqual(ids(a.disco[F]), ['a1', 'b1', 'c1']);
    assert.deepEqual(copie(a.disco), []);
});

test('copia uguale o che dice le stesse cose: il file principale non viene riscritto', () => {
    const main = csv(A1, B1);
    const a = avvia(base({ [F]: main, [C]: csv(B1.replace('-20.00', '-20.0'), A1) }));
    assert.equal(a.disco[F], main);
    assert.deepEqual(copie(a.disco), []);
});

test('stessa voce con valori diversi: aggiunge il sicuro, chiede il resto, tiene la copia', () => {
    const b2 = B1.replace('-20.00', '-25.00');
    const a = avvia(base({ [F]: csv(A1, B1), [C]: csv(A1, b2, C1) }));
    assert.deepEqual(ids(a.disco[F]), ['a1', 'b1', 'c1']);
    assert.match(a.disco[F], /b1,2026-01-02,-20\.00/);
    assert.equal(copie(a.disco).length, 1);
    const [d] = a.dubbi();
    assert.equal(d.tipo, 'diversa');
    assert.equal(d.suggerita, 'principale');
    assert.match(a.elementi.app.innerHTML, /Un file in conflitto da controllare/);
    a.applica('copia0');
    assert.match(a.disco[F], /b1,2026-01-02,-25\.00/);
    assert.deepEqual(copie(a.disco), []);
});

test('la versione che riempie un campo vuoto è quella suggerita', () => {
    const a = avvia(base({ [F]: csv(B1.replace('Cibo', '')), [C]: csv(B1) }));
    assert.equal(a.dubbi()[0].suggerita, 'copia0');
    a.applica();
    assert.match(a.disco[F], /Cibo/);
});

test('voce cancellata dall’altra parte, o qui: caso dubbio nei due versi', () => {
    for (const [main, altra, esito] of [[csv(A1), csv(A1, B1, C1), ['a1', 'b1', 'c1']], [csv(A1, B1, C1), csv(A1), ['a1', 'b1', 'c1']]]) {
        const locale = {}, disco = base({ [F]: csv(A1, B1) });
        avvia(disco, { locale }); // the phone sees the file before the conflict
        disco[F] = main;
        disco[C] = altra;
        const a = avvia(disco, { locale });
        const d = a.dubbi();
        assert.deepEqual([...d].map(x => x.tipo), ['cancellata'], 'solo b1 era nota, c1 è nuova');
        assert.deepEqual(copie(disco).length, 1);
        a.applica();
        assert.deepEqual(ids(disco[F]), esito);
        assert.deepEqual(copie(disco), []);
    }
});

test('voce eliminata in questa app: non torna da sola, si suggerisce di lasciarla cancellata', () => {
    const a = avvia(base({ [F]: csv(A1, B1) }));
    a.js(`eliminaMovimento(trova('fiat', 'b1'))`);
    a.disco[C] = csv(A1, B1, C1);
    a.js('window.alRitorno()');
    assert.deepEqual(ids(a.disco[F]), ['a1', 'c1']);
    assert.equal(a.dubbi()[0].suggerita, 'fuori');
    a.applica();
    assert.deepEqual(ids(a.disco[F]), ['a1', 'c1']);
    assert.deepEqual(copie(a.disco), []);
});

test('memoria successiva al conflitto: non prova una cancellazione', () => {
    const locale = {}, disco = base({ [F]: csv(A1, B1) });
    avvia(disco, { locale });
    disco[copia('101500', 'ABCDEF1', '20200101')] = csv(A1);
    const a = avvia(disco, { locale });
    assert.equal(a.dubbi().length, 0);
    assert.deepEqual(ids(disco[F]), ['a1', 'b1']);
    assert.deepEqual(copie(disco), []);
});

test('voce spostata in un altro anno: non viene contata due volte', () => {
    const F25 = `${DIR}/2025.csv`, spostata = B1.replace('2026-01-02', '2025-12-31');
    for (const [scelta, qui, la] of [[undefined, ['a1'], ['b1']], ['copia0', ['a1', 'b1'], []]]) {
        const a = avvia(base({ [F]: csv(A1), [F25]: csv(spostata), [C]: csv(A1, B1) }));
        assert.equal(a.dubbi()[0].tipo, 'spostata');
        a.applica(scelta);
        assert.deepEqual(ids(a.disco[F]), qui);
        assert.deepEqual(ids(a.disco[F25]), la);
        assert.deepEqual(copie(a.disco), []);
    }
});

test('stesso movimento con id diversi: possibile doppione, ma due uguali nella stessa copia restano', () => {
    const gemella = B1.replace('b1', 'z9');
    for (const [scelta, attesi] of [[undefined, ['b1']], ['entrambe', ['b1', 'z9']]]) {
        const a = avvia(base({ [F]: csv(B1), [C]: csv(gemella) }));
        assert.equal(a.dubbi()[0].tipo, 'doppione');
        a.applica(scelta);
        assert.deepEqual(ids(a.disco[F]), attesi);
    }
    const a = avvia(base({ [F]: csv(B1), [C]: csv(B1, gemella) }));
    assert.deepEqual(ids(a.disco[F]), ['b1', 'z9'], 'chi l’ha scritta vedeva già l’altra');
});

test('colonne in più, virgole, virgolette, a capo e importi strani restano come sono', () => {
    const strana = 'q1,2026-01-05,"12,50",Anna,Banca,,,"dice ""ciao"",\na capo",nota mia';
    const a = avvia(base({ [F]: csv(A1), [C]: `${T},note\n${A1},\n${strana}\n` }));
    assert.ok(a.disco[F].includes(strana));
    assert.deepEqual(copie(a.disco), []);
});

test('righe senza id: non si perdono e non si raddoppiano', () => {
    const s = riga('', '07', '-7.00', 'caffè');
    const a = avvia(base({ [F]: csv(s, s), [C]: csv(s, s, s) }));
    assert.equal(a.disco[F].split('caffè').length - 1, 3);
});

test('file troncati, illeggibili o in un’altra valuta: niente si muove da solo', () => {
    for (const rotta of [`${T}\n${A1}\nb1,2026-01`, `${T}\nb1,2026-01-02,-1,Anna,Banca,,,"aperta`, 'a;b\n1;2\n', '\uFFFD', '', 'id,data,euro,bitcoin,prezzo,persona,conto,descrizione\n']) {
        const main = csv(A1), a = avvia(base({ [F]: main, [C]: rotta }));
        assert.equal(a.disco[F], main);
        assert.equal(a.disco[C], rotta);
        assert.equal(a.dubbi()[0].suggerita, 'lascia');
        a.applica();
        assert.equal(copie(a.disco).length, 1, 'lascia vuol dire lascia');
        a.applica('principale');
        assert.equal(a.disco[F], main);
        assert.deepEqual(copie(a.disco), []);
        assert.ok(backup(a.disco).some(k => a.disco[k] === rotta));
    }
});

test('manca il file principale: si propone la copia, e le altre copie si uniscono a quella', () => {
    const a = avvia(base({ [C]: csv(A1, B1), [copia('090000')]: csv(A1, C1) }));
    assert.equal(a.disco[F], undefined);
    a.applica();
    assert.deepEqual(ids(a.disco[F]), ['a1', 'b1', 'c1']);
    assert.deepEqual(copie(a.disco), []);
});

test('se un passaggio fallisce la copia resta, il file principale pure, e l’app lo dice', () => {
    const main = csv(A1), altra = csv(A1, B1);
    for (const guasti of [{ copia: 'disco pieno' }, { scrivi: 'disco pieno' }, { storpia: t => t.slice(0, -20) }, { storpia: t => t.replace('-20.00', '-2.00') }, { elimina: 'negato' }]) {
        const a = avvia(base({ [F]: main, [C]: altra }), { guasti });
        assert.equal(a.disco[C], altra);
        assert.ok(ids(a.disco[F]).includes('a1'));
        if (!guasti.elimina) assert.equal(a.disco[F], main);
        a.js(`apriFoglio({ tipo: 'conflitti', scelte: {} })`);
        assert.match(a.elementi.foglio.innerHTML, /Non ho cancellato niente/);
    }
});

test('regole, ricorrenti, piramide e portafoglio', () => {
    const r = (testo, tipologia) => ({ testo, tipologia, categoria: '' });
    const k = n => n.replace('.json', '.sync-conflict-20991224-101500-ABCDEF1.json');
    const a = avvia(base({
        [F]: csv(A1),
        'regole.json': JSON.stringify({ regole: [r('lidl', 'Spesa'), r('eni', 'Auto')] }),
        [k('regole.json')]: JSON.stringify({ regole: [r('coop', 'Spesa'), r('eni', 'Carburante')], extra: 1 }),
        'ricorrenti.json': '{"mappa":{"netflix":{"nome":"Netflix"}}}',
        [k('ricorrenti.json')]: '{"mappa":{"spotify":{"nome":"Spotify"}}}',
        'piramide.json': '{"setup":"ortix","cuscinetti":{"Anna":1000}}',
        [k('piramide.json')]: '{"setup":"ortix","cuscinetti":{"Bruno":500}}',
        [k(`${DIR}/portafoglio.json`)]: '{"valuta":"EUR","nome":"Banca"}',
    }));
    const j = n => JSON.parse(a.disco[n]);
    assert.deepEqual(j('regole.json'), { regole: [r('lidl', 'Spesa'), r('eni', 'Auto'), r('coop', 'Spesa')], extra: 1 });
    assert.deepEqual(Object.keys(j('ricorrenti.json').mappa), ['netflix', 'spotify']);
    assert.deepEqual(j('piramide.json'), { setup: 'ortix', cuscinetti: { Anna: 1000, Bruno: 500 } });
    assert.deepEqual([...a.dubbi()].map(d => d.titolo), ['Regola «eni»']);
    a.applica('copia0');
    assert.equal(j('regole.json').regole[1].tipologia, 'Carburante');
    assert.deepEqual(copie(a.disco), []);
});

test('un portafoglio Lightning da una parte e cold dall’altra non diventa un misto', () => {
    const k = `${DIR}/portafoglio`;
    const a = avvia({ [`${k}.json`]: '{"nome":"W","valuta":"BTC","custodia":"cold"}', [`${k}.sync-conflict-20991224-101500-ABCDEF1.json`]: '{"nome":"W","valuta":"BTC","rete":"LN"}' });
    assert.equal(a.dubbi().length, 1);
    a.applica('copia0');
    assert.deepEqual(JSON.parse(a.disco[`${k}.json`]), { nome: 'W', valuta: 'BTC', rete: 'LN' });
});

test('una voce comparsa mentre il foglio è aperto non viene decisa al posto dell’utente', () => {
    const a = avvia(base({ [F]: csv(A1, B1), [C]: csv(A1.replace('-10.00', '-11.00'), B1) }));
    a.js(`apriFoglio({ tipo: 'conflitti', scelte: {} })`);
    a.disco[C] = csv(A1.replace('-10.00', '-11.00'), B1.replace('-20.00', '-99.00'));
    a.js(`azioni['conflitto-applica']()`);
    assert.equal(copie(a.disco).length, 1);
    assert.match(a.disco[F], /b1,2026-01-02,-20\.00/);
    assert.equal(a.dubbi().length, 2, 'si richiede tutto, con la nuova voce in vista');
});

test('i file che Syncthing sta ancora scrivendo e il cestino non contano come copie', () => {
    const a = avvia(base({ [F]: csv(A1), [`${DIR}/.syncthing.2026.sync-conflict-20991224-101500-ABCDEF1.csv.tmp`]: 'mezzo', '.cestino/x/2026.sync-conflict-20991224-101500-ABCDEF1.csv': 'vecchia' }));
    assert.equal(a.js('S.conflitti.length'), 0);
});

test('unioni a caso: ogni voce nota di ogni versione è nel risultato o in un dubbio', () => {
    let seme = 3;
    const caso = n => (seme = (seme * 16807) % 2147483647) % n;
    for (let g = 0; g < 300; g++) {
        const fai = () => csv(...Array.from({ length: 12 }, (_, i) => i).filter(() => caso(3)).map(i => riga(`r${i}`, String(10 + i), caso(6) ? '-1.00' : '-2.00', `v${caso(9) ? i : 0}`)));
        const versioni = [fai(), fai(), fai()];
        const a = avvia(base({ [F]: versioni[0], [C]: versioni[1], [copia('222222')]: versioni[2] }));
        const presenti = () => new Set(a.disco[F].trim().split('\n'));
        const spiegati = new Set([...a.dubbi()].map(d => d.chiave.slice(2).split('#')[0]));
        for (const r of versioni.join('').trim().split('\n')) assert.ok(presenti().has(r) || spiegati.has(r.split(',')[0]), r);
        a.applica();
        assert.deepEqual(copie(a.disco), []);
        assert.equal(new Set(ids(a.disco[F])).size, ids(a.disco[F]).length);
    }
});
