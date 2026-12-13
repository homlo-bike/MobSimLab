import type { scenariosUiEn } from "./en";

/** id messages of project scenarios; see ./en.ts. */
export const scenariosUiId: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Bawaan",
  "scn2.title": "Skenario",
  "scn2.intro":
    "Setiap skenario adalah satu tahap proyek. Setiap objek termasuk dalam satu skenario atau lebih yang dicentang di pengaturannya, jadi tidak ada yang digambar dua kali. Peta, alat, dan tabel menampilkan skenario yang dipilih di Lapisan peta, dan objek baru masuk ke dalamnya.",
  "scn2.nameOf": "Nama {name}",
  "scn2.up": "Naikkan {name}",
  "scn2.down": "Turunkan {name}",
  "scn2.archive": "Arsipkan",
  "scn2.unarchive": "Pulihkan",
  "scn2.archived": "diarsipkan",
  "scn2.deleteConfirm": "Hapus {name}? Objek yang hanya termasuk di dalamnya juga dihapus.",
  "scn2.deleteYes": "Hapus",
  "scn2.lastOne": "Proyek menyimpan setidaknya satu skenario.",
  "scn2.new": "Skenario baru",
  "scn2.copyFrom": "Mulai dengan objek dari",
  "scn2.copyNone": "Tanpa objek",
  "scn2.add": "Tambah skenario",
  "scn2.field": "Skenario",
  "scn2.mapLabel": "Skenario",
  "scn2.compareIntro":
    "Angka setiap skenario, dihitung dari objek yang termasuk di dalamnya. Buat dan kelola skenario di Preferensi proyek → Skenario.",
  "scn2.shownTag": "di peta",
  "scn2.vsShown": "{change} dibanding {name}",
};
