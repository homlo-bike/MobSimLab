import type { MslabMessages } from "./en";

/** .mslab project file messages (id). */
export const mslabId = {
  "menu.saveMslab": "Simpan sebagai berkas .mslab",
  "home.openMslab": "Buka berkas .mslab",
  "home.openingMslab": "Membuka berkas…",
  "home.openedMslab": "“{name}” dibuka sebagai proyek baru.",
  "home.leftOut": "Tidak disertakan: {list}",
  "mslab.body":
    "Menyimpan gambar, preferensi, skenario, dan plugin proyek dalam satu berkas yang dapat dibuka lagi di MobSimLab mana pun.",
  "mslab.runs": "Sertakan simulasi yang tersimpan (berkas jadi lebih besar)",
  "mslab.map":
    "Sertakan data peta untuk penampil statis: jalan, bangunan, penduduk, dan angka negara di area proyek (berkas lebih besar; dapat memakan waktu beberapa menit)",
  "static.empty":
    "Situs ini belum memiliki proyek. Letakkan berkas .mslab di folder projects lalu jalankan tools/add-projects.mjs.",
  "mslab.save": "Simpan berkas",
  "savedFiles.title": "File proyek tersimpan",
  "savedFiles.intro":
    "Pilih apa saja yang dimuat file .mslab tersimpan. Proyek yang dibuka dari file langsung memakai data ini. Ukuran adalah sebelum file dikompresi.",
  "savedFiles.refresh": "Muat ulang",
  "savedFiles.loadFailed": "Ukuran tidak dapat dimuat.",
  "savedFiles.whenSaving": "Dibuat saat file disimpan",
  "savedFiles.none": "Belum ada",
  "savedFiles.from": "Dari {source}",
  "savedFiles.at": "Terakhir diperbarui {date}",
  "savedFiles.update": "Perbarui",
  "savedFiles.updateOf": "Perbarui {name}",
  "savedFiles.always": "Selalu disimpan",
  "savedFiles.later": "Belum disimpan dalam file: hadir di pembaruan berikutnya",
  "savedFiles.include": "Sertakan {name} dalam file tersimpan",
  "savedFiles.total": "Disimpan dalam file sekarang: {size} sebelum kompresi",
  "savedFiles.design": "Gambar dan pengaturan",
  "savedFiles.vehicles": "Kendaraan sendiri dan armada",
  "savedFiles.processed": "Hasil perhitungan (jadwal, tabel, GIS, skema)",
  "savedFiles.runs": "Simulasi dan perhitungan permintaan (dengan matriks OD)",
  "savedFiles.comments": "Komentar dan diskusi",
  "savedFiles.history": "Riwayat perubahan",
  "savedFiles.osm": "Data OpenStreetMap area proyek",
  "savedFiles.liveTiles": "Petak peta yang diambil langsung oleh alat",
  "savedFiles.elevation": "Ketinggian",
  "savedFiles.population": "Penduduk",
  "savedFiles.uploads": "File peta, ketinggian, dan penduduk yang Anda unggah",
  "savedFiles.facts": "Data lokasi (negara, hari libur, iklim)",
  "savedFiles.economy": "Data ekonomi (Bank Dunia)",
  "savedFiles.otherFetched": "Data lain yang diambil (sepeda bersama, kedalaman air, tempat)",
  "savedFiles.viewerMap": "Data peta untuk penampil statis",
  "mslab.results": "Sertakan hasil yang dihitung alat (proyek terbuka tanpa menghitung ulang)",
  "mslab.vehicles": "Sertakan kendaraan sendiri dan armada proyek",
  "mslab.fromPrefs": "Pilihan ini berasal dari Preferensi proyek → File proyek tersimpan.",
  "mslab.comments": "Sertakan komentar dan diskusinya",
  "mslab.history": "Sertakan riwayat nilai yang diubah",
  "mslab.fetched":
    "Sertakan data unduhan (ubin peta, elevasi, populasi, angka iklim dan ekonomi), seperti yang dipilih di preferensi proyek",
  "mslab.fromFile": "dari file proyek",
  "missingData.title": "Data yang tidak ada dalam berkas",
  "missingData.body":
    "“{name}” dibuka tanpa data di bawah ini. Tidak ada yang diunduh sampai Anda memintanya. Unduh membuka proyek di tempat Anda memulai unduhan.",
  "missingData.download": "Unduh",
  "missingData.downloadOf": "Unduh {name}",
  "missingData.later": "Nanti saja",
  "missingData.tooLarge":
    "Berkas lebih besar dari {max} yang dibuka MobSimLab ini, jadi dibuka tanpa: {list}.",
} satisfies MslabMessages;
