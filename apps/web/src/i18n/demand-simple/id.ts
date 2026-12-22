import type { demandSimpleEn } from "./en";

/** id messages of the simplified demand model; see ./en.ts. */
export const demandSimpleId: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Ringkasan",
  "dem2.riders": "Penumpang",
  "dem2.people": "Penduduk",
  "dem2.jobs": "Lapangan kerja",
  "dem2.trips": "Perjalanan per hari kerja",
  "dem2.quick": "Perkiraan cepat",
  "dem2.fromRegions": "{count} zona memakai angka wilayah Anda.",
  "dzone2.none": "Belum ada zona: terbitkan satu jalur.",
  "dem2.quickRun": "Proses cepat",
  "dem2.quickDone": "Proses cepat pada {when}.",
  "dem2.quickNote":
    "Proses cepat pada {zones} zona yang lebih besar, tanpa manfaat untuk penilaian: gambaran kasar jumlah penumpang. Gunakan proses lengkap untuk jumlah penumpang proyek.",
  "dem2.quickTag": ", proses cepat",
};
