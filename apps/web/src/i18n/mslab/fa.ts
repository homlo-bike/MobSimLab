import type { MslabMessages } from "./en";

/** .mslab project file messages (fa). */
export const mslabFa = {
  "menu.saveMslab": "ذخیره به‌صورت فایل ‎.mslab",
  "home.openMslab": "باز کردن فایل ‎.mslab",
  "home.openingMslab": "در حال باز کردن فایل…",
  "home.openedMslab": "«{name}» به‌عنوان پروژهٔ جدید باز شد.",
  "home.leftOut": "منتقل نشد: {list}",
  "mslab.body":
    "نقشه‌ها، ترجیحات، سناریوها و افزونه‌های پروژه را در یک فایل ذخیره می‌کند که می‌توانید آن را در هر MobSimLab دوباره باز کنید.",
  "mslab.runs": "شبیه‌سازی‌های ذخیره‌شده هم افزوده شوند (فایل بزرگ‌تر می‌شود)",
  "mslab.map":
    "گنجاندن داده‌های نقشه برای نمایشگر ایستا: خیابان‌ها، ساختمان‌ها، جمعیت و ارقام کشور در محدودهٔ پروژه (فایل بزرگ‌تر؛ ممکن است چند دقیقه طول بکشد)",
  "static.empty":
    "این سایت هنوز پروژه‌ای ندارد. فایل‌های ‎.mslab را در پوشهٔ projects بگذارید و tools/add-projects.mjs را اجرا کنید.",
  "mslab.save": "ذخیرهٔ فایل",
  "savedFiles.title": "فایل‌های ذخیره‌شدهٔ پروژه",
  "savedFiles.intro":
    "انتخاب کنید یک فایل ‎.mslab ذخیره‌شده چه چیزهایی را در بر داشته باشد. پروژه‌ای که از فایل باز می‌شود بی‌درنگ از این داده‌ها استفاده می‌کند. اندازه‌ها پیش از فشرده‌سازی فایل است.",
  "savedFiles.refresh": "تازه‌سازی",
  "savedFiles.loadFailed": "اندازه‌ها بارگیری نشد.",
  "savedFiles.whenSaving": "هنگام ذخیرهٔ فایل ساخته می‌شود",
  "savedFiles.none": "هنوز هیچ",
  "savedFiles.from": "از {source}",
  "savedFiles.at": "آخرین به‌روزرسانی {date}",
  "savedFiles.update": "به‌روزرسانی",
  "savedFiles.updateOf": "به‌روزرسانی {name}",
  "savedFiles.always": "همیشه ذخیره می‌شود",
  "savedFiles.later": "هنوز در فایل‌ها ذخیره نمی‌شود: در به‌روزرسانی بعدی می‌آید",
  "savedFiles.include": "گنجاندن {name} در فایل‌های ذخیره‌شده",
  "savedFiles.total": "اکنون در فایل‌ها ذخیره می‌شود: {size} پیش از فشرده‌سازی",
  "savedFiles.design": "نقشه‌ها و تنظیمات",
  "savedFiles.vehicles": "وسایل نقلیهٔ خود و ناوگان",
  "savedFiles.processed": "نتایج محاسبه‌شده (جدول‌های زمانی، جدول‌ها، GIS، شماتیک)",
  "savedFiles.runs": "اجراهای شبیه‌سازی و تقاضا (با ماتریس‌های مبدأ-مقصد)",
  "savedFiles.comments": "نظرها و گفت‌وگوها",
  "savedFiles.history": "تاریخچهٔ تغییرات",
  "savedFiles.osm": "داده‌های OpenStreetMap محدودهٔ پروژه",
  "savedFiles.liveTiles": "کاشی‌های نقشه که ابزارها به‌صورت زنده گرفتند",
  "savedFiles.elevation": "ارتفاع",
  "savedFiles.population": "جمعیت",
  "savedFiles.uploads": "فایل‌های نقشه، ارتفاع و جمعیتی که بارگذاری کرده‌اید",
  "savedFiles.facts": "اطلاعات مکان (کشور، تعطیلات، اقلیم)",
  "savedFiles.economy": "داده‌های اقتصادی (بانک جهانی)",
  "savedFiles.otherFetched": "سایر داده‌های گرفته‌شده (دوچرخه‌های اشتراکی، عمق آب، مکان‌ها)",
  "savedFiles.viewerMap": "داده‌های نقشه برای نمایشگر ایستا",
  "mslab.results": "گنجاندن نتایجی که ابزارها محاسبه کرده‌اند (پروژه بدون محاسبهٔ دوباره باز می‌شود)",
  "mslab.vehicles": "گنجاندن وسایل نقلیهٔ خود پروژه و ناوگان آن",
  "mslab.fromPrefs": "این گزینه‌ها از ترجیحات پروژه ← فایل‌های ذخیره‌شدهٔ پروژه می‌آیند.",
  "mslab.comments": "گنجاندن نظرها و گفت‌وگوها",
  "mslab.history": "گنجاندن تاریخچهٔ مقدارهای تغییریافته",
  "mslab.fetched":
    "گنجاندن داده‌های بارگیری‌شده (کاشی‌های نقشه، ارتفاع، جمعیت، ارقام اقلیم و اقتصاد)، همان‌طور که در ترجیحات پروژه انتخاب شده است",
  "mslab.fromFile": "از فایل پروژه",
  "missingData.title": "داده‌هایی که در پرونده نبود",
  "missingData.body":
    "«{name}» بدون داده‌های زیر باز شد. تا وقتی نخواهید چیزی بارگیری نمی‌شود. «بارگیری» پروژه را در جایی باز می‌کند که بارگیری را از آن شروع می‌کنید.",
  "missingData.download": "بارگیری",
  "missingData.downloadOf": "بارگیری {name}",
  "missingData.later": "حالا نه",
  "missingData.tooLarge":
    "فایل از {max} که این MobSimLab باز می‌کند بزرگ‌تر است، بنابراین بدون این موارد باز شد: {list}.",
} satisfies MslabMessages;
