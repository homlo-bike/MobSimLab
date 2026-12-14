import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (ar). */
export const workspaceUiAr = {
  "checks.menu": "الفحوص",
  "checks.menuCount": "الفحوص: {errors} أخطاء، {warnings} تحذيرات",
  "checks.title": "فحوص جميع الأنماط",
  "checks.none": "لا شيء للفحص بعد. ارسم خطًا أو سكة حديد أو مستودعًا وستظهر فحوصه هنا.",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "checks.lastOpened": "كما كانت عند آخر فتح",
  "checks.ruleDetail": "القاعدة: {rule} · {cite}",
  "checkRule.stop_spacing": "المسافة بين المحطات",
  "checkRule.stop_near_junction": "محطة قبل التقاطع مباشرة",
  "checks.customGroup": "قواعدك الخاصة",
  "checks.customMin": "{rule}: {what} يساوي {value}، أقل من الحد الأدنى {limit}.",
  "checks.customMax": "{rule}: {what} يساوي {value}، أكثر من الحد الأقصى {limit}.",
  "checkRule.brt_corridor": "تخطيط ممر BRT",
  "checks.brtSide":
    "{line}: يمتد مسار الحافلات بمحاذاة الأرصفة، حيث تعيقه المركبات المنعطفة والمتوقفة وعمليات التوصيل. يمنح BRT Standard أعلى الدرجات لمسار في وسط الطريق.",
  "checks.brtNoPassing":
    "{line}: لا توجد مسارات تجاوز في المحطات، فتؤخر الحافلة الواقفة عند الرصيف الحافلات خلفها ولا تستطيع الخدمات السريعة التجاوز. يوصي BRT Standard بمسارات تجاوز في المحطات.",
  "checkRule.stop_length": "طول المحطة لمواقف الصعود فيها",
  "checkRule.step_free_stops": "الصعود بلا درج في المحطات",
  "checks.stopShort":
    "{line}: طول المحطة {stop} هو {length}، لكن {areas} مواقف صعود لمركبات طولها {vehicle} تحتاج {need}. تنتظر الحافلات في المسار خلف المحطة.",
  "checks.stopStepUp":
    "{line}: المحطة {stop}: ارتفاع الرصيف {kerb} وأرضية المركبة {floor}، درجة صعود قدرها {step}، أكثر من {limit}. ارفع الرصيف للصعود بلا درج.",
  "checks.stopStepDown":
    "{line}: المحطة {stop}: ارتفاع الرصيف {kerb}، أعلى بـ{step} من أرضية المركبة البالغة {floor}، أكثر من {limit}. اخفض الرصيف، وإلا فلن تنفتح الأبواب فوقه.",
  "checkRule.platform_width": "عرض الرصيف",
  "checkRule.platform_alignment": "أرصفة على منحنيات أو منحدرات",
  "checks.platformWidthSide":
    "{mode}: عرض الأرصفة الجانبية {width}، أضيق من الحد الأدنى {min} ({stations}). يتزاحم المنتظرون في منطقة الخطر عند الحافة. وسّعها في قواعد التصميم.",
  "checks.platformWidthIsland":
    "{mode}: عرض الأرصفة الوسطية {width}، أضيق من الحد الأدنى {min} ({stations}). يتزاحم المنتظرون في مناطق الخطر عند الحافتين. وسّعها في قواعد التصميم.",
  "checkRule.transfer_walk": "مسافة المشي للتحويل",
  "checks.transferWalk":
    "يتقاطع {a} و{b}، لكن أقرب محطتين لهما، {from} و{to}، تبعدان {distance}، أكثر من {limit}: يمشي المحوّلون مسافة طويلة. ضع محطة لكل خط قرب التقاطع.",
  "checks.spacingShort": "{line}: المحطتان {from} و{to} تبعدان {distance}، أقرب من أقصر مسافة وهي {limit}.",
  "checks.spacingLong": "{line}: المحطتان {from} و{to} تبعدان {distance}، أبعد من أطول مسافة وهي {limit}.",
  "checkRule.curve_radius": "نصف قطر المنحنى",
  "checkRule.gradient": "أقصى انحدار",
  "checkRule.platform_length": "طول الرصيف لأطول قطار",
  "checkRule.track_clearance": "المسافة بين المسارات",
  "checkRule.switch_placement": "المحولات على مسار مستقيم ومستوٍ",
  "checkRule.signal_spacing": "تباعد الإشارات ومسافة الكبح",
  "checkRule.level_crossings": "المعابر المستوية",
  "checkRule.terminus_turnback": "الالتفاف عند نهايات الخط",
  "checkRule.stabling_length": "طول مسارات التخزين",
  "checkRule.street_running": "الترام في حركة المرور",
  "checkRule.cycling_and_rails": "راكبو الدراجات وقضبان الترام",
  "checkRule.dedicated_lanes": "الحافلات في حركة المرور",
  "checkRule.line_directness": "مسار مباشر",
  "checkRule.swept_path": "مسار الاكتساح عند المنعطفات والمحطات",
  "checks.streetLine": "خط طرق · {name}",
  "checks.railway": "سكة حديد",
  "checks.depot": "مستودع · {name}",
  "undo.undo": "تراجع",
  "undo.redo": "إعادة",
  "tour.checks.title": "الفحوص",
  "tour.checks.body":
    "يعرض الجرس فحوص جميع الأنماط، الأخطاء أولًا: خطوط الطرق والسكة الحديد والمستودعات وخطوط الإضافات. اختر واحدًا لترى مكانه.",
  "settings.serverTab": "الخادم",
  "settings.server.local":
    "يعمل MobSimLab على هذا الحاسوب. يمكنك بدلًا من ذلك ربط هذا التطبيق بخادم MobSimLab يعمل في الخلفية، مثل خادم Docker.",
  "settings.server.address": "عنوان الخادم",
  "settings.server.connect": "اتصال",
  "settings.server.note":
    "يفحص التطبيق الخادم ويسألك قبل التبديل. تبقى المشاريع الموجودة على هذا الحاسوب هنا: انقلها بحفظها كملفات ‎.mslab. يمكنك العودة من إعدادات التطبيق (⌘, أو Ctrl+,).",
} satisfies WorkspaceUiMessages;
