import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (sw). */
export const resultsSw = {
  "results.saved": "Imehifadhiwa pamoja na mradi.",
  "results.savedAt": "Imehifadhiwa pamoja na mradi, ilikokotolewa {when}.",
  "results.stale": "Imepitwa na wakati: kitu kinachotegemewa kimebadilika tangu ilipokokotolewa.",
  "results.staleAt": "Imepitwa na wakati: kitu kinachotegemewa kimebadilika tangu ilipokokotolewa {when}.",
  "results.recalculate": "Kokotoa upya",
  "results.recalculating": "Inakokotoa upya…",
  "results.saveFailed": "Haikuweza kuhifadhiwa pamoja na mradi: {error}",
  "results.noRun":
    "Bado hakuna uigaji kamili wa {scenario}: idadi ya abiria inatoka kwenye makadirio ya fomula hadi mmoja uendeshwe.",
  "results.openSimLab": "Fungua Sim Lab",
  "results.fromRun": "Idadi ya abiria kutoka uigaji kamili wa {when}.",
  "results.fromOlderRun":
    "Idadi ya abiria kutoka kwa uigaji kamili wa {when}, uliochaguliwa katika Sim Lab (si wa karibuni zaidi).",
  "results.changedSinceRun":
    "Mradi umebadilika tangu uigaji kamili wa {when}: uendeshe tena katika Sim Lab ili kusasisha majedwali.",
  "results.calculating": "Inakokotoa",
  "results.step.railway": "Inajenga reli",
  "results.step.service": "Inapanga huduma ya siku za kazi",
  "results.step.timetable": "Inapanga ratiba: {day}",
  "results.step.timetables": "Inapanga ratiba",
  "results.step.costs": "Inakokotoa viwango vya gharama",
  "results.step.benefits": "Inakokotoa muda wa safari kwa manufaa",
  "results.timeLeft": "takriban {time} zimebaki",
  "results.sec": "sek {n}",
  "results.min": "dak {n}",
  "results.waitingMapData": "Inasubiri data ya ramani kutoka OpenStreetMap",
  "results.done": "Imekamilika",
  "results.staleBar":
    "Majedwali, gharama, ratiba na mchoro vimepitwa na wakati: mradi umebadilika tangu vilipokokotolewa.",
  "results.notCalculated": "Bado haijakokotolewa: hakuna kilichokokotolewa kutoka kwa reli hii bado.",
  "results.notCalculatedRun":
    "Bado haijakokotolewa: hakuna kilichokokotolewa kutoka kwa reli hii bado. Endesha katika Sim Lab kuikokotoa.",
  "results.staleBarRun":
    "Majedwali, gharama, ratiba na mchoro vimepitwa na wakati: mradi umebadilika tangu vilipokokotolewa. Endesha katika Sim Lab kuzisasisha.",
} satisfies ResultsMessages;
