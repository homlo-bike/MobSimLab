import type { scenariosUiEn } from "./en";

/** am messages of project scenarios; see ./en.ts. */
export const scenariosUiAm: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "ነባሪ",
  "scn2.title": "ሁኔታዎች",
  "scn2.intro":
    "እያንዳንዱ ሁኔታ የፕሮጀክቱ አንድ ደረጃ ነው። እያንዳንዱ ነገር በቅንብሮቹ ውስጥ ምልክት የተደረገበት የአንድ ወይም ከዚያ በላይ ሁኔታዎች ነው፤ ስለዚህ ምንም ነገር ሁለት ጊዜ አይሳልም። ካርታው፣ መሣሪያዎቹ እና ሰንጠረዦቹ በካርታ ንብርብሮች ስር የተመረጠውን ሁኔታ ያሳያሉ፤ አዳዲስ ነገሮችም ወደ እሱ ይገባሉ።",
  "scn2.nameOf": "የ{name} ስም",
  "scn2.up": "{name}ን ወደ ላይ አንቀሳቅስ",
  "scn2.down": "{name}ን ወደ ታች አንቀሳቅስ",
  "scn2.archive": "አስቀምጥ",
  "scn2.unarchive": "መልስ",
  "scn2.archived": "ተቀምጧል",
  "scn2.deleteConfirm": "{name} ይሰረዝ? የእሱ ብቻ የሆኑ ነገሮችም ይሰረዛሉ።",
  "scn2.deleteYes": "ሰርዝ",
  "scn2.lastOne": "ፕሮጀክት ቢያንስ አንድ ሁኔታ ይይዛል።",
  "scn2.new": "አዲስ ሁኔታ",
  "scn2.copyFrom": "በዚህ ሁኔታ ነገሮች ጀምር",
  "scn2.copyNone": "ምንም ነገር የለም",
  "scn2.add": "ሁኔታ አክል",
  "scn2.field": "ሁኔታዎች",
  "scn2.mapLabel": "ሁኔታ",
  "scn2.compareIntro": "የእያንዳንዱ ሁኔታ አሃዞች፣ ከእሱ ነገሮች የተሰሉ። ሁኔታዎችን በፕሮጀክት ምርጫዎች → ሁኔታዎች ውስጥ ይፍጠሩ እና ያስተዳድሩ።",
  "scn2.shownTag": "በካርታው ላይ",
  "scn2.vsShown": "ከ{name} ጋር ሲነጻጸር {change}",
};
