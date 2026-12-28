import type { AreaMessages } from "./en";

/** Project area messages (it). */
export const areaIt = {
  "aw.title": "Area del progetto",
  "aw.editing": "Modifica dell’area di {name}",
  "aw.search": "Cerca un luogo, ad esempio Homs, per andarci ed elencare le sue regioni OSM",
  "aw.tools": "Strumenti di disegno",
  "aw.draw": "Disegna poligono",
  "aw.osm": "Regione OSM",
  "aw.hint.draw":
    "Tocca per aggiungere vertici. Tocca il primo vertice o premi Invio per chiudere il poligono. «Rimuovi l’ultimo vertice» o Backspace toglie l’ultimo vertice.",
  "aw.hint.edit":
    "Tocca un poligono per selezionarlo. Trascina un vertice per spostarlo, trascina un punto medio per aggiungere un vertice, tocca un vertice e scegli «Rimuovi vertice» per rimuoverlo.",
  "aw.removeCorner": "Rimuovi vertice",
  "aw.removeLast": "Rimuovi l’ultimo vertice",
  "aw.statArea": "Superficie",
  "aw.statDownload": "Download stimato",
  "aw.mb": "{mb} MB",
  "aw.limit": "Limite {mb} MB",
  "aw.overLimit":
    "L’area contiene più dati di mappa dei {mb} MB consentiti a un progetto. Riducila, oppure imposta i poligoni lungo i percorsi su solo strade principali e ferrovie.",
  "aw.polygons": "Poligoni",
  "aw.empty":
    "Ancora nessun poligono. Disegnane uno intorno a ogni luogo coperto dal progetto e uno stretto lungo ogni collegamento interurbano.",
  "aw.detail.full": "Completo",
  "aw.detail.main": "Solo strade principali e ferrovie",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "Nome",
  "aw.detail": "Dettaglio",
  "aw.fullHelp": "Strade, percorsi, edifici, scuole e ospedali, popolazione a 100 m, terreno.",
  "aw.mainHelp":
    "Autostrade, strade di grande comunicazione e principali, ferrovie, terreno, popolazione a 1 km. Niente edifici: disegna i centri lungo il percorso come Completo per la mappa del rumore e l’accesso a piedi.",
  "aw.delete": "Elimina poligono",
  "aw.newName": "Area {n}",
  "aw.save": "Salva area",
  "aw.confirm.title": "Scaricare i dati di mappa per le parti nuove?",
  "aw.confirm.body":
    "Nuove o modificate: {list}. Richiedono circa {mb} MB. Le parti rimosse non sono più usate. Non viene scaricato nulla finché non confermi.",
  "aw.confirm.item": "{name} ({detail}, {area} km²)",
  "aw.confirm.back": "Torna alla mappa",
  "aw.confirm.save": "Salva e scarica {mb} MB",
  "aw.confirm.toGeofabrik":
    "Un poligono supera ora {max} km², quindi i dati della mappa vengono da Geofabrik invece che da Overpass: un download di ogni paese raggiunto dai poligoni, ritagliato su di essi.",
  "aw.select": "Seleziona area",
  "aw.selectHint":
    "Disegna i confini del progetto su una mappa. I dati di mappa vengono scaricati solo al loro interno.",
  "aw.change": "Cambia area",
  "aw.download": "circa {mb} MB di dati di mappa",
  "aw.downloadNow": "Scarica ora i dati della mappa",
  "aw.downloadNowHelp": "Gli strumenti leggono allora strade, ferrovie ed edifici dalla copia del progetto.",
  "aw.liveOnlyHelp":
    "Gli strumenti leggono invece OpenStreetMap in tempo reale: è più lento e può non riuscire quando il servizio è occupato. Puoi scaricarli più tardi in Dati della mappa.",
  "aw.liveOnly": "dati della mappa letti in tempo reale",
  "aw.outline": "Contorno dell’area del progetto",
  "aw.prefsIntro":
    "I poligoni disegnati intorno al progetto. I dati di mappa vengono scaricati solo al loro interno, al dettaglio di ciascun poligono.",
  "aw.dataFrom": "Dati di mappa del {date}",
  "aw.noData": "Dati di mappa non ancora scaricati",
  "aw.editArea": "Modifica area",
  "aw.drawArea": "Disegna area",
  "aw.refresh": "Aggiorna dati di mappa",
  "aw.refreshHelp":
    "Aggiorna scarica i dati OpenStreetMap attuali per la stessa area; fino ad allora il piano mantiene la data dei suoi dati.",
  "aw.none": "Ancora nessuna area del progetto. Disegnane una perché gli strumenti abbiano dati di mappa.",
  "aw.saved": "Area salvata.",
  "aw.data.noArea":
    "Disegna prima l’area del progetto in Preferenze del progetto: le importazioni la coprono.",
  "aw.data.area": "Area del progetto: {names}. Le importazioni coprono solo questi poligoni, {area} km².",
  "aw.pop.none": "Ancora nessuna area del progetto. Disegnala in Preferenze del progetto.",
  "aw.pop.box": "I poligoni dell'area del progetto: {km2} km². Le importazioni coprono solo loro.",
  "aw.pop.view": "Nessuna area di progetto ancora: l’importazione copre la mappa che vedi.",
  "aw.tiles.one": "{count} tassello di mappa",
  "aw.tiles.other": "{count} tasselli di mappa",
  "aw.count.one": "{count} poligono",
  "aw.count.other": "{count} poligoni",
  "aw.out.title": "Scaricare dati cartografici fuori dall'area del progetto?",
  "aw.out.note":
    "La regione {name} esce dall'area del progetto. La sua parte esterna richiede nuovi dati cartografici.",
  "aw.out.part": "Parte esterna",
  "aw.out.km2": "circa {km2} km²",
  "aw.out.detail": "Dettaglio per la parte esterna",
  "aw.out.overLimit":
    "Con essa, l'area del progetto contiene più dati cartografici dei {mb} MB consentiti a un progetto. Scegli solo strade principali e ferrovie, oppure riduci l'area nelle preferenze del progetto.",
  "aw.out.adds":
    "Il download aggiunge la regione all'area del progetto come nuovo poligono, modificabile in seguito nella finestra dell'area.",
  "aw.out.keep": "Mantieni la regione, senza download",
  "aw.out.download": "Scarica {mb} MB",
  "aw.out.downloading": "Download in corso…",
  "aw.data.regions": "Regioni Geofabrik",
  "aw.data.regionsHelp": "Un download per ogni paese toccato dai poligoni, ciascuno ritagliato ai poligoni.",
  "aw.outside.streetLine": "La linea {name} esce dall'area del progetto, dove non ci sono dati cartografici.",
  "aw.outside.pluginLine": "La linea {name} esce dall'area del progetto, dove non ci sono dati cartografici.",
  "aw.outside.railway": "La ferrovia esce dall'area del progetto, dove non ci sono dati cartografici.",
  "aw.outside.depot": "Il deposito {name} esce dall'area del progetto, dove non ci sono dati cartografici.",
  "aw.outside.cargoBike":
    "Il percorso della cargo bike esce dall'area del progetto, dove non ci sono dati cartografici.",
  "aw.outside.fix": "Amplia l'area in Preferenze del progetto, Area del progetto.",
  "aw.mode": "Area da",
  "aw.mode.auto": "Segui il mio disegno",
  "aw.mode.autoHelp":
    "L’area viene calcolata attorno a stazioni, fermate, depositi e linee, e li segue mentre disegna.",
  "aw.mode.drawNow": "Disegna l’area ora",
  "aw.mode.drawNowHelp": "Disegni i confini del progetto su una mappa prima di iniziare.",
  "aw.mode.keep": "Mantieni la sua area",
  "aw.mode.keepHelp": "La copia copre la stessa area del progetto da cui proviene.",
  "aw.mode.drawn": "Area disegnata",
  "aw.mode.drawnHelp": "I poligoni che disegna nella finestra dell’area.",
  "aw.dist.station": "Attorno stazioni (m)",
  "aw.dist.line": "Lungo linee (m)",
  "aw.dist.help":
    "Fermate e depositi contano come stazioni. Con i dati della mappa scaricati, l’area copre anche 2 km attorno a essi.",
  "aw.dist.apply": "Applica distanze",
  "aw.auto.none":
    "Ancora nulla di disegnato. L’area compare attorno alla prima stazione, fermata, deposito o linea che disegna.",
  "aw.auto.drawHint": "Disegnando l’area da sé, essa smette di seguire il disegno.",
  "aw.updating": "Aggiornamento area del progetto",
  "aw.updatingStep": "Segue il disegno",
} satisfies AreaMessages;
