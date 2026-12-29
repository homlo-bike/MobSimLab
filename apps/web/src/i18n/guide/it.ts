import type { Guide } from "./types";

/** The guide to the whole app in Italian (see `en.ts`). */
export const guideIt: Guide = [
  {
    id: "start",
    title: "Per iniziare",
    body: [
      "MobSimLab ti permette di pianificare il trasporto pubblico su una mappa reale: disegna linee di autobus, tram, metropolitana e ferrovia, verifica se rispettano gli orari e stima quanto costano e che cosa portano.",
      "La **pagina dei progetti** elenca i progetti che puoi aprire. **Nuovo progetto** chiede un nome, l'area, da che cosa partire (una rete vuota o la copia di un altro progetto) e le modalità che pensi di usare; poi il progetto si apre su **Crea**. Apri il menu di un progetto (il pulsante ⋯, un clic destro o una pressione prolungata sul telefono) per rinominarlo, condividerlo, gestire l'accesso, duplicarlo, archiviarlo o eliminarlo, oppure per **Salva come file .mslab**, che contiene l'intero progetto così puoi conservarne una copia o spostarlo in un altro MobSimLab.",
      "Proprietari ed editor modificano un progetto; i commentatori aggiungono commenti; i lettori guardano soltanto. Il tuo ruolo in ogni progetto compare sulla sua scheda.",
    ],
  },
  {
    id: "top-bar",
    title: "La barra superiore",
    body: [
      "**MSL** ti riporta alla pagina dei progetti (sul telefono lo fa la freccia indietro). Accanto c'è il nome del progetto: se puoi modificare il progetto, fai clic sul nome per cambiarlo, poi premi Invio o fai clic altrove per tenere il nuovo nome, oppure Esc per lasciarlo com'era.",
      "Il simbolo dopo il nome dice se il tuo lavoro è salvato. Tutto viene salvato un attimo dopo ogni modifica; non c'è un pulsante Salva. Un **segno di spunta verde** significa salvato, le **frecce grigie** significano salvataggio in corso, un **avviso giallo** significa che la connessione è caduta e le modifiche restano su questo dispositivo mentre MobSimLab continua a riprovare, e un **errore rosso** significa che il server ha rifiutato la modifica: fai clic per riprovare. Passa il puntatore sul simbolo per leggere i dettagli.",
      "Seguono le schede: **Sim Lab**, **Crea**, **Schema**, **GIS**, **Tabelle** e **Preferenze**, più una scheda per ogni plugin usato dal progetto. Sul telefono sono in basso sullo schermo.",
      "A destra ci sono **Annulla** e **Ripeti** (anche ⌘Z o Ctrl+Z, e ⌘⇧Z o Ctrl+Y), la **Cronologia delle versioni**, le persone che hanno il progetto aperto e la tua foto, che apre il tuo menu.",
    ],
  },
  {
    id: "menu",
    title: "Il tuo menu",
    body: [
      "Fai clic sulla tua immagine in alto a destra. L'immagine arriva dall'accesso della tua organizzazione (per esempio Authentik); quando la cambi lì, MobSimLab mostra la nuova entro un'ora o al prossimo accesso. Senza immagine vedi le tue iniziali.",
      "**Impostazioni utente** mostra il tuo nome, l'indirizzo e-mail e il ruolo che arrivano dall'accesso, e la tua lingua. La scheda **Impostazioni dell'app** contiene il tema (chiaro, scuro o quello del dispositivo), aree di tocco più grandi, movimento ridotto e le ferrovie esistenti sulla mappa. Le impostazioni sono salvate nel tuo account, quindi ti seguono sugli altri dispositivi.",
      "**Agenti collegati** elenca le app di IA che hai collegato. Proprietari e amministratori vedono anche **Impostazioni di amministrazione**: utenti, regole di registrazione e registro di controllo.",
      "**Guida** apre questo testo, **Fai il tour** (in un progetto) indica a turno ogni parte dello schermo, e **Informazioni su MobSimLab** mostra la versione, la licenza e i link al codice sorgente e alla documentazione.",
    ],
  },
  {
    id: "map",
    title: "La mappa",
    body: [
      "Trascina per spostarti, scorri o pizzica per ingrandire, e trascina con il tasto destro o con due dita per ruotare e inclinare. La casella di **ricerca** trova una città, una strada, una stazione o un indirizzo.",
      "Il pulsante **Livelli** elenca ogni livello che la mappa può mostrare: binari, stazioni, linee di servizio, fermate, depositi, configurazioni stradali e regioni del progetto, i livelli dello strumento aperto, i livelli di supporto (edifici vicino alla rete, strade usate dalle linee) e le immagini. Il livello in alto è disegnato sopra: trascina un livello dalla sua maniglia per cambiare l’ordine, attivalo o disattivalo e apri le sue impostazioni per l’opacità (e, per le immagini, una modalità di fusione come moltiplica per l’ombreggiatura del rilievo). Sotto, il gruppo delle mappe di base funziona allo stesso modo, sempre sotto i livelli: la mappa OpenFreeMap (il suo stile si sceglie nelle sue impostazioni), i suoi nomi di luoghi e strade e ogni immagine aerea o satellitare. Attiva quante te ne servono e ordinale, per esempio immagini aeree sopra la mappa con i nomi in cima.",
    ],
  },
  {
    id: "street-lines",
    title: "Crea: linee su strada",
    body: [
      "In **Crea** scegli **Linee su strada** per disegnare sulle strade linee di autobus, BRT, filobus e autobus interurbani. Ingrandisci fino al livello strada; le strade si caricano da sole mentre sposti la mappa.",
      "Scegli la modalità e dai un nome alla linea, poi fai clic sulla mappa per mettere le fermate: il percorso segue le strade che il veicolo può usare, da fermata a fermata. Trascina una fermata per spostarla. Il pannello mostra lunghezza, tempo di percorrenza, frequenza, orario e deposito della linea, ed elenca gli eventuali problemi.",
      "**Depositi** fa parte dello strumento per le linee su strada: metti un deposito e disponi parcheggi ed edifici; le linee iniziano e finiscono lì la giornata.",
    ],
  },
  {
    id: "railways",
    title: "Crea: ferrovie",
    body: [
      "Scegli **Linee su ferro** per progettare in scala tram, metropolitana leggera, metropolitana, ferrovie suburbane, regionali, interurbane e ad alta velocità: stazioni, binari, scambi e incroci.",
      "Scegli prima la modalità: scartamento, interasse, raggi di curva, pendenze, velocità e banchine ne derivano. Disegna le stazioni, poi i binari tra di esse, e aggiungi scambi dove le linee si incontrano. L'editor controlla il disegno con le regole di progetto della modalità mentre lavori e mostra altezze e pendenze lungo il binario.",
      "Le linee corrono sui binari: dai a ciascuna fermate, treno e frequenza, poi premi **Avvia simulazione** in Sim Lab, che ne pianifica l'orario. Sim Lab, Schema e Tabelle leggono le linee pianificate.",
      "Altri strumenti dei plugin del progetto, come funivie, traghetti o cargo bike, compaiono accanto a Linee su strada e Linee su ferro.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Verifica il sistema** esegue il progetto sul server: una **Simulazione completa** sugli anni di simulazione oppure **Un periodo** di una giornata. Spunta cosa deve calcolare: **Trova la capacità massima**, **Stime dei passeggeri**, **Simula le punte stradali** (le linee stradali nel traffico, dai depositi e ritorno) e **Conta i conflitti tra veicoli**.",
      "La console dei messaggi mostra ogni passo mentre viene eseguito; poi guarda la riproduzione sulla mappa. Gli anni di simulazione si impostano in **Preferenze**, **Calendario e anni**.",
      "**Tempo di viaggio A → B** pianifica viaggi porta a porta sulla tua rete dopo che è stata eseguita una simulazione completa: fai clic su A, poi su B, e scegli **Partenza alle** o **Arrivo entro**.",
      "Le esecuzioni restano in **Simulazioni salvate** con lo scenario simulato, così altri possono aprirle. Le Tabelle prendono i passeggeri dall'ultima simulazione completa con **Stime dei passeggeri**. Per usarne una precedente, premi **Mostra in Tabelle** sotto di essa.",
    ],
  },
  {
    id: "schematic",
    title: "Schema",
    body: [
      "La scheda **Schema** disegna tutte le linee del progetto come una mappa dei trasporti, con tratti rettilinei e a 45° e stazioni comuni come interscambi, e ogni linea da sola come mappa a striscia. Le fermate di linee diverse con lo stesso nome e vicine tra loro sono una sola stazione. Esporta le mappe come immagini e disegna zone tariffarie sulla mappa della rete per le tariffe a zone.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Strade**: tocca una strada per disegnarne tu la sezione, tratto per tratto (corsie bus, bici e tram, velocità, linee aeree), dove OpenStreetMap sbaglia o per provare una modifica. Gli strumenti delle linee e la simulazione stradale usano la tua sezione.",
      "**Aree**: disegna o importa aree e inserisci ciò che sai di loro (popolazione, posti di lavoro, valore dei terreni), che ha la precedenza sui dati aperti. Sotto, **Popolazione** importa WorldPop o GHSL, o i tuoi file, e sceglie il livello usato dal progetto.",
      "Le **Zone di domanda** sono le zone del modello di domanda. Sotto, **A piedi fino a una fermata** misura la copertura a piedi e la distanza tra le fermate, e **Accesso alle opportunità** ciò che le persone possono raggiungere. La mappa del rumore è un livello: attivala dal pulsante dei livelli.",
    ],
  },
  {
    id: "tables",
    title: "Tabelle",
    body: [
      "La scheda **Tabelle** si apre con il riepilogo della rete, le quantità dell'infrastruttura, e servizio e flotta. Poi vengono le **tabelle dei costi** (costi di costruzione e di esercizio annui, basso, medio e alto), le **tabelle dei benefici** (passeggeri, PIL, valore del terreno, gettito fiscale e accesso a lavoro e servizi), il **modello di domanda**, i **ricavi tariffari** e la **valutazione**, che confronta costi e benefici anno per anno, con prove di sensibilità e un'analisi multicriteri.",
      "Le cifre sono stime ragionate per inquadrare il progetto, non un budget né una previsione. Ogni valore che le sostiene può essere cambiato per il progetto, con la sua fonte accanto.",
    ],
  },
  {
    id: "preferences",
    title: "Preferenze",
    body: [
      "La scheda **Preferenze** contiene ciò che vale per l'intero progetto: descrizione e area, valuta, tempo di percorrenza nel traffico, regole di progetto per modalità, veicoli (i veicoli del catalogo usati dal progetto, i tuoi veicoli e la flotta), calendario e anni, i valori del modello di domanda e i plugin usati dal progetto. Le modifiche lì valgono ovunque il valore sia usato; **Usa il valore della libreria** ne ripristina uno.",
      "**Area del progetto** e **Dati della mappa** (se OpenStreetMap e le quote del terreno vengono scaricati o letti dal vivo) si trovano in cima alla scheda.",
    ],
  },
  {
    id: "checks",
    title: "Verifiche e commenti",
    body: [
      "La scheda **Controlli** della console dei messaggi, in fondo allo schermo, elenca i controlli di ogni modo, prima gli errori, con le linee, le ferrovie e i depositi interessati. Scegline uno per andarci.",
      "Commentatori, Editor e Proprietari possono lasciare commenti sulla mappa e sui disegni. La scheda **Commenti** della console dei messaggi li elenca.",
    ],
  },
  {
    id: "agents",
    title: "Agenti di IA",
    body: [
      "Collega Claude o un'altra app che parla il Model Context Protocol (MCP) da **Agenti collegati** nel tuo menu, e chiedile di costruire scenari di fermate e linee, controllarli con la regola della camminata, migliorarli e confrontarli. L'agente usa il tuo account di IA; MobSimLab non esegue né paga mai un modello di IA. Puoi vedere che cosa ha fatto un agente e scollegarlo in qualsiasi momento.",
    ],
  },
  {
    id: "more",
    title: "Altro aiuto",
    body: [
      "La documentazione completa, con ogni valore e ogni metodo, è collegata da **Informazioni su MobSimLab** nel tuo menu. Se qualcosa non funziona come descritto, lì c'è anche **Segnala un problema**.",
    ],
  },
];
