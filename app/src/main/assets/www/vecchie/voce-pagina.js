// Tradotta da ../voce-pagina.js con strumenti/vecchie.mjs: non modificare a mano. sha256 b301298c50597074cbb5d3efb566a93f4dd6ff157f7ea6c938749ac519d6f278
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
const A = window.Archivio;
const demo = null;
const leggiLocale = (k, def) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? def : JSON.parse(v);
  } catch (e) {
    return def;
  }
};
const scriviLocale = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch (e) {
  }
};
const esc = (s) => String(s != null ? s : "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
let messaggio = "";
const avvisa = (testo) => {
  messaggio = testo;
};
let ultimo = null;
const pronta = () => leggiLocale("bilancio.avviato", false) && A.permesso() && !!A.spesaCartella() && !A.spesaNonVa(A.spesaCartella());
function mostra(corpo, { parla = true } = {}) {
  const nota = messaggio ? `<p class="errore">${esc(messaggio)}</p>` : "";
  messaggio = "";
  document.getElementById("voce").innerHTML = `<h2>Spesa</h2>${corpo}${nota}
        ${parla ? '<button class="bottone secondario" data-az="parla">Parla</button>' : ""}
        <button class="bottone" data-az="chiudi">Chiudi</button>`;
}
const elenco = (voci) => voci.map((v) => esc(v.nome)).join(", ");
function mostraEsito(e) {
  const righe = [
    e.testo && `<p class="nota">Ho capito: «${esc(e.testo)}»</p>`,
    e.aggiunti.length && `<p><b>Aggiunto:</b> ${elenco(e.aggiunti.map((a) => a.cera ? { nome: `${a.nome} (c’era già)` } : a))}</p>`,
    e.tolti.length && `<p><b>Tolto:</b> ${elenco(e.tolti)}</p>`,
    ...e.ambigui.map((a) => `<p>«${esc(a.nome)}» può essere più cose, non ho tolto niente. Quale?</p><div class="chips a-capo">${a.tra.map((v) => `<button class="chip" data-az="togli" data-val="${esc(v.k)}">${esc(v.nome)}</button>`).join("")}</div>`),
    e.nonTrovati.length && `<p>Non è in lista: ${esc(e.nonTrovati.join(", "))}</p>`,
    e.errore && `<p class="errore">${esc(e.errore)}</p>`
  ].filter(Boolean);
  if (!e.aggiunti.length && !e.tolti.length && !e.ambigui.length && !e.nonTrovati.length && !e.errore) {
    righe.push("<p>Non ho sentito niente da aggiungere o togliere.</p>");
  }
  if (e.aggiunti.length || e.tolti.length)
    righe.push('<button class="bottone secondario" data-az="annulla">Annulla</button>');
  mostra(righe.join(""));
}
function scrittura(perche) {
  mostra(`<p class="nota">${esc(perche)}</p>
        <div class="campo"><input id="scritto" placeholder="aggiungi latte e pane" autocomplete="off" aria-label="Comando"></div>
        <button class="bottone secondario" data-az="scritto">Fai</button>`, { parla: false });
}
const comando = (testo) => {
  ultimo = Voce.esegui(testo);
  mostraEsito(ultimo);
};
window.sentito = (testo) => {
  if (!pronta())
    return mostra("<p>Apri prima Ortix Bilancio e prepara la scheda Spesa.</p>", { parla: false });
  if (testo)
    comando(testo);
  else
    mostra("<p>Non ho sentito niente.</p>");
};
window.senzaRiconoscitore = () => scrittura("Su questo telefono non c’è un riconoscimento vocale. Scrivi qui, o usa il microfono della tastiera.");
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-az]");
  if (!b)
    return;
  const { az, val } = b.dataset;
  if (az === "chiudi")
    window.Finestra.chiudi();
  if (az === "parla")
    window.Finestra.ascolta();
  if (az === "scritto")
    comando(document.getElementById("scritto").value);
  if (az === "annulla" && Voce.annulla(ultimo)) {
    ultimo = null;
    mostra("<p>Annullato: la lista è tornata com’era.</p>");
  } else if (az === "annulla")
    mostra("");
  if (az === "togli") {
    const voce = Spesa.lista(leggiSpesa().voci).da.find((v) => v.k === val);
    if (voce && cambiaSpesa({ tipo: "tolto", k: val })) {
      ultimo = __spreadProps(__spreadValues({}, ultimo), { ambigui: ultimo.ambigui.filter((a) => !a.tra.some((v) => v.k === val)), tolti: [...ultimo.tolti, voce] });
    }
    mostraEsito(ultimo);
  }
});
