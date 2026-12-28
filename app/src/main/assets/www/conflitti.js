'use strict';
// When two devices change the same file, Syncthing keeps the newer one and leaves the other beside it as
// "2026.sync-conflict-20261224-101500-ABCDEF1.csv". This file decides how to bring the two back together and
// touches no file itself: it takes texts and gives back the merged text, what it added and what it will not
// decide alone. Rows are compared as they are written, so nothing the app does not understand is lost.

function righeCSV(testo, sep = ',') {
    const righe = [];
    let riga = [], campo = '', virgolette = false;
    for (let i = 0; i < testo.length; i++) {
        const c = testo[i];
        if (virgolette) {
            if (c === '"' && testo[i + 1] === '"') { campo += '"'; i++; }
            else if (c === '"') virgolette = false;
            else campo += c;
        } else if (c === '"') virgolette = true;
        else if (c === sep) { riga.push(campo); campo = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && testo[i + 1] === '\n') i++;
            riga.push(campo); campo = '';
            if (riga.length > 1 || riga[0] !== '') righe.push(riga);
            riga = [];
        } else campo += c;
    }
    if (campo !== '' || riga.length) { riga.push(campo); righe.push(riga); }
    return righe;
}

function cella(v) {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const Conflitti = (() => {
    const SEGNO = /\.sync-conflict-(\d{8})-(\d{6})(?:-[A-Z0-9]+)?/;
    const NUMERI = new Set(['importo', 'euro', 'bitcoin', 'prezzo']);
    // The folder says whose row it is and in which wallet: after a rename the two sides differ here and mean nothing by it.
    const DALLA_CARTELLA = new Set(['id', 'persona', 'conto']);
    const FUORI = 'fuori';

    const eCopia = nome => SEGNO.test(nome);
    const originale = nome => nome.replace(new RegExp(SEGNO.source, 'g'), '');

    // The time in the name is the clock of the device that found the conflict; 0 when it makes no sense.
    function quando(nome) {
        const m = SEGNO.exec(nome);
        if (!m) return 0;
        const [d, t] = [m[1], m[2]];
        return new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4)).getTime() || 0;
    }

    // ---------- CSV ----------

    function leggiTabella(testo) {
        if (testo == null) throw new Error('il file non si legge');
        if (testo.includes('\uFFFD')) throw new Error('il file non è in UTF-8');
        if ((testo.split('"').length - 1) % 2) throw new Error('il file sembra troncato');
        const [testa, ...corpo] = righeCSV(testo.replace(/^\uFEFF/, ''));
        if (!testa || !testa.includes('id') || !testa.includes('data') || new Set(testa).size !== testa.length) throw new Error('le colonne non sono quelle di Ortix Bilancio');
        if (corpo.some(r => r.length !== testa.length)) throw new Error('ci sono righe incomplete');
        return { testa, righe: corpo.map(r => Object.fromEntries(testa.map((k, i) => [k, r[i]]))) };
    }

    const scriviTabella = (testa, righe) => [testa, ...righe.map(r => testa.map(k => r[k] ?? ''))].map(r => r.map(cella).join(',')).join('\n') + '\n';

    function valore(k, v) {
        const s = String(v ?? '').trim();
        return NUMERI.has(k) && s !== '' && Number.isFinite(Number(s)) ? String(Number(s)) : s;
    }

    // What a row says, whatever its id: equal signatures are equal rows.
    const firma = r => JSON.stringify(Object.keys(r).filter(k => !DALLA_CARTELLA.has(k) && valore(k, r[k]) !== '').sort().map(k => [k, valore(k, r[k])]));
    // Same day, same money, same words: probably one payment written down twice.
    const impronta = r => JSON.stringify([r.data, ...['importo', 'euro', 'bitcoin'].map(k => valore(k, r[k])), String(r.descrizione || '').trim().toLowerCase()]);

    // An id written twice in one file stays two rows, and a row without id is known by what it says.
    function perChiave(righe) {
        const viste = new Map(), out = new Map();
        for (const r of righe) {
            const base = r.id ? `i:${r.id}` : `c:${firma(r)}`;
            const n = (viste.get(base) || 0) + 1;
            viste.set(base, n);
            out.set(`${base}#${n}`, r);
        }
        return out;
    }

    const campiDiversi = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !DALLA_CARTELLA.has(k) && valore(k, a[k]) !== valore(k, b[k]));
    // b says everything a says and fills in something a left empty.
    const piuCompleta = (a, b) => campiDiversi(a, b).every(k => valore(k, a[k]) === '');

    function dubbio(tipo, chiave, titolo, perche, opzioni, suggerita) {
        const id = JSON.stringify([tipo, chiave, opzioni.map(o => [o.k, o.riga ? firma(o.riga) : JSON.stringify(o.valore ?? null)])]);
        return { id, tipo, chiave, titolo, perche, opzioni, suggerita };
    }

    /**
     * principale: text of the plain file; copie: [{ nome, testo }]; scelte: { doubt id: option }.
     * noti: { ts, ids, tolti } what this phone remembers of the file: ids it held when it last came from another
     * device, and ids removed here. altrove: id -> { file } for rows living in another file.
     */
    function unisciCSV({ principale, copie, noti = {}, altrove = new Map(), scelte = {}, segno = {} }) {
        const main = leggiTabella(principale);
        const altre = copie.map(c => {
            try { return { nome: c.nome, ts: quando(c.nome), ...leggiTabella(c.testo) }; } catch (e) { throw new Error(`${c.nome}: ${e.message}`); }
        });
        // Columns decide what the numbers are: euro rows never go into a bitcoin file.
        if (altre.some(c => c.testa.includes('bitcoin') !== main.testa.includes('bitcoin'))) throw new Error('una versione è in euro e l’altra in bitcoin');
        const testa = [...new Set([main, ...altre].flatMap(t => t.testa))];
        const inMain = perChiave(main.righe), inCopie = altre.map(c => perChiave(c.righe));
        const chiavi = [...new Set([inMain, ...inCopie].flatMap(m => [...m.keys()]))];
        const ids = new Set(noti.ids || []), tolti = new Set(noti.tolti || []);
        // What the phone remembers proves a deletion only if it dates from before the two versions parted.
        const conosciuta = (r, ts) => !!r.id && ids.has(r.id) && noti.ts > 0 && noti.ts < ts;

        const finale = new Map(inMain), dubbi = [], decisi = new Set(), sposta = [], aggiunte = [];
        const usati = new Set();
        const chiedi = d => {
            const k = scelte[d.id];
            const o = d.opzioni.find(x => x.k === k);
            if (!o) { dubbi.push(d); return null; }
            decisi.add(d.chiave);
            return o;
        };
        const metti = (chiave, r) => finale.set(chiave, { ...r, ...segno });

        for (const chiave of chiavi) {
            const m = inMain.get(chiave);
            const varianti = [];
            inCopie.forEach((c, i) => {
                const r = c.get(chiave);
                if (r && !(m && firma(m) === firma(r)) && !varianti.some(v => firma(v.riga) === firma(r))) varianti.push({ riga: r, i });
            });
            const opzioniVarianti = varianti.map((v, n) => ({ k: `copia${n}`, etichetta: varianti.length > 1 ? `Copia ${n + 1}` : 'Copia in conflitto', riga: v.riga }));
            const migliore = varianti.findIndex(v => (m ? piuCompleta(m, v.riga) : varianti.every(w => w === v || piuCompleta(w.riga, v.riga))));
            const fuori = r => altrove.get(r.id);

            if (m) {
                const mancaIn = altre.filter((c, i) => !inCopie[i].has(chiave));
                const altroFile = m.id && mancaIn.length ? fuori(m) : null;
                if (altroFile) {
                    const o = chiedi(dubbio('spostata', chiave, 'Voce spostata in un altro file', `Una versione la tiene qui, l’altra l’ha spostata in ${altroFile.file}: tenerle tutte e due la conterebbe due volte.`,
                        [{ k: 'altrove', etichetta: `Tieni quella in ${altroFile.file}`, riga: altroFile.riga }, { k: 'qui', etichetta: 'Tieni questa', riga: m }], 'altrove'));
                    if (o?.k === 'altrove') finale.delete(chiave);
                    if (o?.k === 'qui') sposta.push({ id: m.id, file: altroFile.file });
                } else if (varianti.length) {
                    const o = chiedi(dubbio('diversa', chiave, 'Stessa voce, valori diversi', migliore >= 0
                        ? 'La copia ha tutto quello che c’è nella versione principale e in più riempie campi vuoti.'
                        : 'La versione principale è quella salvata per ultima: Syncthing mette da parte la meno recente.',
                    [{ k: 'principale', etichetta: 'Versione principale', riga: m }, ...opzioniVarianti], migliore >= 0 ? `copia${migliore}` : 'principale'));
                    if (o && o.k !== 'principale') metti(chiave, o.riga);
                } else if (mancaIn.some(c => conosciuta(m, c.ts))) {
                    const o = chiedi(dubbio('cancellata', chiave, 'Voce cancellata da una parte', 'C’era in tutte e due le versioni e la copia non ce l’ha più. Nel dubbio conviene tenerla: si può sempre eliminare dopo.',
                        [{ k: 'principale', etichetta: 'Tieni la voce', riga: m }, { k: FUORI, etichetta: 'Eliminala' }], 'principale'));
                    if (o?.k === FUORI) finale.delete(chiave);
                }
                continue;
            }

            const r = varianti[0].riga;
            const quiTolta = r.id && tolti.has(r.id), giaNota = varianti.some(v => conosciuta(v.riga, altre[v.i].ts));
            const altroFile = r.id && fuori(r);
            if (altroFile) {
                const o = chiedi(dubbio('spostata', chiave, 'Voce spostata in un altro file', `Questa voce esiste già in ${altroFile.file}: aggiungerla qui la conterebbe due volte.`,
                    [{ k: 'altrove', etichetta: `Tieni quella in ${altroFile.file}`, riga: altroFile.riga }, ...opzioniVarianti], 'altrove'));
                if (o && o.k !== 'altrove') { metti(chiave, o.riga); sposta.push({ id: r.id, file: altroFile.file }); }
            } else if (quiTolta || giaNota) {
                const o = chiedi(dubbio('cancellata', chiave, 'Voce cancellata da una parte', quiTolta
                    ? 'L’hai tolta da questo telefono, ma l’altra versione ce l’ha ancora.'
                    : 'C’era in tutte e due le versioni e quella principale non ce l’ha più. Nel dubbio conviene recuperarla: si può sempre eliminare dopo.',
                [...opzioniVarianti.map(x => ({ ...x, etichetta: varianti.length > 1 ? `Recupera: ${x.etichetta.toLowerCase()}` : 'Recupera la voce' })), { k: FUORI, etichetta: 'Lasciala cancellata' }],
                quiTolta ? FUORI : 'copia0'));
                if (o && o.k !== FUORI) metti(chiave, o.riga);
            } else if (varianti.length > 1) {
                const o = chiedi(dubbio('diversa', chiave, 'Stessa voce, valori diversi', migliore >= 0 ? 'La versione suggerita ha tutto quello che c’è nelle altre.' : 'La versione principale non ce l’ha e le copie non sono d’accordo: è suggerita la più recente.',
                    opzioniVarianti, `copia${migliore >= 0 ? migliore : varianti.reduce((a, v, n) => (altre[v.i].ts > altre[varianti[a].i].ts ? n : a), 0)}`));
                if (o) metti(chiave, o.riga);
            } else {
                // Only a row this copy has never seen can be the same payment typed in on the other side.
                const gemella = [...finale].find(([k, x]) => !usati.has(k) && !inCopie[varianti[0].i].has(k) && impronta(x) === impronta(r));
                if (gemella) {
                    usati.add(gemella[0]);
                    const o = chiedi(dubbio('doppione', chiave, 'Possibile doppione', 'Stesso giorno, stesso importo e stessa descrizione: sembra lo stesso movimento registrato su due dispositivi.',
                        [{ k: 'una', etichetta: 'È lo stesso: tienine uno', riga: gemella[1] }, { k: 'entrambe', etichetta: 'Sono due: tienili entrambi', riga: r }], 'una'));
                    if (o?.k === 'entrambe') metti(chiave, r);
                } else {
                    metti(chiave, r);
                    aggiunte.push(finale.get(chiave));
                }
            }
        }

        const righe = [...finale.values()].sort((a, b) => String(a.data).localeCompare(String(b.data)));
        const cambiato = finale.size !== inMain.size || [...finale].some(([k, r]) => !inMain.has(k) || firma(inMain.get(k)) !== firma(r));
        return { testo: cambiato ? scriviTabella(testa, righe) : principale, cambiato, aggiunte, dubbi, decisi, sposta };
    }

    /**
     * The last check before a copy goes: reads what is really on disk and asks that every row of every version
     * is there exactly as it was, unless a doubt about it was shown. Returns "" or what is missing.
     */
    function verificaCSV({ principale, copie, scritto, decisi, dubbi }) {
        const ora = perChiave(leggiTabella(scritto).righe);
        const spiegate = new Set([...decisi, ...dubbi.map(d => d.chiave)]);
        const attese = new Set();
        for (const testo of [principale, ...copie.map(c => c.testo)]) {
            for (const [k, r] of perChiave(leggiTabella(testo).righe)) {
                attese.add(k);
                if (spiegate.has(k)) continue;
                if (!ora.has(k)) return `manca la voce del ${r.data} ${r.descrizione || ''}`.trim();
                if (firma(ora.get(k)) !== firma(r)) return `è cambiata la voce del ${r.data} ${r.descrizione || ''}`.trim();
            }
        }
        return [...ora.keys()].every(k => attese.has(k)) ? '' : 'ci sono voci che nessuna versione aveva';
    }

    // ---------- JSON beside the data ----------

    const canonico = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
    const oggetto = v => !!v && typeof v === 'object' && !Array.isArray(v);
    const TIPO = ['valuta', 'rete', 'custodia'];

    // Each file as named pieces that can be kept or replaced one by one; values that only make sense together are one piece.
    function pezzi(nome, testo) {
        if (testo == null) throw new Error('il file non si legge');
        let o;
        try { o = JSON.parse(testo.replace(/^\uFEFF/, '')); } catch { throw new Error('il file non è un JSON valido'); }
        if (!oggetto(o)) throw new Error('il file non ha la forma prevista');
        const out = new Map();
        const resto = (x, salta) => { for (const [k, v] of Object.entries(x)) if (!salta.includes(k)) out.set(`k:${k}`, { nome: k, valore: v }); };
        const gruppo = (campo, pre) => {
            if (o[campo] === undefined) return;
            if (!oggetto(o[campo])) throw new Error('il file non ha la forma prevista');
            for (const [k, v] of Object.entries(o[campo])) out.set(`${pre}:${k}`, { nome: k, valore: v });
        };
        if (nome === 'regole.json') {
            if (o.regole !== undefined && !Array.isArray(o.regole)) throw new Error('il file non ha la forma prevista');
            const viste = new Map();
            for (const r of o.regole || []) {
                const t = String(r?.testo ?? '').trim().toLowerCase(), n = (viste.get(t) || 0) + 1;
                viste.set(t, n);
                out.set(`r:${t}#${n}`, { nome: `Regola «${t}»`, valore: r });
            }
            resto(o, ['regole']);
        } else if (nome === 'ricorrenti.json') {
            gruppo('mappa', 'm');
            resto(o, ['mappa']);
        } else if (nome === 'piramide.json') {
            gruppo('cuscinetti', 'c');
            const { cuscinetti, ...profilo } = o;
            out.set('u:profilo', { nome: 'Profilo della piramide', valore: profilo });
        } else if (nome === 'portafoglio.json') {
            out.set('u:tipo', { nome: 'Tipo di portafoglio', valore: Object.fromEntries(TIPO.filter(k => o[k] !== undefined).map(k => [k, o[k]])) });
            resto(o, TIPO);
        } else return null;
        return out;
    }

    function daPezzi(nome, p) {
        const di = pre => [...p].filter(([k]) => k.startsWith(`${pre}:`)).map(([k, x]) => [k.slice(2), x.valore]);
        const altri = Object.fromEntries(di('k'));
        if (nome === 'regole.json') return { regole: di('r').map(([, v]) => v), ...altri };
        if (nome === 'ricorrenti.json') return { mappa: Object.fromEntries(di('m')), ...altri };
        if (nome === 'piramide.json') return { ...p.get('u:profilo').valore, ...(di('c').length ? { cuscinetti: Object.fromEntries(di('c')) } : {}) };
        return { ...altri, ...p.get('u:tipo').valore };
    }

    function unisciJSON({ nome, principale, copie, noti = {}, scelte = {} }) {
        const main = pezzi(nome, principale);
        if (!main) throw new Error('è un file che Ortix Bilancio non sa unire');
        const altre = copie.map(c => {
            try { return { ts: quando(c.nome), p: pezzi(nome, c.testo) }; } catch (e) { throw new Error(`${c.nome}: ${e.message}`); }
        });
        // Changing currency changes what every row of the wallet means: not a choice for a tap.
        if (nome === 'portafoglio.json' && altre.some(a => (a.p.get('u:tipo').valore.valuta || 'EUR') !== (main.get('u:tipo').valore.valuta || 'EUR'))) throw new Error('una versione è in euro e l’altra in bitcoin');
        const ids = new Set(noti.ids || []), tolti = new Set(noti.tolti || []);
        const conosciuto = (k, ts) => ids.has(k) && noti.ts > 0 && noti.ts < ts;
        const finale = new Map(main), dubbi = [], decisi = new Set(), aggiunte = [];
        const chiedi = d => {
            const o = d.opzioni.find(x => x.k === scelte[d.id]);
            if (!o) { dubbi.push(d); return null; }
            decisi.add(d.chiave);
            return o;
        };
        for (const k of new Set([main, ...altre.map(a => a.p)].flatMap(p => [...p.keys()]))) {
            const m = main.get(k), varianti = [];
            for (const a of altre) {
                const x = a.p.get(k);
                if (x && !(m && canonico(m.valore) === canonico(x.valore)) && !varianti.some(v => canonico(v.valore) === canonico(x.valore))) varianti.push(x);
            }
            const chi = (m || varianti[0])?.nome;
            const opzioni = varianti.map((v, n) => ({ k: `copia${n}`, etichetta: varianti.length > 1 ? `Copia ${n + 1}` : 'Copia in conflitto', valore: v.valore }));
            if (m && varianti.length) {
                const o = chiedi(dubbio('diversa', k, chi, 'La versione principale è quella salvata per ultima: Syncthing mette da parte la meno recente.',
                    [{ k: 'principale', etichetta: 'Versione principale', valore: m.valore }, ...opzioni], 'principale'));
                if (o && o.k !== 'principale') finale.set(k, { nome: chi, valore: o.valore });
            } else if (m && altre.some(a => !a.p.has(k) && conosciuto(k, a.ts))) {
                const o = chiedi(dubbio('cancellata', k, chi, 'C’era in tutte e due le versioni e la copia non ce l’ha più. Nel dubbio conviene tenerla.',
                    [{ k: 'principale', etichetta: 'Tieni', valore: m.valore }, { k: FUORI, etichetta: 'Elimina' }], 'principale'));
                if (o?.k === FUORI) finale.delete(k);
            } else if (!m && (tolti.has(k) || altre.some(a => a.p.has(k) && conosciuto(k, a.ts)))) {
                const o = chiedi(dubbio('cancellata', k, chi, tolti.has(k) ? 'L’hai tolta da questo telefono, ma l’altra versione ce l’ha ancora.' : 'C’era in tutte e due le versioni e quella principale non ce l’ha più. Nel dubbio conviene recuperarla.',
                    [...opzioni.map(x => ({ ...x, etichetta: `Recupera${varianti.length > 1 ? `: ${x.etichetta.toLowerCase()}` : ''}` })), { k: FUORI, etichetta: 'Lascia cancellata' }], tolti.has(k) ? FUORI : 'copia0'));
                if (o && o.k !== FUORI) finale.set(k, { nome: chi, valore: o.valore });
            } else if (!m && varianti.length > 1) {
                const o = chiedi(dubbio('diversa', k, chi, 'La versione principale non ce l’ha e le copie non sono d’accordo.', opzioni, 'copia0'));
                if (o) finale.set(k, { nome: chi, valore: o.valore });
            } else if (!m) {
                finale.set(k, varianti[0]);
                aggiunte.push(varianti[0]);
            }
        }
        const cambiato = finale.size !== main.size || [...finale].some(([k, x]) => !main.has(k) || canonico(main.get(k).valore) !== canonico(x.valore));
        return { testo: cambiato ? JSON.stringify(daPezzi(nome, finale), null, 2) + '\n' : principale, cambiato, aggiunte, dubbi, decisi, sposta: [] };
    }

    function verificaJSON({ nome, principale, copie, scritto, decisi, dubbi }) {
        const ora = pezzi(nome, scritto), spiegati = new Set([...decisi, ...dubbi.map(d => d.chiave)]), attesi = new Set();
        for (const testo of [principale, ...copie.map(c => c.testo)]) {
            for (const [k, x] of pezzi(nome, testo)) {
                attesi.add(k);
                if (!spiegati.has(k) && (!ora.has(k) || canonico(ora.get(k).valore) !== canonico(x.valore))) return `manca ${x.nome}`;
            }
        }
        return [...ora.keys()].every(k => attesi.has(k)) ? '' : 'c’è qualcosa che nessuna versione aveva';
    }

    // ---------- either kind ----------

    const eCSV = nome => /^\d{4}\.csv$/.test(nome);

    function unisci(x) {
        // Equal files need no understanding, whatever they are.
        if (x.principale != null && !x.principale.includes('\uFFFD') && x.copie.every(c => c.testo === x.principale)) {
            return { testo: x.principale, cambiato: false, aggiunte: [], dubbi: [], decisi: new Set(), sposta: [] };
        }
        return eCSV(x.nome) ? unisciCSV(x) : unisciJSON(x);
    }

    function verifica(x) {
        try {
            if (x.copie.every(c => c.testo === x.principale) && x.scritto === x.principale) return '';
            return eCSV(x.nome) ? verificaCSV(x) : verificaJSON(x);
        } catch (e) {
            return e.message;
        }
    }

    // What to remember of a file: the ids of its rows, or the names of its pieces. Null when it cannot be read.
    function chiavi(nome, testo) {
        try {
            if (eCSV(nome)) return [...new Set(leggiTabella(testo).righe.map(r => r.id).filter(Boolean))];
            const p = pezzi(nome, testo);
            return p && [...p.keys()];
        } catch {
            return null;
        }
    }

    return { eCopia, originale, quando, unisci, verifica, chiavi, eCSV };
})();
