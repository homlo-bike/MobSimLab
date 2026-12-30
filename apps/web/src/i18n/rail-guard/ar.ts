import type { RailGuardMessages } from "./en";

/** Rail guard messages (ar). */
export const railGuardAr = {
  "railGuard.title": "حفظ الوكلاء للسكك الحديدية",
  "railGuard.help":
    "قواعد يجب أن يلتزم بها كل وكيل يحفظ السكك الحديدية مباشرة. لا تُوقف عمليات الحفظ التي يقوم بها شخص أبدًا، ولا الوكلاء الذين يقترحون تغييراتهم للمراجعة.",
  "railGuard.tracks": "المسارات المحمية",
  "railGuard.tracksHelp":
    "معرّفات المسارات التي لا يجوز للوكلاء تغييرها أو إزالتها، ولا إضافة تحويلة عليها أو تغييرها أو إزالتها. افصل بينها بفواصل؛ فارغ: لا شيء.",
  "railGuard.move": "أقصى إزاحة لتحويلة في حفظ واحد، م",
  "railGuard.moveHelp": "فارغ: بلا حد.",
  "railGuard.cooldown": "توقف بعد حفظ شخص للسكك الحديدية، بالدقائق",
  "railGuard.cooldownHelp":
    "لا يجوز للوكلاء حفظ السكك الحديدية طوال هذه المدة بعد أن يحفظها شخص. فارغ: بلا توقف.",
  "railGuard.saved": "حُفظت القواعد.",
  "railGuard.owners": "لا يغيّر هذه القواعد إلا مالكو المشروع.",
  "railGuard.badTracks": "معرّفات المسارات أعداد صحيحة تفصل بينها فواصل.",
} satisfies RailGuardMessages;
