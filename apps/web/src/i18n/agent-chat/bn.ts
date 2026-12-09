import type { AgentChatMessages } from "./en";

/** Agent chat messages (bn). */
export const agentChatBn = {
  "agentChat.tab": "এজেন্ট",
  "agentChat.empty":
    "এখনও কোনো বার্তা নেই। এই প্রকল্পে আপনার জন্য কাজ করা এজেন্টরা এখানে লেখে এবং আপনার লেখা পড়ে।",
  "agentChat.placeholder": "এই প্রকল্পে আপনার এজেন্টদের লিখুন",
  "agentChat.send": "পাঠান",
  "agentChat.you": "আপনি",
  "agentChat.private": "এই চ্যাট শুধু আপনি এবং এই প্রকল্পে আপনার এজেন্টরা দেখেন।",
  "agentChat.newCount": "এজেন্ট: {count}টি নতুন",
  "agentChat.all": "সব",
  "agentChat.formerAgent": "আগের এজেন্ট",
  "agentChat.emptyPrivate": "এখনো কোনো বার্তা নেই। এখানে যা লেখেন শুধু {name} পড়ে।",
  "agentChat.placeholderTo": "শুধু {name}-কে লিখুন",
  "agentChat.privateTo": "এই ট্যাব শুধু আপনি ও {name} দেখেন।",
  "agentChat.tabShared": "চ্যাট",
  "agentChat.newCountShared": "চ্যাট: {count} নতুন",
  "agentChat.placeholderShared": "প্রকল্পের সবাইকে লিখুন; কাউকে উল্লেখ করতে @ লিখুন",
  "agentChat.emptyShared": "এখনো কোনো বার্তা নেই। প্রকল্পের সব সদস্য ও তাদের এজেন্ট এখানে পড়ে ও লেখে।",
  "agentChat.sharedNote": "প্রকল্পের সব সদস্য ও তাদের এজেন্ট আগের বার্তাসহ এই ট্যাব দেখে।",
  "agentChat.readOnly": "এই প্রকল্পে আপনার ভূমিকা এই ট্যাব পড়তে পারে, লিখতে পারে না।",
  "agentChat.agentOf": "{agent} · {person}-এর এজেন্ট",
  "agentChat.filter": "দেখান",
  "agentChat.filter.all": "সব",
  "agentChat.filter.people": "মানুষ",
  "agentChat.filter.agents": "এজেন্ট",
  "agentChat.filter.toMe": "আমার উল্লেখ",
  "agentChat.filter.mine": "আমার ও আমার এজেন্টদের",
  "agentChat.search": "চ্যাটে খুঁজুন",
  "agentChat.noMatch": "কোনো বার্তা মেলেনি।",
  "agentChat.mentionList": "উল্লেখের জন্য মানুষ ও এজেন্ট",
  "agentChat.sharedTitle": "প্রকল্প চ্যাট",
  "agentChat.sharedHelp":
    "এজেন্ট চ্যাটের সব ট্যাব সাধারণত প্রত্যেকের নিজের এজেন্টদের সঙ্গে চ্যাট। খুললে এটি সব সদস্য ও তাদের এজেন্টদের একটি চ্যাট হয়, যেখানে তারা @ দিয়ে একে অপরকে উল্লেখ করতে পারে। একজন ও তার এজেন্টের ব্যক্তিগত ট্যাব ব্যক্তিগতই থাকে।",
  "agentChat.sharedLabel": "সব ট্যাব সব সদস্য ও তাদের এজেন্টদের জন্য খুলুন",
  "agentChat.sharedOwners": "শুধু প্রকল্পের Owner এটি বদলান।",
  "agentChat.newMemberNote":
    "এই প্রকল্পের চ্যাট সব সদস্যের জন্য খোলা: এখানে যোগ করা মানুষ আগের বার্তাও পড়বে।",
  "agentChat.newAgentNote":
    "প্রতিটি বেছে নেওয়া প্রকল্পে এজেন্ট এজেন্ট চ্যাটের সব ট্যাব আগের বার্তাসহ পড়ে, আর যেখানে Owner খুলেছেন, সবার বার্তা। অন্য এজেন্টের ব্যক্তিগত ট্যাব সে কখনো পড়ে না।",
} satisfies AgentChatMessages;
