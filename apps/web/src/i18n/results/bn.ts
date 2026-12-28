import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (bn). */
export const resultsBn = {
  "results.saved": "প্রকল্পের সাথে সংরক্ষিত।",
  "results.savedAt": "প্রকল্পের সাথে সংরক্ষিত, {when} তারিখে গণনা করা হয়েছে।",
  "results.stale": "পুরনো: গণনার পর থেকে এটি যার উপর নির্ভর করে তা বদলেছে।",
  "results.staleAt": "পুরনো: {when} তারিখের গণনার পর থেকে এটি যার উপর নির্ভর করে তা বদলেছে।",
  "results.recalculate": "আবার গণনা করুন",
  "results.recalculating": "আবার গণনা হচ্ছে…",
  "results.saveFailed": "প্রকল্পের সাথে সংরক্ষণ করা যায়নি: {error}",
  "results.noRun":
    "{scenario}-এর এখনো কোনো পূর্ণ সিমুলেশন নেই: একটি না চলা পর্যন্ত যাত্রী সংখ্যা সূত্রভিত্তিক অনুমান থেকে আসে।",
  "results.openSimLab": "Sim Lab খুলুন",
  "results.fromRun": "যাত্রী সংখ্যা {when}-এর পূর্ণ সিমুলেশন থেকে।",
  "results.fromOlderRun":
    "যাত্রী সংখ্যা {when}-এর পূর্ণ সিমুলেশন থেকে, Sim Lab-এ বেছে নেওয়া (সবচেয়ে নতুন নয়)।",
  "results.changedSinceRun":
    "{when}-এর পূর্ণ সিমুলেশনের পর প্রকল্পটি বদলেছে: সারণি হালনাগাদ করতে Sim Lab-এ আবার চালান।",
  "results.calculating": "গণনা চলছে",
  "results.step.railway": "রেলপথ তৈরি হচ্ছে",
  "results.step.service": "কর্মদিবসের পরিষেবা পরিকল্পনা করা হচ্ছে",
  "results.step.timetable": "সময়সূচি পরিকল্পনা করা হচ্ছে: {day}",
  "results.step.timetables": "সময়সূচি পরিকল্পনা করা হচ্ছে",
  "results.step.costs": "ব্যয়ের জন্য পরিমাণ গণনা করা হচ্ছে",
  "results.step.benefits": "সুবিধার জন্য যাত্রার সময় গণনা করা হচ্ছে",
  "results.timeLeft": "প্রায় {time} বাকি",
  "results.sec": "{n} সে",
  "results.min": "{n} মি",
  "results.waitingMapData": "OpenStreetMap থেকে মানচিত্রের ডেটার অপেক্ষায়",
  "results.done": "সম্পন্ন",
  "results.staleBar": "সারণি, খরচ, সময়সূচি ও নকশা পুরোনো: হিসাবের পর প্রকল্প বদলেছে।",
  "results.notCalculated": "এখনও গণনা করা হয়নি: এই রেলপথ থেকে এখনও কিছুই গণনা করা হয়নি।",
  "results.notCalculatedRun":
    "এখনও গণনা করা হয়নি: এই রেলপথ থেকে এখনও কিছুই গণনা করা হয়নি। হিসাব করতে Sim Lab-এ চালান।",
  "results.staleBarRun":
    "সারণি, খরচ, সময়সূচি ও নকশা পুরোনো: হিসাবের পর প্রকল্প বদলেছে। এগুলো হালনাগাদ করতে Sim Lab-এ চালান।",
} satisfies ResultsMessages;
