import { simlabEn } from "./en";

/** ta messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabTa: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "முழு அமைப்பையோ ஒரு காலத்தையோ சேவையகத்தில் இயக்குங்கள். கன்சோல் ஒவ்வொரு படியையும் இயங்கும்போது காட்டும்.",
  "simlab.full": "முழு உருவகப்படுத்தல்",
  "simlab.period": "ஒரு காலம்",
  "simlab.check.capacity": "அதிகபட்ச கொள்ளளவைக் கண்டறி",
  "simlab.check.ridership": "பயணிகள் மதிப்பீடுகள்",
  "simlab.check.peaks": "சாலை உச்சங்களை உருவகப்படுத்து",
  "simlab.check.conflicts": "வாகன மோதல்களை எண்ணு",
  "simlab.run": "உருவகப்படுத்தலை இயக்கு",
  "simlab.noLines": "முதலில் வழித்தடங்களைச் சேர்க்கவும்",
  "simlab.journeyFirst": "முதலில் முழு உருவகப்படுத்தலை இயக்கவும்.",
  "simlab.step": "படி {n} / {total}: {step}",
  "simlab.step.calendar": "நாள் எண்கள்",
  "simlab.step.movement": "இயக்கம், {day}",
  "simlab.step.capacity": "கொள்ளளவு, {period}",
  "simlab.step.road": "சாலை உச்சம், {peak}",
  "simlab.step.ridership": "பயணிகள் எண்ணிக்கை",
  "simlab.ridership.full":
    "நாளொன்றுக்கு {trips} பயணங்கள், அவற்றில் {transit} பொதுப் போக்குவரத்தில் ({zones} மண்டலங்கள்).",
  "simlab.ridership.quick":
    "விரைவு மதிப்பீடு: நாளொன்றுக்கு {trips} பயணங்கள், அவற்றில் {transit} பொதுப் போக்குவரத்தில் ({zones} மண்டலங்கள், வேகத்துக்காக இணைக்கப்பட்டவை).",
  "simlab.ridership.note": "பயணிகள் எண்ணிக்கை மாதிரியாக்கப்படவில்லை: {note}.",
  "simlab.done": "உருவகப்படுத்தல் முடிந்தது.",
  "simlab.paused": "உருவகப்படுத்தல் இடைநிறுத்தப்பட்டது.",
  "simlab.stopped": "உருவகப்படுத்தல் நிறுத்தப்பட்டது.",
  "simlab.pause": "இடைநிறுத்து",
  "simlab.resume": "தொடர்",
  "simlab.saved": "சேமித்த உருவகப்படுத்தல்கள்",
  "simlab.none": "சேமித்த உருவகப்படுத்தல்கள் இன்னும் இல்லை.",
  "simlab.status.paused": "இடைநிறுத்தப்பட்டது",
  "simlab.stopFirst": "முதலில் நிறுத்தவும்",
  "simlab.replay": "மறுஒளிபரப்பு",
  "simlab.day": "நாள்",
  "simlab.time": "நேரம்",
  "simlab.prefs.title": "உருவகப்படுத்தல்",
};
