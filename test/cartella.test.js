'use strict';
// node --test   — where the data is, with nobody asked: an invented phone whose storage is held in memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// PAGINE=vecchie runs the same tests on the copy translated for old WebViews, with the functions they lack.
const WWW = path.join(__dirname, '../app/src/main/assets/www', process.env.PAGINE || '');
const SCRIPT = ['conflitti.js', 'catalogo.js', 'spesa.js', 'voce.js', 'app.js']
    .map(n => new vm.Script(fs.readFileSync(path.join(WWW, n), 'utf8'), { filename: n }));

const MEM = '/storage/emulated/0';
const ORTIX = `${MEM}/Ortix/Bilancio`;
const PORTAFOGLIO = JSON.stringify({ valuta: 'EUR' });
const ANNO = 'id,data,importo,persona,conto,tipologia,categoria,descrizione\n1,2026-03-01,-12.50,Anna,Banca,Spesa,Casa,Pane\n';
const conti = dove => ({ [`${dove}/Anna/Banca/portafoglio.json`]: PORTAFOGLIO, [`${dove}/Anna/Banca/2026.csv`]: ANNO });

/**
 * A phone as the bridge shows it. `disco` maps absolute paths to contents; `scelta` is the folder saved by a
 * version that asked for one; `locale` is what the page had remembered (empty on a first start).
 */
function telefono({ disco = {}, scelta = '', permesso = true, locale = {}, centro = { disponibile: false }, dispositivi = [], segnale = '' } = {}) {
    const stato = { disco, scelta, prima: '', permesso, centro, dispositivi, segnale, aperti: [], chiesto: 0, preparate: [] };
    const cartella = () => stato.scelta || ORTIX;
    const sotto = dove => Object.keys(disco).filter(k => k.startsWith(`${dove}/`)).map(k => k.slice(dove.length + 1));
    // The same answers as Trasloco.java: never over a file that is there, the originals left alone.
    const confronto = () => {
        const mancano = [], diversi = [];
        let uguali = 0;
        for (const n of sotto(stato.scelta)) {
            const la = disco[`${ORTIX}/${n}`];
            if (la === undefined) mancano.push(n); else if (la === disco[`${stato.scelta}/${n}`]) uguali++; else diversi.push(n);
        }
        return { mancano, diversi, uguali };
    };
    const nonSiPuo = () => (!stato.scelta || stato.scelta === ORTIX ? 'I dati sono già in Ortix/Bilancio.' : '');
    const Archivio = {
        cartella, cartellaScelta: () => stato.scelta, cartellaPredefinita: () => ORTIX, cartellaPrima: () => stato.prima,
        permesso: () => stato.permesso, chiediPermesso() { stato.chiesto++; },
        preparaCartella() { if (!stato.scelta && stato.permesso) stato.preparate.push(ORTIX); },
        scegliCartella() { stato.selettore = (stato.selettore || 0) + 1; },
        impostaCartella(p) { stato.scelta = p === ORTIX ? '' : p; return ''; },
        segnale: () => stato.segnale,
        traslocoAnteprima() {
            const no = nonSiPuo();
            if (no) return JSON.stringify({ origine: stato.scelta, destinazione: ORTIX, errore: no });
            const c = confronto();
            return JSON.stringify({ origine: stato.scelta, destinazione: ORTIX, errore: '', daCopiare: c.mancano.length, uguali: c.uguali, diversi: c.diversi.slice(0, 5), nDiversi: c.diversi.length, condivisa: stato.segnale });
        },
        traslocoEsegui() {
            const c = confronto();
            if (nonSiPuo()) return nonSiPuo();
            if (c.diversi.length) return 'C’è già un file diverso: non ho copiato niente.';
            if (stato.guasto) return stato.guasto;
            for (const n of c.mancano) disco[`${ORTIX}/${n}`] = disco[`${stato.scelta}/${n}`];
            stato.prima = stato.scelta;
            stato.scelta = '';
            return '';
        },
        elenco(sub) {
            const pre = sub ? `${sub}/` : '', v = new Map();
            for (const k of sotto(cartella())) {
                if (!k.startsWith(pre)) continue;
                const [nome, ...resto] = k.slice(pre.length).split('/');
                v.set(nome, { nome, dir: resto.length > 0, mtime: 1, size: resto.length ? 0 : disco[`${cartella()}/${k}`].length });
            }
            return JSON.stringify([...v.values()]);
        },
        leggi: k => disco[`${cartella()}/${k}`] ?? null,
        scrivi(k, t) { disco[`${cartella()}/${k}`] = t; return ''; },
        spesaCartella: () => `${MEM}/Ortix/Spesa`, spesaCartellaScelta: () => '', spesaProposta: () => `${MEM}/Ortix/Spesa`,
        spesaNonVa: () => '', spesaElenco: () => '[]', spesaElencoIn: () => '[]', spesaLeggi: () => null, spesaLeggiIn: () => null,
        spesaScrivi: () => '', spesaScriviIn: () => '', spesaRimuovi: () => true, impostaCartellaSpesa() {},
        centroStato: () => JSON.stringify(stato.centro),
        centroDispositivi: () => JSON.stringify(stato.dispositivi),
        centroApri(cosa) { stato.aperti.push(cosa); return !!stato.centro.disponibile; },
    };
    const elementi = {};
    const el = () => ({ innerHTML: '', hidden: false, textContent: '', querySelector: () => null });
    const ricordi = Object.fromEntries(Object.entries(locale).map(([k, v]) => [k, JSON.stringify(v)]));
    const ctx = vm.createContext({
        Archivio, Date, console, URL, TextDecoder, setTimeout() {}, clearTimeout() {}, scrollTo() {}, addEventListener() {},
        crypto: require('node:crypto').webcrypto, fetch: async () => { throw new Error('offline'); },
        localStorage: { getItem: k => ricordi[k] ?? null, setItem: (k, v) => { ricordi[k] = String(v); } },
        document: { getElementById: id => (elementi[id] ||= el()), querySelector: () => null, addEventListener() {}, activeElement: null },
    });
    ctx.window = ctx;
    SCRIPT.forEach(s => s.runInContext(ctx));
    const js = c => vm.runInContext(c, ctx);
    return {
        stato, disco, js, ricordi,
        schermo: () => ctx.document.getElementById('app').innerHTML,
        foglio: () => ctx.document.getElementById('foglio').innerHTML,
        tocca: (az, val = '') => js(`azioni[${JSON.stringify(az)}](${JSON.stringify(val)}) !== false && disegna()`),
        movimenti: () => js("tutti('fiat').length"),
    };
}

