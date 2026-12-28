import type { FitMessages } from "./en";

/** Fit report messages (id). */
export const fitId = {
  "tnav.demand.fit": "Kecocokan model",
  "fit.title": "Kecocokan model",
  "fit.intro":
    "Membandingkan naik penumpang hari kerja dari simulasi lengkap dengan yang diamati. GEH di bawah 5 berarti cocok; angka harian dibagi ke {hours} jam untuk itu, karena GEH dibuat untuk arus per jam.",
  "fit.noRun": "Jalankan simulasi lengkap dengan Penumpang di Sim Lab untuk membandingkan.",
  "fit.nothing": "Belum ada pengamatan. Unggah hitungan teramati atau isi naik penumpang per halte di bawah.",
  "fit.counts": "Hitungan teramati",
  "fit.stations": "Naik yang diisi",
  "fit.col.set": "Pengamatan",
  "fit.col.compared": "Dibandingkan",
  "fit.col.geh": "GEH di bawah 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} dari {total}",
  "fit.col.item": "Trayek atau halte",
  "fit.col.observed": "Teramati",
  "fit.col.modelled": "Model",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Trayek",
  "fit.kind.stop": "Halte",
  "fit.notInRun": "Tidak di proses",
  "fit.rows": "Setiap hitungan ({n})",
  "fit.rowsTyped": "Setiap halte ({n})",
  "fit.shares": "Pangsa moda",
  "fit.col.mode": "Moda",
  "fit.mode.transit": "Angkutan umum",
  "fit.mode.car": "Mobil",
  "fit.mode.walk": "Jalan kaki",
  "fit.mode.cycle": "Sepeda",
  "fit.carKm": "Rata-rata perjalanan mobil",
  "fit.upload": "Unggah hitungan CSV",
  "fit.uploadHelp":
    "Kolom kind (line atau stop), id (id atau nama) dan naik penumpang hari kerja. Menggantikan hitungan yang tersimpan sebelumnya, dan proses Sim Lab dikalibrasi terhadapnya.",
  "fit.remove": "Hapus hitungan",
} satisfies FitMessages;
