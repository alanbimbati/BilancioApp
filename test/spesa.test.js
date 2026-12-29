'use strict';
// node --test   — the shopping list on two invented devices held in memory; "sync" copies files between them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// PAGINE=vecchie runs the same tests on the copy translated for old WebViews, with the functions they lack.
const WWW = path.join(__dirname, '../app/src/main/assets/www', process.env.PAGINE || '');
const SCRIPT = ['conflitti.js', 'catalogo.js', 'spesa.js', 'voce.js', 'app.js']
    .map(n => new vm.Script(fs.readFileSync(path.join(WWW, n), 'utf8'), { filename: n }));

/** A phone: `dati` is its data folder, `spesa` the folder of the list. */
function telefono({ dati = {}, spesa = {}, centro = null, ora = 0 } = {}) {
    // Folders as the bridge sees them: the data is /dati, the proposed list folder is beside it.
    const PROPOSTA = '/mem/Ortix/Spesa', VECCHIA = '/dati/Spesa';
    const stato = { centro, scelta: '', cartelle: { [PROPOSTA]: spesa }, get spesa() { return dir(attuale()); } };
    const dir = p => (stato.cartelle[p] ||= {});
    const attuale = () => stato.scelta || (Object.keys(dir(VECCHIA)).length ? VECCHIA : PROPOSTA);
    const insieme = p => [ '/dati', centro?.percorso ].some(f => f && `${p}/`.startsWith(`${f}/`));
    const Archivio = {
        cartella: () => '/dati', cartellaScelta: () => '', permesso: () => true, impostaCartella() {},
        elenco(sub) {
            const pre = sub ? `${sub}/` : '', v = new Map();
            for (const k of Object.keys(dati)) {
                if (!k.startsWith(pre)) continue;
                const [nome, ...resto] = k.slice(pre.length).split('/');
                v.set(nome, { nome, dir: resto.length > 0, mtime: 1, size: resto.length ? 0 : dati[k].length });
            }
            return JSON.stringify([...v.values()]);
        },
        leggi: k => dati[k] ?? null,
        scrivi(k, t) { dati[k] = t; return ''; },
        spesaCartella: attuale,
        spesaCartellaScelta: () => stato.scelta,
        spesaProposta: () => PROPOSTA,
        spesaNonVa: p => (insieme(p) ? 'È insieme alle finanze.' : ''),
        spesaElenco: () => JSON.stringify(Object.keys(stato.spesa)),
        spesaElencoIn: p => JSON.stringify(Object.keys(dir(p))),
        spesaLeggi: n => stato.spesa[n] ?? null,
        spesaLeggiIn: (p, n) => dir(p)[n] ?? null,
        spesaScrivi(n, t) { stato.spesa[n] = t; return ''; },
        spesaScriviIn(p, n, t) { if (stato.guasto) return stato.guasto(p, n, t, dir(p)); dir(p)[n] = t; return ''; },
        spesaRimuovi: (p, n) => delete dir(p)[n],
        impostaCartellaSpesa(p) { if (!insieme(p)) stato.scelta = p; },
        centroStato: () => JSON.stringify(stato.centro),
    };
    const elementi = {};
    const el = () => ({ innerHTML: '', hidden: false, textContent: '', querySelector: () => null });
    const locale = { 'bilancio.io': '"Anna"', 'bilancio.avviato': 'true', 'bilancio.tour': 'true' };
    const orologio = class extends Date { static now() { return Date.now() + ora; } };
    const ctx = vm.createContext({
        Archivio, Date: orologio, console, URL, TextDecoder, setTimeout() {}, clearTimeout() {}, scrollTo() {}, addEventListener() {},
        crypto: require('node:crypto').webcrypto, fetch: async () => { throw new Error('offline'); },
        localStorage: { getItem: k => locale[k] ?? null, setItem: (k, v) => { locale[k] = String(v); } },
        document: { getElementById: id => (elementi[id] ||= el()), querySelector: () => null, addEventListener() {}, activeElement: null },
    });
    ctx.window = ctx;
    SCRIPT.forEach(s => s.runInContext(ctx));
    const js = c => vm.runInContext(c, ctx);
    const lista = () => JSON.parse(js('JSON.stringify(Spesa.lista(leggiSpesa().voci))'));
    return {
        stato, dati, js, elementi, lista,
        da: () => lista().da.map(v => v.nome),
        presi: () => lista().presi.map(v => v.nome),
        aggiungi: n => js(`aggiungiSpesa(${JSON.stringify(n)})`),
        preso: n => js(`cambiaSpesa({ tipo: 'preso', k: Spesa.chiave(${JSON.stringify(n)}) })`),
        togli: n => js(`cambiaSpesa({ tipo: 'tolto', k: Spesa.chiave(${JSON.stringify(n)}) })`),
        reparto: (n, c) => js(`cambiaSpesa({ tipo: 'categoria', k: Spesa.chiave(${JSON.stringify(n)}), categoria: '${c}' })`),
        schermo: () => { js("S.tab = 'spesa'; disegna()"); return elementi.app.innerHTML; },
    };
}

