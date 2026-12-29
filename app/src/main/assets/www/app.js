'use strict';
// Bilancio on the phone. The ledger is indexed by its folders: dati/<persona>/<portafoglio>/<anno>.csv, each
// portfolio with a portafoglio.json saying whether it counts euro or bitcoin. The web app reads the same files
// and Syncthing carries every change to the PC and the Pi. Nothing here needs a network except the BTC price.

const ARCHIVIO = window.Archivio;
// The demo swaps in an archive held in memory, so it never touches the real folder.
let A = ARCHIVIO;
let demo = null; // { fs, mtime, locale } while the demo is open

const COLONNE = {
    fiat: ['id', 'data', 'importo', 'persona', 'conto', 'tipologia', 'categoria', 'descrizione'],
    bitcoin: ['id', 'data', 'euro', 'bitcoin', 'prezzo', 'persona', 'conto', 'descrizione'],
};
const VALUTA = { EUR: 'fiat', BTC: 'bitcoin' };
const ANNO_CSV = /^\d{4}\.csv$/;
const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

const S = {
    portafogli: new Map(), // 'Alan/BBVA' -> { persona, nome, cartella, valuta, tipo }
    file: {},              // 'Alan/BBVA/2026.csv' -> { mtime, size, conto, persona, tipo, righe }
    conflitti: [],         // { file: 'Alan/BBVA/2026.csv', copie: ['Alan/BBVA/2026.sync-conflict-….csv'] }
    esitoConflitti: null,  // what the last automatic merge did, until dismissed
    erroriConflitti: {},   // file -> why it could not be merged
    vecchioFormato: false,
    tab: 'home',
    strato: 'cold',
    mese: oggi().slice(0, 7),
    anno: Number(oggi().slice(0, 4)),
    persona: '',
    conto: '',
    cerca: '',
    vistaCat: 'mese',
    catAperta: '',
    spesaTesto: '',
    spesaReparto: '',
    vistaMov: 'lista',
    calScala: 'mese',
    calSettimana: '',
    btcPeriodo: 'mese',
    btcScelto: '',
    calColore: 'persona',
    calGiorno: '',
    bolPeriodo: 'mese',
    bolTipo: '',
    bolScelto: '',
    foglio: null,
    prezzo: leggiLocale('bilancio.prezzo', null),
};
const pref = {
    get io() { return leggiLocale('bilancio.io', ''); },
    set io(v) { scriviLocale('bilancio.io', v); },
    get unita() { return leggiLocale('bilancio.unita', 'BTC'); },
    set unita(v) { scriviLocale('bilancio.unita', v); },
    // Whose funds the app shows, '' for everyone; opening a wallet narrows it only until back.
    get vista() { return leggiLocale('bilancio.vista', ''); },
    set vista(v) { scriviLocale('bilancio.vista', v); },
};
S.persona = pref.vista;
S.aperti = new Set();

// ---------- small helpers ----------

