// Tradotta da ../spesa.js con strumenti/vecchie.mjs: non modificare a mano. sha256 44a967d4e6092a56b70d87a26767bc90bf42727326c7fbc17b5b81569ebc4546
"use strict";
var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
const Spesa = (() => {
  const FILE = /^spesa-[a-z0-9]+(\.sync-conflict-[A-Za-z0-9-]+)?\.json$/;
  const chiave = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, " ").replace(/\s+/g, " ").trim();
  const pulito = (s) => {
    const t = String(s || "").replace(/\s+/g, " ").trim().slice(0, 60);
    return t.charAt(0).toUpperCase() + t.slice(1);
  };
  let nomi = null;
  const tuttiINomi = () => nomi || (nomi = CATALOGO.flatMap((p) => [p.nome, ...p.altri].map((n) => ({ k: chiave(n), p }))).sort((a, b) => b.k.length - a.k.length));
  function prodotto(nome) {
    var _a;
    const k = chiave(nome);
    return ((_a = tuttiINomi().find((x) => x.k === k) || tuttiINomi().find((x) => k.startsWith(`${x.k} `))) == null ? void 0 : _a.p) || null;
  }
  function suggerimenti(testo, max = 5) {
    const k = chiave(testo);
    if (!k)
      return [];
    const trovati = [prodotto(testo)];
    for (const x of tuttiINomi())
      if (x.k.startsWith(k))
        trovati.push(x.p);
    for (const x of tuttiINomi())
      if (k.length > 2 && x.k.includes(` ${k}`))
        trovati.push(x.p);
    return [...new Set(trovati.filter(Boolean))].slice(0, max);
  }
  function leggiFile(testo) {
    const j = JSON.parse(testo);
    if ((j == null ? void 0 : j.versione) !== 1 || !j.voci || typeof j.voci !== "object")
      throw new Error("formato sconosciuto");
    return j;
  }
  const piuNuovo = (a, b, campi) => {
    if (!a)
      return b;
    for (const c of campi)
      if (a[c] !== b[c])
        return a[c] > b[c] ? a : b;
    return a;
  };
  function unisci(file) {
    const voci = /* @__PURE__ */ new Map();
    for (const f of file) {
      for (const [k, v] of Object.entries(f.voci)) {
        const x = voci.get(k) || voci.set(k, { aggiunte: /* @__PURE__ */ new Map(), chiuse: /* @__PURE__ */ new Map(), categoria: null }).get(k);
        for (const [tag, a] of Object.entries(v.aggiunte || {}))
          x.aggiunte.set(tag, piuNuovo(x.aggiunte.get(tag), a, ["t", "nome"]));
        for (const [tag, c] of Object.entries(v.chiuse || {}))
          x.chiuse.set(tag, piuNuovo(x.chiuse.get(tag), c, ["t", "come"]));
        if (v.categoria)
          x.categoria = piuNuovo(x.categoria, v.categoria, ["t", "d", "v"]);
      }
    }
    return voci;
  }
  const ultimaChiusura = (x) => {
    var _a;
    return (_a = [...x.chiuse].filter(([tag, c]) => c.come !== "annullato" && x.aggiunte.has(tag)).sort(([ta, a], [tb, b]) => a.t - b.t || (ta < tb ? -1 : 1)).at(-1)) == null ? void 0 : _a[1];
  };
  function lista(voci) {
    var _a;
    const da = [], presi = [];
    const ultimo = (coppie) => coppie.sort(([ta, a], [tb, b]) => a.t - b.t || (ta < tb ? -1 : 1)).at(-1);
    for (const [k, x] of voci) {
      const aperte = [...x.aggiunte].filter(([tag]) => !x.chiuse.has(tag));
      const nominata = ultimo(aperte.length ? aperte : [...x.aggiunte]);
      if (!nominata)
        continue;
      const nome = String(nominata[1].nome), p = prodotto(nome);
      const scelta = (_a = x.categoria) == null ? void 0 : _a.v;
      const voce = {
        k,
        nome,
        categoria: Object.hasOwn(CATEGORIE, scelta || "") ? scelta : (p == null ? void 0 : p.categoria) || "altro",
        icona: (p == null ? void 0 : p.icona) || "borsa"
      };
      const chiusa = ultimaChiusura(x);
      if (aperte.length) {
        if (chiusa && aperte.every(([, a]) => a.visto < chiusa.t))
          voce.dubbio = chiusa.come;
        da.push(voce);
        continue;
      }
      if ((chiusa == null ? void 0 : chiusa.come) === "preso")
        presi.push(__spreadProps(__spreadValues({}, voce), { quando: chiusa.t }));
    }
    da.sort((a, b) => a.k.localeCompare(b.k));
    presi.sort((a, b) => b.quando - a.quando || a.k.localeCompare(b.k));
    return { da, presi };
  }
  function adesso(voci) {
    let t = Date.now();
    for (const x of voci.values()) {
      for (const v of [...x.aggiunte.values(), ...x.chiuse.values(), ...x.categoria ? [x.categoria] : []])
        if (v.t >= t)
          t = v.t + 1;
    }
    return t;
  }
  function cambia(mio, voci, dispositivo, op) {
    var _a, _b;
    const t = adesso(voci);
    const k = (_a = op.k) != null ? _a : chiave(op.nome);
    if (!k)
      return mio;
    const nuovo = { versione: 1, voci: Object.assign(/* @__PURE__ */ Object.create(null), mio.voci) };
    const prima = Object.hasOwn(nuovo.voci, k) ? nuovo.voci[k] : {};
    const v = __spreadProps(__spreadValues({}, prima), { aggiunte: __spreadValues({}, prima.aggiunte), chiuse: __spreadValues({}, prima.chiuse) });
    if (op.tipo === "aggiungi") {
      const x = voci.get(k);
      v.aggiunte[`${dispositivo}.${t}`] = { t, nome: pulito(op.nome), visto: x && ((_b = ultimaChiusura(x)) == null ? void 0 : _b.t) || 0 };
    }
    if (op.tipo === "annulla")
      v.chiuse[op.tag] = { t, come: "annullato" };
    if (op.tipo === "preso" || op.tipo === "tolto") {
      const x = voci.get(k);
      if (x)
        for (const tag of x.aggiunte.keys()) {
          if (!x.chiuse.has(tag) || op.tipo === "tolto" && x.chiuse.get(tag).come === "preso")
            v.chiuse[tag] = { t, come: op.tipo };
        }
    }
    if (op.categoria)
      v.categoria = { v: op.categoria, t, d: dispositivo };
    nuovo.voci[k] = v;
    return nuovo;
  }
  return { FILE, chiave, pulito, prodotto, suggerimenti, leggiFile, unisci, lista, cambia };
})();
function idDispositivo() {
  let id = leggiLocale("bilancio.spesaId", "");
  if (!id)
    scriviLocale("bilancio.spesaId", id = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join(""));
  return id;
}
const nomeMio = () => `spesa-${idDispositivo()}.json`;
function leggiSpesa(dove) {
  const esito = { file: [], letti: [], voci: /* @__PURE__ */ new Map(), errore: "", mio: { versione: 1, voci: {} }, mioRotto: false };
  const elenco = dove == null ? A.spesaElenco() : A.spesaElencoIn(dove);
  if (elenco == null)
    return __spreadProps(__spreadValues({}, esito), { errore: "Non riesco a leggere la cartella della spesa.", mioRotto: true });
  for (const nome of JSON.parse(elenco).filter((n) => Spesa.FILE.test(n)).sort()) {
    try {
      const f = Spesa.leggiFile(dove == null ? A.spesaLeggi(nome) : A.spesaLeggiIn(dove, nome));
      esito.file.push(f);
      esito.letti.push(nome);
      if (nome === nomeMio())
        esito.mio = f;
    } catch (e) {
      if (nome === nomeMio())
        esito.mioRotto = true;
      esito.errore = `Il file ${nome} non si legge: l’ho lasciato com’è.`;
    }
  }
  esito.voci = Spesa.unisci(esito.file);
  return esito;
}
function scriviMio(f) {
  const errore = A.spesaScrivi(nomeMio(), JSON.stringify(f) + "\n");
  if (errore)
    throw new Error(errore);
}
function cambiaSpesa(op) {
  const s = leggiSpesa();
  try {
    if (s.mioRotto)
      throw new Error(s.errore);
    scriviMio(Spesa.cambia(s.mio, s.voci, idDispositivo(), op));
  } catch (e) {
    avvisa(e.message);
    return false;
  }
  return true;
}
const copiaMia = () => new RegExp(`^spesa-${idDispositivo()}\\.sync-conflict-[A-Za-z0-9-]+\\.json$`);
function riordinaSpesa() {
  const s = leggiSpesa(), copie = s.letti.filter((n) => copiaMia().test(n));
  if (!copie.length || s.mioRotto)
    return;
  const mie = copie.map((n) => Spesa.leggiFile(A.spesaLeggi(n)));
  const tutto = Spesa.unisci([s.mio, ...mie]);
  try {
    scriviMio(inUnFile(tutto));
  } catch (e) {
    avvisa(e.message);
    return;
  }
  if (!contiene(Spesa.unisci([leggiSpesa().mio]), tutto))
    return;
  for (const n of copie)
    A.spesaRimuovi(A.spesaCartella(), n);
}
function inUnFile(voci) {
  const out = /* @__PURE__ */ Object.create(null);
  for (const [k, x] of voci) {
    out[k] = __spreadValues({ aggiunte: Object.fromEntries(x.aggiunte), chiuse: Object.fromEntries(x.chiuse) }, x.categoria ? { categoria: x.categoria } : {});
  }
  return { versione: 1, voci: out };
}
function contiene(tutto, parte) {
  return [...parte].every(([k, x]) => {
    var _a;
    const y = tutto.get(k);
    return !!y && [...x.aggiunte.keys()].every((t) => y.aggiunte.has(t)) && [...x.chiuse.keys()].every((t) => y.chiuse.has(t)) && (!x.categoria || ((_a = y.categoria) == null ? void 0 : _a.t) >= x.categoria.t);
  });
}
function statoCentro() {
  var _a;
  try {
    return JSON.parse(((_a = A.centroStato) == null ? void 0 : _a.call(A)) || "null");
  } catch (e) {
    return null;
  }
}
function vecchiPosti() {
  var _a;
  const ortix = (_a = statoCentro()) == null ? void 0 : _a.percorso;
  const posti = [`${A.cartella()}/Spesa`, ortix && `${ortix}/Spesa`, ...leggiLocale("bilancio.spesaVecchie", [])];
  return [...new Set(posti.filter((p) => p && p !== A.spesaCartella() && A.spesaNonVa(p)))];
}
function assorbiSpesa() {
  if (demo || A.spesaNonVa(A.spesaCartella()))
    return;
  riordinaSpesa();
  const arrivati = vecchiPosti().flatMap((p) => leggiSpesa(p).file);
  if (!arrivati.length)
    return;
  const s = leggiSpesa();
  if (s.errore && s.mioRotto)
    return;
  if (contiene(s.voci, Spesa.unisci(arrivati)))
    return;
  try {
    scriviMio(inUnFile(Spesa.unisci([...arrivati, s.mio])));
  } catch (e) {
    avvisa(e.message);
  }
}
function spostaSpesa(dest) {
  const no = A.spesaNonVa(dest);
  if (no)
    return no;
  const origine = A.spesaCartella();
  if (dest === origine)
    return "";
  const fonti = [origine, ...vecchiPosti()].filter(Boolean).map((p) => __spreadValues({ p }, leggiSpesa(p)));
  const arrivo = leggiSpesa(dest);
  if (arrivo.mioRotto)
    return arrivo.errore;
  const tutto = Spesa.unisci([...fonti.flatMap((f) => f.file), ...arrivo.file]);
  if (tutto.size) {
    const errore = A.spesaScriviIn(dest, nomeMio(), JSON.stringify(inUnFile(tutto)) + "\n");
    if (errore)
      return errore;
    if (!contiene(leggiSpesa(dest).voci, tutto))
      return "La copia non torna uguale: non ho spostato né tolto niente.";
  }
  A.impostaCartellaSpesa(dest);
  if (origine && A.spesaNonVa(origine)) {
    scriviLocale("bilancio.spesaVecchie", [.../* @__PURE__ */ new Set([...leggiLocale("bilancio.spesaVecchie", []), origine])]);
  }
  const mio = new RegExp(`^spesa-${idDispositivo()}(\\.sync-conflict-[A-Za-z0-9-]+)?\\.json$`);
  for (const f of fonti) {
    if (A.spesaNonVa(f.p))
      for (const nome of f.letti.filter((n) => mio.test(n)))
        A.spesaRimuovi(f.p, nome);
  }
  return "";
}
function descriviSync() {
  if (demo)
    return { testo: "Demo: la lista resta in memoria", classe: "" };
  if (A.spesaNonVa(A.spesaCartella()))
    return { testo: "Salvata sul telefono · la cartella è da cambiare", classe: "attesa" };
  return { testo: "Salvata sul telefono · la porta altrove Ortix o Syncthing", classe: "" };
}
const icona = (nome) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONE[nome] || ICONE.borsa}</svg>`;
function avvisoPosto() {
  const no = !demo && A.spesaNonVa(A.spesaCartella());
  return no ? `<div class="scheda avviso-posto"><p class="nota"><b>La spesa va in una cartella a parte.</b> ${esc(no)}</p>
        <button class="bottone" data-az="spesa-sposta">Spostala</button></div>` : "";
}
function vistaSpesa() {
  assorbiSpesa();
  const s = leggiSpesa(), { da, presi } = Spesa.lista(s.voci);
  S.spesaFirma = firmaSpesa(s);
  const sync = descriviSync();
  const gruppi = Object.entries(CATEGORIE).map(([k, nome]) => {
    const voci = da.filter((v) => v.categoria === k);
    return voci.length ? `<h3 class="reparto">${nome}</h3><ul class="lista-spesa">${voci.map((v) => `<li>
            <button class="prendi" data-az="spesa-preso" data-val="${esc(v.k)}" aria-label="Preso: ${esc(v.nome)}"><i></i>${icona(v.icona)}<span>${esc(v.nome)}</span></button>
            <button class="icona piccola" data-az="spesa-voce" data-val="${esc(v.k)}" aria-label="Modifica ${esc(v.nome)}">⋯</button></li>`).join("")}</ul>` : "";
  }).join("");
  return `
        <button class="stato-sync ${sync.classe}" data-az="spesa-sync">${esc(sync.testo)}</button>
        ${s.errore ? `<p class="errore">${esc(s.errore)}</p>` : ""}
        ${avvisoPosto()}
        ${da.filter((v) => v.dubbio).map(htmlDubbio).join("")}
        <div class="campo aggiungi-spesa">
            <input data-campo="spesa" value="${esc(S.spesaTesto || "")}" placeholder="Cosa serve?" enterkeyhint="done" autocomplete="off" aria-label="Prodotto da aggiungere">
            <button class="detta" data-az="spesa-detta" aria-label="Detta a voce">${icona("microfono")}</button>
            <button data-az="spesa-scritto" aria-label="Aggiungi">+</button>
        </div>
        <div id="suggerimenti" class="chips a-capo">${htmlSuggerimenti()}</div>
        ${gruppi || '<p class="nota vuota">La lista è vuota: scrivi qui sopra, o scegli dal catalogo.</p>'}
        ${presi.length ? `<h3 class="reparto">Presi di recente</h3><div class="chips a-capo presi">${presi.slice(0, 12).map((v) => `<button class="chip" data-az="spesa-aggiungi" data-val="${esc(v.nome)}" aria-label="Rimetti in lista ${esc(v.nome)}">${icona(v.icona)}${esc(v.nome)}</button>`).join("")}</div>` : ""}
        <h3 class="reparto">Catalogo</h3>
        ${Object.entries(CATEGORIE).filter(([k]) => k !== "altro").map(([k, nome]) => `<div class="reparto-catalogo">
            <button data-az="spesa-reparto" data-val="${k}" aria-expanded="${S.spesaReparto === k}">${nome}<span>${S.spesaReparto === k ? "▾" : "▸"}</span></button>
            ${S.spesaReparto === k ? `<div class="catalogo">${CATALOGO.filter((p) => p.categoria === k).map((p) => `<button data-az="spesa-aggiungi" data-val="${esc(p.nome)}" class="${da.some((v) => v.k === Spesa.chiave(p.nome)) ? "in-lista" : ""}">${icona(p.icona)}<span>${esc(p.nome)}</span></button>`).join("")}</div>` : ""}
        </div>`).join("")}
    `;
}
function htmlDubbio(v) {
  const che = v.dubbio === "preso" ? "è stato preso" : "è stato tolto";
  return `<div class="scheda dubbio-spesa"><p><b>${esc(v.nome)}</b> ${che} su un telefono, ma richiesto da un altro che non lo sapeva. Serve?</p>
        <div><button class="bottone" data-az="spesa-serve" data-val="${esc(v.k)}">Serve</button>
        <button class="bottone secondario" data-az="spesa-non-serve" data-val="${esc(v.k)}">Toglilo</button></div></div>`;
}
function htmlSuggerimenti() {
  var _a;
  const testo = Spesa.pulito(S.spesaTesto);
  if (!testo)
    return "";
  const prodotti = Spesa.suggerimenti(testo);
  const uguale = prodotti.some((p) => Spesa.chiave(p.nome) === Spesa.chiave(testo));
  return (uguale ? "" : `<button class="chip attivo" data-az="spesa-scritto">${icona((_a = Spesa.prodotto(testo)) == null ? void 0 : _a.icona)}Aggiungi «${esc(testo)}»</button>`) + prodotti.map((p) => `<button class="chip" data-az="spesa-aggiungi" data-val="${esc(p.nome)}">${icona(p.icona)}${esc(p.nome)}</button>`).join("");
}
function firmaSpesa(s) {
  return JSON.stringify([Spesa.lista(s.voci), s.errore]);
}
function guardaSpesa() {
  if (!pronto() || S.tab !== "spesa" || S.foglio)
    return;
  disegna();
}
function foglioVoce(f) {
  const { da } = Spesa.lista(leggiSpesa().voci);
  const v = da.find((x) => x.k === f.k);
  if (!v)
    return `<h2>Non è più in lista<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>`;
  return `
        <h2>${esc(v.nome)}<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <div class="campo"><label>Reparto</label><div class="chips a-capo">${Object.entries(CATEGORIE).map(([k, nome]) => `<button class="chip${k === v.categoria ? " attivo" : ""}" data-az="spesa-categoria" data-val="${k}">${nome}</button>`).join("")}</div></div>
        <button class="bottone pericolo" data-az="spesa-togli">Togli dalla lista</button>
    `;
}
function foglioSpesaSync() {
  const cartella = A.spesaCartella(), no = !demo && A.spesaNonVa(cartella);
  return `
        <h2>Cartella della spesa<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        <p class="nota">${esc(descriviSync().testo)}</p>
        <p class="nota"><code>${esc(cartella)}</code></p>
        ${no ? `<p class="errore">${esc(no)}</p><button class="bottone" data-az="spesa-sposta">Spostala</button>` : `<p class="nota">Per condividerla, in Ortix o in Syncthing aggiungi una cartella nuova, scegli proprio questa e condividi solo quella.</p>
        <p class="nota"><b>Chi la riceve può vedere e modificare tutta la lista</b>: Syncthing non ha permessi per singola persona.</p>`}
        <p class="nota">La cartella di Ortix Bilancio, con conti, spese e bitcoin, resta separata. Ogni telefono scrive solo il suo file, e le modifiche fatte senza rete si riuniscono da sole.</p>
        <button class="bottone secondario" data-az="spesa-cartella">Scegli un’altra cartella</button>
    `;
}
function foglioSpesaSposta() {
  const dest = A.spesaProposta();
  return `
        <h2>Spostare la spesa?<button class="icona" data-az="chiudi" aria-label="Chiudi">✕</button></h2>
        ${dest ? `<p class="nota">Copio la lista in <code>${esc(dest)}</code>, controllo che ci sia tutta e solo dopo tolgo il file di questo telefono da dov’è ora.</p>
        <p class="nota">I file scritti da altri telefoni restano dove sono, e le novità che arrivano lì le unisco alla lista. Quei telefoni vedranno le tue modifiche solo quando avranno anche loro la cartella a parte.</p>
        <button class="bottone" data-az="spesa-sposta-ok">Sposta</button>` : '<p class="nota">Scegli una cartella vuota, fuori da quella di Ortix Bilancio.</p>'}
        <button class="bottone secondario" data-az="spesa-cartella">Scegli un’altra cartella</button>
    `;
}
function aggiungiSpesa(nome) {
  if (!Spesa.chiave(nome) || !cambiaSpesa({ tipo: "aggiungi", nome }))
    return false;
  S.spesaTesto = "";
  avvisa(`In lista: ${Spesa.pulito(nome)}`);
  return true;
}
const azioniSpesa = {
  "spesa-scritto": () => aggiungiSpesa(S.spesaTesto),
  "spesa-aggiungi": (v) => aggiungiSpesa(v),
  "spesa-preso": (v) => cambiaSpesa({ tipo: "preso", k: v }),
  "spesa-serve": (v) => {
    const voce = Spesa.lista(leggiSpesa().voci).da.find((x) => x.k === v);
    if (voce)
      cambiaSpesa({ tipo: "aggiungi", k: v, nome: voce.nome });
  },
  "spesa-non-serve": (v) => cambiaSpesa({ tipo: "tolto", k: v }),
  "spesa-detta": () => {
    A.detta();
    return false;
  },
  "spesa-voce": (v) => {
    apriFoglio({ tipo: "voce", k: v });
    return false;
  },
  "spesa-categoria": (v) => {
    cambiaSpesa({ tipo: "categoria", k: S.foglio.k, categoria: v });
    chiudiFoglio();
  },
  "spesa-togli": () => {
    cambiaSpesa({ tipo: "tolto", k: S.foglio.k });
    chiudiFoglio();
  },
  "spesa-reparto": (v) => {
    S.spesaReparto = S.spesaReparto === v ? "" : v;
  },
  "spesa-sync": () => {
    apriFoglio({ tipo: "spesasync" });
    return false;
  },
  "spesa-cartella": () => {
    A.scegliCartellaSpesa();
    return false;
  },
  "spesa-sposta": () => {
    apriFoglio({ tipo: "spesasposta" });
    return false;
  },
  "spesa-sposta-ok": () => {
    const no = spostaSpesa(A.spesaProposta());
    chiudiFoglio();
    avvisa(no || "La spesa ora è in una cartella a parte");
  }
};
