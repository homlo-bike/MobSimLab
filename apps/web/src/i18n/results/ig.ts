import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (ig). */
export const resultsIg = {
  "results.saved": "Echekwara ya na ọrụ ahụ.",
  "results.savedAt": "Echekwara ya na ọrụ ahụ, gbakọọ ya na {when}.",
  "results.stale": "Ọ gafeela oge: ihe ọ dabere na ya agbanweela kemgbe a gbakọọ ya.",
  "results.staleAt": "Ọ gafeela oge: ihe ọ dabere na ya agbanweela kemgbe a gbakọọ ya na {when}.",
  "results.recalculate": "Gbakọọ ọzọ",
  "results.recalculating": "Na-agbakọ ọzọ…",
  "results.saveFailed": "Enweghị ike ichekwa ya na ọrụ ahụ: {error}",
  "results.noRun":
    "Enweghị ịme ihe atụ zuru ezu nke {scenario} ka ugbu a: ọnụ ọgụgụ ndị njem si n'atụmatụ usoro ruo mgbe a ga-eme otu.",
  "results.openSimLab": "Mepee Sim Lab",
  "results.fromRun": "Ọnụ ọgụgụ ndị njem site n'ịme ihe atụ zuru ezu nke {when}.",
  "results.fromOlderRun":
    "Ọnụ ọgụgụ ndị njem sitere na ịme ihe atụ zuru ezu nke {when}, ahọpụtara na Sim Lab (ọ bụghị nke kachasị ọhụrụ).",
  "results.changedSinceRun":
    "Ọrụ a agbanweela kemgbe ịme ihe atụ zuru ezu nke {when}: mee ya ọzọ na Sim Lab iji melite tebụl ndị ahụ.",
  "results.calculating": "Na-agbakọ",
  "results.step.railway": "Na-ewu okporo ụzọ ụgbọ oloko",
  "results.step.service": "Na-ahazi ọrụ ụbọchị ọrụ",
  "results.step.timetable": "Na-ahazi usoro oge: {day}",
  "results.step.timetables": "Na-ahazi usoro oge",
  "results.step.costs": "Na-agbakọ ọnụọgụ maka ọnụ ahịa",
  "results.step.benefits": "Na-agbakọ oge njem maka uru",
  "results.timeLeft": "ihe dị ka {time} fọdụrụ",
  "results.sec": "sek {n}",
  "results.min": "nkeji {n}",
  "results.waitingMapData": "Na-eche data maapụ si na OpenStreetMap",
  "results.done": "Emechaala",
  "results.staleBar":
    "Tebụl, ọnụ ahịa, usoro oge na eserese emechaala ochie: ọrụ a agbanweela kemgbe a gbakọrọ ha.",
  "results.notCalculated": "Agbakọbeghị ya: ọ nweghị ihe a gbakọrọ site n’okporo ụzọ ụgbọ oloko a.",
  "results.notCalculatedRun":
    "Agbakọbeghị ya: ọ nweghị ihe a gbakọrọ site n’okporo ụzọ ụgbọ oloko a. Gbaa na Sim Lab iji gbakọọ ya.",
  "results.staleBarRun":
    "Tebụl, ọnụ ahịa, usoro oge na eserese emechaala ochie: ọrụ a agbanweela kemgbe a gbakọrọ ha. Gbaa na Sim Lab iji melite ha.",
} satisfies ResultsMessages;