function oggi() {
    return giorno(new Date());
}
function giorno(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function leggiLocale(k, def) {
    if (demo?.locale.has(k)) return demo.locale.get(k);
    try { const v = localStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch { return def; }
}
function scriviLocale(k, v) {
    if (demo) { demo.locale.set(k, v); return; }
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* nothing to remember then */ }
}
function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function euro(n, segno = false) {
    const s = Math.abs(n).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${n < 0 ? '−' : segno && n > 0 ? '+' : ''}€ ${s}`;
}
function euroTondo(n) {
    return `${n < 0 ? '−' : ''}€ ${Math.round(Math.abs(n)).toLocaleString('it-IT')}`;
}
function btc(n) {
    if (pref.unita === 'SAT') return `${Math.round(n * 1e8).toLocaleString('it-IT')} sat`;
    return `${n.toLocaleString('it-IT', { minimumFractionDigits: 8, maximumFractionDigits: 8 })} BTC`;
}
// Accepts "12,50", "12.50", "1.234,56", "1,234.56", "-€ 3,00", "12.34 EUR".
function numero(s) {
    let t = String(s ?? '').trim().replace(/[^\d,.\-+]/g, '');
    const v = t.lastIndexOf(','), p = t.lastIndexOf('.');
    if (v >= 0 && p >= 0) t = v > p ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else if (v >= 0) t = t.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(t);
    return Number.isFinite(n) ? n : NaN;
}
function nuovoId() {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
function nomeMese(ym) {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
}
function spostaMese(ym, d) {
    const [y, m] = ym.split('-').map(Number);
    const t = new Date(y, m - 1 + d, 1);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`;
}
function perUso(valori) {
    const n = new Map();
    for (const v of valori) if (v) n.set(v, (n.get(v) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}
function avvisa(testo) {
    const el = document.getElementById('avviso');
    el.textContent = testo;
    el.hidden = false;
    clearTimeout(avvisa.t);
    avvisa.t = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------- CSV, the same shape the web app writes (righeCSV and cella are in conflitti.js) ----------

function daCSV(p, testo) {
    const [testa, ...corpo] = righeCSV((testo || '').replace(/^﻿/, ''));
    if (!testa) return [];
    return corpo.map(r => {
        const o = Object.fromEntries(testa.map((k, i) => [k, r[i] ?? '']));
        return {
            tipo: p.tipo, conto: p.nome, persona: p.persona, id: o.id || nuovoId(), data: o.data,
            importo: p.tipo === 'fiat' ? Number(o.importo) || 0 : 0,
            tipologia: o.tipologia || '', categoria: o.categoria || '', descrizione: o.descrizione || '',
            euro: p.tipo === 'bitcoin' ? Number(o.euro) || 0 : 0,
            bitcoin: p.tipo === 'bitcoin' ? Number(o.bitcoin) || 0 : 0,
            prezzo: o.prezzo ? Number(o.prezzo) : null,
        };
    });
}

function aCSV(tipo, righe) {
    const valore = (m, k) => {
        if (k === 'importo' || k === 'euro') return m[k].toFixed(2);
        if (k === 'bitcoin') return m.bitcoin.toFixed(8);
        if (k === 'prezzo') return m.prezzo == null ? '' : String(Math.round(m.prezzo * 100) / 100);
        return m[k];
    };
    const ordinate = [...righe].sort((a, b) => a.data.localeCompare(b.data));
    return [COLONNE[tipo].join(','), ...ordinate.map(m => COLONNE[tipo].map(k => cella(valore(m, k))).join(','))].join('\n') + '\n';
}

// ---------- demo ----------

// Three made-up people whose funds make the app suggest a different profile, and different moves, for each.
const DEMO_PREZZO = 90000;
const DEMO_PERSONE = [
    { nome: 'Giulia', setup: 'nocoiner', articoli: ['iniziare', 'cuscinetto'],
        storia: 'Stipendio fisso e tutti i risparmi in banca, nessun bitcoin: la piramide ha un piano solo, gli euro.' },
    { nome: 'Luca', setup: 'ortix', articoli: ['hot', 'piramide'],
        storia: 'Ha accumulato con un PAC per un anno e mezzo, ma tiene troppi bitcoin sull’hot wallet del telefono e troppi euro fermi sul conto.' },
    { nome: 'Marco', setup: 'positivo', articoli: ['vivere', 'ln'],
        storia: 'Compra dal 2019, oggi i suoi bitcoin valgono molto più di quanto li ha pagati e paga in sats. Il suo wallet Lightning però è cresciuto ben oltre i 1.000 €.' },
];
// Rough BTC/EUR prices, straight lines in between: enough for believable purchases.
const DEMO_STORICO = [['2019-01', 3500], ['2019-06', 9500], ['2020-03', 5500], ['2020-12', 20000], ['2021-04', 48000],
    ['2021-07', 28000], ['2021-11', 57000], ['2022-06', 19000], ['2022-12', 16000], ['2023-12', 39000], ['2024-03', 63000],
    ['2024-08', 54000], ['2024-12', 95000], ['2025-04', 75000], ['2025-10', 100000], ['2026-03', 80000], ['2026-11', DEMO_PREZZO]];

function demoPrezzo(ym) {
    const t = x => Number(x.slice(0, 4)) * 12 + Number(x.slice(5, 7));
    if (t(ym) <= t(DEMO_STORICO[0][0])) return DEMO_STORICO[0][1];
    for (let i = 1; i < DEMO_STORICO.length; i++) {
        const [a, pa] = DEMO_STORICO[i - 1], [b, pb] = DEMO_STORICO[i];
        if (t(ym) <= t(b)) return Math.round(pa + ((pb - pa) * (t(ym) - t(a))) / (t(b) - t(a)));
    }
    return DEMO_PREZZO;
}

function datiDemo() {
    let seme = 7;
    const caso = (min, max) => { seme = (seme * 16807) % 2147483647; return Math.round((min + ((seme - 1) / 2147483646) * (max - min)) * 100) / 100; };
    const fs = {}, righe = {}, finoA = oggi();
    let n = 0;
    const riga = (persona, conto, data, valori) => {
        if (data > finoA) return;
        (righe[`${persona}/${conto}/${data.slice(0, 4)}.csv`] ||= []).push([`demo${++n}`, data, ...valori]);
    };
    const euro = (persona, conto, data, importo, tipologia, categoria, descrizione) =>
        riga(persona, conto, data, [importo.toFixed(2), persona, conto, tipologia, categoria, descrizione]);
    const sats = (persona, conto, data, eur, btc, descrizione) =>
        riga(persona, conto, data, [eur.toFixed(2), btc.toFixed(8), eur > 0 ? demoPrezzo(data.slice(0, 7)) : '', persona, conto, descrizione]);
    const portafoglio = (persona, nome, meta) => { fs[`${persona}/${nome}/portafoglio.json`] = JSON.stringify({ nome, ...meta }); };
    const ultimi = k => Array.from({ length: k }, (_, i) => spostaMese(finoA.slice(0, 7), i - k + 1));
    const mesiTra = (da, a) => { const out = []; for (let m = da; m <= a; m = spostaMese(m, 1)) out.push(m); return out; };

    // Twelve months of an ordinary life on a current account, the first day bringing the starting balance.
    const vita = (persona, conto, saldo, stipendio, affitto) => ultimi(13).forEach((ym, i) => {
        if (!i) euro(persona, conto, `${ym}-01`, saldo, 'Saldo iniziale', 'Giroconto', 'saldo di partenza');
        euro(persona, conto, `${ym}-02`, -affitto, 'Affitto', 'Casa', 'affitto');
        [['04', 'supermercato'], ['11', 'discount'], ['18', 'supermercato'], ['25', 'mercato']].forEach(([g, d]) => euro(persona, conto, `${ym}-${g}`, -caso(60, 95), 'Spesa', 'Cibo', d));
        euro(persona, conto, `${ym}-09`, -caso(40, 75), 'Bolletta luce', 'Casa', 'luce');
        if (Number(ym.slice(5)) % 2) euro(persona, conto, `${ym}-16`, -caso(30, 90), 'Bolletta gas', 'Casa', 'gas');
        euro(persona, conto, `${ym}-14`, -caso(20, 60), 'Bar', 'Svago', 'aperitivo');
        euro(persona, conto, `${ym}-21`, -caso(40, 70), 'Carburante', 'Trasporti', 'benzina');
        euro(persona, conto, `${ym}-27`, stipendio, 'Stipendio', 'Entrate', 'stipendio');
    });

    portafoglio('Giulia', 'Conto corrente', { valuta: 'EUR' });
    portafoglio('Giulia', 'Conto deposito', { valuta: 'EUR' });
    vita('Giulia', 'Conto corrente', 3000, 1750, 600);
    euro('Giulia', 'Conto deposito', `${ultimi(13)[0]}-01`, 5000, 'Saldo iniziale', 'Giroconto', 'saldo di partenza');

    portafoglio('Luca', 'Conto corrente', { valuta: 'EUR' });
    portafoglio('Luca', 'Coldcard', { valuta: 'BTC', custodia: 'cold' });
    portafoglio('Luca', 'BlueWallet', { valuta: 'BTC', custodia: 'hot' });
    portafoglio('Luca', 'Phoenix', { valuta: 'BTC', rete: 'LN' });
    vita('Luca', 'Conto corrente', 1000, 2100, 850);
    mesiTra('2024-01', '2025-06').forEach(ym => sats('Luca', 'Coldcard', `${ym}-05`, 200, 200 / demoPrezzo(ym), 'PAC'));
    mesiTra('2025-01', '2025-06').forEach(ym => sats('Luca', 'BlueWallet', `${ym}-15`, 250, 250 / demoPrezzo(ym), 'acquisto'));
    sats('Luca', 'BlueWallet', '2025-07-01', 0, -0.002, 'ricarica Lightning');
    sats('Luca', 'Phoenix', '2025-07-01', 0, 0.002, 'ricarica da BlueWallet');
    sats('Luca', 'Phoenix', '2025-09-12', 0, -0.0003, 'pizza');
    sats('Luca', 'Phoenix', '2026-01-20', 0, -0.0003, 'libro');

    portafoglio('Marco', 'Conto corrente', { valuta: 'EUR' });
    portafoglio('Marco', 'Coldcard', { valuta: 'BTC', custodia: 'cold' });
    portafoglio('Marco', 'Sparrow', { valuta: 'BTC', custodia: 'hot' });
    portafoglio('Marco', 'Phoenix', { valuta: 'BTC', rete: 'LN' });
    vita('Marco', 'Conto corrente', 2400, 2400, 900);
    mesiTra('2019-01', '2021-12').forEach(ym => sats('Marco', 'Coldcard', `${ym}-05`, 300, 300 / demoPrezzo(ym), 'PAC'));
    ultimi(13).forEach(ym => {
        euro('Marco', 'Conto corrente', `${ym}-28`, -900, 'Bitcoin', 'Investimento', 'PAC bitcoin');
        sats('Marco', 'Coldcard', `${ym}-28`, 900, 900 / demoPrezzo(ym), 'PAC');
    });
    sats('Marco', 'Coldcard', '2024-05-10', 0, -0.16, 'verso Sparrow');
    sats('Marco', 'Sparrow', '2024-05-10', 0, 0.16, 'da Coldcard');
    sats('Marco', 'Sparrow', '2025-02-01', 0, -0.052, 'ricarica Lightning');
    sats('Marco', 'Phoenix', '2025-02-01', 0, 0.052, 'ricarica da Sparrow');
    ultimi(6).forEach((ym, i) => sats('Marco', 'Phoenix', `${ym}-${10 + i}`, 0, -0.0012, ['spesa al mercato', 'cena', 'carta regalo', 'barbiere', 'pizza', 'caffè'][i]));

    const testa = { fiat: COLONNE.fiat.join(','), bitcoin: COLONNE.bitcoin.join(',') };
    for (const [k, r] of Object.entries(righe)) {
        const meta = JSON.parse(fs[`${k.split('/').slice(0, 2).join('/')}/portafoglio.json`]);
        fs[k] = [testa[VALUTA[meta.valuta]], ...r.sort((a, b) => a[1].localeCompare(b[1])).map(x => x.join(','))].join('\n') + '\n';
    }
    return fs;
}

function archivioDemo(fs) {
    const mtime = {};
    let orologio = 1;
    return {
        cartella: () => 'Demo',
        permesso: () => true,
        chiediPermesso() {},
        scegliCartella() { avvisa('Nella demo i dati sono di esempio: esci dalla demo per scegliere la tua cartella.'); },
        impostaCartella() {},
        elenco(sub) {
            const pre = sub ? `${sub}/` : '', visti = new Map();
            for (const k of Object.keys(fs)) {
                if (!k.startsWith(pre)) continue;
                const resto = k.slice(pre.length), i = resto.indexOf('/');
                const nome = i < 0 ? resto : resto.slice(0, i);
                visti.set(nome, { nome, dir: i >= 0, mtime: i < 0 ? mtime[k] || 1 : 0, size: i < 0 ? fs[k].length : 0 });
            }
            return JSON.stringify([...visti.values()]);
        },
        leggi: k => fs[k] ?? null,
        scrivi(k, t) { fs[k] = t; mtime[k] = ++orologio; return ''; },
        cestina(dir) { for (const k of Object.keys(fs)) if (k.startsWith(`${dir}/`)) delete fs[k]; return ''; },
        spesaCartella: () => 'Demo/Spesa',
        spesaCartellaScelta: () => '',
        spesaElenco: () => JSON.stringify(Object.keys(fs).filter(k => k.startsWith('Spesa/')).map(k => k.slice(6))),
        spesaLeggi: n => fs[`Spesa/${n}`] ?? null,
        spesaScrivi(n, t) { fs[`Spesa/${n}`] = t; return ''; },
        spesaNonVa: () => '',
        scegliCartellaSpesa() { avvisa('Nella demo i dati sono di esempio: esci dalla demo per scegliere la tua cartella.'); },
        impostaCartellaSpesa() {},
        detta() { avvisa('Nella demo il microfono è spento: esci dalla demo per dettare la tua lista.'); },
    };
}

function entraDemo(persona = DEMO_PERSONE[0].nome) {
    if (!demo) {
        demo = { locale: new Map([['bilancio.avviato', true], ['bilancio.tour', true], ['bilancio.prezzo', { eur: DEMO_PREZZO, ts: Date.now() }]]) };
        A = archivioDemo(datiDemo());
        S.file = {};
        S.prezzo = leggiLocale('bilancio.prezzo', null);
        carica();
    }
    pref.io = persona;
    Object.assign(S, { persona, conto: '', tab: 'home' });
}

function esciDemo() {
    demo = null;
    A = ARCHIVIO;
    Object.assign(S, { file: {}, persona: '', conto: '', tab: 'home', portafogli: new Map(), conflitti: [], esitoConflitti: null, erroriConflitti: {}, vecchioFormato: false });
    S.persona = pref.vista;
    S.prezzo = leggiLocale('bilancio.prezzo', null);
    if (A.permesso() && A.cartella()) caricaEUnisci();
    if (pronto()) aggiornaPrezzo();
}

function schedaDemo() {
    const p = DEMO_PERSONE.find(x => x.nome === S.persona);
    return `<div class="scheda demo">
        <div class="chips">${DEMO_PERSONE.map(x => `<button class="chip btc${x === p ? ' attivo' : ''}" data-az="persona" data-val="${x.nome}">${SETUP[x.setup].icona} ${x.nome}</button>`).join('')}</div>
        ${p ? `<p class="nota">${esc(p.storia)}</p>${approfondisci(...p.articoli)}` : ''}
    </div>`;
}

function foglioDemo() {
    return `
        <h2>🎓 Demo</h2>
        <p class="nota">Tre persone di esempio con i fondi divisi in modi diversi. Per ognuna l’app suggerisce un profilo della piramide e cosa spostare: un modo per imparare a gestire i bitcoin, non un consiglio finanziario.</p>
        ${DEMO_PERSONE.map(p => `<button class="voce-menu" data-az="demo-persona" data-val="${p.nome}"><b>${SETUP[p.setup].icona}</b><span>${p.nome} · ${esc(SETUP[p.setup].nome)}<small>${esc(p.storia)}</small></span></button>`).join('')}
        <p class="nota">Puoi aggiungere movimenti e provare i profili: resta tutto in memoria e sparisce quando esci dalla demo.</p>
    `;
}

// ---------- portfolios and files ----------

function elenco(sub) {
    try { return JSON.parse(A.elenco(sub) || '[]'); } catch { return []; }
}

function carica() {
    const conflitti = new Map();
    const segnaCopie = (cartella, figli) => {
        for (const f of figli) {
            // Names starting with a dot or a tilde are files Syncthing has not finished writing.
            if (f.dir || /^[.~]/.test(f.nome) || !Conflitti.eCopia(f.nome)) continue;
            const file = cartella + Conflitti.originale(f.nome);
            (conflitti.get(file) || conflitti.set(file, { file, copie: [] }).get(file)).copie.push(cartella + f.nome);
        }
    };
    const portafogli = new Map();
    const presenti = new Set();
    const radice = elenco('');
    segnaCopie('', radice);
    for (const d of radice) {
        if (!d.dir || d.nome.startsWith('.')) continue;
        const cartelle = elenco(d.nome);
        // The shopping list looks after its own copies (spesa.js); a person called Spesa has wallet folders in it.
        if (d.nome === 'Spesa' && !cartelle.some(c => c.dir && !c.nome.startsWith('.'))) continue;
        segnaCopie(`${d.nome}/`, cartelle);
        for (const c of cartelle) {
            if (!c.dir || c.nome.startsWith('.')) continue;
            const cartella = `${d.nome}/${c.nome}`;
            const figli = elenco(cartella);
            segnaCopie(`${cartella}/`, figli);
            if (!figli.some(f => f.nome === 'portafoglio.json')) continue;
            let meta = {};
            try { meta = JSON.parse(A.leggi(`${cartella}/portafoglio.json`) || '{}'); } catch { meta = {}; }
            const valuta = meta.valuta === 'BTC' ? 'BTC' : 'EUR';
            // A bitcoin portfolio is on-chain unless its file says Lightning, and cold unless it says hot.
            const rete = valuta === 'BTC' ? (meta.rete === 'LN' ? 'LN' : 'onchain') : null;
            const strato = valuta !== 'BTC' ? 'fiat' : rete === 'LN' ? 'ln' : meta.custodia === 'hot' ? 'hot' : 'cold';
            const p = { persona: d.nome, nome: meta.nome || c.nome, cartella, valuta, tipo: VALUTA[valuta], rete, strato, stratoScelto: rete === 'LN' || !!meta.custodia };
            portafogli.set(`${p.persona}/${p.nome}`, p);
            for (const f of figli) {
                if (!ANNO_CSV.test(f.nome)) continue;
                const k = `${cartella}/${f.nome}`;
                presenti.add(k);
                const x = S.file[k];
                if (x && x.mtime === f.mtime && x.size === f.size && x.conto === p.nome && x.tipo === p.tipo) continue;
                S.file[k] = { mtime: f.mtime, size: f.size, conto: p.nome, persona: p.persona, tipo: p.tipo, righe: daCSV(p, A.leggi(k)) };
            }
        }
    }
    for (const k of Object.keys(S.file)) if (!presenti.has(k)) delete S.file[k];
    S.portafogli = portafogli;
    // Same order on every device, so two phones merging the same copies write the same file.
    S.conflitti = [...conflitti.values()].map(g => ({ ...g, copie: g.copie.sort() }));
    ricordaFile(radice);
    // The layout before portfolios had their own folders; Syncthing may still be bringing the new one.
    S.vecchioFormato = !portafogli.size && radice.some(d => d.dir && (d.nome === 'fiat' || d.nome === 'bitcoin'));
}

// ---------- Syncthing conflicts: the merging is in conflitti.js, here are the files ----------

const FILE_JSON = ['regole.json', 'ricorrenti.json', 'piramide.json'];

function infoFile(k) {
    const i = k.lastIndexOf('/');
    return elenco(k.slice(0, Math.max(i, 0))).find(f => f.nome === k.slice(i + 1));
}

// Two versions alone cannot tell a row added on one side from a row deleted on the other. So the phone remembers,
// for each file, what it held when it last came from another device (ids, at ts) and what was removed here (tolti).
function ricordaFile(radice) {
    const visti = leggiLocale('bilancio.visti', {});
    const inConflitto = new Set(S.conflitti.map(g => g.file));
    const file = [...Object.entries(S.file).map(([k, f]) => [k, f.mtime, f.size]),
        ...radice.filter(f => FILE_JSON.includes(f.nome)).map(f => [f.nome, f.mtime, f.size])];
    let nuovi = false;
    for (const [k, m, s] of file) {
        const v = visti[k];
        if (inConflitto.has(k) || (v && v.m === m && v.s === s)) continue;
        const ids = Conflitti.chiavi(k.split('/').pop(), A.leggi(k));
        if (!ids) continue;
        const ci = new Set(ids);
        visti[k] = { m, s, ts: Date.now(), ids, tolti: (v?.tolti || []).filter(x => !ci.has(x)) };
        nuovi = true;
    }
    if (nuovi) scriviLocale('bilancio.visti', visti);
}

// Every write of the app goes through here, so its own changes are not mistaken for another device's.
function scriviFile(k, testo) {
    const nome = k.split('/').pop();
    const prima = Conflitti.chiavi(nome, A.leggi(k)) || [];
    const errore = A.scrivi(k, testo);
    if (errore) return errore;
    const visti = leggiLocale('bilancio.visti', {}), dopo = Conflitti.chiavi(nome, testo), f = infoFile(k);
    if (dopo && f) {
        const ci = new Set(dopo), v = visti[k] || { ts: 0, ids: [], tolti: [] };
        const tolti = [...new Set([...v.tolti, ...prima])].filter(x => !ci.has(x)).slice(-500);
        visti[k] = { ...v, m: f.mtime, s: f.size, tolti };
        scriviLocale('bilancio.visti', visti);
    }
    return '';
}

function caricaEUnisci() {
    carica();
    // Nothing in the folder is touched before the user has finished choosing it.
    if (pronto()) risolviConflitti();
}

function storiaConflitti() {
    return leggiLocale('bilancio.conflitti', []);
}

function pianoConflitto(g) {
    const nome = g.file.split('/').pop(), cartella = g.file.slice(0, -nome.length - 1);
    const copie = g.copie.map(percorso => ({ percorso, nome: percorso.split('/').pop(), testo: A.leggi(percorso) }));
    const principale = infoFile(g.file) ? A.leggi(g.file) : null;
    const base = { file: g.file, nome, copie, principale };
    const intero = (titolo, perche, opzioni, suggerita) => ({ ...base, manuale: true, dubbi: [{ id: JSON.stringify(['file', g.file, titolo, copie.map(c => [c.nome, c.testo])]), titolo, perche, opzioni, suggerita }] });
    if (!infoFile(g.file)) {
        const recente = copie.reduce((a, c) => (Conflitti.quando(c.nome) > Conflitti.quando(a.nome) ? c : a));
        return intero('Manca il file principale', 'C’è solo la copia in conflitto: il file è stato cancellato, oppure Syncthing non l’ha ancora portato. Se arriva dopo, l’app li unisce.',
            [{ k: 'ripristina', etichetta: 'Usa la copia come file principale', copia: recente }, { k: 'lascia', etichetta: 'Aspetta: non toccare niente' }], 'ripristina');
    }
    const p = [...S.portafogli.values()].find(x => x.cartella === cartella);
    const altrove = new Map();
    for (const [k, f] of Object.entries(S.file)) if (k !== g.file) for (const riga of f.righe) altrove.set(riga.id, { file: k, riga });
    const x = { ...base, noti: leggiLocale('bilancio.visti', {})[g.file], altrove, segno: p ? { persona: p.persona, conto: p.nome } : {} };
    try {
        return { ...x, ...Conflitti.unisci(x) };
    } catch (e) {
        return intero('Non si possono unire da soli', `Motivo: ${e.message}. Conviene aprirli dal PC e correggere il file; oppure scegli quale tenere, le altre versioni restano nel backup.`,
            [{ k: 'lascia', etichetta: 'Non toccare niente' }, { k: 'principale', etichetta: 'Tieni la versione principale' },
                ...copie.map((c, i) => ({ k: `copia${i}`, etichetta: `Tieni ${copie.length > 1 ? `la copia ${i + 1}` : 'la copia'}`, copia: c }))], 'lascia');
    }
}

// Backup, write, read back, check, and only then delete. Any step that fails leaves the copies where they are.
function risolviFile(g, scelte) {
    let piano = pianoConflitto(g);
    const { file, copie, principale } = piano;
    const ok = errore => { if (errore) throw new Error(errore); };
    const radice = `.cestino/conflitti/${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}-${nuovoId()}`;
    const salva = k => ok(A.copia(k, `${radice}/${k}`));
    const ferma = (k, testo) => { if (A.leggi(k) !== testo) throw new Error('i file stanno cambiando: riprovo alla prossima apertura'); };
    const elimina = c => { ferma(c.percorso, c.testo); ok(A.eliminaCopia(c.percorso, `${radice}/${c.percorso}`)); };
    const metti = c => {
        ok(A.copia(`${radice}/${c.percorso}`, file));
        if (A.leggi(file) !== A.leggi(c.percorso)) throw new Error('il file scritto non è uguale alla copia');
    };
    const esito = { file, copie: 0, aggiunte: [], backup: radice };

    if (piano.manuale) {
        const o = piano.dubbi[0].opzioni.find(x => x.k === scelte[piano.dubbi[0].id]);
        if (!o || o.k === 'lascia') return null;
        const via = o.k === 'ripristina' ? [o.copia] : copie;
        if (o.k !== 'ripristina') salva(file);
        via.forEach(c => salva(c.percorso));
        if (o.copia) metti(o.copia);
        via.forEach(elimina);
        return { ...esito, copie: via.length };
    }

    piano = { ...piano, ...Conflitti.unisci({ ...piano, scelte }) };
    // With doubts left only the safe part is written, and the copies stay until the last answer.
    if (piano.dubbi.length && !piano.cambiato) return null;
    if (piano.cambiato) salva(file);
    if (!piano.dubbi.length) copie.forEach(c => salva(c.percorso));
    ferma(file, principale);
    copie.forEach(c => ferma(c.percorso, c.testo));
    if (piano.cambiato) ok(scriviFile(file, piano.testo));
    const scritto = A.leggi(file);
    const manca = scritto !== piano.testo ? 'il file riletto non è quello scritto' : Conflitti.verifica({ ...piano, scritto });
    if (manca) {
        if (piano.cambiato) ok(A.copia(`${radice}/${file}`, file));
        throw new Error(`verifica non riuscita, ${manca}`);
    }
    for (const { id, file: altro } of piano.sposta) {
        const p = [...S.portafogli.values()].find(x => altro.startsWith(`${x.cartella}/`));
        salva(altro);
        cambiaAnno(p, altro.slice(-8, -4), r => r.filter(m => m.id !== id));
    }
    if (!piano.dubbi.length) copie.forEach(elimina);
    return { ...esito, copie: piano.dubbi.length ? 0 : copie.length, aggiunte: piano.aggiunte.map(x => (x.nome ? x.nome : descriviRiga(x))) };
}

// scelte: { doubt id: option }. Returns how many copies are gone.
function risolviConflitti(scelte = {}) {
    const fatti = [];
    S.erroriConflitti = {};
    // Putting back a missing file leaves its other copies to be merged into it, hence more than one round.
    for (let giro = 0, ancora = true; ancora && giro < 10; giro++) {
        ancora = false;
        for (const g of [...S.conflitti]) {
            if (S.erroriConflitti[g.file]) continue;
            try {
                const x = risolviFile(g, scelte);
                if (!x) continue;
                fatti.push(x);
                if (x.copie && x.copie < g.copie.length) ancora = true;
            } catch (e) {
                S.erroriConflitti[g.file] = e.message;
            }
        }
        carica();
    }
    if (fatti.length) {
        scriviLocale('bilancio.conflitti', [...fatti.map(x => ({ ...x, ts: Date.now() })), ...storiaConflitti()].slice(0, 20));
        S.esitoConflitti = { copie: fatti.reduce((n, x) => n + x.copie, 0), aggiunte: fatti.reduce((n, x) => n + x.aggiunte.length, 0) };
    }
    return fatti.reduce((n, x) => n + x.copie, 0);
}

function descriviRiga(r) {
    const soldi = [Number(r.importo ?? r.euro) ? euro(Number(r.importo) || Number(r.euro)) : '', Number(r.bitcoin) ? btc(Number(r.bitcoin)) : ''].filter(Boolean).join(' · ');
    return [String(r.data || '').split('-').reverse().join('/'), soldi || '€ 0,00', r.descrizione].filter(Boolean).join(' · ');
}

function descriviFile(k) {
    const [persona, conto, anno] = k.split('/');
    if (anno) return anno === 'portafoglio.json' ? `${persona} · ${conto}` : `${persona} · ${conto} · ${anno.replace('.csv', '')}`;
    return { 'regole.json': 'Regole delle categorie', 'ricorrenti.json': 'Pagamenti ricorrenti', 'piramide.json': 'Piramide dei fondi' }[k] || k;
}

function avvisoConflitti() {
    const n = S.conflitti.length, e = S.esitoConflitti;
    if (n) {
        return `<button class="conflitto" data-az="conflitti">⚠ ${n === 1 ? 'Un file in conflitto' : `${n} file in conflitto`} da controllare: ${n === 1 ? 'c’è' : 'ci sono'} già un suggerimento.<br><small>Tocca per vedere e confermare</small></button>`;
    }
    if (!e) return '';
    return `<div class="conflitto risolto"><button data-az="conflitti">✓ Conflitti di Syncthing risolti: ${e.aggiunte === 1 ? 'una voce recuperata' : `${e.aggiunte} voci recuperate`}, ${e.copie === 1 ? 'una copia eliminata' : `${e.copie} copie eliminate`}. <u>Dettagli</u></button><button data-az="conflitti-visti" aria-label="Chiudi">✕</button></div>`;
}

function contenutoScelta(o, d) {
    if (o.valore !== undefined) {
        const v = o.valore;
        return v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join(' · ') || 'vuoto' : String(v);
    }
    if (o.copia) return o.copia.nome;
    if (!o.riga) return '';
    // Under the usual line, the fields on which the versions disagree.
    const righe = d.opzioni.map(x => x.riga).filter(Boolean);
    const diversi = ['tipologia', 'categoria', 'prezzo', ...Object.keys(o.riga).filter(k => !['id', 'data', 'importo', 'euro', 'bitcoin', 'descrizione', 'tipologia', 'categoria', 'prezzo', 'persona', 'conto', 'tipo'].includes(k))]
        .filter(k => new Set(righe.map(x => String(x[k] ?? ''))).size > 1);
    return [descriviRiga(o.riga), ...diversi.map(k => `${k}: ${o.riga[k] || 'vuoto'}`)].join('\n');
}

function foglioConflitti(f) {
    f.mostrati = [];
    const blocchi = S.conflitti.map(g => {
        const piano = pianoConflitto(g), errore = S.erroriConflitti[g.file];
        return `<h3>${esc(descriviFile(g.file))}</h3>
            ${errore ? `<p class="errore">Non ho cancellato niente: ${esc(errore)}.</p>` : ''}
            ${piano.dubbi.map(d => {
                const n = f.mostrati.push(d) - 1, scelta = f.scelte[d.id] || d.suggerita;
                return `<div class="scheda dubbio"><b>${esc(d.titolo)}</b><p class="nota">${esc(d.perche)}</p>
                    ${d.opzioni.map(o => `<button class="scelta${o.k === scelta ? ' attivo' : ''}" data-az="conflitto-scegli" data-n="${n}" data-val="${o.k}" aria-pressed="${o.k === scelta}"><b>${esc(o.etichetta)}</b>${o.k === d.suggerita ? '<em>suggerito</em>' : ''}
                        ${contenutoScelta(o, d).split('\n').filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('')}</button>`).join('')}</div>`;
            }).join('')}`;
    }).join('');
    const storia = storiaConflitti();
    return `
        <h2>Conflitti<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        ${S.conflitti.length ? `<p class="nota">Le voci sicure sono già unite. Qui sotto quelle dubbie, con la scelta suggerita già selezionata. Prima di cancellare le copie ne resta un backup.</p>
            ${blocchi}
            <button class="bottone" data-az="conflitto-applica">Applica le scelte</button>` : '<p class="nota">Nessun conflitto da controllare.</p>'}
        ${storia.length ? `<h3>Già uniti</h3>${storia.map(x => `<div class="scheda dubbio"><b>${esc(descriviFile(x.file))}</b>
            <p class="nota">${new Date(x.ts).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })} · ${!x.copie ? 'copia tenuta, restavano dubbi' : x.copie === 1 ? 'una copia eliminata' : `${x.copie} copie eliminate`}<br>Backup: <code>${esc(x.backup)}</code></p>
            ${x.aggiunte.length ? `<small>Voci recuperate</small>${x.aggiunte.map(t => `<div>${esc(t)}</div>`).join('')}` : ''}</div>`).join('')}` : ''}
    `;
}

function tutti(tipo) {
    return Object.values(S.file).filter(f => f.tipo === tipo).flatMap(f => f.righe);
}

function portafogliDi(tipo) {
    return [...S.portafogli.values()].filter(p => p.tipo === tipo);
}

// Android storage and Windows ignore case, so "Mps" and "MPS" are the same folder: one portfolio.
function stesso(a, b) {
    return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

function trovaPortafoglio(persona, nome) {
    return [...S.portafogli.values()].find(p => stesso(p.persona, persona) && (stesso(p.nome, nome) || stesso(p.cartella.split('/')[1], nome)));
}

function nomeCartella(s) {
    return String(s || '').replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '').trim();
}

function metaPortafoglio(nome, valuta, strato) {
    if (valuta !== 'BTC') return { nome, valuta };
    return strato === 'ln' ? { nome, valuta, rete: 'LN' } : { nome, valuta, custodia: strato === 'hot' ? 'hot' : 'cold' };
}

function creaPortafoglio(persona, nome, valuta, strato) {
    persona = String(persona || '').trim();
    nome = String(nome || '').trim();
    if (!persona) throw new Error('Manca la persona');
    if (!nome) throw new Error('Manca il nome del portafoglio');
    if (trovaPortafoglio(persona, nome)) throw new Error(`${persona} ha già un portafoglio "${nome}"`);
    // An existing person folder is reused whatever its case, so "alan" does not start a second Alan.
    const cp = elenco('').find(d => d.dir && stesso(d.nome, persona))?.nome || nomeCartella(persona);
    const cn = nomeCartella(nome);
    if (!cp || !cn) throw new Error('Nome non valido');
    if (elenco(cp).some(d => stesso(d.nome, cn))) throw new Error(`C'è già una cartella ${cp}/${cn}`);
    const errore = scriviFile(`${cp}/${cn}/portafoglio.json`, JSON.stringify(metaPortafoglio(nome, valuta, strato), null, 2) + '\n');
    if (errore) throw new Error(errore);
    carica();
    return trovaPortafoglio(cp, nome);
}

// Keys the app does not know (written by hand or by the web app) survive the rewrite.
function aggiornaMeta(p, cambia) {
    let meta = {};
    try { meta = JSON.parse(A.leggi(`${p.cartella}/portafoglio.json`) || '{}'); } catch { meta = {}; }
    const errore = scriviFile(`${p.cartella}/portafoglio.json`, JSON.stringify(cambia(meta), null, 2) + '\n');
    if (errore) throw new Error(errore);
    carica();
}

function cambiaStrato(p, strato) {
    aggiornaMeta(p, meta => {
        delete meta.rete;
        delete meta.custodia;
        return { ...meta, ...metaPortafoglio(p.nome, 'BTC', strato) };
    });
}

// The folder keeps its name: the one shown lives in portafoglio.json, and the CSVs are rewritten to match it.
function rinominaPortafoglio(p, nome) {
    nome = String(nome || '').trim();
    if (!nome) throw new Error('Manca il nome');
    if (nome === p.nome) return p;
    const altro = trovaPortafoglio(p.persona, nome);
    if (altro && altro.cartella !== p.cartella) throw new Error(`${p.persona} ha già un portafoglio "${altro.nome}"`);
    aggiornaMeta(p, meta => ({ ...meta, nome }));
    const nuovo = [...S.portafogli.values()].find(x => x.cartella === p.cartella);
    for (const k of Object.keys(S.file).filter(k => k.startsWith(`${p.cartella}/`))) cambiaAnno(nuovo, k.slice(-8, -4), r => r);
    if (S.conto === p.nome) S.conto = nome;
    return nuovo;
}

// The folder goes to .cestino inside the data folder rather than away: Syncthing carries the move, and a
// wallet deleted by mistake comes back by moving it out again.
function eliminaPortafoglio(p) {
    if (typeof A.cestina !== 'function') throw new Error('Questa versione dell’app non sa eliminare: aggiornala');
    const errore = A.cestina(p.cartella);
    if (errore) throw new Error(errore);
    if (S.conto === p.nome) S.conto = '';
    carica();
}

// Two rows, one out of each portfolio, so nothing is earned or spent: giroconto keeps euro moves out of the
// expenses, and bitcoin moves carry no euro so the average price stays the same. A fee leaves the first one too.
function salvaTrasferimento(v) {
    const da = S.portafogli.get(v.da), a = S.portafogli.get(v.a);
    if (!da || !a) throw new Error('Scegli da quale portafoglio e verso quale');
    if (da === a) throw new Error('Scegli due portafogli diversi');
    if (da.tipo !== a.tipo) throw new Error('Si sposta solo euro con euro e bitcoin con bitcoin');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.data)) throw new Error('Data non valida');
    const descr = v.descrizione.trim();
    const riga = (p, campi) => ({ tipo: p.tipo, id: nuovoId(), data: v.data, persona: p.persona, conto: p.nome,
        importo: 0, tipologia: '', categoria: '', euro: 0, bitcoin: 0, prezzo: null, ...campi });
    let righe;
    if (da.tipo === 'fiat') {
        const n = Math.abs(numero(v.quanto));
        if (!(n > 0)) throw new Error('Scrivi quanti euro sposti');
        const giro = { tipologia: 'Giroconto', categoria: 'Giroconto' };
        righe = [riga(da, { ...giro, importo: -n, descrizione: descr || `Giroconto verso ${a.nome}` }),
            riga(a, { ...giro, importo: n, descrizione: descr || `Giroconto da ${da.nome}` })];
    } else {
        const q = Math.abs(satsDa(v.quanto)), fee = Math.abs(satsDa(v.commissione));
        if (!q) throw new Error('Scrivi quanti sats arrivano');
        righe = [riga(da, { bitcoin: -(q + fee) / 1e8, descrizione: `${descr || `verso ${a.nome}`}${fee ? ` · commissione ${fee.toLocaleString('it-IT')} sat` : ''}` }),
            riga(a, { bitcoin: q / 1e8, descrizione: descr || `da ${da.nome}` })];
    }
    for (const m of righe) salvaMovimento(m);
    return { da, a };
}

// Every save starts from what is on disk right now, so a year Syncthing just brought in is not overwritten
// with the copy this screen loaded earlier.
function cambiaAnno(p, anno, cambia) {
    carica();
    const k = `${p.cartella}/${anno}.csv`;
    const righe = cambia([...(S.file[k]?.righe || [])]).map(m => ({ ...m, conto: p.nome, persona: p.persona }));
    const errore = scriviFile(k, aCSV(p.tipo, righe));
    if (errore) throw new Error(errore);
    delete S.file[k];
    carica();
}

function portafoglioPer(m) {
    const p = trovaPortafoglio(m.persona, m.conto) || creaPortafoglio(m.persona, m.conto, m.tipo === 'fiat' ? 'EUR' : 'BTC');
    if (p.tipo !== m.tipo) throw new Error(`"${p.nome}" di ${p.persona} è un portafoglio in ${p.valuta === 'BTC' ? 'bitcoin' : 'euro'}`);
    return p;
}

function salvaMovimento(m, vecchio) {
    const p = portafoglioPer(m);
    m.conto = p.nome;
    m.persona = p.persona;
    const anno = m.data.slice(0, 4);
    if (vecchio && (vecchio.data.slice(0, 4) !== anno || vecchio.conto !== p.nome || vecchio.persona !== p.persona)) {
        const pv = trovaPortafoglio(vecchio.persona, vecchio.conto);
        if (pv) cambiaAnno(pv, vecchio.data.slice(0, 4), r => r.filter(x => x.id !== vecchio.id));
    }
    cambiaAnno(p, anno, r => [...r.filter(x => x.id !== m.id), m]);
}

function eliminaMovimento(m) {
    cambiaAnno(trovaPortafoglio(m.persona, m.conto), m.data.slice(0, 4), r => r.filter(x => x.id !== m.id));
}

// ---------- BTC price, the one online thing ----------

async function aggiornaPrezzo() {
    if (demo) return;
    const prova = async (url, leggi) => {
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) throw new Error(r.status);
        return leggi(await r.json());
    };
    try {
        let eur;
        try {
            eur = await prova('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=eur', d => d.bitcoin.eur);
        } catch {
            eur = await prova('https://api.kraken.com/0/public/Ticker?pair=XBTEUR', d => parseFloat(d.result.XXBTZEUR.c[0]));
        }
        if (!Number.isFinite(eur)) return;
        S.prezzo = { eur, ts: Date.now() };
        scriviLocale('bilancio.prezzo', S.prezzo);
        if (S.tab === 'bitcoin' || S.tab === 'home') disegna();
    } catch {
        // offline: the last price stays, with its date
    }
}

// The price on a past day, for valuing sats typed in with that date; one request per day, kept for the session.
const storico = {};
async function prezzoDel(data) {
    if (data === oggi() || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return S.prezzo?.eur ?? null;
    if (data in storico) return storico[data];
    storico[data] = null;
    try {
        const ts = Math.floor(new Date(`${data}T12:00:00Z`).getTime() / 1000);
        const r = await fetch(`https://mempool.space/api/v1/historical-price?currency=EUR&timestamp=${ts}`);
        const d = await r.json();
        const eur = Number(d?.prices?.[0]?.EUR);
        if (eur > 0) storico[data] = eur;
    } catch {
        // offline: the form falls back to today's price
    }
    return storico[data];
}

function prezzoNoto(data) {
    return (data !== oggi() && storico[data]) || S.prezzo?.eur || null;
}

// The sign typed in the amount decides the direction; the switch above only mirrors it, and tapping it flips the sign.
function conSegno(testo, uscita) {
    const t = String(testo || '').trim().replace(/^[-+−]\s*/, '');
    return uscita && t ? `-${t}` : t;
}

// ---------- charts ----------

// Month by month running total, from the first movement to this month.
function cumulataMensile(righe, valore) {
    if (!righe.length) return [];
    const perMese = new Map();
    for (const m of righe) perMese.set(m.data.slice(0, 7), (perMese.get(m.data.slice(0, 7)) || 0) + valore(m));
    const primo = [...perMese.keys()].sort()[0];
    const ultimo = oggi().slice(0, 7) > primo ? oggi().slice(0, 7) : primo;
    const serie = [];
    let tot = 0;
    for (let ym = primo; ym <= ultimo; ym = spostaMese(ym, 1)) {
        tot += perMese.get(ym) || 0;
        serie.push({ x: ym, y: tot });
    }
    return serie;
}

function etichettaMese(ym) {
    const [y, m] = ym.split('-');
    return `${MESI[Number(m) - 1]} ${y.slice(2)}`;
}

function grafico(titolo, serie, { colore = 'var(--fiat)', formato = euroTondo } = {}) {
    if (serie.length < 2) return '';
    const W = 300, H = 110;
    const ys = serie.map(p => p.y);
    const min = Math.min(0, ...ys), max = Math.max(0, ...ys);
    const sy = v => H - ((v - min) / (max - min || 1)) * H;
    const sx = i => (i / (serie.length - 1)) * W;
    const linea = serie.map((p, i) => `${i ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
    const zero = sy(0).toFixed(1);
    const ultimo = serie[serie.length - 1];
    // Year boundaries help read a long series.
    const anni = serie.map((p, i) => (p.x.endsWith('-01') && i ? `<line x1="${sx(i).toFixed(1)}" x2="${sx(i).toFixed(1)}" y1="0" y2="${H}" class="anno"/>` : '')).join('');
    return `<div class="scheda grafico">
        <div class="testa-grafico"><small>${esc(titolo)}</small><strong style="color:${colore}">${formato(ultimo.y)}</strong></div>
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
            ${anni}
            <line x1="0" x2="${W}" y1="${zero}" y2="${zero}" class="zero"/>
            <path d="${linea}L${W},${zero}L0,${zero}Z" fill="${colore}" opacity="0.15"/>
            <path d="${linea}" fill="none" stroke="${colore}" stroke-width="2" vector-effect="non-scaling-stroke"/>
        </svg>
        <div class="piede-grafico"><span>${etichettaMese(serie[0].x)}</span><span>max ${formato(max)}</span><span>${etichettaMese(ultimo.x)}</span></div>
    </div>`;
}

// ---------- views ----------

function filtroPersona(m) {
    return !S.persona || m.persona === S.persona;
}

// A wallet picked on the bitcoin side must not empty the euro views (and the other way round), where no chip shows it.
function filtroConto(m) {
    return !S.conto || m.conto === S.conto || !portafogliDi(m.tipo).some(p => p.nome === S.conto);
}

function persone() {
    return perUso([...tutti('fiat'), ...tutti('bitcoin')].map(m => m.persona));
}

// Whose funds are shown; the choice is remembered, so it doubles as the setting.
function chipsPersone(btcStile = false) {
    const lista = persone();
    if (lista.length < 2) return '';
    const c = btcStile ? ' btc' : '';
    return `<div class="chips persone">${['', ...lista].map(p => `<button class="chip${c}${S.persona === p ? ' attivo' : ''}" data-az="vista" data-val="${esc(p)}">${p ? esc(p) : 'Tutti'}</button>`).join('')}</div>`;
}

function scelteVista() {
    return `<div class="segmenti pieni vista-tipo">${[['home', 'Tutto'], ['bitcoin', '₿ Bitcoin'], ['fiat', '€ FIAT']].map(([k, n]) =>
        `<button class="${S.tab === k ? 'attivo' : ''}" data-az="tab" data-val="${k}">${n}</button>`).join('')}</div>`;
}

function filtroContoAttivo(tipo) {
    if (!S.conto || !portafogliDi(tipo).some(p => p.nome === S.conto)) return '';
    const p = portafogliDi(tipo).find(x => x.nome === S.conto && (!S.persona || x.persona === S.persona));
    return `<div class="chips"><button class="chip attivo${tipo === 'bitcoin' ? ' btc' : ''}" data-az="conto" data-val="">${esc(S.conto)} ✕</button>
        ${p ? `<button class="chip${tipo === 'bitcoin' ? ' btc' : ''}" data-az="gestisci-conto" data-val="${esc(p.nome)}" data-persona="${esc(p.persona)}">✎ Modifica · ⇄ Trasferisci</button>` : ''}</div>`;
}

function vistaMovimenti() {
    const fiat = tutti('fiat').filter(filtroPersona).filter(filtroConto);
    const q = S.cerca.trim().toLowerCase();
    const elenco = (q
        ? fiat.filter(m => `${m.descrizione} ${m.tipologia} ${m.categoria} ${m.conto}`.toLowerCase().includes(q))
        : fiat.filter(m => m.data.startsWith(S.mese))
    ).sort((a, b) => b.data.localeCompare(a.data));
    const entrate = elenco.filter(m => m.importo > 0).reduce((s, m) => s + m.importo, 0);
    const uscite = elenco.filter(m => m.importo < 0).reduce((s, m) => s + m.importo, 0);
    const sospese = fiat.filter(daClassificare).length;

    let righe = '';
    let giorno = '';
    const mostrate = elenco.slice(0, 400);
    for (const m of mostrate) {
        if (m.data !== giorno) {
            giorno = m.data;
            const tot = elenco.filter(x => x.data === giorno).reduce((s, x) => s + x.importo, 0);
            const etichetta = new Date(`${giorno}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', ...(q ? { year: 'numeric' } : {}) });
            righe += `<div class="giorno"><span>${etichetta}</span><span>${euro(tot)}</span></div>`;
        }
        righe += voce(m);
    }
    if (elenco.length > mostrate.length) righe += `<p class="vuoto">Altri ${elenco.length - mostrate.length} movimenti: restringi la ricerca.</p>`;

    const vista = q ? 'lista' : S.vistaMov;
    const r = vista === 'riepilogo' ? riepilogo() : null;
    return `
        ${q ? '' : `<div class="segmenti pieni">
            <button class="${vista === 'lista' ? 'attivo' : ''}" data-az="vista-mov" data-val="lista">☰ Lista</button>
            <button class="${vista === 'calendario' ? 'attivo' : ''}" data-az="vista-mov" data-val="calendario">▦ Calendario</button>
            <button class="${vista === 'riepilogo' ? 'attivo' : ''}" data-az="vista-mov" data-val="riepilogo">▤ Riepilogo</button>
        </div>`}
        ${r ? r.testa : `${q ? '' : `<div class="navigatore">
            <button data-az="mese" data-val="-1" aria-label="Mese precedente">‹</button>
            <b>${nomeMese(S.mese)}</b>
            <button data-az="mese" data-val="1" aria-label="Mese successivo">›</button>
        </div>`}
        <div class="riassunto">
            <div class="scheda"><small>Entrate</small><strong class="positivo">${euro(entrate)}</strong></div>
            <div class="scheda"><small>Uscite</small><strong class="negativo">${euro(-uscite)}</strong></div>
            <div class="scheda"><small>Saldo</small><strong class="${entrate + uscite < 0 ? 'negativo' : 'positivo'}">${euro(entrate + uscite, true)}</strong></div>
        </div>`}
        <input class="cerca" type="search" placeholder="Cerca in tutti i movimenti…" value="${esc(S.cerca)}" data-campo="cerca">
        ${filtroContoAttivo('fiat')}
        ${chipsPersone()}
        ${sospese ? `<button class="avviso-regole" data-az="regole">${sospese} movimenti da classificare · crea regole ›</button>` : ''}
        ${r ? r.corpo : vista === 'calendario' ? calendario(elenco) : righe || `<p class="vuoto">${q ? 'Nessun movimento trovato.' : 'Nessun movimento in questo mese.<br>Tocca + per aggiungerne uno.'}</p>`}
    `;
}

const COLORI = ['#3b82f6', '#f59e0b', '#ec4899', '#a855f7', '#22c55e', '#f97316', '#06b6d4', '#eab308', '#6366f1', '#f43f5e', '#84cc16', '#94a3b8'];

// Colours follow how often a name is used across all the data, so a category keeps its colour from month to month.
function coloreDi(campo) {
    const nomi = perUso(tutti('fiat').map(m => m[campo] || '—'));
    const mappa = Object.fromEntries(nomi.map((n, i) => [n, COLORI[i % COLORI.length]]));
    return n => mappa[n || '—'] || 'var(--tenue)';
}

function spostaGiorni(d, n) {
    const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return giorno(x);
}
function lunediDi(d) {
    const x = new Date(`${d}T12:00:00`); return spostaGiorni(d, -((x.getDay() + 6) % 7));
}
// The week to open on: this week when looking at the current month, otherwise the month's first week.
function oggiNelMese() {
    return oggi().startsWith(S.mese) ? oggi() : `${S.mese}-01`;
}

function settimana(colore, campo) {
    const inizio = lunediDi(S.calSettimana || oggiNelMese());
    S.calSettimana = inizio;
    const fiat = tutti('fiat').filter(filtroPersona).filter(filtroConto);
    const giorni = Array.from({ length: 7 }, (_, i) => spostaGiorni(inizio, i));
    const fine = giorni[6];
    const delle = fiat.filter(m => m.data >= inizio && m.data <= fine);
    const netto = delle.reduce((t, m) => t + m.importo, 0);
    const fmt = d => new Date(`${d}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
    const adesso = oggi();
    const righe = giorni.map(d => {
        const sue = delle.filter(m => m.data === d).sort((a, b) => a.importo - b.importo);
        const n = sue.reduce((t, m) => t + m.importo, 0);
        const segno = !sue.length ? '' : n > 0 ? ' entra' : n < 0 ? ' esce' : '';
        return `<div class="giorno-sett${segno}${d === adesso ? ' oggi' : ''}">
            <div class="giorno"><span>${new Date(`${d}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric' })}</span><span>${sue.length ? euro(n, true) : ''}</span></div>
            ${sue.map(m => `<div class="striscia" style="--c:${colore(m[campo])}">${voce(m)}</div>`).join('') || '<p class="nota vuota">—</p>'}
        </div>`;
    }).join('');
    return `<div class="navigatore">
            <button data-az="cal-settimana" data-val="-1" aria-label="Settimana precedente">‹</button>
            <b>${fmt(inizio)} – ${fmt(fine)}</b>
            <button data-az="cal-settimana" data-val="1" aria-label="Settimana successiva">›</button>
        </div>
        <p class="nota" style="text-align:center;margin-top:0">Saldo della settimana <b class="${netto < 0 ? 'negativo' : 'positivo'}">${euro(netto, true)}</b></p>
        ${righe}`;
}

function calendario(elenco) {
    const campo = S.calColore === 'categoria' ? 'categoria' : 'persona';
    const colore = coloreDi(campo);
    const scale = `<div class="segmenti pieni due">
            <button class="${S.calScala === 'mese' ? 'attivo' : ''}" data-az="cal-scala" data-val="mese">Mese</button>
            <button class="${S.calScala === 'settimana' ? 'attivo' : ''}" data-az="cal-scala" data-val="settimana">Settimana</button>
        </div>`;
    const sceltaColori = `<div class="chips">
            <span class="nota" style="align-self:center;margin:0">Colori per</span>
            <button class="chip${campo === 'persona' ? ' attivo' : ''}" data-az="cal-colore" data-val="persona">Persona</button>
            <button class="chip${campo === 'categoria' ? ' attivo' : ''}" data-az="cal-colore" data-val="categoria">Categoria</button>
        </div>`;
    if (S.calScala === 'settimana') return scale + sceltaColori + settimana(colore, campo);
    const perGiorno = new Map();
    for (const m of elenco) (perGiorno.get(m.data) || perGiorno.set(m.data, []).get(m.data)).push(m);
    const [y, mm] = S.mese.split('-').map(Number);
    const giorni = new Date(y, mm, 0).getDate();
    const vuoti = (new Date(y, mm - 1, 1).getDay() + 6) % 7; // weeks start on Monday
    const scelto = S.calGiorno.startsWith(S.mese) ? S.calGiorno : [...perGiorno.keys()].sort().pop() || '';
    const adesso = oggi();
    let celle = '<i></i>'.repeat(vuoti);
    for (let d = 1; d <= giorni; d++) {
        const data = `${S.mese}-${String(d).padStart(2, '0')}`;
        const sue = perGiorno.get(data) || [];
        const netto = sue.reduce((t, m) => t + m.importo, 0);
        const punti = sue.slice(0, 6).map(m => `<b style="background:${colore(m[campo])}"></b>`).join('') + (sue.length > 6 ? '<em>+</em>' : '');
        const segno = !sue.length ? '' : netto > 0 ? ' entra' : netto < 0 ? ' esce' : '';
        celle += `<button class="cella${segno}${data === scelto ? ' scelta' : ''}${data === adesso ? ' oggi' : ''}" data-az="cal-giorno" data-val="${data}">
            <span class="num">${d}</span><span class="punti">${punti}</span>
            ${sue.length ? `<span class="netto">${netto > 0 ? '+' : netto < 0 ? '−' : ''}${Math.round(Math.abs(netto))}</span>` : ''}
        </button>`;
    }
    const usati = perUso(elenco.map(m => m[campo] || '—'));
    const delGiorno = (perGiorno.get(scelto) || []);
    const etichetta = scelto ? new Date(`${scelto}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
    return `
        ${scale}
        ${sceltaColori}
        <div class="scheda calendario">
            ${['L', 'M', 'M', 'G', 'V', 'S', 'D'].map(g => `<span class="intesta">${g}</span>`).join('')}
            ${celle}
        </div>
        <div class="legenda">${usati.map(n => `<span><i style="background:${colore(n)}"></i>${esc(n)}</span>`).join('')}
            <span><i style="background:var(--entrata)"></i>entrate</span><span><i style="background:var(--uscita)"></i>uscite</span></div>
        ${scelto ? `<div class="giorno"><span>${etichetta}</span><span>${euro(delGiorno.reduce((t, m) => t + m.importo, 0))}</span></div>
            ${delGiorno.map(voce).join('') || '<p class="vuoto">Nessun movimento in questo giorno.</p>'}` : '<p class="vuoto">Nessun movimento in questo mese.</p>'}
    `;
}

function torta(fette, centro) {
    const tot = fette.reduce((t, f) => t + f.valore, 0);
    if (tot <= 0) return '';
    const R = 42, C = 2 * Math.PI * R;
    let fatto = 0;
    const az = f => (f.az ? ` data-az="${f.az}" data-val="${esc(f.val || '')}"` : '');
    const archi = fette.filter(f => f.valore > 0).map(f => {
        const l = (f.valore / tot) * C;
        const a = `<circle r="${R}" cx="50" cy="50" fill="none" stroke="${f.colore}" stroke-width="14" stroke-dasharray="${l} ${C - l}" stroke-dashoffset="${-fatto}"${az(f)}/>`;
        fatto += l;
        return a;
    }).join('');
    return `<div class="scheda torta">
        <svg viewBox="0 0 100 100"><g transform="rotate(-90 50 50)">${archi}</g>
            <text x="50" y="47" text-anchor="middle" class="t-piccolo">${esc(centro[0])}</text>
            <text x="50" y="58" text-anchor="middle" class="t-grande">${esc(centro[1])}</text></svg>
        <div class="voci-torta">${fette.map(f => `<${f.az ? 'button' : 'div'}${az(f)}><i style="background:${f.colore}"></i><span>${esc(f.nome)}${f.az ? ' ›' : ''}</span>
            <b>${f.valore > 0 ? Math.round((f.valore / tot) * 100) : 0}%</b><small>${f.testo}</small></${f.az ? 'button' : 'div'}>`).join('')}</div>
    </div>`;
}

function voce(m) {
    const iniziale = (m.tipologia || m.categoria || '?').slice(0, 2);
    const sotto = [m.tipologia, m.conto, persone().length > 1 ? m.persona : ''].filter(Boolean).join(' · ');
    return `<button class="voce" data-az="apri" data-id="${esc(m.id)}" data-tipo="fiat">
        <span class="pallino">${esc(iniziale)}</span>
        <span class="testo"><span class="titolo">${esc(m.descrizione || m.tipologia || 'Movimento')}</span><span class="sotto">${esc(sotto)}</span></span>
        <span class="cifra ${m.importo < 0 ? '' : 'positivo'}">${euro(m.importo, true)}</span>
    </button>`;
}

function riepilogo() {
    const fiat = tutti('fiat').filter(filtroPersona).filter(filtroConto);
    const anno = String(S.anno);
    const dellAnno = fiat.filter(m => m.data.startsWith(anno));
    const entrate = dellAnno.filter(m => m.importo > 0).reduce((s, m) => s + m.importo, 0);
    const uscite = -dellAnno.filter(m => m.importo < 0).reduce((s, m) => s + m.importo, 0);

    const mesi = MESI.map((nome, i) => {
        const ym = `${anno}-${String(i + 1).padStart(2, '0')}`;
        const del = dellAnno.filter(m => m.data.startsWith(ym));
        return {
            ym, nome,
            e: del.filter(m => m.importo > 0).reduce((s, m) => s + m.importo, 0),
            u: -del.filter(m => m.importo < 0).reduce((s, m) => s + m.importo, 0),
        };
    });
    const max = Math.max(1, ...mesi.flatMap(m => [m.e, m.u]));
    const barre = mesi.map(m => `<button class="mese${m.ym === S.mese ? ' scelto' : ''}" data-az="scegli-mese" data-val="${m.ym}">
        <div class="coppia"><i class="e" style="height:${(m.e / max) * 100}%"></i><i class="u" style="height:${(m.u / max) * 100}%"></i></div>
        <span>${m.nome}</span></button>`).join('');

    const periodo = S.vistaCat === 'mese' && S.mese.startsWith(anno) ? S.mese : anno;
    const spese = fiat.filter(m => m.importo < 0 && m.data.startsWith(periodo));
    const totSpese = -spese.reduce((s, m) => s + m.importo, 0);
    const perCat = new Map();
    for (const m of spese) {
        const c = m.categoria || m.tipologia || 'Altro';
        const g = perCat.get(c) || { tot: 0, tip: new Map() };
        g.tot -= m.importo;
        const t = m.tipologia || '—';
        g.tip.set(t, (g.tip.get(t) || 0) - m.importo);
        perCat.set(c, g);
    }
    const ordinate = [...perCat.entries()].sort((a, b) => b[1].tot - a[1].tot);
    const maxCat = ordinate[0]?.[1].tot || 1;
    const categorie = ordinate.map(([c, g]) => {
        const aperta = S.catAperta === c;
        const tip = aperta ? `<div class="sottocat">${[...g.tip.entries()].sort((a, b) => b[1] - a[1]).map(([t, v]) => `
            <div class="riga-cat"><div class="nome"><span>${esc(t)}</span><span>${euro(v)}</span></div>
            <div class="barra"><i style="width:${(v / g.tot) * 100}%"></i></div></div>`).join('')}</div>` : '';
        return `<button class="riga-cat" data-az="cat" data-val="${esc(c)}">
            <div class="nome"><span>${aperta ? '▾' : '▸'} ${esc(c)}</span><span>${euro(g.tot)} <small style="color:var(--tenue)">${Math.round((g.tot / totSpese) * 100)}%</small></span></div>
            <div class="barra"><i style="width:${(g.tot / maxCat) * 100}%"></i></div>
        </button>${tip}`;
    }).join('');

    // Monthly savings this year, a running total: whether the year is ending ahead or behind.
    const risparmioAnno = [];
    let r = 0;
    for (const m of mesi) {
        if (m.ym > oggi().slice(0, 7)) break;
        r += m.e - m.u;
        risparmioAnno.push({ x: m.ym, y: r });
    }

    const testa = `
        <div class="navigatore">
            <button data-az="anno" data-val="-1" aria-label="Anno precedente">‹</button>
            <b>${anno}</b>
            <button data-az="anno" data-val="1" aria-label="Anno successivo">›</button>
        </div>
        <div class="riassunto">
            <div class="scheda"><small>Entrate</small><strong class="positivo">${euro(entrate)}</strong></div>
            <div class="scheda"><small>Uscite</small><strong class="negativo">${euro(uscite)}</strong></div>
            <div class="scheda"><small>Risparmio</small><strong class="${entrate - uscite < 0 ? 'negativo' : 'positivo'}">${euro(entrate - uscite, true)}</strong></div>
        </div>`;
    const corpo = `
        <div class="scheda"><div class="barre">${barre}</div></div>
        ${grafico(`Risparmio accumulato nel ${anno}`, risparmioAnno, { colore: 'var(--entrata)' })}
        ${grafico('Saldo dei movimenti, dal primo', cumulataMensile(fiat, m => m.importo))}
        <div class="sezione">
            <span>Spese per categoria · ${periodo === anno ? anno : nomeMese(periodo)}</span>
            <span class="segmenti">
                <button class="${S.vistaCat === 'mese' ? 'attivo' : ''}" data-az="vista-cat" data-val="mese">Mese</button>
                <button class="${S.vistaCat === 'anno' ? 'attivo' : ''}" data-az="vista-cat" data-val="anno">Anno</button>
            </span>
        </div>
        ${categorie || '<p class="vuoto">Nessuna spesa in questo periodo.</p>'}
    `;
    return { testa, corpo };
}

// One bubble per period: its area is the euro spent, its height the average price paid, its colour how far today's
// price is from it. The orange ring is what the same coins are worth today, on the same scale.
function grafoBolle(acquisti, p, medio) {
    if (!acquisti.length) return '';
    const per = S.btcPeriodo;
    const gruppi = new Map();
    for (const m of acquisti) {
        const k = chiavePeriodo(m.data, per);
        const g = gruppi.get(k) || { k, euro: 0, btc: 0, primo: m.data, ultimo: m.data };
        g.euro += m.euro; g.btc += m.bitcoin;
        if (m.data < g.primo) g.primo = m.data;
        if (m.data > g.ultimo) g.ultimo = m.data;
        gruppi.set(k, g);
    }
    const lista = [...gruppi.values()].sort((a, b) => a.k.localeCompare(b.k));
    for (const g of lista) { g.prezzo = g.euro / g.btc; g.oggi = p ? g.btc * p : null; g.pct = p ? (p / g.prezzo - 1) * 100 : null; }
    const W = 340, H = 230, mx = 10, alto = 14, basso = 22;
    const t = d => new Date(`${d}T12:00:00`).getTime();
    const x0 = t(lista[0].primo), x1 = Math.max(t(lista.at(-1).ultimo), x0 + 864e5);
    const prezzi = [...lista.map(g => g.prezzo), ...(p ? [p] : []), medio];
    let y0 = Math.min(...prezzi), y1 = Math.max(...prezzi);
    const pad = (y1 - y0) * 0.12 || y1 * 0.1;
    y0 = Math.max(0, y0 - pad); y1 += pad;
    const X = g => mx + 18 + ((t(g.primo) + t(g.ultimo)) / 2 - x0) / (x1 - x0) * (W - 2 * mx - 36);
    const Y = v => alto + (1 - (v - y0) / (y1 - y0)) * (H - alto - basso);
    const maxV = Math.max(...lista.map(g => Math.max(g.euro, g.oggi || 0)));
    const rMax = Math.min(26, 220 / Math.sqrt(lista.length + 4));
    const R = v => Math.max(2.2, Math.sqrt(v / maxV) * rMax);
    const colorePct = pct => pct === null ? 'var(--fiat)' : pct >= 0 ? 'var(--entrata)' : 'var(--uscita)';
    const scelto = gruppi.get(S.btcScelto);
    const bolle = lista.map(g => `<g data-az="btc-scegli" data-val="${g.k}" class="bolla${g === scelto ? ' scelta' : ''}">
        ${g.oggi ? `<circle cx="${X(g)}" cy="${Y(g.prezzo)}" r="${R(g.oggi)}" class="anello"/>` : ''}
        <circle cx="${X(g)}" cy="${Y(g.prezzo)}" r="${R(g.euro)}" fill="${colorePct(g.pct)}" class="pieno"/>
    </g>`).join('');
    const linea = (v, cls, testo) => `<line x1="0" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" class="${cls}"/><text x="${W - 2}" y="${Y(v) - 3}" text-anchor="end" class="t-linea ${cls}">${testo}</text>`;
    const anni = [];
    for (let a = Number(lista[0].primo.slice(0, 4)) + 1; a <= Number(lista.at(-1).ultimo.slice(0, 4)); a++) {
        const xa = mx + 18 + (t(`${a}-01-01`) - x0) / (x1 - x0) * (W - 2 * mx - 36);
        anni.push(`<line x1="${xa}" x2="${xa}" y1="${alto}" y2="${H - basso}" class="anno"/><text x="${xa}" y="${H - 6}" text-anchor="middle" class="t-asse">${a}</text>`);
    }
    const k = n => `${Math.round(n / 1000)}k`;
    const tot = lista.reduce((a, g) => ({ euro: a.euro + g.euro, oggi: a.oggi + (g.oggi || 0) }), { euro: 0, oggi: 0 });
    const dett = scelto || null;
    const riga = g => `<b>${esc(etichettaPeriodo(g.k, per))}</b> · investiti ${euro(g.euro)} a € ${Math.round(g.prezzo).toLocaleString('it-IT')} · ${btc(g.btc)}${g.oggi !== null ? ` · oggi ${euro(g.oggi)} <b class="${g.pct < 0 ? 'negativo' : 'positivo'}">${g.pct >= 0 ? '+' : ''}${Math.round(g.pct)}%</b>` : ''}`;
    const perAnno = new Map();
    for (const g of lista) {
        const a = g.primo.slice(0, 4), x = perAnno.get(a) || { euro: 0, btc: 0 };
        x.euro += g.euro; x.btc += g.btc; perAnno.set(a, x);
    }
    const tabella = [...perAnno].sort().reverse().map(([a, x]) => {
        const oggi = p ? x.btc * p : null, roi = oggi !== null ? (oggi / x.euro - 1) * 100 : null;
        return `<tr><td>${a}</td><td>${euroTondo(x.euro)}</td><td>${oggi !== null ? euroTondo(oggi) : '—'}</td><td class="${roi === null ? '' : roi < 0 ? 'negativo' : 'positivo'}">${roi === null ? '—' : `${roi >= 0 ? '+' : ''}${Math.round(roi)}%`}</td></tr>`;
    }).join('');
    return `<div class="scheda grafico bolle">
        <div class="testa-grafico"><small>Acquisti: quanto e a che prezzo</small>
            <strong class="${tot.oggi && tot.oggi < tot.euro ? 'negativo' : 'positivo'}">${p ? `${tot.oggi >= tot.euro ? '+' : ''}${Math.round((tot.oggi / tot.euro - 1) * 100)}%` : ''}</strong></div>
        <svg viewBox="0 0 ${W} ${H}">
            ${anni.join('')}
            <text x="2" y="${alto + 8}" class="t-asse">€ ${k(y1)}</text><text x="2" y="${H - basso - 2}" class="t-asse">€ ${k(y0)}</text>
            ${linea(medio, 'pareggio', `medio € ${k(medio)}`)}
            ${p ? linea(p, 'attuale', `oggi € ${k(p)}`) : ''}
            ${bolle}
        </svg>
        <p class="nota dett-bolla">${dett ? riga(dett) : 'Tocca una bolla. Grandezza = euro investiti, anello arancio = valore oggi, verde/rosso = sopra o sotto il prezzo di oggi.'}</p>
        <table class="roi"><thead><tr><th>Anno</th><th>Investito</th><th>Oggi</th><th>ROI</th></tr></thead><tbody>${tabella}</tbody></table>
    </div>`;
}

// Sats gained or spent in each period, not added up: early months with cheap coins show as the tall bars they were.
function barreSats(tx) {
    const per = S.btcPeriodo;
    const somme = new Map();
    for (const m of tx) { const k = chiavePeriodo(m.data, per); somme.set(k, (somme.get(k) || 0) + m.bitcoin); }
    if (!somme.size) return '';
    const chiavi = [...somme.keys()].sort();
    let elenco = [];
    for (let k = chiavi[0]; k <= chiavi.at(-1); k = seguente(k, per)) elenco.push(k);
    elenco = elenco.slice(-({ mese: 36, trimestre: 16, anno: 12 }[per]));
    const max = Math.max(1e-8, ...elenco.map(k => Math.abs(somme.get(k) || 0)));
    const ciSonoUscite = elenco.some(k => (somme.get(k) || 0) < 0);
    const W = 340, H = 120, zero = ciSonoUscite ? H * 0.62 : H - 2, scala = ciSonoUscite ? Math.max(zero, H - zero) : zero;
    const lw = W / elenco.length;
    const barre = elenco.map((k, i) => {
        const v = somme.get(k) || 0, h = Math.abs(v) / max * (scala - 4);
        return `<rect x="${i * lw + lw * 0.15}" y="${v >= 0 ? zero - h : zero}" width="${lw * 0.7}" height="${Math.max(h, v ? 1 : 0)}" fill="${v >= 0 ? 'var(--btc)' : 'var(--uscita)'}" rx="1.5"/>`;
    }).join('');
    const tot = elenco.reduce((a, k) => a + (somme.get(k) || 0), 0);
    return `<div class="scheda grafico">
        <div class="testa-grafico"><small>Sats per ${per === 'mese' ? 'mese' : per === 'trimestre' ? 'trimestre' : 'anno'}</small><strong class="arancio">${btc(tot)}</strong></div>
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${barre}<line x1="0" x2="${W}" y1="${zero}" y2="${zero}" class="zero"/></svg>
        <div class="piede-grafico"><span>${esc(etichettaPeriodo(elenco[0], per))}</span><span>max ${btc(max)}</span><span>${esc(etichettaPeriodo(elenco.at(-1), per))}</span></div>
    </div>`;
}

function calcoliBitcoin() {
    const tx = tutti('bitcoin').filter(filtroPersona).filter(filtroConto).sort((a, b) => b.data.localeCompare(a.data));
    const detenuti = tx.reduce((s, m) => s + m.bitcoin, 0);
    const suLN = m => trovaPortafoglio(m.persona, m.conto)?.rete === 'LN';
    const ln = tx.filter(suLN).reduce((s, m) => s + m.bitcoin, 0);
    const netti = tx.reduce((s, m) => s + m.euro, 0);
    // A purchase is euro turned into on-chain bitcoin; sats received on Lightning are payments, not buys.
    const acquisti = tx.filter(m => m.bitcoin > 0 && m.euro > 0 && !suLN(m));
    const btcComprati = acquisti.reduce((s, m) => s + m.bitcoin, 0);
    // Total euro over total bitcoin: each purchase weighs as much as it cost.
    const medio = btcComprati > 0 ? acquisti.reduce((s, m) => s + m.euro, 0) / btcComprati : 0;
    const p = S.prezzo?.eur;
    const valore = p ? detenuti * p : null;
    return { tx, detenuti, ln, onchain: detenuti - ln, netti, acquisti, medio, p, valore, guadagno: valore !== null ? valore - netti : null };
}

function vistaBitcoin() {
    const { tx, detenuti, ln, onchain, netti, acquisti, medio, p, valore, guadagno } = calcoliBitcoin();
    const quando = S.prezzo ? new Date(S.prezzo.ts) : null;
    const etichettaPrezzo = !quando ? 'Prezzo non ancora scaricato'
        : Date.now() - S.prezzo.ts < 10 * 60 * 1000 ? `aggiornato alle ${quando.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`
        : `ultimo prezzo del ${quando.toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;

    const perPersona = perUso(tutti('bitcoin').map(m => m.persona)).map(nome => {
        const b = tutti('bitcoin').filter(m => m.persona === nome).filter(filtroConto).reduce((s, m) => s + m.bitcoin, 0);
        return `<div class="riga-cat"><div class="nome"><span>${esc(nome)}</span><span>${btc(b)}</span></div></div>`;
    }).join('');

    const lista = tx.slice(0, 300).map(m => `<button class="voce" data-az="apri" data-id="${esc(m.id)}" data-tipo="bitcoin">
        <span class="pallino" style="color:var(--btc)">₿</span>
        <span class="testo"><span class="titolo">${btc(m.bitcoin)}</span>
        <span class="sotto">${new Date(`${m.data}T12:00:00`).toLocaleDateString('it-IT')} · ${esc(m.persona)}${portafogliDi('bitcoin').length > 1 ? ` · ${esc(m.conto)}` : ''}${m.prezzo ? ` · € ${Math.round(m.prezzo).toLocaleString('it-IT')}/BTC` : ''}</span></span>
        <span class="cifra">${euro(m.euro)}</span>
    </button>`).join('');

    const visibili = [...S.portafogli.values()].filter(x => x.tipo === 'bitcoin' && (!S.persona || x.persona === S.persona) && (!S.conto || x.nome === S.conto));
    const portLN = visibili.filter(x => x.rete === 'LN');
    const portOn = visibili.filter(x => x.rete !== 'LN');
    const titolare = (S.persona || pref.io || '').toUpperCase();
    // Each wallet's own balance on the card, hiding the emptied ones as Conti does.
    const carta = (classe, titolo, saldo, wallet) => `<div class="carta ${classe}">
            <div class="carta-testa"><span>${titolo}</span><i class="carta-chip"></i></div>
            <strong>${btc(saldo)}</strong>
            <span class="carta-euro">${p ? `≈ ${euro(saldo * p)}` : '&nbsp;'}</span>
            <div class="carta-piede">
                <span>${esc(titolare)}</span>
                <span class="carta-wallet">${wallet.map(x => [x, tutti('bitcoin').filter(m => m.persona === x.persona && m.conto === x.nome).reduce((s, m) => s + m.bitcoin, 0)])
                    .filter(([, b]) => Math.abs(b) >= 5e-9).sort((a, b) => b[1] - a[1])
                    .map(([x, b]) => `<button data-az="apri-conto" data-val="${esc(x.nome)}" data-persona="${esc(x.persona)}">${esc(x.nome)} ${btc(b)}</button>`).join('')}</span>
            </div>
        </div>`;

    const st = statoPiramide();
    return `
        <div class="totale-btc">
            <small>Bitcoin${S.persona ? ` di ${esc(S.persona)}` : ''}</small>
            <strong>${btc(detenuti)}</strong>
            <span>${valore !== null ? `≈ ${euro(valore)}` : ''}</span>
        </div>
        ${chipsPersone(true)}
        ${scelteVista()}
        ${schedaSetup(st)}
        <div class="scheda piramide" data-tour="piramide">
            <div class="testa-grafico"><small>Piramide dei fondi</small>
                <span class="allineamento">${st.allineamento !== null ? `<b class="${st.allineamento >= 90 ? 'positivo' : st.allineamento >= 70 ? 'arancio' : 'negativo'}">${Math.round(st.allineamento)}%</b> in equilibrio` : ''}
                <button class="icona piccola" data-az="cfg-piramide" aria-label="Obiettivi della piramide">⚙</button></span></div>
            ${piramide(st)}
            <button class="link-confronto" data-az="info-setup" data-val="${st.cfg.setup}" data-tour="confronto">Oggi → dove tendere ›</button>
        </div>
        ${tendinaConsigli(st)}
        ${portOn.length || !portLN.length ? carta('onchain', '₿ Onchain', onchain, portOn) : ''}
        ${portLN.length ? carta('ln', '⚡ Lightning', ln, portLN) : ''}
        <div class="griglia2">
            <div class="scheda"><small>Investiti</small><strong>${euro(netti)}</strong></div>
            <div class="scheda"><small>Guadagno</small><strong class="${guadagno === null ? '' : guadagno < 0 ? 'negativo' : 'positivo'}">${guadagno === null ? '—' : `${euro(guadagno, true)}${netti > 0 ? ` (${Math.round((guadagno / netti) * 100)}%)` : ''}`}</strong></div>
            <div class="scheda"><small>Prezzo medio</small><strong>${medio ? `€ ${Math.round(medio).toLocaleString('it-IT')}` : '—'}</strong></div>
            <button class="scheda" data-az="prezzo" style="text-align:left"><small>Prezzo ↻</small><strong>${p ? `€ ${Math.round(p).toLocaleString('it-IT')}` : '—'}</strong></button>
        </div>
        <p class="nota">${etichettaPrezzo}</p>
        ${filtroContoAttivo('bitcoin')}
        <div class="segmenti pieni">
            ${[['mese', 'Mese'], ['trimestre', 'Trimestre'], ['anno', 'Anno']].map(([k, n]) => `<button class="${S.btcPeriodo === k ? 'attivo' : ''}" data-az="btc-periodo" data-val="${k}">${n}</button>`).join('')}
        </div>
        ${grafoBolle(acquisti, p, medio)}
        ${barreSats(tx)}
        ${!S.persona && perPersona ? `<div class="sezione"><span>Per persona</span></div><div class="scheda">${perPersona}</div>` : ''}
        <div class="sezione"><span>Movimenti</span></div>
        ${lista || '<p class="vuoto">Nessun acquisto. Tocca + per aggiungerne uno.</p>'}
        ${acquistaP2P()}
    `;
}

// ---------- the funds pyramid (Ortix) ----------

// Top to bottom: the less it holds, the closer to the tip and the easier to spend.
const STRATI = {
    ln: { articoli: ['ln', 'canali'], nome: 'Lightning', icona: '⚡', colore: '#facc15', ruolo: 'Punta · spese di tutti i giorni', uso: 'Caffè, spesa, micropagamenti', sicurezza: 'Bassa: pochi fondi, ricaricati dal livello hot', esempi: 'Phoenix, Breez, Zeus', concetto: 'Azione immediata' },
    hot: { articoli: ['hot', 'wallet'], nome: 'Hot wallet', icona: '🔥', colore: '#f97316', ruolo: 'Mezzo · medio termine', uso: 'Risparmi da usare entro mesi, acquisti importanti', sicurezza: 'Media: telefono o PC, passphrase e backup cifrato', esempi: 'BlueWallet, Sparrow, Nunchuk', concetto: 'Sovranità operativa' },
    cold: { articoli: ['cold', 'seed'], nome: 'Cold wallet', icona: '❄', colore: '#22d3ee', ruolo: 'Base · il patrimonio', uso: 'HODL, risparmio di lungo periodo, eredità', sicurezza: 'Massima: chiavi offline, seed su acciaio', esempi: 'SeedSigner, Coldcard, Airgap Vault', concetto: 'Asset immutabile' },
    fiat: { articoli: ['cuscinetto'], nome: 'Euro', icona: '€', colore: '#3b82f6', ruolo: 'Liquidità in euro', uso: 'Bollette, spese correnti, cuscinetto per le emergenze', sicurezza: 'In custodia della banca', esempi: 'Conti correnti, contanti', concetto: 'Cuscinetto' },
};
const ORDINE_BTC = ['ln', 'hot', 'cold'];

// The app says the minimum and sends to the Ortix articles for the rest.
const ORTIX = 'https://ortix.vercel.app/';
const ARTICOLI = {
    piramide: ['La piramide dei fondi', 'bitcoin/guide-e-consigli/gestire-i-bitcoin-in-modo-intelligente'],
    profili: ['I profili della piramide', 'bitcoin/guide-e-consigli/i-profili-della-piramide-dei-fondi'],
    cold: ['Cold wallet', 'bitcoin/definizioni/blockchain/cold-wallet'],
    seed: ['Seed phrase', 'bitcoin/definizioni/blockchain/seed-phrase'],
    hot: ['Hot wallet', 'bitcoin/definizioni/blockchain/hot-wallet'],
    wallet: ['Scegliere il wallet giusto', 'bitcoin/guide-e-consigli/3-come-scegliere-il-wallet-giusto-per-te'],
    ln: ['Lightning Network', 'bitcoin/lightning-network/lightning-network'],
    canali: ['Canali di pagamento', 'bitcoin/definizioni/lightning/canale-di-pagamento'],
    lnSovrano: ['Sovrano su Lightning', 'bitcoin/lightning-network/00-come-essere-sovrano-su-ln-step-by-step'],
    cuscinetto: ['Il cuscinetto in euro', 'bitcoin/guide-e-consigli/il-cuscinetto-in-euro'],
    pac: ['Il PAC: evita il trading', 'bitcoin/filosofia/evita-il-trading'],
    iniziare: ['Bitcoin: dove iniziare', 'bitcoin/bitcoin-dove-iniziare'],
    morto: ['Bitcoin è morto (e risorto)', 'bitcoin/filosofia/bitcoin-e-morto-e-risorto'],
    vivere: ['Vivere in Bitcoin', 'bitcoin/guide-e-consigli/vivere-in-bitcoin'],
    syncthing: ['Syncthing', 'ortix/storage/syncthing'],
    backup: ['Backup sovrano con Syncthing', 'ortix/storage/backup-sovrano-con-3-dispositivi-e-syncthing'],
    cloud: ['Perché non un cloud centralizzato', 'ortix/storage/perche-non-dovresti-usare-un-cloud-centralizzato'],
};

function approfondisci(...chiavi) {
    return `<div class="ortix"><small>📖 Approfondisci su Ortix</small>${chiavi.map(k =>
        `<a href="${ORTIX}${ARTICOLI[k][1]}/" target="_blank" rel="noopener">${esc(ARTICOLI[k][0])} ›</a>`).join('')}</div>`;
}
const BARATTOLO_P2P = 'https://barattolo.store/p2p';

function acquistaP2P() {
    return `<a class="bottone btc acquista-p2p" href="${BARATTOLO_P2P}" target="_blank" rel="noopener">🏺 Acquista Bitcoin P2P</a>
        <p class="nota piccola">Su Barattolo, senza exchange: euro e sats passano direttamente tra persone.</p>`;
}
const TUTTI_STRATI = ['ln', 'hot', 'cold', 'fiat'];
// Past these a layer stops doing its job: a hot wallet is money at risk, and Lightning channels holding
// more than this are a chore to keep balanced. Lightning also never takes more than a tenth of a small stack.
const HOT_MAX = 10, LN_MAX = 1000, LN_QUOTA_MAX = 0.1;
const NON_CONSIGLIO = 'Non è un consiglio finanziario: è un esempio di come organizzare i fondi, da adattare alla tua situazione.';

const SETUP = {
    nocoiner: {
        articoli: ['iniziare', 'cuscinetto'],
        nome: 'No coiner', icona: '🏦', hot: 0, ln: 0, fiatMax: false, soloFiat: true,
        breve: 'Nessun bitcoin: la piramide è tutta in euro.',
        per: 'Chi non ha bitcoin, o non li ha ancora registrati.',
        regole: ['La piramide ha un solo piano: gli euro.',
            'Un cuscinetto in euro per le emergenze viene prima di tutto, bitcoin o no.',
            'Per cominciare con i bitcoin c’è il profilo 🌱 Alle prime armi: un PAC verso un cold wallet.'],
    },
    inizio: {
        articoli: ['pac', 'cold'],
        nome: 'Alle prime armi', icona: '🌱', hot: 0, ln: 0, fiatMax: false,
        breve: 'Un PAC verso il cold wallet: si costruisce la base, senza spendere.',
        per: 'Chi ha appena iniziato: meno di sei mesi di acquisti, o pochi bitcoin rispetto agli euro.',
        regole: ['Tutti i bitcoin nel ❄ cold wallet: niente hot e niente Lightning finché la base non c’è.',
            'Un PAC (piano di accumulo): la stessa cifra ogni mese, scelta dentro quello che risparmi, qualunque sia il prezzo.',
            'Gli euro restano dove sono: è il PAC a spostarli, un mese alla volta. Il cuscinetto non si tocca.',
            'Gli altri piani della piramide arrivano dopo, quando la base è solida.'],
    },
    ortix: {
        articoli: ['piramide', 'hot'],
        nome: 'Piramide Ortix', icona: '△', hot: 10, ln: 300, fiatMax: false,
        breve: 'La piramide classica: base cold, poco hot, una punta Lightning per spendere.',
        per: 'Chi accumula da un po’ e vuole tenere i fondi in ordine.',
        regole: ['❄ Cold wallet: il grosso, con le chiavi offline.',
            `🔥 Hot wallet: al massimo il ${HOT_MAX}%, perché sono fondi più esposti.`,
            '⚡ Lightning: qualche centinaio di euro per spendere, mai più di 1.000 €.',
            'In euro il cuscinetto che hai scelto.'],
    },
    negativo: {
        articoli: ['morto', 'pac'],
        nome: 'In perdita', icona: '🧊', hot: 5, ln: 100, fiatMax: false,
        breve: 'Sotto il prezzo medio: si continua ad accumulare con gli euro che avanzano, spendendo poco.',
        per: 'Chi oggi ha bitcoin che valgono meno di quanto li ha pagati.',
        regole: ['Si continua ad accumulare solo con gli euro oltre il cuscinetto: i soldi delle spese non si toccano.',
            'Un cuscinetto abbondante: il periodo si attraversa senza dover vendere.',
            'Spese sotto la media: si tira avanti spendendo il meno possibile.',
            'Hot e Lightning al minimo.'],
    },
    massimalista: {
        articoli: ['vivere', 'cuscinetto'],
        nome: 'Massimalista', icona: '🟠', hot: 5, ln: 1000, fiatMax: true,
        breve: 'In euro solo il cuscinetto, tutto il resto in bitcoin.',
        per: 'Chi ha scelto di risparmiare solo in bitcoin.',
        regole: ['Il cuscinetto in euro è un tetto: quello che avanza è un candidato a diventare bitcoin.',
            'Lightning pieno, fino a 1.000 €, per pagare in sats.',
            'Hot wallet al 5%.'],
    },
    positivo: {
        articoli: ['vivere', 'lnSovrano'],
        nome: 'Vivere in bitcoin', icona: '🚀', hot: 10, ln: 1000, fiatMax: false,
        breve: 'Molto in guadagno: la piramide completa, spendendo in sats dalla punta.',
        per: 'Chi ha bitcoin che valgono almeno il doppio di quanto li ha pagati.',
        regole: ['La piramide completa: cold alla base, hot al 10% per i mesi a venire, Lightning fino a 1.000 €.',
            'Le spese di tutti i giorni si pagano dalla punta ⚡, che si ricarica dall’hot wallet.',
            'Pochi euro, solo il cuscinetto: si vive da bitcoiner.',
            'Il cold wallet non si tocca.'],
    },
};
const MIO = { nome: 'Personalizzato', icona: '✎', breve: 'Obiettivi scelti a mano.' };
// Kept beside the data like the rules, so every phone shows the same targets.
const FILE_PIRAMIDE = 'piramide.json';
// Money moved, not earned or spent: buying bitcoin out of the bank account is not a cost of living.
const NON_SPESA = /bitcoin|btc|investiment|giroconto|trasferiment|risparmi/i;

const tra = (x, min, max, def) => (Number.isFinite(Number(x)) && x !== '' && x !== null ? Math.min(max, Math.max(min, Number(x))) : def);

// A named profile always means its own numbers; only the hand-made one reads them from the file.
// The euro cushion is an amount chosen by hand: guessing it from months of expenses never came out right.
function cfgDi(setup, c = filePiramide()) {
    const base = SETUP[setup];
    const cuscinetto = Math.max(0, Number(c.cuscinetti?.[S.persona || '*']) || 0);
    if (base) return { setup, hot: base.hot, ln: base.ln, cuscinetto, fiatMax: base.fiatMax, soloFiat: !!base.soloFiat };
    const d = SETUP.ortix;
    return {
        setup,
        hot: tra(c.hot ?? c.obiettivi?.hot, 0, HOT_MAX, d.hot),
        ln: tra(c.ln, 0, LN_MAX, d.ln),
        cuscinetto,
        fiatMax: typeof c.fiatMax === 'boolean' ? c.fiatMax : d.fiatMax,
        soloFiat: false,
    };
}

function filePiramide() {
    try { return JSON.parse(A.leggi(FILE_PIRAMIDE) || '{}') || {}; } catch { return {}; }
}

// The profile picked by hand, or null when the app follows the funds.
function configPiramide() {
    const c = filePiramide();
    const setup = SETUP[c.setup] || c.setup === 'mio' ? c.setup : null;
    return setup ? cfgDi(setup, c) : null;
}

// The cushions survive a change of profile: they belong to the person, not to the scheme.
function salvaConfigPiramide(c) {
    const { cuscinetti } = filePiramide();
    const errore = scriviFile(FILE_PIRAMIDE, JSON.stringify(cuscinetti ? { ...c, cuscinetti } : c, null, 2) + '\n');
    if (errore) throw new Error(errore);
}

function salvaCuscinetto(euro) {
    const c = filePiramide();
    const cuscinetti = { ...(c.cuscinetti || {}), [S.persona || '*']: euro };
    const errore = scriviFile(FILE_PIRAMIDE, JSON.stringify({ ...c, cuscinetti }, null, 2) + '\n');
    if (errore) throw new Error(errore);
}

function usaSetup(k) {
    if (k === 'auto') { salvaConfigPiramide({}); return; }
    const s = SETUP[k];
    salvaConfigPiramide({ setup: k, hot: s.hot, ln: s.ln, fiatMax: s.fiatMax });
}

// Averages of the last twelve full months that have any movement, so a ledger started in March is not diluted.
function medieMensili() {
    const ora = oggi().slice(0, 7), dal = spostaMese(ora, -12);
    const nel = tutti('fiat').filter(filtroPersona).filter(m => { const ym = m.data.slice(0, 7); return ym >= dal && ym < ora; });
    const mesi = new Set(nel.map(m => m.data.slice(0, 7))).size;
    const vere = nel.filter(m => !NON_SPESA.test(`${m.tipologia} ${m.categoria}`));
    const spese = -vere.filter(m => m.importo < 0).reduce((s, m) => s + m.importo, 0);
    const entrate = vere.filter(m => m.importo > 0).reduce((s, m) => s + m.importo, 0);
    return mesi ? { spesa: spese / mesi, risparmio: (entrate - spese) / mesi } : { spesa: 0, risparmio: 0 };
}

// Floors from the smallest amount at the tip to the largest at the base, each with an area proportional to its
// share: the area above a height grows with its square, so the cumulative share sets each floor's edge.
function pianiPerImporto(valori, cima, alto) {
    const voci = TUTTI_STRATI.filter(k => valori[k] > 0).sort((a, b) => valori[a] - valori[b] || TUTTI_STRATI.indexOf(a) - TUTTI_STRATI.indexOf(b));
    const tot = voci.reduce((t, k) => t + valori[k], 0);
    let c = 0;
    return voci.map(k => {
        const y1 = cima + alto * Math.sqrt(c / tot);
        c += valori[k];
        return { k, y1, y2: cima + alto * Math.sqrt(c / tot), quota: valori[k] / tot };
    });
}

function trapezio(cx, mezza, cima, alto, y1, y2) {
    const w = y => (mezza * (y - cima)) / alto;
    return `${cx - w(y1)},${y1} ${cx + w(y1)},${y1} ${cx + w(y2)},${y2} ${cx - w(y2)},${y2}`;
}

function saldoDi(p) {
    return tutti(p.tipo).filter(m => m.conto === p.nome && m.persona === p.persona).reduce((s, m) => s + (p.tipo === 'fiat' ? m.importo : m.bitcoin), 0);
}

function statoPiramide() {
    const scelto = configPiramide();
    const prezzo = S.prezzo?.eur || null;
    const strati = Object.fromEntries(Object.keys(STRATI).map(k => [k, { valore: 0, wallet: [] }]));
    for (const p of S.portafogli.values()) {
        if (S.persona && p.persona !== S.persona) continue;
        const saldo = saldoDi(p);
        strati[p.strato].wallet.push({ p, saldo });
        // An overdrawn account holds nothing, it does not cancel what the others hold.
        strati[p.strato].valore += Math.max(0, saldo);
    }
    for (const s of Object.values(strati)) s.wallet.sort((a, b) => b.saldo - a.saldo);
    const btcTot = ORDINE_BTC.reduce((t, k) => t + strati[k].valore, 0);
    const { spesa, risparmio } = medieMensili();

    const tx = tutti('bitcoin').filter(filtroPersona);
    const investiti = tx.reduce((t, m) => t + m.euro, 0);
    const guadagnoPct = prezzo && investiti > 0 ? ((btcTot * prezzo) / investiti - 1) * 100 : null;
    const mesiAcquisto = new Set(tx.filter(m => m.bitcoin > 0 && m.euro > 0).map(m => m.data.slice(0, 7))).size;
    const fiat = strati.fiat.valore;
    const quotaBtc = prezzo && fiat + btcTot * prezzo > 0 ? (btcTot * prezzo) / (fiat + btcTot * prezzo) : null;
    // The profile the funds look like today, from how they are split first and how they have done second.
    const consigliato = btcTot <= 0 ? 'nocoiner'
        : mesiAcquisto < 6 || (quotaBtc !== null && quotaBtc < 0.1) ? 'inizio'
        : guadagnoPct !== null && guadagnoPct < 0 ? 'negativo'
        : quotaBtc !== null && quotaBtc >= 0.85 ? 'massimalista'
        : guadagnoPct !== null && guadagnoPct >= 100 ? 'positivo' : 'ortix';
    const auto = !scelto;
    const cfg = scelto || cfgDi(consigliato);

    // Targets are amounts, not fixed shares: Lightning is a few hundred euro whatever the stack, the hot
    // wallet a capped slice of it, the cold wallet everything else.
    const lnEuro = prezzo && !cfg.soloFiat ? Math.min(cfg.ln, LN_MAX, btcTot * prezzo * LN_QUOTA_MAX) : 0;
    strati.ln.obiettivoEuro = lnEuro;
    strati.ln.target = prezzo ? lnEuro / prezzo : 0;
    strati.hot.target = (btcTot * cfg.hot) / 100;
    strati.cold.target = cfg.soloFiat ? 0 : Math.max(0, btcTot - strati.hot.target - strati.ln.target);
    for (const k of ORDINE_BTC) {
        const s = strati[k];
        s.obiettivo = btcTot > 0 ? (s.target / btcTot) * 100 : 0;
        s.quota = btcTot > 0 ? (s.valore / btcTot) * 100 : 0;
        s.riempito = s.target > 0 ? s.valore / s.target : s.valore > 0 ? 2 : 0;
    }
    const cuscinetto = cfg.cuscinetto;
    const f = strati.fiat;
    f.riempito = cfg.soloFiat ? (f.valore > 0 ? 1 : 0) : cuscinetto > 0 ? f.valore / cuscinetto : f.valore > 0 ? 1 : 0;
    f.troppo = !cfg.soloFiat && cuscinetto > 0 && (cfg.fiatMax ? f.valore > cuscinetto * 1.05 + 50 : f.valore > cuscinetto * 1.25 + 200);

    // 100% when every layer holds exactly its share, 0% when all the bitcoin sits in a layer meant to be empty.
    const allineamento = btcTot > 0 && !cfg.soloFiat ? 100 - ORDINE_BTC.reduce((t, k) => t + Math.abs(strati[k].quota - strati[k].obiettivo), 0) / 2 : null;
    return { cfg, auto, prezzo, strati, btcTot, spesa, risparmio, cuscinetto, investiti, guadagnoPct, consigliato, allineamento };
}

function setupDi(k) {
    return SETUP[k] || MIO;
}

const fmtPct = x => (x > 0 && x < 1 ? x.toFixed(1).replace('.', ',') : Math.round(x)) + '%';

// Where each layer's euro would go under a profile, at today's price. Euro stay euro up to the cushion (all of
// them when no cushion is set); the rest is bitcoin, split as the profile says.
function obiettiviPer(st, k) {
    const cfg = SETUP[k] ? cfgDi(k) : st.cfg;
    const { prezzo, strati: s } = st;
    if (st.btcTot > 0 && !prezzo) return null;
    const ora = { fiat: s.fiat.valore };
    for (const x of ORDINE_BTC) ora[x] = prezzo ? s[x].valore * prezzo : 0;
    const tot = Object.values(ora).reduce((a, b) => a + b, 0);
    const cuscinetto = cfg.cuscinetto > 0 ? Math.min(tot, cfg.cuscinetto) : ora.fiat;
    const fiat = cfg.soloFiat ? tot : cuscinetto;
    const b = tot - fiat;
    const ln = cfg.soloFiat ? 0 : Math.min(cfg.ln, LN_MAX, b * LN_QUOTA_MAX);
    const hot = cfg.soloFiat ? 0 : (b * cfg.hot) / 100;
    const meta = { fiat, ln, hot, cold: Math.max(0, b - ln - hot) };
    const ordine = TUTTI_STRATI.filter(x => ora[x] > 0.5 || meta[x] > 0.5);
    return { cfg, ora, meta, ordine, tot, mosse: mosseTra(ora, meta, tot) };
}

function mosseTra(ora, meta, tot) {
    const soglia = Math.max(20, tot * 0.01);
    const d = Object.fromEntries(Object.keys(ora).map(k => [k, meta[k] - ora[k]]));
    const da = Object.keys(d).filter(k => d[k] < -soglia).sort((a, b) => d[a] - d[b]);
    const verso = Object.keys(d).filter(k => d[k] > soglia).sort((a, b) => d[b] - d[a]);
    const out = [];
    for (const a of verso) for (const x of da) {
        const quanto = Math.min(d[a], -d[x]);
        if (quanto < soglia) continue;
        d[a] -= quanto; d[x] += quanto;
        out.push({ da: x, a, euro: quanto });
    }
    return out;
}

// Two pyramids, each drawn from its own amounts, and the same numbers in a table under them.
function confrontoPiramidi(o, titolo) {
    if (!o.ordine.length) return '<p class="nota vuota">Nessun fondo registrato.</p>';
    const [cima, alto, mezza] = [8, 54, 27];
    const disegno = (cx, valori) => pianiPerImporto(valori, cima, alto).map(f =>
        `<polygon points="${trapezio(cx, mezza, cima, alto, f.y1, f.y2)}" fill="${STRATI[f.k].colore}" stroke="var(--superficie)" stroke-width="0.5"/>`).join('');
    const pct = (v, t) => (t > 0 ? fmtPct((v * 100) / t) : '0%');
    const totMeta = Object.values(o.meta).reduce((a, b) => a + b, 0);
    const righe = o.ordine.map(k => {
        const d = o.meta[k] - o.ora[k], piccolo = Math.abs(d) < Math.max(20, o.tot * 0.01);
        return `<span><i style="background:${STRATI[k].colore}"></i>${STRATI[k].icona} ${esc(STRATI[k].nome)}</span>
            <span>${euroTondo(o.ora[k])}<small>${pct(o.ora[k], o.tot)}</small></span>
            <span>${euroTondo(o.meta[k])}<small>${pct(o.meta[k], totMeta)}</small></span>
            <b class="${piccolo ? '' : d > 0 ? 'positivo' : 'negativo'}">${piccolo ? '=' : `${d > 0 ? '+' : '−'}${euroTondo(Math.abs(d))}`}</b>`;
    }).join('');
    return `<svg viewBox="0 0 134 ${cima + alto + 2}" class="confronto">
            <text x="33" y="4.5" class="c-titolo">Oggi</text><text x="67" y="${cima + alto / 2 + 3}" class="c-freccia">→</text><text x="101" y="4.5" class="c-titolo">${esc(titolo)}</text>
            ${disegno(33, o.ora)}${disegno(101, o.meta)}</svg>
        <div class="tabella-confronto"><small></small><small>Oggi</small><small>Tendere</small><small>Δ</small>${righe}</div>`;
}

function elencoMosse(o) {
    if (!o.mosse.length) return '<p class="nota equilibrio">✓ I fondi sono già distribuiti così.</p>';
    return `<ul class="mosse">${o.mosse.map(m => `<li><b>${euroTondo(m.euro)}</b> da ${STRATI[m.da].icona} ${STRATI[m.da].nome} a ${STRATI[m.a].icona} ${STRATI[m.a].nome}</li>`).join('')}</ul>`;
}

// Each floor as big as its share of the wealth, the smallest at the tip. Labels sit beside the pyramid, pushed
// apart when floors are too thin to hold one each, with a line back to their floor.
function piramide(st) {
    const { cfg, prezzo, strati } = st;
    const valori = { fiat: strati.fiat.valore };
    for (const k of ORDINE_BTC) valori[k] = prezzo ? strati[k].valore * prezzo : strati[k].valore;
    // Without a price euro and bitcoin cannot be weighed against each other, so only the bitcoin is drawn.
    if (!prezzo && st.btcTot > 0) valori.fiat = 0;
    const [cima, alto, cx, mezza, passo] = [3, 84, 34, 32, 15];
    const piani = pianiPerImporto(valori, cima, alto);
    if (!piani.length) return '<p class="nota vuota">Nessun fondo registrato: aggiungi un conto o un wallet.</p>';
    const etichette = piani.map(f => (f.y1 + f.y2) / 2);
    for (let i = 1; i < etichette.length; i++) etichette[i] = Math.max(etichette[i], etichette[i - 1] + passo);
    const sfora = etichette[etichette.length - 1] - (cima + alto - 4);
    if (sfora > 0) for (let i = etichette.length - 1; i >= 0; i--) etichette[i] = Math.max(cima + 5 + i * passo, etichette[i] - sfora);
    const obiettivo = k => {
        const s = strati[k];
        if (k === 'fiat') return cfg.soloFiat ? 'tutto in euro' : st.cuscinetto > 0 ? `${cfg.fiatMax ? 'al massimo' : 'cuscinetto'} ${euroTondo(st.cuscinetto)}` : 'cuscinetto non impostato';
        if (cfg.soloFiat) return 'obiettivo: niente bitcoin';
        if (k === 'ln') return prezzo ? `obiettivo fino a ${euroTondo(s.obiettivoEuro)}` : 'obiettivo: serve il prezzo BTC';
        if (k === 'hot') return `obiettivo ${cfg.hot}% dei bitcoin${prezzo && s.target ? ` · ${euroTondo(s.target * prezzo)}` : ''}`;
        return `obiettivo il resto dei bitcoin · ${fmtPct(s.obiettivo)}`;
    };
    const disegno = piani.map((f, i) => {
        const { k } = f, s = strati[k], d = STRATI[k];
        const troppo = k === 'fiat' ? s.troppo : s.riempito > 1.15 && s.valore - s.target > st.btcTot * 0.02;
        const ym = (f.y1 + f.y2) / 2, ye = etichette[i];
        const valore = k === 'fiat' ? euroTondo(s.valore) : `${btc(s.valore)}${prezzo ? ` · ${euroTondo(s.valore * prezzo)}` : ''}`;
        return `<g data-az="strato" data-val="${k}" class="piano">
            <polygon points="${trapezio(cx, mezza, cima, alto, f.y1, f.y2)}" fill="${d.colore}" stroke="${troppo ? 'var(--uscita)' : 'var(--sfondo)'}" stroke-width="${troppo ? 0.8 : 0.5}" ${troppo ? 'stroke-dasharray="2 1.2"' : ''}/>
            <polyline points="${cx + (mezza * (ym - cima)) / alto + 0.8},${ym} 66,${ye} 69,${ye}" fill="none" stroke="var(--bordo)" stroke-width="0.3"/>
            <rect x="69" y="${ye - 7.5}" width="63" height="${passo}" fill="transparent"/>
            <text x="71" y="${ye - 3.4}" class="p-nome">${d.icona} ${esc(d.nome)} <tspan class="${troppo ? 'p-troppo' : 'p-quota'}">${fmtPct(f.quota * 100)}</tspan></text>
            <text x="71" y="${ye + 1.4}" class="p-valore">${esc(valore)}</text>
            <text x="71" y="${ye + 5.8}" class="p-obiettivo">${esc(obiettivo(k))}</text>
        </g>`;
    }).join('');
    const altezza = Math.max(cima + alto, etichette[etichette.length - 1] + 8) + 2;
    return `<svg viewBox="0 0 134 ${altezza}" class="disegno-piramide">${disegno}</svg>`;
}

// Moves between bitcoin layers, each under-filled layer served first by its neighbour: Lightning is topped
// up from the hot wallet, the hot wallet from the cold one, as the Ortix guide does it by hand.
function consigliPiramide(st) {
    const out = [];
    const { strati: s, btcTot, prezzo, cfg } = st;
    const inEuro = b => (prezzo ? ` (≈ ${euroTondo(b * prezzo)})` : '');
    if (cfg.soloFiat) {
        out.push(btcTot > 0
            ? { icona: '🏦', testo: 'Il profilo No coiner tiene tutto in euro, ma qui ci sono dei bitcoin: guarda i profili che li comprendono.', az: 'scegli-setup', val: '' }
            : { icona: '🌱', testo: 'Nessun bitcoin: la piramide è tutta in euro. Il profilo <b>Alle prime armi</b> mostra come si comincerebbe.', az: 'info-setup', val: 'inizio' });
    } else if (btcTot > 0) {
        const soglia = Math.max(btcTot * 0.02, 0.0001);
        const scarto = Object.fromEntries(ORDINE_BTC.map(k => [k, s[k].valore - s[k].target]));
        const vicini = { ln: ['hot', 'cold'], hot: ['cold', 'ln'], cold: ['hot', 'ln'] };
        for (const k of [...ORDINE_BTC].sort((a, b) => scarto[a] - scarto[b])) {
            for (const da of vicini[k]) {
                const quanto = Math.min(-scarto[k], scarto[da]);
                if (quanto < soglia) continue;
                scarto[k] += quanto; scarto[da] -= quanto;
                const perche = da === 'ln' && prezzo && s.ln.valore * prezzo > LN_MAX ? ': oltre 1.000 € i canali diventano scomodi da gestire'
                    : da === 'hot' && s.hot.quota > HOT_MAX ? `: oltre il ${HOT_MAX}% sono troppi fondi esposti` : '';
                out.push({ icona: '⇄', testo: `Sposta <b>${btc(quanto)}</b>${inEuro(quanto)} da ${STRATI[da].icona} ${STRATI[da].nome} a ${STRATI[k].icona} ${STRATI[k].nome}${perche}`, az: 'strato', val: k });
            }
        }
        if (!s.cold.wallet.length) out.unshift({ icona: '❄', testo: 'La base della piramide è vuota: crea un <b>cold wallet</b> (chiavi offline) per il grosso dei bitcoin.', az: 'nuovo-portafoglio', val: 'cold' });
        if (!s.ln.wallet.length && s.ln.target > 0) out.push({ icona: '⚡', testo: 'Nessun wallet <b>Lightning</b>: aggiungine uno per le spese di tutti i giorni.', az: 'nuovo-portafoglio', val: 'ln' });
    } else {
        out.push({ icona: '❄', testo: 'Nessun bitcoin registrato. La piramide parte dalla base: un <b>cold wallet</b>.', az: 'nuovo-portafoglio', val: 'cold' });
    }
    const daDire = s.cold.wallet.filter(w => !w.p.stratoScelto);
    if (daDire.length) out.push({ icona: '?', testo: `${daDire.map(w => `<b>${esc(w.p.nome)}</b>`).join(', ')}: livello non indicato, ${daDire.length > 1 ? 'li conto come cold. Toccali se sono hot' : 'lo conto come cold. Toccalo se è hot'}.`, az: 'strato', val: 'cold' });

    const f = s.fiat.valore, c = st.cuscinetto;
    if (!cfg.soloFiat && !c) out.push({ icona: '€', testo: 'Nessun <b>cuscinetto in euro</b> impostato: scegli quanti euro tenere da parte, gli altri obiettivi partono da lì.', az: 'cfg-piramide', val: '' });
    else if (c > 0 && f < c * 0.9) out.push({ icona: '€', testo: `Gli euro sono <b>${euroTondo(f)}</b> su un cuscinetto di ${euroTondo(c)}: mancano ${euroTondo(c - f)}.`, az: 'strato', val: 'fiat' });
    else if (s.fiat.troppo) {
        out.push(cfg.setup === 'negativo'
            ? { icona: '🧊', testo: `<b>${euroTondo(f - c)}</b> oltre il cuscinetto di ${euroTondo(c)}: in questo profilo è da qui, e solo da qui, che continua l’accumulo.`, az: 'info-setup', val: 'negativo' }
            : { icona: '₿', testo: `<b>${euroTondo(f - c)}</b> in euro oltre ${cfg.fiatMax ? 'il massimo' : 'il cuscinetto'} di ${euroTondo(c)}: candidati a diventare bitcoin nel ❄ cold wallet.`, az: 'strato', val: 'fiat' });
    }
    if (cfg.setup === 'inizio' && st.risparmio > 0) out.push({ icona: '🌱', testo: `Risparmi in media <b>${euroTondo(st.risparmio)}</b> al mese: la cifra del PAC verso il ❄ cold wallet si sceglie dentro questa, ogni mese uguale.`, az: 'info-setup', val: 'inizio' });
    if (cfg.setup === 'negativo' && st.spesa > 0) {
        const mese = oggi().slice(0, 7);
        const spese = -tutti('fiat').filter(filtroPersona).filter(m => m.data.startsWith(mese) && m.importo < 0 && !NON_SPESA.test(`${m.tipologia} ${m.categoria}`)).reduce((t, m) => t + m.importo, 0);
        if (spese > st.spesa * 1.1) out.push({ icona: '🧊', testo: `Questo mese hai speso <b>${euroTondo(spese)}</b>, sopra la tua media di ${euroTondo(st.spesa)}.`, az: 'tab', val: 'movimenti' });
    }
    if (cfg.setup === 'positivo' && s.ln.wallet.length) out.push({ icona: '🚀', testo: 'Paga le spese di tutti i giorni dalla punta ⚡ e ricaricala dall’🔥 hot wallet quando si svuota.', az: 'strato', val: 'ln' });
    if (btcTot > 0 && !prezzo) out.push({ icona: '↻', testo: 'Scarica il prezzo BTC: gli obiettivi dipendono dagli importi in euro.', az: 'prezzo', val: '' });
    return out;
}

function schedaSetup(st) {
    const k = st.cfg.setup, s = setupDi(k), c = SETUP[st.consigliato];
    return `<div class="scheda setup" data-tour="setup">
        <div class="setup-riga"><button class="setup-apri" data-az="scegli-setup"><span class="setup-icona">${s.icona}</span>
            <span class="setup-testo"><small>${st.auto ? 'Suggerito dai tuoi fondi' : 'Il tuo profilo'} · cambia ›</small><b>${esc(s.nome)}</b><span>${esc(s.breve)}</span></span></button>
            ${SETUP[k] ? `<button class="info" data-az="info-setup" data-val="${k}" aria-label="Cosa significa">!</button>` : ''}</div>
        ${!st.auto && st.consigliato !== k ? `<button class="setup-somiglia" data-az="info-setup" data-val="${st.consigliato}">I tuoi fondi oggi somigliano a ${c.icona} <b>${esc(c.nome)}</b> ›</button>` : ''}
    </div>`;
}

function tortaPatrimonio(st) {
    const { prezzo, btcTot } = st, eur = st.strati.fiat.valore;
    if (!prezzo) return btcTot ? '<button class="bottone secondario" data-az="prezzo" style="margin-bottom:0.75rem">Scarica il prezzo BTC per il grafico euro/bitcoin</button>' : '';
    const fette = [
        { nome: 'FIAT', valore: eur, colore: 'var(--fiat)', testo: euroTondo(eur), az: 'tab', val: 'fiat' },
        { nome: 'Bitcoin', valore: btcTot * prezzo, colore: 'var(--btc)', testo: `${euroTondo(btcTot * prezzo)} · ${btc(btcTot)}`, az: 'tab', val: 'bitcoin' },
    ];
    return torta(fette, ['Bitcoin', fmtPct(eur + btcTot * prezzo > 0 ? (btcTot * prezzo * 100) / (eur + btcTot * prezzo) : 0)]);
}

// Person, then euro and bitcoin, then the wallets: each group shows its total and opens on a tap.
// Emptied wallets stay hidden as they would only clutter it.
function elencoConti(st, solo = '') {
    const tutte = Object.values(st.strati).flatMap(s => s.wallet).filter(w => !solo || w.p.tipo === solo);
    const visibile = w => S.mostraZero || Math.abs(w.saldo) >= (w.p.tipo === 'fiat' ? 0.005 : 5e-9);
    const nascosti = tutte.filter(w => !visibile(w)).length;
    const chi = [...new Set(tutte.map(w => w.p.persona))].sort((a, b) => (b === pref.io) - (a === pref.io) || a.localeCompare(b));
    const riga = ({ p, saldo }) => `<button class="riga-conto" data-az="gestisci-conto" data-val="${esc(p.nome)}" data-persona="${esc(p.persona)}">
            <span class="setup-icona" style="color:${STRATI[p.strato].colore}">${STRATI[p.strato].icona}</span>
            <span class="testo"><b>${esc(p.nome)}</b><small>${STRATI[p.strato].nome}</small></span>
            <span class="cifra"><b class="${saldo < 0 ? 'negativo' : ''}">${p.tipo === 'fiat' ? euro(saldo) : btc(saldo)}</b>${p.tipo === 'bitcoin' && st.prezzo ? `<small>≈ ${euroTondo(Math.max(0, saldo) * st.prezzo)}</small>` : ''}</span>
        </button>`;
    const gruppo = (chiave, icona, titolo, wallet, cifra, sotto) => {
        const aperto = !!solo || S.aperti.has(chiave), visti = wallet.filter(visibile);
        return `<button class="testa-gruppo${aperto ? ' aperto' : ''}" data-az="gruppo" data-val="${esc(chiave)}">
                <span class="freccia">${aperto ? '▾' : '▸'}</span><span class="testo"><b>${icona} ${titolo}</b><small>${visti.length} ${visti.length === 1 ? 'portafoglio' : 'portafogli'}</small></span>
                <span class="cifra"><b>${cifra}</b>${sotto ? `<small>${sotto}</small>` : ''}</span></button>
            ${aperto ? `<div class="gruppo">${visti.map(riga).join('') || '<p class="nota vuota">Tutti a zero.</p>'}</div>` : ''}`;
    };
    const blocco = persona => {
        const suoi = tutte.filter(w => w.p.persona === persona);
        const fiat = suoi.filter(w => w.p.tipo === 'fiat').sort((a, b) => b.saldo - a.saldo);
        const bit = suoi.filter(w => w.p.tipo === 'bitcoin').sort((a, b) => ORDINE_BTC.indexOf(b.p.strato) - ORDINE_BTC.indexOf(a.p.strato) || b.saldo - a.saldo);
        const totF = fiat.reduce((t, w) => t + w.saldo, 0), totB = bit.reduce((t, w) => t + w.saldo, 0);
        return (fiat.length ? gruppo(`${persona}/fiat`, '€', 'FIAT', fiat, euro(totF), '') : '')
            + (bit.length ? gruppo(`${persona}/bitcoin`, '₿', 'Bitcoin', bit, btc(totB), st.prezzo ? `≈ ${euroTondo(Math.max(0, totB) * st.prezzo)}` : '') : '');
    };
    const perPersona = chi.length > 1;
    const corpo = chi.map(persona => {
        if (!perPersona) return blocco(persona);
        const suoi = tutte.filter(w => w.p.persona === persona);
        const tot = suoi.reduce((t, w) => t + (w.p.tipo === 'fiat' ? w.saldo : st.prezzo ? Math.max(0, w.saldo) * st.prezzo : 0), 0);
        return `<div class="testa-persona"><b>👤 ${esc(persona)}</b><span>${euroTondo(tot)}</span></div>${blocco(persona)}`;
    }).join('');
    return `${corpo || '<p class="nota vuota">Nessun portafoglio.</p>'}
        <div class="affiancati" style="margin-top:0.6rem">
            <button class="bottone secondario" data-az="nuovo-portafoglio">+ Portafoglio</button>
            <button class="bottone secondario" data-az="trasferisci">⇄ Trasferisci</button>
            ${nascosti > 0 || S.mostraZero ? `<button class="bottone secondario" data-az="mostra-zero">${S.mostraZero ? 'Nascondi quelli a zero' : `Mostra ${nascosti} a zero`}</button>` : ''}
        </div>`;
}

// Advice only when asked: closed, it says how many there are.
function tendinaConsigli(st) {
    const c = consigliPiramide(st), aperto = S.consigliAperti;
    return `<button class="tendina${aperto ? ' aperta' : ''}" data-az="consigli" data-tour="consigli"><span>💡 Cosa fare</span>
            <span>${c.length ? `${c.length} ${c.length === 1 ? 'consiglio' : 'consigli'}` : '✓ in equilibrio'} ${aperto ? '▾' : '▸'}</span></button>
        ${aperto ? `<div class="tendina-corpo">${c.map(x => `<button class="consiglio" data-az="${x.az}" data-val="${esc(x.val)}"><b>${x.icona}</b><span>${x.testo}</span></button>`).join('')
            || '<p class="nota equilibrio">✓ La piramide rispetta gli obiettivi del profilo. Niente da spostare.</p>'}
            <p class="nota piccola">${NON_CONSIGLIO}</p>${approfondisci('piramide', 'profili')}</div>` : ''}`;
}

function vistaHome() {
    const st = statoPiramide();
    const { strati: s, btcTot, prezzo } = st;
    const fiat = s.fiat.valore;
    const mese = oggi().slice(0, 7);
    const delMese = tutti('fiat').filter(filtroPersona).filter(m => m.data.startsWith(mese));
    const entrate = delMese.filter(m => m.importo > 0).reduce((t, m) => t + m.importo, 0);
    const uscite = -delMese.filter(m => m.importo < 0).reduce((t, m) => t + m.importo, 0);

    const primiPassi = S.portafogli.size ? '' : `<div class="scheda primi-passi">
        <b>Primi passi</b>
        <p class="nota">Ogni conto o wallet è un portafoglio. Crea quelli che usi davvero: i movimenti si aggiungono poi col +.</p>
        <div class="affiancati"><button class="bottone secondario" data-az="nuovo-portafoglio" data-val="fiat">+ Conto in €</button>
            <button class="bottone btc" data-az="nuovo-portafoglio" data-val="cold">+ Cold wallet ❄</button></div>
    </div>`;

    return `
        <div class="totale-btc" data-tour="totale">
            <small>Patrimonio${S.persona ? ` di ${esc(S.persona)}` : ''}</small>
            <strong class="patrimonio">${prezzo ? euroTondo(fiat + btcTot * prezzo) : btc(btcTot)}</strong>
            <span>${btc(btcTot)} · ${euroTondo(fiat)}</span>
        </div>
        ${demo ? schedaDemo() : chipsPersone()}
        ${scelteVista()}
        ${primiPassi}
        <div data-tour="torta">${tortaPatrimonio(st)}</div>
        ${tendinaConsigli(st)}
        <div class="sezione" data-tour="conti"><span>Conti e wallet</span><button class="link" data-az="importa">Importa…</button></div>
        <div class="scheda">${elencoConti(st)}</div>
        <button class="riga-mese" data-az="tab" data-val="movimenti"><span>${nomeMese(mese)}</span>
            <span><b class="positivo">+${euroTondo(entrate)}</b> <b class="negativo">−${euroTondo(uscite)}</b> ›</span></button>
    `;
}

function vistaFiat() {
    const st = statoPiramide();
    const fiat = tutti('fiat').filter(filtroPersona);
    const mese = oggi().slice(0, 7), delMese = fiat.filter(m => m.data.startsWith(mese));
    const entrate = delMese.filter(m => m.importo > 0).reduce((t, m) => t + m.importo, 0);
    const uscite = -delMese.filter(m => m.importo < 0).reduce((t, m) => t + m.importo, 0);
    const ric = ricorrenti(), attivi = ric.filter(g => g.attivo);
    const mostrati = S.tuttiRicorrenti ? ric : attivi.slice(0, 8);
    const sospese = fiat.filter(daClassificare), suggeriti = sospese.filter(m => !regolaPer(m.descrizione) && prevedi(m)).length;
    return `
        <div class="totale-btc">
            <small>FIAT${S.persona ? ` di ${esc(S.persona)}` : ''}</small>
            <strong class="patrimonio">${euro(st.strati.fiat.valore)}</strong>
            <span>${nomeMese(mese)}: +${euroTondo(entrate)} · −${euroTondo(uscite)}</span>
        </div>
        ${chipsPersone()}
        ${scelteVista()}
        <div class="sezione"><span>Conti</span><button class="link" data-az="importa">Importa…</button></div>
        <div class="scheda">${elencoConti(st, 'fiat')}</div>
        ${sospese.length ? `<button class="avviso-regole" data-az="regole">${sospese.length} da classificare${suggeriti ? ` · 🤖 ${suggeriti} con un suggerimento` : ''} ›</button>` : ''}
        <div class="sezione"><span>Pagamenti ricorrenti</span><span>${attivi.length ? `≈ ${euroTondo(attivi.reduce((t, g) => t + g.alMese, 0))}/mese` : ''}</span></div>
        <div class="scheda">${mostrati.map(g => `<button class="riga-conto" data-az="ricorrente" data-val="${esc(g.k)}">
                <span class="setup-icona">↻</span>
                <span class="testo"><b>${esc(g.nome)}</b><small>${[g.cadenza, `${g.mov.length} volte`, g.tipologia, g.attivo ? '' : 'fermo'].filter(Boolean).map(esc).join(' · ')}</small></span>
                <span class="cifra"><b>${euro(-g.medio)}</b><small>≈ ${euroTondo(g.alMese)}/mese</small></span></button>`).join('')
            || '<p class="nota vuota">Nessun pagamento che si ripete, per ora: servono almeno tre volte in tre mesi diversi.</p>'}
            ${ric.length > mostrati.length || S.tuttiRicorrenti ? `<button class="bottone secondario" data-az="tutti-ricorrenti">${S.tuttiRicorrenti ? 'Solo quelli attivi' : `Mostra tutti (${ric.length})`}</button>` : ''}</div>
        <button class="bottone secondario" data-az="tab" data-val="movimenti" style="margin-top:0.75rem">☰ Tutti i movimenti</button>
    `;
}

// ---------- recurring payments ----------

// Words that say how a payment went, not to whom: dropped, so "Pagamento con carta Paypal *Easypark" is easypark.
const PAROLE_VUOTE = new Set(['pagamento', 'pagamenti', 'con', 'carta', 'paypal', 'pos', 'addebito', 'sdd', 'bonifico', 'favore', 'del', 'della', 'dei',
    'presso', 'acquisto', 'spa', 'srl', 'eur', 'www', 'com', 'sepa', 'diretto', 'disposizione', 'operazione', 'the', 'and', 'per', 'via', 'ltd', 'inc']);
const FILE_RICORRENTI = 'ricorrenti.json';

function parole(d) {
    return String(d || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]+/g, ' ').split(' ').filter(w => w.length > 2);
}

// The payee's first word, so every Esselunga shop is one group; a second word only when the first is too short to say much.
function chiaveRicorrente(d) {
    const w = parole(d).filter(x => !PAROLE_VUOTE.has(x));
    return (w[0]?.length >= 4 ? w.slice(0, 1) : w.slice(0, 2)).join(' ');
}

// Names, merges and "not recurring" marks, beside the data like the rules.
function mappaRicorrenti() {
    try { return JSON.parse(A.leggi(FILE_RICORRENTI) || '{}').mappa || {}; } catch { return {}; }
}

function cambiaMappaRicorrenti(k, cambia) {
    const m = mappaRicorrenti();
    const x = cambia({ ...(m[k] || {}) });
    if (Object.keys(x).length) m[k] = x; else delete m[k];
    const errore = scriviFile(FILE_RICORRENTI, JSON.stringify({ mappa: m }, null, 2) + '\n');
    if (errore) throw new Error(errore);
}

function gruppoDi(m, mappa) {
    let k = chiaveRicorrente(m.descrizione);
    for (let i = 0; i < 5 && mappa[k]?.verso; i++) k = mappa[k].verso;
    return k;
}

function numeroMesi(da, a) {
    return (Number(a.slice(0, 4)) - Number(da.slice(0, 4))) * 12 + Number(a.slice(5, 7)) - Number(da.slice(5, 7)) + 1;
}

function cadenza(g) {
    return !g ? '' : g <= 10 ? 'settimanale' : g <= 45 ? 'mensile' : g <= 75 ? 'bimestrale' : g <= 120 ? 'trimestrale' : g <= 200 ? 'semestrale' : g >= 300 ? 'annuale' : `ogni ${Math.round(g)} giorni`;
}

// Outgoing payments to the same payee, kept when they come back: three times in three different months, or once a
// year. A group named by hand is always shown.
function ricorrenti() {
    const mappa = mappaRicorrenti(), gruppi = new Map();
    for (const m of tutti('fiat').filter(filtroPersona)) {
        if (m.importo >= 0 || /giroconto|trasferiment/i.test(`${m.tipologia} ${m.categoria}`)) continue;
        const k = gruppoDi(m, mappa);
        if (k) (gruppi.get(k) || gruppi.set(k, []).get(k)).push(m);
    }
    const dal = spostaMese(oggi().slice(0, 7), -12), out = [];
    for (const [k, mov] of gruppi) {
        const x = mappa[k] || {};
        if (x.no) continue;
        mov.sort((a, b) => a.data.localeCompare(b.data));
        const mesi = new Set(mov.map(m => m.data.slice(0, 7))).size;
        const salti = mov.slice(1).map((m, i) => giorniTra(mov[i].data, m.data)).filter(g => g > 0).sort((a, b) => a - b);
        const passo = salti.length ? salti[Math.floor(salti.length / 2)] : 0;
        const annuale = mov.length >= 2 && passo >= 330 && passo <= 400;
        if (!x.nome && !annuale && (mov.length < 3 || mesi < 3)) continue;
        const ultimo = mov.at(-1), recenti = mov.filter(m => m.data.slice(0, 7) >= dal);
        // Spread over the months since the first recent payment, so a ledger six months old is not divided by twelve.
        const nMesi = recenti.length ? Math.min(12, numeroMesi(recenti[0].data.slice(0, 7), oggi().slice(0, 7))) : 12;
        out.push({
            k, mov, passo, cadenza: cadenza(passo), ultimo,
            nome: x.nome || k.replace(/\b[a-z]/g, c => c.toUpperCase()),
            medio: mov.reduce((t, m) => t + m.importo, 0) / mov.length,
            alMese: -recenti.reduce((t, m) => t + m.importo, 0) / nMesi,
            attivo: !!passo && giorniTra(ultimo.data, oggi()) <= passo * 2 + 10,
            tipologia: perUso(mov.filter(m => !daClassificare(m)).map(m => m.tipologia))[0] || '',
            uniti: Object.entries(mappa).filter(([, y]) => y.verso === k).map(([c]) => c),
        });
    }
    return out.sort((a, b) => b.attivo - a.attivo || b.alMese - a.alMese);
}

function foglioRicorrente(f) {
    const ric = ricorrenti(), g = ric.find(x => x.k === f.k);
    if (!g) return '<h2>Ricorrente<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2><p class="nota">Non è più tra i ricorrenti.</p>';
    const v = f.bozza || (f.bozza = { nome: g.nome, tipologia: g.tipologia, categoria: perUso(g.mov.map(m => m.categoria).filter(c => c && !stesso(c, 'Da classificare')))[0] || '' });
    const fiat = tutti('fiat');
    const tipologie = perUso(fiat.filter(m => !daClassificare(m)).map(m => m.tipologia));
    const categorie = perUso(fiat.map(m => m.categoria).filter(c => c && !stesso(c, 'Da classificare')));
    const altri = ric.filter(x => x.k !== g.k).slice(0, 20);
    return `
        <h2>↻ ${esc(g.nome)}<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">${[g.cadenza, `${g.mov.length} pagamenti`, `in media ${euro(-g.medio)}`, `≈ ${euroTondo(g.alMese)}/mese`].filter(Boolean).join(' · ')}${g.passo && g.attivo ? `<br>prossimo verso il ${new Date(Date.parse(`${g.ultimo.data}T12:00:00`) + g.passo * 864e5).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}` : ''}</p>
        <div class="campo"><label>Nome</label><input data-campo="nome" value="${esc(v.nome)}" autocomplete="off"></div>
        <div class="affiancati">
            <div class="campo"><label>Tipologia</label><input data-campo="tipologia" list="l-tip" value="${esc(v.tipologia)}" autocomplete="off">${datalist('l-tip', tipologie)}</div>
            <div class="campo"><label>Categoria</label><input data-campo="categoria" list="l-cat" value="${esc(v.categoria)}" autocomplete="off">${datalist('l-cat', categorie)}</div>
        </div>
        ${chips('tipologia', tipologie, v.tipologia)}
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <button class="bottone" data-az="salva-ricorrente">Salva e classifica tutti</button>
        <p class="nota">La tipologia diventa anche una regola «${esc(g.k)}», per i prossimi import.</p>
        ${altri.length ? `<div class="campo"><label>È lo stesso di…</label><div class="chips a-capo">${altri.map(x => `<button class="chip" data-az="unisci-ricorrente" data-val="${esc(x.k)}">+ ${esc(x.nome)}</button>`).join('')}</div></div>` : ''}
        ${g.uniti.length ? `<div class="campo"><label>Uniti qui</label><div class="chips a-capo">${g.uniti.map(c => `<button class="chip attivo" data-az="separa-ricorrente" data-val="${esc(c)}">${esc(c)} ✕</button>`).join('')}</div></div>` : ''}
        <button class="bottone secondario" data-az="non-ricorrente">Non è un pagamento ricorrente</button>
        <div class="sezione"><span>Pagamenti</span></div>
        ${g.mov.slice().reverse().slice(0, 30).map(voce).join('')}
    `;
}

// ---------- the local category model ----------

// Naive Bayes on the words of the descriptions already filed: tiny, offline, and it learns from every movement
// classified by hand. The sign is a word too, so a salary and a refund do not look like a purchase.
let modelloCache = null;
function tokenModello(m) {
    return [m.importo < 0 ? '#uscita' : '#entrata', ...new Set(parole(m.descrizione))];
}

function modello() {
    const fiat = tutti('fiat');
    const firma = `${fiat.length}:${Object.values(S.file).reduce((t, f) => t + f.mtime + f.size, 0)}`;
    if (modelloCache?.firma === firma) return modelloCache;
    const classi = new Map(), voc = new Set();
    let docs = 0;
    for (const m of fiat) {
        if (daClassificare(m)) continue;
        const t = tokenModello(m);
        if (t.length < 2) continue;
        const c = classi.get(m.tipologia) || { n: 0, tot: 0, parole: new Map(), cat: new Map() };
        c.n++; docs++;
        for (const w of t) { c.parole.set(w, (c.parole.get(w) || 0) + 1); c.tot++; voc.add(w); }
        if (m.categoria && !stesso(m.categoria, 'Da classificare')) c.cat.set(m.categoria, (c.cat.get(m.categoria) || 0) + 1);
        classi.set(m.tipologia, c);
    }
    return (modelloCache = { firma, classi, V: voc.size, docs });
}

// The likeliest type with its probability, or null when no word of the description was ever seen.
function prevedi(m) {
    const { classi, V, docs } = modello();
    const t = tokenModello(m);
    if (classi.size < 2 || t.length < 2) return null;
    const punti = [...classi].map(([tip, c]) => ({ tip, c, lp: Math.log(c.n / docs) + t.reduce((s, w) => s + Math.log(((c.parole.get(w) || 0) + 1) / (c.tot + V)), 0) }))
        .sort((a, b) => b.lp - a.lp);
    const { tip, c, lp } = punti[0];
    if (!t.slice(1).some(w => c.parole.has(w))) return null;
    const p = 1 / punti.reduce((s, x) => s + Math.exp(x.lp - lp), 0);
    return { tipologia: tip, categoria: [...c.cat].sort((a, b) => b[1] - a[1])[0]?.[0] || '', p };
}

// ---------- tutorial ----------

// Barattolo's welcome tour: a dark veil, a spotlight on one thing at a time and a bubble that says what it is.
// A step whose target is not on screen is left out, so the tour never gets stuck.
const q = s => document.querySelector(s);
const TAPPE = [
    { trova: () => q('[data-tour=totale]'), testo: '👋 <b>Benvenuto in Ortix Bilancio!</b> Qui c’è tutto il patrimonio: euro e bitcoin insieme, al prezzo di oggi.' },
    { trova: () => q('[data-tour=setup]'), testo: 'Il <b>profilo</b> lo suggerisce l’app guardando come sono divisi i tuoi fondi: no coiner, alle prime armi, massimalista… Tocca <b>!</b> per sapere cosa significa.' },
    { trova: () => q('[data-tour=piramide]'), testo: '△ La <b>piramide dei fondi</b>: ❄ cold wallet alla base, 🔥 hot wallet in mezzo, ⚡ Lightning in punta. Ogni piano è grande quanto i suoi fondi, euro compresi: se i conti non tornano, la forma lo mostra. Tocca un piano per i dettagli.' },
    { trova: () => q('[data-tour=confronto]'), testo: 'Due piramidi a confronto: <b>oggi</b> e <b>dove tenderebbero</b> i fondi col profilo. Lo stesso confronto compare quando cambi profilo.' },
    { trova: () => q('[data-tour=torta] .torta'), testo: 'Bitcoin contro FIAT, al prezzo di oggi. Tocca una fetta: <b>Bitcoin</b> porta a piramide, profilo e acquisti, <b>FIAT</b> a conti e pagamenti ricorrenti.' },
    { trova: () => q('[data-tour=consigli]'), testo: '<b>Cosa fare</b> resta chiuso finché non lo apri: gli spostamenti per tenere la piramide in equilibrio. Sono indicazioni, non consigli finanziari.' },
    { trova: () => q('[data-tour=conti]'), testo: '<b>Conti e wallet</b> per persona, poi FIAT e Bitcoin: tocca un gruppo per aprirlo e un conto per movimenti, nome, trasferimenti o per eliminarlo.' },
    { trova: () => q('.nav .fab-centro'), tondo: true, testo: '<b>+</b> aggiunge un movimento: una spesa, un’entrata o un acquisto di bitcoin.' },
    { trova: () => q('.testata [data-az=menu]'), tondo: true, testo: '☰ Dal menu: <b>bollette</b>, sincronizzazione e backup, import da banca e wallet, regole delle categorie e questo tutorial. Buon bilancio! 🎉' },
];
let tour = null;

function avviaTour() {
    chiudiFoglio();
    if (S.tab !== 'home') { S.tab = 'home'; disegna(); }
    window.scrollTo(0, 0);
    const tappe = TAPPE.filter(t => t.trova());
    if (!tappe.length) return;
    tour = { tappe, i: 0 };
    scriviLocale('bilancio.tour', true);
    window.addEventListener('resize', posizionaTour);
    mostraTappa();
}

function mostraTappa() {
    const el = document.getElementById('tour');
    const t = tour.tappe[tour.i], b = t.trova();
    if (!b) { avantiTour(); return; }
    const ultima = tour.i === tour.tappe.length - 1;
    el.hidden = false;
    el.innerHTML = `<div class="tour-luce${t.tondo ? ' tondo' : ''}"></div>
        <div class="tour-fumetto"><span>${t.testo}</span>
            <div class="tour-az"><span class="tour-passo">${tour.i + 1} di ${tour.tappe.length}</span>
                <button class="tour-salta" data-az="tour-salta">Salta</button>
                <button class="tour-avanti" data-az="tour-avanti">${ultima ? 'Fine 🎉' : 'Avanti'}</button></div></div>`;
    const r = b.getBoundingClientRect();
    if (r.top < 70 || r.bottom > innerHeight - 90) b.scrollIntoView({ block: 'center' });
    posizionaTour();
}

function posizionaTour() {
    if (!tour) return;
    const b = tour.tappe[tour.i].trova();
    const luce = q('#tour .tour-luce'), f = q('#tour .tour-fumetto');
    if (!b || !luce || !f) return;
    const r = b.getBoundingClientRect(), R = 6;
    Object.assign(luce.style, { top: `${r.top - R}px`, left: `${r.left - R}px`, width: `${r.width + 2 * R}px`, height: `${Math.min(r.bottom + R, innerHeight - 3) - (r.top - R)}px` });
    const fw = f.offsetWidth, fh = f.offsetHeight;
    let top = r.bottom + R + 12;
    if (top + fh > innerHeight - 12) top = r.top - R - fh - 12;
    if (top < 12) top = Math.max(12, innerHeight - fh - 12);
    const left = Math.max(12, Math.min(r.left + r.width / 2 - fw / 2, innerWidth - fw - 12));
    Object.assign(f.style, { top: `${top}px`, left: `${left}px` });
}

function avantiTour() {
    tour.i++;
    if (tour.i >= tour.tappe.length) chiudiTour();
    else mostraTappa();
}

function chiudiTour() {
    tour = null;
    window.removeEventListener('resize', posizionaTour);
    const el = document.getElementById('tour');
    el.hidden = true;
    el.innerHTML = '';
    window.scrollTo(0, 0);
}

// ---------- where the data lives ----------

// Nobody is asked for a folder: it is Ortix/Bilancio unless one was chosen, in a version that asked or in the
// advanced settings (docs/cartella-dati.md). The folder is the phone's own even while the demo is open.
const posto = p => String(p || '').replace(/^\/storage\/emulated\/\d+\//, '').replace(/\/+$/, '') || '—';
const senzaBarra = p => String(p || '').replace(/\/+$/, '').toLowerCase();
const dentroA = (p, base) => !!p && !!base && `${senzaBarra(p)}/`.startsWith(`${senzaBarra(base)}/`);

const STATI_ORTIX = {
    aggiornata: ['✓ Sincronizzata', 'ok'],
    in_corso: ['Sincronizzazione in corso', 'attesa'],
    collegata: ['Condivisa', ''],
    attesa: ['Condivisa · in attesa', 'attesa'],
    spento: ['Sincronizzazione spenta', 'attesa'],
    non_collegata: ['Non condivisa', ''],
    ignorata: ['Esclusa dalla sincronizzazione', 'attesa'],
    errore: ['C’è un problema', 'guasto'],
};

/**
 * What to say about sharing. `centro` is Ortix's answer about the folder it keeps for this app, `segnale` the
 * folder with Syncthing's .stfolder. "Sincronizzata" is written only when Ortix says another device has
 * everything right now.
 */
function descriviCondivisione({ cartella, centro, dispositivi = [], segnale = '' }) {
    if (!centro?.disponibile) {
        return {
            titolo: segnale ? 'Condivisa con Syncthing' : 'Solo su questo telefono', classe: '',
            testo: segnale ? `Syncthing tiene uguale su altri dispositivi la cartella ${posto(segnale)}. Se è allineata, da qui non si vede.`
                : 'Nessuno la copia altrove: se perdi il telefono, perdi anche i dati.',
            come: 'Per condividerla e vedere qui lo stato, installa Ortix e accendi la sincronizzazione.',
            dispositivi: [], azione: '', pulsante: '',
        };
    }
    if (!centro.percorso) {
        return {
            titolo: 'Ortix non conosce ancora questa cartella', classe: 'attesa',
            testo: 'Indicagliela: poi in Ortix scegli con quali dispositivi condividerla, e qui vedi se è allineata.',
            come: '', dispositivi: [], azione: 'cartella', pulsante: 'Collega a Ortix',
        };
    }
    if (!dentroA(cartella, centro.percorso)) {
        return {
            titolo: 'Ortix segue un’altra cartella', classe: 'attesa',
            testo: `Per Bilancio Ortix tiene d’occhio ${posto(centro.percorso)}, ma i dati sono in ${posto(cartella)}: lo stato di questa cartella da qui non si vede.${segnale ? ` Syncthing condivide ${posto(segnale)}.` : ''}`,
            come: '', dispositivi: [], azione: 'cartella', pulsante: 'Indica questa cartella a Ortix',
        };
    }
    const [titolo, classe] = STATI_ORTIX[centro.codice] || ['Stato non noto', ''];
    return {
        titolo, classe, testo: centro.spiegazione || '', come: '',
        dispositivi: dispositivi.map(d => ({
            nome: d.nome || 'Dispositivo senza nome',
            stato: d.aggiornato ? 'allineato adesso' : d.collegato ? 'collegato, non ancora allineato'
                : `non collegato${d.visto ? ` · visto il ${new Date(d.visto).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}` : ''}`,
            classe: d.aggiornato ? 'ok' : d.collegato ? 'attesa' : '',
        })),
        azione: 'condividi', pulsante: centro.codice === 'non_collegata' ? 'Condividi con Ortix' : 'Apri la condivisione in Ortix',
    };
}

function condivisioneAdesso() {
    let dispositivi = [];
    try { dispositivi = JSON.parse(ARCHIVIO.centroDispositivi?.() || '[]'); } catch { /* as if there were none */ }
    return descriviCondivisione({ cartella: ARCHIVIO.cartella(), centro: statoCentro(), dispositivi, segnale: ARCHIVIO.segnale?.() || '' });
}

function foglioSync() {
    const testa = '<h2>Sincronizzazione e backup<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>';
    if (demo) return `${testa}<p class="nota">Nella demo i dati sono di esempio e restano in memoria: esci dalla demo per vedere la tua cartella.</p>`;
    const c = condivisioneAdesso();
    S.foglio.firma = JSON.stringify(c);
    return `${testa}
        <p class="nota">I conti sono file CSV nella cartella <b>${esc(posto(ARCHIVIO.cartella()))}</b> del telefono. Niente server: perché non si perdano, quella cartella va tenuta uguale su un altro dispositivo.</p>
        <div class="scheda condivisione ${c.classe}">
            <strong>${esc(c.titolo)}</strong>
            ${c.testo ? `<p class="nota">${esc(c.testo)}</p>` : ''}
            ${c.dispositivi.map(d => `<div class="dispositivo ${d.classe}"><b>${esc(d.nome)}</b><span>${esc(d.stato)}</span></div>`).join('')}
            ${c.come ? `<p class="nota">${esc(c.come)}</p>` : ''}
            ${c.azione ? `<button class="bottone" data-az="centro-apri" data-val="${c.azione}">${esc(c.pulsante)}</button>` : ''}
        </div>
        <p class="nota">Questa cartella contiene le tue finanze. La lista della spesa sta in una cartella sua (da Spesa, toccando la scritta in alto): con gli altri dividi quella, non questa. Se due dispositivi cambiano lo stesso file, l’app unisce da sola le copie in conflitto e ti chiede solo i casi dubbi.</p>
        <p class="nota">Per usare un’altra cartella: Impostazioni, poi Avanzate.</p>
        ${approfondisci('syncthing', 'backup', 'cloud')}`;
}

// Read only to say what would happen; nothing is written until the person says so.
function anteprimaTrasloco() {
    try { return JSON.parse(ARCHIVIO.traslocoAnteprima?.() || 'null'); } catch { return null; }
}

/**
 * Whoever comes from a version that asked for a folder keeps using it, and is asked once whether to copy the
 * data to Ortix/Bilancio. Closing the sheet is an answer too: it stays available in the advanced settings.
 */
function proponiOrtix() {
    if (demo || S.foglio || !pronto() || leggiLocale('bilancio.propostaOrtix', false) || !leggiLocale('bilancio.tour', false)) return;
    if (!ARCHIVIO.cartellaScelta?.()) return;
    const a = anteprimaTrasloco();
    if (!a || a.errore) return;
    scriviLocale('bilancio.propostaOrtix', true);
    apriFoglio({ tipo: 'trasloco', anteprima: a });
}

function foglioTrasloco(f) {
    const a = f.anteprima || {}, centro = statoCentro();
    const condivisa = a.condivisa || (centro?.disponibile && dentroA(a.origine, centro.percorso)
        && !['non_collegata', 'non_assegnata'].includes(centro.codice) ? centro.percorso : '');
    const n = k => (k === 1 ? 'un file' : `${k} file`);
    const testa = `<h2>Passare a Ortix/Bilancio?<button class="icona" data-az="trasloco-no" aria-label="Chiudi">✕</button></h2>
        <p class="nota">Da questa versione Ortix Bilancio tiene i dati nella cartella <b>Ortix/Bilancio</b>, come le altre app Ortix. I tuoi sono in <b>${esc(posto(a.origine))}</b> e restano lì finché non decidi tu: l’app continua a usarli come prima.</p>`;
    if (a.errore) return `${testa}<p class="errore">${esc(a.errore)}</p><button class="bottone secondario" data-az="trasloco-no">Resto dove sono</button>`;
    if (a.nDiversi) {
        return `${testa}<p class="errore">In Ortix/Bilancio ${a.nDiversi === 1 ? 'c’è già un file' : `ci sono già ${a.nDiversi} file`} con lo stesso nome e un contenuto diverso (${esc(a.diversi.join(', '))}${a.nDiversi > a.diversi.length ? '…' : ''}). Non copio e non sovrascrivo niente.</p>
            <button class="bottone" data-az="trasloco-no">Resto dove sono</button>`;
    }
    return `${testa}
        <p class="nota"><b>Se passi:</b> ${a.daCopiare ? `copio ${n(a.daCopiare)} in Ortix/Bilancio${a.uguali ? ` (${a.uguali === 1 ? 'un altro c’è già, uguale' : `altri ${a.uguali} ci sono già, uguali`})` : ''}, li rileggo` : 'in Ortix/Bilancio ci sono già tutti i file, uguali: li rileggo'} e solo se sono identici cambio cartella. Gli originali restano dove sono: non cancello e non sposto niente.</p>
        ${condivisa ? `<div class="conflitto">⚠ La cartella di adesso è condivisa con Syncthing (${esc(posto(condivisa))}), Ortix/Bilancio ancora no. Dopo il passaggio quello che gli altri scrivono nella vecchia cartella qui non arriva più, e quello che scrivi tu non arriva a loro, finché non condividi Ortix/Bilancio con gli stessi dispositivi. Se non sei sicuro resta dove sei: funziona tutto come prima.</div>` : ''}
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <button class="bottone${condivisa ? ' secondario' : ''}" data-az="trasloco-ok">Copia e passa a Ortix/Bilancio</button>
        <button class="bottone${condivisa ? '' : ' secondario'}" data-az="trasloco-no">Resto dove sono</button>
        <p class="nota">Si può fare anche più avanti: Impostazioni, poi Avanzate.</p>`;
}

// After the data folder has changed, what was remembered belongs to the other one.
function cartellaCambiata() {
    S.file = {};
    scriviLocale('bilancio.visti', {});
    caricaEUnisci();
}

// ---------- bills ----------

// A bill is any type that starts with "Bolletta": a new one (Bolletta Internet) shows up by itself.
const BOLLETTA = /^bollett[ae]\b/i;
const COLORI_BOLLETTE = ['#f97316', '#ec4899', '#10b981', '#14b8a6', '#6366f1'];
const COLORE_BOLLETTA = { acqua: '#38bdf8', rifiuti: '#9ca3af', energia: '#facc15', luce: '#facc15', gas: '#a855f7' };

function nomeBolletta(tipologia) {
    return tipologia.replace(BOLLETTA, '').trim() || 'Altre';
}

function chiavePeriodo(data, per) {
    if (per === 'anno') return data.slice(0, 4);
    if (per === 'trimestre') return `${data.slice(0, 4)}-T${Math.floor((Number(data.slice(5, 7)) - 1) / 3) + 1}`;
    return data.slice(0, 7);
}

function etichettaPeriodo(k, per, corta = false) {
    if (per === 'anno') return corta ? `'${k.slice(2)}` : k;
    if (per === 'trimestre') return corta ? `${k.slice(5)} ${k.slice(2, 4)}` : `${k.slice(5)} ${k.slice(0, 4)}`;
    return corta ? MESI[Number(k.slice(5)) - 1].slice(0, 1).toUpperCase() : nomeMese(k);
}

function seguente(k, per) {
    if (per === 'anno') return String(Number(k) + 1);
    if (per === 'trimestre') {
        const [y, t] = [Number(k.slice(0, 4)), Number(k.slice(6))];
        return t === 4 ? `${y + 1}-T1` : `${y}-T${t + 1}`;
    }
    return spostaMese(k, 1);
}

function vistaBollette() {
    const tutte = tutti('fiat').filter(m => BOLLETTA.test(m.tipologia)).filter(filtroPersona);
    const tipi = perUso(tutte.map(m => nomeBolletta(m.tipologia)));
    const colore = Object.fromEntries(tipi.map((t, i) => [t, COLORE_BOLLETTA[t.toLowerCase()] || COLORI_BOLLETTE[i % COLORI_BOLLETTE.length]]));
    if (S.bolTipo && !tipi.includes(S.bolTipo)) S.bolTipo = '';
    const scelte = tutte.filter(m => !S.bolTipo || nomeBolletta(m.tipologia) === S.bolTipo);
    const per = S.bolPeriodo;
    // A refund comes in as a positive amount and lowers that bill.
    const costo = m => -m.importo;

    const somme = new Map();
    for (const m of scelte) {
        const k = chiavePeriodo(m.data, per);
        const g = somme.get(k) || {};
        const t = nomeBolletta(m.tipologia);
        g[t] = (g[t] || 0) + costo(m);
        somme.set(k, g);
    }
    const adesso = chiavePeriodo(oggi(), per);
    const primo = [...somme.keys()].sort()[0] || adesso;
    let elenco = [];
    for (let k = primo; k <= adesso; k = seguente(k, per)) elenco.push(k);
    elenco = elenco.slice(-({ mese: 24, trimestre: 12, anno: 10 }[per]));
    const tot = k => Object.values(somme.get(k) || {}).reduce((a, b) => a + b, 0);
    const max = Math.max(1, ...elenco.map(tot));
    if (!elenco.includes(S.bolScelto)) S.bolScelto = '';
    const scelto = S.bolScelto || [...elenco].reverse().find(k => tot(k) > 0) || adesso;

    const colonne = elenco.map(k => {
        const g = somme.get(k) || {};
        const pezzi = tipi.filter(t => g[t] > 0).map(t => `<i style="height:${(g[t] / max) * 100}%;background:${colore[t]}"></i>`).join('');
        // January carries the year instead of its initial, so a long run of months stays readable.
        const etichetta = per === 'mese' && k.endsWith('-01') ? `<b>${k.slice(2, 4)}</b>` : etichettaPeriodo(k, per, true);
        return `<button class="colonna${k === scelto ? ' scelta' : ''}" data-az="bol-scegli" data-val="${k}">
            <div class="pila">${pezzi}</div><span>${etichetta}</span></button>`;
    }).join('');

    const dettaglio = somme.get(scelto) || {};
    const righeDettaglio = tipi.filter(t => dettaglio[t]).map(t => `<span><i style="background:${colore[t]}"></i>${esc(t)} ${euro(dettaglio[t])}</span>`).join('');

    // The last twelve months against the twelve before, so seasons do not fool the comparison.
    const daMese = d => { const x = new Date(`${oggi().slice(0, 7)}-01T12:00:00`); x.setMonth(x.getMonth() - d); return giorno(x).slice(0, 7); };
    const ultimi = scelte.filter(m => m.data.slice(0, 7) > daMese(12)).reduce((a, m) => a + costo(m), 0);
    const prima = scelte.filter(m => m.data.slice(0, 7) > daMese(24) && m.data.slice(0, 7) <= daMese(12)).reduce((a, m) => a + costo(m), 0);
    const delta = prima > 0 ? Math.round(((ultimi - prima) / prima) * 100) : null;

    const schede = tipi.map(t => {
        const sue = tutte.filter(m => nomeBolletta(m.tipologia) === t);
        const anno12 = sue.filter(m => m.data.slice(0, 7) > daMese(12));
        const ultima = [...sue].sort((a, b) => b.data.localeCompare(a.data))[0];
        const tot12 = anno12.reduce((a, m) => a + costo(m), 0);
        return `<button class="riga-cat conto" data-az="bol-tipo" data-val="${esc(t)}">
            <div class="nome"><span><i class="pallino-bol" style="background:${colore[t]}"></i>${esc(t)}</span><span>${euroTondo(tot12)}</span></div>
            <small>${euroTondo(tot12 / 12)}/mese · ${anno12.length} in 12 mesi${ultima ? ` · ultima ${new Date(`${ultima.data}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: '2-digit' })} ${euroTondo(costo(ultima))}` : ''}</small>
        </button>`;
    }).join('');

    const lista = S.bolTipo ? [...scelte].sort((a, b) => b.data.localeCompare(a.data)).slice(0, 60).map(voce).join('') : '';

    return `
        <div class="segmenti pieni">
            ${[['mese', 'Mese'], ['trimestre', 'Trimestre'], ['anno', 'Anno']].map(([k, n]) => `<button class="${per === k ? 'attivo' : ''}" data-az="bol-periodo" data-val="${k}">${n}</button>`).join('')}
        </div>
        <div class="chips">
            <button class="chip${S.bolTipo ? '' : ' attivo'}" data-az="bol-tipo" data-val="">Tutte</button>
            ${tipi.map(t => `<button class="chip${S.bolTipo === t ? ' attivo' : ''}" data-az="bol-tipo" data-val="${esc(t)}" style="${S.bolTipo === t ? `background:${colore[t]};border-color:${colore[t]};color:#111` : ''}">${esc(t)}</button>`).join('')}
        </div>
        <div class="riassunto">
            <div class="scheda"><small>Ultimi 12 mesi</small><strong>${euroTondo(ultimi)}</strong></div>
            <div class="scheda"><small>Al mese</small><strong>${euroTondo(ultimi / 12)}</strong></div>
            <div class="scheda"><small>Vs anno prima</small><strong class="${delta === null ? '' : delta > 0 ? 'negativo' : 'positivo'}">${delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta}%`}</strong></div>
        </div>
        ${tutte.length ? `<div class="scheda">
            <div class="testa-grafico"><small>${esc(etichettaPeriodo(scelto, per))}</small><strong>${euro(tot(scelto))}</strong></div>
            <div class="colonne">${colonne}</div>
            ${!S.bolTipo && righeDettaglio ? `<div class="legenda">${righeDettaglio}</div>` : ''}
        </div>` : '<p class="vuoto">Nessuna bolletta: sono le uscite con tipologia che inizia per "Bolletta".</p>'}
        ${chipsPersone()}
        ${S.bolTipo ? `<div class="sezione"><span>Pagamenti ${esc(S.bolTipo)}</span></div>${lista}` : `<div class="sezione"><span>Per bolletta</span></div>${schede}`}
    `;
}

function vistaBenvenuto() {
    const permesso = A.permesso();
    const cartella = posto(A.cartella());
    const trovati = permesso ? tutti('fiat').length + tutti('bitcoin').length : 0;
    const chi = persone();
    return `<div class="benvenuto">
        <h1>Ortix Bilancio</h1>
        <p class="nota">Entrate, uscite e bitcoin, con la piramide dei fondi di Ortix. Niente account e niente server: due passi e si parte.</p>
        <button class="bottone secondario" data-az="demo">🎓 Prova prima la demo</button>
        <p class="nota">Tre portafogli di esempio, per vedere come l’app suggerisce di gestire i bitcoin. Nessun dato tuo.</p>
        <div class="passo">
            <h3>${permesso ? '<span class="fatto">✓</span>' : '<span class="numero">1</span>'} Accesso ai file</h3>
            <p class="nota">I conti sono file CSV nella cartella <b>${esc(cartella)}</b> del telefono, apribili anche con Excel. Non c’è niente da scegliere.</p>
            ${permesso ? `<p class="nota">${S.vecchioFormato ? 'Qui i dati sono ancora nel formato vecchio (fiat/ e bitcoin/): aspetta che Syncthing porti quello nuovo.' : trovati ? `Trovati ${trovati} movimenti in ${S.portafogli.size} portafogli.` : 'Nessun movimento lì: si parte da zero.'}</p>`
            : `<p class="nota">Per leggerla e scriverla serve l’accesso ai file. ${(ARCHIVIO.android?.() || 30) < 30 ? 'Nella finestra che compare, scegli di consentire.' : 'Nella schermata che si apre, attiva l’interruttore per Ortix Bilancio e torna indietro.'}</p>
            <button class="bottone" data-az="permesso">Consenti accesso ai file</button>`}
        </div>
        <div class="passo${permesso ? '' : ' spento'}">
            <h3><span class="numero">2</span> Chi sei?</h3>
            <p class="nota">Diventa la persona proposta per i nuovi movimenti. In famiglia ognuno ha i suoi portafogli, nella stessa cartella.</p>
            ${permesso ? `<div class="chips">${chi.map(p => `<button class="chip${pref.io === p ? ' attivo' : ''}" data-az="io" data-val="${esc(p)}">${esc(p)}</button>`).join('')}</div>
            <div class="campo"><input placeholder="${chi.length ? 'Oppure scrivi il nome' : 'Scrivi il tuo nome'}" data-campo="io" value="${esc(chi.includes(pref.io) ? '' : pref.io)}"></div>
            <button class="bottone" data-az="inizia" ${pref.io ? '' : 'disabled'}>Inizia</button>` : ''}
        </div>
        <p class="nota" style="margin-top:1rem">Perché i dati non si perdano conviene tenere la cartella uguale su un altro dispositivo: si fa con Ortix, anche dopo, dal menu alla voce Sincronizzazione e backup.</p>
    </div>`;
}

function pronto() {
    return A.permesso() && A.cartella() && pref.io && leggiLocale('bilancio.avviato', false);
}

const TITOLI = { home: 'Ortix Bilancio', movimenti: 'Movimenti', bitcoin: 'Bitcoin', fiat: 'FIAT', bollette: 'Bollette', spesa: 'Spesa' };

function disegna() {
    const app = document.getElementById('app');
    if (!pronto()) {
        app.innerHTML = vistaBenvenuto();
        return;
    }
    if (!TITOLI[S.tab]) S.tab = 'home';
    const viste = { home: vistaHome, movimenti: vistaMovimenti, bollette: vistaBollette, bitcoin: vistaBitcoin, fiat: vistaFiat, spesa: vistaSpesa };
    const cerca = document.activeElement?.dataset?.campo === 'cerca';
    const posizione = cerca ? document.activeElement.selectionStart : null;
    const scrivendo = document.activeElement?.dataset?.campo === 'spesa';
    app.innerHTML = `
        <header class="testata">${S.tab === 'bitcoin' || S.tab === 'fiat' || S.tab === 'bollette' ? '<button class="icona" data-az="tab" data-val="home" aria-label="Indietro">‹</button>' : '<button class="icona" data-az="menu" aria-label="Menu">☰</button>'}<h1>${TITOLI[S.tab]}</h1></header>
        ${demo ? '<div class="striscia-demo"><span>🎓 <b>Demo</b> · dati di esempio</span><button data-az="esci-demo">Esci</button></div>' : ''}
        ${avvisoConflitti()}
        ${S.vecchioFormato ? '<div class="conflitto">I dati in questa cartella sono ancora nel formato vecchio (fiat/ e bitcoin/). Aspetta che Syncthing porti le cartelle dei portafogli.</div>' : ''}
        <main class="contenuto">${viste[S.tab]()}</main>
        <nav class="nav">
            <button class="${S.tab === 'home' || S.tab === 'bitcoin' || S.tab === 'fiat' ? 'attivo' : ''}" data-az="tab" data-val="home"><b>△</b>Fondi</button>
            <button class="fab-centro" data-az="nuovo" aria-label="Aggiungi un movimento">+</button>
            <span class="nav-coppia"><button class="${S.tab === 'movimenti' ? 'attivo' : ''}" data-az="tab" data-val="movimenti"><b>☰</b>Movimenti</button>
            <button class="${S.tab === 'spesa' ? 'attivo' : ''}" data-az="tab" data-val="spesa"><b>✓</b>Spesa</button></span>
        </nav>`;
    if (scrivendo) app.querySelector('[data-campo=spesa]')?.focus({ preventScroll: true });
    if (cerca) {
        const el = app.querySelector('[data-campo=cerca]');
        el.focus();
        el.setSelectionRange(posizione, posizione);
    }
}

// ---------- sheets ----------

function apriFoglio(f) {
    S.foglio = f;
    disegnaFoglio();
    // autofocus means nothing in markup set through innerHTML
    if ((f.tipo === 'fiat' || f.tipo === 'bitcoin') && !f.mov) document.querySelector('#foglio [data-campo=importo], #foglio [data-campo=euro]')?.focus();
}

function chiudiFoglio() {
    S.foglio = null;
    document.getElementById('foglio').innerHTML = '';
}

function trova(tipo, id) {
    return tutti(tipo).find(m => m.id === id);
}

function chips(campo, valori, scelto, btcStile = false) {
    return `<div class="chips">${valori.slice(0, 12).map(v =>
        `<button type="button" class="chip${btcStile ? ' btc' : ''}${v === scelto ? ' attivo' : ''}" data-az="metti" data-campo="${campo}" data-val="${esc(v)}">${esc(v)}</button>`).join('')}</div>`;
}

function lista(id, valori) {
    return `<datalist id="${id}">${valori.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
}
const datalist = lista;

// Portfolios of one currency, the most used first.
function nomiPortafogli(tipo, persona) {
    const uso = perUso(tutti(tipo).filter(m => stesso(m.persona, persona)).slice(-300).map(m => m.conto));
    const suoi = portafogliDi(tipo).filter(p => stesso(p.persona, persona)).map(p => p.nome);
    return [...new Set([...uso.filter(n => suoi.includes(n)), ...suoi.sort()])];
}

function disegnaFoglio() {
    const f = S.foglio;
    const el = document.getElementById('foglio');
    if (!f) { el.innerHTML = ''; return; }
    const fogli = { aggiungi: foglioAggiungi, piano: foglioPiano, setup: foglioSetup, infosetup: foglioInfoSetup, sync: foglioSync, piramide: foglioPiramide, conto: foglioConto, trasferisci: foglioTrasferisci, menu: foglioMenu, demo: foglioDemo, regole: foglioRegole, impostazioni: foglioImpostazioni, bitcoin: foglioBitcoin, fiat: foglioFiat, portafoglio: foglioPortafoglio, importa: foglioImporta, ricorrente: foglioRicorrente, conflitti: foglioConflitti, voce: foglioVoce, trasloco: foglioTrasloco, spesasync: foglioSpesaSync, spesasposta: foglioSpesaSposta };
    const forma = f.tipo === 'menu' ? 'pannello cassetto' : f.tipo === 'regole' ? 'pannello pieno' : 'pannello';
    el.innerHTML = `<div class="velo" data-az="chiudi"></div><div class="${forma}">${f.tipo === 'menu' ? '' : '<div class="maniglia"></div>'}${fogli[f.tipo](f)}</div>`;
}

function foglioFiat(f) {
    const m = f.mov;
    const fiat = tutti('fiat');
    const io = pref.io;
    const v = f.bozza || {
        uscita: m ? m.importo < 0 : false,
        importo: m ? String(m.importo).replace('.', ',') : '',
        data: m ? m.data : oggi(),
        descrizione: m?.descrizione || '',
        tipologia: m?.tipologia || '',
        categoria: m?.categoria || '',
        conto: m ? m.conto : (S.conto && trovaPortafoglio(io, S.conto)?.tipo === 'fiat' ? S.conto : nomiPortafogli('fiat', io)[0] || ''),
        persona: m ? m.persona : io,
    };
    f.bozza = v;
    const tipologie = perUso(fiat.filter(x => (x.importo < 0) === v.uscita).map(x => x.tipologia));
    const conti = nomiPortafogli('fiat', v.persona);
    return `
        <h2>${m ? 'Modifica movimento' : 'Nuovo movimento'}<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        ${m ? '' : '<button type="button" class="collegamento" data-az="trasferisci" data-tipo="fiat">⇄ È un giroconto tra due tuoi conti?</button>'}
        <div class="interruttore">
            <button type="button" class="u${v.uscita ? ' attivo' : ''}" data-az="verso" data-val="u">Spesa</button>
            <button type="button" class="e${v.uscita ? '' : ' attivo'}" data-az="verso" data-val="e">Entrata</button>
        </div>
        <div class="campo importo"><input data-campo="importo" inputmode="text" placeholder="−12,50 spesa · 12,50 entrata" value="${esc(v.importo)}" autocomplete="off"></div>
        <div class="campo"><label>Descrizione</label>
            <input data-campo="descrizione" list="l-descr" value="${esc(v.descrizione)}" placeholder="Es. Spesa Lidl" autocomplete="off">
            ${lista('l-descr', perUso(fiat.slice(-1500).map(x => x.descrizione)).slice(0, 300))}
        </div>
        <div class="campo"><label>Tipologia</label>
            <input data-campo="tipologia" list="l-tip" value="${esc(v.tipologia)}" autocomplete="off">
            ${lista('l-tip', tipologie)}${chips('tipologia', tipologie, v.tipologia)}
            ${v.descrizione.trim() ? `<button type="button" class="collegamento" data-az="regole">＋ Regola: «${esc(v.descrizione.trim().toLowerCase())}» va sempre in questa tipologia</button>` : ''}
        </div>
        <div class="affiancati">
            <div class="campo"><label>Categoria</label>
                <input data-campo="categoria" list="l-cat" value="${esc(v.categoria)}" autocomplete="off">${lista('l-cat', perUso(fiat.map(x => x.categoria)))}
            </div>
            <div class="campo"><label>Data</label><input type="date" data-campo="data" value="${esc(v.data)}"></div>
        </div>
        <div class="campo"><label>Portafoglio</label>
            <input data-campo="conto" list="l-conto" value="${esc(v.conto)}" autocomplete="off">${lista('l-conto', conti)}${chips('conto', conti, v.conto)}
        </div>
        <div class="campo"><label>Persona</label>
            <input data-campo="persona" list="l-pers" value="${esc(v.persona)}" autocomplete="off">${lista('l-pers', persone())}${chips('persona', persone(), v.persona)}
        </div>
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <button class="bottone" data-az="salva">${m ? 'Salva modifiche' : 'Salva'}</button>
        ${m ? '<button class="bottone pericolo" data-az="elimina" style="margin-top:0.6rem">Elimina movimento</button>' : ''}
    `;
}

// Sats are whole numbers, so dots and spaces in "21.000" are only thousands separators.
function satsDa(testo) {
    const t = String(testo || '').trim();
    const n = Number(t.replace(/[^\d]/g, '') || 0);
    return /^[-−]/.test(t) ? -n : n;
}

function testoControvalore(v) {
    const q = satsDa(v.quanti) / 1e8;
    const scritti = numero(v.euro);
    const p = prezzoNoto(v.data);
    if (scritti > 0 && q) return `Prezzo: € ${Math.round(scritti / Math.abs(q)).toLocaleString('it-IT')} per BTC`;
    if (!p) return 'Prezzo non disponibile: scrivi gli euro a mano, o salva solo i sats.';
    const quando = v.data === oggi() || !storico[v.data] ? 'di oggi' : `del ${new Date(`${v.data}T12:00:00`).toLocaleDateString('it-IT')}`;
    return q ? `≈ ${euro(Math.abs(q) * p)} al prezzo ${quando} (€ ${Math.round(p).toLocaleString('it-IT')}/BTC)` : `Prezzo ${quando}: € ${Math.round(p).toLocaleString('it-IT')}/BTC`;
}

function aggiornaControvalore() {
    const el = document.querySelector('[data-prezzo]');
    if (el && S.foglio?.bozza) el.textContent = testoControvalore(S.foglio.bozza);
}

function foglioBitcoin(f) {
    const m = f.mov;
    const v = f.bozza || {
        uscita: m ? m.bitcoin < 0 : false,
        euro: m ? String(Math.abs(m.euro)).replace('.', ',') : '',
        quanti: m ? String(Math.round(m.bitcoin * 1e8)) : '',
        data: m ? m.data : oggi(),
        persona: m ? m.persona : pref.io,
        conto: m ? m.conto : (S.conto && trovaPortafoglio(pref.io, S.conto)?.tipo === 'bitcoin' ? S.conto : nomiPortafogli('bitcoin', pref.io)[0] || 'Bitcoin'),
        descrizione: m?.descrizione || '',
    };
    f.bozza = v;
    if (!(v.data in storico)) prezzoDel(v.data).then(() => S.foglio?.tipo === 'bitcoin' && aggiornaControvalore());
    const conti = nomiPortafogli('bitcoin', v.persona);
    return `
        <h2>${m ? 'Modifica' : 'Nuovo'} movimento bitcoin<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        ${m ? '' : '<button type="button" class="collegamento" data-az="trasferisci" data-tipo="bitcoin">⇄ Sposti sats tra due tuoi wallet (es. Lightning → on-chain)?</button>'}
        <div class="interruttore">
            <button type="button" class="e${v.uscita ? '' : ' attivo'}" data-az="verso" data-val="e">${trovaPortafoglio(v.persona, v.conto)?.rete === 'LN' ? 'Ricevuti' : 'Acquisto'}</button>
            <button type="button" class="u${v.uscita ? ' attivo' : ''}" data-az="verso" data-val="u">${trovaPortafoglio(v.persona, v.conto)?.rete === 'LN' ? 'Spesi' : 'Vendita'}</button>
        </div>
        <div class="campo importo"><input data-campo="quanti" inputmode="text" placeholder="−21000 spesi · 21000 entrati" value="${esc(v.quanti)}" autocomplete="off"><span class="unita">sat</span></div>
        <div class="campo"><label>Euro <span class="facoltativo">calcolati da soli, cambiali solo se li sai</span></label><input data-campo="euro" inputmode="decimal" placeholder="—" value="${esc(v.euro)}" autocomplete="off"></div>
        <p class="nota" data-prezzo>${testoControvalore(v)}</p>
        <div class="affiancati">
            <div class="campo"><label>Data</label><input type="date" data-campo="data" value="${esc(v.data)}"></div>
            <div class="campo"><label>Persona</label><input data-campo="persona" list="l-pers" value="${esc(v.persona)}" autocomplete="off">${lista('l-pers', persone())}</div>
        </div>
        ${conti.length !== 1 || conti[0] !== v.conto ? `<div class="campo"><label>Portafoglio</label><input data-campo="conto" list="l-conto" value="${esc(v.conto)}" autocomplete="off">${lista('l-conto', conti)}${chips('conto', conti, v.conto, true)}</div>` : ''}
        <div class="campo"><label>Descrizione</label><input data-campo="descrizione" value="${esc(v.descrizione)}" placeholder="Es. DCA mensile" autocomplete="off"></div>
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <button class="bottone btc" data-az="salva">${m ? 'Salva modifiche' : 'Salva'}</button>
        ${m ? '<button class="bottone pericolo" data-az="elimina" style="margin-top:0.6rem">Elimina movimento</button>' : ''}
    `;
}

function foglioPortafoglio(f) {
    const v = f.bozza || (f.bozza = { nome: '', valuta: 'EUR', strato: 'cold', persona: S.persona || pref.io });
    return `
        <h2>Nuovo portafoglio<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <div class="interruttore">
            <button type="button" class="e${v.valuta === 'EUR' ? ' attivo' : ''}" data-az="valuta" data-val="EUR">€ Euro</button>
            <button type="button" class="u${v.valuta === 'BTC' ? ' attivo' : ''}" data-az="valuta" data-val="BTC">₿ Bitcoin</button>
        </div>
        ${v.valuta === 'BTC' ? `<div class="campo"><label>Livello della piramide</label><div class="chips">
            ${ORDINE_BTC.slice().reverse().map(k => `<button type="button" class="chip btc${v.strato === k ? ' attivo' : ''}" data-az="strato-nuovo" data-val="${k}">${STRATI[k].icona} ${STRATI[k].nome}</button>`).join('')}
        </div><p class="nota">${esc(STRATI[v.strato]?.ruolo || '')}: ${esc(STRATI[v.strato]?.uso || '')}</p></div>` : ''}
        <div class="campo"><label>Nome</label><input data-campo="nome" value="${esc(v.nome)}" placeholder="${v.valuta === 'BTC' ? 'Es. Phoenix' : 'Es. Conto Revolut'}" autocomplete="off"></div>
        <div class="campo"><label>Di chi</label>
            <input data-campo="persona" list="l-pers" value="${esc(v.persona)}" autocomplete="off">${lista('l-pers', persone())}${chips('persona', persone(), v.persona)}
        </div>
        <p class="nota">Diventa la cartella <code>dati/${esc(v.persona.trim() || 'Persona')}/${esc(v.nome.trim() || 'Nome')}</code>, con dentro un file per anno.</p>
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <button class="bottone${v.valuta === 'BTC' ? ' btc' : ''}" data-az="crea-portafoglio">Crea portafoglio</button>
    `;
}

function foglioPiramide(f) {
    const b = f.bozza;
    return `
        <h2>Personalizza la piramide<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">Gli obiettivi sono importi: il cold wallet prende tutto quello che resta. Hot e Lightning uguali a quelli del profilo lasciano il profilo com'è.</p>
        <div class="griglia2">
            <div class="campo"><label>🔥 Hot wallet</label><div class="con-unita"><input data-campo="hot" inputmode="decimal" value="${esc(b.hot)}"><span>%</span></div>
                <small class="aiuto">al massimo ${HOT_MAX}%: sono fondi esposti</small></div>
            <div class="campo"><label>⚡ Lightning</label><div class="con-unita"><span>€</span><input data-campo="ln" inputmode="numeric" value="${esc(b.ln)}"></div>
                <small class="aiuto">al massimo ${euroTondo(LN_MAX)}: i canali</small></div>
        </div>
        <div class="campo"><label>€ Cuscinetto in euro${S.persona ? ` di ${esc(S.persona)}` : ''}</label><div class="con-unita"><span>€</span><input data-campo="cuscinetto" inputmode="numeric" value="${esc(b.cuscinetto || '')}" placeholder="es. 5000"></div>
            <small class="aiuto">quanti euro tenere da parte; vuoto = gli euro restano come sono</small>
            <div class="chips">
                <button type="button" class="chip${!b.fiatMax ? ' attivo' : ''}" data-az="fiat-max" data-val="">Almeno, come cuscinetto</button>
                <button type="button" class="chip${b.fiatMax ? ' attivo' : ''}" data-az="fiat-max" data-val="1">Al massimo</button></div></div>
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <button class="bottone btc" data-az="salva-piramide">Salva</button>
    `;
}

function foglioAggiungi() {
    return `
        <h2>Aggiungi<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <button class="voce-menu" data-az="nuovo-tipo" data-val="fiat"><b>€</b><span>Entrata o uscita<small>Spesa, stipendio, bolletta…</small></span></button>
        <button class="voce-menu" data-az="nuovo-tipo" data-val="bitcoin"><b class="arancio">₿</b><span>Bitcoin<small>Acquisto, vendita, sats ricevuti o spesi</small></span></button>
        <button class="voce-menu" data-az="trasferisci"><b>⇄</b><span>Trasferimento<small>Tra due conti in euro, o tra due wallet: on-chain ⇄ Lightning</small></span></button>
        <button class="voce-menu" data-az="nuovo-portafoglio"><b>▣</b><span>Portafoglio<small>Un conto in euro o un wallet</small></span></button>
    `;
}

function foglioPiano() {
    const st = statoPiramide(), k = S.strato, d = STRATI[k], dati = st.strati[k];
    const wallet = dati.wallet.map(({ p, saldo }) => `<button class="riga-cat conto" data-az="gestisci-conto" data-val="${esc(p.nome)}" data-persona="${esc(p.persona)}">
            <div class="nome"><span>${esc(p.nome)}${persone().length > 1 ? ` <small style="color:var(--tenue)">${esc(p.persona)}</small>` : ''}${p.tipo === 'bitcoin' && !p.stratoScelto ? ' <small class="arancio">livello?</small>' : ''}</span>
            <span class="${saldo < 0 ? 'negativo' : ''}">${p.tipo === 'fiat' ? euro(saldo) : btc(saldo)}</span></div>
            <small>${p.tipo === 'bitcoin' ? `${st.prezzo ? `≈ ${euroTondo(Math.max(0, saldo) * st.prezzo)} · ` : ''}tocca per livello, nome e trasferimenti` : 'tocca per movimenti, nome e trasferimenti'}</small>
        </button>`).join('');
    return `
        <div class="livello" style="--c:${d.colore}">
            <h2>${d.icona} ${d.nome}<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
            <p class="nota">${esc(d.ruolo)}</p>
            <dl>
                <dt>Uso</dt><dd>${esc(d.uso)}</dd>
                <dt>Sicurezza</dt><dd>${esc(d.sicurezza)}</dd>
                <dt>Esempi</dt><dd>${esc(d.esempi)}</dd>
                <dt>Concetto</dt><dd>${esc(d.concetto)}</dd>
            </dl>
            ${wallet || '<p class="nota vuota">Nessun portafoglio in questo livello.</p>'}
            <button class="bottone secondario" data-az="nuovo-portafoglio" data-val="${k}">+ ${k === 'fiat' ? 'Conto in €' : `Portafoglio ${d.icona}`}</button>
            ${approfondisci(...d.articoli)}
        </div>
    `;
}

function foglioSetup() {
    const st = statoPiramide(), c = SETUP[st.consigliato];
    return `
        <h2>Scegli un profilo<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">Esempi di come organizzare la piramide in situazioni diverse. Toccane uno per vedere come si sposterebbero i tuoi fondi.</p>
        <div class="riga-setup${st.auto ? ' attivo' : ''}">
            <button class="setup-apri" data-az="usa-setup" data-val="auto"><span class="setup-icona">✨</span>
                <span class="setup-testo"><b>Automatico${st.auto ? ' <em class="in-uso">in uso</em>' : ''}</b><span>Segue i tuoi fondi: oggi ${c.icona} ${esc(c.nome)}.</span></span></button>
        </div>
        ${Object.entries(SETUP).map(([k, x]) => `<div class="riga-setup${!st.auto && st.cfg.setup === k ? ' attivo' : ''}">
            <button class="setup-apri" data-az="info-setup" data-val="${k}"><span class="setup-icona">${x.icona}</span>
                <span class="setup-testo"><b>${esc(x.nome)}${st.consigliato === k ? ' <em>somiglia ai tuoi fondi</em>' : ''}${!st.auto && st.cfg.setup === k ? ' <em class="in-uso">in uso</em>' : ''}</b><span>${esc(x.breve)}</span></span></button>
            <button class="info" data-az="info-setup" data-val="${k}" aria-label="Cosa significa ${esc(x.nome)}">!</button>
        </div>`).join('')}
        <button class="bottone secondario" data-az="cfg-piramide">✎ Personalizza a mano</button>
        <p class="nota avviso-finanza">! ${NON_CONSIGLIO}</p>
    `;
}

function foglioInfoSetup(f) {
    const k = f.setup, st = statoPiramide(), x = SETUP[k] || MIO;
    const o = obiettiviPer(st, k);
    const inUso = !st.auto && st.cfg.setup === k;
    return `
        <h2>${x.icona} ${esc(x.nome)}<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">${esc(x.breve)}</p>
        <div class="scheda confronto-scheda">
            ${o ? `${confrontoPiramidi(o, x.nome)}${elencoMosse(o)}` : '<p class="nota">Serve il prezzo BTC per confrontare le piramidi.</p>'}
            <p class="nota piccola">Dove tenderebbero i tuoi fondi con questo profilo, al prezzo di oggi.${k === 'inizio' ? ' Gli euro oltre il cuscinetto li sposta il PAC, un mese alla volta.' : ''}</p>
        </div>
        ${inUso ? '<p class="nota equilibrio">✓ È il profilo in uso.</p>' : SETUP[k] ? `<button class="bottone btc" data-az="usa-setup" data-val="${k}">Usa questo profilo</button>` : ''}
        ${SETUP[k] ? `<div class="campo"><label>Per chi</label><p>${esc(x.per)}</p></div>
        <div class="campo"><label>Come funziona</label><ul class="regole-setup">${x.regole.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>
        <div class="numeri-setup">
            <div><small>🔥 Hot</small><b>${x.hot}%</b></div>
            <div><small>⚡ Lightning</small><b>${x.ln ? `fino a ${euroTondo(x.ln)}` : '—'}</b></div>
            <div><small>€ Euro</small><b>${x.soloFiat ? 'tutto' : `${x.fiatMax ? 'al massimo' : 'almeno'} il cuscinetto`}</b></div>
        </div>` : ''}
        ${approfondisci(...(x.articoli || []), 'profili')}
        <div class="avviso-finanza"><b>!</b><span>${NON_CONSIGLIO} Nessuno ti dice cosa comprare o vendere: l’app mostra solo come starebbero i tuoi fondi con questo schema.</span></div>
        <button class="bottone secondario" data-az="scegli-setup">Tutti i profili</button>
    `;
}

function foglioConto(f) {
    const p = trovaPortafoglio(f.persona, f.nome);
    if (!p) return '<p class="nota">Portafoglio non trovato.</p>';
    const v = f.bozza || (f.bozza = { nome: p.nome });
    const saldo = saldoDi(p);
    return `
        <h2>${STRATI[p.strato].icona} ${esc(p.nome)}<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">${STRATI[p.strato].nome} · ${esc(p.persona)} · saldo <b>${p.tipo === 'fiat' ? euro(saldo) : btc(saldo)}</b></p>
        <div class="affiancati">
            <button class="bottone secondario" data-az="vedi-movimenti">Movimenti</button>
            <button class="bottone${p.tipo === 'bitcoin' ? ' btc' : ''}" data-az="trasferisci" data-val="${esc(`${p.persona}/${p.nome}`)}" data-tipo="${p.tipo}">⇄ Trasferisci</button>
        </div>
        <div class="campo" style="margin-top:1rem"><label>Nome</label><input data-campo="nome" value="${esc(v.nome)}" autocomplete="off"></div>
        <button class="bottone secondario" data-az="rinomina">Salva il nome</button>
        ${p.tipo === 'bitcoin' ? `
        <div class="campo" style="margin-top:1rem"><label>Livello della piramide</label>
            <p class="nota">${p.stratoScelto ? '' : 'Non è ancora stato indicato: per ora è contato come cold. '}Lightning vuol dire che i sats ricevuti lì sono pagamenti, non acquisti.</p></div>
        ${ORDINE_BTC.slice().reverse().map(k => `<button class="voce-menu livello-scelta${p.strato === k && p.stratoScelto ? ' attivo' : ''}" data-az="metti-strato" data-val="${k}">
            <b>${STRATI[k].icona}</b><span>${STRATI[k].nome}<small>${esc(STRATI[k].uso)} · es. ${esc(STRATI[k].esempi)}</small></span></button>`).join('')}` : ''}
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <p class="nota">Si salva in <code>${esc(p.cartella)}/portafoglio.json</code>; la cartella resta quella.</p>
        <button class="bottone pericolo" data-az="elimina-portafoglio" style="margin-top:1rem">🗑 Elimina il portafoglio</button>
    `;
}

function chiaveP(p) {
    return `${p.persona}/${p.nome}`;
}

function bozzaTrasferimento(tipo, da) {
    const lista = portafogliDi(tipo);
    const p = S.portafogli.get(da) || lista.find(x => !S.persona || x.persona === S.persona) || lista[0];
    // Lightning fills up from on-chain and empties into it, so the other side is proposed from the other network.
    const a = p && (lista.find(x => x !== p && x.persona === p.persona && (x.rete === 'LN') !== (p.rete === 'LN')) || lista.find(x => x !== p && x.persona === p.persona) || lista.find(x => x !== p));
    return { tipo, da: p ? chiaveP(p) : '', a: a ? chiaveP(a) : '', quanto: '', commissione: '', data: oggi(), descrizione: '' };
}

function foglioTrasferisci(f) {
    const v = f.bozza, btcSi = v.tipo === 'bitcoin';
    const lista = portafogliDi(v.tipo).sort((x, y) => x.persona.localeCompare(y.persona) || ORDINE_BTC.indexOf(y.strato) - ORDINE_BTC.indexOf(x.strato));
    const tante = new Set(lista.map(p => p.persona)).size > 1;
    const scelta = (campo, escluso) => `<div class="chips a-capo">${lista.filter(p => chiaveP(p) !== escluso).map(p => `<button type="button" class="chip${btcSi ? ' btc' : ''}${v[campo] === chiaveP(p) ? ' attivo' : ''}" data-az="metti" data-campo="${campo}" data-val="${esc(chiaveP(p))}">
        ${STRATI[p.strato].icona} ${esc(p.nome)}${tante ? ` · ${esc(p.persona)}` : ''}</button>`).join('')}</div>`;
    const da = S.portafogli.get(v.da);
    return `
        <h2>Trasferimento<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <div class="interruttore">
            <button type="button" class="e${btcSi ? '' : ' attivo'}" data-az="tipo-trasf" data-val="fiat">€ Euro</button>
            <button type="button" class="u${btcSi ? ' attivo' : ''}" data-az="tipo-trasf" data-val="bitcoin">₿ Bitcoin</button>
        </div>
        ${lista.length < 2 ? `<p class="nota">Servono almeno due portafogli in ${btcSi ? 'bitcoin' : 'euro'}.</p>
            <button class="bottone secondario" data-az="nuovo-portafoglio" data-val="${btcSi ? 'cold' : 'fiat'}">+ Portafoglio</button>` : `
        <div class="campo"><label>Da${da ? ` <span class="facoltativo">saldo ${da.tipo === 'fiat' ? euro(saldoDi(da)) : btc(saldoDi(da))}</span>` : ''}</label>${scelta('da', '')}</div>
        <div class="campo"><label>A <button type="button" class="collegamento" data-az="inverti-trasf">⇅ inverti</button></label>${scelta('a', v.da)}</div>
        <div class="campo importo"><input data-campo="quanto" inputmode="${btcSi ? 'numeric' : 'decimal'}" placeholder="${btcSi ? 'sats che arrivano' : 'euro'}" value="${esc(v.quanto)}" autocomplete="off">${btcSi ? '<span class="unita">sat</span>' : ''}</div>
        ${btcSi ? '<div class="campo"><label>Commissione <span class="facoltativo">sat, escono in più dal primo (swap, fee on-chain)</span></label><input data-campo="commissione" inputmode="numeric" placeholder="0" value="' + esc(v.commissione) + '" autocomplete="off"></div>' : ''}
        <div class="affiancati">
            <div class="campo"><label>Data</label><input type="date" data-campo="data" value="${esc(v.data)}"></div>
            <div class="campo"><label>Descrizione <span class="facoltativo">facoltativa</span></label><input data-campo="descrizione" value="${esc(v.descrizione)}" placeholder="${btcSi ? 'Es. swap' : 'Es. giroconto'}" autocomplete="off"></div>
        </div>
        <p class="nota">${btcSi ? 'Non è un acquisto né una vendita: i sats cambiano solo portafoglio e il prezzo medio non si muove.' : 'Registrato come giroconto: non conta tra le entrate e le spese.'}</p>
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <button class="bottone${btcSi ? ' btc' : ''}" data-az="salva-trasf">Trasferisci</button>`}
    `;
}

function foglioMenu() {
    const sospese = tutti('fiat').filter(daClassificare).length;
    return `
        <h2>Ortix Bilancio</h2>
        <button class="voce-menu" data-az="vai" data-val="bollette"><b>⚡</b><span>Bollette<small>Luce, gas, acqua, rifiuti</small></span></button>
        <button class="voce-menu" data-az="regole"><b>⇄</b><span>Regole delle categorie<small>${regole().length} regole${sospese ? ` · ${sospese} da classificare` : ''}</small></span></button>
        <button class="voce-menu" data-az="importa"><b>⇩</b><span>Importa movimenti<small>BBVA, Phoenix, BlueWallet…</small></span></button>
        ${demo ? '<button class="voce-menu" data-az="esci-demo"><b>🎓</b><span>Esci dalla demo<small>Torna ai tuoi dati</small></span></button>'
            : '<button class="voce-menu" data-az="demo"><b>🎓</b><span>Demo<small>Tre portafogli di esempio per imparare</small></span></button>'}
        <button class="voce-menu" data-az="sync"><b>🔄</b><span>Sincronizzazione e backup<small>Dove sono i dati e con chi sono condivisi</small></span></button>
        ${S.conflitti.length || storiaConflitti().length ? `<button class="voce-menu" data-az="conflitti"><b>⑂</b><span>Conflitti di sincronizzazione<small>${S.conflitti.length ? `${S.conflitti.length} da controllare` : 'Risolti: cosa è stato unito'}</small></span></button>` : ''}
        <a class="voce-menu" href="${ORTIX}" target="_blank" rel="noopener"><b>📖</b><span>Articoli di Ortix<small>Piramide, wallet, Lightning, Syncthing</small></span></a>
        <button class="voce-menu" data-az="tutorial"><b>?</b><span>Tutorial<small>Il giro guidato dell’app</small></span></button>
        <button class="voce-menu" data-az="impostazioni"><b>⚙</b><span>Impostazioni</span></button>
    `;
}

function foglioImpostazioni() {
    return `
        <h2>Impostazioni<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <div class="campo"><label>Chi sei</label>${chips('io', persone(), pref.io)}</div>
        <div class="campo"><label>Unità bitcoin</label>
            <div class="chips">
                <button class="chip btc${pref.unita === 'BTC' ? ' attivo' : ''}" data-az="unita" data-val="BTC">₿ BTC</button>
                <button class="chip btc${pref.unita === 'SAT' ? ' attivo' : ''}" data-az="unita" data-val="SAT">⚡ sat</button>
            </div>
        </div>
        <button class="bottone secondario" data-az="ricarica">Rileggi i file</button>
        <p class="nota" style="margin-top:1rem">${tutti('fiat').length} movimenti in euro e ${tutti('bitcoin').length} in bitcoin, in ${S.portafogli.size} portafogli.</p>
        <button class="bottone secondario" data-az="avanzate">Avanzate ${S.foglio.avanzate ? '▴' : '▾'}</button>
        ${S.foglio.avanzate ? avanzate() : ''}
    `;
}

// Changing folder is for the few who need it: nobody has to pass through here to use the app.
function avanzate() {
    if (demo) return '<p class="nota">Nella demo i dati sono di esempio: esci dalla demo per vedere la tua cartella.</p>';
    const prima = ARCHIVIO.cartellaPrima();
    const scelta = senzaBarra(ARCHIVIO.cartella()) !== senzaBarra(ARCHIVIO.cartellaPredefinita());
    return `<div class="campo" style="margin-top:1rem"><label>Cartella dei dati</label>
            <p class="nota"><code>${esc(ARCHIVIO.cartella())}</code><br>${scelta ? 'Scelta a mano. Quella di tutte le app Ortix è Ortix/Bilancio.' : 'È quella predefinita: l’app la trova da sola.'}</p>
            ${scelta && !anteprimaTrasloco()?.errore ? '<button class="bottone secondario" data-az="trasloco">Passa a Ortix/Bilancio</button>' : ''}
            ${prima && !dentroA(ARCHIVIO.cartella(), prima) ? `<p class="nota">I file di prima sono rimasti in <code>${esc(prima)}</code>: lì l’app non scrive più.</p>
            <button class="bottone secondario" data-az="cartella-prima">Torna a quella cartella</button>` : ''}
            <button class="bottone secondario" data-az="cartella">Scegli un’altra cartella</button>
            <p class="nota">Cambiando cartella i file non si spostano: l’app legge quelli che trova nella nuova.</p>
        </div>`;
}

// ---------- category rules ----------

// Kept next to the data, in dati/regole.json, so every phone and the web app file the same shop the same way.
const REGOLE = 'regole.json';

function regole() {
    try { return JSON.parse(A.leggi(REGOLE) || '{}').regole || []; } catch { return []; }
}

function salvaRegole(lista) {
    const errore = scriviFile(REGOLE, JSON.stringify({ regole: lista }, null, 2) + '\n');
    if (errore) throw new Error(errore);
}

function daClassificare(m) {
    return !m.tipologia || stesso(m.tipologia, 'Da classificare');
}

// The first rule whose text is in the description wins, so a narrower rule goes above a broader one.
function regolaPer(descrizione, lista = regole()) {
    const d = String(descrizione || '').toLowerCase(), n = ` ${parole(d).join(' ')} `;
    return d ? lista.find(x => {
        if (!x.testo) return false;
        const w = parole(x.testo);
        return d.includes(x.testo.toLowerCase()) || (w.length > 0 && n.includes(` ${w.join(' ')} `));
    }) : undefined;
}

// A rule without a category files the movement where that type usually goes.
function categoriaPer(x) {
    return x.categoria || perUso(tutti('fiat').filter(m => m.tipologia === x.tipologia && !stesso(m.categoria, 'Da classificare')).map(m => m.categoria))[0] || '';
}

// cambi: movement -> { tipologia, categoria }; one write per yearly file.
function classifica(cambi) {
    const gruppi = new Map();
    for (const [m, x] of cambi) {
        const p = trovaPortafoglio(m.persona, m.conto);
        if (!p) continue;
        const k = `${p.cartella}|${m.data.slice(0, 4)}`;
        (gruppi.get(k) || gruppi.set(k, { p, anno: m.data.slice(0, 4), per: new Map() }).get(k)).per.set(m.id, x);
    }
    for (const { p, anno, per } of gruppi.values()) cambiaAnno(p, anno, righe => righe.map(m => (per.has(m.id) ? { ...m, ...per.get(m.id) } : m)));
    return cambi.size;
}

function applicaRegole() {
    const lista = regole(), cambi = new Map();
    for (const m of tutti('fiat').filter(daClassificare)) {
        const x = regolaPer(m.descrizione, lista);
        if (x) cambi.set(m, { tipologia: x.tipologia, categoria: categoriaPer(x) });
    }
    return classifica(cambi);
}

function suggerimentiModello() {
    const lista = regole(), perDescr = new Map();
    for (const m of tutti('fiat').filter(daClassificare)) {
        if (regolaPer(m.descrizione, lista)) continue;
        const d = m.descrizione || '';
        const g = perDescr.get(d) || perDescr.set(d, { d, mov: [], x: prevedi(m) }).get(d);
        g.mov.push(m);
    }
    return [...perDescr.values()].filter(g => g.x).sort((a, b) => b.x.p - a.x.p || b.mov.length - a.mov.length);
}

function accettaSuggerimenti(gruppi) {
    const cambi = new Map();
    for (const g of gruppi) for (const m of g.mov) cambi.set(m, { tipologia: g.x.tipologia, categoria: g.x.categoria || categoriaPer(g.x) });
    return classifica(cambi);
}

function foglioRegole(f) {
    const v = f.bozza || (f.bozza = { testo: '', tipologia: '', categoria: '' });
    const lista = regole();
    const fiat = tutti('fiat');
    const tipologie = perUso(fiat.filter(m => !daClassificare(m)).map(m => m.tipologia));
    const categorie = perUso(fiat.map(m => m.categoria).filter(c => c && !stesso(c, 'Da classificare')));
    const sospese = fiat.filter(daClassificare);
    const coperte = sospese.filter(m => regolaPer(m.descrizione, lista)).length;
    const perDescr = new Map();
    for (const m of sospese) {
        const d = m.descrizione || '(senza descrizione)';
        const g = perDescr.get(d) || { d, n: 0, regola: regolaPer(m.descrizione, lista) };
        g.n++; perDescr.set(d, g);
    }
    const elenco = [...perDescr.values()].filter(g => !g.regola).sort((a, b) => b.n - a.n).slice(0, 40);
    const prova = v.testo.trim() ? sospese.filter(m => m.descrizione.toLowerCase().includes(v.testo.trim().toLowerCase())).length : 0;
    return `
        <h2>Regole delle categorie<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">Se la descrizione di un movimento contiene il testo, gli do tipologia e categoria. Valgono per i movimenti da classificare, per gli import e quando scrivi una descrizione nuova.</p>
        <div class="campo"><label>Se la descrizione contiene</label><input data-campo="testo" value="${esc(v.testo)}" placeholder="Es. esselunga" autocomplete="off"></div>
        ${v.testo.trim() ? `<p class="nota" data-prova>${prova} movimenti da classificare la contengono</p>` : '<p class="nota" data-prova>&nbsp;</p>'}
        <div class="affiancati">
            <div class="campo"><label>Tipologia</label><input data-campo="tipologia" list="l-tip" value="${esc(v.tipologia)}" autocomplete="off">${datalist('l-tip', tipologie)}</div>
            <div class="campo"><label>Categoria</label><input data-campo="categoria" list="l-cat" value="${esc(v.categoria)}" autocomplete="off">${datalist('l-cat', categorie)}</div>
        </div>
        ${chips('tipologia', tipologie, v.tipologia)}
        ${f.errore ? `<p class="errore">${esc(f.errore)}</p>` : ''}
        <button class="bottone" data-az="aggiungi-regola">Aggiungi regola</button>
        ${lista.length ? `<div class="sezione"><span>Regole (${lista.length})</span></div>
            ${lista.map((x, i) => `<div class="regola"><span>«${esc(x.testo)}» → <b>${esc(x.tipologia)}</b>${x.categoria ? ` · ${esc(x.categoria)}` : ''}</span>
                <span>${i ? `<button class="icona" data-az="sposta-regola" data-val="${i}" aria-label="Più in alto">↑</button>` : ''}<button class="icona" data-az="togli-regola" data-val="${i}" aria-label="Togli">✕</button></span></div>`).join('')}` : ''}
        ${(() => {
            const sugg = suggerimentiModello(), sicuri = sugg.filter(g => g.x.p >= 0.8);
            return sugg.length ? `<div class="sezione"><span>🤖 Suggeriti dal modello</span></div>
                <p class="nota">Impara dai movimenti che hai già classificato, qui nel telefono. Controlla prima di accettare.</p>
                ${sugg.slice(0, 25).map(g => `<div class="regola"><span>«${esc(g.d || '(senza descrizione)')}»${g.mov.length > 1 ? ` ×${g.mov.length}` : ''} → <b>${esc(g.x.tipologia)}</b>${g.x.categoria ? ` · ${esc(g.x.categoria)}` : ''} <small class="${g.x.p >= 0.8 ? 'positivo' : 'arancio'}">${Math.round(g.x.p * 100)}%</small></span>
                    <span><button class="icona" data-az="accetta-suggerimento" data-val="${esc(g.d)}" aria-label="Accetta">✓</button></span></div>`).join('')}
                ${sicuri.length ? `${(n => `<button class="bottone" data-az="accetta-sicuri">Accetta ${n === 1 ? 'quello' : `i ${n}`} sopra l’80%</button>`)(sicuri.reduce((t, g) => t + g.mov.length, 0))}` : ''}` : '';
        })()}
        ${sospese.length ? `<div class="sezione"><span>Da classificare (${sospese.length})</span></div>
            ${coperte ? `<button class="bottone" data-az="applica-regole">Applica le regole a ${coperte} movimenti</button>` : ''}
            <p class="nota">Tocca una descrizione per farne una regola.</p>
            <div class="chips a-capo">${elenco.map(g => `<button class="chip" data-az="da-descrizione" data-val="${esc(g.d)}">${esc(g.d)}${g.n > 1 ? ` <small>×${g.n}</small>` : ''}</button>`).join('')}</div>` : ''}
    `;
}

// ---------- import (BBVA checked on a real .xlsx export; the wallets are still guesses) ----------

const FONTI = {
    bbva: { nome: 'BBVA', valuta: 'EUR', conto: 'BBVA', nota: 'Export dei movimenti dall\'app o dal sito BBVA: va bene il file Excel così com\'è (anche se finisce in .excel), o un CSV.' },
    phoenix: { nome: 'Phoenix', valuta: 'BTC', rete: 'LN', conto: 'Phoenix', nota: 'Impostazioni → Pagamenti → Esporta in CSV.' },
    blixt: { nome: 'Blixt', valuta: 'BTC', rete: 'LN', conto: 'Blixt', nota: 'Export delle transazioni di Blixt Wallet in CSV.' },
    csv: { nome: 'Altro CSV', valuta: null, conto: '', nota: 'Qualsiasi CSV con una colonna di data e una di importo.' },
};

function trovaColonna(testa, ...prove) {
    for (const re of prove) {
        const i = testa.findIndex(h => re.test(h.trim()));
        if (i >= 0) return i;
    }
    return -1;
}

function dataDa(s) {
    const t = String(s ?? '').trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
    if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (/^\d{9,13}$/.test(t)) return giorno(new Date(Number(t) * (t.length > 11 ? 1 : 1000)));
    // Excel stores a date cell as days since 1899-12-30.
    if (/^\d{5}(\.\d+)?$/.test(t)) return giorno(new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 864e5 + 432e5));
    return null;
}

function righeTesto(testo) {
    const pulito = (testo || '').replace(/^﻿/, '');
    const prima = pulito.split(/\r?\n/).find(l => l.trim()) || '';
    const sep = [';', '\t', ','].sort((a, b) => prima.split(b).length - prima.split(a).length)[0];
    return righeCSV(pulito, sep);
}

async function inflateRaw(dati) {
    const flusso = new Blob([dati]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(flusso).arrayBuffer());
}

async function fileZip(buf) {
    const v = new DataView(buf);
    let fine = buf.byteLength - 22;
    while (fine >= 0 && v.getUint32(fine, true) !== 0x06054b50) fine--;
    if (fine < 0) throw new Error('Il file Excel sembra rovinato');
    const file = new Map();
    let o = v.getUint32(fine + 16, true);
    for (let n = v.getUint16(fine + 10, true); n > 0; n--) {
        const metodo = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true);
        const lNome = v.getUint16(o + 28, true), lExtra = v.getUint16(o + 30, true), lNota = v.getUint16(o + 32, true);
        const locale = v.getUint32(o + 42, true);
        const nome = new TextDecoder().decode(new Uint8Array(buf, o + 46, lNome));
        const inizio = locale + 30 + v.getUint16(locale + 26, true) + v.getUint16(locale + 28, true);
        file.set(nome, { metodo, dati: new Uint8Array(buf, inizio, size) });
        o += 46 + lNome + lExtra + lNota;
    }
    return async nome => {
        const f = file.get(nome);
        if (!f) return null;
        return new TextDecoder().decode(f.metodo === 8 ? await inflateRaw(f.dati) : f.dati);
    };
}

function testoXml(x) {
    return x.replace(/<[^>]+>/g, '').replace(/&(lt|gt|quot|apos|amp|#x?[\da-f]+);/gi, (_, e) =>
        ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e.toLowerCase()] ?? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
}

// Reads the first sheet of an .xlsx into rows of text, like a CSV would give.
async function righeXlsx(buf) {
    const leggi = await fileZip(buf);
    const libro = await leggi('xl/workbook.xml') || '';
    const rels = await leggi('xl/_rels/workbook.xml.rels') || '';
    const id = libro.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
    const dest = id && rels.match(new RegExp(`<Relationship\\b[^>]*Id="${id}"[^>]*Target="([^"]+)"`))?.[1]
        || rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${id}"`))?.[1];
    const foglio = await leggi(dest ? dest.replace(/^\/?(xl\/)?/, 'xl/') : 'xl/worksheets/sheet1.xml');
    if (!foglio) throw new Error('Nel file Excel non trovo un foglio');
    const comuni = [...((await leggi('xl/sharedStrings.xml')) || '').matchAll(/<si>([\s\S]*?)<\/si>/g)]
        .map(m => testoXml(m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')));
    const righe = [];
    for (const [, riga] of foglio.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
        const r = [];
        for (const [, attr, dentro = ''] of riga.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const ref = attr.match(/\br="([A-Z]+)\d+"/)?.[1];
            const tipo = attr.match(/\bt="(\w+)"/)?.[1];
            const v = dentro.match(/<v>([\s\S]*?)<\/v>/)?.[1];
            const val = tipo === 's' ? comuni[Number(v)] ?? '' : tipo === 'inlineStr' ? testoXml(dentro) : v != null ? testoXml(v) : '';
            const i = ref ? [...ref].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : r.length;
            while (r.length < i) r.push('');
            r[i] = val;
        }
        if (r.some(c => c.trim())) righe.push(r);
    }
    return righe;
}

// Finds the header row and the columns by name, so one reader covers the bank and the wallets.
function analizzaImport(dati, valuta) {
    const righe = Array.isArray(dati) ? dati.map(r => r.map(c => String(c ?? ''))) : righeTesto(dati);
    const conData = righe.map((r, i) => [r, i]).filter(([r]) => r.some(h => /^(data|date|fecha|timestamp|time|created)/i.test(h.trim())));
    // Bank exports start with a title block ("Data di generazione del rapporto…"), so prefer the row that also names an amount.
    const iTesta = (conData.find(([r]) => r.some(h => /importo|importe|amount|ammontare|valore|entrat|uscit|sat|btc/i.test(h))) || conData[0] || [, -1])[1];
    if (iTesta < 0) throw new Error('Non trovo una colonna con la data (Data, Date, Fecha, timestamp…)');
    const testa = righe[iTesta];
    const corpo = righe.slice(iTesta + 1).filter(r => r.some(c => c.trim()));
    const col = {
        data: trovaColonna(testa, /^data (operazione|contabile)/i, /^(date|fecha|data)$/i, /^(timestamp|created|time)/i, /data|date|fecha/i),
        descr: trovaColonna(testa, /descri|concepto|causale|memo|description|note|label|message/i),
        verso: trovaColonna(testa, /^(type|tipo|direction|verso)$/i),
        fiat: trovaColonna(testa, /amount_?fiat|fiat|eur(o)?$/i),
    };
    const msat = trovaColonna(testa, /msat/i);
    const sat = trovaColonna(testa, /(^|_|\s)sats?($|_|\s)|satoshi|amount_?sat/i);
    const btcCol = trovaColonna(testa, /btc|bitcoin/i);
    const importo = trovaColonna(testa, /^importo|^importe|^amount$|^ammontare|^valore/i, /importo|importe|amount/i);
    const entrate = trovaColonna(testa, /entrat|avere|accredit|credit/i);
    const usciteC = trovaColonna(testa, /uscit|dare|addebit|debit/i);
    let quanto;
    if (valuta === 'BTC') {
        if (msat >= 0) quanto = r => numero(r[msat]) / 1e11;
        else if (sat >= 0) quanto = r => numero(r[sat]) / 1e8;
        else if (btcCol >= 0) quanto = r => numero(r[btcCol]);
        else if (importo >= 0) quanto = r => numero(r[importo]) / 1e8;
    } else if (importo >= 0) quanto = r => numero(r[importo]);
    else if (entrate >= 0 && usciteC >= 0) quanto = r => (numero(r[entrate]) || 0) - Math.abs(numero(r[usciteC]) || 0);
    if (!quanto) throw new Error(`Non trovo la colonna dell'importo${valuta === 'BTC' ? ' in sat o msat' : ''}`);

    const lette = corpo.map(r => ({ data: dataDa(r[col.data]), q: quanto(r), descr: col.descr >= 0 ? (r[col.descr] ?? '').replace(/\s+/g, ' ').trim() : '', verso: col.verso >= 0 ? r[col.verso] : '', fiat: col.fiat >= 0 ? numero(r[col.fiat]) : NaN }));
    const buone = lette.filter(x => x.data && Number.isFinite(x.q) && x.q !== 0);
    // Wallets often write every amount as positive and say the direction in its own column.
    if (buone.every(x => x.q > 0) && col.verso >= 0) {
        for (const x of buone) if (/out|sent|send|pay|uscit|spes/i.test(x.verso)) x.q = -x.q;
    }
    const usate = [['data', col.data], ['importo', [msat, sat, btcCol, importo, entrate].find(i => i >= 0)], ['descrizione', col.descr], ['verso', col.verso], ['euro', valuta === 'BTC' ? col.fiat : -1]]
        .filter(([, i]) => i >= 0).map(([k, i]) => `${k} ← "${testa[i]}"`);
    return { righe: buone, scartate: lette.length - buone.length, usate };
}

const IMPORT_GIORNI = 4;
const giorniTra = (a, b) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 864e5;

// Upsert: each row of the file is matched to one already in the wallet with the same amount, on the same day
// first and then within a few days, because the bank moves a card payment from the day it was made to the
// day it was booked and renames it once settled. Matching on the description too made those into doubles.
function abbinaImport(nuovi, esistenti) {
    const valore = m => (m.tipo === 'fiat' ? m.importo.toFixed(2) : m.bitcoin.toFixed(8));
    // Between doubles on the same day the one already filed is kept, then the one with the bank's own words.
    const peso = (x, n) => (x.tipologia && !daClassificare(x) ? 2 : 0) + (stesso(x.descrizione, n.descrizione) ? 1 : 0);
    const liberi = new Set(esistenti), coppie = new Map();
    for (const passo of [0, IMPORT_GIORNI]) {
        for (const n of nuovi) {
            if (coppie.has(n)) continue;
            const e = [...liberi].filter(x => valore(x) === valore(n) && giorniTra(x.data, n.data) <= passo)
                .sort((a, b) => giorniTra(a.data, n.data) - giorniTra(b.data, n.data) || peso(b, n) - peso(a, n))[0];
            if (e) { liberi.delete(e); coppie.set(n, e); }
        }
    }
    return coppie;
}

// What is already there wins, except the date, where the bank is right: a description typed by hand and a
// category already chosen stay.
function unisciImport(vecchio, n) {
    const classificato = vecchio.tipologia && !daClassificare(vecchio);
    return { ...vecchio, data: n.data, descrizione: vecchio.descrizione || n.descrizione,
        tipologia: classificato ? vecchio.tipologia : n.tipologia || vecchio.tipologia,
        categoria: classificato ? vecchio.categoria : n.categoria || vecchio.categoria,
        euro: vecchio.euro || n.euro, prezzo: vecchio.prezzo ?? n.prezzo };
}

function movimentiDaImport(f) {
    const fonte = FONTI[f.fonte];
    const p = trovaPortafoglio(f.persona, f.conto);
    const valuta = p ? p.valuta : fonte.valuta || 'EUR';
    const tipo = VALUTA[valuta];
    const a = analizzaImport(f.testo, valuta);
    const storia = tutti('fiat');
    const lista = regole();
    const nuovi = a.righe.map(x => {
        if (tipo === 'fiat') {
            // A description seen before brings back how it was filed.
            const prec = regolaPer(x.descr, lista) || (x.descr && storia.filter(s => s.descrizione.toLowerCase() === x.descr.toLowerCase()).sort((s, t) => t.data.localeCompare(s.data))[0]);
            return { tipo, id: nuovoId(), data: x.data, persona: f.persona.trim(), conto: f.conto.trim(), importo: Math.round(x.q * 100) / 100,
                tipologia: prec?.tipologia || '', categoria: prec ? prec.categoria || categoriaPer(prec) : '', descrizione: x.descr, euro: 0, bitcoin: 0, prezzo: null };
        }
        const eur = Number.isFinite(x.fiat) ? Math.sign(x.q) * Math.abs(x.fiat) : 0;
        return { tipo, id: nuovoId(), data: x.data, persona: f.persona.trim(), conto: f.conto.trim(), importo: 0, tipologia: '', categoria: '',
            descrizione: x.descr, euro: eur, bitcoin: x.q, prezzo: eur && x.q ? Math.abs(eur / x.q) : null };
    });
    const esistenti = tutti(tipo).filter(m => stesso(m.conto, f.conto) && stesso(m.persona, f.persona));
    const coppie = abbinaImport(nuovi, esistenti);
    const daAggiungere = nuovi.filter(m => !coppie.has(m));
    const daAggiornare = [...coppie].map(([n, vecchio]) => ({ vecchio, nuovo: unisciImport(vecchio, n) }))
        .filter(({ vecchio, nuovo }) => ['data', 'descrizione', 'tipologia', 'categoria', 'euro'].some(k => vecchio[k] !== nuovo[k]));
    // Rows of the same wallet inside the file's dates that the file does not have: doubles of earlier imports,
    // or movements typed by hand that never reached the bank. They are the difference in the balance.
    const date = nuovi.map(m => m.data).sort();
    const abbinati = new Set(coppie.values());
    const soloApp = date.length ? esistenti.filter(m => !abbinati.has(m) && m.data >= date[0] && m.data <= date.at(-1)).sort((x, y) => x.data.localeCompare(y.data)) : [];
    return { tipo, valuta, analisi: a, daAggiungere, daAggiornare, soloApp, gia: coppie.size };
}

function foglioImporta(f) {
    const fonte = FONTI[f.fonte];
    let anteprima = '';
    let esito = null;
    if (f.testo != null && f.conto.trim() && f.persona.trim()) {
        try {
            esito = movimentiDaImport(f);
            const r = esito.daAggiungere, fmt = x => (esito.tipo === 'fiat' ? euro(x) : btc(x)), q = m => (esito.tipo === 'fiat' ? m.importo : m.bitcoin);
            const date = r.map(m => m.data).sort();
            const tot = r.reduce((s, m) => s + q(m), 0), totSolo = esito.soloApp.reduce((s, m) => s + q(m), 0);
            const gg = d => new Date(`${d}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
            anteprima = `<div class="scheda" style="margin-bottom:0.75rem">
                <small>${esc(f.nomeFile || 'File')}</small>
                <strong>${r.length} nuovi · ${esito.daAggiornare.length} da aggiornare</strong>
                <p class="nota" style="margin:0.3rem 0 0">${date.length ? `nuovi dal ${new Date(`${date[0]}T12:00:00`).toLocaleDateString('it-IT')} al ${new Date(`${date.at(-1)}T12:00:00`).toLocaleDateString('it-IT')}, totale ${fmt(tot)}<br>` : ''}${esito.gia ? `${esito.gia} già presenti (stesso importo, data entro ${IMPORT_GIORNI} giorni): ${esito.daAggiornare.length ? `${esito.daAggiornare.length} prendono la data della banca, categoria e descrizione restano` : 'nulla da cambiare'}<br>` : ''}${esito.analisi.scartate ? `${esito.analisi.scartate} righe illeggibili, ` : ''}colonne: ${esc(esito.analisi.usate.join(', '))}</p>
            </div>
            ${esito.soloApp.length ? `<div class="scheda" style="margin-bottom:0.75rem">
                <small>Nell'app ma non nel file, nello stesso periodo</small>
                <strong>${esito.soloApp.length} ${esito.soloApp.length === 1 ? 'movimento' : 'movimenti'} · ${fmt(totSolo)}</strong>
                <p class="nota" style="margin:0.3rem 0 0">Sono la differenza col saldo della banca: doppioni di import vecchi o movimenti scritti a mano.</p>
                <ul class="mosse">${esito.soloApp.slice(0, 15).map(m => `<li>${gg(m.data)} · <b>${fmt(q(m))}</b> ${esc(m.descrizione || m.tipologia)}</li>`).join('')}${esito.soloApp.length > 15 ? `<li>… e altri ${esito.soloApp.length - 15}</li>` : ''}</ul>
                <button type="button" class="chip${f.togli ? ' attivo' : ''}" data-az="import-togli">${f.togli ? '✓ ' : ''}Eliminali con l'import</button>
            </div>` : ''}`;
        } catch (e) {
            anteprima = `<p class="errore">${esc(e.message)}</p>`;
        }
    }
    const esistente = trovaPortafoglio(f.persona, f.conto);
    const valutaConto = esistente ? esistente.valuta : fonte.valuta || 'EUR';
    const conti = [...new Set([fonte.conto, ...nomiPortafogli(VALUTA[valutaConto], f.persona)].filter(Boolean))];
    return `
        <h2>Importa movimenti<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">Si può reimportare lo stesso export: i movimenti già presenti si aggiornano, solo i mancanti si aggiungono. Controlla l'anteprima prima di confermare.</p>
        <div class="campo"><label>Da dove</label>
            <div class="chips">${Object.entries(FONTI).map(([k, x]) => `<button class="chip${x.valuta === 'BTC' ? ' btc' : ''}${f.fonte === k ? ' attivo' : ''}" data-az="fonte" data-val="${k}">${esc(x.nome)}</button>`).join('')}</div>
            <p class="nota">${esc(fonte.nota)}</p>
        </div>
        <div class="campo"><label>Di chi</label>${chips('persona', persone(), f.persona)}</div>
        <div class="campo"><label>Nel portafoglio</label>
            <input data-campo="conto" list="l-conto" value="${esc(f.conto)}" autocomplete="off">${lista('l-conto', conti)}${chips('conto', conti, f.conto, valutaConto === 'BTC')}
            ${f.conto.trim() && !esistente ? `<p class="nota">${esc(f.persona)} non ha ancora questo portafoglio: lo creo in ${valutaConto === 'BTC' ? 'bitcoin' : 'euro'}.</p>` : ''}
        </div>
        <div class="campo"><label>File</label><input type="file" accept=".csv,.xlsx,.excel,text/csv,text/plain,text/comma-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-file="import"></div>
        ${anteprima}
        ${(() => {
            const n = esito ? esito.daAggiungere.length + esito.daAggiornare.length + (f.togli ? esito.soloApp.length : 0) : 0;
            return `<button class="bottone${valutaConto === 'BTC' ? ' btc' : ''}" data-az="conferma-import" ${n ? '' : 'disabled'}>${n ? `Importa · ${esito.daAggiungere.length} nuovi, ${esito.daAggiornare.length} aggiornati${f.togli && esito.soloApp.length ? `, ${esito.soloApp.length} eliminati` : ''}` : esito ? 'Già tutto allineato' : 'Importa'}</button>`;
        })()}
    `;
}

function confermaImport() {
    const f = S.foglio;
    const fonte = FONTI[f.fonte];
    if (!trovaPortafoglio(f.persona, f.conto)) creaPortafoglio(f.persona, f.conto, fonte.valuta || 'EUR', fonte.rete);
    const { daAggiungere, daAggiornare, soloApp } = movimentiDaImport(f);
    const p = trovaPortafoglio(f.persona, f.conto);
    const via = new Set([...daAggiornare.map(x => x.vecchio.id), ...(f.togli ? soloApp.map(m => m.id) : [])]);
    const scritti = [...daAggiungere, ...daAggiornare.map(x => x.nuovo)].map(m => ({ ...m, conto: p.nome, persona: p.persona }));
    // A date moved across New Year takes the row out of one yearly file and into the other.
    const anni = new Set([...scritti.map(m => m.data.slice(0, 4)), ...daAggiornare.map(x => x.vecchio.data.slice(0, 4)), ...(f.togli ? soloApp.map(m => m.data.slice(0, 4)) : [])]);
    for (const anno of anni) cambiaAnno(p, anno, r => [...r.filter(x => !via.has(x.id)), ...scritti.filter(m => m.data.startsWith(anno))]);
    chiudiFoglio();
    S.conto = p.nome;
    S.persona = p.persona;
    S.tab = p.tipo === 'fiat' ? 'movimenti' : 'bitcoin';
    avvisa(`${p.nome}: ${daAggiungere.length} nuovi, ${daAggiornare.length} aggiornati${f.togli && soloApp.length ? `, ${soloApp.length} eliminati` : ''}`);
}

// Keeps what has been typed when the sheet is drawn again (a chip tapped, the direction switched).
function leggiBozza() {
    const f = S.foglio;
    if (!f) return;
    const dest = f.tipo === 'importa' ? f : f.bozza;
    if (!dest) return;
    document.querySelectorAll('#foglio input[data-campo]').forEach(i => { dest[i.dataset.campo] = i.value; });
}

function salvaFoglio() {
    leggiBozza();
    const f = S.foglio;
    const v = f.bozza;
    const vecchio = f.mov;
    try {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v.data)) throw new Error('Data non valida');
        if (!v.persona.trim()) throw new Error('Manca la persona');
        if (!v.conto.trim()) throw new Error('Manca il portafoglio');
        let m;
        if (f.tipo === 'fiat') {
            const n = numero(v.importo);
            if (!n) throw new Error("Scrivi l'importo: negativo se è una spesa");
            m = {
                tipo: 'fiat', id: vecchio?.id || nuovoId(), data: v.data, persona: v.persona.trim(), conto: v.conto.trim(),
                importo: n, tipologia: v.tipologia.trim(), categoria: v.categoria.trim(),
                descrizione: v.descrizione.trim(), euro: 0, bitcoin: 0, prezzo: null,
            };
        } else {
            const conSegnoQ = satsDa(v.quanti) / 1e8;
            if (!conSegnoQ) throw new Error('Scrivi quanti sats: negativi se escono');
            const s = conSegnoQ < 0 ? -1 : 1, q = Math.abs(conSegnoQ);
            // Euro are worked out at the price of that day and saved, unless typed in by hand.
            let e = Math.abs(numero(v.euro)) || 0;
            if (!e && !String(v.euro).trim()) { const p = prezzoNoto(v.data); e = p ? Math.round(q * p * 100) / 100 : 0; }
            m = {
                tipo: 'bitcoin', id: vecchio?.id || nuovoId(), data: v.data, persona: v.persona.trim(), conto: v.conto.trim(),
                importo: 0, tipologia: '', categoria: '', descrizione: v.descrizione.trim(),
                euro: s * e, bitcoin: s * q, prezzo: e > 0 ? e / q : null,
            };
        }
        salvaMovimento(m, vecchio);
        if (m.tipo === 'fiat' && !vecchio) S.mese = m.data.slice(0, 7);
        chiudiFoglio();
        disegna();
        avvisa(vecchio ? 'Modifica salvata' : 'Movimento salvato');
    } catch (e) {
        f.errore = e.message;
        disegnaFoglio();
    }
}

// ---------- events ----------

const azioni = {
    ...azioniSpesa,
    tab: v => { S.tab = v; window.scrollTo(0, 0); },
    mese: v => { S.mese = spostaMese(S.mese, Number(v)); S.calGiorno = ''; },
    'vista-mov': v => { S.vistaMov = v; },
    'cal-colore': v => { S.calColore = v; },
    'mostra-zero': () => { S.mostraZero = !S.mostraZero; },
    'cal-scala': v => { S.calScala = v; S.calSettimana = ''; },
    'cal-settimana': v => { S.calSettimana = spostaGiorni(lunediDi(S.calSettimana || oggiNelMese()), Number(v) * 7); S.mese = S.calSettimana.slice(0, 7); },
    'btc-periodo': v => { S.btcPeriodo = v; S.btcScelto = ''; },
    'btc-scegli': v => { S.btcScelto = S.btcScelto === v ? '' : v; },
    'cal-giorno': v => { S.calGiorno = v; },
    anno: v => { S.anno += Number(v); },
    'scegli-mese': v => { S.mese = v; S.vistaCat = 'mese'; },
    'vista-cat': v => { S.vistaCat = v; },
    cat: v => { S.catAperta = S.catAperta === v ? '' : v; },
    persona: v => { S.persona = v; },
    vista: v => { pref.vista = v; S.persona = v; S.conto = ''; },
    consigli: () => { S.consigliAperti = !S.consigliAperti; },
    'tutti-ricorrenti': () => { S.tuttiRicorrenti = !S.tuttiRicorrenti; },
    ricorrente: v => { apriFoglio({ tipo: 'ricorrente', k: v }); return false; },
    'salva-ricorrente': () => {
        leggiBozza();
        const f = S.foglio, b = f.bozza, g = ricorrenti().find(x => x.k === f.k);
        if (!g) return false;
        try {
            const nome = b.nome.trim(), tipologia = b.tipologia.trim(), categoria = b.categoria.trim() || (tipologia ? categoriaPer({ tipologia }) : '');
            cambiaMappaRicorrenti(g.k, x => { if (nome && nome !== g.k.replace(/\b[a-z]/g, c => c.toUpperCase())) x.nome = nome; else delete x.nome; return x; });
            if (tipologia) {
                salvaRegole([{ testo: g.k, tipologia, categoria }, ...regole().filter(x => !stesso(x.testo, g.k))]);
                classifica(new Map(g.mov.map(m => [m, { tipologia, categoria }])));
            }
        } catch (e) { f.errore = e.message; disegnaFoglio(); return false; }
        chiudiFoglio();
        avvisa(`${b.nome.trim() || g.nome} salvato`);
        return true;
    },
    'unisci-ricorrente': v => {
        const f = S.foglio;
        try { cambiaMappaRicorrenti(v, x => ({ ...x, verso: f.k })); } catch (e) { avvisa(e.message); return false; }
        f.bozza = null; disegnaFoglio(); return true;
    },
    'separa-ricorrente': v => {
        try { cambiaMappaRicorrenti(v, x => { delete x.verso; return x; }); } catch (e) { avvisa(e.message); return false; }
        disegnaFoglio(); return true;
    },
    'non-ricorrente': () => {
        const f = S.foglio;
        try { cambiaMappaRicorrenti(f.k, x => ({ ...x, no: true })); } catch (e) { avvisa(e.message); return false; }
        chiudiFoglio(); avvisa('Tolto dai ricorrenti'); return true;
    },
    'accetta-suggerimento': v => {
        const g = suggerimentiModello().find(x => x.d === v);
        if (g) avvisa(`${accettaSuggerimenti([g])} movimenti classificati`);
        disegnaFoglio(); return true;
    },
    'accetta-sicuri': () => {
        avvisa(`${accettaSuggerimenti(suggerimentiModello().filter(g => g.x.p >= 0.8))} movimenti classificati`);
        disegnaFoglio(); return true;
    },
    gruppo: v => { if (!S.aperti.delete(v)) S.aperti.add(v); },
    'elimina-portafoglio': () => {
        const f = S.foglio, p = trovaPortafoglio(f.persona, f.nome);
        if (!p) return false;
        const n = tutti(p.tipo).filter(m => m.persona === p.persona && m.conto === p.nome).length, saldo = saldoDi(p);
        const avviso = `Eliminare ${p.nome} di ${p.persona}?${n ? `\n\nContiene ${n} movimenti, saldo ${p.tipo === 'fiat' ? euro(saldo) : btc(saldo)}: spariscono dai conti.` : ''}\n\nLa cartella finisce in .cestino nella cartella dei dati, da dove si può recuperare.`;
        if (!confirm(avviso)) return false;
        try { eliminaPortafoglio(p); } catch (e) { f.errore = e.message; disegnaFoglio(); return false; }
        chiudiFoglio();
        avvisa(`${p.nome} eliminato`);
        return true;
    },
    conto: v => { S.conto = v; },
    'bol-periodo': v => { S.bolPeriodo = v; S.bolScelto = ''; },
    'bol-tipo': v => { S.bolTipo = v; window.scrollTo(0, 0); },
    'bol-scegli': v => { S.bolScelto = v; },
    'apri-conto': (v, el) => {
        const p = trovaPortafoglio(el.dataset.persona, v);
        chiudiFoglio();
        S.conto = v;
        S.persona = el.dataset.persona;
        S.tab = p?.tipo === 'bitcoin' ? 'bitcoin' : 'movimenti';
        window.scrollTo(0, 0);
    },
    prezzo: () => { aggiornaPrezzo(); avvisa('Aggiorno il prezzo…'); return false; },
    nuovo: () => { if (S.tab === 'spesa') { window.scrollTo(0, 0); document.querySelector('[data-campo=spesa]')?.focus(); return false; } apriFoglio({ tipo: S.tab === 'bitcoin' ? 'bitcoin' : S.tab === 'movimenti' ? 'fiat' : 'aggiungi' }); return false; },
    'nuovo-tipo': v => { chiudiFoglio(); apriFoglio({ tipo: v }); return false; },
    vai: v => { chiudiFoglio(); S.tab = v; window.scrollTo(0, 0); },
    apri: (v, el) => { apriFoglio({ tipo: el.dataset.tipo, mov: trova(el.dataset.tipo, el.dataset.id) }); return false; },
    impostazioni: () => { apriFoglio({ tipo: 'impostazioni' }); return false; },
    menu: () => { apriFoglio({ tipo: 'menu' }); return false; },
    'nuovo-portafoglio': v => {
        apriFoglio({ tipo: 'portafoglio', bozza: v ? { nome: '', valuta: v === 'fiat' ? 'EUR' : 'BTC', strato: v === 'fiat' ? 'cold' : v, persona: S.persona || pref.io } : null });
        return false;
    },
    strato: v => { S.strato = v; apriFoglio({ tipo: 'piano' }); return false; },
    'cfg-piramide': () => {
        const c = statoPiramide().cfg;
        apriFoglio({ tipo: 'piramide', bozza: { hot: c.hot, ln: c.ln, cuscinetto: c.cuscinetto || '', fiatMax: c.fiatMax } });
        return false;
    },
    'scegli-setup': () => { apriFoglio({ tipo: 'setup' }); return false; },
    'info-setup': v => { apriFoglio({ tipo: 'infosetup', setup: v }); return false; },
    'usa-setup': v => {
        try { usaSetup(v); } catch (e) { avvisa(e.message); return false; }
        chiudiFoglio();
        avvisa(v === 'auto' ? 'Profilo automatico' : `Profilo: ${SETUP[v].nome}`);
        return true;
    },
    sync: () => { apriFoglio({ tipo: 'sync' }); return false; },
    tutorial: () => { avviaTour(); return false; },
    demo: () => { entraDemo(); apriFoglio({ tipo: 'demo' }); },
    'demo-persona': v => { entraDemo(v); chiudiFoglio(); window.scrollTo(0, 0); },
    'esci-demo': () => { esciDemo(); chiudiFoglio(); avvisa('Demo chiusa'); },
    'tour-avanti': () => { avantiTour(); return false; },
    'tour-salta': () => { chiudiTour(); return false; },
    'fiat-max': v => { leggiBozza(); S.foglio.bozza.fiatMax = !!v; disegnaFoglio(); return false; },
    'salva-piramide': () => {
        leggiBozza();
        const f = S.foglio, b = f.bozza;
        const hot = Number(String(b.hot).replace(',', '.')), ln = Number(String(b.ln).replace(',', '.'));
        if (!Number.isFinite(hot) || hot < 0 || hot > HOT_MAX) { f.errore = `L’hot wallet va da 0 a ${HOT_MAX}%`; disegnaFoglio(); return false; }
        if (!Number.isFinite(ln) || ln < 0 || ln > LN_MAX) { f.errore = `Lightning va da 0 a ${LN_MAX} €`; disegnaFoglio(); return false; }
        const cuscinetto = String(b.cuscinetto).trim() ? numero(b.cuscinetto) : 0;
        if (!Number.isFinite(cuscinetto) || cuscinetto < 0) { f.errore = 'Il cuscinetto è un importo in euro'; disegnaFoglio(); return false; }
        const ora = statoPiramide().cfg;
        // Only the cushion touched: the profile in use (or the automatic one) stays.
        const aMano = hot !== ora.hot || ln !== ora.ln || !!b.fiatMax !== !!ora.fiatMax;
        try {
            if (aMano) salvaConfigPiramide({ setup: 'mio', hot, ln, fiatMax: !!b.fiatMax });
            salvaCuscinetto(Math.round(cuscinetto));
        } catch (e) { f.errore = e.message; disegnaFoglio(); return false; }
        chiudiFoglio();
        avvisa(aMano ? 'Piramide personalizzata' : 'Cuscinetto salvato');
        return true;
    },
    'gestisci-conto': (v, el) => { apriFoglio({ tipo: 'conto', persona: el.dataset.persona, nome: v }); return false; },
    rinomina: () => {
        leggiBozza();
        const f = S.foglio, p = trovaPortafoglio(f.persona, f.nome);
        try {
            const nuovo = rinominaPortafoglio(p, f.bozza.nome);
            f.nome = nuovo.nome; f.errore = '';
            avvisa(`Rinominato in ${nuovo.nome}`);
        } catch (e) { f.errore = e.message; }
        disegna(); disegnaFoglio();
        return false;
    },
    trasferisci: (v, el) => {
        const tipo = el.dataset.tipo || S.portafogli.get(v)?.tipo || (S.tab === 'bitcoin' ? 'bitcoin' : 'fiat');
        apriFoglio({ tipo: 'trasferisci', bozza: bozzaTrasferimento(tipo, v) });
        return false;
    },
    'tipo-trasf': v => { leggiBozza(); const b = S.foglio.bozza; S.foglio.bozza = { ...bozzaTrasferimento(v), data: b.data, descrizione: b.descrizione }; S.foglio.errore = ''; disegnaFoglio(); return false; },
    'inverti-trasf': () => { leggiBozza(); const b = S.foglio.bozza; [b.da, b.a] = [b.a, b.da]; disegnaFoglio(); return false; },
    'salva-trasf': () => {
        leggiBozza();
        const f = S.foglio;
        try {
            const { da, a } = salvaTrasferimento(f.bozza);
            chiudiFoglio();
            avvisa(`Trasferito da ${da.nome} a ${a.nome}`);
            return true;
        } catch (e) { f.errore = e.message; disegnaFoglio(); return false; }
    },
    'metti-strato': v => {
        const f = S.foglio, p = trovaPortafoglio(f.persona, f.nome);
        try { cambiaStrato(p, v); } catch (e) { avvisa(e.message); return false; }
        chiudiFoglio();
        S.strato = v;
        avvisa(`${p.nome} → ${STRATI[v].nome}`);
        return true;
    },
    'vedi-movimenti': () => {
        const f = S.foglio, p = trovaPortafoglio(f.persona, f.nome);
        S.conto = f.nome; S.persona = f.persona; S.tab = p?.tipo === 'fiat' ? 'movimenti' : 'bitcoin';
        chiudiFoglio();
        window.scrollTo(0, 0);
        return true;
    },
    importa: () => { apriFoglio({ tipo: 'importa', fonte: 'bbva', persona: S.persona || pref.io, conto: 'BBVA', testo: null }); return false; },
    chiudi: () => { chiudiFoglio(); return false; },
    verso: v => {
        leggiBozza();
        const b = S.foglio.bozza;
        b.uscita = v === 'u';
        if (S.foglio.tipo === 'fiat') b.importo = conSegno(b.importo, b.uscita);
        else b.quanti = conSegno(b.quanti, b.uscita);
        disegnaFoglio();
        return false;
    },
    valuta: v => { leggiBozza(); S.foglio.bozza.valuta = v; disegnaFoglio(); return false; },
    'strato-nuovo': v => { leggiBozza(); S.foglio.bozza.strato = v; disegnaFoglio(); return false; },
    'crea-portafoglio': () => {
        leggiBozza();
        const b = S.foglio.bozza;
        try {
            const p = creaPortafoglio(b.persona, b.nome, b.valuta, b.strato);
            chiudiFoglio();
            avvisa(`Portafoglio ${p.cartella} creato`);
            return true;
        } catch (e) {
            S.foglio.errore = e.message;
            disegnaFoglio();
            return false;
        }
    },
    fonte: v => {
        leggiBozza();
        const f = S.foglio;
        f.fonte = v;
        if (FONTI[v].conto) f.conto = trovaPortafoglio(f.persona, FONTI[v].conto)?.nome || FONTI[v].conto;
        disegnaFoglio();
        return false;
    },
    'import-togli': () => { leggiBozza(); S.foglio.togli = !S.foglio.togli; disegnaFoglio(); return false; },
    'conferma-import': () => {
        try { confermaImport(); return true; } catch (e) { avvisa(e.message); return false; }
    },
    metti: (v, el) => {
        const campo = el.dataset.campo;
        if (campo === 'io') { pref.io = v; disegnaFoglio(); return true; }
        leggiBozza();
        // Picking as source the portfolio that was the destination swaps the two.
        if (S.foglio.tipo === 'trasferisci' && campo === 'da' && S.foglio.bozza.a === v) S.foglio.bozza.a = S.foglio.bozza.da;
        if (S.foglio.tipo === 'importa') S.foglio[campo] = v;
        else S.foglio.bozza[campo] = v;
        if (campo === 'tipologia') S.foglio.bozza.daRegola = false;
        if (campo === 'tipologia') suggerisciCategoria();
        disegnaFoglio();
        return false;
    },
    salva: () => { salvaFoglio(); return false; },
    regole: (v, el) => {
        leggiBozza();
        const b = S.foglio?.tipo === 'fiat' ? S.foglio.bozza : null;
        apriFoglio({ tipo: 'regole', bozza: b ? { testo: (b.descrizione || '').trim().toLowerCase(), tipologia: daClassificare(b) ? '' : b.tipologia, categoria: stesso(b.categoria, 'Da classificare') ? '' : b.categoria } : null });
        return false;
    },
    'aggiungi-regola': () => {
        leggiBozza();
        const f = S.foglio, b = f.bozza;
        const testo = b.testo.trim(), tipologia = b.tipologia.trim(), categoria = b.categoria.trim() || categoriaPer({ tipologia });
        if (testo.length < 3) { f.errore = 'Scrivi almeno 3 lettere da cercare nella descrizione'; disegnaFoglio(); return false; }
        if (!tipologia) { f.errore = 'Scegli la tipologia'; disegnaFoglio(); return false; }
        const lista = regole().filter(x => !stesso(x.testo, testo));
        try { salvaRegole([{ testo, tipologia, categoria }, ...lista]); } catch (e) { f.errore = e.message; disegnaFoglio(); return false; }
        const n = applicaRegole();
        f.bozza = { testo: '', tipologia: '', categoria: '' }; f.errore = '';
        disegna(); disegnaFoglio();
        avvisa(n ? `Regola salvata: ${n} movimenti classificati` : 'Regola salvata');
        return false;
    },
    'togli-regola': v => { const l = regole(); l.splice(Number(v), 1); salvaRegole(l); disegnaFoglio(); return false; },
    'sposta-regola': v => { const l = regole(), i = Number(v); [l[i - 1], l[i]] = [l[i], l[i - 1]]; salvaRegole(l); disegnaFoglio(); return false; },
    'applica-regole': () => { const n = applicaRegole(); disegna(); disegnaFoglio(); avvisa(`${n} movimenti classificati`); return false; },
    'da-descrizione': v => { leggiBozza(); S.foglio.bozza.testo = v.toLowerCase(); disegnaFoglio(); document.querySelector('#foglio [data-campo=testo]')?.focus(); return false; },
    elimina: () => {
        const m = S.foglio.mov;
        if (!confirm('Eliminare questo movimento?')) return false;
        try {
            eliminaMovimento(m);
            chiudiFoglio();
            avvisa('Movimento eliminato');
        } catch (e) {
            avvisa(e.message);
        }
        return true;
    },
    unita: v => { pref.unita = v; disegnaFoglio(); },
    conflitti: () => { apriFoglio({ tipo: 'conflitti', scelte: {} }); return false; },
    'conflitti-visti': () => { S.esitoConflitti = null; },
    'conflitto-scegli': (v, el) => { S.foglio.scelte[S.foglio.mostrati[el.dataset.n].id] = v; disegnaFoglio(); return false; },
    'conflitto-applica': () => {
        const f = S.foglio;
        // Only what was on screen is decided: a doubt that turned up meanwhile is asked, not assumed.
        const n = risolviConflitti(Object.fromEntries(f.mostrati.map(d => [d.id, f.scelte[d.id] || d.suggerita])));
        avvisa(S.conflitti.length ? 'Resta qualcosa da controllare' : `Fatto: ${n === 1 ? 'una copia eliminata' : `${n} copie eliminate`}`);
        if (S.conflitti.length) disegnaFoglio(); else { S.esitoConflitti = null; chiudiFoglio(); }
    },
    ricarica: () => { S.file = {}; caricaEUnisci(); aggiornaPrezzo(); if (S.foglio?.tipo === 'menu') chiudiFoglio(); else disegnaFoglio(); avvisa('File riletti'); },
    permesso: () => { A.chiediPermesso(); return false; },
    cartella: () => { A.scegliCartella(); return false; },
    avanzate: () => { S.foglio.avanzate = !S.foglio.avanzate; disegnaFoglio(); return false; },
    'cartella-prima': () => { window.cartellaScelta(ARCHIVIO.cartellaPrima()); return false; },
    'centro-apri': v => {
        if (!ARCHIVIO.centroApri(v)) avvisa('Non riesco ad aprire Ortix: aprilo dalla sua icona.');
        return false;
    },
    trasloco: () => { apriFoglio({ tipo: 'trasloco', anteprima: anteprimaTrasloco() || { errore: 'Non riesco a leggere la cartella.' } }); return false; },
    'trasloco-no': () => { chiudiFoglio(); return false; },
    'trasloco-ok': () => {
        const errore = ARCHIVIO.traslocoEsegui();
        if (errore) { S.foglio.errore = errore; disegnaFoglio(); return false; }
        cartellaCambiata();
        chiudiFoglio();
        avvisa('Fatto: i dati ora sono in Ortix/Bilancio. Gli originali sono rimasti dov’erano.');
    },
    io: v => { pref.io = v; },
    inizia: () => {
        scriviLocale('bilancio.avviato', true);
        caricaEUnisci();
        aggiornaPrezzo();
        S.tab = 'home';
        if (!leggiLocale('bilancio.tour', false)) setTimeout(avviaTour, 300);
    },
};

document.addEventListener('click', e => {
    const el = e.target.closest('[data-az]');
    if (!el) return;
    const fai = azioni[el.dataset.az];
    if (!fai) return;
    e.preventDefault();
    if (fai(el.dataset.val ?? '', el) !== false) disegna();
});

// The category follows the type, as the old sheet's lookup did, unless one was typed by hand.
function suggerisciCategoria() {
    const b = S.foglio.bozza;
    const fiat = tutti('fiat');
    const auto = new Set(fiat.map(x => x.categoria));
    const proposta = perUso(fiat.filter(x => x.tipologia === b.tipologia).map(x => x.categoria))[0];
    if (proposta && (!b.categoria || auto.has(b.categoria))) b.categoria = proposta;
}

document.addEventListener('input', e => {
    const campo = e.target.dataset?.campo;
    if (!campo) return;
    if (campo === 'cerca') { S.cerca = e.target.value; disegna(); return; }
    // Only the suggestions change while typing: redrawing the field would move the keyboard's cursor.
    if (campo === 'spesa') { S.spesaTesto = e.target.value; document.getElementById('suggerimenti').innerHTML = htmlSuggerimenti(); return; }
    // Redrawing the welcome page would take the keyboard away at every letter: only the button changes.
    if (campo === 'io' && !S.foglio) {
        pref.io = e.target.value.trim();
        const inizia = document.querySelector('[data-az=inizia]');
        if (inizia) inizia.disabled = !pref.io;
        document.querySelectorAll?.('.benvenuto .chip.attivo').forEach(c => c.classList.remove('attivo'));
        return;
    }
    if (!S.foglio) return;
    if (S.foglio.tipo === 'fiat' && campo === 'descrizione') {
        const b = S.foglio.bozza;
        let x = regolaPer(e.target.value);
        if (!x && b) { const y = prevedi({ descrizione: e.target.value, importo: numero(b.importo) || -1 }); if (y && y.p >= 0.8) x = y; }
        if (x && b && (!b.tipologia || b.daRegola)) {
            b.tipologia = x.tipologia; b.categoria = categoriaPer(x); b.daRegola = true;
            const t = document.querySelector('#foglio [data-campo=tipologia]'), c = document.querySelector('#foglio [data-campo=categoria]');
            if (t) t.value = b.tipologia;
            if (c) c.value = b.categoria;
        }
    }
    if (S.foglio.tipo === 'fiat' && campo === 'tipologia' && S.foglio.bozza) S.foglio.bozza.daRegola = false;
    if (S.foglio.tipo === 'regole' && campo === 'testo') {
        const t = e.target.value.trim().toLowerCase(), el = document.querySelector('[data-prova]');
        if (el) el.textContent = t ? `${tutti('fiat').filter(m => daClassificare(m) && m.descrizione.toLowerCase().includes(t)).length} movimenti da classificare la contengono` : ' ';
    }
    if ((S.foglio.tipo === 'fiat' && campo === 'importo') || (S.foglio.tipo === 'bitcoin' && campo === 'quanti')) {
        const uscita = /^\s*[-−]/.test(e.target.value);
        if (S.foglio.bozza) S.foglio.bozza.uscita = uscita;
        document.querySelectorAll('#foglio .interruttore [data-az=verso]').forEach(b => b.classList.toggle('attivo', (b.dataset.val === 'u') === uscita));
    }
    if (S.foglio.tipo === 'bitcoin' && (campo === 'euro' || campo === 'quanti' || campo === 'data')) {
        leggiBozza();
        const b = S.foglio.bozza;
        if (campo === 'data' && !(b.data in storico)) prezzoDel(b.data).then(aggiornaControvalore);
        aggiornaControvalore();
    }
});

document.addEventListener('change', e => {
    if (e.target.dataset?.file === 'import' && S.foglio?.tipo === 'importa') {
        const file = e.target.files?.[0];
        if (!file) return;
        leggiBozza();
        file.arrayBuffer().then(async buf => {
            // An Excel file is a zip, whatever its extension says (BBVA names it ".excel").
            const zip = buf.byteLength > 4 && new DataView(buf).getUint32(0, true) === 0x04034b50;
            S.foglio.testo = zip ? await righeXlsx(buf) : new TextDecoder().decode(buf);
            S.foglio.nomeFile = file.name;
            disegnaFoglio();
        }).catch(err => avvisa(err?.message || 'Non riesco a leggere il file'));
        return;
    }
    const campo = e.target.dataset?.campo;
    if (!S.foglio || !campo) return;
    if (S.foglio.tipo === 'importa' && (campo === 'conto' || campo === 'persona')) { leggiBozza(); disegnaFoglio(); return; }
    if (S.foglio.tipo !== 'fiat') return;
    leggiBozza();
    const b = S.foglio.bozza;
    if (campo === 'descrizione' && b.descrizione && !S.foglio.mov) {
        // A description already used brings back how it was filed last time.
        const ultimo = tutti('fiat').filter(x => x.descrizione.toLowerCase() === b.descrizione.toLowerCase())
            .sort((x, y) => y.data.localeCompare(x.data))[0];
        if (ultimo) {
            if (!b.tipologia) b.tipologia = ultimo.tipologia;
            if (!b.categoria) b.categoria = ultimo.categoria;
            b.conto = ultimo.conto || b.conto;
            disegnaFoglio();
        }
    } else if (campo === 'tipologia') {
        suggerisciCategoria();
        disegnaFoglio();
    } else if (campo === 'persona') {
        disegnaFoglio();
    }
});

document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.dataset?.campo === 'spesa') { e.preventDefault(); if (aggiungiSpesa(S.spesaTesto)) disegna(); }
});

// Files may arrive while the list is open.
if (typeof setInterval === 'function') setInterval(() => {
    if (document.visibilityState !== 'visible' || S.tab !== 'spesa') return;
    assorbiSpesa();
    if (firmaSpesa(leggiSpesa()) !== S.spesaFirma) guardaSpesa();
}, 4000);

// Ortix may finish aligning, or a device may come and go, while the sheet is open.
if (typeof setInterval === 'function') setInterval(() => {
    if (document.visibilityState !== 'visible' || S.foglio?.tipo !== 'sync' || demo) return;
    if (JSON.stringify(condivisioneAdesso()) !== S.foglio.firma) disegnaFoglio();
}, 4000);

// Called by the activity.
window.cartellaSpesaScelta = percorso => {
    if (!percorso) { avvisa('Questa cartella non si può usare: scegline una nella memoria del telefono.'); return; }
    const no = spostaSpesa(percorso);
    if (no) avvisa(no);
    else if (S.foglio?.tipo === 'spesasposta') chiudiFoglio();
    disegna();
    if (S.foglio?.tipo === 'spesasync') disegnaFoglio();
};
window.indietro = () => {
    if (tour) { chiudiTour(); return true; }
    if (S.foglio) { chiudiFoglio(); return true; }
    if (pronto() && S.conto) { S.conto = ''; S.persona = pref.vista; disegna(); return true; }
    if (pronto() && S.tab === 'bollette' && S.bolTipo) { S.bolTipo = ''; disegna(); return true; }
    if (pronto() && S.tab !== 'home') { S.tab = 'home'; disegna(); return true; }
    return false;
};

window.alRitorno = () => {
    ARCHIVIO.preparaCartella?.();
    if (A.permesso() && A.cartella()) caricaEUnisci();
    if (pronto() && (!S.prezzo || Date.now() - S.prezzo.ts > 2 * 60 * 1000)) aggiornaPrezzo();
    // Back from the file picker the sheet is still the one the user is filling in.
    if (S.foglio?.tipo === 'importa') return;
    disegna();
    if (['impostazioni', 'conflitti', 'spesasync', 'sync'].includes(S.foglio?.tipo)) disegnaFoglio();
    proponiOrtix();
};

window.cartellaScelta = percorso => {
    if (!percorso) { avvisa('Questa cartella non si può usare: scegline una nella memoria del telefono.'); return; }
    // Picking Bilancio instead of Bilancio/dati is the obvious slip, so it is forgiven.
    const no = A.impostaCartella(percorso);
    if (no) { avvisa(no); return; }
    const dentro = (sub, nome) => (sub ? `${sub}/${nome}` : nome);
    const haPortafogli = sub => elenco(sub).some(d => d.dir && (d.nome === 'fiat' || d.nome === 'bitcoin'
        || elenco(dentro(sub, d.nome)).some(c => c.dir && elenco(dentro(sub, `${d.nome}/${c.nome}`)).some(f => f.nome === 'portafoglio.json'))));
    if (!haPortafogli('') && elenco('').some(d => d.dir && d.nome === 'dati') && haPortafogli('dati')) A.impostaCartella(`${percorso}/dati`);
    // A folder chosen by hand in this version is a decision: the move to Ortix/Bilancio is not proposed over it.
    scriviLocale('bilancio.propostaOrtix', true);
    cartellaCambiata();
    disegna();
    if (S.foglio?.tipo === 'impostazioni') disegnaFoglio();
};

ARCHIVIO.preparaCartella?.();
if (A.permesso() && A.cartella()) caricaEUnisci();
disegna();
proponiOrtix();
if (pronto()) aggiornaPrezzo();
// Whoever updates from a version without the tutorial sees it once too.
if (pronto() && !leggiLocale('bilancio.tour', false)) setTimeout(avviaTour, 400);
