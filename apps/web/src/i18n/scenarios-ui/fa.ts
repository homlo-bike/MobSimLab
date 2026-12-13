import type { scenariosUiEn } from "./en";

/** fa messages of project scenarios; see ./en.ts. */
export const scenariosUiFa: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "پیش‌فرض",
  "scn2.title": "سناریوها",
  "scn2.intro":
    "هر سناریو یک مرحله از پروژه است. هر شیء به یک یا چند سناریو تعلق دارد که در تنظیماتش تیک خورده‌اند، پس هیچ چیز دو بار رسم نمی‌شود. نقشه، ابزارها و جدول‌ها سناریوی انتخاب‌شده در لایه‌های نقشه را نشان می‌دهند و اشیای تازه به آن افزوده می‌شوند.",
  "scn2.nameOf": "نام {name}",
  "scn2.up": "بردن {name} به بالا",
  "scn2.down": "بردن {name} به پایین",
  "scn2.archive": "بایگانی",
  "scn2.unarchive": "بازگردانی",
  "scn2.archived": "بایگانی‌شده",
  "scn2.deleteConfirm": "{name} حذف شود؟ اشیایی که فقط به آن تعلق دارند نیز حذف می‌شوند.",
  "scn2.deleteYes": "حذف",
  "scn2.lastOne": "هر پروژه دست‌کم یک سناریو نگه می‌دارد.",
  "scn2.new": "سناریوی تازه",
  "scn2.copyFrom": "شروع با اشیای",
  "scn2.copyNone": "بدون شیء",
  "scn2.add": "افزودن سناریو",
  "scn2.field": "سناریوها",
  "scn2.mapLabel": "سناریو",
  "scn2.compareIntro":
    "ارقام هر سناریو، محاسبه‌شده از اشیایی که به آن تعلق دارند. سناریوها را در تنظیمات پروژه ← سناریوها بسازید و مدیریت کنید.",
  "scn2.shownTag": "روی نقشه",
  "scn2.vsShown": "{change} نسبت به {name}",
};