// What a folder sync does with files that only one device writes: the newer copy of each arrives.
function sincronizza(a, b) {
    const mio = t => `spesa-${t.js('idDispositivo()')}.json`;
    const fa = a.stato.spesa[mio(a)], fb = b.stato.spesa[mio(b)];
    if (fa) b.stato.spesa[mio(a)] = fa;
    if (fb) a.stato.spesa[mio(b)] = fb;
}

const uguali = (a, b) => assert.deepEqual(a.lista(), b.lista());

test('aggiunta e spunta', () => {
    const a = telefono();
    a.aggiungi('  latte ');
    a.aggiungi('pane');
    assert.deepEqual(a.da(), ['Latte', 'Pane']);
    a.preso('Latte');
    assert.deepEqual(a.da(), ['Pane']);
    assert.deepEqual(a.presi(), ['Latte']);
    a.aggiungi('Latte');
    assert.deepEqual(a.da(), ['Latte', 'Pane']);
    assert.deepEqual(a.presi(), []);
    a.togli('Latte');
    assert.deepEqual([a.da(), a.presi()], [['Pane'], []]);
    a.aggiungi('   ');
    assert.deepEqual(a.da(), ['Pane']);
});

test('“latte intero” suggerisce Latte e resta quello che si è scritto', () => {
    const a = telefono();
    a.js("S.spesaTesto = 'latte intero'");
    const html = a.js('htmlSuggerimenti()');
    assert.match(html, /Aggiungi «Latte intero»/);
    assert.match(html, /data-val="Latte"/);
    assert.ok(html.indexOf('Aggiungi «') < html.indexOf('data-val="Latte"'), 'le parole scritte vengono per prime');
    a.js("azioni['spesa-scritto']()");
    const [v] = a.lista().da;
    assert.deepEqual([v.nome, v.categoria, v.icona], ['Latte intero', 'latticini', 'cartone']);
});

test('il modo più preciso di dire una cosa vince', () => {
    const a = telefono();
    const nome = t => a.js(`Spesa.prodotto(${JSON.stringify(t)})?.nome || null`);
    assert.equal(nome('Latte di soia'), 'Bevanda vegetale');
    assert.equal(nome('latte detergente'), 'Sapone');
    assert.equal(nome('burro di arachidi croccante'), 'Burro di arachidi');
    assert.equal(nome('caffe'), 'Caffè');
    assert.equal(nome('lattina misteriosa'), null);
    assert.ok(a.js("Spesa.suggerimenti('lat').map(p => p.nome)").includes('Latte'));
});

test('catalogo coerente: nomi unici, reparti e icone che esistono', () => {
    const a = telefono();
    assert.equal(a.js(`(() => { const k = CATALOGO.flatMap(p => [p.nome, ...p.altri].map(Spesa.chiave));
        return k.length - new Set(k).size; })()`), 0);
    assert.equal(a.js('CATALOGO.filter(p => !CATEGORIE[p.categoria] || !ICONE[p.icona]).length'), 0);
});

