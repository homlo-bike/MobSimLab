import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (pl). */
export const workspaceUiPl = {
  "checks.menu": "Kontrole",
  "checks.menuCount": "Kontrole: błędy {errors}, ostrzeżenia {warnings}",
  "checks.title": "Kontrole wszystkich trybów",
  "checks.none":
    "Na razie nie ma czego sprawdzać. Narysuj linię, kolej lub zajezdnię, a jej kontrole pojawią się tutaj.",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "stan z ostatniego otwarcia",
  "checks.ruleDetail": "Zasada: {rule} · {cite}",
  "checkRule.stop_spacing": "Odległość między przystankami",
  "checkRule.stop_near_junction": "Przystanek tuż przed skrzyżowaniem",
  "checks.customGroup": "Własne zasady",
  "checks.customMin": "{rule}: {what} wynosi {value}, mniej niż minimum {limit}.",
  "checks.customMax": "{rule}: {what} wynosi {value}, więcej niż maksimum {limit}.",
  "checkRule.brt_corridor": "Układ korytarza BRT",
  "checks.brtSide":
    "{line}: buspas biegnie przy krawężnikach, gdzie przeszkadzają skręcające i parkujące pojazdy oraz dostawy. BRT Standard najwyżej ocenia buspas na środku jezdni.",
  "checks.brtNoPassing":
    "{line}: stacje nie mają pasa do wyprzedzania, więc autobus przy peronie zatrzymuje kolejne, a kursy ekspresowe nie mogą wyprzedzić. BRT Standard zaleca pasy do wyprzedzania na stacjach.",
  "checkRule.stop_length": "Długość przystanku dla jego stanowisk",
  "checkRule.step_free_stops": "Wsiadanie bez stopni na przystankach",
  "checks.stopShort":
    "{line}: przystanek {stop} ma {length}, ale {areas} stanowisk dla pojazdów długości {vehicle} potrzebuje {need}. Autobusy czekają na pasie za przystankiem.",
  "checks.stopStepUp":
    "{line}: przystanek {stop}: krawężnik ma {kerb}, podłoga pojazdu {floor}, stopień w górę {step}, więcej niż {limit}. Podnieś krawężnik, aby wsiadać bez stopni.",
  "checks.stopStepDown":
    "{line}: przystanek {stop}: krawężnik ma {kerb}, {step} ponad podłogą pojazdu {floor}, więcej niż {limit}. Obniż krawężnik, inaczej drzwi nie otworzą się nad nim.",
  "checkRule.platform_width": "Szerokość peronu",
  "checkRule.platform_alignment": "Perony na łukach lub spadkach",
  "checks.platformWidthSide":
    "{mode}: perony boczne mają {width} szerokości, mniej niż minimum {min} ({stations}). Czekający tłoczą się w strefie niebezpiecznej przy krawędzi. Poszerz je w Zasadach projektowania.",
  "checks.platformWidthIsland":
    "{mode}: perony wyspowe mają {width} szerokości, mniej niż minimum {min} ({stations}). Czekający tłoczą się w strefach niebezpiecznych przy krawędziach. Poszerz je w Zasadach projektowania.",
  "checkRule.transfer_walk": "Dojście przy przesiadce",
  "checks.transferWalk":
    "{a} i {b} krzyżują się, ale ich najbliższe przystanki, {from} i {to}, dzieli {distance}, więcej niż {limit}: przesiadający się idą daleko. Umieść przystanek każdej linii blisko skrzyżowania.",
  "checks.spacingShort":
    "{line}: przystanki {from} i {to} dzieli {distance}, mniej niż najkrótsza odległość {limit}.",
  "checks.spacingLong":
    "{line}: przystanki {from} i {to} dzieli {distance}, więcej niż najdłuższa odległość {limit}.",
  "checkRule.curve_radius": "Promień łuku",
  "checkRule.gradient": "Największe pochylenie",
  "checkRule.platform_length": "Długość peronu dla najdłuższego pociągu",
  "checkRule.track_clearance": "Odległość między torami",
  "checkRule.switch_placement": "Rozjazdy na prostym, poziomym torze",
  "checkRule.signal_spacing": "Odstęp sygnałów i droga hamowania",
  "checkRule.level_crossings": "Przejazdy kolejowe",
  "checkRule.terminus_turnback": "Zawracanie na końcach linii",
  "checkRule.stabling_length": "Długość torów postojowych",
  "checkRule.street_running": "Tramwaje w ruchu ulicznym",
  "checkRule.cycling_and_rails": "Rowerzyści i szyny tramwajowe",
  "checkRule.dedicated_lanes": "Autobusy w ruchu ulicznym",
  "checkRule.line_directness": "Bezpośrednia trasa",
  "checkRule.swept_path": "Obrys zajętości na zakrętach i przystankach",
  "checks.streetLine": "Linia uliczna · {name}",
  "checks.railway": "Kolej",
  "checks.depot": "Zajezdnia · {name}",
  "undo.undo": "Cofnij",
  "undo.redo": "Ponów",
  "tour.checks.title": "Kontrole",
  "tour.checks.body":
    "Dzwonek pokazuje kontrole wszystkich trybów, najpierw błędy: linie uliczne, kolej, zajezdnie i linie wtyczek. Wybierz jedną, aby zobaczyć, gdzie jest.",
  "settings.serverTab": "Serwer",
  "settings.server.local":
    "MobSimLab działa na tym komputerze. Zamiast tego możesz połączyć tę aplikację z serwerem MobSimLab działającym w tle, na przykład z serwerem Docker.",
  "settings.server.address": "Adres serwera",
  "settings.server.connect": "Połącz",
  "settings.server.note":
    "Aplikacja sprawdzi serwer i zapyta przed przełączeniem. Projekty na tym komputerze zostaną tutaj: przenieś je, zapisując jako pliki .mslab. Wrócić możesz w Ustawieniach aplikacji (⌘, lub Ctrl+,).",
} satisfies WorkspaceUiMessages;
