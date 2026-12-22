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
  "simlab.none": "Belum ada simulasi tersimpan.",
  "simlab.status.paused": "Dijeda",
  "simlab.stopFirst": "Hentikan dahulu",
  "simlab.replay": "Putar ulang",
  "simlab.day": "Hari",
  "simlab.time": "Waktu",
  "simlab.prefs.title": "Simulasi",
};
