import type { AgentSessionsMessages } from "./en";

/** Agent session messages (bn). */
export const agentSessionsBn = {
  "session.project": "প্রকল্প",
  "session.choose": "একটি প্রকল্প বেছে নিন",
  "session.account": "কোনো প্রকল্প নয়: অ্যাকাউন্ট সেশন",
  "session.help":
    "এজেন্ট শুধু এই একটি প্রকল্পে কাজ করে এবং আপনার অন্য কোনো প্রকল্পে পৌঁছায় না। অ্যাকাউন্ট সেশন কোনো প্রকল্প পড়ে না: এটি শুধু প্রকল্প ফাইল দেখাতে, তৈরি, কপি ও খুলতে পারে। অন্য প্রকল্পে কাজ করতে সেখানে নতুন সেশন যুক্ত করুন।",
  "session.inProject": "প্রকল্প: {project}",
  "session.accountBadge": "অ্যাকাউন্ট সেশন: শুধু প্রকল্প দেখায়, তৈরি, কপি ও খোলে",
} satisfies AgentSessionsMessages;
