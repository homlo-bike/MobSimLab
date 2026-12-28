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
  "results.notCalculated": "Henüz hesaplanmadı: bu demiryolundan henüz hiçbir şey hesaplanmadı.",
  "results.calculate": "Hesapla",
  "results.noRun":
    "{scenario} için henüz tam simülasyon yok: biri çalıştırılana kadar yolcu sayıları formül tahminlerinden gelir.",
  "results.runInSimLab": "Sim Lab'de çalıştır",
  "results.fromRun": "Yolcu sayıları {when} tarihli tam simülasyondan.",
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
} satisfies ResultsMessages;
