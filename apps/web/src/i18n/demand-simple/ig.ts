import type { demandSimpleEn } from "./en";

/** ig messages of the simplified demand model; see ./en.ts. */
export const demandSimpleIg: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Nchịkọta",
  "dem2.riders": "Ndị njem",
  "dem2.people": "Ndị mmadụ",
  "dem2.jobs": "Ọrụ",
  "dem2.trips": "Njem n'ụbọchị ọrụ",
  "dem2.quick": "Atụmatụ ngwa ngwa",
  "dem2.fromRegions": "Mpaghara {count} na-eji ọnụọgụ mpaghara gị.",
  "dzone2.none": "Enweghị mpaghara ka: bipụta otu ahịrị.",
  "dem2.quickRun": "Ịgba ngwa ngwa",
  "dem2.quickDone": "Ịgba ngwa ngwa {when}.",
  "dem2.quickNote":
    "Ịgba ngwa ngwa na mpaghara {zones} buru ibu, na-enweghị uru maka nyocha: atụmatụ nke ndị njem. Jiri ịgba zuru ezu maka ndị njem nke ọrụ ahụ.",
  "dem2.quickTag": ", ịgba ngwa ngwa",
};
