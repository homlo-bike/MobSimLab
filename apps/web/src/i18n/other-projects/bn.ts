import type { otherProjectsEn } from "./en";

/** বাংলা: messages of the other projects shown as read-only map layers. */
export const otherProjectsBn: Record<keyof typeof otherProjectsEn, string> = {
  "otherProjects.tag": "অন্য প্রকল্প",
  "otherProjects.unnamed": "অন্য প্রকল্প",
  "otherProjects.add": "অন্য একটি প্রকল্প দেখান…",
  "otherProjects.pick": "দেখানোর প্রকল্প",
  "otherProjects.choose": "একটি প্রকল্প বেছে নিন",
  "otherProjects.none": "আপনি খুলতে পারেন এমন অন্য কোনো প্রকল্প নেই",
  "otherProjects.loading": "আপনার প্রকল্পগুলি লোড হচ্ছে…",
  "otherProjects.pickHint":
    "এর নেটওয়ার্ক এই প্রকল্পের সবার জন্য শুধু-পড়ার স্তর হিসেবে দেখায়। এটি একটি স্ন্যাপশট: সেখানকার পরিবর্তন কেউ এটি রিফ্রেশ করলে এখানে দেখা যায়।",
  "otherProjects.addThis": "দেখান",
  "otherProjects.adding": "স্ন্যাপশট নেওয়া হচ্ছে…",
  "otherProjects.close": "বন্ধ করুন",
  "otherProjects.full": "সর্বোচ্চ {n}টি অন্য প্রকল্প দেখানো যায়।",
  "otherProjects.snapshot": "{date} তারিখের স্ন্যাপশট:",
  "otherProjects.counts": "{lines}টি লাইন, {stops}টি স্টপ, {stations}টি স্টেশন, {depots}টি ডিপো।",
  "otherProjects.readOnly":
    "শুধু পড়ার জন্য। কোনো লাইন, স্টপ, স্টেশন, ডিপো বা রেলপথে ক্লিক করে দেখুন সেটি কী। নতুন স্টপ ও স্টেশন এর স্টপ ও স্টেশনে আটকে যায়।",
  "otherProjects.show": "দেখান",
  "otherProjects.element.lines": "লাইন",
  "otherProjects.element.stops": "স্টপ ও স্টেশন",
  "otherProjects.element.depots": "ডিপো",
  "otherProjects.element.tracks": "রেলপথ",
  "otherProjects.refresh": "স্ন্যাপশট রিফ্রেশ করুন",
  "otherProjects.refreshing": "রিফ্রেশ হচ্ছে…",
  "otherProjects.remove": "সরান",
  "otherProjects.failed": "{name}-এর স্ন্যাপশট নেওয়া যায়নি: {error}",
  "otherProjects.tooLarge":
    "স্ন্যাপশটগুলি এই প্রকল্পের সাথে সংরক্ষণের জন্য খুব বড়। আগে অন্য একটি প্রকল্প সরান।",
  "otherProjects.kind.line": "লাইন",
  "otherProjects.kind.stop": "স্টপ",
  "otherProjects.kind.station": "স্টেশন",
  "otherProjects.kind.depot": "ডিপো",
  "otherProjects.kind.track": "রেলপথ",
  "otherProjects.click.lines": "লাইন: {lines}",
  "otherProjects.click.note": "অন্য প্রকল্প, শুধু পড়ার জন্য ({date} তারিখের স্ন্যাপশট)",
};