test('prodotto sconosciuto: si aggiunge, va in Altro, il reparto si corregge', () => {
    const a = telefono();
    a.aggiungi('pile stilo');
    assert.deepEqual(a.lista().da.map(v => [v.nome, v.categoria]), [['Pile stilo', 'altro']]);
    a.reparto('pile stilo', 'casa');
    assert.equal(a.lista().da[0].categoria, 'casa');
});

test('due telefoni senza rete: dopo la sincronizzazione stessa lista, niente perso né doppio', () => {
    const a = telefono(), b = telefono();
    a.aggiungi('Pane'); a.aggiungi('Uova');
    sincronizza(a, b);
    // Disconnected, in parallel.
    a.aggiungi('Latte'); a.preso('Pane'); a.aggiungi('Caffè'); a.reparto('Uova', 'dispensa');
    b.aggiungi('latte'); b.aggiungi('Mele'); b.preso('Uova');
    assert.notDeepEqual(a.da(), b.da());
    sincronizza(a, b);
    uguali(a, b);
    assert.deepEqual(a.da(), ['Caffè', 'Latte', 'Mele']);
    assert.deepEqual(a.presi().sort(), ['Pane', 'Uova']);
    sincronizza(a, b); sincronizza(b, a);
    uguali(a, b);
    assert.deepEqual(a.da(), ['Caffè', 'Latte', 'Mele']);
    // One entry per product in what was written, too.
    const voci = JSON.parse(a.js('JSON.stringify([...leggiSpesa().voci.keys()])'));
    assert.equal(voci.length, new Set(voci).size);
});

test('un’aggiunta non ancora vista sopravvive alla spunta fatta altrove, anche con l’orologio indietro', () => {
    const a = telefono(), b = telefono({ ora: -3600_000 });
    a.aggiungi('Latte');
    sincronizza(a, b);
    b.aggiungi('Latte');
    a.preso('Latte');
    sincronizza(a, b);
    assert.deepEqual([a.da(), b.da()], [['Latte'], ['Latte']]);
    a.preso('Latte');
    sincronizza(a, b);
    assert.deepEqual([a.da(), b.da(), b.presi()], [[], [], ['Latte']]);
});

test('reparto corretto da due parti: vince l’ultima scelta vista, uguale ovunque', () => {
    const a = telefono(), b = telefono({ ora: -3600_000 });
    a.aggiungi('tofu');
    a.reparto('tofu', 'latticini');
    sincronizza(a, b);
    b.reparto('tofu', 'dispensa');
    sincronizza(a, b);
    assert.deepEqual([a.lista().da[0].categoria, b.lista().da[0].categoria], ['dispensa', 'dispensa']);
});

test('l’unione non dipende dall’ordine e ripeterla non cambia niente', () => {
    const phones = [telefono(), telefono(), telefono()];
    let seme = 7;
    const caso = n => (seme = (seme * 48271) % 2147483647) % n;
    const nomi = ['Latte', 'Pane', 'Uova', 'Mele', 'Riso', 'x', 'constructor', '__proto__'];
    for (let i = 0; i < 300; i++) {
        const t = phones[caso(3)], n = nomi[caso(nomi.length)];
        if (caso(5) === 0) sincronizza(t, phones[caso(3)]);
        else [() => t.aggiungi(n), () => t.preso(n), () => t.togli(n), () => t.reparto(n, 'casa')][caso(4)]();
    }
    const [a, b, c] = phones;
    sincronizza(a, b); sincronizza(b, c); sincronizza(a, c); sincronizza(a, b);
    uguali(a, b); uguali(b, c);
    const file = Object.values(a.stato.spesa);
    const lista = f => a.js(`JSON.stringify(Spesa.lista(Spesa.unisci(${JSON.stringify(f)}.map(Spesa.leggiFile))))`);
    assert.equal(lista(file), lista([...file].reverse()));
    assert.equal(lista(file), lista([...file, ...file]));
});

