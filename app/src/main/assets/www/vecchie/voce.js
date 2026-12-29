// Tradotta da ../voce.js con strumenti/vecchie.mjs: non modificare a mano. sha256 001827b034ec9bd3275c8fe6f1e18b7f20cb0dec22e3e4597abb0936751a6977
"use strict";
const Voce = (() => {
  const VERBI = /\b(non (?:mi |ci )?(?:serve|servono) pi[uù]|aggiungi(?:amo|ere)?|metti(?:amo)?|mettere|compra(?:re)?|segna(?:re)?|inserisci|(?:mi |ci )?(?:serve|servono)|ci (?:vuole|vogliono)|manca|mancano|togli(?:amo|ere)?|leva(?:re)?|rimuovi|cancella(?:re)?|elimina(?:re)?)(?![A-Za-z\u00C0-\u024F])/gu;
  const TOGLIE = /^(non |togli|leva|rimuovi|cancella|elimina)/;
  const DOVE = /(^|\s)(?:(?:alla|nella|dalla|in|sulla|la)\s+)?(?:mia\s+|nostra\s+)?lista(?:\s+della\s+spesa)?(?![A-Za-z\u00C0-\u024F])|(^|\s)(?:alla|dalla|nella|sulla)\s+spesa(?![A-Za-z\u00C0-\u024F])/gu;
  const DAVANTI = /^(?:(?:per favore|per piacere|anche|pure|ancora|poi)\s+|(?:un po'? di|un po' di|del|dello|della|dei|degli|delle|il|lo|la|i|gli|le)\s+|(?:dell|l)'\s*|(?:un|uno|una)\s+(?!(?:chilo|kg|litro|etto|mezzo|pacco|pacchetto|bottiglia|confezione|scatola|barattolo|vasetto|sacchetto|rotolo|po)(?![A-Za-z\u00C0-\u024F]))|un'\s*)/u;
  const DIETRO = /\s+(?:per favore|per piacere|grazie|anche|pure)$/u;
  function nomiIn(pezzo) {
    return pezzo.replace(DOVE, " ").split(/,|;|\s(?:e|ed|poi)\s/u).map((n) => {
      let t = n.replace(/\s+/g, " ").trim();
      for (let prima = ""; prima !== t; ) {
        prima = t;
        t = t.replace(DAVANTI, "").replace(DIETRO, "").trim();
      }
      return t;
    }).filter((n) => /[A-Za-z\u00C0-\u024F]/u.test(n) && !/^(e|ed|poi|per favore|grazie)$/.test(n)).slice(0, 20);
  }
  function comandi(testo) {
    const t = ` ${String(testo || "").toLowerCase().replace(/’/g, "'").replace(/[.!?:«»"]/g, " ").replace(/\s+/g, " ")} `;
    const out = [];
    let tipo = "aggiungi", da = 0;
    const fino = (a) => {
      for (const nome of nomiIn(` ${t.slice(da, a)} `.replace(/\s+/g, " ")))
        out.push({ tipo, nome });
    };
    for (const m of t.matchAll(VERBI)) {
      fino(m.index);
      tipo = TOGLIE.test(m[1]) ? "togli" : "aggiungi";
      da = m.index + m[0].length;
    }
    fino(t.length);
    return out;
  }
  function trova(da, nome) {
    var _a;
    const k = Spesa.chiave(nome);
    const uguale = da.filter((v) => v.k === k);
    if (uguale.length)
      return uguale;
    const p = (_a = Spesa.prodotto(nome)) == null ? void 0 : _a.nome;
    return da.filter((v) => {
      var _a2;
      return ` ${v.k} `.includes(` ${k} `) || p && ((_a2 = Spesa.prodotto(v.nome)) == null ? void 0 : _a2.nome) === p;
    });
  }
  function esegui(testo) {
    const esito = { testo: String(testo || "").trim(), aggiunti: [], tolti: [], nonTrovati: [], ambigui: [], errore: "" };
    for (const { tipo, nome } of comandi(testo)) {
      const s = leggiSpesa();
      const { da } = Spesa.lista(s.voci);
      try {
        if (s.mioRotto)
          throw new Error(s.errore);
        if (tipo === "aggiungi") {
          const k = Spesa.chiave(nome);
          const nuovo = Spesa.cambia(s.mio, s.voci, idDispositivo(), { tipo, nome });
          const tag = Object.keys(nuovo.voci[k].aggiunte).find((x) => {
            var _a, _b;
            return !((_b = (_a = s.mio.voci[k]) == null ? void 0 : _a.aggiunte) == null ? void 0 : _b[x]);
          });
          scriviMio(nuovo);
          esito.aggiunti.push({ k, tag, nome: Spesa.pulito(nome), cera: da.some((v) => v.k === k) });
        } else {
          const trovate = trova(da, nome);
          if (!trovate.length)
            esito.nonTrovati.push(Spesa.pulito(nome));
          else if (trovate.length > 1)
            esito.ambigui.push({ nome: Spesa.pulito(nome), tra: trovate.map((v) => ({ k: v.k, nome: v.nome })) });
          else {
            scriviMio(Spesa.cambia(s.mio, s.voci, idDispositivo(), { tipo: "tolto", k: trovate[0].k }));
            esito.tolti.push({ k: trovate[0].k, nome: trovate[0].nome });
          }
        }
      } catch (e) {
        esito.errore = e.message;
        break;
      }
    }
    return esito;
  }
  function annulla(esito) {
    for (const a of esito.aggiunti)
      if (!cambiaSpesa({ tipo: "annulla", k: a.k, tag: a.tag }))
        return false;
    for (const v of esito.tolti)
      if (!cambiaSpesa({ tipo: "aggiungi", k: v.k, nome: v.nome }))
        return false;
    return true;
  }
  return { comandi, trova, esegui, annulla };
})();
