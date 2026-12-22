import type { SaveStatusMessages } from "./en";

/** Save symbol messages (tr). */
export const saveStatusTr = {
  "save.savedAt": "{time} itibarıyla kaydedildi",
  "save.notSaved": "Kaydedilmedi",
  "save.notSavedYet": "Henüz kaydedilmedi",
  "save.noConnection": "Bağlantı yok",
  "save.noServer": "Sunucuyla bağlantı yok.",
  "save.deviceOfflineShort": "Cihaz çevrimdışı",
  "save.deviceOffline": "Bu cihaz çevrimdışı.",
  "save.reconnecting": "Yeniden bağlanıyor…",
  "save.connected": "Bağlı",
  "save.conflictShort": "Kaydetme çakışması",
  "save.kept.one": "{count} çizim kaydedilene kadar bu cihazda tutulur.",
  "save.kept.other": "{count} çizim kaydedilene kadar bu cihazda tutulur.",
  "save.notKept.one": "{count} çizim bu cihazda tutulamıyor: kaydedilene kadar bu sayfayı açık tutun.",
  "save.notKept.other": "{count} çizim bu cihazda tutulamıyor: kaydedilene kadar bu sayfayı açık tutun.",
  "save.discarded": "Bırakılan değişiklikler (Onlarınkini al)",
  "save.bringBack": "Geri getir: {drawing} ({time})",
  "save.details": "Kaydetme ve bağlantı",
  "save.connection": "Bağlantı",
  "save.changes": "Değişiklikler",
} satisfies SaveStatusMessages;