test('copie di conflitto: contano anche loro, e restano dove sono', () => {
    const a = telefono(), b = telefono();
    a.aggiungi('Pane');
    b.aggiungi('Riso');
    const [nome, testo] = Object.entries(b.stato.spesa)[0];
    a.stato.spesa[nome.replace('.json', '.sync-conflict-20261228-101500-ABCDEF1.json')] = testo;
    a.stato.spesa['.syncthing.spesa-x.json.tmp'] = 'a metà';
    assert.deepEqual(a.da(), ['Pane', 'Riso']);
    assert.equal(Object.keys(a.stato.spesa).length, 3);
});

test('file illeggibili: quello altrui si salta, il proprio non si sovrascrive', () => {
    const a = telefono();
    a.aggiungi('Pane');
    a.stato.spesa['spesa-altro.json'] = '{"versione":1,"voc';
    assert.deepEqual(a.da(), ['Pane']);
    assert.match(a.schermo(), /non si legge/);
    a.aggiungi('Riso');
    assert.deepEqual(a.da(), ['Pane', 'Riso']);
    const mio = `spesa-${a.js('idDispositivo()')}.json`;
    a.stato.spesa[mio] = 'rotto';
    a.aggiungi('Uova');
    assert.equal(a.stato.spesa[mio], 'rotto');
});

test('cambiare cartella porta con sé la lista, senza doppioni', () => {
    const a = telefono();
    a.aggiungi('Pane'); a.aggiungi('Riso'); a.preso('Riso');
    a.js("spostaSpesa('/condivisa')");
    a.js("spostaSpesa('/mem/Ortix/Spesa')");
    a.js("spostaSpesa('/condivisa')");
    assert.deepEqual([a.da(), a.presi()], [['Pane'], ['Riso']]);
    assert.equal(Object.keys(a.stato.spesa).length, 1);
});

test('la lista non può andare tra le finanze', () => {
    const a = telefono();
    a.aggiungi('Pane');
    assert.match(a.js("spostaSpesa('/dati/Spesa')"), /finanze/);
    assert.equal(a.js('A.spesaCartella()'), '/mem/Ortix/Spesa');
});

/** A phone as 1.15 left it: the list inside the finances, with its own file and one written by another phone. */
function vecchio() {
    const a = telefono(), altro = telefono();
    a.aggiungi('Pane'); altro.aggiungi('Riso');
    const mio = `spesa-${a.js('idDispositivo()')}.json`, suo = `spesa-${altro.js('idDispositivo()')}.json`;
    a.stato.cartelle['/dati/Spesa'] = { [mio]: a.stato.spesa[mio], [suo]: altro.stato.spesa[suo] };
    delete a.stato.cartelle['/mem/Ortix/Spesa'][mio];
    return { a, altro, mio, suo };
}

test('spesa tra le finanze: resta dov’è e si propone di spostarla, senza farlo da soli', () => {
    const { a, mio } = vecchio();
    assert.match(a.schermo(), /cartella a parte/);
    assert.deepEqual(a.da(), ['Pane', 'Riso']);
    assert.ok(a.stato.cartelle['/dati/Spesa'][mio]);
    assert.equal(a.stato.scelta, '');
});

test('spostamento: copia, verifica, poi toglie solo il proprio file', () => {
    const { a, mio, suo } = vecchio();
    assert.equal(a.js('spostaSpesa(A.spesaProposta())'), '');
    assert.deepEqual(a.da(), ['Pane', 'Riso']);
    assert.deepEqual(Object.keys(a.stato.spesa), [mio]);
    assert.deepEqual(Object.keys(a.stato.cartelle['/dati/Spesa']), [suo]);
    assert.doesNotMatch(a.schermo(), /cartella a parte\./);
});

