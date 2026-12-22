import type { demandSimpleEn } from "./en";

/** ha messages of the simplified demand model; see ./en.ts. */
export const demandSimpleHa: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Taƙaitawa",
  "dem2.riders": "Fasinjoji",
  "dem2.people": "Mutane",
  "dem2.jobs": "Ayyuka",
  "dem2.trips": "Tafiye-tafiye a ranar aiki",
  "dem2.quick": "Ƙiyasi mai sauri",
  "dem2.fromRegions": "Yankuna {count} suna amfani da lambobin yankunanku.",
  "dzone2.none": "Babu yankuna tukuna: wallafa layi.",
  "dem2.quickRun": "Gudanarwa mai sauri",
  "dem2.quickDone": "Gudanarwa mai sauri {when}.",
  "dem2.quickNote":
    "Gudanarwa mai sauri a kan yankuna {zones} mafi girma, ba tare da fa'idodin kimantawa ba: kimanin adadin fasinjoji. Yi amfani da cikakken gudanarwa don fasinjojin aikin.",
  "dem2.quickTag": ", gudanarwa mai sauri",
};
