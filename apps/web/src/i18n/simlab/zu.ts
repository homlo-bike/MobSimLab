import { simlabEn } from "./en";

/** zu messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabZu: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Linganisa uhlelo lonke, noma isikhathi esisodwa, kuseva. Ikhonsoli ibonisa isinyathelo ngasinye lapho siqhubeka.",
  "simlab.full": "Ukulingisa okuphelele",
  "simlab.period": "Isikhathi esisodwa",
  "simlab.check.capacity": "Thola umthamo omkhulu",
  "simlab.check.ridership": "Ukulinganisa kwabagibeli",
  "simlab.check.peaks": "Lingisa izikhathi eziphezulu zomgwaqo",
  "simlab.check.conflicts": "Bala ukungqubuzana kwezimoto",
  "simlab.run": "Qalisa ukulingisa",
  "simlab.noLines": "Engeza imigqa kuqala",
  "simlab.journeyFirst": "Qalisa ukulingisa okuphelele kuqala.",
  "simlab.step": "Isinyathelo {n} kwezingu-{total}: {step}",
  "simlab.step.calendar": "Amanani osuku",
  "simlab.step.movement": "Ukunyakaza, {day}",
  "simlab.step.capacity": "Umthamo, {period}",
  "simlab.step.road": "Isikhathi esiphezulu somgwaqo, {peak}",
  "simlab.step.ridership": "Inani yabagibeli",
  "simlab.step.ferry": "Izikebhe, {period}",
  "simlab.ferry.roundTrip": "Umjikelezo ophelele",
  "simlab.ferry.trips": "Uhambo olu-{n} esikhathini",
  "simlab.ferry.vessels": "Imikhumbi",
  "simlab.ferry.berthWaits": "Ukulinda indawo yokumisa",
  "simlab.ferry.berthWaitsHint": "ngokugijima ngakunye, imizuzu engu-{min} isiyonke",
  "simlab.ferry.pierWaits":
    "{pier}: ukulinda okungu-{waits} ngokugijima ngakunye, imizuzu engu-{min} isiyonke (izindawo zokumisa: {berths}).",
  "simlab.ferry.left":
    "Ngemuva kwesikhathi, imikhumbi isephuze ngemizuzu engu-{min} ngokwesilinganiso: ukuma emaphethelweni kufushane kakhulu ukuthi ibambe.",
  "simlab.ferry.method":
    "Umzila ngamunye wesikebhe wagijimiswa izikhathi ezingu-{runs} nokusuka okwephuzile kokuhlolwa kwesitimela; ukusuka okwephuze ngaphezu kuka-{late} kubalwa njengokwephuzile. Umkhumbi ulinda ngaphandle uma zonke izindawo zokumisa zigcwele. Imizila eyabelana ngechweba ngayinye inezindawo zalo.",
  "simlab.ridership.full":
    "Uhambo olu-{trips} ngosuku, olu-{transit} kulo ngezokuthutha zomphakathi (izindawo ezingu-{zones}).",
  "simlab.ridership.quick":
    "Isilinganiso esisheshayo: uhambo olu-{trips} ngosuku, olu-{transit} kulo ngezokuthutha zomphakathi (izindawo ezingu-{zones}, ezihlanganisiwe ukuze kusheshe).",
  "simlab.ridership.note": "Inani yabagibeli alenziwanga imodeli: {note}.",
  "simlab.done": "Ukulingisa kuphelile.",
  "simlab.paused": "Ukulingisa kumiswe okwesikhashana.",
  "simlab.stopped": "Ukulingisa kumisiwe.",
  "simlab.pause": "Misa okwesikhashana",
  "simlab.resume": "Qhubeka",
  "simlab.saved": "Ukulingisa okugciniwe",
  "simlab.showInTables": "Bonisa kumaThebula",
  "simlab.shownInTables": "Kuboniswa kumaThebula",
  "simlab.runRecord": "Irekhodi lokusebenza",
  "simlab.none": "Akukho kulingisa okugciniwe okwamanje.",
  "simlab.tag": "Isimo: {name}",
  "simlab.tagHidden":
    "Imephu ayikwazi ukushintshela esimweni salokhu kulingisa, {name}: sigcinwe kumqulu noma sisusiwe.",
  "simlab.status.paused": "Kumiswe okwesikhashana",
  "simlab.stopFirst": "Kumise kuqala",
  "simlab.replay": "Ukudlala futhi",
  "simlab.day": "Usuku",
  "simlab.time": "Isikhathi",
  "simlab.prefs.title": "Ukulingisa",
};