test('spostamento non riuscito o copia diversa: non cambia cartella e non toglie niente', () => {
    for (const guasto of [() => 'disco pieno', (p, n, t, d) => { d[n] = '{"versione":1,"voci":{}}'; return ''; }]) {
        const { a, mio, suo } = vecchio();
        a.stato.guasto = guasto;
        assert.notEqual(a.js('spostaSpesa(A.spesaProposta())'), '');
        assert.deepEqual(Object.keys(a.stato.cartelle['/dati/Spesa']), [mio, suo]);
        assert.equal(a.stato.scelta, '');
    }
});

test('quello che arriva ancora nel vecchio posto si unisce, una volta sola', () => {
    const { a, altro, mio, suo } = vecchio();
    a.js('spostaSpesa(A.spesaProposta())');
    altro.aggiungi('Uova'); altro.preso('Riso');
    a.stato.cartelle['/dati/Spesa'][suo] = altro.stato.spesa[suo];
    a.js('assorbiSpesa()');
    assert.deepEqual([a.da(), a.presi()], [['Pane', 'Uova'], ['Riso']]);
    const scritto = a.stato.spesa[mio];
    a.js('assorbiSpesa()');
    assert.equal(a.stato.spesa[mio], scritto);
    assert.deepEqual(Object.keys(a.stato.spesa), [mio]);
});

test('lo stato non dice mai “sincronizzata”: Ortix non guarda la cartella della spesa', () => {
    for (const centro of [null, { disponibile: true, codice: 'aggiornata', spiegazione: 'Aggiornata', percorso: '/mem/Ortix/Bilancio' }]) {
        const a = telefono({ centro });
        a.aggiungi('Pane');
        assert.match(a.schermo(), /data-az="spesa-sync">Salvata sul telefono · la porta altrove/);
    }
});

test('i file della spesa non entrano nei conti e le copie di conflitto del bilancio non la toccano', () => {
    const csv = 'id,data,importo,persona,conto,tipologia,categoria,descrizione\na1,2026-01-01,-10.00,Anna,Banca,Spesa,Cibo,pane\n';
    const dati = {
        'Anna/Banca/portafoglio.json': '{"nome":"Banca","valuta":"EUR"}',
        'Anna/Banca/2026.csv': csv,
        'Spesa/spesa-abc.json': '{"versione":1,"voci":{}}',
        'Spesa/spesa-abc.sync-conflict-20261228-101500-ABCDEF1.json': '{"versione":1,"voci":{}}',
        // What Syncthing adds when Spesa is the folder being shared.
        'Spesa/.stfolder/syncthing-folder-abc.txt': '',
    };
    const prima = JSON.stringify(dati);
    const a = telefono({ dati });
    assert.equal(a.js('S.conflitti.length'), 0);
    assert.equal(a.js('[...S.portafogli.keys()].join()'), 'Anna/Banca');
    a.aggiungi('Pane');
    assert.equal(JSON.stringify(dati), prima);
});

test('un nome scritto da un altro telefono non diventa HTML', () => {
    const a = telefono();
    a.aggiungi('<img src=x onerror=alert(1)>');
    a.stato.spesa['spesa-ostile.json'] = JSON.stringify({ versione: 1, voci: { 'z': {
        aggiunte: { t: { t: 1, nome: '"><script>x</script>' } }, categoria: { v: 'constructor', t: 1, d: 'x' } } } });
    const html = a.schermo();
    assert.doesNotMatch(html, /<img|<script/);
    assert.equal(a.lista().da.find(v => v.k === 'z').categoria, 'altro');
});

test('la demo ha la sua lista in memoria', () => {
    const a = telefono();
    a.aggiungi('Pane');
    a.js('entraDemo()');
    a.aggiungi('Gelato');
    assert.deepEqual(a.da(), ['Gelato']);
    a.js('esciDemo()');
    assert.deepEqual(a.da(), ['Pane']);
});

// ---------- opposite choices made apart ----------

const dubbi = t => t.lista().da.filter(v => v.dubbio).map(v => `${v.nome}:${v.dubbio}`);

