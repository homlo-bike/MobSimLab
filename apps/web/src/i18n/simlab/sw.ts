import { simlabEn } from "./en";

/** sw messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabSw: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Iga mfumo mzima, au kipindi kimoja, kwenye seva. Kiweko huonyesha kila hatua inapoendelea.",
  "simlab.full": "Uigaji kamili",
  "simlab.period": "Kipindi kimoja",
  "simlab.check.capacity": "Tafuta uwezo wa juu zaidi",
  "simlab.check.ridership": "Makadirio ya abiria",
  "simlab.check.peaks": "Iga kilele cha barabara",
  "simlab.check.conflicts": "Hesabu migongano ya magari",
  "simlab.run": "Endesha uigaji",
  "simlab.noLines": "Ongeza njia kwanza",
  "simlab.journeyFirst": "Endesha uigaji kamili kwanza.",
  "simlab.step": "Hatua {n} kati ya {total}: {step}",
  "simlab.step.calendar": "Takwimu za siku",
  "simlab.step.movement": "Mwendo, {day}",
  "simlab.step.capacity": "Uwezo, {period}",
  "simlab.step.road": "Kilele cha barabara, {peak}",
  "simlab.step.ridership": "Idadi ya abiria",
  "simlab.step.ferry": "Vivuko, {period}",
  "simlab.ferry.roundTrip": "Mzunguko kamili",
  "simlab.ferry.trips": "Safari {n} katika kipindi",
  "simlab.ferry.vessels": "Vyombo",
  "simlab.ferry.berthWaits": "Kusubiri gati",
  "simlab.ferry.berthWaitsHint": "kwa kila mzunguko wa jaribio, jumla dak {min}",
  "simlab.ferry.pierWaits":
    "{pier}: kusubiri {waits} kwa kila jaribio, jumla dak {min} (nafasi za gati: {berths}).",
  "simlab.ferry.left":
    "Baada ya kipindi, vyombo bado vimechelewa dak {min} kwa wastani: muda wa kusimama mwishoni ni mfupi mno kufidia.",
  "simlab.ferry.method":
    "Kila njia ya kivuko iliendeshwa mara {runs} na kuondoka kwa kuchelewa kwa jaribio la reli; kuondoka kulikochelewa zaidi ya {late} kunahesabiwa kuchelewa. Chombo husubiri nje ya gati wakati nafasi zote zimejaa. Njia zinazoshiriki gati kila moja ina nafasi zake.",
  "simlab.ridership.full":
    "Safari {trips} kwa siku, {transit} kati yake kwa usafiri wa umma (kanda {zones}).",
  "simlab.ridership.quick":
    "Makadirio ya haraka: safari {trips} kwa siku, {transit} kati yake kwa usafiri wa umma (kanda {zones}, zimeunganishwa ili kwenda haraka).",
  "simlab.ridership.note": "Idadi ya abiria haikuigwa: {note}.",
  "simlab.done": "Uigaji umekamilika.",
  "simlab.paused": "Uigaji umesitishwa.",
  "simlab.stopped": "Uigaji umesimamishwa.",
  "simlab.pause": "Sitisha",
  "simlab.resume": "Endelea",
  "simlab.saved": "Uigaji uliohifadhiwa",
  "simlab.showInTables": "Onyesha katika Majedwali",
  "simlab.shownInTables": "Unaonyeshwa katika Majedwali",
  "simlab.runRecord": "Rekodi ya uendeshaji",
  "simlab.none": "Bado hakuna uigaji uliohifadhiwa.",
  "simlab.tag": "Hali: {name}",
  "simlab.tagHidden":
    "Ramani haiwezi kubadilisha kwenda hali ya uigaji huu, {name}: imehifadhiwa kwenye kumbukumbu au imefutwa.",
  "simlab.status.paused": "Imesitishwa",
  "simlab.stopFirst": "Usimamishe kwanza",
  "simlab.replay": "Marudio",
  "simlab.day": "Siku",
  "simlab.time": "Muda",
  "simlab.prefs.title": "Uigaji",
};
