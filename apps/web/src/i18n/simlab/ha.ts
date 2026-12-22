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
  "simlab.none": "Babu kwaikwayon da aka adana tukuna.",
  "simlab.status.paused": "An dakata",
  "simlab.stopFirst": "Tsayar da shi tukuna",
  "simlab.replay": "Sake kunnawa",
  "simlab.day": "Rana",
  "simlab.time": "Lokaci",
  "simlab.prefs.title": "Kwaikwayo",
};
