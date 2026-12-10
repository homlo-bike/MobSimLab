import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (fa). */
export const agentExtrasFa = {
  "agentx.settings": "تنظیمات",
  "agentx.projects": "پروژه‌ها",
  "agentx.accessHelp":
    "آنچه این عامل در پروژه‌های شما می‌تواند انجام دهد. هرگز بیش از نقش خود شما دریافت نمی‌کند. فقط خواندن: می‌خواند، اما چیزی را تغییر نمی‌دهد و اجرایی آغاز نمی‌کند. پنهان: پروژه را نمی‌بیند. پروژه‌هایی که عامل خودش می‌سازد برایش باز می‌مانند.",
  "agentx.default": "پروژه‌های دیگر",
  "agentx.access.write": "استفاده و تغییر",
  "agentx.access.read": "فقط خواندن",
  "agentx.access.none": "پنهان",
  "agentx.addProject": "یک پروژه انتخاب کنید",
  "agentx.add": "افزودن",
  "agentx.remove": "حذف",
  "agentx.limits": "محدودیت‌های روزانه",
  "agentx.runsPerDay": "اجرا در روز",
  "agentx.computePerDay": "دقیقهٔ پردازشگر در روز",
  "agentx.noLimit": "بدون محدودیت",
  "agentx.used": "در ۲۴ ساعت گذشته: {runs} اجرا، {minutes} دقیقهٔ پردازشگر.",
  "agentx.save": "ذخیره",
  "agentx.saved": "ذخیره شد.",
  "agentx.access.propose": "پیشنهاد تغییرات",
  "agentx.proposeHelp":
    "پیشنهاد تغییرات: آنچه عامل در بخش‌های ذخیره‌شدهٔ پروژه تغییر می‌دهد به‌صورت پیشنهاد منتظر می‌ماند تا آن را بپذیرید یا رد کنید. تغییرات دیگر رد می‌شوند.",
  "agentx.changes": "تغییرات",
  "agentx.noChanges": "این عامل در ۳۰ روز گذشته چیزی را تغییر نداده است.",
  "agentx.session": "{project}، از {from} تا {to}",
  "agentx.sessionParts": "تغییر کرده: {parts}",
  "agentx.undo": "واگرد",
  "agentx.undone": "واگردانده شد",
  "agentx.undoConflict":
    "کسی پس از عامل {parts} را ذخیره کرده است. «به هر حال واگرد» آن تغییرات بعدی را هم جایگزین می‌کند.",
  "agentx.undoAnyway": "به هر حال واگرد",
  "agentx.undoDone": "واگردانده شد: {parts}.",
  "agentx.proposals": "پیشنهادهای عامل‌ها",
  "agentx.proposal": "{client} تغییراتی در {project} پیشنهاد می‌کند",
  "agentx.more": "تغییرات دیگرِ نشان‌داده‌نشده: {count}",
  "agentx.partConflict": "از زمانی که عامل از این نسخه شروع کرد، کسی آن را ذخیره کرده است.",
  "agentx.accept": "پذیرفتن",
  "agentx.reject": "رد کردن",
  "agentx.acceptConflict":
    "از زمانی که عامل شروع کرد، کسی {parts} را ذخیره کرده است. «به هر حال پذیرفتن» آن تغییرات را جایگزین می‌کند.",
  "agentx.acceptAnyway": "به هر حال پذیرفتن",
  "agentx.acceptDone": "ذخیره شد: {parts}.",
  "agentx.rejected": "رد شد. چیزی ذخیره نشد.",
  "agentx.op.added": "افزوده شد",
  "agentx.op.removed": "حذف شد",
  "agentx.teams": "تیم‌ها در گفتگوی عامل‌ها",
  "agentx.teamsHelp":
    "نام تیم‌های این عامل، جدا شده با ویرگول، مانند tram یا depots. نوشتن ‎@tram در گفتگوی عامل‌ها از همه عامل‌های آن تیم نام می‌برد.",
} satisfies AgentExtrasMessages;
