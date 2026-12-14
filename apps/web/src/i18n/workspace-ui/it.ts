import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (it). */
export const workspaceUiIt = {
  "checks.menu": "Controlli",
  "checks.menuCount": "Controlli: {errors} errori, {warnings} avvisi",
  "checks.title": "Controlli di tutte le modalità",
  "checks.none":
    "Ancora niente da controllare. Disegna una linea, una ferrovia o un deposito e i suoi controlli appariranno qui.",
  "checks.filter.all": "Tutti",
  "checks.filter.error": "Errori",
  "checks.filter.warning": "Avvisi",
  "checks.noErrors": "Nessun errore",
  "checks.noWarnings": "Nessun avviso",
  "fix.setRadius": "Imposta raggio {radius}",
  "fix.widenAll": "Allarga tutte le curve",
  "fix.showPoint": "Mostra punto",
  "fix.showSteepest": "Mostra la parte più ripida",
  "fix.makeElevated": "Rendi sopraelevato",
  "fix.makeUnderground": "Rendi sotterraneo",
  "fix.advice.rampLength":
    "Allunga il binario, o sposta il cambio di livello più lontano dalla sua estremità.",
  "fix.advice.stationGround": "Rendi la stazione sopraelevata o sotterranea, o ridisegna la strada.",
  "fix.setStorage": "Imposta come ricovero",
  "fix.deleteTrack": "Elimina binario",
  "fix.selectTrack": "Seleziona binario",
  "fix.removeExtraPoints": "Rimuovi punti in più",
  "fix.addChangeover": "Aggiungi punto di cambio sistema",
  "fix.matchLevel": "Allinea al livello unito",
  "fix.deleteChangeover": "Elimina punto di cambio sistema",
  "fix.advice.joinStorage": "Collega il suo binario di stazione a un binario in esercizio.",
  "fix.advice.sameGauge": "Collega un binario dello stesso scartamento.",
  "fix.lengthenPlatform": "Allunga la banchina a {length}",
  "fix.selectStation": "Seleziona stazione",
  "fix.selectSwitch": "Seleziona deviatoio",
  "fix.selectSignal": "Seleziona segnale",
  "fix.makeMainSignal": "Rendi segnale principale",
  "fix.deleteSignal": "Elimina segnale",
  "fix.advice.diamondFlat": "Cambia l’angolo di incrocio, o metti un binario a un altro livello.",
  "checks.lastOpened": "come all’ultima apertura",
  "checks.ruleDetail": "Regola: {rule} · {cite}",
  "checkRule.stop_spacing": "Distanza tra le fermate",
  "checkRule.stop_near_junction": "Fermata subito prima di un incrocio",
  "checks.customGroup": "Regole proprie",
  "checks.customMin": "{rule}: {what} è {value}, meno del minimo di {limit}.",
  "checks.customMax": "{rule}: {what} è {value}, più del massimo di {limit}.",
  "checkRule.brt_corridor": "Assetto del corridoio BRT",
  "checks.brtSide":
    "{line}: la corsia corre lungo i marciapiedi, dove svolte, sosta e consegne la ostacolano. Il BRT Standard premia di più una corsia al centro della strada.",
  "checks.brtNoPassing":
    "{line}: le stazioni non hanno corsia di sorpasso, quindi un autobus in banchina trattiene quelli dietro e i servizi espressi non possono sorpassare. Il BRT Standard raccomanda corsie di sorpasso alle stazioni.",
  "checkRule.stop_length": "Lunghezza della fermata per i suoi stalli",
  "checkRule.step_free_stops": "Salita senza gradino alle fermate",
  "checks.stopShort":
    "{line}: la fermata {stop} è lunga {length}, ma {areas} stalli per veicoli di {vehicle} richiedono {need}. Gli autobus si accodano nella corsia dietro la fermata.",
  "checks.stopStepUp":
    "{line}: fermata {stop}: il cordolo è alto {kerb} e il pianale {floor}, un gradino in salita di {step}, più di {limit}. Alza il cordolo per salire senza gradino.",
  "checks.stopStepDown":
    "{line}: fermata {stop}: il cordolo è alto {kerb}, {step} sopra il pianale di {floor}, più di {limit}. Abbassa il cordolo, o le porte non possono aprirsi sopra.",
  "checkRule.platform_width": "Larghezza del marciapiede",
  "checkRule.platform_alignment": "Marciapiedi in curva o in pendenza",
  "checks.platformWidthSide":
    "{mode}: i marciapiedi laterali sono larghi {width}, meno del minimo di {min} ({stations}). Chi aspetta si accalca nella zona di pericolo al bordo. Allargali nelle Regole di progetto.",
  "checks.platformWidthIsland":
    "{mode}: i marciapiedi a isola sono larghi {width}, meno del minimo di {min} ({stations}). Chi aspetta si accalca nelle zone di pericolo ai bordi. Allargali nelle Regole di progetto.",
  "checkRule.transfer_walk": "Percorso a piedi di interscambio",
  "checks.transferWalk":
    "{a} e {b} si incrociano, ma le loro fermate più vicine, {from} e {to}, distano {distance}, più di {limit}: chi cambia linea cammina molto. Metti una fermata di ciascuna linea vicino all'incrocio.",
  "checks.spacingShort":
    "{line}: le fermate {from} e {to} distano {distance}, meno della distanza minima di {limit}.",
  "checks.spacingLong":
    "{line}: le fermate {from} e {to} distano {distance}, più della distanza massima di {limit}.",
  "checkRule.curve_radius": "Raggio di curva",
  "checkRule.gradient": "Pendenza massima",
  "checkRule.platform_length": "Lunghezza della banchina per il treno più lungo",
  "checkRule.track_clearance": "Distanza tra i binari",
  "checkRule.switch_placement": "Deviatoi su binario rettilineo e in piano",
  "checkRule.signal_spacing": "Distanziamento dei segnali e spazio di frenatura",
  "checkRule.level_crossings": "Passaggi a livello",
  "checkRule.terminus_turnback": "Inversione ai capolinea",
  "checkRule.stabling_length": "Lunghezza dei binari di ricovero",
  "checkRule.street_running": "Tram nel traffico stradale",
  "checkRule.cycling_and_rails": "Ciclisti e rotaie del tram",
  "checkRule.dedicated_lanes": "Autobus nel traffico stradale",
  "checkRule.line_directness": "Percorso diretto",
  "checkRule.swept_path": "Traiettoria d'ingombro in curva e alle fermate",
  "checks.streetLine": "Linea stradale · {name}",
  "checks.railway": "Ferrovia",
  "checks.depot": "Deposito · {name}",
  "undo.undo": "Annulla",
  "undo.redo": "Ripeti",
  "tour.checks.title": "Controlli",
  "tour.checks.body":
    "La campanella elenca i controlli di tutte le modalità, prima gli errori: linee stradali, ferrovia, depositi e linee dei plugin. Scegline uno per vedere dove si trova.",
  "settings.serverTab": "Server",
  "settings.server.local":
    "MobSimLab è in esecuzione su questo computer. In alternativa puoi collegare questa app a un server MobSimLab in esecuzione in background, come il server Docker.",
  "settings.server.address": "Indirizzo del server",
  "settings.server.connect": "Connetti",
  "settings.server.note":
    "L’app controlla il server e chiede conferma prima di passare. I progetti su questo computer restano qui: spostali salvandoli come file .mslab. Puoi tornare indietro nelle Impostazioni dell’app (⌘, o Ctrl+,).",
  "checks.emptyLines": "Empty street lines",
  "checks.emptyLine": "{name} has no points. Draw its route, or delete the line.",
} satisfies WorkspaceUiMessages;
