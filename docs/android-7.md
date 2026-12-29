# Android 7 e WebView vecchie (1.17.1)

## Perché

Ortix Bilancio deve partire anche su un telefono con Android 7 (API 25) senza Google, dove la WebView
di sistema è ferma alla versione 55. Fino alla 1.17 l'app chiedeva Android 8 e le pagine usavano
JavaScript e CSS che quella WebView non capisce: lo schermo restava vuoto.

## Cosa cambia

- `minSdk` 25. Il codice Java non usa più `java.nio.file` (arrivato con Android 8): letture, confronti
  e spostamenti passano da `java.io`, con le stesse garanzie (mai sovrascrivere, mai cancellare).
- Icona: sotto Android 8 non esistono le icone adattive; c'è un disegno uguale in
  `res/mipmap-anydpi/ic_launcher.xml`.
- Le pagine restano scritte come prima, in `assets/www/`. Accanto c'è una copia tradotta per le
  WebView vecchie in `assets/www/vecchie/`, prodotta da `strumenti/vecchie.mjs` (esbuild, bersaglio
  Chrome 55) e tenuta nel repository: la build Android non ha bisogno di Node.
- `avvio.js` sceglie quale copia caricare. Carica la pagina di sempre se la WebView capisce ciò che
  la pagina usa (`?.`, `||=`, `Object.hasOwn`, `Array.prototype.at`); altrimenti carica la copia
  tradotta, `vecchie/aiuti.js` (le funzioni che mancano) e `vecchie/vecchie.css` (impaginazione senza
  griglie e senza `gap`).

## Criteri di accettazione

1. Su Android recente con WebView aggiornata vengono caricati gli stessi file della 1.17: nessuna
   differenza di comportamento né di aspetto.
2. Su Android 7 con WebView 55 l'app si installa, parte, chiede il permesso ai file col dialogo di
   sistema, crea `Ortix/Bilancio`, mostra la home, permette di aggiungere un movimento e lo ritrova
   dopo un riavvio; la lista della spesa si apre e accetta una voce.
3. Le prove automatiche girano su entrambe le copie delle pagine (`node --test` e
   `PAGINE=vecchie node --test`) e una prova fallisce se la copia tradotta non corrisponde più alle
   sorgenti.
4. Nessun permesso nuovo. Stessa firma.

## Dopo ogni modifica alle pagine

    ESBUILD=/percorso/di/esbuild node strumenti/vecchie.mjs
    node --test && PAGINE=vecchie node --test

`strumenti/vecchie.mjs` non scarica niente: usa l'esbuild che gli si indica (provato con 0.19.2).
Prima di tradurre sostituisce le classi Unicode delle espressioni regolari (`\p{L}`, `\p{M}`), che
Chrome 55 non conosce, con gli intervalli latini equivalenti per l'italiano.

## Cosa resta ridotto sulle WebView vecchie

- Import da file Excel (`.xlsx`): serve `DecompressionStream`, che manca; l'app lo dice e chiede un
  CSV. L'import da CSV funziona.
- La testata non resta ferma in alto mentre si scorre (`position: sticky` arriva con Chrome 56).
- Tastiera: per gli importi compare la tastiera completa invece di quella numerica (`inputmode`).
- Dettatura della spesa: solo le lettere latine sono riconosciute come parole.
- Spaziature leggermente diverse dove la pagina moderna usa griglie.
- Il segno ₿ non esiste nei caratteri di Android 7: la copia tradotta mostra ฿.
- Blocco con impronta: come su tutti gli Android prima dell'11, l'app si apre senza chiedere lo sblocco.

## Provato sul telefono (Hisense A2 Pro, Android 7.1.2, WebView 55)

Con dati finti, nell'utente di prova: primo avvio, permesso dal dialogo del telefono, cartella
`Ortix/Bilancio` creata da sola, un conto e un movimento scritti su disco e ritrovati dopo il riavvio,
cartella già piena riconosciuta, lista della spesa, menu, sincronizzazione, impostazioni avanzate, demo,
calendario e riepilogo. Su quel telefono ogni aggiornamento dell'app toglie il permesso ai file (lo fa la
ROM): l'app lo richiede al primo avvio e i dati restano dove sono.

Non provati lì: dettatura della spesa (manca un riconoscitore vocale), widget, scelta di un'altra
cartella, passaggio da una cartella vecchia, import da file, Ortix installato insieme.
