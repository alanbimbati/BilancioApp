# La spesa a voce da Google Home ed Echo

Studio del 29 dicembre 2026. Nulla è stato installato, creato o provato su un altoparlante: le frasi
vanno confermate dal vivo. Sul Raspberry ho solo letto.

## In breve

- **Echo: si può, in modo ufficiale**, con una skill Alexa privata. La frase deve però nominare la
  skill: «Alexa, chiedi a Ortix Spesa di aggiungere il latte». «Alexa, aggiungi il latte alla spesa»
  va nella lista di Amazon, non a Ortix.
- **Google Home: non esiste una strada affidabile.** L'unica che accetta un prodotto qualsiasi passa
  da Google Keep letto con un accesso non ufficiale, che può smettere di funzionare senza preavviso.
- **Consiglio:** skill privata per Echo, con il servizio sul Raspberry. Per Google Home niente, per
  ora: c'è il microfono nell'app e nel widget. Se Alan vuole provarci lo stesso, è una seconda
  fase dichiarata fragile (strada 3).

In tutte le strade il ponte sta sul Raspberry ed è **un dispositivo in più**: sincronizza con
Syncthing la sola cartella `Ortix/Spesa`, scrive il proprio file e non vede le finanze.

## Le strade

### 1. Echo: skill Alexa privata (consigliata)

- **Frasi:** «Alexa, chiedi a Ortix Spesa di aggiungere il latte» / «…di togliere il latte».
  Il nome «Ortix Spesa» può essere capito male: si prova nel simulatore e, se serve, si cambia.
- **Serve ad Alan:** un account sviluppatore Amazon con **lo stesso account degli Echo**; la skill
  resta «in sviluppo», senza pubblicazione, e funziona sui dispositivi di quell'account. Condividere
  `Ortix/Spesa` con il Raspberry. Un indirizzo HTTPS per il servizio: Tailscale Funnel (Tailscale è
  già sul Raspberry). Le skill ospitate da Amazon non si possono più creare dall'8 dicembre 2026.
- **Costo:** Funnel è disponibile in tutti i piani Tailscale; la registrazione sviluppatore è
  gratuita (non riverificato oggi).
- **Ufficiale:** sì.
- **Escono di casa:** la voce e le parole dette vanno ad Amazon, come per ogni comando Alexa. La
  lista completa resta in casa.
- **Internet verso casa:** sì, un solo indirizzo pubblico, che accetta solo richieste con la firma di
  Amazon.
- **Permessi sull'account:** nessuno; il Raspberry non riceve password né token Amazon.
- **Da verificare:** che Funnel sulla porta 443 conviva con Caddy. Se Alan passa ad **Alexa+**
  (arrivata in Italia), la chiamata diretta di una skill esistente richiede una valutazione di
  Amazon: le skill restano garantite solo sull'Alexa «classica».
- **Variante senza accesso da fuori:** codice su AWS Lambda che lascia i comandi in una coda, letta
  dal Raspberry. Serve un account AWS; Lambda include un milione di richieste al mese gratis.

### 2. Echo: lista di Amazon letta dal Raspberry (Home Assistant)

- **Frasi:** «Alexa, aggiungi il latte alla lista della spesa» / «Alexa, togli il latte dalla lista
  della spesa». Sono le frasi naturali, senza nominare skill.
