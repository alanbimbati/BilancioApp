# La spesa: conflitti e microfono (versione 1.16)

## Intento

Chi condivide la lista la modifica da più telefoni, anche senza rete. Nessuna voce deve sparire o
tornare da sola; quando due modifiche dicono cose opposte, l'app lo chiede invece di decidere in
silenzio. E si deve poter aggiungere e togliere parlando, dall'app e dal widget.

## Com'era la 1.15.1

Ogni telefono scrive solo `spesa-<id>.json`; la lista è l'unione di tutti i file, copie
`.sync-conflict` comprese. Aggiunte, spunte e cancellazioni fatte senza rete si riuniscono, e
un'aggiunta non vista sopravvive a una spunta. Mancava:

- se uno toglie (o compra) un prodotto mentre un altro lo richiede, resta in lista senza dire nulla;
- le copie `.sync-conflict` del proprio file restano lì, e Syncthing oltre un certo numero cancella
  le più vecchie.

## Regole

| Caso | Che cosa succede |
|---|---|
| Aggiunte di prodotti diversi, o dello stesso | si uniscono |
| Spunta qui, cancellazione là | esce dalla lista |
| Tolto o preso qui, **richiesto di nuovo** là senza averlo visto | resta in lista e l'app chiede: «Serve» o «Toglilo» |
| Richiesto dopo aver visto la cancellazione | torna in lista, senza domande |
| Reparto corretto su due telefoni | vale l'ultima scelta (cambia solo dove è mostrato) |
| Copia `.sync-conflict` del proprio file | confluisce nel proprio file, poi la copia si cancella |
| Due risposte opposte alla domanda | la domanda ritorna |

Il formato resta `versione: 1`: ogni aggiunta ricorda in più (`visto`) l'ultima chiusura che il
telefono conosceva. La 1.15.1 ignora il campo, e le sue aggiunte non generano domande.

Limiti: chi cancella a mano i file dalla cartella cancella anche le scelte scritte lì.

## Microfono

- Pulsante nella scheda Spesa e widget con il microfono, che apre l'app e ascolta subito.
- Riconoscimento: la finestra di sistema del telefono (`ACTION_RECOGNIZE_SPEECH`), chiedendo
  quello sul telefono. L'app non chiede il permesso del microfono e non usa Google Play Services.
  Dove finisca l'audio dipende dal riconoscitore installato.
- Frasi: «aggiungi latte e pane», «togli il latte», anche solo «latte e pane».
- Dopo ogni comando: che cosa è cambiato, con «Annulla». Un comando ambiguo («togli il latte» con
  due latti in lista) non toglie nulla e lo dice.
- Senza riconoscitore: un messaggio che rimanda al microfono della tastiera; tutto il resto funziona.

## Criteri di accettazione

1. Test `node --test`: ogni riga della tabella, in entrambi gli ordini di arrivo; nessuna voce persa
   o resuscitata; file della 1.15.1 letti senza domande; comandi vocali e annulla.
2. Due Syncthing veri con dati finti: aggiunta, spunta, modifica e cancellazione fatte mentre sono
   scollegati; alla riconnessione le due liste sono uguali.
3. Sull'emulatore: dettatura con un riconoscitore di prova, telefono senza riconoscitore, widget.
4. Aggiornamento dalla 1.15.1 con lista piena: stessi dati, stessa chiave.
