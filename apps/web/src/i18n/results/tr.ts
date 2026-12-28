import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (tr). */
export const resultsTr = {
  "results.saved": "Projeyle birlikte kaydedildi.",
  "results.savedAt": "Projeyle birlikte kaydedildi, {when} tarihinde hesaplandı.",
  "results.stale": "Güncel değil: hesaplandığından beri bağlı olduğu bir şey değişti.",
  "results.staleAt": "Güncel değil: {when} tarihinde hesaplandığından beri bağlı olduğu bir şey değişti.",
  "results.recalculate": "Yeniden hesapla",
  "results.recalculating": "Yeniden hesaplanıyor…",
  "results.saveFailed": "Projeyle birlikte kaydedilemedi: {error}",
  "results.noRun":
    "{scenario} için henüz tam simülasyon yok: biri çalıştırılana kadar yolcu sayıları formül tahminlerinden gelir.",
  "results.openSimLab": "Sim Lab'i aç",
  "results.fromRun": "Yolcu sayıları {when} tarihli tam simülasyondan.",
  "results.fromOlderRun":
    "Yolcu sayıları {when} tarihli tam simülasyondan, Sim Lab'de seçildi (en yenisi değil).",
  "results.changedSinceRun":
    "Proje {when} tarihli tam simülasyondan bu yana değişti: tabloları güncellemek için Sim Lab'de yeniden çalıştırın.",
  "results.calculating": "Hesaplanıyor",
  "results.step.railway": "Demiryolu oluşturuluyor",
  "results.step.service": "Hafta içi seferleri planlanıyor",
  "results.step.timetable": "Sefer tarifesi planlanıyor: {day}",
  "results.step.timetables": "Sefer tarifeleri planlanıyor",
  "results.step.costs": "Maliyetler için miktarlar hesaplanıyor",
  "results.step.benefits": "Faydalar için yolculuk süreleri hesaplanıyor",
  "results.timeLeft": "yaklaşık {time} kaldı",
  "results.sec": "{n} sn",
  "results.min": "{n} dk",
  "results.waitingMapData": "OpenStreetMap harita verileri bekleniyor",
  "results.done": "Tamamlandı",
  "results.staleBar":
    "Tablolar, maliyetler, tarifeler ve şema güncel değil: proje hesaplamadan sonra değişti.",
  "results.notCalculated": "Henüz hesaplanmadı: bu demiryolundan henüz hiçbir şey hesaplanmadı.",
  "results.notCalculatedRun":
    "Henüz hesaplanmadı: bu demiryolundan henüz hiçbir şey hesaplanmadı. Hesaplamak için Sim Lab'de çalıştırın.",
  "results.staleBarRun":
    "Tablolar, maliyetler, tarifeler ve şema güncel değil: proje hesaplamadan sonra değişti. Güncellemek için Sim Lab'de çalıştırın.",
} satisfies ResultsMessages;
