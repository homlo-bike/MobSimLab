import type { FitMessages } from "./en";

/** Fit report messages (tr). */
export const fitTr = {
  "tnav.demand.fit": "Model uyumu",
  "fit.title": "Model uyumu",
  "fit.intro":
    "Tam simülasyonun hafta içi binişlerini gözlenenlerle karşılaştırır. 5'in altındaki GEH iyi bir uyumdur; GEH saatlik akımlar için olduğundan günlük değerler {hours} saate yayılır.",
  "fit.noRun": "Karşılaştırmak için Sim Lab'de Yolcu sayısı ile tam bir simülasyon çalıştırın.",
  "fit.nothing": "Henüz gözlem yok. Gözlenen sayımları yükleyin veya aşağıya durak başına binişleri yazın.",
  "fit.counts": "Gözlenen sayımlar",
  "fit.stations": "Yazılan binişler",
  "fit.col.set": "Gözlemler",
  "fit.col.compared": "Karşılaştırılan",
  "fit.col.geh": "5 altı GEH",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} / {total}",
  "fit.col.item": "Hat veya durak",
  "fit.col.observed": "Gözlenen",
  "fit.col.modelled": "Modellenen",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Hat",
  "fit.kind.stop": "Durak",
  "fit.notInRun": "Çalıştırmada yok",
  "fit.rows": "Her sayım ({n})",
  "fit.rowsTyped": "Her durak ({n})",
  "fit.shares": "Tür payları",
  "fit.col.mode": "Tür",
  "fit.mode.transit": "Toplu taşıma",
  "fit.mode.car": "Otomobil",
  "fit.mode.walk": "Yürüme",
  "fit.mode.cycle": "Bisiklet",
  "fit.carKm": "Ortalama araç yolculuğu",
  "fit.upload": "Sayımları yükle (CSV)",
  "fit.uploadHelp":
    "kind (line veya stop), id (kimlik veya ad) ve hafta içi biniş sütunları. Önce kaydedilen sayımların yerini alır ve Sim Lab çalıştırmaları bunlara göre kalibre edilir.",
  "fit.remove": "Sayımları kaldır",
} satisfies FitMessages;
