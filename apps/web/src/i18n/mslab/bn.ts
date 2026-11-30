import type { MslabMessages } from "./en";

/** .mslab project file messages (bn). */
export const mslabBn = {
  "menu.saveMslab": ".mslab ফাইল হিসেবে সংরক্ষণ করুন",
  "home.openMslab": ".mslab ফাইল খুলুন",
  "home.openingMslab": "ফাইল খোলা হচ্ছে…",
  "home.openedMslab": "“{name}” নতুন প্রকল্প হিসেবে খোলা হয়েছে।",
  "home.leftOut": "বাদ দেওয়া হয়েছে: {list}",
  "mslab.body":
    "প্রকল্পের নকশা, পছন্দ, পরিস্থিতি ও প্লাগইন একটি ফাইলে সংরক্ষণ করে, যা আপনি যেকোনো MobSimLab-এ আবার খুলতে পারবেন।",
  "mslab.runs": "সংরক্ষিত সিমুলেশন রানও যোগ করুন (ফাইল বড় হবে)",
  "mslab.map":
    "স্থির ভিউয়ারের জন্য মানচিত্রের ডেটা যুক্ত করুন: প্রকল্প এলাকার রাস্তা, ভবন, জনসংখ্যা ও দেশের পরিসংখ্যান (ফাইল বড় হবে; কয়েক মিনিট লাগতে পারে)",
  "static.empty":
    "এই সাইটে এখনও কোনো প্রকল্প নেই। .mslab ফাইলগুলো projects ফোল্ডারে রাখুন এবং tools/add-projects.mjs চালান।",
  "mslab.save": "ফাইল সংরক্ষণ করুন",
  "savedFiles.title": "সংরক্ষিত প্রকল্প ফাইল",
  "savedFiles.intro":
    "একটি সংরক্ষিত .mslab ফাইলে কী থাকবে তা বেছে নিন। ফাইল থেকে খোলা প্রকল্প এই ডেটা সঙ্গে সঙ্গে ব্যবহার করে। আকারগুলো ফাইল সংকোচনের আগের।",
  "savedFiles.refresh": "রিফ্রেশ",
  "savedFiles.loadFailed": "আকার লোড করা যায়নি।",
  "savedFiles.whenSaving": "ফাইল সংরক্ষণের সময় তৈরি হয়",
  "savedFiles.none": "এখনও কিছু নেই",
  "savedFiles.from": "উৎস: {source}",
  "savedFiles.at": "সর্বশেষ হালনাগাদ {date}",
  "savedFiles.update": "হালনাগাদ",
  "savedFiles.updateOf": "{name} হালনাগাদ করুন",
  "savedFiles.always": "সবসময় সংরক্ষিত হয়",
  "savedFiles.later": "এখনও ফাইলে সংরক্ষিত হয় না: পরবর্তী কোনো হালনাগাদে আসবে",
  "savedFiles.include": "{name} সংরক্ষিত ফাইলে অন্তর্ভুক্ত করুন",
  "savedFiles.total": "এখন ফাইলে সংরক্ষিত: সংকোচনের আগে {size}",
  "savedFiles.design": "অঙ্কন ও সেটিংস",
  "savedFiles.vehicles": "নিজস্ব যানবাহন ও বহর",
  "savedFiles.processed": "হিসাব করা ফলাফল (সময়সূচি, সারণি, GIS, স্কিম্যাটিক)",
  "savedFiles.runs": "সিমুলেশন ও চাহিদা রান (OD ম্যাট্রিক্সসহ)",
  "savedFiles.comments": "মন্তব্য ও আলোচনা",
  "savedFiles.history": "পরিবর্তনের ইতিহাস",
  "savedFiles.osm": "প্রকল্প এলাকার OpenStreetMap ডেটা",
  "savedFiles.liveTiles": "টুলগুলো সরাসরি আনা মানচিত্র টাইল",
  "savedFiles.elevation": "উচ্চতা",
  "savedFiles.population": "জনসংখ্যা",
  "savedFiles.uploads": "আপনার আপলোড করা মানচিত্র, উচ্চতা ও জনসংখ্যা ফাইল",
  "savedFiles.facts": "অবস্থানের তথ্য (দেশ, ছুটির দিন, জলবায়ু)",
  "savedFiles.economy": "অর্থনৈতিক ডেটা (বিশ্বব্যাংক)",
  "savedFiles.otherFetched": "অন্যান্য আনা ডেটা (শেয়ার্ড সাইকেল, পানির গভীরতা, স্থান)",
  "savedFiles.viewerMap": "স্থির ভিউয়ারের জন্য মানচিত্র ডেটা",
  "mslab.results": "টুলগুলোর হিসাব করা ফলাফল অন্তর্ভুক্ত করুন (প্রকল্পটি আবার হিসাব না করেই খোলে)",
  "mslab.vehicles": "প্রকল্পের নিজস্ব যানবাহন ও বহর অন্তর্ভুক্ত করুন",
  "mslab.fromPrefs": "এই পছন্দগুলো প্রকল্প পছন্দসমূহ → সংরক্ষিত প্রকল্প ফাইল থেকে শুরু হয়।",
  "mslab.comments": "মন্তব্য ও আলোচনা অন্তর্ভুক্ত করুন",
  "mslab.history": "পরিবর্তিত মানের ইতিহাস অন্তর্ভুক্ত করুন",
  "mslab.fetched":
    "ডাউনলোড করা ডেটা অন্তর্ভুক্ত করুন (মানচিত্রের টাইল, উচ্চতা, জনসংখ্যা, জলবায়ু ও অর্থনীতির পরিসংখ্যান), প্রকল্পের পছন্দে যেমন বেছে নেওয়া হয়েছে",
  "mslab.fromFile": "প্রকল্প ফাইল থেকে",
  "missingData.title": "যে ডেটা ফাইলে ছিল না",
  "missingData.body":
    "“{name}” নিচের ডেটা ছাড়াই খোলা হয়েছে। আপনি না চাওয়া পর্যন্ত কিছুই ডাউনলোড হয় না। “ডাউনলোড” প্রকল্পটি সেই জায়গায় খোলে যেখান থেকে আপনি ডাউনলোড শুরু করেন।",
  "missingData.download": "ডাউনলোড",
  "missingData.downloadOf": "{name} ডাউনলোড করুন",
  "missingData.later": "এখন নয়",
  "missingData.tooLarge":
    "ফাইলটি এই MobSimLab যত বড় খোলে ({max}) তার চেয়ে বড়, তাই এটি এগুলো ছাড়া খোলা হয়েছে: {list}।",
} satisfies MslabMessages;
