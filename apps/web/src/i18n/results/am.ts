import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (am). */
export const resultsAm = {
  "results.saved": "ከፕሮጀክቱ ጋር ተቀምጧል።",
  "results.savedAt": "ከፕሮጀክቱ ጋር ተቀምጧል፣ በ{when} ተሰልቷል።",
  "results.stale": "ጊዜው ያለፈበት፡ ከተሰላ በኋላ የሚመሠረትበት ነገር ተቀይሯል።",
  "results.staleAt": "ጊዜው ያለፈበት፡ በ{when} ከተሰላ በኋላ የሚመሠረትበት ነገር ተቀይሯል።",
  "results.recalculate": "እንደገና አስላ",
  "results.recalculating": "እንደገና በማስላት ላይ…",
  "results.saveFailed": "ከፕሮጀክቱ ጋር ማስቀመጥ አልተቻለም፡ {error}",
  "results.noRun": "ለ{scenario} እስካሁን ሙሉ ማስመሰል የለም፤ አንድ እስኪሄድ ድረስ የተሳፋሪ ብዛት ከቀመር ግምቶች ይመጣል።",
  "results.openSimLab": "Sim Lab ክፈት",
  "results.fromRun": "የተሳፋሪ ብዛት ከ{when} ሙሉ ማስመሰል።",
  "results.fromOlderRun": "የተሳፋሪ ብዛት ከ{when} ሙሉ ማስመሰል፣ በSim Lab የተመረጠ (አዲሱ አይደለም)።",
  "results.changedSinceRun": "ፕሮጀክቱ ከ{when} ሙሉ ማስመሰል ወዲህ ተቀይሯል፦ ሰንጠረዦቹን ለማዘመን በSim Lab እንደገና ያሂዱት።",
  "results.calculating": "በማስላት ላይ",
  "results.step.railway": "የባቡር መስመሩ በመገንባት ላይ",
  "results.step.service": "የሥራ ቀን አገልግሎት በማቀድ ላይ",
  "results.step.timetable": "የጊዜ ሰሌዳ በማቀድ ላይ፦ {day}",
  "results.step.timetables": "የጊዜ ሰሌዳዎች በማቀድ ላይ",
  "results.step.costs": "ለወጪዎች መጠኖች በማስላት ላይ",
  "results.step.benefits": "ለጥቅሞች የጉዞ ጊዜዎች በማስላት ላይ",
  "results.timeLeft": "ወደ {time} ይቀራል",
  "results.sec": "{n} ሰከ",
  "results.min": "{n} ደቂቃ",
  "results.waitingMapData": "ከOpenStreetMap የካርታ ውሂብ በመጠበቅ ላይ",
  "results.done": "ተጠናቋል",
  "results.staleBar": "ሰንጠረዦቹ፣ ወጪዎቹ፣ የጊዜ ሰሌዳዎቹ እና ንድፉ ጊዜ ያለፈባቸው ናቸው፦ ከተሰሉ በኋላ ፕሮጀክቱ ተቀይሯል።",
  "results.notCalculated": "ገና አልተሰላም፦ ከዚህ የባቡር መስመር እስካሁን ምንም አልተሰላም።",
  "results.notCalculatedRun": "ገና አልተሰላም፦ ከዚህ የባቡር መስመር እስካሁን ምንም አልተሰላም። ለማስላት በSim Lab ያሂዱ።",
  "results.staleBarRun":
    "ሰንጠረዦቹ፣ ወጪዎቹ፣ የጊዜ ሰሌዳዎቹ እና ንድፉ ጊዜ ያለፈባቸው ናቸው፦ ከተሰሉ በኋላ ፕሮጀክቱ ተቀይሯል። ለማዘመን በSim Lab ያሂዱ።",
} satisfies ResultsMessages;
