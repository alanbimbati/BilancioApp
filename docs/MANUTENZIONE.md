# Manutenzione di Ortix Bilancio

- **Prove:** `node --test` (formati, unione, conflitti, comandi vocali; dati solo inventati).
- **Build:** `./gradlew assembleRelease` con JDK 17 o più recente, SDK Android 35 (`minSdk` 26).
- **Firma:** la chiave è descritta in `~/.android/bilancio-release.properties`, fuori dal repository.
- **Dipendenze:** tre librerie AndroidX con versione fissa in `app/build.gradle`; nient'altro da
  seguire (`componenti.json` è vuoto). Non è un fork: non c'è un upstream.
- **Formati:** CSV delle finanze e `spesa-<id>.json` (`versione: 1`). Un campo nuovo va aggiunto
  senza cambiare il significato dei vecchi: i telefoni non si aggiornano insieme.

## Punti fragili

- L'accesso a tutti i file (`MANAGE_EXTERNAL_STORAGE`) serve per la cartella di Syncthing.
- La cartella della spesa non deve mai stare insieme alle finanze (`Archivio.spesaNonVa`).
- La finestra del microfono (`voce.html`) riusa `spesa.js` senza `app.js`: ciò che `spesa.js` prende
  da `app.js` va ripetuto in `voce-pagina.js`.
- Il riconoscimento vocale è quello del telefono: cambia da un telefono all'altro e può mancare.
