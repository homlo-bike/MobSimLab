import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (yo). */
export const resultsYo = {
  "results.saved": "A ti fipamọ pẹlu iṣẹ akanṣe.",
  "results.savedAt": "A ti fipamọ pẹlu iṣẹ akanṣe, a ṣe iṣiro rẹ ni {when}.",
  "results.stale": "Ti di igba atijọ: nkan ti o gbẹkẹle ti yipada lati igba ti a ṣe iṣiro rẹ.",
  "results.staleAt": "Ti di igba atijọ: nkan ti o gbẹkẹle ti yipada lati igba ti a ṣe iṣiro rẹ ni {when}.",
  "results.recalculate": "Ṣe iṣiro lẹẹkansi",
  "results.recalculating": "Ń ṣe iṣiro lẹẹkansi…",
  "results.saveFailed": "Ko le fipamọ pẹlu iṣẹ akanṣe: {error}",
  "results.noRun":
    "Kò sí ìṣàpẹẹrẹ kíkún ti {scenario} síbẹ̀: iye èrò ń wá láti inú ìṣirò fọ́múlà títí tí a ó fi ṣe ọ̀kan.",
  "results.openSimLab": "Ṣí Sim Lab",
  "results.fromRun": "Iye èrò láti inú ìṣàpẹẹrẹ kíkún ti {when}.",
  "results.fromOlderRun":
    "Iye àwọn èrò láti inú àfarawé kíkún ti {when}, tí a yàn nínú Sim Lab (kì í ṣe tuntun jù).",
  "results.changedSinceRun":
    "Iṣẹ́ náà ti yípadà láti àfarawé kíkún ti {when}: tún un ṣe nínú Sim Lab láti ṣe àtúnṣe àwọn tábìlì.",
  "results.calculating": "Ó ń ṣírò",
  "results.step.railway": "Ó ń kọ́ ojú irin",
  "results.step.service": "Ó ń ṣètò iṣẹ́ ọjọ́ iṣẹ́",
  "results.step.timetable": "Ó ń ṣètò àtẹ àkókò: {day}",
  "results.step.timetables": "Ó ń ṣètò àwọn àtẹ àkókò",
  "results.step.costs": "Ó ń ṣírò iye fún ìnáwó",
  "results.step.benefits": "Ó ń ṣírò àkókò ìrìnàjò fún àǹfààní",
  "results.timeLeft": "ó ku nǹkan bí {time}",
  "results.sec": "ìṣ. àáyá {n}",
  "results.min": "ìṣ. {n}",
  "results.waitingMapData": "Ó ń dúró de dátà àwòrán ilẹ̀ láti OpenStreetMap",
  "results.done": "Ó ti parí",
  "results.staleBar":
    "Àwọn tábìlì, iye owó, àwọn ìṣètò àkókò àti àwòrán ti pẹ́: iṣẹ́ àkànṣe ti yí padà lẹ́yìn ìṣirò.",
  "results.notCalculated": "A kò tíì ṣírò rẹ̀: a kò tíì ṣírò ohunkóhun láti inú ojú irin yìí.",
  "results.notCalculatedRun":
    "A kò tíì ṣírò rẹ̀: a kò tíì ṣírò ohunkóhun láti inú ojú irin yìí. Ṣiṣẹ́ nínú Sim Lab láti ṣírò rẹ̀.",
  "results.staleBarRun":
    "Àwọn tábìlì, iye owó, àwọn ìṣètò àkókò àti àwòrán ti pẹ́: iṣẹ́ àkànṣe ti yí padà lẹ́yìn ìṣirò. Ṣiṣẹ́ nínú Sim Lab láti ṣe àtúnṣe wọn.",
} satisfies ResultsMessages;
