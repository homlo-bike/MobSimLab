import type { FitMessages } from "./en";

/** Fit report messages (kk). */
export const fitKk = {
  "tnav.demand.fit": "Модельдің сәйкестігі",
  "fit.title": "Модельдің сәйкестігі",
  "fit.intro":
    "Толық модельдеудің жұмыс күнгі отырғызуларын бақыланғандармен салыстырады. 5-тен төмен GEH жақсы сәйкестік; GEH сағаттық ағындарға арналғандықтан, күндік мәндер {hours} сағатқа бөлінеді.",
  "fit.noRun": "Салыстыру үшін Sim Lab-та жолаушылар ағынымен толық модельдеуді іске қосыңыз.",
  "fit.nothing": "Әзірге бақылау жоқ. Төменде аялдамалар бойынша отырғызуларды енгізіңіз.",
  "fit.counts": "Бақыланған есептер",
  "fit.stations": "Енгізілген отырғызулар",
  "fit.col.set": "Бақылаулар",
  "fit.col.compared": "Салыстырылды",
  "fit.col.geh": "GEH 5-тен төмен",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{total} ішінен {matched}",
  "fit.col.item": "Желі немесе аялдама",
  "fit.col.observed": "Бақыланған",
  "fit.col.modelled": "Модель",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Желі",
  "fit.kind.stop": "Аялдама",
  "fit.notInRun": "Есептеуде жоқ",
  "fit.rows": "Әр есеп ({n})",
  "fit.rowsTyped": "Әр аялдама ({n})",
  "fit.shares": "Көлік түрлерінің үлесі",
  "fit.col.mode": "Көлік түрі",
  "fit.mode.transit": "Қоғамдық көлік",
  "fit.mode.car": "Автокөлік",
  "fit.mode.walk": "Жаяу",
  "fit.mode.cycle": "Велосипед",
  "fit.carKm": "Орташа автокөлік сапары",
  "fit.typedHelp": "Sim Lab есептеулері аялдамалар бойынша енгізілген отырғызуларға калибрленеді.",
  "fit.remove": "Есептерді жою",
  "fit.removeConfirm":
    "Импортталған барлық {count} есепті жою керек пе? Оларды қайта тек ЖИ агенті импорттай алады.",
} satisfies FitMessages;
