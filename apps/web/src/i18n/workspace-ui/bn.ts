import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (bn). */
export const workspaceUiBn = {
  "checks.menu": "পরীক্ষা",
  "checks.menuCount": "পরীক্ষা: {errors}টি ত্রুটি, {warnings}টি সতর্কতা",
  "checks.title": "সব মোডের পরীক্ষা",
  "checks.none": "এখনও পরীক্ষার কিছু নেই। একটি লাইন, রেলপথ বা ডিপো আঁকুন, তার পরীক্ষাগুলো এখানে দেখা যাবে।",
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
  "checks.lastOpened": "শেষবার খোলার সময়ের মতো",
  "checks.ruleDetail": "নিয়ম: {rule} · {cite}",
  "checkRule.stop_spacing": "স্টপের মধ্যে দূরত্ব",
  "checkRule.stop_near_junction": "মোড়ের ঠিক আগে স্টপ",
  "checks.customGroup": "নিজের নিয়ম",
  "checks.customMin": "{rule}: {what} হলো {value}, ন্যূনতম {limit}-এর চেয়ে কম।",
  "checks.customMax": "{rule}: {what} হলো {value}, সর্বোচ্চ {limit}-এর চেয়ে বেশি।",
  "checkRule.brt_corridor": "BRT করিডোরের বিন্যাস",
  "checks.brtSide":
    "{line}: বাসপথ কার্ব বরাবর চলে, যেখানে বাঁক নেওয়া ও পার্ক করা যান এবং ডেলিভারি বাধা দেয়। BRT Standard রাস্তার মাঝখানের বাসপথকে সর্বোচ্চ নম্বর দেয়।",
  "checks.brtNoPassing":
    "{line}: স্টেশনে ওভারটেকিং লেন নেই, তাই প্ল্যাটফর্মে দাঁড়ানো বাস পিছনের বাসগুলোকে আটকে রাখে এবং এক্সপ্রেস সেবা পেরোতে পারে না। BRT Standard স্টেশনে ওভারটেকিং লেনের পরামর্শ দেয়।",
  "checkRule.stop_length": "লোডিং জায়গার জন্য স্টপের দৈর্ঘ্য",
  "checkRule.step_free_stops": "স্টপে ধাপহীন ওঠা",
  "checks.stopShort":
    "{line}: স্টপ {stop} {length} লম্বা, কিন্তু {vehicle} যানের {areas}টি লোডিং জায়গার জন্য {need} দরকার। বাস স্টপের পিছনের লেনে সারি দেয়।",
  "checks.stopStepUp":
    "{line}: স্টপ {stop}: কার্ব {kerb} উঁচু, যানের মেঝে {floor}, উপরে ওঠার ধাপ {step}, {limit}-এর বেশি। ধাপহীন ওঠার জন্য কার্ব উঁচু করুন।",
  "checks.stopStepDown":
    "{line}: স্টপ {stop}: কার্ব {kerb} উঁচু, যানের {floor} মেঝের চেয়ে {step} উপরে, {limit}-এর বেশি। কার্ব নিচু করুন, নইলে দরজা এর উপর খুলতে পারবে না।",
  "checkRule.platform_width": "প্ল্যাটফর্মের প্রস্থ",
  "checkRule.platform_alignment": "বাঁক বা ঢালে প্ল্যাটফর্ম",
  "checks.platformWidthSide":
    "{mode}: পাশের প্ল্যাটফর্ম {width} চওড়া, ন্যূনতম {min}-এর চেয়ে সরু ({stations})। অপেক্ষমাণরা কিনারার বিপদ এলাকায় ভিড় করেন। নকশার নিয়মে এগুলো চওড়া করুন।",
  "checks.platformWidthIsland":
    "{mode}: দ্বীপ প্ল্যাটফর্ম {width} চওড়া, ন্যূনতম {min}-এর চেয়ে সরু ({stations})। অপেক্ষমাণরা কিনারার বিপদ এলাকায় ভিড় করেন। নকশার নিয়মে এগুলো চওড়া করুন।",
  "checkRule.transfer_walk": "বদলের জন্য হাঁটা",
  "checks.transferWalk":
    "{a} ও {b} একে অপরকে অতিক্রম করে, কিন্তু তাদের নিকটতম স্টপ {from} ও {to} {distance} দূরে, {limit}-এর বেশি: লাইন বদলাতে যাত্রীদের অনেক হাঁটতে হয়। ক্রসিংয়ের কাছে প্রতিটি লাইনের একটি স্টপ রাখুন।",
  "checks.spacingShort":
    "{line}: স্টপ {from} ও {to}-এর দূরত্ব {distance}, যা সর্বনিম্ন দূরত্ব {limit}-এর চেয়ে কম।",
  "checks.spacingLong":
    "{line}: স্টপ {from} ও {to}-এর দূরত্ব {distance}, যা সর্বোচ্চ দূরত্ব {limit}-এর চেয়ে বেশি।",
  "checkRule.curve_radius": "বাঁকের ব্যাসার্ধ",
  "checkRule.gradient": "সর্বোচ্চ ঢাল",
  "checkRule.platform_length": "দীর্ঘতম ট্রেনের জন্য প্ল্যাটফর্মের দৈর্ঘ্য",
  "checkRule.track_clearance": "লাইনের মধ্যে দূরত্ব",
  "checkRule.switch_placement": "সোজা, সমতল লাইনে পয়েন্ট",
  "checkRule.signal_spacing": "সিগন্যালের ব্যবধান ও ব্রেকিং দূরত্ব",
  "checkRule.level_crossings": "লেভেল ক্রসিং",
  "checkRule.terminus_turnback": "লাইনের প্রান্তে ঘুরে ফেরা",
  "checkRule.stabling_length": "স্টোরেজ লাইনের দৈর্ঘ্য",
  "checkRule.street_running": "সড়ক যানবাহনের মধ্যে ট্রাম",
  "checkRule.cycling_and_rails": "সাইকেল আরোহী ও ট্রামের রেল",
  "checkRule.dedicated_lanes": "সড়ক যানবাহনের মধ্যে বাস",
  "checkRule.line_directness": "সরাসরি পথ",
  "checkRule.swept_path": "বাঁক ও স্টপে সোয়েপ্ট পাথ",
  "checks.streetLine": "সড়ক লাইন · {name}",
  "checks.railway": "রেলপথ",
  "checks.depot": "ডিপো · {name}",
  "undo.undo": "পূর্বাবস্থায় ফেরান",
  "undo.redo": "আবার করুন",
  "tour.checks.title": "পরীক্ষা",
  "tour.checks.body":
    "ঘণ্টাটি সব মোডের পরীক্ষা দেখায়, আগে ত্রুটি: সড়ক লাইন, রেলপথ, ডিপো এবং প্লাগইনের লাইন। কোথায় আছে দেখতে একটি বেছে নিন।",
  "settings.serverTab": "সার্ভার",
  "settings.server.local":
    "MobSimLab এই কম্পিউটারে চলছে। এর বদলে আপনি এই অ্যাপটিকে পটভূমিতে চলা একটি MobSimLab সার্ভারের সঙ্গে যুক্ত করতে পারেন, যেমন Docker সার্ভার।",
  "settings.server.address": "সার্ভারের ঠিকানা",
  "settings.server.connect": "যুক্ত করুন",
  "settings.server.note":
    "অ্যাপটি সার্ভার পরীক্ষা করে এবং বদলানোর আগে জিজ্ঞেস করে। এই কম্পিউটারের প্রকল্পগুলো এখানেই থাকে: সেগুলো .mslab ফাইল হিসেবে সংরক্ষণ করে সরান। অ্যাপের সেটিংসে (⌘, বা Ctrl+,) ফিরে যেতে পারেন।",
} satisfies WorkspaceUiMessages;
