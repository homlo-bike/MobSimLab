import type { storyEn } from "./en";

/** hi messages of the story map (#290); see ./en.ts. */
export const storyHi: Record<keyof typeof storyEn, string> = {
  "tab.story": "कहानी",
  "drawing.story": "कहानी मानचित्र",
  "story.title": "कहानी मानचित्र",
  "story.intro":
    "परियोजना को कहानी की तरह बताएँ: हर अध्याय मानचित्र को किसी जगह ले जाता है, चुनी हुई परतें और एक पाठ दिखाता है। इसे परिषद या जनता के सामने पूरी स्क्रीन पर प्रस्तुत करें।",
  "story.introView":
    "परियोजना की कहानी देखें: हर अध्याय मानचित्र को हिलाता है और अपना पाठ दिखाता है। इसे पूरी स्क्रीन पर प्रस्तुत करें।",
  "story.present": "प्रस्तुत करें",
  "story.add": "अध्याय जोड़ें",
  "story.full": "एक कहानी में अधिकतम {n} अध्याय होते हैं।",
  "story.newTitle": "अध्याय {n}",
  "story.untitled": "बिना शीर्षक का अध्याय",
  "story.empty": "इस परियोजना की अभी कोई कहानी नहीं है।",
  "story.emptyEdit":
    "अभी कोई अध्याय नहीं। मानचित्र को वहाँ ले जाएँ जहाँ कहानी शुरू होती है, मानचित्र परतों में परतें चुनें, फिर अध्याय जोड़ें।",
  "story.chapters": "अध्याय",
  "story.edit": "अध्याय",
  "story.chapter": "अध्याय",
  "story.chapterTitle": "शीर्षक",
  "story.text": "पाठ",
  "story.textHint": "नया अनुच्छेद शुरू करने के लिए एक खाली पंक्ति छोड़ें।",
  "story.useView": "अभी दिख रहा मानचित्र दृश्य लें",
  "story.clearView": "Clear map view",
  "story.layersHint": "जब तक अध्याय खुला है, मानचित्र परतें तय करती हैं कि वह कौन-सी परतें दिखाए।",
  "story.moveUp": "ऊपर",
  "story.moveDown": "नीचे",
  "story.delete": "हटाएँ",
  "story.confirmDelete": "अध्याय “{name}” हटाएँ?",
  "story.stop": "प्रस्तुति बंद करें",
  "story.counter": "अध्याय {n} / {total}",
  "story.previous": "पिछला",
  "story.next": "अगला",
  "story.end": "समाप्त",
};
