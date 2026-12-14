import type { storyEn } from "./en";

/** id messages of the story map (#290); see ./en.ts. */
export const storyId: Record<keyof typeof storyEn, string> = {
  "tab.story": "Cerita",
  "drawing.story": "peta cerita",
  "story.title": "Peta cerita",
  "story.intro":
    "Sampaikan proyek sebagai cerita: setiap bab membawa peta ke suatu tempat, menampilkan lapisan yang dipilih dan sebuah teks. Presentasikan layar penuh di depan dewan atau publik.",
  "story.introView":
    "Telusuri cerita proyek: setiap bab menggeser peta dan menampilkan teksnya. Presentasikan layar penuh.",
  "story.present": "Presentasikan",
  "story.add": "Tambah bab",
  "story.full": "Satu cerita paling banyak {n} bab.",
  "story.newTitle": "Bab {n}",
  "story.untitled": "Bab tanpa judul",
  "story.empty": "Proyek ini belum punya cerita.",
  "story.emptyEdit":
    "Belum ada bab. Geser peta ke tempat cerita dimulai, pilih lapisan di Lapisan peta, lalu tambahkan bab.",
  "story.chapters": "Bab-bab",
  "story.edit": "Bab",
  "story.chapter": "bab",
  "story.chapterTitle": "Judul",
  "story.text": "Teks",
  "story.textHint": "Sisakan satu baris kosong untuk memulai paragraf baru.",
  "story.useView": "Pakai tampilan peta saat ini",
  "story.clearView": "Clear map view",
  "story.layersHint": "Selama sebuah bab terbuka, Lapisan peta menentukan lapisan yang ditampilkannya.",
  "story.moveUp": "Naik",
  "story.moveDown": "Turun",
  "story.delete": "Hapus",
  "story.confirmDelete": "Hapus bab “{name}”?",
  "story.stop": "Hentikan presentasi",
  "story.counter": "Bab {n} dari {total}",
  "story.previous": "Sebelumnya",
  "story.next": "Berikutnya",
  "story.end": "Selesai",
};