// Somebody who has been using 1.16: name given, start pressed, tour seen.
const USATO = { 'bilancio.io': 'Anna', 'bilancio.avviato': true, 'bilancio.tour': true };
const VECCHIA = `${MEM}/Documents/Casa/Bilancio/dati`;

test('primo avvio: nessuna domanda sulla cartella, si usa Ortix/Bilancio', () => {
    const t = telefono({ permesso: false });
    assert.match(t.schermo(), /cartella <b>Ortix\/Bilancio<\/b>/);
    assert.doesNotMatch(t.schermo(), /data-az="cartella"|Scegli (la )?cartella|Dove tenere i dati/);
    assert.match(t.schermo(), /data-az="permesso"/);
    assert.deepEqual(t.stato.preparate, [], 'senza accesso ai file non si crea niente');

    t.stato.permesso = true;
    t.js('alRitorno()');
    assert.deepEqual(t.stato.preparate, [ORTIX], 'la cartella nasce appena si può');
    assert.match(t.schermo(), /si parte da zero/);
    assert.doesNotMatch(t.schermo(), /data-az="cartella"/);
    t.js("pref.io = 'Anna'");
    t.tocca('inizia');
    assert.equal(t.js('pronto()'), true);
    assert.equal(t.stato.scelta, '', 'niente viene salvato come scelta');
    assert.equal(t.stato.selettore, undefined, 'il selettore di Android non si è mai aperto');
    assert.equal(t.foglio(), '', 'nessuna proposta a chi parte da Ortix/Bilancio');
});

test('primo avvio con Ortix/Bilancio già piena: i conti si vedono subito', () => {
    const t = telefono({ disco: conti(ORTIX) });
    assert.match(t.schermo(), /Trovati 1 movimenti in 1 portafogli/);
    assert.match(t.schermo(), /data-val="Anna"/, 'le persone trovate nei file si propongono');
    t.tocca('io', 'Anna');
    t.tocca('inizia');
    assert.equal(t.movimenti(), 1);
    assert.equal(t.disco[`${ORTIX}/Anna/Banca/2026.csv`], ANNO, 'i file trovati non cambiano');
});

