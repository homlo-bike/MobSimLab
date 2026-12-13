import type { layoutEn } from "./en";

/** zu messages of the reworked project layout; see ./en.ts. */
export const layoutZu: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Imodi yendaba",
  "layout.storyExit": "Phuma kumodi yendaba",
  "layout.street.create": "Dala umzila",
  "layout.street.close": "Vala umzila",
  "layout.rail.split": "Hlukanisa ujantshi",
  "layout.rail.join": "Hlanganisa ojantshi",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Chofoza ujantshi okhethiwe lapho kufanele usikwe khona kabili.",
  "layout.rail.joined": "Ojantshi bahlanganiswe baba ujantshi {a}.",
  "layout.rail.changeoverOnEnd":
    "Ushintsho lohlelo lubekwa ekugcineni kukajantshi: chofoza ukuphela kukajantshi.",
  "layout.setup.latchHint":
    "Chofoza imigwaqo noma izimpambanomgwaqo ukuze uzikhethe; chofoza futhi ukuze uzikhiphe.",
  "layout.reg.searchButton": "Sesha",
  "layout.reg.searching": "Kuseshwa “{query}”…",
  "layout.acc.osmTitle": "Izindawo ezivela ku-OpenStreetMap",
  "layout.acc.osmHint": "Khetha izinhlobo zezindawo ezibalwa njengamathuba.",
  "layout.acc.pointsTitle": "Amaphoyinti akho emephini",
  "layout.acc.pointsHint":
    "Engeza izindawo idatha yemephu engenazo, njengomtholampilo, isikole noma umqashi omkhulu, nohlobo lwazo.",
  "layout.acc.addPoint": "Engeza iphoyinti lendawo oya kuyo",
  "layout.acc.placing": "Chofoza imephu lapho indawo ikhona (Esc ukuze ume)",
  "layout.acc.newPoint": "Iphoyinti elisha lendawo oya kuyo",
  "layout.acc.category": "Uhlobo",
  "layout.acc.description": "Incazelo",
  "layout.acc.savePoint": "Engeza iphoyinti",
  "layout.acc.removePoint": "Susa {name}",
  "layout.acc.cat.health": "Impilo",
  "layout.acc.cat.education": "Imfundo",
  "layout.acc.cat.work": "Umsebenzi",
  "layout.acc.cat.shopping": "Ukuthenga",
  "layout.acc.cat.leisure": "Ukuzilibazisa",
  "layout.acc.cat.other": "Okunye",
};
