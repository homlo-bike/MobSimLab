import type { AreaMessages } from "./en";

/** Project area messages (tr). */
export const areaTr = {
  "aw.title": "Proje alanı",
  "aw.editing": "{name} alanı düzenleniyor",
  "aw.search": "Oraya gitmek ve OSM bölgelerini listelemek için Humus gibi bir yer arayın",
  "aw.tools": "Çizim araçları",
  "aw.draw": "Çokgen çiz",
  "aw.osm": "OSM bölgesi",
  "aw.hint.draw":
    "Köşe eklemek için dokunun. Çokgeni kapatmak için ilk köşeye dokunun veya Enter'a basın. “Son köşeyi kaldır” ya da Geri tuşu son köşeyi kaldırır.",
  "aw.hint.edit":
    "Seçmek için bir çokgene dokunun. Taşımak için bir köşeyi sürükleyin, köşe eklemek için bir orta noktayı sürükleyin, kaldırmak için bir köşeye dokunup “Köşeyi kaldır”ı seçin.",
  "aw.removeCorner": "Köşeyi kaldır",
  "aw.removeLast": "Son köşeyi kaldır",
  "aw.statArea": "Alan",
  "aw.statDownload": "Tahmini indirme",
  "aw.mb": "{mb} MB",
  "aw.limit": "Sınır {mb} MB",
  "aw.overLimit":
    "Alan, bir projenin tutabileceği {mb} MB'tan fazla harita verisi içeriyor. Küçültün ya da güzergâhlar boyunca çokgenleri yalnızca ana yollar ve demiryolları yapın.",
  "aw.polygons": "Çokgenler",
  "aw.empty":
    "Henüz çokgen yok. Projenin kapsadığı her yerin çevresine bir tane, her şehirlerarası güzergâh boyunca da dar bir tane çizin.",
  "aw.detail.full": "Tam",
  "aw.detail.main": "Yalnızca ana yollar ve demiryolları",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "Ad",
  "aw.detail": "Ayrıntı",
  "aw.fullHelp": "Sokaklar, yollar, binalar, okullar ve hastaneler, 100 m'de nüfus, arazi.",
  "aw.mainHelp":
    "Otoyollar, ana ve birincil yollar, demiryolları, arazi, 1 km'de nüfus. Bina yok: gürültü haritası ve yürüme erişimi için güzergâh üzerindeki yerleşimleri Tam olarak çizin.",
  "aw.delete": "Çokgeni sil",
  "aw.newName": "Alan {n}",
  "aw.save": "Alanı kaydet",
  "aw.confirm.title": "Yeni kısımlar için harita verisi indirilsin mi?",
  "aw.confirm.body":
    "Yeni veya değişen: {list}. Yaklaşık {mb} MB gerekiyor. Kaldırılan kısımlar artık kullanılmaz. Siz onaylayana kadar hiçbir şey indirilmez.",
  "aw.confirm.item": "{name} ({detail}, {area} km²)",
  "aw.confirm.back": "Haritaya dön",
  "aw.confirm.save": "Kaydet ve {mb} MB indir",
  "aw.confirm.toGeofabrik":
    "Bir çokgen artık {max} km²'den büyük, bu yüzden harita verileri Overpass yerine Geofabrik'ten gelir: çokgenlerin değdiği her ülkenin, çokgenlere göre kesilmiş bir indirmesi.",
  "aw.select": "Alan seç",
  "aw.selectHint": "Projenin sınırlarını haritada çizin. Harita verisi yalnızca bunların içinde indirilir.",
  "aw.change": "Alanı değiştir",
  "aw.download": "yaklaşık {mb} MB harita verisi",
  "aw.downloadNow": "Harita verilerini şimdi indir",
  "aw.downloadNowHelp": "Araçlar sokakları, demiryollarını ve binaları projenin kendi kopyasından okur.",
  "aw.liveOnlyHelp":
    "Araçlar bunun yerine OpenStreetMap'i canlı okur: daha yavaştır ve hizmet yoğunken başarısız olabilir. Verileri daha sonra Harita verileri bölümünden indirebilirsiniz.",
  "aw.liveOnly": "harita verileri canlı okunuyor",
  "aw.outline": "Proje alanının ana hatları",
  "aw.prefsIntro":
    "Projenin çevresine çizilen çokgenler. Harita verisi yalnızca bunların içinde, her çokgenin ayrıntısında indirilir.",
  "aw.dataFrom": "{date} tarihli harita verisi",
  "aw.noData": "Harita verisi henüz indirilmedi",
  "aw.editArea": "Alanı düzenle",
  "aw.drawArea": "Alan çiz",
  "aw.refresh": "Harita verisini yenile",
  "aw.refreshHelp":
    "Yenile, aynı alan için güncel OpenStreetMap verisini indirir; o zamana kadar plan veri tarihini korur.",
  "aw.none": "Henüz proje alanı yok. Araçların harita verisi olması için bir tane çizin.",
  "aw.saved": "Alan kaydedildi.",
  "aw.data.noArea": "Önce Proje tercihleri'nde proje alanını çizin: içe aktarmalar onu kapsar.",
  "aw.data.area": "Proje alanı: {names}. İçe aktarmalar yalnızca bu çokgenleri kapsar, {area} km².",
  "aw.pop.none": "Henüz proje alanı yok. Proje tercihleri'nde çizin.",
  "aw.pop.box": "Proje alanının çokgenleri: {km2} km². İçe aktarmalar yalnızca onları kapsar.",
  "aw.tiles.other": "{count} harita karosu",
  "aw.count.other": "{count} çokgen",
  "aw.out.title": "Proje alanının dışındaki harita verileri indirilsin mi?",
  "aw.out.note":
    "{name} bölgesi proje alanının dışına taşıyor. Dışarıdaki kısmı için yeni harita verileri gerekiyor.",
  "aw.out.part": "Dışarıdaki kısım",
  "aw.out.km2": "yaklaşık {km2} km²",
  "aw.out.detail": "Dışarıdaki kısmın ayrıntısı",
  "aw.out.overLimit":
    "Bununla proje alanı, bir projenin tutabileceği {mb} MB'tan fazla harita verisi içerir. Yalnızca ana yollar ve demiryollarını seçin ya da alanı Proje tercihlerinde küçültün.",
  "aw.out.adds":
    "İndirme, bölgeyi proje alanına yeni bir çokgen olarak ekler; bunu daha sonra alan penceresinde düzenleyebilirsiniz.",
  "aw.out.keep": "Bölgeyi tut, indirme",
  "aw.out.download": "{mb} MB indir",
  "aw.out.downloading": "İndiriliyor…",
  "aw.data.regions": "Geofabrik bölgeleri",
  "aw.data.regionsHelp": "Çokgenlerin uzandığı her ülke için bir indirme; her biri çokgenlere göre kesilir.",
  "aw.outside.streetLine": "{name} hattı proje alanının dışına, harita verisi olmayan yere uzanıyor.",
  "aw.outside.pluginLine": "{name} hattı proje alanının dışına, harita verisi olmayan yere uzanıyor.",
  "aw.outside.railway": "Demiryolu proje alanının dışına, harita verisi olmayan yere uzanıyor.",
  "aw.outside.depot": "{name} deposu proje alanının dışına, harita verisi olmayan yere uzanıyor.",
  "aw.outside.cargoBike":
    "Kargo bisikleti rotası proje alanının dışına, harita verisi olmayan yere uzanıyor.",
  "aw.outside.fix": "Alanı Proje tercihleri, Proje alanı bölümünde genişletin.",
  "aw.mode": "Alan kaynağı",
  "aw.mode.auto": "Çizimimi izle",
  "aw.mode.autoHelp":
    "Alan istasyonlarınız, duraklarınız, depolarınız ve hatlarınız çevresinde oluşturulur ve siz çizdikçe onları izler.",
  "aw.mode.drawNow": "Alanı şimdi çiz",
  "aw.mode.drawNowHelp": "Başlamadan önce projenin sınırlarını haritada çizin.",
  "aw.mode.keep": "Alanını koru",
  "aw.mode.keepHelp": "Kopya, geldiği projeyle aynı alanı kapsar.",
  "aw.mode.drawn": "Çizilen alan",
  "aw.mode.drawnHelp": "Alan penceresinde çizdiğiniz çokgenler.",
  "aw.dist.station": "İstasyon çevresi (m)",
  "aw.dist.line": "Hat boyunca (m)",
  "aw.dist.help":
    "Duraklar ve depolar istasyon sayılır. Harita verileri indirildiğinde alan onların 2 km çevresini de kapsar.",
  "aw.dist.apply": "Mesafeleri uygula",
  "aw.auto.none":
    "Henüz bir şey çizilmedi. Alan, çizdiğiniz ilk istasyon, durak, depo veya hat çevresinde görünür.",
  "aw.auto.drawHint": "Alanı kendiniz çizerseniz, alan çizimi izlemeyi bırakır.",
  "aw.updating": "Proje alanı güncelleniyor",
  "aw.updatingStep": "Çizimi izliyor",
} satisfies AreaMessages;
