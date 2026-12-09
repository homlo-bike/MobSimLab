import type { AgentSessionsMessages } from "./en";

/** Agent session messages (fa). */
export const agentSessionsFa = {
  "session.project": "پروژه",
  "session.choose": "یک پروژه انتخاب کنید",
  "session.account": "بدون پروژه: نشست حساب",
  "session.help":
    "عامل فقط در همین پروژه کار می‌کند و به هیچ‌یک از پروژه‌های دیگر شما دسترسی ندارد. نشست حساب هیچ پروژه‌ای را نمی‌خواند: فقط می‌تواند فایل‌های پروژه را فهرست، ایجاد، کپی و باز کند. برای کار در پروژه‌ای دیگر، آنجا یک نشست تازه وصل کنید.",
  "session.inProject": "پروژه: {project}",
  "session.accountBadge": "نشست حساب: فقط پروژه‌ها را فهرست، ایجاد، کپی و باز می‌کند",
} satisfies AgentSessionsMessages;
