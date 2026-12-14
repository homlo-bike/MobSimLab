import type { storyEn } from "./en";

/** tr messages of the story map (#290); see ./en.ts. */
export const storyTr: Record<keyof typeof storyEn, string> = {
  "tab.story": "Hikâye",
  "drawing.story": "hikâye haritası",
  "story.title": "Hikâye haritası",
  "story.intro":
    "Projeyi bir hikâye olarak anlatın: her bölüm haritayı bir yere götürür, seçilen katmanları ve bir metni gösterir. Bir meclise ya da halka tam ekran sunun.",
  "story.introView":
    "Projenin hikâyesini adım adım izleyin: her bölüm haritayı taşır ve metnini gösterir. Tam ekran sunun.",
  "story.present": "Sun",
  "story.add": "Bölüm ekle",
  "story.full": "Bir hikâyede en çok {n} bölüm olur.",
  "story.newTitle": "Bölüm {n}",
  "story.untitled": "Başlıksız bölüm",
  "story.empty": "Bu projenin henüz bir hikâyesi yok.",
  "story.emptyEdit":
    "Henüz bölüm yok. Haritayı hikâyenin başladığı yere götürün, Harita katmanlarında katmanları seçin, sonra bir bölüm ekleyin.",
  "story.chapters": "Bölümler",
  "story.edit": "Bölüm",
  "story.chapter": "bölüm",
  "story.chapterTitle": "Başlık",
  "story.text": "Metin",
  "story.textHint": "Yeni paragraf için boş bir satır bırakın.",
  "story.useView": "Harita görünümünü ayarla",
  "story.clearView": "Harita görünümünü temizle",
  "story.layersHint": "Bir bölüm açıkken Harita katmanları onun gösterdiği katmanları belirler.",
  "story.moveUp": "Yukarı taşı",
  "story.moveDown": "Aşağı taşı",
  "story.delete": "Sil",
  "story.confirmDelete": "“{name}” bölümü silinsin mi?",
  "story.stop": "Sunumu bitir",
  "story.counter": "Bölüm {n} / {total}",
  "story.previous": "Önceki",
  "story.next": "Sonraki",
  "story.end": "Son",
};
