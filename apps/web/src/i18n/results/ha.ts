import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (ha). */
export const resultsHa = {
  "results.saved": "An ajiye tare da aikin.",
  "results.savedAt": "An ajiye tare da aikin, an lissafa a {when}.",
  "results.stale": "Ya tsufa: wani abu da ya dogara da shi ya canza tun da aka lissafa.",
  "results.staleAt": "Ya tsufa: wani abu da ya dogara da shi ya canza tun da aka lissafa a {when}.",
  "results.recalculate": "Sake lissafawa",
  "results.recalculating": "Ana sake lissafawa…",
  "results.saveFailed": "Ba a iya ajiye shi tare da aikin ba: {error}",
  "results.noRun":
    "Har yanzu babu cikakken kwaikwayo na {scenario}: yawan fasinjoji yana fitowa daga ƙiyasin dabara har sai an gudanar da ɗaya.",
  "results.openSimLab": "Buɗe Sim Lab",
  "results.fromRun": "Yawan fasinjoji daga cikakken kwaikwayo na {when}.",
  "results.fromOlderRun":
    "Yawan fasinjoji daga cikakken kwaikwayo na {when}, wanda aka zaɓa a Sim Lab (ba sabon ba).",
  "results.changedSinceRun":
    "Aikin ya canza tun cikakken kwaikwayo na {when}: sake gudanar da shi a Sim Lab don sabunta teburori.",
  "results.calculating": "Ana ƙididdigewa",
  "results.step.railway": "Ana gina layin dogo",
  "results.step.service": "Ana tsara hidimar ranakun aiki",
  "results.step.timetable": "Ana tsara jadawalin lokaci: {day}",
  "results.step.timetables": "Ana tsara jadawalin lokuta",
  "results.step.costs": "Ana ƙididdige adadi don farashi",
  "results.step.benefits": "Ana ƙididdige lokutan tafiya don amfani",
  "results.timeLeft": "saura kusan {time}",
  "results.sec": "daƙ {n}",
  "results.min": "minti {n}",
  "results.waitingMapData": "Ana jiran bayanan taswira daga OpenStreetMap",
  "results.done": "An gama",
  "results.staleBar":
    "Jadawali, kuɗaɗe, jadawalin lokaci da zane sun tsufa: aikin ya canza tun bayan lissafi.",
  "results.notCalculated": "Ba a ƙididdige ba tukuna: ba a ƙididdige komai daga wannan layin dogo ba tukuna.",
  "results.notCalculatedRun":
    "Ba a ƙididdige ba tukuna: ba a ƙididdige komai daga wannan layin dogo ba tukuna. Gudanar a Sim Lab don lissafa shi.",
  "results.staleBarRun":
    "Jadawali, kuɗaɗe, jadawalin lokaci da zane sun tsufa: aikin ya canza tun bayan lissafi. Gudanar a Sim Lab don sabunta su.",
} satisfies ResultsMessages;
