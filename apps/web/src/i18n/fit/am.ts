import type { FitMessages } from "./en";

/** Fit report messages (am). */
export const fitAm = {
  "tnav.demand.fit": "የሞዴል ተስማሚነት",
  "fit.title": "የሞዴል ተስማሚነት",
  "fit.intro":
    "የሙሉ ሲሙሌሽኑን የሥራ ቀን ተሳፋሪዎች ከታዩት ጋር ያነጻጽራል። ከ5 በታች GEH ጥሩ ተስማሚነት ነው፤ GEH ለሰዓት ፍሰቶች ስለሆነ የቀን አሃዞች በ{hours} ሰዓታት ይከፋፈላሉ።",
  "fit.noRun": "ለማነጻጸር በSim Lab ከተሳፋሪ ቁጥር ጋር ሙሉ ሲሙሌሽን ያሂዱ።",
  "fit.nothing": "እስካሁን የታየ ነገር የለም። የታዩ ቆጠራዎችን ይጫኑ ወይም ከታች በእያንዳንዱ ማቆሚያ የሚሳፈሩትን ይጻፉ።",
  "fit.counts": "የታዩ ቆጠራዎች",
  "fit.stations": "የተጻፉ ተሳፋሪዎች",
  "fit.col.set": "ምልከታዎች",
  "fit.col.compared": "የተነጻጸሩ",
  "fit.col.geh": "GEH ከ5 በታች",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "ከ{total} {matched}",
  "fit.col.item": "መስመር ወይም ማቆሚያ",
  "fit.col.observed": "የታየ",
  "fit.col.modelled": "ሞዴል",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "መስመር",
  "fit.kind.stop": "ማቆሚያ",
  "fit.notInRun": "በሂደቱ የለም",
  "fit.rows": "እያንዳንዱ ቆጠራ ({n})",
  "fit.rowsTyped": "እያንዳንዱ ማቆሚያ ({n})",
  "fit.shares": "የትራንስፖርት ድርሻዎች",
  "fit.col.mode": "ዘዴ",
  "fit.mode.transit": "የሕዝብ ትራንስፖርት",
  "fit.mode.car": "መኪና",
  "fit.mode.walk": "በእግር",
  "fit.mode.cycle": "ብስክሌት",
  "fit.carKm": "አማካይ የመኪና ጉዞ",
  "fit.upload": "ቆጠራ CSV ጫን",
  "fit.uploadHelp":
    "አምዶች kind (line ወይም stop)፣ id (መለያ ወይም ስም) እና የሥራ ቀን ተሳፋሪዎች። ቀድሞ የተቀመጡ ቆጠራዎችን ይተካል፣ የSim Lab ሂደቶችም በእነሱ ይስተካከላሉ።",
  "fit.remove": "ቆጠራዎችን አስወግድ",
} satisfies FitMessages;