- **Serve ad Alan:** aggiornare Home Assistant (sul Raspberry c'è la 2025.12.3; le liste
  nell'integrazione «Alexa Devices» arrivano con la 2026.7, e il disco è pieno al 91%), la verifica
  in due passaggi con app di autenticazione, e il ponte fra la lista di Amazon e `Ortix/Spesa`, nei
  due sensi.
- **Costo:** nessun abbonamento.
- **Ufficiale o fragile:** **fragile.** Amazon ha chiuso le API delle liste il 1° luglio 2024:
  l'integrazione accede come farebbe l'app, e Amazon può cambiare quando vuole.
- **Escono di casa:** la lista della spesa sta anche sui server Amazon.
- **Internet verso casa:** no.
- **Permessi sull'account:** **tutti**: password e secondo fattore dell'account Amazon (acquisti
  compresi) affidati a Home Assistant.

### 3. Google Home: Google Keep letto dal Raspberry (solo se Alan accetta che si rompa)

- **Frasi:** «Ok Google, aggiungi il latte alla lista della spesa» / «Ok Google, togli il latte dalla
  lista della spesa». L'aggiunta è documentata; per la rimozione in italiano non ho trovato la frase
  nelle pagine di Google.
- **Serve ad Alan:** Keep attivato come app per note e liste in Google Home; un ponte con la libreria
  `gkeepapi` (non supportata da Google); condividere `Ortix/Spesa`. Consigliato un **account Google
  dedicato** al Raspberry, con cui condividere solo quella nota.
- **Costo:** nessuno.
- **Ufficiale o fragile:** **fragile.** L'API ufficiale di Keep è per le aziende (Workspace). Anche il
  lato Google cambia: nel 2026 è in corso il passaggio a Gemini per la casa (in Italia in accesso
  anticipato), e la stampa ha riportato un guasto proprio sulle aggiunte a Keep.
- **Escono di casa:** la lista sta su Google Keep.
- **Internet verso casa:** no.
- **Permessi sull'account:** il token apre **l'intero account** Google usato dal ponte: per questo
  l'account dedicato.
- **Limite:** due liste da tenere allineate, con ritardi di qualche decina di secondi.

## Strade scartate

- **Liste di terze parti su Google:** tolte il 20 giugno 2023; le azioni vocali personalizzate
  (Conversational Actions) chiuse il 13 giugno 2023.
- **Automazioni di Google Home, o Home Assistant collegato a Google o Alexa (smart home):** passano
  solo frasi fisse o comandi a dispositivi, non un prodotto qualsiasi. Si potrebbe fare una frase per
  ogni prodotto («aggiungi il latte»), ma non è una lista della spesa. Il collegamento tramite Home
  Assistant Link (Nabu Casa) costa 7,50 € al mese o 75 € l'anno, più tasse, e non risolve questo.
- **Routine di Alexa:** stesso limite, una frase fissa per prodotto.

## Che cosa deve decidere Alan

1. Va bene dire «Alexa, chiedi a Ortix Spesa di…»? Allora strada 1.
2. Vuole la frase naturale su Echo? Strada 2, sapendo che il Raspberry avrebbe le chiavi
   dell'account Amazon.
3. Google Home: rinunciare per ora (consigliato) o strada 3 con un account dedicato?

## Fonti

Lette il 29 dicembre 2026.

- Amazon: [funzioni ritirate, comprese le skill ospitate](https://developer.amazon.com/en-US/docs/alexa/ask-overviews/deprecated-features.html),
  [servizio web proprio](https://developer.amazon.com/en-US/docs/alexa/custom-skills/host-a-custom-skill-as-a-web-service.html),
  [nome di invocazione](https://developer.amazon.com/en-US/docs/alexa/custom-skills/choose-the-invocation-name-for-a-custom-skill.html),
  [prova sui propri dispositivi](https://developer.amazon.com/en-US/docs/alexa/devconsole/test-your-skill.html),
  [skill esistenti e Alexa+](https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2025/02/new-alexa-announce-blog),
  [Alexa+ in Italia](https://www.aboutamazon.it/notizie/dispositivi-amazon/alexa-disponibile-italia-assistente-personale-sullintelligenza-artificiale-generativa),
  [prezzi di Lambda](https://aws.amazon.com/lambda/pricing/).
- Google: [Gemini per la casa, paesi](https://support.google.com/googlehome/answer/16618650?hl=it),
  [note e liste con Keep](https://support.google.com/googlehome/answer/16722557?hl=it),
  [comando vocale nelle automazioni](https://developers.home.google.com/automations/schema/reference/entity/assistant/ok_google_event),
  [API di Keep](https://developers.google.com/workspace/keep/api/guides),
  [fine delle Conversational Actions](https://developers.google.com/assistant/ca-sunset).
- Stampa: [fine delle liste di terze parti](https://9to5google.com/2023/05/31/google-assistant-notes-lists-integration/),
  [guasto di Keep, agosto 2026](https://9to5google.com/2026/08/25/google-home-keep-integration-broken-due-to-bug/).
- Altro: [Alexa Devices](https://www.home-assistant.io/integrations/alexa_devices/),
  [Home Assistant 2026.7](https://www.home-assistant.io/blog/2026/07/01/release-20267/),
  [Home Assistant Link, prezzi](https://www.nabucasa.com/pricing/),
  [gkeepapi](https://github.com/kiwiz/gkeepapi),
  [Tailscale Funnel](https://tailscale.com/kb/1223/funnel).
