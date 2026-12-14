import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (am). */
export const workspaceUiAm = {
  "checks.menu": "ፍተሻዎች",
  "checks.menuCount": "ፍተሻዎች፦ {errors} ስህተቶች፣ {warnings} ማስጠንቀቂያዎች",
  "checks.title": "የሁሉም ሁነታዎች ፍተሻዎች",
  "checks.none": "ገና የሚፈተሽ የለም። መስመር፣ የባቡር ሐዲድ ወይም ዴፖ ይሳሉ፣ ፍተሻዎቹ እዚህ ይታያሉ።",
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
  "checks.lastOpened": "ለመጨረሻ ጊዜ ሲከፈት እንደነበረው",
  "checks.ruleDetail": "ደንብ፦ {rule} · {cite}",
  "checkRule.stop_spacing": "በማቆሚያዎች መካከል ያለ ርቀት",
  "checkRule.stop_near_junction": "ከመገናኛ በፊት ቅርብ ያለ ማቆሚያ",
  "checks.customGroup": "የራስዎ ደንቦች",
  "checks.customMin": "{rule}፦ {what} {value} ነው፣ ከዝቅተኛው {limit} ያነሰ።",
  "checks.customMax": "{rule}፦ {what} {value} ነው፣ ከከፍተኛው {limit} የበለጠ።",
  "checkRule.brt_corridor": "የBRT ኮሪደር አቀማመጥ",
  "checks.brtSide":
    "{line}፦ የአውቶቡስ መስመሩ በጠርዞቹ በኩል ይሄዳል፣ የሚታጠፉ እና የሚቆሙ ተሽከርካሪዎች እና ዕቃ ማውረድ ያደናቅፉታል። BRT Standard በመንገዱ መሀል ላለ መስመር ከፍተኛ ነጥብ ይሰጣል።",
  "checks.brtNoPassing":
    "{line}፦ ጣቢያዎቹ ማለፊያ መስመር የላቸውም፣ ስለዚህ በመድረኩ ያለ አውቶቡስ ከኋላው ያሉትን ያዘገያል እና ፈጣን አገልግሎቶች ማለፍ አይችሉም። BRT Standard በጣቢያዎች ማለፊያ መስመሮችን ይመክራል።",
  "checkRule.stop_length": "የማቆሚያ ርዝመት ለመጫኛ ቦታዎቹ",
  "checkRule.step_free_stops": "በማቆሚያዎች ያለ ደረጃ መሳፈር",
  "checks.stopShort":
    "{line}፦ ማቆሚያ {stop} ርዝመቱ {length} ነው፣ ግን ለ{vehicle} ተሽከርካሪዎች {areas} የመጫኛ ቦታዎች {need} ያስፈልጋቸዋል። አውቶቡሶች ከማቆሚያው ጀርባ ባለው መስመር ይሰለፋሉ።",
  "checks.stopStepUp":
    "{line}፦ ማቆሚያ {stop}፦ ጠርዙ {kerb} ከፍታ፣ የተሽከርካሪው ወለል {floor}፣ የ{step} ወደ ላይ ደረጃ፣ ከ{limit} በላይ። ያለ ደረጃ ለመሳፈር ጠርዙን ያሳድጉ።",
  "checks.stopStepDown":
    "{line}፦ ማቆሚያ {stop}፦ ጠርዙ {kerb} ከፍታ፣ ከ{floor} የተሽከርካሪ ወለል በ{step} ይበልጣል፣ ከ{limit} በላይ። ጠርዙን ዝቅ ያድርጉ፣ አለበለዚያ በሮቹ በላዩ ሊከፈቱ አይችሉም።",
  "checkRule.platform_width": "የመድረክ ስፋት",
  "checkRule.platform_alignment": "በኩርባ ወይም ቁልቁለት ላይ ያሉ መድረኮች",
  "checks.platformWidthSide":
    "{mode}፦ የጎን መድረኮች ስፋት {width} ነው፣ ከዝቅተኛው {min} ያነሰ ({stations})። የሚጠብቁ ሰዎች በጠርዙ አደገኛ ቦታ ይጨናነቃሉ። በዲዛይን ደንቦች ውስጥ ያስፉዋቸው።",
  "checks.platformWidthIsland":
    "{mode}፦ የደሴት መድረኮች ስፋት {width} ነው፣ ከዝቅተኛው {min} ያነሰ ({stations})። የሚጠብቁ ሰዎች በጠርዞቹ አደገኛ ቦታዎች ይጨናነቃሉ። በዲዛይን ደንቦች ውስጥ ያስፉዋቸው።",
  "checkRule.transfer_walk": "የመቀየሪያ የእግር መንገድ",
  "checks.transferWalk":
    "{a} እና {b} ይገናኛሉ፣ ግን ቅርብ ማቆሚያዎቻቸው {from} እና {to} በ{distance} ይራራቃሉ፣ ከ{limit} በላይ፦ መስመር የሚቀይሩ ሩቅ ይሄዳሉ። በመገናኛው አጠገብ ለእያንዳንዱ መስመር ማቆሚያ ያድርጉ።",
  "checks.spacingShort": "{line}፦ ማቆሚያዎች {from} እና {to} በ{distance} ይራራቃሉ፤ ከአጭሩ ርቀት {limit} ይቀርባሉ።",
  "checks.spacingLong": "{line}፦ ማቆሚያዎች {from} እና {to} በ{distance} ይራራቃሉ፤ ከረጅሙ ርቀት {limit} ይርቃሉ።",
  "checkRule.curve_radius": "የኩርባ ራዲየስ",
  "checkRule.gradient": "ከፍተኛ ተዳፋት",
  "checkRule.platform_length": "ለረጅሙ ባቡር የመድረክ ርዝመት",
  "checkRule.track_clearance": "በሀዲዶች መካከል ያለ ርቀት",
  "checkRule.switch_placement": "ማዞሪያዎች በቀጥታና ጠፍጣፋ ሀዲድ ላይ",
  "checkRule.signal_spacing": "የምልክት ርቀትና የብሬክ ርቀት",
  "checkRule.level_crossings": "የባቡር መሻገሪያዎች",
  "checkRule.terminus_turnback": "በመስመር ጫፎች መመለስ",
  "checkRule.stabling_length": "የማቆሚያ ሀዲድ ርዝመት",
  "checkRule.street_running": "ትራሞች በመንገድ ትራፊክ ውስጥ",
  "checkRule.cycling_and_rails": "ብስክሌተኞችና የትራም ሀዲዶች",
  "checkRule.dedicated_lanes": "አውቶቡሶች በመንገድ ትራፊክ ውስጥ",
  "checkRule.line_directness": "ቀጥተኛ መስመር",
  "checkRule.swept_path": "በመታጠፊያና በማቆሚያ የሚጠርግ መንገድ",
  "checks.streetLine": "የመንገድ መስመር · {name}",
  "checks.railway": "የባቡር ሐዲድ",
  "checks.depot": "ዴፖ · {name}",
  "undo.undo": "ቀልብስ",
  "undo.redo": "ድገም",
  "tour.checks.title": "ፍተሻዎች",
  "tour.checks.body":
    "ደወሉ የሁሉንም ሁነታዎች ፍተሻዎች ይዘረዝራል፣ ስህተቶች መጀመሪያ፦ የመንገድ መስመሮች፣ የባቡር ሐዲድ፣ ዴፖዎች እና የተሰኪዎች መስመሮች። የት እንዳለ ለማየት አንዱን ይምረጡ።",
  "settings.serverTab": "አገልጋይ",
  "settings.server.local":
    "MobSimLab በዚህ ኮምፒውተር ላይ እየሰራ ነው። በምትኩ ይህን መተግበሪያ ከበስተጀርባ ከሚሰራ የMobSimLab አገልጋይ፣ ለምሳሌ ከDocker አገልጋይ ጋር ማገናኘት ይችላሉ።",
  "settings.server.address": "የአገልጋይ አድራሻ",
  "settings.server.connect": "አገናኝ",
  "settings.server.note":
    "መተግበሪያው አገልጋዩን ይፈትሻል እና ከመቀየሩ በፊት ይጠይቃል። በዚህ ኮምፒውተር ላይ ያሉ ፕሮጀክቶች እዚህ ይቆያሉ፦ እንደ .mslab ፋይሎች በማስቀመጥ ያንቀሳቅሷቸው። በመተግበሪያው ቅንብሮች (⌘, ወይም Ctrl+,) ውስጥ መመለስ ይችላሉ።",
} satisfies WorkspaceUiMessages;
