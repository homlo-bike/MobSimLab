import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (tr). */
export const workspaceUiTr = {
  "checks.menu": "Denetimler",
  "checks.menuCount": "Denetimler: {errors} hata, {warnings} uyarı",
  "checks.title": "Tüm modların denetimleri",
  "checks.none":
    "Henüz denetlenecek bir şey yok. Bir hat, demiryolu ya da depo çizin, denetimleri burada görünür.",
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
  "checks.lastOpened": "son açıldığındaki haliyle",
  "checks.ruleDetail": "Kural: {rule} · {cite}",
  "checkRule.stop_spacing": "Durak aralığı",
  "checkRule.stop_near_junction": "Kavşaktan hemen önce durak",
  "checks.customGroup": "Kendi kurallarınız",
  "checks.customMin": "{rule}: {what} {value}, en az {limit} değerinden düşük.",
  "checks.customMax": "{rule}: {what} {value}, en çok {limit} değerinden yüksek.",
  "checkRule.brt_corridor": "BRT koridoru düzeni",
  "checks.brtSide":
    "{line}: otobüs yolu bordürler boyunca gidiyor; dönen ve park eden araçlar ile teslimatlar engel oluyor. BRT Standard yolun ortasındaki otobüs yoluna en yüksek puanı verir.",
  "checks.brtNoPassing":
    "{line}: istasyonlarda geçiş şeridi yok, bu yüzden perondaki otobüs arkadakileri bekletir ve ekspres seferler geçemez. BRT Standard istasyonlarda geçiş şeritleri önerir.",
  "checkRule.stop_length": "Yükleme yerleri için durak uzunluğu",
  "checkRule.step_free_stops": "Duraklarda basamaksız biniş",
  "checks.stopShort":
    "{line}: {stop} durağı {length} uzunluğunda, ancak {vehicle} araçlar için {areas} yükleme yeri {need} gerektirir. Otobüsler durağın arkasındaki şeritte kuyruk olur.",
  "checks.stopStepUp":
    "{line}: {stop} durağı: bordür {kerb} yüksekliğinde, araç tabanı {floor}, yukarı basamak {step}, {limit} değerinden fazla. Basamaksız biniş için bordürü yükseltin.",
  "checks.stopStepDown":
    "{line}: {stop} durağı: bordür {kerb} yüksekliğinde, {floor} araç tabanından {step} yukarıda, {limit} değerinden fazla. Bordürü alçaltın, yoksa kapılar üzerinde açılamaz.",
  "checkRule.platform_width": "Peron genişliği",
  "checkRule.platform_alignment": "Kurpta veya eğimde peronlar",
  "checks.platformWidthSide":
    "{mode}: yan peronlar {width} genişliğinde, en az {min} değerinden dar ({stations}). Bekleyenler kenardaki tehlike alanına sıkışır. Tasarım kurallarında genişletin.",
  "checks.platformWidthIsland":
    "{mode}: ada peronlar {width} genişliğinde, en az {min} değerinden dar ({stations}). Bekleyenler kenarlardaki tehlike alanlarına sıkışır. Tasarım kurallarında genişletin.",
  "checkRule.transfer_walk": "Aktarma yürüyüşü",
  "checks.transferWalk":
    "{a} ile {b} kesişiyor, ancak en yakın durakları {from} ile {to} arasında {distance} var, {limit} değerinden fazla: hat değiştirenler uzun yürür. Kesişmenin yakınına her hattın bir durağını koyun.",
  "checks.spacingShort":
    "{line}: {from} ve {to} durakları arasında {distance} var; bu, en kısa aralık olan {limit} değerinden daha yakın.",
  "checks.spacingLong":
    "{line}: {from} ve {to} durakları arasında {distance} var; bu, en uzun aralık olan {limit} değerinden daha uzak.",
  "checkRule.curve_radius": "Kurp yarıçapı",
  "checkRule.gradient": "En büyük eğim",
  "checkRule.platform_length": "En uzun tren için peron uzunluğu",
  "checkRule.track_clearance": "Hatlar arası mesafe",
  "checkRule.switch_placement": "Makaslar düz ve yatay hatta",
  "checkRule.signal_spacing": "Sinyal aralığı ve fren mesafesi",
  "checkRule.level_crossings": "Hemzemin geçitler",
  "checkRule.terminus_turnback": "Hat uçlarında geri dönüş",
  "checkRule.stabling_length": "Park hattı uzunluğu",
  "checkRule.street_running": "Karayolu trafiğinde tramvaylar",
  "checkRule.cycling_and_rails": "Bisikletliler ve tramvay rayları",
  "checkRule.dedicated_lanes": "Karayolu trafiğinde otobüsler",
  "checkRule.line_directness": "Doğrudan güzergâh",
  "checkRule.swept_path": "Dönüşlerde ve duraklarda süpürme izi",
  "checks.streetLine": "Karayolu hattı · {name}",
  "checks.railway": "Demiryolu",
  "checks.depot": "Depo · {name}",
  "undo.undo": "Geri al",
  "undo.redo": "Yinele",
  "tour.checks.title": "Denetimler",
  "tour.checks.body":
    "Zil tüm modların denetimlerini, önce hatalar olmak üzere listeler: karayolu hatları, demiryolu, depolar ve eklentilerin hatları. Nerede olduğunu görmek için birini seçin.",
  "settings.serverTab": "Sunucu",
  "settings.server.local":
    "MobSimLab bu bilgisayarda çalışıyor. Bunun yerine bu uygulamayı arka planda çalışan bir MobSimLab sunucusuna, örneğin Docker sunucusuna bağlayabilirsiniz.",
  "settings.server.address": "Sunucu adresi",
  "settings.server.connect": "Bağlan",
  "settings.server.note":
    "Uygulama sunucuyu denetler ve geçmeden önce sorar. Bu bilgisayardaki projeler burada kalır: onları .mslab dosyası olarak kaydedip taşıyın. Uygulamanın Ayarlar'ından (⌘, veya Ctrl+,) geri dönebilirsiniz.",
} satisfies WorkspaceUiMessages;
