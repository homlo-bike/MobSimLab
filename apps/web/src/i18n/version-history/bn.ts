import type { VersionHistoryMessages } from "./en";

/** Version history messages (bn). */
export const versionHistoryBn = {
  "history.title": "সংস্করণের ইতিহাস",
  "history.kept":
    "প্রতিটি সংরক্ষণ রাখা হয়: শেষ 24 ঘণ্টার সবগুলো, তারপর এক সপ্তাহ ধরে ঘণ্টায় একটি, তারপর 90 দিন ধরে দিনে একটি।",
  "history.part": "অংশ",
  "history.version": "সংস্করণ {n}",
  "history.current": "বর্তমান",
  "history.agent": "{name} (এজেন্ট)",
  "history.stations": "স্টেশন: {n}",
  "history.tracks": "ট্র্যাক: {n}",
  "history.km": "ট্র্যাক কিমি: {n}",
  "history.lines": "লাইন: {n}",
  "history.restoredFrom": "সংস্করণ {n} থেকে পুনরুদ্ধার করা",
  "history.preview": "মানচিত্রে দেখুন",
  "history.restore": "পুনরুদ্ধার করুন",
  "history.restored": "সংস্করণ {n} সংস্করণ {m} হিসেবে পুনরুদ্ধার করা হয়েছে।",
  "history.clash": "কেউ এইমাত্র এই অংশটি সংরক্ষণ করেছেন। আবার চেষ্টা করুন।",
  "history.unsaved": "আপনার সাম্প্রতিক পরিবর্তনগুলো এখনও সংরক্ষিত হচ্ছে। একটু পরে আবার চেষ্টা করুন।",
  "history.empty": "এখনও কোনো সংস্করণ রাখা হয়নি।",
  "history.more": "পুরোনো সংস্করণ দেখান",
  "history.previewing": "{when}-এর সংস্করণ {n} মানচিত্রে বেগুনি রঙে দেখানো হচ্ছে। প্রকল্পটি বদলায় না।",
  "history.back": "ইতিহাসে ফিরে যান",
  "history.closePreview": "প্রিভিউ বন্ধ করুন",
  "history.bigRemoval":
    "এই পরিবর্তন রেলপথের {total}টি স্টেশন, ট্র্যাক ও সুইচের মধ্যে {removed}টি সরিয়ে দেয়। আপনি বেছে না নেওয়া পর্যন্ত এটি সংরক্ষিত হবে না।",
  "history.saveAnyway": "তবুও সংরক্ষণ করুন",
  "history.deleteOlder": "পুরোনো সংস্করণ মুছুন",
  "history.deleteOlderAsk": "বর্তমানটি ছাড়া সব সংস্করণ মুছবেন? এটি ফেরানো যাবে না।",
  "history.deletedOlder": "{n}টি পুরোনো সংস্করণ মোছা হয়েছে।",
} satisfies VersionHistoryMessages;
