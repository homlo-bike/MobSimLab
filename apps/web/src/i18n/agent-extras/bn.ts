import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (bn). */
export const agentExtrasBn = {
  "agentx.settings": "সেটিংস",
  "agentx.projects": "প্রকল্প",
  "agentx.accessHelp":
    "এই এজেন্ট আপনার প্রকল্পে কী করতে পারে। এটি কখনো আপনার নিজের ভূমিকার চেয়ে বেশি পায় না। শুধু পড়া: পড়ে, কিন্তু কিছু বদলায় না এবং কোনো রান শুরু করে না। লুকানো: প্রকল্পটি দেখে না। এজেন্ট নিজে যে প্রকল্প বানায় তা তার জন্য খোলা থাকে।",
  "agentx.default": "অন্য প্রকল্প",
  "agentx.access.write": "ব্যবহার ও পরিবর্তন",
  "agentx.access.read": "শুধু পড়া",
  "agentx.access.none": "লুকানো",
  "agentx.addProject": "একটি প্রকল্প বাছুন",
  "agentx.add": "যোগ করুন",
  "agentx.remove": "সরান",
  "agentx.limits": "দৈনিক সীমা",
  "agentx.runsPerDay": "দিনে রান",
  "agentx.computePerDay": "দিনে ওয়ার্কার মিনিট",
  "agentx.noLimit": "কোনো সীমা নেই",
  "agentx.used": "গত 24 ঘণ্টায়: {runs}টি রান, {minutes} ওয়ার্কার মিনিট।",
  "agentx.save": "সংরক্ষণ",
  "agentx.saved": "সংরক্ষিত।",
  "agentx.access.propose": "পরিবর্তন প্রস্তাব করুন",
  "agentx.proposeHelp":
    "পরিবর্তন প্রস্তাব করুন: এজেন্ট প্রকল্পের সংরক্ষিত অংশে যা বদলায় তা একটি প্রস্তাব হিসেবে অপেক্ষা করে, যা আপনি গ্রহণ বা প্রত্যাখ্যান করেন। অন্য পরিবর্তন প্রত্যাখ্যাত হয়।",
  "agentx.changes": "পরিবর্তন",
  "agentx.noChanges": "এই এজেন্ট গত 30 দিনে কিছুই বদলায়নি।",
  "agentx.session": "{project}, {from} থেকে {to}",
  "agentx.sessionParts": "বদলানো হয়েছে: {parts}",
  "agentx.undo": "পূর্বাবস্থায় ফেরান",
  "agentx.undone": "ফেরানো হয়েছে",
  "agentx.undoConflict":
    "এজেন্টের পরে কেউ {parts} সংরক্ষণ করেছেন। তবুও ফেরালে সেই পরের পরিবর্তনগুলোও বদলে যাবে।",
  "agentx.undoAnyway": "তবুও ফেরান",
  "agentx.undoDone": "ফেরানো হয়েছে: {parts}।",
  "agentx.proposals": "এজেন্টদের প্রস্তাব",
  "agentx.proposal": "{client} {project}-এ পরিবর্তনের প্রস্তাব দিচ্ছে",
  "agentx.more": "আরও পরিবর্তন দেখানো হয়নি: {count}",
  "agentx.partConflict": "এজেন্ট এখান থেকে শুরু করার পরে কেউ এটি সংরক্ষণ করেছেন।",
  "agentx.accept": "গ্রহণ করুন",
  "agentx.reject": "প্রত্যাখ্যান করুন",
  "agentx.acceptConflict":
    "এজেন্ট শুরু করার পরে কেউ {parts} সংরক্ষণ করেছেন। তবুও গ্রহণ করলে সেই পরিবর্তনগুলো বদলে যাবে।",
  "agentx.acceptAnyway": "তবুও গ্রহণ করুন",
  "agentx.acceptDone": "সংরক্ষিত: {parts}।",
  "agentx.rejected": "প্রত্যাখ্যাত। কিছুই সংরক্ষিত হয়নি।",
  "agentx.op.added": "যোগ করা হয়েছে",
  "agentx.op.removed": "সরানো হয়েছে",
  "agentx.teams": "এজেন্ট চ্যাটে দলগুলো",
  "agentx.teamsHelp":
    "এই এজেন্টের দলের নাম, কমা দিয়ে আলাদা, যেমন tram বা depots। এজেন্ট চ্যাটে @tram লিখলে সেই দলের প্রত্যেক এজেন্টকে উল্লেখ করা হয়।",
} satisfies AgentExtrasMessages;
