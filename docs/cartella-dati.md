# Dove stanno i dati (dalla 1.17)

Ortix Bilancio non chiede più dove sono i dati. Questo documento dice che cosa fa la versione Android, perché
quella per Linux (nel launcher Ortix per Linux) faccia lo stesso.

## Cartella predefinita

| Sistema | Finanze | Lista della spesa |
|---|---|---|
| Android | `<memoria condivisa>/Ortix/Bilancio` (di solito `/storage/emulated/0/Ortix/Bilancio`) | `<memoria condivisa>/Ortix/Spesa` |
| Linux | `~/Ortix/Bilancio` | `~/Ortix/Spesa` |

Dentro la cartella il formato è quello di sempre: `<persona>/<portafoglio>/portafoglio.json` e
`<persona>/<portafoglio>/<anno>.csv`, più `regole.json` e `.cestino/`. La lista della spesa resta in una cartella
a parte (`docs/spesa-formato.md`): non sta mai dentro o intorno alle finanze, così si può condividere da sola.

## Regole di ricerca

A ogni avvio, in quest'ordine:

1. **Una cartella scelta a mano** (in una versione che la chiedeva, fino alla 1.16, o in Impostazioni → Avanzate):
   si usa quella, così com'è.
2. **Altrimenti `Ortix/Bilancio`.** Se non esiste si crea, appena l'app può scrivere. Se contiene già dei conti
   (portati lì da Syncthing o copiati a mano) si usano quelli, senza domande.

Non si cerca altrove e non si indovina: niente scansione del disco, niente «ultima cartella usata» diversa da
queste due. La cartella che Ortix ha assegnato all'app non sposta i dati: se è diversa da quella in uso l'app lo
dice (vedi sotto) e basta.

La scelta predefinita non viene salvata: «nessuna scelta» vuol dire `Ortix/Bilancio`. Scegliere a mano proprio
`Ortix/Bilancio` equivale a non aver scelto. I percorsi si confrontano senza distinguere maiuscole e minuscole
e senza la barra finale.

Su Android serve l'«accesso a tutti i file», che l'app chiedeva già: al primo avvio resta quell'unico
interruttore di sistema, poi il nome di chi usa l'app. Nessuna schermata per la cartella.

## Chi aggiorna con una cartella altrove

Niente si sposta da solo. L'app continua a usare la cartella di prima e **una volta sola** propone di passare a
`Ortix/Bilancio`. Chiudere la proposta vale come «no»; resta in Impostazioni → Avanzate → «Passa a Ortix/Bilancio».
Non si propone se la cartella in uso è `Ortix/Bilancio`, se una delle due sta dentro l'altra, o se in
`Ortix/Bilancio` c'è la lista della spesa.

Il passaggio, quando la persona lo chiede (`Trasloco.java`):

1. **Anteprima**, senza scrivere: per ogni file dell'origine, *manca*, *già uguale* (stessi byte) oppure *diverso*
   (stesso nome, altri byte; o un file dove serve una cartella).
2. Se c'è anche un solo *diverso* **non si copia niente** e si resta dove si è. Niente viene mai sovrascritto.
3. Si copiano i file che mancano: ognuno scritto come `.syncthing.<nome>.tmp` (nome che Syncthing ignora),
   riletto e confrontato byte per byte, e solo allora rinominato. Se il nome nel frattempo è comparso, ci si ferma.
4. **Verifica finale**: si rifà il confronto di tutta la cartella; si cambia cartella solo se non manca niente e
   niente è diverso. Altrimenti si resta sulla cartella di prima e lo si dice.
5. Gli originali restano dove sono: l'app non cancella e non sposta. Ricorda la cartella di prima e offre «Torna a
   quella cartella». La lista della spesa non può essere messa nella cartella di prima, che contiene ancora le finanze.

