import type { AgentSessionsMessages } from "./en";

/** Agent session messages (ar). */
export const agentSessionsAr = {
  "session.project": "المشاريع التي يعمل فيها هذا الوكيل",
  "session.choose": "حدد مشروعًا واحدًا أو أكثر",
  "session.account": "بلا مشروع: جلسة حساب",
  "session.help":
    "يعمل الوكيل في المشاريع التي تحددها فقط ولا يصل إلى غيرها. جلسة الحساب لا تقرأ أي مشروع: يمكنها فقط عرض ملفات المشاريع وإنشاؤها ونسخها وفتحها.",
  "session.inProject": "المشاريع: {projects}",
  "session.accountBadge": "جلسة حساب: تعرض المشاريع وتنشئها وتنسخها وتفتحها فقط",
} satisfies AgentSessionsMessages;
