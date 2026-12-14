import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (uz). */
export const workspaceUiUz = {
  "checks.menu": "Tekshiruvlar",
  "checks.menuCount": "Tekshiruvlar: {errors} ta xato, {warnings} ta ogohlantirish",
  "checks.title": "Barcha rejimlar tekshiruvlari",
  "checks.none":
    "Hozircha tekshiradigan narsa yoʻq. Liniya, temir yoʻl yoki depo chizing, uning tekshiruvlari shu yerda chiqadi.",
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
  "checks.lastOpened": "oxirgi marta ochilgandagidek",
  "checks.ruleDetail": "Qoida: {rule} · {cite}",
  "checkRule.stop_spacing": "Bekatlar oralig‘i",
  "checkRule.stop_near_junction": "Chorrahadan sal oldin bekat",
  "checks.customGroup": "O‘z qoidalaringiz",
  "checks.customMin": "{rule}: {what} {value}, eng kam {limit} dan kam.",
  "checks.customMax": "{rule}: {what} {value}, eng ko‘p {limit} dan ko‘p.",
  "checkRule.brt_corridor": "BRT yo‘lagining joylashuvi",
  "checks.brtSide":
    "{line}: avtobus yo‘lagi bordyurlar bo‘ylab o‘tadi, u yerda buriluvchi va to‘xtab turgan transport hamda yetkazib berish xalaqit beradi. BRT Standard yo‘l o‘rtasidagi yo‘lakka eng yuqori ball beradi.",
  "checks.brtNoPassing":
    "{line}: bekatlarda quvib o‘tish yo‘lagi yo‘q, shuning uchun platformadagi avtobus ortidagilarni ushlab turadi va ekspress xizmatlar quvib o‘ta olmaydi. BRT Standard bekatlarda quvib o‘tish yo‘laklarini tavsiya qiladi.",
  "checkRule.stop_length": "Yuklash joylari uchun bekat uzunligi",
  "checkRule.step_free_stops": "Bekatlarda zinasiz chiqish",
  "checks.stopShort":
    "{line}: {stop} bekati {length} uzun, lekin {vehicle} transport uchun {areas} yuklash joyiga {need} kerak. Avtobuslar bekat orqasidagi yo‘lakda navbat kutadi.",
  "checks.stopStepUp":
    "{line}: {stop} bekati: bordyur {kerb} baland, transport poli {floor}, yuqoriga pog‘ona {step}, {limit} dan ko‘p. Zinasiz chiqish uchun bordyurni ko‘taring.",
  "checks.stopStepDown":
    "{line}: {stop} bekati: bordyur {kerb} baland, transportning {floor} polidan {step} yuqori, {limit} dan ko‘p. Bordyurni pasaytiring, aks holda eshiklar uning ustida ochilmaydi.",
  "checkRule.platform_width": "Platforma kengligi",
  "checkRule.platform_alignment": "Burilish yoki qiyalikdagi platformalar",
  "checks.platformWidthSide":
    "{mode}: yon platformalar kengligi {width}, eng kam {min} dan tor ({stations}). Kutayotganlar chetdagi xavfli hududda to‘planadi. Ularni Loyiha qoidalarida kengaytiring.",
  "checks.platformWidthIsland":
    "{mode}: orol platformalar kengligi {width}, eng kam {min} dan tor ({stations}). Kutayotganlar chetlardagi xavfli hududlarda to‘planadi. Ularni Loyiha qoidalarida kengaytiring.",
  "checkRule.transfer_walk": "Almashishda piyoda yo‘l",
  "checks.transferWalk":
    "{a} va {b} kesishadi, lekin ularning eng yaqin bekatlari, {from} va {to}, {distance} uzoqlikda, {limit} dan ko‘p: yo‘nalish almashtiruvchilar uzoq yuradi. Kesishma yoniga har bir yo‘nalishning bekatini qo‘ying.",
  "checks.spacingShort":
    "{line}: {from} va {to} bekatlari orasi {distance}, bu eng qisqa oraliq {limit} dan yaqin.",
  "checks.spacingLong":
    "{line}: {from} va {to} bekatlari orasi {distance}, bu eng uzun oraliq {limit} dan uzoq.",
  "checkRule.curve_radius": "Egrilik radiusi",
  "checkRule.gradient": "Eng katta nishablik",
  "checkRule.platform_length": "Eng uzun poyezd uchun platforma uzunligi",
  "checkRule.track_clearance": "Yo‘llar orasidagi masofa",
  "checkRule.switch_placement": "Strelkalar to‘g‘ri, tekis yo‘lda",
  "checkRule.signal_spacing": "Signallar oralig‘i va tormozlash masofasi",
  "checkRule.level_crossings": "Temir yo‘l kesishmalari",
  "checkRule.terminus_turnback": "Liniya oxirida qaytish",
  "checkRule.stabling_length": "Turish yo‘llari uzunligi",
  "checkRule.street_running": "Yo‘l harakatidagi tramvaylar",
  "checkRule.cycling_and_rails": "Velosipedchilar va tramvay relslari",
  "checkRule.dedicated_lanes": "Yo‘l harakatidagi avtobuslar",
  "checkRule.line_directness": "To‘g‘ri yo‘nalish",
  "checkRule.swept_path": "Burilish va bekatlarda supurib o‘tish izi",
  "checks.streetLine": "Koʻcha liniyasi · {name}",
  "checks.railway": "Temir yoʻl",
  "checks.depot": "Depo · {name}",
  "undo.undo": "Bekor qilish",
  "undo.redo": "Qaytarish",
  "tour.checks.title": "Tekshiruvlar",
  "tour.checks.body":
    "Qoʻngʻiroqcha barcha rejimlar tekshiruvlarini koʻrsatadi, avval xatolar: koʻcha liniyalari, temir yoʻl, depolar va plaginlar liniyalari. Qayerdaligini koʻrish uchun bittasini tanlang.",
  "settings.serverTab": "Server",
  "settings.server.local":
    "MobSimLab shu kompyuterda ishlamoqda. Buning oʻrniga ilovani fonda ishlaydigan MobSimLab serveriga, masalan, Docker serveriga ulashingiz mumkin.",
  "settings.server.address": "Server manzili",
  "settings.server.connect": "Ulash",
  "settings.server.note":
    "Ilova serverni tekshiradi va almashtirishdan oldin soʻraydi. Shu kompyuterdagi loyihalar shu yerda qoladi: ularni .mslab fayllari sifatida saqlab koʻchiring. Ilova sozlamalarida (⌘, yoki Ctrl+,) qaytishingiz mumkin.",
} satisfies WorkspaceUiMessages;
