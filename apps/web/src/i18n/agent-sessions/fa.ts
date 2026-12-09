import type { AgentSessionsMessages } from "./en";

/** Agent session messages (fa). */
export const agentSessionsFa = {
  "session.project": "پروژه‌هایی که این عامل در آن‌ها کار می‌کند",
  "session.choose": "یک یا چند پروژه را علامت بزنید",
  "session.account": "بدون پروژه: نشست حساب",
  "session.help":
    "عامل فقط در پروژه‌های علامت‌خورده کار می‌کند و به هیچ پروژهٔ دیگری دسترسی ندارد. نشست حساب هیچ پروژه‌ای را نمی‌خواند: فقط می‌تواند فایل‌های پروژه را فهرست، ایجاد، کپی و باز کند.",
  "session.inProject": "پروژه‌ها: {projects}",
  "session.accountBadge": "نشست حساب: فقط پروژه‌ها را فهرست، ایجاد، کپی و باز می‌کند",
} satisfies AgentSessionsMessages;
