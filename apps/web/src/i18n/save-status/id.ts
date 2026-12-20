import type { SaveStatusMessages } from "./en";

/** Save symbol messages (id). */
export const saveStatusId = {
  "save.savedAt": "Disimpan pukul {time}",
  "save.notSaved": "Tidak tersimpan",
  "save.notSavedYet": "Belum tersimpan",
  "save.noConnection": "Tidak ada koneksi",
  "save.noServer": "Tidak ada koneksi ke server.",
  "save.deviceOfflineShort": "Perangkat offline",
  "save.deviceOffline": "Perangkat ini sedang offline.",
  "save.reconnecting": "Menyambung ulang…",
  "save.connected": "Terhubung",
  "save.conflictShort": "Konflik simpan",
  "save.kept.one": "{count} gambar disimpan di perangkat ini sampai tersimpan ke server.",
  "save.kept.other": "{count} gambar disimpan di perangkat ini sampai tersimpan ke server.",
  "save.details": "Penyimpanan dan koneksi",
  "save.connection": "Koneksi",
  "save.changes": "Perubahan",
} satisfies SaveStatusMessages;
