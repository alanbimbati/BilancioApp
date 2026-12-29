# Manutenzione di Ortix Bilancio

- **Prove:** `node --test` (formati, unione, conflitti, comandi vocali, cartella dei dati; `PAGINE=vecchie node --test` per la copia tradotta) e
  `./gradlew testReleaseUnitTest` (regole dei percorsi e copia verificata); dati solo inventati.
- **Build:** `./gradlew assembleRelease` con JDK 17 o più recente, SDK Android 35 (`minSdk` 25, Android 7).
- **Firma:** la chiave è descritta in `~/.android/bilancio-release.properties`, fuori dal repository.
- **Dipendenze:** tre librerie AndroidX con versione fissa in `app/build.gradle`, più JUnit per le
  sole prove; nient'altro da seguire (`componenti.json` è vuoto). Non è un fork: non c'è un upstream.
- **Formati:** CSV delle finanze e `spesa-<id>.json` (`versione: 1`). Un campo nuovo va aggiunto
  senza cambiare il significato dei vecchi: i telefoni non si aggiornano insieme.

## Punti fragili

- Le pagine esistono in due copie: quella scritta a mano e `assets/www/vecchie/`, tradotta per le WebView
  vecchie. Dopo ogni modifica alle pagine va rifatta (`android-7.md`); una prova fallisce se non corrisponde.
  Uno stile nuovo con griglie o `gap` va ripetuto in `vecchie/vecchie.css`.
- Niente `java.nio.file` e niente API oltre Android 7 senza controllo di versione (`lint` lo segnala).
- L'accesso a tutti i file (`MANAGE_EXTERNAL_STORAGE`) serve per leggere `Ortix/Bilancio`, che è scritta
  anche da Syncthing. Dove stanno i dati e come si passa a quella cartella: `cartella-dati.md`.
- Il passaggio a `Ortix/Bilancio` non cancella e non sovrascrive mai (`Trasloco.java`): la cartella di prima
  può essere condivisa con altri.
- Lo stato di condivisione viene da Ortix (`CentroOrtix.java`, API 1 del suo centro): se cambia il contratto
  lì, va seguito qui.
- La cartella della spesa non deve mai stare insieme alle finanze (`Archivio.spesaNonVa`).
- La finestra del microfono (`voce.html`) riusa `spesa.js` senza `app.js`: ciò che `spesa.js` prende
  da `app.js` va ripetuto in `voce-pagina.js`.
- Il riconoscimento vocale è quello del telefono: cambia da un telefono all'altro e può mancare.
