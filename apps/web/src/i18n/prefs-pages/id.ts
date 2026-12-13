import type { prefsPagesEn } from "./en";

/** id messages of Project preferences pages; see ./en.ts. */
export const prefsPagesId: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Impor dan ekspor",
  "prefs.spareTitle": "Kendaraan cadangan",
  "prefs.spareIntro":
    "Kendaraan yang disimpan sebagai cadangan di luar yang beroperasi pada jam sibuk, sebagai bagiannya, untuk setiap moda. Armada di Tabel → Jadwal menghitungnya.",
  "tt.tbl.blocksText":
    "Setiap blok adalah hari satu kendaraan (satu kereta untuk rel): keluar dari depo, perjalanannya berturut-turut dengan waktu jeda di setiap ujung, dan masuk kembali. Armada adalah satu kendaraan per blok ditambah kendaraan cadangan yang diatur di preferensi proyek.",
  "ben.variablesShow": "Tampilkan variabel",
  "ben.variablesTitle": "Variabel rumus",
};
