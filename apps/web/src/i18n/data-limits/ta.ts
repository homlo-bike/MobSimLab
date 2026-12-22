import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (ta). */
export const dataLimitsTa = {
  "dl.tab": "தரவு வரம்புகள்",
  "dl.intro":
    "ஒரு திட்டப் பகுதி, அதன் வரைபடத் தரவு மற்றும் பதிவேற்றிய கோப்புகள் எவ்வளவு பெரியதாக இருக்கலாம்; மாற்றம் மறுதொடக்கம் இல்லாமல் உடனே நடைமுறைக்கு வரும். நினைவகம், நேர வரம்புகள் போன்ற சேவையகத்தையே காக்கும் வரம்புகள் சேவையக அமைப்புகளில் இருக்கும்.",
  "dl.osmMaxAreaKm2": "OSM இறக்குமதிப் பகுதி",
  "dl.osmPbfMaxMb": "OSM கோப்பு அளவு",
  "dl.areaMaxMb": "திட்டப் பகுதித் தரவு",
  "dl.demMaxAreaKm2": "உயர இறக்குமதிப் பகுதி",
  "dl.demUploadMaxMb": "உயரக் கோப்பு அளவு",
  "dl.populationMaxAreaKm2": "மக்கள்தொகை இறக்குமதிப் பகுதி",
  "dl.populationUploadMb": "மக்கள்தொகைக் கோப்பு அளவு",
  "dl.mslabMaxMb": "திட்டக் கோப்பு அளவு",
  "dl.unitKm2": "ச.கி.மீ",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "நடைமுறையில்: {value} {unit}, இங்கே அமைத்தது.",
  "dl.inForceDefault": "நடைமுறையில்: {value} {unit}, சேவையக இயல்புநிலை.",
  "dl.serverDefault": "சேவையக இயல்புநிலை: {value} ({env}).",
  "dl.range": "அனுமதி: {min} முதல் {max} வரை.",
  "dl.emptyHint":
    "சேவையக இயல்புநிலையைப் பயன்படுத்த புலத்தை வெறுமையாக விடுங்கள். முழு விவரத்தில் ஒரு முழு நாட்டுக்கு பல பத்து ஜிகாபைட் தேவை: வழித்தடங்களை “முக்கிய சாலைகள் மற்றும் ரயில்பாதைகள் மட்டும்” என வரையுங்கள்.",
} satisfies DataLimitsMessages;