test('aggiornamento dalla 1.16 con la cartella altrove: resta lì e la proposta arriva una volta', () => {
    const disco = conti(VECCHIA);
    const t = telefono({ disco, scelta: VECCHIA, locale: USATO, segnale: `${MEM}/Documents/Casa` });
    assert.equal(t.stato.scelta, VECCHIA, 'nessuno spostamento in silenzio');
    assert.equal(t.movimenti(), 1, 'i conti sono quelli di prima');
    assert.match(t.foglio(), /Passare a Ortix\/Bilancio\?/);
    assert.match(t.foglio(), /copio 2 file in Ortix\/Bilancio/);
    assert.match(t.foglio(), /non cancello e non sposto niente/);
    assert.match(t.foglio(), /condivisa con Syncthing \(Documents\/Casa\)/, 'chi condivide la cartella viene avvisato');
    assert.match(t.foglio(), /class="bottone" data-az="trasloco-no"/, 'con la cartella condivisa il tasto in vista è restare');

    t.tocca('trasloco-no');
    assert.equal(t.foglio(), '');
    assert.equal(t.stato.scelta, VECCHIA);
    assert.deepEqual(Object.keys(disco).sort(), Object.keys(conti(VECCHIA)).sort(), 'niente copiato, niente tolto');
    t.js('alRitorno()');
    assert.equal(t.foglio(), '', 'non si ripropone');

    // The next start of the app, with what it remembered.
    const poi = telefono({ disco, scelta: VECCHIA, locale: Object.fromEntries(Object.entries(t.ricordi).map(([k, v]) => [k, JSON.parse(v)])) });
    assert.equal(poi.foglio(), '', 'nemmeno al prossimo avvio');
    poi.tocca('impostazioni');
    assert.doesNotMatch(poi.foglio(), /data-az="cartella"/, 'la scelta della cartella non è in vista');
    poi.tocca('avanzate');
    assert.match(poi.foglio(), /data-az="trasloco"/, 'resta nelle impostazioni avanzate');
    assert.match(poi.foglio(), /data-az="cartella"/);
});

test('passaggio accettato: copia, cambio di cartella, originali dov’erano', () => {
    const disco = conti(VECCHIA);
    const t = telefono({ disco, scelta: VECCHIA, locale: USATO });
    assert.match(t.foglio(), /class="bottone" data-az="trasloco-ok"/);
    t.tocca('trasloco-ok');
    assert.equal(t.stato.scelta, '');
    assert.equal(t.js('ARCHIVIO.cartella()'), ORTIX);
    assert.equal(t.movimenti(), 1);
    for (const [k, v] of Object.entries(conti(VECCHIA))) assert.equal(disco[k], v, `${k} è rimasto`);
    for (const [k, v] of Object.entries(conti(ORTIX))) assert.equal(disco[k], v, `${k} è arrivato`);
    t.tocca('impostazioni');
    t.tocca('avanzate');
    assert.match(t.foglio(), /I file di prima sono rimasti in <code>\/storage\/emulated\/0\/Documents\/Casa\/Bilancio\/dati<\/code>/);
    assert.doesNotMatch(t.foglio(), /data-az="trasloco"/);
    t.tocca('cartella-prima');
    assert.equal(t.stato.scelta, VECCHIA, 'si può tornare indietro con un tocco');
});

test('copia non riuscita: si resta dove si era e lo si dice', () => {
    const t = telefono({ disco: conti(VECCHIA), scelta: VECCHIA, locale: USATO });
    t.stato.guasto = 'La copia non torna uguale (Anna/Banca/2026.csv): resto sulla cartella di prima.';
    t.tocca('trasloco-ok');
    assert.equal(t.stato.scelta, VECCHIA);
    assert.match(t.foglio(), /La copia non torna uguale/);
    assert.equal(t.movimenti(), 1);
});

test('Ortix/Bilancio già piena di altro: niente copia, niente sovrascrittura', () => {
    const altro = ANNO.replace('Pane', 'Latte');
    const disco = { ...conti(VECCHIA), [`${ORTIX}/Anna/Banca/2026.csv`]: altro };
    const t = telefono({ disco, scelta: VECCHIA, locale: USATO });
    assert.match(t.foglio(), /c’è già un file con lo stesso nome e un contenuto diverso \(Anna\/Banca\/2026\.csv\)/);
    assert.doesNotMatch(t.foglio(), /data-az="trasloco-ok"/);
    assert.equal(disco[`${ORTIX}/Anna/Banca/2026.csv`], altro);
    assert.equal(t.stato.scelta, VECCHIA);
});

test('Ortix/Bilancio già piena degli stessi file: non si copia niente, resta solo da confermare', () => {
    const disco = { ...conti(VECCHIA), ...conti(ORTIX) };
    const t = telefono({ disco, scelta: VECCHIA, locale: USATO });
    assert.match(t.foglio(), /ci sono già tutti i file, uguali/);
    t.tocca('trasloco-ok');
    assert.equal(t.stato.scelta, '');
    assert.equal(t.movimenti(), 1);
});

test('una cartella scelta a mano in questa versione non fa partire la proposta', () => {
    const t = telefono({ disco: conti(VECCHIA), locale: USATO });
    t.js(`cartellaScelta(${JSON.stringify(VECCHIA)})`);
    assert.equal(t.stato.scelta, VECCHIA);
    assert.equal(t.movimenti(), 1);
    t.js('alRitorno()');
    assert.equal(t.foglio(), '');
});

