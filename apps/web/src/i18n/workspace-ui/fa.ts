import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (fa). */
export const workspaceUiFa = {
  "checks.menu": "بررسی‌ها",
  "checks.menuCount": "بررسی‌ها: {errors} خطا، {warnings} هشدار",
  "checks.title": "بررسی‌های همهٔ حالت‌ها",
  "checks.none":
    "هنوز چیزی برای بررسی نیست. یک خط، راه‌آهن یا پارکینگ بکشید تا بررسی‌هایش اینجا نمایش داده شود.",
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
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "مانند آخرین باز شدن",
  "checks.ruleDetail": "قاعده: {rule} · {cite}",
  "checkRule.stop_spacing": "فاصلهٔ ایستگاه‌ها",
  "checkRule.stop_near_junction": "ایستگاه درست پیش از تقاطع",
  "checks.customGroup": "قواعد خودتان",
  "checks.customMin": "{rule}: {what} برابر {value} است، کمتر از کمینه {limit}.",
  "checks.customMax": "{rule}: {what} برابر {value} است، بیشتر از بیشینه {limit}.",
  "checkRule.brt_corridor": "چیدمان دالان BRT",
  "checks.brtSide":
    "{line}: خط ویژه کنار لبه‌ها است، جایی که خودروهای در حال گردش و پارک و بارگیری مزاحمند. BRT Standard بالاترین امتیاز را به خط ویژه در میانه خیابان می‌دهد.",
  "checks.brtNoPassing":
    "{line}: ایستگاه‌ها خط سبقت ندارند، پس اتوبوس کنار سکو اتوبوس‌های پشتی را نگه می‌دارد و سرویس‌های سریع نمی‌توانند سبقت بگیرند. BRT Standard خط سبقت در ایستگاه‌ها را توصیه می‌کند.",
  "checkRule.stop_length": "طول ایستگاه برای جایگاه‌های سوارشدن",
  "checkRule.step_free_stops": "سوارشدن بدون پله در ایستگاه‌ها",
  "checks.stopShort":
    "{line}: ایستگاه {stop} طول {length} دارد، اما {areas} جایگاه سوارشدن برای خودروهای {vehicle} به {need} نیاز دارد. اتوبوس‌ها در خط پشت ایستگاه صف می‌کشند.",
  "checks.stopStepUp":
    "{line}: ایستگاه {stop}: ارتفاع لبه {kerb} و کف خودرو {floor} است، پله بالارو {step}، بیش از {limit}. برای سوارشدن بدون پله لبه را بالا ببرید.",
  "checks.stopStepDown":
    "{line}: ایستگاه {stop}: ارتفاع لبه {kerb} است، {step} بالاتر از کف خودرو {floor}، بیش از {limit}. لبه را پایین بیاورید، وگرنه درها روی آن باز نمی‌شوند.",
  "checkRule.platform_width": "پهنای سکو",
  "checkRule.platform_alignment": "سکو روی قوس یا شیب",
  "checks.platformWidthSide":
    "{mode}: سکوهای کناری {width} پهنا دارند، کمتر از حداقل {min} ({stations}). منتظران در منطقه خطر لبه ازدحام می‌کنند. آن‌ها را در قواعد طراحی پهن‌تر کنید.",
  "checks.platformWidthIsland":
    "{mode}: سکوهای جزیره‌ای {width} پهنا دارند، کمتر از حداقل {min} ({stations}). منتظران در مناطق خطر لبه‌ها ازدحام می‌کنند. آن‌ها را در قواعد طراحی پهن‌تر کنید.",
  "checkRule.transfer_walk": "پیاده‌روی برای تعویض خط",
  "checks.transferWalk":
    "{a} و {b} یکدیگر را قطع می‌کنند، اما نزدیک‌ترین ایستگاه‌هایشان، {from} و {to}، {distance} از هم فاصله دارند، بیش از {limit}: مسافرانی که خط عوض می‌کنند راه زیادی پیاده می‌روند. نزدیک محل تقاطع برای هر خط ایستگاهی بگذارید.",
  "checks.spacingShort":
    "{line}: ایستگاه‌های {from} و {to} {distance} از هم فاصله دارند، نزدیک‌تر از کمترین فاصلهٔ {limit}.",
  "checks.spacingLong":
    "{line}: ایستگاه‌های {from} و {to} {distance} از هم فاصله دارند، دورتر از بیشترین فاصلهٔ {limit}.",
  "checkRule.curve_radius": "شعاع قوس",
  "checkRule.gradient": "بیشینهٔ شیب",
  "checkRule.platform_length": "طول سکو برای بلندترین قطار",
  "checkRule.track_clearance": "فاصلهٔ بین خطوط",
  "checkRule.switch_placement": "سوزن‌ها روی خط مستقیم و هموار",
  "checkRule.signal_spacing": "فاصلهٔ علائم و مسافت ترمز",
  "checkRule.level_crossings": "تقاطع‌های هم‌سطح",
  "checkRule.terminus_turnback": "دور زدن در انتهای خط",
  "checkRule.stabling_length": "طول خطوط توقفگاه",
  "checkRule.street_running": "تراموا در ترافیک جاده",
  "checkRule.cycling_and_rails": "دوچرخه‌سواران و ریل‌های تراموا",
  "checkRule.dedicated_lanes": "اتوبوس‌ها در ترافیک جاده",
  "checkRule.line_directness": "مسیر مستقیم",
  "checkRule.swept_path": "مسیر جاروبی در پیچ‌ها و ایستگاه‌ها",
  "checks.streetLine": "خط خیابانی · {name}",
  "checks.railway": "راه‌آهن",
  "checks.depot": "پارکینگ · {name}",
  "undo.undo": "واگرد",
  "undo.redo": "از نو",
  "tour.checks.title": "بررسی‌ها",
  "tour.checks.body":
    "زنگ بررسی‌های همهٔ حالت‌ها را فهرست می‌کند، اول خطاها: خطوط خیابانی، راه‌آهن، پارکینگ‌ها و خطوط افزونه‌ها. یکی را انتخاب کنید تا محلش را ببینید.",
  "settings.serverTab": "سرور",
  "settings.server.local":
    "MobSimLab روی این رایانه اجرا می‌شود. به‌جای آن می‌توانید این برنامه را به یک سرور MobSimLab که در پس‌زمینه اجرا می‌شود، مانند سرور Docker، وصل کنید.",
  "settings.server.address": "نشانی سرور",
  "settings.server.connect": "اتصال",
  "settings.server.note":
    "برنامه سرور را بررسی می‌کند و پیش از تغییر می‌پرسد. پروژه‌های این رایانه همین‌جا می‌مانند: آن‌ها را با ذخیره به‌صورت فایل‌های ‎.mslab جابه‌جا کنید. می‌توانید در تنظیمات برنامه (⌘, یا Ctrl+,) بازگردید.",
} satisfies WorkspaceUiMessages;
