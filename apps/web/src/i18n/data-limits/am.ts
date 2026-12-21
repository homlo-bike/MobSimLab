import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (am). */
export const dataLimitsAm = {
  "dl.tab": "የውሂብ ገደቦች",
  "dl.intro":
    "የፕሮጀክት ክልል፣ የካርታ ውሂቡ እና የተሰቀሉ ፋይሎች ምን ያህል ትልቅ ሊሆኑ እንደሚችሉ፤ ለውጥ ዳግም ሳይጀመር ወዲያውኑ ይሠራል። አገልጋዩን ራሱን የሚጠብቁ ገደቦች፣ እንደ ማህደረ ትውስታ እና የጊዜ ገደቦች፣ በአገልጋዩ ቅንብሮች ውስጥ ይቆያሉ።",
  "dl.osmMaxAreaKm2": "የOSM ማስገቢያ ክልል",
  "dl.osmPbfMaxMb": "የOSM ፋይል መጠን",
  "dl.areaMaxMb": "የፕሮጀክት ክልል ውሂብ",
  "dl.demMaxAreaKm2": "የከፍታ ማስገቢያ ክልል",
  "dl.demUploadMaxMb": "የከፍታ ፋይል መጠን",
  "dl.populationMaxAreaKm2": "የሕዝብ ማስገቢያ ክልል",
  "dl.populationUploadMb": "የሕዝብ ፋይል መጠን",
  "dl.mslabMaxMb": "የፕሮጀክት ፋይል መጠን",
  "dl.unitKm2": "ካሬ ኪሜ",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "በሥራ ላይ፦ {value} {unit}፣ እዚህ የተቀመጠ።",
  "dl.inForceDefault": "በሥራ ላይ፦ {value} {unit}፣ የአገልጋዩ ነባሪ።",
  "dl.serverDefault": "የአገልጋይ ነባሪ፦ {value} ({env})።",
  "dl.range": "የተፈቀደ፦ ከ{min} እስከ {max}።",
  "dl.emptyHint":
    "የአገልጋዩን ነባሪ ለመጠቀም መስኩን ባዶ ይተዉት። አንድ አገር በሙሉ ዝርዝር በአስር የሚቆጠሩ ጊጋባይት ይፈልጋል፦ መተላለፊያዎችን «ዋና መንገዶች እና የባቡር መስመሮች ብቻ» አድርገው ይሳሉ።",
} satisfies DataLimitsMessages;
