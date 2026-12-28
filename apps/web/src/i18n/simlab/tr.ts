import { simlabEn } from "./en";

/** tr messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabTr: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Tüm sistemi ya da tek bir dönemi sunucuda simüle edin. Konsol her adımı çalışırken gösterir.",
  "simlab.full": "Tam simülasyon",
  "simlab.period": "Tek dönem",
  "simlab.check.capacity": "En yüksek kapasiteyi bul",
  "simlab.check.ridership": "Yolcu tahminleri",
  "simlab.check.peaks": "Sokak yoğunluklarını simüle et",
  "simlab.check.conflicts": "Araç çatışmalarını say",
  "simlab.run": "Simülasyonu çalıştır",
  "simlab.noLines": "Önce hat ekleyin",
  "simlab.journeyFirst": "Önce tam bir simülasyon çalıştırın.",
  "simlab.step": "Adım {n} / {total}: {step}",
  "simlab.step.calendar": "Gün rakamları",
  "simlab.step.movement": "Hareket, {day}",
  "simlab.step.capacity": "Kapasite, {period}",
  "simlab.step.road": "Sokak yoğunluğu, {peak}",
  "simlab.step.ridership": "Yolcu sayısı",
  "simlab.step.ferry": "Feribotlar, {period}",
  "simlab.ferry.roundTrip": "Tam tur",
  "simlab.ferry.trips": "Dönemde {n} sefer",
  "simlab.ferry.vessels": "Gemiler",
  "simlab.ferry.berthWaits": "Yanaşma beklemeleri",
  "simlab.ferry.berthWaitsHint": "çalıştırma başına, toplam {min} dk",
  "simlab.ferry.pierWaits":
    "{pier}: çalıştırma başına {waits} bekleme, toplam {min} dk (yanaşma yeri: {berths}).",
  "simlab.ferry.left":
    "Dönemden sonra gemiler ortalama hâlâ {min} dk gecikmeli: uçlardaki bekleme telafi için çok kısa.",
  "simlab.ferry.method":
    "Her feribot hattı, demiryolu testinin geç kalkışlarıyla {runs} kez çalıştırıldı; {late} sonrasından geç kalkış gecikmiş sayılır. Bir gemi, iskelenin tüm yanaşma yerleri doluyken açıkta bekler. Bir iskeleyi paylaşan hatların her biri onun yanaşma yerlerine sahiptir.",
  "simlab.ridership.full":
    "Günde {trips} yolculuk, bunların {transit} tanesi toplu taşımayla ({zones} bölge).",
  "simlab.ridership.quick":
    "Hızlı tahmin: Günde {trips} yolculuk, bunların {transit} tanesi toplu taşımayla ({zones} bölge, hız için birleştirildi).",
  "simlab.ridership.note": "Yolcu sayısı modellenmedi: {note}.",
  "simlab.done": "Simülasyon tamamlandı.",
  "simlab.paused": "Simülasyon duraklatıldı.",
  "simlab.stopped": "Simülasyon durduruldu.",
  "simlab.pause": "Duraklat",
  "simlab.resume": "Sürdür",
  "simlab.saved": "Kayıtlı simülasyonlar",
  "simlab.showInTables": "Tablolarda göster",
  "simlab.shownInTables": "Tablolarda gösteriliyor",
  "simlab.runRecord": "Çalıştırma kaydı",
  "simlab.none": "Henüz kayıtlı simülasyon yok.",
  "simlab.tag": "Senaryo: {name}",
  "simlab.tagHidden": "Harita bu simülasyonun senaryosuna, {name}, geçemiyor: arşivlenmiş ya da silinmiş.",
  "simlab.status.paused": "Duraklatıldı",
  "simlab.stopFirst": "Önce durdurun",
  "simlab.replay": "Tekrar oynatma",
  "simlab.day": "Gün",
  "simlab.time": "Saat",
  "simlab.prefs.title": "Simülasyon",
};
