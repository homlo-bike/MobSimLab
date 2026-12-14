import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (nl). */
export const workspaceUiNl = {
  "checks.menu": "Controles",
  "checks.menuCount": "Controles: {errors} fouten, {warnings} waarschuwingen",
  "checks.title": "Controles van alle modi",
  "checks.none":
    "Nog niets te controleren. Teken een lijn, een spoorlijn of een depot en de controles verschijnen hier.",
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
  "checks.lastOpened": "stand bij laatste keer openen",
  "checks.ruleDetail": "Regel: {rule} · {cite}",
  "checkRule.stop_spacing": "Halteafstand",
  "checkRule.stop_near_junction": "Halte vlak voor een kruispunt",
  "checks.customGroup": "Eigen regels",
  "checks.customMin": "{rule}: {what} is {value}, minder dan het minimum van {limit}.",
  "checks.customMax": "{rule}: {what} is {value}, meer dan het maximum van {limit}.",
  "checkRule.brt_corridor": "Inrichting van de BRT-corridor",
  "checks.brtSide":
    "{line}: de busbaan ligt langs de stoeprand, waar afslaand en parkerend verkeer en bevoorrading in de weg zitten. De BRT Standard scoort een busbaan in het midden van de weg het hoogst.",
  "checks.brtNoPassing":
    "{line}: de stations hebben geen inhaalstrook, dus een bus aan het perron houdt de bussen erachter op en sneldiensten kunnen niet inhalen. De BRT Standard raadt inhaalstroken bij stations aan.",
  "checkRule.stop_length": "Haltelengte voor haar halteplaatsen",
  "checkRule.step_free_stops": "Drempelloos instappen bij haltes",
  "checks.stopShort":
    "{line}: halte {stop} is {length} lang, maar {areas} halteplaatsen voor voertuigen van {vehicle} hebben {need} nodig. Bussen wachten in de rijstrook achter de halte.",
  "checks.stopStepUp":
    "{line}: halte {stop}: de rand is {kerb} hoog en de vloer {floor}, een opstap van {step}, meer dan {limit}. Verhoog de rand voor drempelloos instappen.",
  "checks.stopStepDown":
    "{line}: halte {stop}: de rand is {kerb} hoog, {step} boven de vloer van {floor}, meer dan {limit}. Verlaag de rand, anders kunnen de deuren er niet boven open.",
  "checkRule.platform_width": "Perronbreedte",
  "checkRule.platform_alignment": "Perrons in bochten of op hellingen",
  "checks.platformWidthSide":
    "{mode}: zijperrons zijn {width} breed, smaller dan het minimum van {min} ({stations}). Wachtenden staan in de gevarenzone langs de rand. Verbreed ze in Ontwerpregels.",
  "checks.platformWidthIsland":
    "{mode}: eilandperrons zijn {width} breed, smaller dan het minimum van {min} ({stations}). Wachtenden staan in de gevarenzones langs de randen. Verbreed ze in Ontwerpregels.",
  "checkRule.transfer_walk": "Overstaploopafstand",
  "checks.transferWalk":
    "{a} en {b} kruisen elkaar, maar hun dichtstbijzijnde haltes, {from} en {to}, liggen {distance} uit elkaar, verder dan {limit}: overstappers lopen ver. Leg van elke lijn een halte bij de kruising.",
  "checks.spacingShort":
    "{line}: haltes {from} en {to} liggen {distance} uit elkaar, dichter dan de kortste afstand van {limit}.",
  "checks.spacingLong":
    "{line}: haltes {from} en {to} liggen {distance} uit elkaar, verder dan de langste afstand van {limit}.",
  "checkRule.curve_radius": "Boogstraal",
  "checkRule.gradient": "Maximale helling",
  "checkRule.platform_length": "Perronlengte voor de langste trein",
  "checkRule.track_clearance": "Afstand tussen sporen",
  "checkRule.switch_placement": "Wissels op recht, vlak spoor",
  "checkRule.signal_spacing": "Seinafstand en remweg",
  "checkRule.level_crossings": "Overwegen",
  "checkRule.terminus_turnback": "Keren aan de lijneinden",
  "checkRule.stabling_length": "Lengte van opstelsporen",
  "checkRule.street_running": "Trams in het wegverkeer",
  "checkRule.cycling_and_rails": "Fietsers en tramrails",
  "checkRule.dedicated_lanes": "Bussen in het wegverkeer",
  "checkRule.line_directness": "Directe route",
  "checkRule.swept_path": "Veegbaan bij bochten en haltes",
  "checks.streetLine": "Straatlijn · {name}",
  "checks.railway": "Spoorweg",
  "checks.depot": "Depot · {name}",
  "undo.undo": "Ongedaan maken",
  "undo.redo": "Opnieuw",
  "tour.checks.title": "Controles",
  "tour.checks.body":
    "De bel toont de controles van alle modi, fouten eerst: straatlijnen, de spoorweg, depots en de lijnen van plug-ins. Kies er een om te zien waar het is.",
  "settings.serverTab": "Server",
  "settings.server.local":
    "MobSimLab draait op deze computer. U kunt deze app in plaats daarvan verbinden met een MobSimLab-server die op de achtergrond draait, zoals de Docker-server.",
  "settings.server.address": "Serveradres",
  "settings.server.connect": "Verbinden",
  "settings.server.note":
    "De app controleert de server en vraagt het voordat hij overschakelt. Projecten op deze computer blijven hier: verplaats ze door ze als .mslab-bestanden op te slaan. Terugschakelen kan in de Instellingen van de app (⌘, of Ctrl+,).",
} satisfies WorkspaceUiMessages;
