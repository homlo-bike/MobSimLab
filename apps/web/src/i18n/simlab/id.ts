import { simlabEn } from "./en";

/** id messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabId: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Simulasikan seluruh sistem, atau satu periode, di server. Konsol menampilkan tiap langkah saat berjalan.",
  "simlab.full": "Simulasi penuh",
  "simlab.period": "Satu periode",
  "simlab.check.capacity": "Cari kapasitas maksimum",
  "simlab.check.ridership": "Perkiraan penumpang",
  "simlab.check.peaks": "Simulasikan puncak jalan",
  "simlab.check.conflicts": "Hitung konflik kendaraan",
  "simlab.run": "Jalankan simulasi",
  "simlab.noLines": "Tambahkan jalur dahulu",
  "simlab.journeyFirst": "Jalankan simulasi penuh dahulu.",
  "simlab.step": "Langkah {n} dari {total}: {step}",
  "simlab.step.calendar": "Angka hari",
  "simlab.step.movement": "Pergerakan, {day}",
  "simlab.step.capacity": "Kapasitas, {period}",
  "simlab.step.road": "Puncak jalan, {peak}",
  "simlab.step.ridership": "Jumlah penumpang",
  "simlab.step.ferry": "Feri, {period}",
  "simlab.ferry.roundTrip": "Satu putaran",
  "simlab.ferry.trips": "{n} perjalanan dalam periode",
  "simlab.ferry.vessels": "Kapal",
  "simlab.ferry.berthWaits": "Antre tambatan",
  "simlab.ferry.berthWaitsHint": "per putaran uji, total {min} mnt",
  "simlab.ferry.pierWaits": "{pier}: {waits} antrean per putaran uji, total {min} mnt (tambatan: {berths}).",
  "simlab.ferry.left":
    "Setelah periode, kapal rata-rata masih terlambat {min} mnt: singgah di ujung terlalu singkat untuk mengejar.",
  "simlab.ferry.method":
    "Setiap lintasan feri dijalankan {runs} kali dengan keberangkatan terlambat dari uji rel; keberangkatan lebih dari {late} terlambat dihitung terlambat. Kapal menunggu di luar dermaga selama semua tambatannya terisi. Lintasan yang berbagi dermaga masing-masing memiliki tambatannya.",
  "simlab.ridership.full":
    "{trips} perjalanan sehari, {transit} di antaranya dengan transportasi umum ({zones} zona).",
  "simlab.ridership.quick":
    "Perkiraan cepat: {trips} perjalanan sehari, {transit} di antaranya dengan transportasi umum ({zones} zona, digabung agar lebih cepat).",
  "simlab.ridership.note": "Jumlah penumpang tidak dimodelkan: {note}.",
  "simlab.done": "Simulasi selesai.",
  "simlab.paused": "Simulasi dijeda.",
  "simlab.stopped": "Simulasi dihentikan.",
  "simlab.pause": "Jeda",
  "simlab.resume": "Lanjutkan",
  "simlab.saved": "Simulasi tersimpan",
  "simlab.showInTables": "Tampilkan di Tabel",
  "simlab.shownInTables": "Tampil di Tabel",
  "simlab.runRecord": "Catatan run",
  "simlab.none": "Belum ada simulasi tersimpan.",
  "simlab.tag": "Skenario: {name}",
  "simlab.tagHidden":
    "Peta tidak dapat beralih ke skenario simulasi ini, {name}: skenario itu sudah diarsipkan atau dihapus.",
  "simlab.status.paused": "Dijeda",
  "simlab.stopFirst": "Hentikan dahulu",
  "simlab.replay": "Putar ulang",
  "simlab.day": "Hari",
  "simlab.time": "Waktu",
  "simlab.prefs.title": "Simulasi",
};
