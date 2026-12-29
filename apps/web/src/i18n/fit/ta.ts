import type { FitMessages } from "./en";

/** Fit report messages (ta). */
export const fitTa = {
  "tnav.demand.fit": "மாதிரி பொருத்தம்",
  "fit.title": "மாதிரி பொருத்தம்",
  "fit.intro":
    "முழு உருவகப்படுத்தலின் வேலைநாள் ஏறுதல்களை கவனிக்கப்பட்டவற்றுடன் ஒப்பிடுகிறது. 5-க்குக் குறைவான GEH நல்ல பொருத்தம்; GEH மணிநேர ஓட்டங்களுக்கானது என்பதால் வேலைநாள் எண்கள் {hours} மணிநேரங்களில் பகிரப்படுகின்றன.",
  "fit.noRun": "ஒப்பிட Sim Lab-இல் பயணிகள் எண்ணிக்கையுடன் முழு உருவகப்படுத்தலை இயக்கவும்.",
  "fit.nothing": "இன்னும் எதுவும் கவனிக்கப்படவில்லை. கீழே ஒவ்வொரு நிறுத்தத்தின் ஏறுதல்களை எழுதுங்கள்.",
  "fit.counts": "கவனித்த எண்ணிக்கைகள்",
  "fit.stations": "உள்ளிட்ட ஏறுதல்கள்",
  "fit.col.set": "கவனிப்புகள்",
  "fit.col.compared": "ஒப்பிடப்பட்டவை",
  "fit.col.geh": "GEH 5-க்குக் கீழ்",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{total}-இல் {matched}",
  "fit.col.item": "வழி அல்லது நிறுத்தம்",
  "fit.col.observed": "கவனித்தது",
  "fit.col.modelled": "மாதிரி",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "வழி",
  "fit.kind.stop": "நிறுத்தம்",
  "fit.notInRun": "இயக்கத்தில் இல்லை",
  "fit.rows": "ஒவ்வொரு எண்ணிக்கையும் ({n})",
  "fit.rowsTyped": "ஒவ்வொரு நிறுத்தமும் ({n})",
  "fit.shares": "முறைப் பங்குகள்",
  "fit.col.mode": "முறை",
  "fit.mode.transit": "பொதுப் போக்குவரத்து",
  "fit.mode.car": "கார்",
  "fit.mode.walk": "நடை",
  "fit.mode.cycle": "மிதிவண்டி",
  "fit.carKm": "சராசரி கார் பயணம்",
  "fit.typedHelp":
    "Sim Lab ஓட்டங்கள் ஒவ்வொரு நிறுத்தத்திற்கும் எழுதிய ஏறுதல்களுக்கு அளவீடு செய்யப்படுகின்றன.",
  "fit.remove": "எண்ணிக்கைகளை நீக்கு",
  "fit.removeConfirm":
    "இறக்குமதி செய்த {count} எண்ணிக்கைகளையும் நீக்கவா? AI முகவர் மட்டுமே மீண்டும் இறக்குமதி செய்ய முடியும்.",
} satisfies FitMessages;
