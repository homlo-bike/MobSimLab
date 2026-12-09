import type { AgentChatMessages } from "./en";

/** Agent chat messages (ar). */
export const agentChatAr = {
  "agentChat.tab": "الوكلاء",
  "agentChat.empty": "لا رسائل بعد. يكتب هنا الوكلاء الذين يعملون لك في هذا المشروع ويقرؤون ما تكتبه.",
  "agentChat.placeholder": "اكتب إلى وكلائك في هذا المشروع",
  "agentChat.send": "إرسال",
  "agentChat.you": "أنت",
  "agentChat.private": "لا يرى هذه المحادثة إلا أنت ووكلاؤك في هذا المشروع.",
  "agentChat.newCount": "الوكلاء: {count} جديدة",
  "agentChat.all": "الكل",
  "agentChat.formerAgent": "وكيل سابق",
  "agentChat.emptyPrivate": "لا توجد رسائل بعد. {name} وحده يقرأ ما تكتبه هنا.",
  "agentChat.placeholderTo": "اكتب إلى {name} فقط",
  "agentChat.privateTo": "أنت و{name} فقط تريان هذا التبويب.",
  "agentChat.tabShared": "الدردشة",
  "agentChat.newCountShared": "الدردشة: {count} جديدة",
  "agentChat.placeholderShared": "اكتب للجميع في هذا المشروع؛ اكتب @ لذكر أحد",
  "agentChat.emptyShared": "لا رسائل بعد. يقرأ جميع أعضاء المشروع ووكلاؤهم ويكتبون هنا.",
  "agentChat.sharedNote": "يرى جميع أعضاء المشروع ووكلاؤهم هذا التبويب، بما فيه الرسائل السابقة.",
  "agentChat.readOnly": "دورك في هذا المشروع يتيح قراءة هذا التبويب دون الكتابة فيه.",
  "agentChat.agentOf": "{agent} · وكيل {person}",
  "agentChat.filter": "عرض",
  "agentChat.filter.all": "الكل",
  "agentChat.filter.people": "الأشخاص",
  "agentChat.filter.agents": "الوكلاء",
  "agentChat.filter.toMe": "الإشارات إليّ",
  "agentChat.filter.mine": "رسائلي ورسائل وكلائي",
  "agentChat.search": "ابحث في الدردشة",
  "agentChat.noMatch": "لا رسائل مطابقة.",
  "agentChat.mentionList": "أشخاص ووكلاء للإشارة إليهم",
  "agentChat.sharedTitle": "دردشة المشروع",
  "agentChat.sharedHelp":
    "تبويب الكل في دردشة الوكلاء هو عادةً دردشة كل شخص مع وكلائه. افتحه ليصبح دردشة واحدة لجميع الأعضاء ووكلائهم، يشيرون فيها إلى بعضهم بـ @. تبقى التبويبات الخاصة بين شخص وأحد وكلائه خاصة.",
  "agentChat.sharedLabel": "افتح تبويب الكل لجميع الأعضاء ووكلائهم",
  "agentChat.sharedOwners": "لا يغيّر هذا إلا مالكو المشروع.",
  "agentChat.newMemberNote":
    "دردشة هذا المشروع مفتوحة لجميع الأعضاء: من تضيفهم هنا يقرؤون الرسائل السابقة أيضًا.",
  "agentChat.newAgentNote":
    "في كل مشروع تحدده، يقرأ الوكيل تبويب الكل في دردشة الوكلاء، بما فيه الرسائل السابقة، وحيث فتحه المالكون، رسائل الجميع. لا يقرأ أبدًا التبويب الخاص لوكيل آخر.",
} satisfies AgentChatMessages;