Non si copiano `.stfolder`, `.stversions`, `.stignore`, i file temporanei di Syncthing (`.syncthing.*`,
`~syncthing~*`) e quelli dell'app (`.<nome>.tmp`): la cartella nuova non deve sembrare già condivisa. Si copiano
invece `.cestino/` e le copie `sync-conflict`, che sono dati. I file che in `Ortix/Bilancio` c'erano in più restano.
Dopo un'interruzione basta rifarlo: ciò che è arrivato risulta «già uguale».

Se la cartella di prima è condivisa (ha un `.stfolder`, lei o una cartella intorno, o Ortix la dà per condivisa)
la proposta avverte che dopo il passaggio le modifiche non viaggiano più finché non si condivide anche
`Ortix/Bilancio`, e il tasto in evidenza diventa «Resto dove sono».

## Stato di condivisione

Menu → «Sincronizzazione e backup». L'app non condivide niente da sola: mostra lo stato e apre Ortix.

**Con Ortix** (`it.ortix.file`, riconosciuto da pacchetto e certificato; contratto in `docs/client-centro.md` del
progetto OrtixFile, API 1, provider `content://it.ortix.file.centro/v1`):

| Che cosa risponde Ortix | Che cosa mostra Bilancio | Tasto |
|---|---|---|
| nessuna cartella per l'app | «Ortix non conosce ancora questa cartella» | Collega a Ortix (`richiedi_cartella` con la cartella in uso come proposta) |
| una cartella diversa da quella in uso | «Ortix segue un'altra cartella», con i due percorsi; nessuno stato | Indica questa cartella a Ortix (`richiedi_cartella`) |
| la cartella in uso, o una che la contiene | titolo dal `codice`, la `spiegazione` di Ortix, l'elenco di `dispositivi` | Apri la condivisione in Ortix (`condividi`) |

Titoli per codice: `aggiornata` «✓ Sincronizzata», `in_corso` «Sincronizzazione in corso», `collegata` «Condivisa»,
`attesa` «Condivisa · in attesa», `spento` «Sincronizzazione spenta», `non_collegata` «Non condivisa» (tasto
«Condividi con Ortix»), `ignorata` «Esclusa dalla sincronizzazione», `errore` «C'è un problema», ogni altro «Stato
non noto». **«Sincronizzata» si scrive solo con `aggiornata`.** Per ogni dispositivo: «allineato adesso»
(`aggiornato`), «collegato, non ancora allineato» (`collegato`), altrimenti «non collegato · visto il …».
Il foglio si rilegge al ritorno nell'app e ogni 4 secondi mentre è aperto.

**Senza Ortix** (assente, vecchio, o che non riconosce l'app): se la cartella in uso o una intorno ha `.stfolder`
si scrive «Condivisa con Syncthing» e che l'allineamento da qui non si vede; altrimenti «Solo su questo telefono».
In tutti e due i casi una riga: «Per condividerla e vedere qui lo stato, installa Ortix e accendi la
sincronizzazione.»

## Per la versione Linux

- Predefinita `~/Ortix/Bilancio`; stesse due regole di ricerca; una cartella diversa solo come impostazione avanzata.
- Chi ha già i dati altrove (per esempio `~/Documenti/Casa/Bilancio/dati`) continua a usarli: stessa proposta, una
  volta, stessa copia verificata senza cancellare.
- Lo stato viene dal Syncthing del PC (API REST locale) invece che dal provider di Ortix: valgono gli stessi
  titoli, e «Sincronizzata» solo quando un altro dispositivo collegato ha tutto. Senza Syncthing in ascolto vale
  la regola del `.stfolder`.
- `Ortix/Bilancio` e `Ortix/Spesa` sono due condivisioni distinte. Se si condivide tutta `Ortix/` in una volta,
  la spesa viaggia insieme alle finanze: su Android l'app lo segnala nella schermata della spesa.

## Prove

`test/cartella.test.js` (pagina: primo avvio, aggiornamento con cartella altrove, cartella predefinita già piena,
Ortix assente e presente) e `app/src/test/java` (regole dei percorsi e copia verificata su file inventati).
