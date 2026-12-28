'use strict';
// The shopping list. Each device writes one file of its own, spesa-<device>.json, and the list is the union of all
// of them: Syncthing never has two writers for a file, and merging does not depend on the order files arrive in.
//
// A product is one entry, keyed by its name. Every "add" leaves a tag; ticking or removing closes the tags seen on
// that device. The product is to buy while any tag is open, so an add made elsewhere and not yet seen survives a
// tick. A category corrected by hand is kept with its time, and the latest one wins.

const Spesa = (() => {
    const FILE = /^spesa-[a-z0-9]+(\.sync-conflict-[A-Za-z0-9-]+)?\.json$/;

    const chiave = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
        .replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();
    const pulito = s => {
        const t = String(s || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        return t.charAt(0).toUpperCase() + t.slice(1);
    };

    // Every way of naming a catalogue product, the longest first so the most precise one is met first.
    let nomi = null;
    const tuttiINomi = () => (nomi ||= CATALOGO.flatMap(p => [p.nome, ...p.altri].map(n => ({ k: chiave(n), p })))
        .sort((a, b) => b.k.length - a.k.length));

    /** The catalogue product a name is about: "latte intero" is about Latte. Null when unknown. */
    function prodotto(nome) {
        const k = chiave(nome);
        return (tuttiINomi().find(x => x.k === k) || tuttiINomi().find(x => k.startsWith(`${x.k} `)))?.p || null;
    }

    /** Catalogue products to offer while typing. */
    function suggerimenti(testo, max = 5) {
        const k = chiave(testo);
        if (!k) return [];
        const trovati = [prodotto(testo)];
        for (const x of tuttiINomi()) if (x.k.startsWith(k)) trovati.push(x.p);
        for (const x of tuttiINomi()) if (k.length > 2 && x.k.includes(` ${k}`)) trovati.push(x.p);
        return [...new Set(trovati.filter(Boolean))].slice(0, max);
    }

    // ---------- the files ----------

    function leggiFile(testo) {
        const j = JSON.parse(testo);
        if (j?.versione !== 1 || !j.voci || typeof j.voci !== 'object') throw new Error('formato sconosciuto');
        return j;
    }

    const piuNuovo = (a, b, campi) => {
        if (!a) return b;
        for (const c of campi) if (a[c] !== b[c]) return a[c] > b[c] ? a : b;
        return a;
    };

    /** The union of any number of files. Order does not matter, and reading one twice changes nothing. */
    function unisci(file) {
        const voci = new Map();
        for (const f of file) {
            for (const [k, v] of Object.entries(f.voci)) {
                const x = voci.get(k) || voci.set(k, { aggiunte: new Map(), chiuse: new Map(), categoria: null }).get(k);
                for (const [tag, a] of Object.entries(v.aggiunte || {})) x.aggiunte.set(tag, piuNuovo(x.aggiunte.get(tag), a, ['t', 'nome']));
                for (const [tag, c] of Object.entries(v.chiuse || {})) x.chiuse.set(tag, piuNuovo(x.chiuse.get(tag), c, ['t', 'come']));
                if (v.categoria) x.categoria = piuNuovo(x.categoria, v.categoria, ['t', 'd', 'v']);
            }
        }
        return voci;
    }

    /** What the screen shows: { da: [...], presi: [...] }, latest bought first. */
    function lista(voci) {
        const da = [], presi = [];
        const ultimo = coppie => coppie.sort(([ta, a], [tb, b]) => a.t - b.t || (ta < tb ? -1 : 1)).at(-1);
        for (const [k, x] of voci) {
            const aperte = [...x.aggiunte].filter(([tag]) => !x.chiuse.has(tag));
            const nominata = ultimo(aperte.length ? aperte : [...x.aggiunte]);
            if (!nominata) continue;
            const nome = String(nominata[1].nome), p = prodotto(nome);
            const scelta = x.categoria?.v;
            const voce = {
                k, nome,
                categoria: Object.hasOwn(CATEGORIE, scelta || '') ? scelta : p?.categoria || 'altro',
                icona: p?.icona || 'borsa',
            };
            if (aperte.length) { da.push(voce); continue; }
            const chiusa = ultimo([...x.chiuse].filter(([tag]) => x.aggiunte.has(tag)));
            if (chiusa?.[1].come === 'preso') presi.push({ ...voce, quando: chiusa[1].t });
        }
        da.sort((a, b) => a.k.localeCompare(b.k));
        presi.sort((a, b) => b.quando - a.quando || a.k.localeCompare(b.k));
        return { da, presi };
    }

    // A clock that never runs behind what has already been seen, so a later choice wins even if a phone's time is off.
    function adesso(voci) {
        let t = Date.now();
        for (const x of voci.values()) {
            for (const v of [...x.aggiunte.values(), ...x.chiuse.values(), ...(x.categoria ? [x.categoria] : [])]) if (v.t >= t) t = v.t + 1;
        }
        return t;
    }

    /**
     * Applies one change to this device's own file. `op` is { tipo: 'aggiungi', nome, categoria? },
     * { tipo: 'preso' | 'tolto', k } or { tipo: 'categoria', k, categoria }.
     */
    function cambia(mio, voci, dispositivo, op) {
        const t = adesso(voci);
        const k = op.k ?? chiave(op.nome);
        if (!k) return mio;
        const nuovo = { versione: 1, voci: Object.assign(Object.create(null), mio.voci) };
        const prima = Object.hasOwn(nuovo.voci, k) ? nuovo.voci[k] : {};
        const v = { ...prima, aggiunte: { ...prima.aggiunte }, chiuse: { ...prima.chiuse } };
        if (op.tipo === 'aggiungi') v.aggiunte[`${dispositivo}.${t}`] = { t, nome: pulito(op.nome) };
        if (op.tipo === 'preso' || op.tipo === 'tolto') {
            const x = voci.get(k);
            if (x) for (const tag of x.aggiunte.keys()) {
                // Taking it off the list also takes it out of the bought ones.
                if (!x.chiuse.has(tag) || (op.tipo === 'tolto' && x.chiuse.get(tag).come === 'preso')) v.chiuse[tag] = { t, come: op.tipo };
            }
        }
        if (op.categoria) v.categoria = { v: op.categoria, t, d: dispositivo };
        nuovo.voci[k] = v;
        return nuovo;
    }

    return { FILE, chiave, pulito, prodotto, suggerimenti, leggiFile, unisci, lista, cambia };
})();

// ---------- storage, through the same archive as the rest of the app (A is swapped by the demo) ----------

function idDispositivo() {
    let id = leggiLocale('bilancio.spesaId', '');
    if (!id) scriviLocale('bilancio.spesaId', id = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join(''));
    return id;
}

/** Everything in the folder: { voci, file: [parsed], errore }. */
function leggiSpesa() {
    const esito = { file: [], voci: new Map(), errore: '', mio: { versione: 1, voci: {} }, mioRotto: false };
    const elenco = A.spesaElenco();
    if (elenco == null) return { ...esito, errore: 'Non riesco a leggere la cartella della spesa.', mioRotto: true };
    const mioNome = `spesa-${idDispositivo()}.json`;
    for (const nome of JSON.parse(elenco).filter(n => Spesa.FILE.test(n)).sort()) {
        try {
            const f = Spesa.leggiFile(A.spesaLeggi(nome));
            esito.file.push(f);
            if (nome === mioNome) esito.mio = f;
        } catch {
            if (nome === mioNome) esito.mioRotto = true;
            esito.errore = `Il file ${nome} non si legge: l’ho lasciato com’è.`;
        }
    }
    esito.voci = Spesa.unisci(esito.file);
    return esito;
}

function scriviMio(f) {
    const errore = A.spesaScrivi(`spesa-${idDispositivo()}.json`, JSON.stringify(f) + '\n');
    if (errore) throw new Error(errore);
}

/** One change, starting from what is on disk now. Returns false, after saying why, when it could not be saved. */
function cambiaSpesa(op) {
    const s = leggiSpesa();
    try {
        // Writing over a file that does not read would lose what is in it.
        if (s.mioRotto) throw new Error(s.errore);
        scriviMio(Spesa.cambia(s.mio, s.voci, idDispositivo(), op));
    } catch (e) {
        avvisa(e.message);
        return false;
    }
    return true;
}

// Moving the list to another folder brings it along; being a union, doing it twice adds nothing.
function portaSpesa(da) {
    const s = leggiSpesa();
    if (s.mioRotto) { avvisa(s.errore); return; }
    if (!da.file.length) return;
    const voci = Object.create(null);
    for (const [k, x] of Spesa.unisci([...da.file, s.mio])) {
        voci[k] = { aggiunte: Object.fromEntries(x.aggiunte), chiuse: Object.fromEntries(x.chiuse), ...(x.categoria ? { categoria: x.categoria } : {}) };
    }
    try { scriviMio({ versione: 1, voci }); } catch (e) { avvisa(e.message); }
}

// ---------- Ortix, the sync centre: it says whether the folder is the same elsewhere, and nothing secret comes over ----------

function statoCentro() {
    try { return JSON.parse(A.centroStato?.() || 'null'); } catch { return null; }
}

function dentro(cartella, radice) {
    return !!radice && (cartella === radice || cartella.startsWith(`${radice}/`));
}

// "Sincronizzata" is only written when Ortix says another device is connected now and has everything.
function descriviSync(centro, cartella) {
    if (demo) return { testo: 'Demo: la lista resta in memoria', classe: '' };
    if (!centro?.disponibile) return { testo: 'Salvata sul telefono · la porta altrove la tua app di sincronizzazione', classe: '' };
    if (!centro.percorso) return { testo: 'Salvata sul telefono · Ortix non ha ancora una cartella per Ortix Bilancio', classe: 'attesa' };
    if (!dentro(cartella, centro.percorso)) return { testo: 'Salvata sul telefono · non è nella cartella che Ortix sincronizza', classe: 'attesa' };
    if (centro.codice === 'aggiornata') return { testo: centro.spiegazione || 'Sincronizzata', classe: 'ok' };
    return { testo: `Salvata sul telefono · ${centro.spiegazione || 'in attesa di un altro dispositivo'}`, classe: 'attesa' };
}

// ---------- screen ----------

const icona = nome => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONE[nome] || ICONE.borsa}</svg>`;

function vistaSpesa() {
    const s = leggiSpesa(), { da, presi } = Spesa.lista(s.voci);
    S.spesaFirma = firmaSpesa(s);
    const sync = descriviSync(statoCentro(), A.spesaCartella());
    const gruppi = Object.entries(CATEGORIE).map(([k, nome]) => {
        const voci = da.filter(v => v.categoria === k);
        return voci.length ? `<h3 class="reparto">${nome}</h3><ul class="lista-spesa">${voci.map(v => `<li>
            <button class="prendi" data-az="spesa-preso" data-val="${esc(v.k)}" aria-label="Preso: ${esc(v.nome)}"><i></i>${icona(v.icona)}<span>${esc(v.nome)}</span></button>
            <button class="icona piccola" data-az="spesa-voce" data-val="${esc(v.k)}" aria-label="Modifica ${esc(v.nome)}">⋯</button></li>`).join('')}</ul>` : '';
    }).join('');
    return `
        <button class="stato-sync ${sync.classe}" data-az="spesa-sync">${esc(sync.testo)}</button>
        ${s.errore ? `<p class="errore">${esc(s.errore)}</p>` : ''}
        <div class="campo aggiungi-spesa">
            <input data-campo="spesa" value="${esc(S.spesaTesto || '')}" placeholder="Cosa serve?" enterkeyhint="done" autocomplete="off" aria-label="Prodotto da aggiungere">
            <button data-az="spesa-scritto" aria-label="Aggiungi">+</button>
        </div>
        <div id="suggerimenti" class="chips a-capo">${htmlSuggerimenti()}</div>
        ${gruppi || '<p class="nota vuota">La lista è vuota: scrivi qui sopra, o scegli dal catalogo.</p>'}
        ${presi.length ? `<h3 class="reparto">Presi di recente</h3><div class="chips a-capo presi">${presi.slice(0, 12).map(v =>
            `<button class="chip" data-az="spesa-aggiungi" data-val="${esc(v.nome)}" aria-label="Rimetti in lista ${esc(v.nome)}">${icona(v.icona)}${esc(v.nome)}</button>`).join('')}</div>` : ''}
        <h3 class="reparto">Catalogo</h3>
        ${Object.entries(CATEGORIE).filter(([k]) => k !== 'altro').map(([k, nome]) => `<div class="reparto-catalogo">
            <button data-az="spesa-reparto" data-val="${k}" aria-expanded="${S.spesaReparto === k}">${nome}<span>${S.spesaReparto === k ? '▾' : '▸'}</span></button>
            ${S.spesaReparto === k ? `<div class="catalogo">${CATALOGO.filter(p => p.categoria === k).map(p =>
                `<button data-az="spesa-aggiungi" data-val="${esc(p.nome)}" class="${da.some(v => v.k === Spesa.chiave(p.nome)) ? 'in-lista' : ''}">${icona(p.icona)}<span>${esc(p.nome)}</span></button>`).join('')}</div>` : ''}
        </div>`).join('')}
    `;
}

// The typed words are always the first choice; the catalogue products they are about come after.
function htmlSuggerimenti() {
    const testo = Spesa.pulito(S.spesaTesto);
    if (!testo) return '';
    const prodotti = Spesa.suggerimenti(testo);
    const uguale = prodotti.some(p => Spesa.chiave(p.nome) === Spesa.chiave(testo));
    return (uguale ? '' : `<button class="chip attivo" data-az="spesa-scritto">${icona(Spesa.prodotto(testo)?.icona)}Aggiungi «${esc(testo)}»</button>`)
        + prodotti.map(p => `<button class="chip" data-az="spesa-aggiungi" data-val="${esc(p.nome)}">${icona(p.icona)}${esc(p.nome)}</button>`).join('');
}

function firmaSpesa(s) {
    return JSON.stringify([Spesa.lista(s.voci), s.errore]);
}

// Redraws only when the files say something new, so typing is not disturbed by the periodic look.
function guardaSpesa() {
    if (!pronto() || S.tab !== 'spesa' || S.foglio) return;
    disegna();
}

function foglioVoce(f) {
    const { da } = Spesa.lista(leggiSpesa().voci);
    const v = da.find(x => x.k === f.k);
    if (!v) return `<h2>Non è più in lista<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>`;
    return `
        <h2>${esc(v.nome)}<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <div class="campo"><label>Reparto</label><div class="chips a-capo">${Object.entries(CATEGORIE).map(([k, nome]) =>
            `<button class="chip${k === v.categoria ? ' attivo' : ''}" data-az="spesa-categoria" data-val="${k}">${nome}</button>`).join('')}</div></div>
        <button class="bottone pericolo" data-az="spesa-togli">Togli dalla lista</button>
    `;
}

function foglioSpesaSync() {
    const centro = statoCentro(), cartella = A.spesaCartella();
    const ortix = !demo && centro?.disponibile;
    return `
        <h2>Cartella della spesa<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">${esc(descriviSync(centro, cartella).testo)}</p>
        <p class="nota"><code>${esc(cartella)}</code></p>
        <p class="nota">Ogni telefono scrive solo il suo file, e le modifiche fatte senza rete si riuniscono da sole.</p>
        <p class="nota avviso-finanze"><b>La cartella di Ortix Bilancio contiene anche le tue finanze</b>: conti, spese e bitcoin. Chi la riceve vede tutto. Per condividere solo la spesa serve una cartella a parte: creane una nuova, sceglila qui sotto e condividi solo quella.</p>
        <button class="bottone secondario" data-az="spesa-cartella">Scegli un’altra cartella</button>
        ${!demo && A.spesaCartellaScelta() ? '<button class="bottone secondario" data-az="spesa-con-i-dati">Torna dentro la cartella dei dati</button>' : ''}
        ${ortix && !centro.percorso ? '<button class="bottone" data-az="spesa-centro" data-val="cartella">Chiedi a Ortix una cartella</button>' : ''}
        ${ortix && centro.percorso && !dentro(cartella, centro.percorso) ? '<button class="bottone" data-az="spesa-usa-ortix">Usa la cartella di Ortix</button>' : ''}
        ${ortix && centro.percorso && dentro(cartella, centro.percorso) ? '<button class="bottone" data-az="spesa-centro" data-val="condividi">Condividi la cartella di Ortix Bilancio (finanze comprese)</button>' : ''}
    `;
}

function spostaSpesa(percorso) {
    const da = leggiSpesa();
    A.impostaCartellaSpesa(percorso);
    portaSpesa(da);
}

function aggiungiSpesa(nome) {
    if (!Spesa.chiave(nome) || !cambiaSpesa({ tipo: 'aggiungi', nome })) return false;
    S.spesaTesto = '';
    avvisa(`In lista: ${Spesa.pulito(nome)}`);
    return true;
}

const azioniSpesa = {
    'spesa-scritto': () => aggiungiSpesa(S.spesaTesto),
    'spesa-aggiungi': v => aggiungiSpesa(v),
    'spesa-preso': v => cambiaSpesa({ tipo: 'preso', k: v }),
    'spesa-voce': v => { apriFoglio({ tipo: 'voce', k: v }); return false; },
    'spesa-categoria': v => { cambiaSpesa({ tipo: 'categoria', k: S.foglio.k, categoria: v }); chiudiFoglio(); },
    'spesa-togli': () => { cambiaSpesa({ tipo: 'tolto', k: S.foglio.k }); chiudiFoglio(); },
    'spesa-reparto': v => { S.spesaReparto = S.spesaReparto === v ? '' : v; },
    'spesa-sync': () => { apriFoglio({ tipo: 'spesasync' }); return false; },
    'spesa-cartella': () => { A.scegliCartellaSpesa(); return false; },
    'spesa-con-i-dati': () => { spostaSpesa(''); disegnaFoglio(); },
    'spesa-usa-ortix': () => { spostaSpesa(`${statoCentro().percorso}/Spesa`); disegnaFoglio(); },
    'spesa-centro': v => { if (!A.centroChiedi(v)) avvisa('Ortix non riesce ad aprirlo: aggiornalo e riprova.'); return false; },
};
