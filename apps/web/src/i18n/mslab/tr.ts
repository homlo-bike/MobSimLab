import type { MslabMessages } from "./en";

/** .mslab project file messages (tr). */
export const mslabTr = {
  "menu.saveMslab": ".mslab dosyası olarak kaydet",
  "home.openMslab": ".mslab dosyası aç",
  "home.openingMslab": "Dosya açılıyor…",
  "home.openedMslab": "“{name}” yeni proje olarak açıldı.",
  "home.leftOut": "Alınmayanlar: {list}",
  "mslab.body":
    "Projenin çizimlerini, tercihlerini, senaryolarını ve eklentilerini herhangi bir MobSimLab’da yeniden açabileceğiniz tek bir dosyaya kaydeder.",
  "mslab.runs": "Kayıtlı simülasyon çalıştırmalarını ekle (dosya büyür)",
  "mslab.map":
    "Statik görüntüleyici için harita verilerini ekle: proje alanının sokakları, binaları, nüfusu ve ülke verileri (dosya büyür; birkaç dakika sürebilir)",
  "static.empty":
    "Bu sitede henüz proje yok. .mslab dosyalarını projects klasörüne koyun ve tools/add-projects.mjs dosyasını çalıştırın.",
  "mslab.save": "Dosyayı kaydet",
  "savedFiles.title": "Kaydedilen proje dosyaları",
  "savedFiles.intro":
    "Kaydedilen bir .mslab dosyasının neleri içereceğini seçin. Dosyadan açılan proje bu verileri hemen kullanır. Boyutlar dosya sıkıştırılmadan öncedir.",
  "savedFiles.refresh": "Yenile",
  "savedFiles.loadFailed": "Boyutlar yüklenemedi.",
  "savedFiles.whenSaving": "Dosya kaydedilirken oluşturulur",
  "savedFiles.none": "Henüz yok",
  "savedFiles.from": "Kaynak: {source}",
  "savedFiles.at": "Son güncelleme {date}",
  "savedFiles.update": "Güncelle",
  "savedFiles.updateOf": "{name} güncelle",
  "savedFiles.always": "Her zaman kaydedilir",
  "savedFiles.later": "Henüz dosyalara kaydedilmiyor: sonraki bir güncellemeyle gelecek",
  "savedFiles.include": "{name} kaydedilen dosyalara dahil edilsin",
  "savedFiles.total": "Şu an dosyalara kaydedilen: sıkıştırmadan önce {size}",
  "savedFiles.design": "Çizimler ve ayarlar",
  "savedFiles.vehicles": "Kendi araçlar ve filo",
  "savedFiles.processed": "Hesaplanan sonuçlar (tarifeler, tablolar, CBS, şema)",
  "savedFiles.runs": "Simülasyon ve talep çalıştırmaları (OD matrisleriyle)",
  "savedFiles.comments": "Yorumlar ve tartışmalar",
  "savedFiles.history": "Değişiklik geçmişi",
  "savedFiles.osm": "Proje alanının OpenStreetMap verileri",
  "savedFiles.liveTiles": "Araçların canlı indirdiği harita karoları",
  "savedFiles.elevation": "Yükseklik",
  "savedFiles.population": "Nüfus",
  "savedFiles.uploads": "Yüklediğiniz harita, yükseklik ve nüfus dosyaları",
  "savedFiles.facts": "Konum bilgileri (ülke, tatiller, iklim)",
  "savedFiles.economy": "Ekonomik veriler (Dünya Bankası)",
  "savedFiles.otherFetched": "Diğer indirilen veriler (paylaşımlı bisikletler, su derinlikleri, yerler)",
  "savedFiles.viewerMap": "Statik görüntüleyici için harita verileri",
  "mslab.results": "Araçların hesapladığı sonuçları dahil et (proje yeniden hesaplamadan açılır)",
  "mslab.vehicles": "Projenin kendi araçlarını ve filosunu dahil et",
  "mslab.fromPrefs": "Bu seçimler Proje tercihleri → Kaydedilen proje dosyaları'ndan gelir.",
  "mslab.comments": "Yorumları ve tartışmaları dahil et",
  "mslab.history": "Değiştirilen değerlerin geçmişini dahil et",
  "mslab.fetched":
    "İndirilen verileri dahil et (harita karoları, yükseklik, nüfus, iklim ve ekonomi rakamları), proje tercihlerinde seçildiği gibi",
  "mslab.fromFile": "proje dosyasından",
  "missingData.title": "Dosyanın getirmediği veriler",
  "missingData.body":
    "“{name}” aşağıdaki veriler olmadan açıldı. Siz istemeden hiçbir şey indirilmez. İndir, projeyi indirmeyi başlattığınız yerde açar.",
  "missingData.download": "İndir",
  "missingData.downloadOf": "{name} indir",
  "missingData.later": "Şimdi değil",
  "missingData.tooLarge":
    "Dosya, bu MobSimLab'in açtığı {max} boyutundan büyük; bu yüzden şunlar olmadan açıldı: {list}.",
} satisfies MslabMessages;
