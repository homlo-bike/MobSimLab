import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (kk). */
export const workspaceUiKk = {
  "checks.menu": "Тексерулер",
  "checks.menuCount": "Тексерулер: {errors} қате, {warnings} ескерту",
  "checks.title": "Барлық режимдердің тексерулері",
  "checks.none":
    "Әзірге тексеретін ештеңе жоқ. Желі, теміржол немесе депо сызыңыз, оның тексерулері осында көрінеді.",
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
  "checks.lastOpened": "соңғы рет ашылғандағыдай",
  "checks.ruleDetail": "Ереже: {rule} · {cite}",
  "checkRule.stop_spacing": "Аялдамалар арасындағы қашықтық",
  "checkRule.stop_near_junction": "Қиылыстың алдындағы аялдама",
  "checks.customGroup": "Өз ережелеріңіз",
  "checks.customMin": "{rule}: {what} {value}, ең аз {limit} мәнінен аз.",
  "checks.customMax": "{rule}: {what} {value}, ең көп {limit} мәнінен көп.",
  "checkRule.brt_corridor": "BRT дәлізінің орналасуы",
  "checks.brtSide":
    "{line}: автобус жолағы жиектер бойымен өтеді, онда бұрылатын және тұрақтаған көліктер мен жеткізу кедергі келтіреді. BRT Standard жолдың ортасындағы жолаққа ең жоғары балл береді.",
  "checks.brtNoPassing":
    "{line}: станцияларда басып озу жолағы жоқ, сондықтан платформадағы автобус артындағыларды ұстайды, ал экспресс қызметтер озып өте алмайды. BRT Standard станцияларда басып озу жолақтарын ұсынады.",
  "checkRule.stop_length": "Отырғызу орындарына арналған аялдама ұзындығы",
  "checkRule.step_free_stops": "Аялдамаларда баспалдақсыз отыру",
  "checks.stopShort":
    "{line}: {stop} аялдамасының ұзындығы {length}, бірақ {vehicle} көліктерге арналған {areas} отырғызу орнына {need} керек. Автобустар аялдама артындағы жолақта кезекке тұрады.",
  "checks.stopStepUp":
    "{line}: {stop} аялдамасы: жиек биіктігі {kerb}, көлік едені {floor}, жоғары баспалдақ {step}, {limit} мәнінен көп. Баспалдақсыз отыру үшін жиекті көтеріңіз.",
  "checks.stopStepDown":
    "{line}: {stop} аялдамасы: жиек биіктігі {kerb}, көліктің {floor} еденінен {step} жоғары, {limit} мәнінен көп. Жиекті төмендетіңіз, әйтпесе есіктер оның үстінен ашылмайды.",
  "checkRule.platform_width": "Платформа ені",
  "checkRule.platform_alignment": "Иіндегі не еңістегі платформалар",
  "checks.platformWidthSide":
    "{mode}: бүйір платформалардың ені {width}, ең аз {min} мәнінен тар ({stations}). Күтушілер жиектегі қауіпті аймаққа жиналады. Оларды Жобалау ережелерінде кеңейтіңіз.",
  "checks.platformWidthIsland":
    "{mode}: арал платформалардың ені {width}, ең аз {min} мәнінен тар ({stations}). Күтушілер жиектердегі қауіпті аймақтарға жиналады. Оларды Жобалау ережелерінде кеңейтіңіз.",
  "checkRule.transfer_walk": "Ауысуға жаяу жол",
  "checks.transferWalk":
    "{a} мен {b} қиылысады, бірақ олардың ең жақын аялдамалары, {from} мен {to}, {distance} қашықтықта, {limit} мәнінен көп: ауысатындар алыс жаяу жүреді. Қиылыс маңына әр бағыттың аялдамасын қойыңыз.",
  "checks.spacingShort":
    "{line}: {from} және {to} аялдамаларының арасы {distance}, бұл ең қысқа қашықтық {limit} мәнінен жақын.",
  "checks.spacingLong":
    "{line}: {from} және {to} аялдамаларының арасы {distance}, бұл ең ұзын қашықтық {limit} мәнінен алыс.",
  "checkRule.curve_radius": "Қисық радиусы",
  "checkRule.gradient": "Ең үлкен еңіс",
  "checkRule.platform_length": "Ең ұзын пойызға арналған платформа ұзындығы",
  "checkRule.track_clearance": "Жолдар арасындағы қашықтық",
  "checkRule.switch_placement": "Бағыттамалар түзу, тегіс жолда",
  "checkRule.signal_spacing": "Сигналдар аралығы және тежеу қашықтығы",
  "checkRule.level_crossings": "Өткелдер",
  "checkRule.terminus_turnback": "Желі ұштарында кері бұрылу",
  "checkRule.stabling_length": "Тұрақ жолдарының ұзындығы",
  "checkRule.street_running": "Жол қозғалысындағы трамвайлар",
  "checkRule.cycling_and_rails": "Велосипедшілер мен трамвай рельстері",
  "checkRule.dedicated_lanes": "Жол қозғалысындағы автобустар",
  "checkRule.line_directness": "Тура бағыт",
  "checkRule.swept_path": "Бұрылыстар мен аялдамалардағы сыпыру ізі",
  "checks.streetLine": "Көше желісі · {name}",
  "checks.railway": "Теміржол",
  "checks.depot": "Депо · {name}",
  "undo.undo": "Болдырмау",
  "undo.redo": "Қайталау",
  "tour.checks.title": "Тексерулер",
  "tour.checks.body":
    "Қоңырау барлық режимдердің тексерулерін көрсетеді, алдымен қателер: көше желілері, теміржол, деполар және плагиндердің желілері. Қай жерде екенін көру үшін біреуін таңдаңыз.",
  "settings.serverTab": "Сервер",
  "settings.server.local":
    "MobSimLab осы компьютерде жұмыс істеп тұр. Оның орнына бұл қолданбаны фонда жұмыс істейтін MobSimLab серверіне, мысалы, Docker серверіне қосуға болады.",
  "settings.server.address": "Сервер мекенжайы",
  "settings.server.connect": "Қосылу",
  "settings.server.note":
    "Қолданба серверді тексеріп, ауыспас бұрын сұрайды. Осы компьютердегі жобалар осында қалады: оларды .mslab файлдары ретінде сақтап көшіріңіз. Қолданба параметрлерінде (⌘, немесе Ctrl+,) қайта ауысуға болады.",
} satisfies WorkspaceUiMessages;
