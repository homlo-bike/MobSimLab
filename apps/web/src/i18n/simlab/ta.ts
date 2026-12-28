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
  "simlab.step.ferry": "படகுகள், {period}",
  "simlab.ferry.roundTrip": "முழு சுற்று",
  "simlab.ferry.trips": "காலத்தில் {n} பயணங்கள்",
  "simlab.ferry.vessels": "கப்பல்கள்",
  "simlab.ferry.berthWaits": "துறை இடக் காத்திருப்பு",
  "simlab.ferry.berthWaitsHint": "ஒரு ஓட்டத்துக்கு, மொத்தம் {min} நிமி",
  "simlab.ferry.pierWaits":
    "{pier}: ஒரு ஓட்டத்துக்கு {waits} காத்திருப்புகள், மொத்தம் {min} நிமி (இடங்கள்: {berths}).",
  "simlab.ferry.left":
    "காலத்துக்குப் பின்னும் கப்பல்கள் சராசரியாக {min} நிமி தாமதம்: முனைகளில் நிறுத்தம் ஈடுகட்டப் போதாது.",
  "simlab.ferry.method":
    "ஒவ்வொரு படகு வழியும் ரயில் சோதனையின் தாமதப் புறப்பாடுகளுடன் {runs} முறை ஓட்டப்பட்டது; {late}க்கு மேல் தாமதமான புறப்பாடு தாமதமாகக் கணக்கிடப்படும். துறையின் எல்லா இடங்களும் நிரம்பியிருக்கும் வரை கப்பல் வெளியே காத்திருக்கும். ஒரு துறையைப் பகிரும் வழிகள் ஒவ்வொன்றுக்கும் அதன் இடங்கள் உண்டு.",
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
  "simlab.showInTables": "அட்டவணைகளில் காட்டு",
  "simlab.shownInTables": "அட்டவணைகளில் காட்டப்பட்டது",
  "simlab.runRecord": "ஓட்டப் பதிவு",
  "simlab.none": "சேமித்த உருவகப்படுத்தல்கள் இன்னும் இல்லை.",
  "simlab.tag": "சூழ்நிலை: {name}",
  "simlab.tagHidden":
    "இந்த ஓட்டத்தின் சூழ்நிலை {name}-க்கு வரைபடம் மாற முடியாது: அது காப்பகப்படுத்தப்பட்டது அல்லது நீக்கப்பட்டது.",
  "simlab.status.paused": "இடைநிறுத்தப்பட்டது",
  "simlab.stopFirst": "முதலில் நிறுத்தவும்",
  "simlab.replay": "மறுஒளிபரப்பு",
  "simlab.day": "நாள்",
  "simlab.time": "நேரம்",
  "simlab.prefs.title": "உருவகப்படுத்தல்",
};
