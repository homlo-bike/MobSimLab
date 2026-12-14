import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (ur). */
export const workspaceUiUr = {
  "checks.menu": "جانچیں",
  "checks.menuCount": "جانچیں: {errors} غلطیاں، {warnings} انتباہات",
  "checks.title": "تمام طریقوں کی جانچیں",
  "checks.none": "ابھی جانچنے کو کچھ نہیں۔ کوئی لائن، ریلوے یا ڈپو بنائیں، اس کی جانچیں یہاں نظر آئیں گی۔",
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
  "checks.lastOpened": "جیسا آخری بار کھولنے پر تھا",
  "checks.ruleDetail": "قاعدہ: {rule} · {cite}",
  "checkRule.stop_spacing": "اسٹاپوں کا درمیانی فاصلہ",
  "checkRule.stop_near_junction": "چوراہے سے بالکل پہلے اسٹاپ",
  "checks.customGroup": "اپنے اصول",
  "checks.customMin": "{rule}: {what} {value} ہے، کم از کم {limit} سے کم۔",
  "checks.customMax": "{rule}: {what} {value} ہے، زیادہ سے زیادہ {limit} سے زیادہ۔",
  "checkRule.brt_corridor": "BRT راہداری کی ترتیب",
  "checks.brtSide":
    "{line}: بس وے کرب کے ساتھ چلتا ہے، جہاں مڑنے اور کھڑی ہونے والی گاڑیاں اور ڈیلیوری رکاوٹ بنتی ہیں۔ BRT Standard سڑک کے درمیان بس وے کو سب سے زیادہ نمبر دیتا ہے۔",
  "checks.brtNoPassing":
    "{line}: اسٹیشنوں پر اوورٹیک لین نہیں، اس لیے پلیٹ فارم پر کھڑی بس پیچھے والی بسوں کو روکتی ہے اور ایکسپریس سروسیں آگے نہیں نکل سکتیں۔ BRT Standard اسٹیشنوں پر اوورٹیک لین کی سفارش کرتا ہے۔",
  "checkRule.stop_length": "لوڈنگ جگہوں کے لیے اسٹاپ کی لمبائی",
  "checkRule.step_free_stops": "اسٹاپوں پر بغیر سیڑھی سوار ہونا",
  "checks.stopShort":
    "{line}: اسٹاپ {stop} کی لمبائی {length} ہے، مگر {vehicle} گاڑیوں کی {areas} لوڈنگ جگہوں کو {need} چاہیے۔ بسیں اسٹاپ کے پیچھے لین میں قطار بناتی ہیں۔",
  "checks.stopStepUp":
    "{line}: اسٹاپ {stop}: کرب {kerb} اونچا ہے اور گاڑی کا فرش {floor}، اوپر کا قدم {step}، {limit} سے زیادہ۔ بغیر سیڑھی سوار ہونے کے لیے کرب اونچا کریں۔",
  "checks.stopStepDown":
    "{line}: اسٹاپ {stop}: کرب {kerb} اونچا ہے، گاڑی کے {floor} فرش سے {step} اوپر، {limit} سے زیادہ۔ کرب نیچا کریں، ورنہ دروازے اس کے اوپر نہیں کھل سکتے۔",
  "checkRule.platform_width": "پلیٹ فارم کی چوڑائی",
  "checkRule.platform_alignment": "موڑ یا ڈھلوان پر پلیٹ فارم",
  "checks.platformWidthSide":
    "{mode}: سائیڈ پلیٹ فارم {width} چوڑے ہیں، کم از کم {min} سے تنگ ({stations})۔ انتظار کرنے والے کنارے کے خطرے والے حصے میں جمع ہوتے ہیں۔ انہیں ڈیزائن کے اصولوں میں چوڑا کریں۔",
  "checks.platformWidthIsland":
    "{mode}: آئی لینڈ پلیٹ فارم {width} چوڑے ہیں، کم از کم {min} سے تنگ ({stations})۔ انتظار کرنے والے کناروں کے خطرے والے حصوں میں جمع ہوتے ہیں۔ انہیں ڈیزائن کے اصولوں میں چوڑا کریں۔",
  "checkRule.transfer_walk": "تبدیلی کے لیے پیدل فاصلہ",
  "checks.transferWalk":
    "{a} اور {b} ایک دوسرے کو کاٹتی ہیں، مگر ان کے قریب ترین اسٹاپ، {from} اور {to}، {distance} دور ہیں، {limit} سے زیادہ: لائن بدلنے والے دور تک پیدل چلتے ہیں۔ دونوں لائنوں کا ایک ایک اسٹاپ کراسنگ کے قریب رکھیں۔",
  "checks.spacingShort":
    "{line}: اسٹاپ {from} اور {to} کے درمیان {distance} کا فاصلہ ہے، جو کم ترین فاصلے {limit} سے کم ہے۔",
  "checks.spacingLong":
    "{line}: اسٹاپ {from} اور {to} کے درمیان {distance} کا فاصلہ ہے، جو زیادہ ترین فاصلے {limit} سے زیادہ ہے۔",
  "checkRule.curve_radius": "موڑ کا نصف قطر",
  "checkRule.gradient": "زیادہ سے زیادہ ڈھلان",
  "checkRule.platform_length": "سب سے لمبی ٹرین کے لیے پلیٹ فارم کی لمبائی",
  "checkRule.track_clearance": "پٹڑیوں کے درمیان فاصلہ",
  "checkRule.switch_placement": "سیدھی، ہموار پٹڑی پر کانٹے",
  "checkRule.signal_spacing": "سگنلوں کا فاصلہ اور بریک لگنے کا فاصلہ",
  "checkRule.level_crossings": "ریلوے پھاٹک",
  "checkRule.terminus_turnback": "لائن کے سروں پر واپسی",
  "checkRule.stabling_length": "ذخیرہ لائن کی لمبائی",
  "checkRule.street_running": "سڑک کی ٹریفک میں ٹرام",
  "checkRule.cycling_and_rails": "سائیکل سوار اور ٹرام کی پٹڑیاں",
  "checkRule.dedicated_lanes": "سڑک کی ٹریفک میں بسیں",
  "checkRule.line_directness": "سیدھا راستہ",
  "checkRule.swept_path": "موڑوں اور اسٹاپوں پر گھومنے کا راستہ",
  "checks.streetLine": "سڑک لائن · {name}",
  "checks.railway": "ریلوے",
  "checks.depot": "ڈپو · {name}",
  "undo.undo": "کالعدم کریں",
  "undo.redo": "دوبارہ کریں",
  "tour.checks.title": "جانچیں",
  "tour.checks.body":
    "گھنٹی تمام طریقوں کی جانچیں دکھاتی ہے، پہلے غلطیاں: سڑک لائنیں، ریلوے، ڈپو اور پلگ اِنز کی لائنیں۔ کوئی ایک چنیں تاکہ دیکھ سکیں وہ کہاں ہے۔",
  "settings.serverTab": "سرور",
  "settings.server.local":
    "MobSimLab اس کمپیوٹر پر چل رہا ہے۔ اس کے بجائے آپ اس ایپ کو پس منظر میں چلنے والے MobSimLab سرور سے جوڑ سکتے ہیں، جیسے Docker سرور۔",
  "settings.server.address": "سرور کا پتا",
  "settings.server.connect": "جوڑیں",
  "settings.server.note":
    "ایپ سرور کی جانچ کرتی ہے اور بدلنے سے پہلے پوچھتی ہے۔ اس کمپیوٹر کے پراجیکٹ یہیں رہتے ہیں: انہیں ‎.mslab فائلوں کے طور پر محفوظ کر کے منتقل کریں۔ آپ ایپ کی ترتیبات (⌘, یا Ctrl+,) میں واپس جا سکتے ہیں۔",
} satisfies WorkspaceUiMessages;