// Two phones that already share one product; `ora` puts each clock wherever the test needs it.
function coppia(nome = 'latte', ore = [0, 0]) {
    const a = telefono({ ora: ore[0] }), b = telefono({ ora: ore[1] });
    a.aggiungi(nome);
    sincronizza(a, b);
    return [a, b];
}

for (const [scelta, fa] of [['tolto', 'togli'], ['preso', 'preso']]) {
    for (const prima of ['chiusura', 'richiesta']) {
        test(`${scelta} su un telefono e richiesto sull'altro senza rete (${prima} per prima): resta e si chiede`, () => {
            const [a, b] = coppia();
            if (prima === 'chiusura') { a[fa]('Latte'); b.aggiungi('latte'); } else { b.aggiungi('latte'); a[fa]('Latte'); }
            sincronizza(a, b);
            uguali(a, b);
            assert.deepEqual(a.da(), ['Latte']);
            assert.deepEqual(dubbi(a), [`Latte:${scelta}`]);
            assert.match(a.schermo(), /data-az="spesa-serve"/);
        });
    }
}

test('rispondere «Serve» o «Toglilo» chiude la domanda su tutti e due', () => {
    for (const [azione, resta] of [['spesa-serve', ['Latte']], ['spesa-non-serve', []]]) {
        const [a, b] = coppia();
        a.togli('Latte'); b.aggiungi('latte');
        sincronizza(a, b);
        b.js(`azioniSpesa['${azione}']('latte')`);
        sincronizza(a, b);
        uguali(a, b);
        assert.deepEqual(a.da(), resta);
        assert.deepEqual(dubbi(a), []);
    }
});

test('due risposte opposte riportano la domanda', () => {
    const [a, b] = coppia();
    a.togli('Latte'); b.aggiungi('latte');
    sincronizza(a, b);
    a.js("azioniSpesa['spesa-serve']('latte')");
    b.js("azioniSpesa['spesa-non-serve']('latte')");
    sincronizza(a, b);
    uguali(a, b);
    assert.deepEqual(dubbi(a), ['Latte:tolto']);
});

test('chi richiede dopo aver visto la cancellazione non genera domande, anche con l’orologio indietro', () => {
    const [a, b] = coppia('latte', [0, -86400000]);
    a.togli('Latte');
    sincronizza(a, b);
    b.aggiungi('latte');
    sincronizza(a, b);
    assert.deepEqual(a.da(), ['Latte']);
    assert.deepEqual(dubbi(a), []);
});

test('spunta qui e cancellazione là: fuori dalla lista, senza domande; aggiunte uguali insieme: una voce', () => {
    const [a, b] = coppia();
    a.preso('Latte'); b.togli('Latte');
    a.aggiungi('pane'); b.aggiungi('pane');
    sincronizza(a, b);
    uguali(a, b);
    assert.deepEqual(a.da(), ['Pane']);
    assert.deepEqual(dubbi(a), []);
});

test('un’aggiunta della 1.15.1, senza «visto», resta in lista senza domande', () => {
    const a = telefono();
    a.aggiungi('latte');
    a.togli('Latte');
    a.stato.spesa['spesa-vecchio1.json'] = JSON.stringify({ versione: 1, voci: { latte: { aggiunte: { 'vecchio1.5': { t: 5, nome: 'Latte' } }, chiuse: {} } } });
    assert.deepEqual(a.da(), ['Latte']);
    assert.deepEqual(dubbi(a), []);
});