const apriSync = t => { t.tocca('sync'); return t.foglio(); };

test('senza Ortix: .stfolder riconosciuto e una riga su come attivare la condivisione', () => {
    const solo = apriSync(telefono({ locale: USATO }));
    assert.match(solo, /Solo su questo telefono/);
    assert.match(solo, /installa Ortix e accendi la sincronizzazione/);
    assert.doesNotMatch(solo, /data-az="centro-apri"|Sincronizzata/);

    const st = apriSync(telefono({ locale: USATO, segnale: ORTIX }));
    assert.match(st, /Condivisa con Syncthing/);
    assert.match(st, /Se è allineata, da qui non si vede/);
    assert.match(st, /installa Ortix e accendi la sincronizzazione/);
    assert.doesNotMatch(st, /Sincronizzata/);
});

test('con Ortix: stato, dispositivi e il tasto che apre la condivisione', () => {
    const t = telefono({
        locale: USATO,
        centro: { disponibile: true, codice: 'aggiornata', spiegazione: 'Uguale sul PC di casa.', percorso: ORTIX },
        dispositivi: [{ nome: 'PC di casa', collegato: true, aggiornato: true, visto: 0 }, { nome: 'Telefono di Bea', collegato: false, aggiornato: false, visto: Date.UTC(2026, 11, 20, 12) }],
    });
    const f = apriSync(t);
    assert.match(f, /✓ Sincronizzata/);
    assert.match(f, /Uguale sul PC di casa\./);
    assert.match(f, /<b>PC di casa<\/b><span>allineato adesso<\/span>/);
    assert.match(f, /<b>Telefono di Bea<\/b><span>non collegato · visto il 20 dic<\/span>/);
    assert.match(f, /data-az="centro-apri" data-val="condividi"/);
    t.tocca('centro-apri', 'condividi');
    assert.deepEqual(t.stato.aperti, ['condividi']);
});

test('con Ortix: «Sincronizzata» solo quando un altro dispositivo ha tutto adesso', () => {
    for (const [codice, titolo] of [['collegata', 'Condivisa'], ['in_corso', 'Sincronizzazione in corso'], ['spento', 'Sincronizzazione spenta'], ['non_collegata', 'Non condivisa'], ['errore', 'C’è un problema'], ['mai_visto', 'Stato non noto']]) {
        const f = apriSync(telefono({ locale: USATO, centro: { disponibile: true, codice, spiegazione: 'Frase di Ortix.', percorso: ORTIX } }));
        assert.match(f, new RegExp(`<strong>${titolo}</strong>`), codice);
        assert.doesNotMatch(f, /Sincronizzata/, codice);
        assert.match(f, /Frase di Ortix\./);
    }
    const mai = apriSync(telefono({ locale: USATO, centro: { disponibile: true, codice: 'non_collegata', spiegazione: '', percorso: ORTIX } }));
    assert.match(mai, /Condividi con Ortix/);
});

test('con Ortix che non ha la cartella, o ne segue un’altra: lo si dice e gliela si indica', () => {
    const senza = telefono({ locale: USATO, centro: { disponibile: true, codice: 'non_assegnata', spiegazione: 'Ortix non ha ancora una cartella per quest’app.' } });
    assert.match(apriSync(senza), /Ortix non conosce ancora questa cartella/);
    senza.tocca('centro-apri', 'cartella');
    assert.deepEqual(senza.stato.aperti, ['cartella']);

    const altra = apriSync(telefono({
        disco: conti(VECCHIA), scelta: VECCHIA, locale: { ...USATO, 'bilancio.propostaOrtix': true },
        centro: { disponibile: true, codice: 'aggiornata', spiegazione: 'Uguale sul PC.', percorso: ORTIX },
    }));
    assert.match(altra, /Ortix segue un’altra cartella/);
    assert.match(altra, /tiene d’occhio Ortix\/Bilancio, ma i dati sono in Documents\/Casa\/Bilancio\/dati/);
    assert.doesNotMatch(altra, /Sincronizzata/, 'lo stato di un’altra cartella non si spaccia per questa');
    assert.match(altra, /data-az="centro-apri" data-val="cartella"/);
});

test('la cartella dei dati dentro quella che Ortix condivide vale come condivisa', () => {
    const f = apriSync(telefono({
        disco: conti(`${ORTIX}/dati`), scelta: `${ORTIX}/dati`, locale: USATO,
        centro: { disponibile: true, codice: 'aggiornata', spiegazione: 'Uguale sul PC.', percorso: ORTIX },
    }));
    assert.match(f, /✓ Sincronizzata/);
});
