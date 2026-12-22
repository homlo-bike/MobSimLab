import { simlabEn } from "./en";

/** hi messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabHi: Record<keyof typeof simlabEn, string> = {
  "simlab.intro": "पूरे सिस्टम या एक अवधि को सर्वर पर चलाएँ। कंसोल हर चरण को चलते समय दिखाता है।",
  "simlab.full": "पूरा सिमुलेशन",
  "simlab.period": "एक अवधि",
  "simlab.check.capacity": "अधिकतम क्षमता खोजें",
  "simlab.check.ridership": "सवारी अनुमान",
  "simlab.check.peaks": "सड़क के चरम समय का सिमुलेशन",
  "simlab.check.conflicts": "वाहन टकराव गिनें",
  "simlab.run": "सिमुलेशन चलाएँ",
  "simlab.noLines": "पहले लाइनें जोड़ें",
  "simlab.journeyFirst": "पहले पूरा सिमुलेशन चलाएँ।",
  "simlab.step": "चरण {n} / {total}: {step}",
  "simlab.step.calendar": "दिन के आँकड़े",
  "simlab.step.movement": "गतिविधि, {day}",
  "simlab.step.capacity": "क्षमता, {period}",
  "simlab.step.road": "सड़क का चरम, {peak}",
  "simlab.step.ridership": "सवारी",
  "simlab.ridership.full":
    "प्रतिदिन {trips} यात्राएँ, जिनमें से {transit} सार्वजनिक परिवहन से ({zones} ज़ोन)।",
  "simlab.ridership.quick":
    "त्वरित अनुमान: प्रतिदिन {trips} यात्राएँ, जिनमें से {transit} सार्वजनिक परिवहन से ({zones} ज़ोन, गति के लिए समूहित)।",
  "simlab.ridership.note": "सवारी का मॉडल नहीं बना: {note}।",
  "simlab.done": "सिमुलेशन पूरा हुआ।",
  "simlab.paused": "सिमुलेशन रुका हुआ है।",
  "simlab.stopped": "सिमुलेशन रोक दिया गया।",
  "simlab.pause": "रोकें",
  "simlab.resume": "फिर शुरू करें",
  "simlab.saved": "सहेजे गए सिमुलेशन",
  "simlab.none": "अभी कोई सहेजा सिमुलेशन नहीं है।",
  "simlab.status.paused": "रुका हुआ",
  "simlab.stopFirst": "पहले इसे रोकें",
  "simlab.replay": "रीप्ले",
  "simlab.day": "दिन",
  "simlab.time": "समय",
  "simlab.prefs.title": "सिमुलेशन",
};
