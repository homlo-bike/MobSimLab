import type { storyEn } from "./en";

/** de messages of the story map (#290); see ./en.ts. */
export const storyDe: Record<keyof typeof storyEn, string> = {
  "tab.story": "Story",
  "drawing.story": "Story-Map",
  "story.title": "Story-Map",
  "story.intro":
    "Erzählen Sie das Projekt als Geschichte: Jedes Kapitel bewegt die Karte an einen Ort, zeigt die dafür gewählten Ebenen und einen Text. Präsentieren Sie es im Vollbild vor einem Gemeinderat oder der Öffentlichkeit.",
  "story.introView":
    "Gehen Sie die Geschichte des Projekts durch: Jedes Kapitel bewegt die Karte und zeigt seinen Text. Präsentieren Sie sie im Vollbild.",
  "story.present": "Präsentieren",
  "story.add": "Kapitel hinzufügen",
  "story.full": "Eine Geschichte hat höchstens {n} Kapitel.",
  "story.newTitle": "Kapitel {n}",
  "story.untitled": "Kapitel ohne Titel",
  "story.empty": "Dieses Projekt hat noch keine Geschichte.",
  "story.emptyEdit":
    "Noch keine Kapitel. Bewegen Sie die Karte dorthin, wo die Geschichte beginnt, wählen Sie die Ebenen unter Kartenebenen und fügen Sie dann ein Kapitel hinzu.",
  "story.chapters": "Kapitel",
  "story.edit": "Kapitel",
  "story.chapter": "Kapitel",
  "story.chapterTitle": "Titel",
  "story.text": "Text",
  "story.textHint": "Eine Leerzeile beginnt einen neuen Absatz.",
  "story.useView": "Aktuelle Kartenansicht übernehmen",
  "story.clearView": "Clear map view",
  "story.layersHint": "Solange ein Kapitel offen ist, legen die Kartenebenen fest, welche Ebenen es zeigt.",
  "story.moveUp": "Nach oben",
  "story.moveDown": "Nach unten",
  "story.delete": "Löschen",
  "story.confirmDelete": "Das Kapitel „{name}“ löschen?",
  "story.stop": "Präsentation beenden",
  "story.counter": "Kapitel {n} von {total}",
  "story.previous": "Zurück",
  "story.next": "Weiter",
  "story.end": "Ende",
};
