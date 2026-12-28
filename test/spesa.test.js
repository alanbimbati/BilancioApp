'use strict';
// node --test   — the shopping list on two invented devices held in memory; "sync" copies files between them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WWW = path.join(__dirname, '../app/src/main/assets/www');
const SCRIPT = ['conflitti.js', 'catalogo.js', 'spesa.js', 'app.js']
    .map(n => new vm.Script(fs.readFileSync(path.join(WWW, n), 'utf8'), { filename: n }));

/** A phone: `dati` is its data folder, `spesa` the folder of the list. */
function telefono({ dati = {}, spesa = {}, centro = null, ora = 0 } = {}) {
    const stato = { spesa, centro, scelta: '', cartelle: { '': spesa } };
    const Archivio = {
        cartella: () => '/dati', permesso: () => true, impostaCartella() {},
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
        spesaCartella: () => stato.scelta || '/dati/Spesa',
        spesaCartellaScelta: () => stato.scelta,
        spesaElenco: () => JSON.stringify(Object.keys(stato.spesa)),
        spesaLeggi: n => stato.spesa[n] ?? null,
        spesaScrivi(n, t) { stato.spesa[n] = t; return ''; },
        impostaCartellaSpesa(p) { stato.scelta = p; stato.spesa = stato.cartelle[p] ||= {}; },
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
    a.js("spostaSpesa('')");
    a.js("spostaSpesa('/condivisa')");
    assert.deepEqual([a.da(), a.presi()], [['Pane'], ['Riso']]);
    assert.equal(Object.keys(a.stato.spesa).length, 1);
});

test('stato senza connessione: non dice mai “sincronizzata” se Ortix non lo conferma', () => {
    const dire = (centro) => {
        const a = telefono({ centro });
        a.aggiungi('Pane');
        const html = a.schermo();
        assert.match(html, /Pane/);
        return html.match(/data-az="spesa-sync">([^<]*)</)[1];
    };
    assert.match(dire(null), /Salvata sul telefono/);
    assert.match(dire({ disponibile: false }), /Salvata sul telefono/);
    assert.match(dire({ disponibile: true, codice: 'non_assegnata' }), /non ha ancora una cartella/);
    const c = codice => ({ disponibile: true, codice, spiegazione: 'Nessun dispositivo collegato', percorso: '/dati' });
    assert.equal(dire(c('collegata')), 'Salvata sul telefono · Nessun dispositivo collegato');
    assert.equal(dire({ ...c('aggiornata'), spiegazione: 'Aggiornata' }), 'Aggiornata');
    assert.match(dire({ ...c('aggiornata'), percorso: '/altrove' }), /non è nella cartella/);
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
