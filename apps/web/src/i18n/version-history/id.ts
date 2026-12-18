import type { VersionHistoryMessages } from "./en";

/** Version history messages (id). */
export const versionHistoryId = {
  "history.title": "Riwayat versi",
  "history.kept":
    "Setiap simpanan disimpan: semuanya dari 24 jam terakhir, lalu satu per jam selama seminggu, lalu satu per hari selama 90 hari.",
  "history.part": "Bagian",
  "history.version": "Versi {n}",
  "history.current": "Saat ini",
  "history.agent": "{name} (agen)",
  "history.stations": "Stasiun: {n}",
  "history.tracks": "Jalur: {n}",
  "history.km": "Km jalur: {n}",
  "history.lines": "Lin: {n}",
  "history.restoredFrom": "Dipulihkan dari versi {n}",
  "history.preview": "Lihat di peta",
  "history.restore": "Pulihkan",
  "history.restored": "Versi {n} dipulihkan sebagai versi {m}.",
  "history.clash": "Seseorang baru saja menyimpan bagian ini. Coba lagi.",
  "history.unsaved": "Perubahan terbaru Anda masih disimpan. Coba lagi sebentar lagi.",
  "history.empty": "Belum ada versi yang disimpan.",
  "history.more": "Tampilkan versi lebih lama",
  "history.previewing": "Versi {n} dari {when} ditampilkan dengan warna ungu di peta. Proyek tidak berubah.",
  "history.back": "Kembali ke riwayat",
  "history.closePreview": "Tutup pratinjau",
  "history.bigRemoval":
    "Perubahan ini menghapus {removed} dari {total} stasiun, jalur, dan wesel jalur kereta. Tidak disimpan sampai Anda memilih.",
  "history.saveAnyway": "Tetap simpan",
  "history.deleteOlder": "Hapus versi lama",
  "history.deleteOlderAsk": "Hapus semua versi kecuali yang sekarang? Ini tidak dapat dibatalkan.",
  "history.deletedOlder": "{n} versi lama telah dihapus.",
} satisfies VersionHistoryMessages;
