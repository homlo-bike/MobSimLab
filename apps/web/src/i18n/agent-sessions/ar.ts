import type { AgentSessionsMessages } from "./en";

/** Agent session messages (ar). */
export const agentSessionsAr = {
  "session.project": "المشروع",
  "session.choose": "اختر مشروعًا",
  "session.account": "بلا مشروع: جلسة حساب",
  "session.help":
    "يعمل الوكيل في هذا المشروع وحده ولا يصل إلى أي من مشاريعك الأخرى. جلسة الحساب لا تقرأ أي مشروع: يمكنها فقط عرض ملفات المشاريع وإنشاؤها ونسخها وفتحها. للعمل في مشروع آخر، اربط جلسة جديدة هناك.",
  "session.inProject": "المشروع: {project}",
  "session.accountBadge": "جلسة حساب: تعرض المشاريع وتنشئها وتنسخها وتفتحها فقط",
} satisfies AgentSessionsMessages;
