import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (ha). */
export const workspaceUiHa = {
  "checks.menu": "Bincike",
  "checks.menuCount": "Bincike: kurakurai {errors}, gargaɗi {warnings}",
  "checks.title": "Binciken dukkan hanyoyi",
  "checks.none":
    "Babu abin da za a bincika tukuna. Zana layi, layin dogo ko tasha, binciken sa zai bayyana a nan.",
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
  "checks.lastOpened": "kamar yadda yake lokacin buɗewa ta ƙarshe",
  "checks.ruleDetail": "Doka: {rule} · {cite}",
  "checkRule.stop_spacing": "Tazarar tasha",
  "checkRule.stop_near_junction": "Tasha kusa da mahaɗa",
  "checks.customGroup": "Dokokinka",
  "checks.customMin": "{rule}: {what} shine {value}, ƙasa da mafi ƙanƙanta na {limit}.",
  "checks.customMax": "{rule}: {what} shine {value}, fiye da mafi girma na {limit}.",
  "checkRule.brt_corridor": "Tsarin hanyar BRT",
  "checks.brtSide":
    "{line}: hanyar bas tana gefen hanya, inda motocin da ke juyawa ko ajiye mota da masu kawo kaya ke hana. BRT Standard tana ba hanyar bas a tsakiyar titi maki mafi girma.",
  "checks.brtNoPassing":
    "{line}: tashoshi ba su da hanyar wucewa, don haka bas a dandali yana tsayar da na baya kuma sabis na gaggawa ba za su iya wucewa ba. BRT Standard tana ba da shawarar hanyoyin wucewa a tashoshi.",
  "checkRule.stop_length": "Tsawon tasha don wuraren lodinta",
  "checkRule.step_free_stops": "Hawa ba tare da mataki ba a tashoshi",
  "checks.stopShort":
    "{line}: tasha {stop} tana da tsawon {length}, amma wuraren lodi {areas} na motoci masu tsawon {vehicle} suna buƙatar {need}. Bas-bas suna jira a layi a bayan tashar.",
  "checks.stopStepUp":
    "{line}: tasha {stop}: gefen hanya yana da tsayin {kerb}, benen abin hawa {floor}, matakin hawa na {step}, fiye da {limit}. Ɗaga gefen hanya don hawa ba tare da mataki ba.",
  "checks.stopStepDown":
    "{line}: tasha {stop}: gefen hanya yana da tsayin {kerb}, {step} sama da benen abin hawa na {floor}, fiye da {limit}. Rage gefen hanya, in ba haka ba ƙofofi ba za su buɗe a samansa ba.",
  "checkRule.platform_width": "Faɗin dandali",
  "checkRule.platform_alignment": "Dandali a kan lanƙwasa ko gangare",
  "checks.platformWidthSide":
    "{mode}: dandalin gefe faɗinsu {width}, ƙasa da mafi ƙarancin {min} ({stations}). Masu jira suna cunkushe a yankin haɗari a gefe. Faɗaɗa su a Dokokin zane.",
  "checks.platformWidthIsland":
    "{mode}: dandalin tsibiri faɗinsu {width}, ƙasa da mafi ƙarancin {min} ({stations}). Masu jira suna cunkushe a yankunan haɗari a gefuna. Faɗaɗa su a Dokokin zane.",
  "checkRule.transfer_walk": "Tafiya don sauya layi",
  "checks.transferWalk":
    "{a} da {b} sun haɗu, amma tashoshinsu mafi kusa, {from} da {to}, suna da nisan {distance}, fiye da {limit}: masu sauya layi suna tafiya mai nisa. Sanya tashar kowane layi kusa da mahaɗar.",
  "checks.spacingShort":
    "{line}: tashoshin {from} da {to} suna da nisan {distance}, sun fi kusa da mafi gajeren tazara na {limit}.",
  "checks.spacingLong":
    "{line}: tashoshin {from} da {to} suna da nisan {distance}, sun fi nisa da mafi tsawon tazara na {limit}.",
  "checkRule.curve_radius": "Rabin diamita na lanƙwasa",
  "checkRule.gradient": "Mafi girman gangare",
  "checkRule.platform_length": "Tsawon dandamali ga jirgin ƙasa mafi tsawo",
  "checkRule.track_clearance": "Nisa tsakanin dogaye",
  "checkRule.switch_placement": "Makunni a kan dogo madaidaici kuma lebur",
  "checkRule.signal_spacing": "Tazarar sigina da nisan birki",
  "checkRule.level_crossings": "Mahaɗar dogo da hanya",
  "checkRule.terminus_turnback": "Juyawa a ƙarshen layi",
  "checkRule.stabling_length": "Tsawon dogayen ajiya",
  "checkRule.street_running": "Tarami cikin cunkoson hanya",
  "checkRule.cycling_and_rails": "Masu keke da dogayen tarami",
  "checkRule.dedicated_lanes": "Bas-bas cikin cunkoson hanya",
  "checkRule.line_directness": "Hanya kai tsaye",
  "checkRule.swept_path": "Hanyar sharewa a juyi da tasha",
  "checks.streetLine": "Layin titi · {name}",
  "checks.railway": "Layin dogo",
  "checks.depot": "Tasha · {name}",
  "undo.undo": "Soke",
  "undo.redo": "Maimaita",
  "tour.checks.title": "Bincike",
  "tour.checks.body":
    "Ƙararrawa tana jera binciken dukkan hanyoyi, kurakurai da farko: layukan titi, layin dogo, tashoshi da layukan ƙari. Zaɓi ɗaya don ganin inda yake.",
  "settings.serverTab": "Sabar",
  "settings.server.local":
    "MobSimLab yana gudana a wannan kwamfuta. Maimakon haka za ka iya haɗa wannan manhaja da sabar MobSimLab da ke gudana a bayan fage, kamar sabar Docker.",
  "settings.server.address": "Adireshin sabar",
  "settings.server.connect": "Haɗa",
  "settings.server.note":
    "Manhajar tana bincika sabar kuma tana tambaya kafin ta canza. Ayyukan da ke wannan kwamfuta suna nan: matsar da su ta hanyar ajiye su a matsayin fayilolin .mslab. Za ka iya komawa a Saitunan manhajar (⌘, ko Ctrl+,).",
} satisfies WorkspaceUiMessages;
