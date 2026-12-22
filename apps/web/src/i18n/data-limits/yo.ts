import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (yo). */
export const dataLimitsYo = {
  "dl.tab": "Àwọn ààlà dátà",
  "dl.intro":
    "Bí agbègbè iṣẹ́ akanṣe, dátà máàpù rẹ̀ àti àwọn fáìlì tí a gbé sókè ṣe lè tóbi tó; àyípadà máa ṣiṣẹ́ lẹ́sẹ̀kẹsẹ̀, láìtún bẹ̀rẹ̀. Àwọn ààlà tí ń dáàbò bo sáfà fúnra rẹ̀, bí ìrántí àti àkókò ìdúró, wà nínú ètò sáfà.",
  "dl.osmMaxAreaKm2": "Agbègbè gbígbé OSM",
  "dl.osmPbfMaxMb": "Ìwọ̀n fáìlì OSM",
  "dl.areaMaxMb": "Dátà agbègbè iṣẹ́",
  "dl.demMaxAreaKm2": "Agbègbè gíga ilẹ̀",
  "dl.demUploadMaxMb": "Ìwọ̀n fáìlì gíga",
  "dl.populationMaxAreaKm2": "Agbègbè iye ènìyàn",
  "dl.populationUploadMb": "Ìwọ̀n fáìlì ènìyàn",
  "dl.mslabMaxMb": "Ìwọ̀n fáìlì iṣẹ́",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Tó ń ṣiṣẹ́: {value} {unit}, tí a ṣètò níbí.",
  "dl.inForceDefault": "Tó ń ṣiṣẹ́: {value} {unit}, àkọ́kọ́ sáfà.",
  "dl.serverDefault": "Àkọ́kọ́ sáfà: {value} ({env}).",
  "dl.range": "A gbà: láti {min} sí {max}.",
  "dl.emptyHint":
    "Fi àyè náà sílẹ̀ ní òfo láti lo àkọ́kọ́ sáfà. Gbogbo orílẹ̀-èdè ní kíkún nílò ọ̀pọ̀ gigabyte: ya àwọn ọ̀nà gẹ́gẹ́ bí “Àwọn ọ̀nà pàtàkì àti ojú irin nìkan”.",
} satisfies DataLimitsMessages;
