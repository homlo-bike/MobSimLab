import type { scenariosUiEn } from "./en";

/** id messages of project scenarios; see ./en.ts. */
export const scenariosUiId: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Bawaan",
  "scn2.title": "Skenario",
  "scn2.intro":
    "Setiap objek termasuk satu atau beberapa skenario. Peta menampilkan skenario yang dipilih di Lapisan peta.",
  "scn2.nameOf": "Nama {name}",
  "scn2.up": "Naik",
  "scn2.down": "Turun",
  "scn2.archive": "Arsipkan",
  "scn2.unarchive": "Pulihkan",
  "scn2.archived": "Diarsipkan",
  "scn2.deleteConfirm": "Hapus {name}? Objek yang hanya ada di dalamnya juga dihapus.",
  "scn2.deleteYes": "Hapus",
  "scn2.lastOne": "Skenario terakhir",
  "scn2.new": "Skenario baru",
  "scn2.copyFrom": "Salin objek dari",
  "scn2.copyNone": "Tidak ada",
  "scn2.add": "Tambah skenario",
  "scn2.field": "Skenario",
  "scn2.mapLabel": "Skenario",
  "scn2.compareIntro": "Angka setiap skenario. Kelola skenario di preferensi proyek.",
  "scn2.shownTag": "Di peta",
  "scn2.vsShown": "{change} dibanding {name}",
  "scn2.runOf": "Jalankan {when}",
  "scn2.runOlder": "Jalankan {when} (bukan yang terbaru)",
  "scn2.noRun": "Belum dijalankan",
  "scn2.runStale": "Kedaluwarsa",
  "scn2.run": "Jalankan",
  "scn2.runName": "Jalankan {name}",
  "scn2.runNote": "Jalankan membuka Sim Lab dengan skenario itu di peta.",
};
