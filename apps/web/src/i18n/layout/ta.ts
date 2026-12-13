import type { layoutEn } from "./en";

/** ta messages of the reworked project layout; see ./en.ts. */
export const layoutTa: Record<keyof typeof layoutEn, string> = {
  "layout.story": "கதை முறை",
  "layout.storyExit": "கதை முறையிலிருந்து வெளியேறு",
  "layout.street.create": "வழித்தடத்தை உருவாக்கு",
  "layout.street.close": "வழித்தடத்தை மூடு",
  "layout.rail.split": "தண்டவாளத்தைப் பிரி",
  "layout.rail.join": "தண்டவாளங்களை இணை",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "தேர்ந்தெடுத்த தண்டவாளத்தை இரண்டாக வெட்ட வேண்டிய இடத்தில் சொடுக்கவும்.",
  "layout.rail.joined": "தண்டவாளங்கள் தண்டவாளம் {a} ஆக இணைக்கப்பட்டன.",
  "layout.rail.changeoverOnEnd":
    "அமைப்பு மாற்றம் தண்டவாள முனையில் இருக்கும்: ஒரு தண்டவாளத்தின் முனையைச் சொடுக்கவும்.",
  "layout.setup.latchHint":
    "தெருக்கள் அல்லது சந்திப்புகளைத் தேர்ந்தெடுக்க அவற்றைச் சொடுக்கவும்; நீக்க மீண்டும் சொடுக்கவும்.",
  "layout.reg.searchButton": "தேடு",
  "layout.reg.searching": "“{query}” தேடப்படுகிறது…",
  "layout.acc.osmTitle": "OpenStreetMap இடங்கள்",
  "layout.acc.osmHint": "எந்த வகை இடங்கள் வாய்ப்புகளாகக் கணக்கிடப்பட வேண்டும் என்பதைத் தேர்ந்தெடுக்கவும்.",
  "layout.acc.pointsTitle": "வரைபடத்தில் உங்கள் புள்ளிகள்",
  "layout.acc.pointsHint":
    "வரைபடத் தரவில் இல்லாத இடங்களை, எ.கா. மருத்துவமனை, பள்ளி அல்லது பெரிய வேலை வழங்குநர், அவற்றின் வகையுடன் சேர்க்கவும்.",
  "layout.acc.addPoint": "சேருமிடப் புள்ளியைச் சேர்",
  "layout.acc.placing": "இடம் உள்ள இடத்தில் வரைபடத்தைச் சொடுக்கவும் (நிறுத்த Esc)",
  "layout.acc.newPoint": "புதிய சேருமிடப் புள்ளி",
  "layout.acc.category": "வகை",
  "layout.acc.description": "விளக்கம்",
  "layout.acc.savePoint": "புள்ளியைச் சேர்",
  "layout.acc.removePoint": "{name} ஐ நீக்கு",
  "layout.acc.cat.health": "சுகாதாரம்",
  "layout.acc.cat.education": "கல்வி",
  "layout.acc.cat.work": "வேலை",
  "layout.acc.cat.shopping": "கடைவீதி",
  "layout.acc.cat.leisure": "ஓய்வு",
  "layout.acc.cat.other": "பிற",
};
