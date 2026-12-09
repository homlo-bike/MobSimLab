import type { AgentSessionsMessages } from "./en";

/** Agent session messages (mr). */
export const agentSessionsMr = {
  "session.project": "हा एजंट ज्या प्रकल्पांत काम करतो",
  "session.choose": "एक किंवा अधिक प्रकल्प निवडा",
  "session.account": "प्रकल्प नाही: खाते सत्र",
  "session.help":
    "एजंट फक्त निवडलेल्या प्रकल्पांत काम करतो आणि इतर कोणत्याही प्रकल्पापर्यंत पोहोचत नाही. खाते सत्र कोणताही प्रकल्प वाचत नाही: ते फक्त प्रकल्प फाइल्स दाखवू, तयार, कॉपी आणि उघडू शकते.",
  "session.inProject": "प्रकल्प: {projects}",
  "session.accountBadge": "खाते सत्र: फक्त प्रकल्प दाखवते, तयार, कॉपी आणि उघडते",
} satisfies AgentSessionsMessages;
