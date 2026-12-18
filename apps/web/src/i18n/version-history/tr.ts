import type { VersionHistoryMessages } from "./en";

/** Version history messages (tr). */
export const versionHistoryTr = {
  "history.title": "Sürüm geçmişi",
  "history.kept":
    "Her kayıt saklanır: son 24 saatin tümü, sonra bir hafta boyunca saatte bir, sonra 90 gün boyunca günde bir.",
  "history.part": "Bölüm",
  "history.version": "Sürüm {n}",
  "history.current": "Güncel",
  "history.agent": "{name} (ajan)",
  "history.stations": "İstasyonlar: {n}",
  "history.tracks": "Raylar: {n}",
  "history.km": "Ray km: {n}",
  "history.lines": "Hatlar: {n}",
  "history.restoredFrom": "{n} sürümünden geri yüklendi",
  "history.preview": "Haritada göster",
  "history.restore": "Geri yükle",
  "history.restored": "Sürüm {n}, sürüm {m} olarak geri yüklendi.",
  "history.clash": "Biri bu bölümü az önce kaydetti. Yeniden deneyin.",
  "history.unsaved": "Son değişiklikleriniz hâlâ kaydediliyor. Birazdan yeniden deneyin.",
  "history.empty": "Henüz saklanan sürüm yok.",
  "history.more": "Daha eski sürümleri göster",
  "history.previewing": "{when} tarihli sürüm {n} haritada mor renkte gösteriliyor. Proje değişmez.",
  "history.back": "Geçmişe dön",
  "history.closePreview": "Önizlemeyi kapat",
  "history.bigRemoval":
    "Bu değişiklik demiryolunun {total} istasyon, hat ve makasından {removed} tanesini kaldırıyor. Siz seçene kadar kaydedilmez.",
  "history.saveAnyway": "Yine de kaydet",
  "history.deleteOlder": "Eski sürümleri sil",
  "history.deleteOlderAsk": "Geçerli sürüm dışındaki tüm sürümler silinsin mi? Bu geri alınamaz.",
  "history.deletedOlder": "{n} eski sürüm silindi.",
} satisfies VersionHistoryMessages;
