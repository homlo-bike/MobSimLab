import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (sw). */
export const workspaceUiSw = {
  "checks.menu": "Ukaguzi",
  "checks.menuCount": "Ukaguzi: makosa {errors}, maonyo {warnings}",
  "checks.title": "Ukaguzi wa njia zote",
  "checks.none": "Bado hakuna cha kukagua. Chora laini, reli au bohari na ukaguzi wake utaonekana hapa.",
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
  "checks.lastOpened": "kama ilivyokuwa ilipofunguliwa mwisho",
  "checks.ruleDetail": "Kanuni: {rule} · {cite}",
  "checkRule.stop_spacing": "Umbali kati ya vituo",
  "checkRule.stop_near_junction": "Kituo kabla tu ya makutano",
  "checks.customGroup": "Kanuni zako mwenyewe",
  "checks.customMin": "{rule}: {what} ni {value}, chini ya kiwango cha chini cha {limit}.",
  "checks.customMax": "{rule}: {what} ni {value}, zaidi ya kiwango cha juu cha {limit}.",
  "checkRule.brt_corridor": "Mpangilio wa ukanda wa BRT",
  "checks.brtSide":
    "{line}: njia ya mabasi inapita kando ya kingo, ambapo magari yanayogeuka, yanayoegeshwa na usafirishaji huzuia. BRT Standard hupa alama za juu njia iliyo katikati ya barabara.",
  "checks.brtNoPassing":
    "{line}: vituo havina njia ya kupita, hivyo basi lililo jukwaani huchelewesha mabasi ya nyuma na huduma za haraka haziwezi kupita. BRT Standard inapendekeza njia za kupita vituoni.",
  "checkRule.stop_length": "Urefu wa kituo kwa maeneo yake ya kupakia",
  "checkRule.step_free_stops": "Kupanda bila ngazi vituoni",
  "checks.stopShort":
    "{line}: kituo {stop} kina urefu wa {length}, lakini maeneo {areas} ya kupakia kwa magari ya {vehicle} yanahitaji {need}. Mabasi husubiri kwenye njia nyuma ya kituo.",
  "checks.stopStepUp":
    "{line}: kituo {stop}: ukingo una kimo cha {kerb} na sakafu ya gari {floor}, ngazi ya kupanda ya {step}, zaidi ya {limit}. Inua ukingo kwa kupanda bila ngazi.",
  "checks.stopStepDown":
    "{line}: kituo {stop}: ukingo una kimo cha {kerb}, {step} juu ya sakafu ya gari ya {floor}, zaidi ya {limit}. Shusha ukingo, la sivyo milango haiwezi kufunguka juu yake.",
  "checkRule.platform_width": "Upana wa jukwaa",
  "checkRule.platform_alignment": "Majukwaa kwenye mikunjo au miteremko",
  "checks.platformWidthSide":
    "{mode}: majukwaa ya pembeni yana upana wa {width}, chini ya kiwango cha chini cha {min} ({stations}). Wanaosubiri hujazana katika eneo la hatari ukingoni. Yapanue katika Kanuni za usanifu.",
  "checks.platformWidthIsland":
    "{mode}: majukwaa ya kisiwa yana upana wa {width}, chini ya kiwango cha chini cha {min} ({stations}). Wanaosubiri hujazana katika maeneo ya hatari kando. Yapanue katika Kanuni za usanifu.",
  "checkRule.transfer_walk": "Kutembea kubadilisha usafiri",
  "checks.transferWalk":
    "{a} na {b} zinakatiza, lakini vituo vyao vilivyo karibu zaidi, {from} na {to}, viko {distance} mbali, zaidi ya {limit}: wanaobadilisha njia hutembea mbali. Weka kituo cha kila njia karibu na makutano.",
  "checks.spacingShort":
    "{line}: vituo {from} na {to} viko umbali wa {distance}, karibu kuliko umbali mfupi zaidi wa {limit}.",
  "checks.spacingLong":
    "{line}: vituo {from} na {to} viko umbali wa {distance}, mbali kuliko umbali mrefu zaidi wa {limit}.",
  "checkRule.curve_radius": "Kipenyo cha kona",
  "checkRule.gradient": "Mteremko mkubwa zaidi",
  "checkRule.platform_length": "Urefu wa jukwaa kwa treni ndefu zaidi",
  "checkRule.track_clearance": "Umbali kati ya njia za reli",
  "checkRule.switch_placement": "Swichi kwenye njia iliyonyooka na tambarare",
  "checkRule.signal_spacing": "Nafasi ya ishara na umbali wa kufunga breki",
  "checkRule.level_crossings": "Vivuko vya reli barabarani",
  "checkRule.terminus_turnback": "Kugeuka mwishoni mwa mstari",
  "checkRule.stabling_length": "Urefu wa njia za kuegesha",
  "checkRule.street_running": "Tramu katika msongamano wa barabarani",
  "checkRule.cycling_and_rails": "Waendesha baiskeli na reli za tramu",
  "checkRule.dedicated_lanes": "Mabasi katika msongamano wa barabarani",
  "checkRule.line_directness": "Njia ya moja kwa moja",
  "checkRule.swept_path": "Njia ya mzunguko kwenye kona na vituo",
  "checks.streetLine": "Laini ya barabarani · {name}",
  "checks.railway": "Reli",
  "checks.depot": "Bohari · {name}",
  "undo.undo": "Tendua",
  "undo.redo": "Rudia",
  "tour.checks.title": "Ukaguzi",
  "tour.checks.body":
    "Kengele inaorodhesha ukaguzi wa njia zote, makosa kwanza: laini za barabarani, reli, bohari na laini za programu-jalizi. Chagua mmoja kuona ulipo.",
  "settings.serverTab": "Seva",
  "settings.server.local":
    "MobSimLab inaendeshwa kwenye kompyuta hii. Badala yake unaweza kuunganisha programu hii na seva ya MobSimLab inayoendeshwa chinichini, kama seva ya Docker.",
  "settings.server.address": "Anwani ya seva",
  "settings.server.connect": "Unganisha",
  "settings.server.note":
    "Programu hukagua seva na kuuliza kabla ya kubadilisha. Miradi iliyo kwenye kompyuta hii inabaki hapa: ihamishe kwa kuihifadhi kama faili za .mslab. Unaweza kurudi katika Mipangilio ya programu (⌘, au Ctrl+,).",
} satisfies WorkspaceUiMessages;
