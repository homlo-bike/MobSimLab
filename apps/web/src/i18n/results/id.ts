import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (id). */
export const resultsId = {
  "results.saved": "Disimpan bersama proyek.",
  "results.savedAt": "Disimpan bersama proyek, dihitung pada {when}.",
  "results.stale": "Kedaluwarsa: sesuatu yang menjadi dasarnya telah berubah sejak dihitung.",
  "results.staleAt": "Kedaluwarsa: sesuatu yang menjadi dasarnya telah berubah sejak dihitung pada {when}.",
  "results.recalculate": "Hitung ulang",
  "results.recalculating": "Menghitung ulang…",
  "results.saveFailed": "Tidak dapat disimpan bersama proyek: {error}",
  "results.noRun":
    "Belum ada simulasi penuh untuk {scenario}: jumlah penumpang berasal dari perkiraan rumus sampai satu dijalankan.",
  "results.openSimLab": "Buka Sim Lab",
  "results.fromRun": "Jumlah penumpang dari simulasi penuh {when}.",
  "results.fromOlderRun":
    "Jumlah penumpang dari simulasi penuh {when}, dipilih di Sim Lab (bukan yang terbaru).",
  "results.changedSinceRun":
    "Proyek telah berubah sejak simulasi penuh {when}: jalankan lagi di Sim Lab untuk memperbarui tabel.",
  "results.calculating": "Menghitung",
  "results.step.railway": "Membangun jalur kereta",
  "results.step.service": "Merencanakan layanan hari kerja",
  "results.step.timetable": "Merencanakan jadwal: {day}",
  "results.step.timetables": "Merencanakan jadwal",
  "results.step.costs": "Menghitung kuantitas untuk biaya",
  "results.step.benefits": "Menghitung waktu perjalanan untuk manfaat",
  "results.timeLeft": "sekitar {time} lagi",
  "results.sec": "{n} dtk",
  "results.min": "{n} mnt",
  "results.waitingMapData": "Menunggu data peta dari OpenStreetMap",
  "results.done": "Selesai",
  "results.staleBar": "Tabel, biaya, jadwal, dan skema sudah usang: proyek telah berubah sejak dihitung.",
  "results.notCalculated": "Belum dihitung: belum ada yang dihitung dari jalur kereta ini.",
  "results.notCalculatedRun":
    "Belum dihitung: belum ada yang dihitung dari jalur kereta ini. Jalankan di Sim Lab untuk menghitungnya.",
  "results.staleBarRun":
    "Tabel, biaya, jadwal, dan skema sudah usang: proyek telah berubah sejak dihitung. Jalankan di Sim Lab untuk memperbaruinya.",
} satisfies ResultsMessages;
