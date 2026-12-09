import type { LiveMessages } from "./en";

/** Presence and live change messages (hi). */
export const liveHi = {
  "live.title": "इस प्रोजेक्ट में और भी",
  "live.people": "इस प्रोजेक्ट में और भी: {count}",
  "live.selected": "चुना गया: {object}",
  "live.agentFor": "{client}, {name} का एजेंट",
  "live.agentTool": "अंतिम टूल: {tool}",
  "live.goTo": "वहाँ जाएँ जहाँ {name} काम कर रहे हैं",
  "live.otherData": "प्रोजेक्ट डेटा",
  "live.changed": "{who} ने नया संस्करण सहेजा ({drawing})। अब वही दिख रहा है।",
} satisfies LiveMessages;
