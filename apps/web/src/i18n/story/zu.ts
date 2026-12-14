import type { storyEn } from "./en";

/** zu messages of the story map (#290); see ./en.ts. */
export const storyZu: Record<keyof typeof storyEn, string> = {
  "tab.story": "Indaba",
  "drawing.story": "ibalazwe lendaba",
  "story.title": "Ibalazwe lendaba",
  "story.intro":
    "Xoxa iphrojekthi njengendaba: isahluko ngasinye sihambisa ibalazwe endaweni, sibonise izendlalelo ezikhethiwe nombhalo. Yethule esikrinini esigcwele phambi komkhandlu noma umphakathi.",
  "story.introView":
    "Landela indaba yephrojekthi: isahluko ngasinye sihambisa ibalazwe futhi sibonise umbhalo waso. Yethule esikrinini esigcwele.",
  "story.present": "Yethula",
  "story.add": "Engeza isahluko",
  "story.full": "Indaba inezahluko ezingu-{n} kuphela.",
  "story.newTitle": "Isahluko {n}",
  "story.untitled": "Isahluko esingenasihloko",
  "story.empty": "Le phrojekthi ayikabi nayo indaba.",
  "story.emptyEdit":
    "Azikho izahluko okwamanje. Hambisa ibalazwe lapho indaba iqala khona, khetha izendlalelo ku-Izendlalelo zemephu, bese wengeza isahluko.",
  "story.chapters": "Izahluko",
  "story.edit": "Isahluko",
  "story.chapter": "isahluko",
  "story.chapterTitle": "Isihloko",
  "story.text": "Umbhalo",
  "story.textHint": "Shiya umugqa ongenalutho ukuze uqale isigaba esisha.",
  "story.useView": "Sebenzisa ukubuka kwebalazwe kwamanje",
  "story.clearView": "Clear map view",
  "story.layersHint": "Uma isahluko sivuliwe, Izendlalelo zemephu zinquma izendlalelo esizibonisayo.",
  "story.moveUp": "Khuphula",
  "story.moveDown": "Yehlisa",
  "story.delete": "Susa",
  "story.confirmDelete": "Susa isahluko esithi “{name}”?",
  "story.stop": "Misa ukwethula",
  "story.counter": "Isahluko {n} kwezingu-{total}",
  "story.previous": "Okwangaphambili",
  "story.next": "Okulandelayo",
  "story.end": "Isiphetho",
};
