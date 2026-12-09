import type { AgentSessionsMessages } from "./en";

/** Agent session messages (bn). */
export const agentSessionsBn = {
  "session.project": "যে প্রকল্পগুলোতে এই এজেন্ট কাজ করে",
  "session.choose": "এক বা একাধিক প্রকল্প বেছে নিন",
  "session.account": "কোনো প্রকল্প নয়: অ্যাকাউন্ট সেশন",
  "session.help":
    "এজেন্ট শুধু বেছে নেওয়া প্রকল্পগুলোতে কাজ করে এবং অন্য কোনোটিতে পৌঁছায় না। অ্যাকাউন্ট সেশন কোনো প্রকল্প পড়ে না: এটি শুধু প্রকল্প ফাইল দেখাতে, তৈরি, কপি ও খুলতে পারে।",
  "session.inProject": "প্রকল্প: {projects}",
  "session.accountBadge": "অ্যাকাউন্ট সেশন: শুধু প্রকল্প দেখায়, তৈরি, কপি ও খোলে",
} satisfies AgentSessionsMessages;
