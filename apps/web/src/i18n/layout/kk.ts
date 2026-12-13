import type { layoutEn } from "./en";

/** kk messages of the reworked project layout; see ./en.ts. */
export const layoutKk: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Әңгіме режимі",
  "layout.storyExit": "Әңгіме режимінен шығу",
  "layout.street.create": "Желі құру",
  "layout.street.close": "Желіні жабу",
  "layout.rail.split": "Жолды бөлу",
  "layout.rail.join": "Жолдарды біріктіру",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Таңдалған жолды екіге бөлетін жерінен шертіңіз.",
  "layout.rail.joined": "Жолдар {a} жолына біріктірілді.",
  "layout.rail.changeoverOnEnd": "Жүйе ауысуы жол ұшына қойылады: жолдың ұшын шертіңіз.",
  "layout.setup.latchHint":
    "Көшелерді не қиылыстарды таңдау үшін оларды шертіңіз; алып тастау үшін қайта шертіңіз.",
  "layout.reg.searchButton": "Іздеу",
  "layout.reg.searching": "«{query}» ізделуде…",
  "layout.acc.osmTitle": "OpenStreetMap орындары",
  "layout.acc.osmHint": "Қандай орындар мүмкіндік ретінде саналатынын таңдаңыз.",
  "layout.acc.pointsTitle": "Картадағы нүктелеріңіз",
  "layout.acc.pointsHint":
    "Карта деректерінде жоқ орындарды, мысалы, емхана, мектеп не ірі жұмыс беруші, түрімен бірге қосыңыз.",
  "layout.acc.addPoint": "Межелі нүкте қосу",
  "layout.acc.placing": "Орын тұрған жерде картаны шертіңіз (тоқтату үшін Esc)",
  "layout.acc.newPoint": "Жаңа межелі нүкте",
  "layout.acc.category": "Түрі",
  "layout.acc.description": "Сипаттама",
  "layout.acc.savePoint": "Нүкте қосу",
  "layout.acc.removePoint": "{name} жою",
  "layout.acc.cat.health": "Денсаулық",
  "layout.acc.cat.education": "Білім",
  "layout.acc.cat.work": "Жұмыс",
  "layout.acc.cat.shopping": "Сауда",
  "layout.acc.cat.leisure": "Демалыс",
  "layout.acc.cat.other": "Басқа",
};
