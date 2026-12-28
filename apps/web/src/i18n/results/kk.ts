import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (kk). */
export const resultsKk = {
  "results.saved": "Жобамен бірге сақталды.",
  "results.savedAt": "Жобамен бірге сақталды, {when} есептелді.",
  "results.stale": "Ескірген: есептелгеннен бері ол тәуелді нәрсе өзгерді.",
  "results.staleAt": "Ескірген: {when} есептелгеннен бері ол тәуелді нәрсе өзгерді.",
  "results.recalculate": "Қайта есептеу",
  "results.recalculating": "Қайта есептелуде…",
  "results.saveFailed": "Жобамен бірге сақтау мүмкін болмады: {error}",
  "results.noRun":
    "{scenario} үшін әлі толық симуляция жоқ: біреуі іске қосылғанша жолаушылар саны формула бағалауларынан алынады.",
  "results.openSimLab": "Sim Lab ашу",
  "results.fromRun": "Жолаушылар саны {when} толық симуляциясынан.",
  "results.fromOlderRun":
    "Жолаушылар саны {when} толық симуляциясынан, Sim Lab-та таңдалған (ең жаңасы емес).",
  "results.changedSinceRun":
    "Жоба {when} толық симуляциясынан кейін өзгерді: кестелерді жаңарту үшін оны Sim Lab-та қайта іске қосыңыз.",
  "results.calculating": "Есептелуде",
  "results.step.railway": "Теміржол құрылуда",
  "results.step.service": "Жұмыс күндерінің қатынасы жоспарлануда",
  "results.step.timetable": "Кесте жоспарлануда: {day}",
  "results.step.timetables": "Кестелер жоспарлануда",
  "results.step.costs": "Шығындар үшін көлемдер есептелуде",
  "results.step.benefits": "Пайда үшін жол жүру уақыты есептелуде",
  "results.timeLeft": "шамамен {time} қалды",
  "results.sec": "{n} с",
  "results.min": "{n} мин",
  "results.waitingMapData": "OpenStreetMap карта деректері күтілуде",
  "results.done": "Дайын",
  "results.staleBar":
    "Кестелер, шығындар, қозғалыс кестелері және сызба ескірген: есептеуден кейін жоба өзгерді.",
  "results.notCalculated": "Әлі есептелмеген: бұл теміржол бойынша әлі ештеңе есептелген жоқ.",
  "results.notCalculatedRun":
    "Әлі есептелмеген: бұл теміржол бойынша әлі ештеңе есептелген жоқ. Есептеу үшін Sim Lab-те іске қосыңыз.",
  "results.staleBarRun":
    "Кестелер, шығындар, қозғалыс кестелері және сызба ескірген: есептеуден кейін жоба өзгерді. Жаңарту үшін Sim Lab-те іске қосыңыз.",
} satisfies ResultsMessages;
