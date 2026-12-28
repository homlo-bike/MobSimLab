import { simlabEn } from "./en";

/** ha messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabHa: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Gudanar da dukkan tsarin ko lokaci ɗaya a uwar garke. Na'urar umarni tana nuna kowane mataki yayin da yake gudana.",
  "simlab.full": "Cikakken kwaikwayo",
  "simlab.period": "Lokaci ɗaya",
  "simlab.check.capacity": "Nemo mafi girman iya ɗauka",
  "simlab.check.ridership": "Kiyasin fasinjoji",
  "simlab.check.peaks": "Kwaikwayon kololuwar titi",
  "simlab.check.conflicts": "Ƙidaya karo na ababen hawa",
  "simlab.run": "Gudanar da kwaikwayo",
  "simlab.noLines": "Ƙara layuka tukuna",
  "simlab.journeyFirst": "Gudanar da cikakken kwaikwayo tukuna.",
  "simlab.step": "Mataki na {n} cikin {total}: {step}",
  "simlab.step.calendar": "Alkaluman rana",
  "simlab.step.movement": "Motsi, {day}",
  "simlab.step.capacity": "Iya ɗauka, {period}",
  "simlab.step.road": "Kololuwar titi, {peak}",
  "simlab.step.ridership": "Yawan fasinjoji",
  "simlab.step.ferry": "Jiragen ruwa, {period}",
  "simlab.ferry.roundTrip": "Cikakken zagaye",
  "simlab.ferry.trips": "Tafiye-tafiye {n} a lokacin",
  "simlab.ferry.vessels": "Jiragen ruwa",
  "simlab.ferry.berthWaits": "Jiran tashar sauka",
  "simlab.ferry.berthWaitsHint": "a kowane gwaji, jimilla minti {min}",
  "simlab.ferry.pierWaits":
    "{pier}: jira {waits} a kowane gwaji, jimilla minti {min} (wuraren sauka: {berths}).",
  "simlab.ferry.left":
    "Bayan lokacin, jiragen ruwa har yanzu suna jinkiri minti {min} a matsakaici: tsayawa a karshe ya yi gajarta don cimma.",
  "simlab.ferry.method":
    "An gudanar da kowace hanyar jirgin ruwa sau {runs} tare da tashin da aka jinkirta na gwajin jirgin kasa; tashin da ya wuce {late} ana kirga shi a matsayin jinkiri. Jirgi yana jira a waje yayin da duk wuraren sauka suka cika. Hanyoyin da ke raba tashar kowanne yana da wuraren saukarta.",
  "simlab.ridership.full":
    "Tafiye-tafiye {trips} a rana, {transit} daga ciki ta sufurin jama'a (yankuna {zones}).",
  "simlab.ridership.quick":
    "Kiyasi cikin sauri: tafiye-tafiye {trips} a rana, {transit} daga ciki ta sufurin jama'a (yankuna {zones}, an haɗa su don sauri).",
  "simlab.ridership.note": "Ba a yi samfurin yawan fasinjoji ba: {note}.",
  "simlab.done": "Kwaikwayo ya kammala.",
  "simlab.paused": "An dakatar da kwaikwayo.",
  "simlab.stopped": "An tsayar da kwaikwayo.",
  "simlab.pause": "Dakata",
  "simlab.resume": "Ci gaba",
  "simlab.saved": "Kwaikwayon da aka adana",
  "simlab.showInTables": "Nuna a Teburori",
  "simlab.shownInTables": "Ana nunawa a Teburori",
  "simlab.runRecord": "Bayanan gudu",
  "simlab.none": "Babu kwaikwayon da aka adana tukuna.",
  "simlab.tag": "Yanayi: {name}",
  "simlab.tagHidden":
    "Taswira ba za ta iya komawa yanayin wannan gudu ba, {name}: an adana shi ko an goge shi.",
  "simlab.status.paused": "An dakata",
  "simlab.stopFirst": "Tsayar da shi tukuna",
  "simlab.replay": "Sake kunnawa",
  "simlab.day": "Rana",
  "simlab.time": "Lokaci",
  "simlab.prefs.title": "Kwaikwayo",
};
