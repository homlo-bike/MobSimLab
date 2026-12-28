import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (zu). */
export const resultsZu = {
  "results.saved": "Kugcinwe nephrojekthi.",
  "results.savedAt": "Kugcinwe nephrojekthi, kubalwe ngo-{when}.",
  "results.stale": "Kuphelelwe yisikhathi: okuthile okuncike kukho kushintshile selokhu kwabalwa.",
  "results.staleAt":
    "Kuphelelwe yisikhathi: okuthile okuncike kukho kushintshile selokhu kwabalwa ngo-{when}.",
  "results.recalculate": "Bala kabusha",
  "results.recalculating": "Kubalwa kabusha…",
  "results.saveFailed": "Akukwazanga ukugcinwa nephrojekthi: {error}",
  "results.noRun":
    "Akukabikho ukulingisa okuphelele kwe-{scenario}: inani labagibeli livela ezilinganisweni zefomula kuze kuqhutshwe okukodwa.",
  "results.openSimLab": "Vula i-Sim Lab",
  "results.fromRun": "Inani labagibeli livela ekulingiseni okuphelele kwangomhla ka-{when}.",
  "results.fromOlderRun":
    "Inani yabagibeli evela ekulingiseni okuphelele kwangomhla ka-{when}, okukhethwe ku-Sim Lab (akusikho okusha kakhulu).",
  "results.changedSinceRun":
    "Iphrojekthi ishintshile kusukela ekulingiseni okuphelele kwangomhla ka-{when}: kuqhube futhi ku-Sim Lab ukuze ubuyekeze amathebula.",
  "results.calculating": "Kuyabalwa",
  "results.step.railway": "Kwakhiwa ujantshi",
  "results.step.service": "Kuhlelwa isevisi yezinsuku zomsebenzi",
  "results.step.timetable": "Kuhlelwa uhlelo lwezikhathi: {day}",
  "results.step.timetables": "Kuhlelwa izinhlelo zezikhathi",
  "results.step.costs": "Kubalwa amanani ezindleko",
  "results.step.benefits": "Kubalwa izikhathi zohambo zezinzuzo",
  "results.timeLeft": "kusele cishe {time}",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "Kulindwe idatha yemephu evela ku-OpenStreetMap",
  "results.done": "Kuqediwe",
  "results.staleBar":
    "Amathebula, izindleko, izinhlelo zezikhathi nomdwebo sekuphelelwe yisikhathi: iphrojekthi ishintshile selokhu kwabalwa.",
  "results.notCalculated": "Akukabalwa: akukho okubaliwe kulo loliwe okwamanje.",
  "results.notCalculatedRun":
    "Akukabalwa: akukho okubaliwe kulo loliwe okwamanje. Qhuba ku-Sim Lab ukuze uyibale.",
  "results.staleBarRun":
    "Amathebula, izindleko, izinhlelo zezikhathi nomdwebo sekuphelelwe yisikhathi: iphrojekthi ishintshile selokhu kwabalwa. Qhuba ku-Sim Lab ukuze uzibuyekeze.",
} satisfies ResultsMessages;