test('le copie in conflitto del proprio file rientrano nel file e spariscono; quelle altrui restano', () => {
    const [a, b] = coppia();
    const mio = `spesa-${a.js('idDispositivo()')}`, suo = `spesa-${b.js('idDispositivo()')}`;
    const prima = a.stato.spesa[`${mio}.json`];
    a.aggiungi('pane');
    a.stato.spesa[`${mio}.sync-conflict-20261229-101500-ABCDEF1.json`] = a.stato.spesa[`${mio}.json`];
    a.stato.spesa[`${mio}.json`] = prima;
    a.stato.spesa[`${suo}.sync-conflict-20261229-101500-ABCDEF1.json`] = a.stato.spesa[`${suo}.json`];
    a.js('assorbiSpesa()');
    assert.deepEqual(a.da(), ['Latte', 'Pane']);
    assert.deepEqual(Object.keys(a.stato.spesa).filter(n => n.includes('conflict')), [`${suo}.sync-conflict-20261229-101500-ABCDEF1.json`]);
    assert.match(a.stato.spesa[`${mio}.json`], /Pane/);
});

// ---------- dictation ----------

const comandi = (t, testo) => JSON.parse(t.js(`JSON.stringify(Voce.comandi(${JSON.stringify(testo)}))`)).map(c => `${c.tipo === 'togli' ? '-' : '+'}${c.nome}`);
const detta = (t, testo) => { t.js(`globalThis.ultimo = Voce.esegui(${JSON.stringify(testo)})`); return JSON.parse(t.js('JSON.stringify(ultimo)')); };

test('le frasi italiane diventano comandi', () => {
    const t = telefono();
    for (const [frase, atteso] of [
        ['aggiungi latte e pane', ['+latte', '+pane']],
        ['Aggiungi il latte alla spesa.', ['+latte']],
        ['togli il latte', ['-latte']],
        ['togli il latte dalla lista della spesa', ['-latte']],
        ['metti in lista le uova, del pane e un po\' di prosciutto', ['+uova', '+pane', '+prosciutto']],
        ['latte e pane', ['+latte', '+pane']],
        ['aggiungi l’olio e togli il burro', ['+olio', '-burro']],
        ['non serve più il caffè', ['-caffè']],
        ['ci serve un chilo di pane per favore', ['+un chilo di pane']],
        ['alla lista della spesa aggiungi i biscotti', ['+biscotti']],
        ['rimuovi la pasta', ['-pasta']],
        ['', []],
    ]) assert.deepEqual(comandi(t, frase), atteso, frase);
});

test('detto e annullato: la lista torna com’era, anche sull’altro telefono', () => {
    const [a, b] = coppia('uova');
    const e = detta(a, 'aggiungi latte e pane e togli le uova');
    assert.deepEqual(a.da(), ['Latte', 'Pane']);
    assert.deepEqual([e.aggiunti.map(x => x.nome), e.tolti.map(x => x.nome)], [['Latte', 'Pane'], ['Uova']]);
    assert.equal(a.js('Voce.annulla(ultimo)'), true);
    sincronizza(a, b);
    uguali(a, b);
    assert.deepEqual(a.da(), ['Uova']);
    assert.deepEqual(a.presi(), []);
    assert.deepEqual(dubbi(a), []);
});

test('annullare un’aggiunta non toglie quella fatta intanto da un altro', () => {
    const a = telefono(), b = telefono();
    detta(a, 'aggiungi latte');
    b.aggiungi('latte');
    sincronizza(a, b);
    a.js('Voce.annulla(ultimo)');
    sincronizza(a, b);
    assert.deepEqual(b.da(), ['Latte']);
    assert.deepEqual(dubbi(b), []);
});

test('un nome ambiguo non toglie niente, uno preciso sì, uno assente lo dice', () => {
    const a = telefono();
    for (const n of ['latte intero', 'latte di soia', 'pane']) a.aggiungi(n);
    const e = detta(a, 'togli il latte e togli il sale');
    assert.deepEqual(a.da().length, 3);
    assert.deepEqual(e.ambigui[0].tra.map(v => v.nome), ['Latte di soia', 'Latte intero']);
    assert.deepEqual(e.nonTrovati, ['Sale']);
    detta(a, 'togli il latte di soia');
    assert.deepEqual(a.da(), ['Latte intero', 'Pane']);
    detta(a, 'togli il latte');
    assert.deepEqual(a.da(), ['Pane']);
});
