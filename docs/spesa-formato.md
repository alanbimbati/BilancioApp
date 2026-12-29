# La cartella della spesa: come un'altra app Ortix può aggiungere o togliere una voce

Descrive il formato letto e scritto da Ortix Bilancio 1.16 (`app/src/main/assets/www/spesa.js`).
Un'altra app partecipa come **un telefono in più**, con accesso alla sola cartella della spesa
(di norma `Ortix/Spesa`): non le servono, e non deve toccare, le cartelle delle finanze.

## I file

- Ogni partecipante scrive **solo il proprio** `spesa-<id>.json`. `<id>` è fatto di `a-z0-9`, si sceglie
  a caso la prima volta (es. 12 cifre esadecimali) e poi resta quello.
- La lista è l'unione di tutti i file `spesa-<id>.json`, comprese le copie
  `spesa-<id>.sync-conflict-….json` di Syncthing. L'ordine non conta.
- Si scrive in modo atomico: un file temporaneo con il nome che inizia con `.`, poi rinomina.
  Nella cartella non vanno altri file visibili, altrimenti l'app la rifiuta.
- Un file che non si legge o con `versione` diversa da 1 va ignorato, mai sovrascritto né cancellato.

```json
{"versione": 1, "voci": {
  "latte": {
    "aggiunte": {"3f9a0c.1798500000000": {"t": 1798500000000, "nome": "Latte", "visto": 0}},
    "chiuse":   {"b771e2.1798400000000": {"t": 1798500100000, "come": "preso"}},
    "categoria": {"v": "latticini", "t": 1798500000000, "d": "3f9a0c"}
  }
}}
```

- **Chiave** della voce: il nome in forma NFD senza segni diacritici, minuscolo, apostrofi resi
  spazio, spazi ripetuti ridotti a uno, senza spazi ai lati («Caffè» → `caffe`).
- **`nome`**: quello da mostrare, al massimo 60 caratteri, iniziale maiuscola.
- **`t`**: millisecondi Unix, ma sempre maggiore di ogni `t` già letto per la lista: se l'orologio
  è indietro, si usa il massimo letto più uno.
- **`categoria`** è facoltativa; vale quella con `t` più recente.

## Aggiungere

1. Leggere tutti i file e unirli.
2. Nel proprio file, sotto la chiave, inserire in `aggiunte` un'etichetta nuova `<id>.<t>` con
   `{t, nome, visto}`. `visto` è il `t` della chiusura più recente di quella voce, `annullato`
   escluse; `0` se non ce ne sono.

`visto` serve a riconoscere le scelte opposte: se qualcuno toglie un prodotto mentre un altro, senza
saperlo, lo richiede, la voce resta in lista e Ortix Bilancio chiede alla persona che cosa vale.

## Togliere

1. Leggere tutti i file e unirli.
2. Nel proprio file, sotto la chiave, mettere in `chiuse` **tutte le etichette di `aggiunte` viste**
   e non ancora chiuse (o chiuse come `preso`), ognuna con `{t, come: "tolto"}`. L'etichetta è quella
   dell'aggiunta, anche se scritta da un altro. `come: "preso"` significa comprato.

`come: "annullato"` ritira la sola aggiunta che si è appena fatta.

Una voce è **da comprare** finché almeno una sua etichetta di `aggiunte` non compare in nessun
`chiuse`. Niente si cancella dai file: togliere è aggiungere una chiusura.
