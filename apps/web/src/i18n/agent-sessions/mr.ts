import type { AgentSessionsMessages } from "./en";

/** Agent session messages (mr). */
export const agentSessionsMr = {
  "session.project": "प्रकल्प",
  "session.choose": "प्रकल्प निवडा",
  "session.account": "प्रकल्प नाही: खाते सत्र",
  "session.help":
    "एजंट फक्त याच एका प्रकल्पात काम करतो आणि तुमच्या इतर कोणत्याही प्रकल्पापर्यंत पोहोचत नाही. खाते सत्र कोणताही प्रकल्प वाचत नाही: ते फक्त प्रकल्प फाइल्स दाखवू, तयार, कॉपी आणि उघडू शकते. दुसऱ्या प्रकल्पात काम करण्यासाठी तिथे नवीन सत्र जोडा.",
  "session.inProject": "प्रकल्प: {project}",
  "session.accountBadge": "खाते सत्र: फक्त प्रकल्प दाखवते, तयार, कॉपी आणि उघडते",
} satisfies AgentSessionsMessages;
